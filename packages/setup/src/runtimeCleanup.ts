import { execFileSync, type ExecFileSyncOptionsWithStringEncoding } from 'node:child_process';
import { lstatSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { invokeLocalHost } from '@mearl/client/local';
import { cleanupPluginRuntime, pluginDirectory } from '@mearl/client/plugin';
import { listInstalledProviders } from '@mearl/provider/host';
import {
  isAlive,
  isProcessOwnerAlive,
  listConnectorAutostartEnrollments,
  listRecordFiles,
  processIdentity,
  readRecord,
  type DaemonRecord,
} from '@mearl/daemon-core';

function liveRecords(directory: string): DaemonRecord[] {
  return listRecordFiles(directory)
    .map(file => readRecord(file))
    .filter((record): record is DaemonRecord => record !== null && isProcessOwnerAlive(record));
}

function nativeHostCommand(pid: number): string {
  const options: ExecFileSyncOptionsWithStringEncoding = {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 2000,
  };
  if (process.platform === 'win32') {
    return execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ],
      options,
    );
  }
  return execFileSync('ps', ['-p', String(pid), '-o', 'command='], options);
}

async function stopNativeHost(record: DaemonRecord): Promise<void> {
  const { pid } = record;
  const identity =
    typeof record.processIdentity === 'string' ? record.processIdentity : processIdentity(pid);
  try {
    const command = nativeHostCommand(pid);
    if (
      pid !== process.pid &&
      identity &&
      /(?:^|[\\/\s"])(?:native-host[\\/]dist[\\/]index\.js|mearl-native-host)(?=["\s]|$)/.test(
        command,
      ) &&
      (await confirmsNativeHostOwner(record, command)) &&
      processIdentity(pid) === identity
    ) {
      process.kill(pid, 'SIGTERM');
      const deadline = Date.now() + 5_000;
      while (isProcessOwnerAlive({ pid, processIdentity: identity }) && Date.now() < deadline)
        await setTimeout(50);
    }
  } catch (error) {
    if (isProcessOwnerAlive({ pid, processIdentity: identity }))
      throw new Error(`Could not stop Mearl Native Host (PID ${pid})`, { cause: error });
  }
  if (isProcessOwnerAlive({ pid, processIdentity: identity }))
    throw new Error(`Could not stop Mearl Native Host (PID ${pid})`);
}

async function confirmsNativeHostOwner(record: DaemonRecord, command: string): Promise<boolean> {
  if (typeof record.token === 'string')
    return (
      /^[a-f0-9-]{36}$/.test(record.token) &&
      command.trimEnd().endsWith(`--provider-control ${record.token}`)
    );
  if (typeof record.processIdentity === 'string') return true;
  const { socketPath } = record;
  if (typeof socketPath !== 'string' || !isAbsolute(socketPath)) return false;
  const socketName =
    process.platform === 'win32' ? `mearl-agent-${record.pid}` : `mearl-agent-${record.pid}.sock`;
  if (basename(socketPath) !== socketName) return false;
  const status = await invokeLocalHost(
    'node_capabilities_status',
    {},
    { socketPath, timeoutSec: 2 },
  );
  return status !== null && typeof status === 'object' && 'installationRevision' in status;
}

function nativeHosts(root: string): DaemonRecord[] {
  const browserHosts = liveRecords(join(root, 'browsers')).filter(
    record => record.transport === 'extension' || record.transport === 'cdp',
  );
  return [
    ...new Map(
      [...browserHosts, ...liveRecords(join(root, 'control'))].map(record => [record.pid, record]),
    ).values(),
  ];
}

function assertOtherRuntimesStopped(root: string): void {
  if (listInstalledProviders().length)
    throw new Error('Registered Providers still use the Mearl data directory');
  if (
    ['providers/live', 'providers/starting'].some(
      directory => liveRecords(join(root, directory)).length,
    )
  )
    throw new Error('Providers are still running. Stop them and rerun the uninstall.');
  if (liveRecords(join(root, 'managed-browsers')).length)
    throw new Error('Managed browsers are still running. Close them and rerun the uninstall.');
  if (listConnectorAutostartEnrollments(join(root, 'connector-autostart')).length) {
    throw new Error(
      'Cloud connector autostart is configured. Run npx @mearl/cloud-connector stop --all and retry.',
    );
  }
  if (liveRecords(join(root, 'connectors')).length)
    throw new Error('Cloud connectors are still running. Stop them and rerun the uninstall.');
}

export interface RestartExtensionNativeHostsOptions {
  targetVersion?: string | null;
  dataDir?: string;
  skipPids?: Iterable<number>;
  invokeHost?: typeof invokeLocalHost;
  stopHost?: (record: DaemonRecord) => Promise<void>;
  /** Maximum time to wait for restarted extension Native Hosts to reconnect (default 4000ms; 0 disables waiting). */
  reconnectTimeoutMs?: number;
  reconnectPollMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RestartExtensionNativeHostsResult {
  restarted: number;
  deferred: number;
  skipped: number;
  failed: number;
}

function readUpdateLockOwnerPid(root: string): number | null {
  const lockPath = join(root, 'native-host-update.lock');
  try {
    const stat = lstatSync(lockPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4_096) return null;
    const payload = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid?: unknown };
    if (
      Number.isInteger(payload.pid) &&
      (payload.pid as number) > 0 &&
      isAlive(payload.pid as number)
    ) {
      return payload.pid as number;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Gracefully restarts running extension-mode Native Hosts whose version lags behind the updated
 * package. Standalone CDP daemons and provider control hosts are left untouched because they are
 * not automatically respawned by the browser extension.
 */
export async function restartOutdatedExtensionNativeHosts(
  options: RestartExtensionNativeHostsOptions = {},
): Promise<RestartExtensionNativeHostsResult> {
  const result: RestartExtensionNativeHostsResult = {
    restarted: 0,
    deferred: 0,
    skipped: 0,
    failed: 0,
  };
  const root = options.dataDir ?? join(homedir(), '.mearl');
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return result;

  const skipPids = new Set<number>([process.pid, process.ppid]);
  if (options.skipPids) {
    for (const pid of options.skipPids) {
      if (Number.isInteger(pid) && pid > 0) skipPids.add(pid);
    }
  }
  const lockOwnerPid = readUpdateLockOwnerPid(root);
  if (lockOwnerPid !== null) skipPids.add(lockOwnerPid);

  const invokeHost = options.invokeHost ?? invokeLocalHost;
  const stopHost = options.stopHost ?? stopNativeHost;
  const browsersDir = join(root, 'browsers');
  const records = [
    ...new Map(
      liveRecords(browsersDir)
        .filter(record => record.transport === 'extension')
        .map(record => [record.pid, record]),
    ).values(),
  ];
  const initialPids = new Set(records.map(record => record.pid));
  const restartedPids = new Set<number>();

  for (const record of records) {
    if (skipPids.has(record.pid)) {
      result.skipped += 1;
      continue;
    }
    if (
      options.targetVersion &&
      typeof record.nativeHostVersion === 'string' &&
      record.nativeHostVersion === options.targetVersion
    ) {
      result.skipped += 1;
      continue;
    }
    const socketPath = record.socketPath;
    if (typeof socketPath !== 'string' || !isAbsolute(socketPath)) {
      result.skipped += 1;
      continue;
    }
    try {
      const response = (await invokeHost(
        'host_restart',
        options.targetVersion ? { targetVersion: options.targetVersion } : {},
        { socketPath, timeoutSec: 3 },
      )) as { status?: unknown } | null;
      if (response?.status === 'restarting') {
        result.restarted += 1;
        restartedPids.add(record.pid);
      } else if (response?.status === 'deferred') result.deferred += 1;
      else result.skipped += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('Unsupported action') || message.includes('Unknown action')) {
        try {
          await stopHost(record);
          result.restarted += 1;
          restartedPids.add(record.pid);
        } catch {
          result.failed += 1;
        }
      } else {
        result.failed += 1;
      }
    }
  }

  // Wait briefly for browser extensions to reconnect to the updated Native Host before
  // follow-up setup commands (such as preset status) probe the browser registry.
  const reconnectTimeoutMs = options.reconnectTimeoutMs ?? 4_000;
  if (restartedPids.size > 0 && reconnectTimeoutMs > 0) {
    const pollMs = Math.max(10, options.reconnectPollMs ?? 150);
    const wait =
      options.sleep ??
      (async (ms: number) => {
        await setTimeout(ms);
      });
    const deadline = Date.now() + reconnectTimeoutMs;
    while (Date.now() < deadline) {
      const reconnectedPids = new Set(
        liveRecords(browsersDir)
          .filter(
            record =>
              record.transport === 'extension' &&
              !initialPids.has(record.pid) &&
              typeof record.socketPath === 'string' &&
              isAbsolute(record.socketPath),
          )
          .map(record => record.pid),
      );
      if (reconnectedPids.size >= restartedPids.size) break;
      await wait(Math.min(pollMs, Math.max(1, deadline - Date.now())));
    }
  }

  return result;
}

/** Remove the default Mearl data directory after its runtime owners have stopped. */
export async function cleanupUninstalledRuntime(): Promise<void> {
  const root = join(homedir(), '.mearl');
  const data = lstatSync(root, { throwIfNoEntry: false });
  const removeData = () => {
    const current = lstatSync(root, { throwIfNoEntry: false });
    if (current && (!data || current.dev !== data.dev || current.ino !== data.ino))
      throw new Error('The Mearl data directory changed during uninstall. Rerun the uninstall.');
    if (current?.isDirectory()) {
      assertOtherRuntimesStopped(root);
      if (nativeHosts(root).length)
        throw new Error('A Mearl Native Host started during uninstall. Rerun the uninstall.');
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  };
  if (data?.isDirectory()) {
    assertOtherRuntimesStopped(root);
    for (const record of nativeHosts(root)) await stopNativeHost(record);
  }

  const registry = relative(root, pluginDirectory());
  const usesMearlDirectory =
    registry !== '..' && !registry.startsWith(`..${sep}`) && !isAbsolute(registry);
  if (data?.isDirectory() || !usesMearlDirectory)
    await cleanupPluginRuntime({ removeData, defaultRegistry: join(root, 'plugins') });
  else removeData();
}

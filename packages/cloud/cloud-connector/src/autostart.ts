import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { CONNECTOR_AUTOSTART_UNAVAILABLE_PREFIX } from '@mearl/cloud-types';
import {
  CONNECTOR_AUTOSTART_UNIT_MARKER,
  connectorAutostartDirectory,
  connectorAutostartFor,
  findExecutable,
  installedConnectorUnit,
  isDaemonRecordAlive,
  isAlive,
  npmExecEnvironment,
  readOptionalConnectorFile as readOptional,
  readRecord,
  runUserSystemctl as systemctl,
  withRecordLock,
  type ConnectorAutostartEnrollment as Enrollment,
} from '@mearl/daemon-core';
import { resolveConnectorHealth, stopDaemon, type ConnectorRecord } from './daemon.js';
import { isWebSocketEndpoint, parseConnectorEndpoint } from './endpoint.js';
import { configFileFor } from './paths.js';

const START_TIMEOUT_MS = 60_000;
const USER_MANAGER_PROBE_TIMEOUT_MS = 3_000;
const waitBuffer = new Int32Array(new SharedArrayBuffer(4));

function writePrivate(file: string, contents: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, contents, { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

function configured(item: Enrollment | undefined): item is Enrollment {
  return process.platform === 'linux' && item !== undefined && existsSync(item.endpointFile);
}

export function hasAutostart(serverUrl: string): boolean {
  return configured(connectorAutostartFor(serverUrl));
}

function systemdArgument(value: string): string {
  if (/[\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Service paths and arguments must not contain control characters.');
  }
  const escaped = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%');
  return `"${escaped}"`;
}

function installRuntime(version: string): string {
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?(?:\+[a-zA-Z0-9.-]+)?$/.test(version)) {
    throw new Error('Autostart requires a published version of @mearl/cloud-connector.');
  }
  const root = join(connectorAutostartDirectory(), 'runtime', version);
  const entry = join(root, 'node_modules', '@mearl', 'cloud-connector', 'dist', 'cli.js');
  return withRecordLock(root, () => {
    if (existsSync(entry)) return entry;
    const npm = findExecutable('npm', { extraDirectories: [dirname(process.execPath)] });
    if (!npm) throw new Error('npm is needed to install a durable Cloud Connector runtime.');
    const stage = `${root}.${randomUUID()}.tmp`;
    mkdirSync(stage, { mode: 0o700 });
    try {
      const result = spawnSync(
        npm,
        [
          'install',
          '--prefix',
          stage,
          '--global=false',
          '--ignore-scripts',
          '--omit=dev',
          '--no-audit',
          '--no-fund',
          `@mearl/cloud-connector@${version}`,
        ],
        { env: npmExecEnvironment(), stdio: 'ignore', timeout: 120_000 },
      );
      const stagedEntry = join(
        stage,
        'node_modules',
        '@mearl',
        'cloud-connector',
        'dist',
        'cli.js',
      );
      if (result.error || result.status !== 0 || !existsSync(stagedEntry)) {
        throw new Error(
          `Could not install @mearl/cloud-connector@${version} for autostart. Check npm registry access.`,
        );
      }
      renameSync(stage, root);
      return entry;
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  });
}

function renderUnit(item: Enrollment, entry: string, nativeHost: string, args: string[]): string {
  const path = [
    ...new Set([
      dirname(resolve(nativeHost)),
      dirname(process.execPath),
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
    ]),
  ].join(':');
  const env = [`PATH=${path}`];
  for (const key of ['MEARL_CONNECTOR_ID', 'MEARL_CONNECTOR_NAME', 'MEARL_CHROME_PATH']) {
    const value = process.env[key];
    if (value) env.push(`${key}=${value}`);
  }
  const command = [`:${process.execPath}`, entry, '--server-url-file', item.endpointFile, ...args];
  return [
    CONNECTOR_AUTOSTART_UNIT_MARKER,
    '[Unit]',
    'Description=Mearl Cloud Connector',
    '',
    '[Service]',
    'Type=simple',
    ...env.map(value => `Environment=${systemdArgument(value)}`),
    `ExecStart=${command.map(systemdArgument).join(' ')}`,
    'UMask=0077',
    'Restart=on-failure',
    'RestartSec=5s',
    // Native hosts and Chrome instances manage their own lifetimes.
    'KillMode=process',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

function waitForConnection(item: Enrollment, serverUrl: string, currentPid?: number): void {
  const deadline = Date.now() + START_TIMEOUT_MS;
  const pid = currentPid ?? Number(systemctl('show', '--property=MainPID', '--value', item.name));
  while (pid > 0 && Date.now() < deadline) {
    const record = readRecord<ConnectorRecord>(configFileFor(serverUrl));
    if (record?.pid === pid && isDaemonRecordAlive(record)) {
      if (record.lastHeartbeatAt && resolveConnectorHealth(record) === 'healthy') return;
      if (record.connectionState === 'failed') break;
    } else if (!isAlive(pid)) {
      break;
    }
    Atomics.wait(waitBuffer, 0, 0, 200);
  }
  throw new Error(
    `The connector did not establish a connection. Inspect journalctl --user -u ${item.name}.`,
  );
}

function autostartUnavailable(reason: string): false {
  console.warn(`${CONNECTOR_AUTOSTART_UNAVAILABLE_PREFIX}${reason}`);
  return false;
}

export function startAutostart(serverUrl: string, args: string[], version: string): boolean {
  const normalized = serverUrl.trim();
  const endpoint = parseConnectorEndpoint(normalized);
  const item = connectorAutostartFor(normalized);
  if (!item || !endpoint || !isWebSocketEndpoint(endpoint) || /\s/.test(normalized)) {
    throw new Error('Autostart requires a reusable ws:// or wss:// URL.');
  }
  if (process.platform !== 'linux') {
    return autostartUnavailable(
      'Linux systemd user services are required. Continuing in the background without reboot recovery.',
    );
  }

  return withRecordLock(item.endpointFile, () => {
    const previous = readOptional(item.endpointFile);
    if (previous !== undefined && previous.trim() !== normalized) {
      throw new Error(
        'Stop the existing autostart connection for this server before changing its URL.',
      );
    }
    const manager = spawnSync('systemctl', ['--user', 'show', '--property=Version', '--value'], {
      stdio: 'ignore',
      timeout: USER_MANAGER_PROBE_TIMEOUT_MS,
    });
    if (manager.status !== 0) {
      if (previous !== undefined) {
        throw new Error(
          'The systemd user manager is unavailable for the existing autostart connection.',
        );
      }
      return autostartUnavailable(
        'The systemd user manager is unavailable. Continuing in the background without reboot recovery.',
      );
    }
    const previousUnit = installedConnectorUnit(item);
    if (previous === undefined && previousUnit !== undefined) {
      throw new Error(
        `The service file for ${item.name} already exists without a connector enrollment.`,
      );
    }

    const existing = readRecord<ConnectorRecord>(configFileFor(normalized));
    const reuse = existing && isDaemonRecordAlive(existing) ? existing : null;
    if (reuse) waitForConnection(item, normalized, reuse.pid);
    if (previous !== undefined && previousUnit !== undefined) {
      if (!reuse) {
        systemctl('daemon-reload');
        systemctl('start', item.name);
        waitForConnection(item, normalized);
      }
      systemctl('enable', item.name);
      console.log(`[CloudConnector] Connected; autostart enabled (${item.name})`);
      return true;
    }

    const nativeHost =
      findExecutable('mearl-native-host') ??
      findExecutable('mearl-native-host', {
        extraDirectories: [join(homedir(), '.local', 'bin'), join(homedir(), '.npm-global', 'bin')],
      });
    if (!nativeHost) {
      return autostartUnavailable(
        'Install Mearl Native Host to enable autostart. Continuing in the background without reboot recovery.',
      );
    }
    const unit = renderUnit(item, installRuntime(version), nativeHost, args);
    try {
      writePrivate(item.endpointFile, `${normalized}\n`);
      writePrivate(item.unitFile, unit);
      systemctl('daemon-reload');
      if (!reuse) {
        systemctl('start', item.name);
        waitForConnection(item, normalized);
      }
      systemctl('enable', item.name);
    } catch (error) {
      try {
        systemctl('disable', '--now', item.name);
      } catch {
        // Removing the files also prevents recovery after reboot if the user manager disappeared.
      } finally {
        rmSync(item.unitFile, { force: true });
        rmSync(item.endpointFile, { force: true });
        try {
          systemctl('daemon-reload');
        } catch {
          /* Preserve the enrollment failure. */
        }
      }
      throw error;
    }
    console.log(`[CloudConnector] Connected; autostart enabled (${item.name})`);
    console.log(
      '[CloudConnector] Availability before login depends on the host starting its systemd user manager at boot.',
    );
    return true;
  });
}

export async function restartAutostart(serverUrl: string): Promise<boolean> {
  const item = connectorAutostartFor(serverUrl);
  if (!configured(item)) return false;
  const before = readOptional(item.endpointFile)?.trim();
  if (!before) return false;
  if (before !== serverUrl.trim()) {
    throw new Error(
      'Stop the existing autostart connection for this server before changing its URL.',
    );
  }
  if (!installedConnectorUnit(item)) {
    throw new Error(
      'The autostart service is missing. Run start --autostart to repair the enrollment.',
    );
  }
  const current = readRecord(configFileFor(before));
  if (
    current &&
    isDaemonRecordAlive(current) &&
    !Number(systemctl('show', '--property=MainPID', '--value', item.name))
  ) {
    // An enrollment can adopt a connection started before the unit was installed.
    await stopDaemon(before, current.pid);
  }
  return withRecordLock(item.endpointFile, () => {
    const savedUrl = readOptional(item.endpointFile)?.trim();
    if (savedUrl !== before)
      throw new Error('The autostart enrollment changed during restart. Retry the command.');
    systemctl('restart', item.name);
    waitForConnection(item, savedUrl);
    return true;
  });
}

export function autostartLogs(serverUrl: string): boolean {
  const item = connectorAutostartFor(serverUrl);
  if (!configured(item) || readOptional(item.endpointFile)?.trim() !== serverUrl.trim())
    return false;
  const result = spawnSync('journalctl', ['--user', '-u', item.name, '-n', '50', '--no-pager'], {
    stdio: 'inherit',
    timeout: START_TIMEOUT_MS,
  });
  if (result.error || result.status !== 0)
    throw new Error('Could not read the connector service journal.');
  return true;
}

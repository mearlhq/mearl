import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { hashKey, keyedConfigFile, keyedDir } from './paths.js';
import { isDaemonRecordAlive, readRecord, removeRecordIfPid, withRecordLock } from './registry.js';

export const CONNECTOR_AUTOSTART_UNIT_MARKER = '# Mearl Cloud Connector autostart';
const PREFIX = 'mearl-cloud-connector-';
const ENTRY = /^[a-f0-9]{16}\.url$/;

export interface ConnectorAutostartEnrollment {
  name: string;
  endpointFile: string;
  unitFile: string;
}

export function connectorAutostartDirectory(): string {
  return keyedDir('connector-autostart');
}

function enrollment(key: string): ConnectorAutostartEnrollment {
  const config = process.env.XDG_CONFIG_HOME;
  const configHome = config && isAbsolute(config) ? config : join(homedir(), '.config');
  const name = `${PREFIX}${key}.service`;
  return {
    name,
    endpointFile: join(connectorAutostartDirectory(), `${key}.url`),
    unitFile: join(configHome, 'systemd', 'user', name),
  };
}

export function connectorAutostartFor(serverUrl: string): ConnectorAutostartEnrollment | undefined {
  if (!/^wss?:\/\//i.test(serverUrl.trim())) return undefined;
  let endpoint: URL;
  try {
    endpoint = new URL(serverUrl);
  } catch {
    return undefined;
  }
  endpoint.searchParams.delete('token');
  endpoint.searchParams.sort();
  return enrollment(hashKey(endpoint.href));
}

export function listConnectorAutostartEnrollments(root = connectorAutostartDirectory()): string[] {
  try {
    return readdirSync(root).filter(name => ENTRY.test(name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export function readOptionalConnectorFile(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function runUserSystemctl(...args: string[]): string {
  const result = spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8', timeout: 60_000 });
  if (result.error || result.status !== 0) {
    throw new Error(
      `systemctl --user ${args.join(' ')} failed. Check the user systemd session and service journal.`,
    );
  }
  return result.stdout.trim();
}

/** Resolve the unit loaded by the manager even when a caller uses a different XDG_CONFIG_HOME. */
export function installedConnectorUnit(item: ConnectorAutostartEnrollment): string | undefined {
  const loaded = runUserSystemctl('show', '--property=FragmentPath', '--value', item.name);
  const file = loaded || item.unitFile;
  const content = readOptionalConnectorFile(file);
  if (content === undefined) return undefined;
  if (
    !isAbsolute(file) ||
    basename(file) !== item.name ||
    !content.startsWith(`${CONNECTOR_AUTOSTART_UNIT_MARKER}\n`)
  ) {
    throw new Error(`The existing service file for ${item.name} does not belong to Mearl.`);
  }
  return file;
}

function revoke(
  item: ConnectorAutostartEnrollment,
  expectedUrl?: string,
  expectedPid?: number,
): boolean {
  if (!existsSync(item.endpointFile)) return false;
  return withRecordLock(item.endpointFile, () => {
    const serverUrl = readOptionalConnectorFile(item.endpointFile)?.trim();
    if (!serverUrl || (expectedUrl !== undefined && serverUrl !== expectedUrl)) return false;
    const recordFile = keyedConfigFile('connectors', serverUrl);
    const record = readRecord(recordFile);
    if (expectedPid !== undefined && (record?.pid !== expectedPid || !isDaemonRecordAlive(record)))
      return false;
    const unit = installedConnectorUnit(item);
    if (unit) {
      runUserSystemctl('disable', '--now', item.name);
    }
    // The unit may have enrolled an already-running connector. Withdraw its
    // registry ownership before another enrollment can adopt a stopping process.
    if (record && isDaemonRecordAlive(record) && readRecord(recordFile)?.pid === record.pid) {
      try {
        process.kill(record.pid, 'SIGTERM');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
      if (
        !removeRecordIfPid(recordFile, record.pid) &&
        readRecord(recordFile)?.pid === record.pid &&
        isDaemonRecordAlive(record)
      ) {
        throw new Error(
          'Could not release the stopping connector record. Retry after the process exits.',
        );
      }
    }
    if (unit) {
      rmSync(unit, { force: true });
      runUserSystemctl('daemon-reload');
    }
    rmSync(item.endpointFile, { force: true });
    return true;
  });
}

export function stopConnectorAutostart(serverUrl: string, expectedPid?: number): boolean {
  if (process.platform !== 'linux') return false;
  const item = connectorAutostartFor(serverUrl);
  return item ? revoke(item, serverUrl.trim(), expectedPid) : false;
}

export function stopAllConnectorAutostart(): number {
  if (process.platform !== 'linux') return 0;
  let stopped = 0;
  for (const file of listConnectorAutostartEnrollments()) {
    if (revoke(enrollment(file.slice(0, -4)))) stopped++;
  }
  return stopped;
}

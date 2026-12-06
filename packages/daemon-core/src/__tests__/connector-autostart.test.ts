import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  CONNECTOR_AUTOSTART_UNIT_MARKER,
  connectorAutostartFor,
  stopAllConnectorAutostart,
  stopConnectorAutostart,
} from '../connector-autostart.js';

const fixture = vi.hoisted(() => ({
  home: '',
  spawn: vi.fn(),
  record: vi.fn(),
  alive: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('node:child_process', async importOriginal => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync: fixture.spawn,
}));
vi.mock('../paths.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../paths.js')>()),
  keyedDir: (subdir: string) => join(fixture.home, '.mearl', subdir),
}));
vi.mock('../registry.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../registry.js')>()),
  readRecord: fixture.record,
  isDaemonRecordAlive: fixture.alive,
  removeRecordIfPid: fixture.remove,
}));

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const url = 'wss://relay.example.test/ws?token=current';

beforeEach(() => {
  fixture.home = mkdtempSync(join(tmpdir(), 'mearl-systemd-'));
  vi.stubEnv('XDG_CONFIG_HOME', join(fixture.home, 'configuration'));
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
});

afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  rmSync(fixture.home, { recursive: true, force: true });
});

function saveEnrollment(savedUrl = url) {
  const item = connectorAutostartFor(savedUrl)!;
  for (const file of [item.endpointFile, item.unitFile]) {
    mkdirSync(dirname(file), { recursive: true });
  }
  writeFileSync(item.endpointFile, savedUrl, { mode: 0o600 });
  writeFileSync(item.unitFile, `${CONNECTOR_AUTOSTART_UNIT_MARKER}\n[Unit]\n`);
  fixture.spawn.mockImplementation((_name, args: string[]) => ({
    status: 0,
    stdout: args.includes('--property=FragmentPath') ? item.unitFile : '',
  }));
  return item;
}

it('finds the service registered with another XDG config directory and cancels boot recovery', () => {
  const item = saveEnrollment();
  vi.stubEnv('XDG_CONFIG_HOME', join(fixture.home, 'another-config'));
  expect(stopConnectorAutostart(url)).toBe(true);
  expect(fixture.spawn).toHaveBeenCalledWith(
    'systemctl',
    ['--user', 'disable', '--now', item.name],
    expect.any(Object),
  );
  expect(existsSync(item.unitFile)).toBe(false);
  expect(existsSync(item.endpointFile)).toBe(false);
});

it('preserves the enrolled URL when a stale token or PID is passed to stop', () => {
  const item = saveEnrollment();
  expect(stopConnectorAutostart(url.replace('current', 'old'))).toBe(false);
  expect(stopConnectorAutostart(url, 12345)).toBe(false);
  expect(fixture.spawn).not.toHaveBeenCalled();
  expect(existsSync(item.endpointFile)).toBe(true);
});

it('revokes an offline enrollment with stop all', () => {
  const item = saveEnrollment();
  stopAllConnectorAutostart();
  expect(existsSync(item.unitFile)).toBe(false);
  expect(existsSync(item.endpointFile)).toBe(false);
});

it('withdraws an adopted process while the enrollment lock still excludes a new start', () => {
  const item = saveEnrollment();
  fixture.record.mockReturnValue({ pid: 54321 });
  fixture.alive.mockReturnValue(true);
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  fixture.remove.mockImplementation(() => {
    expect(existsSync(`${item.endpointFile}.registry.lock`)).toBe(true);
    expect(existsSync(item.endpointFile)).toBe(true);
    return true;
  });
  expect(stopConnectorAutostart(url)).toBe(true);
  expect(kill).toHaveBeenCalledWith(54321, 'SIGTERM');
  expect(fixture.remove).toHaveBeenCalledWith(expect.any(String), 54321);
});

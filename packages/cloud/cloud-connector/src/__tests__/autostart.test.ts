import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasAutostart, restartAutostart, startAutostart } from '../autostart.js';

const fixture = vi.hoisted(() => ({
  home: '',
  spawn: vi.fn(),
  record: vi.fn(),
  alive: vi.fn(),
  executable: vi.fn(),
}));

vi.mock('node:child_process', async importOriginal => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawnSync: fixture.spawn,
}));
vi.mock('@mearl/daemon-core', async importOriginal => {
  const actual = await importOriginal<typeof import('@mearl/daemon-core')>();
  return {
    ...actual,
    connectorAutostartDirectory: () => join(fixture.home, '.mearl', 'connector-autostart'),
    connectorAutostartFor: (url: string) => {
      const entry = actual.connectorAutostartFor(url);
      if (!entry) return undefined;
      return {
        ...entry,
        endpointFile: join(
          fixture.home,
          '.mearl',
          'connector-autostart',
          entry.endpointFile.split(/[\\/]/).at(-1)!,
        ),
      };
    },
    findExecutable: fixture.executable,
    readRecord: fixture.record,
    isAlive: fixture.alive,
    isDaemonRecordAlive: (record: { pid: number }) => fixture.alive(record.pid),
  };
});

const URL = 'wss://cloud.example.test/ws?region=dev&token=private-fixture';
const savedRoot = () => join(fixture.home, '.mearl', 'connector-autostart');
const unitRoot = () => join(fixture.home, 'config', 'systemd', 'user');
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const result = (status: number, stdout = '') => ({ status, stdout, stderr: '' });

function healthy(pid: number) {
  const now = new Date().toISOString();
  return { pid, connectionState: 'connected', connectedAt: now, lastHeartbeatAt: now };
}

function systemdFixture({ existing = false, handshake = true, enable = true } = {}) {
  let connector: ReturnType<typeof healthy> | undefined = existing ? healthy(9876) : undefined;
  fixture.record.mockImplementation(() => connector);
  fixture.alive.mockImplementation(pid => pid === connector?.pid);
  fixture.spawn.mockImplementation((command, args: string[]) => {
    if (command === '/usr/bin/npm') {
      const entry = join(
        args[args.indexOf('--prefix') + 1],
        'node_modules',
        '@mearl',
        'cloud-connector',
        'dist',
        'cli.js',
      );
      mkdirSync(dirname(entry), { recursive: true });
      writeFileSync(entry, '');
    }
    if (command === 'systemctl') {
      if (args.includes('--property=MainPID')) return result(0, '4321');
      if (['start', 'restart'].includes(args[1]) && handshake) connector = healthy(4321);
      if (args[1] === 'enable' && !enable) return result(1);
      if (args[1] === 'disable') connector = undefined;
    }
    return result(0);
  });
}

beforeEach(() => {
  fixture.home = mkdtempSync(join(tmpdir(), 'mearl-autostart-'));
  vi.stubEnv('XDG_CONFIG_HOME', join(fixture.home, 'config'));
  Object.defineProperty(process, 'platform', { ...originalPlatform, value: 'linux' });
  fixture.executable.mockImplementation(name => {
    return name === 'npm' ? '/usr/bin/npm' : join(fixture.home, '.npm-global', 'bin', name);
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  Object.defineProperty(process, 'platform', originalPlatform);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  rmSync(fixture.home, { recursive: true, force: true });
});

describe('connector autostart', () => {
  it.each(['darwin', 'win32'])(
    'reports unavailable autostart on %s without probing systemd',
    platform => {
      Object.defineProperty(process, 'platform', { ...originalPlatform, value: platform });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(startAutostart(URL, [], '3.4.8')).toBe(false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('without reboot recovery'));
      expect(fixture.spawn).not.toHaveBeenCalled();
    },
  );

  it('returns promptly when the Linux user manager is unavailable', () => {
    fixture.spawn.mockReturnValue(result(1));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(startAutostart(URL, [], '3.4.8')).toBe(false);
    expect(fixture.spawn).toHaveBeenCalledExactlyOnceWith(
      'systemctl',
      ['--user', 'show', '--property=Version', '--value'],
      { stdio: 'ignore', timeout: 3000 },
    );
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('user manager is unavailable'));
    expect(hasAutostart(URL)).toBe(false);
  });

  it('keeps the saved endpoint authoritative when the user manager is unavailable', () => {
    systemdFixture();
    expect(startAutostart(URL, [], '3.4.8')).toBe(true);
    fixture.spawn.mockReturnValue(result(1));
    expect(() => startAutostart(URL.replace('private-fixture', 'rotated'), [], '3.4.8')).toThrow(
      'Stop the existing autostart connection',
    );
    expect(() => startAutostart(URL, [], '3.4.8')).toThrow(
      'user manager is unavailable for the existing autostart connection',
    );
    expect(hasAutostart(URL)).toBe(true);
  });

  it('allows a normal background connection when Native Host is missing', () => {
    systemdFixture();
    fixture.executable.mockReturnValue(undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(startAutostart(URL, [], '3.4.8')).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Install Mearl Native Host'));
    expect(hasAutostart(URL)).toBe(false);
  });

  it('installs a durable runtime, keeps the URL out of service arguments, and enables only after connection', async () => {
    systemdFixture();
    expect(startAutostart(URL, ['--name', 'Worker $test%h "one"'], '3.4.6')).toBe(true);
    const unitName = readdirSync(unitRoot())[0];
    const unit = readFileSync(join(unitRoot(), unitName), 'utf8');
    const config = join(
      savedRoot(),
      readdirSync(savedRoot()).find(file => file.endsWith('.url'))!,
    );
    if (originalPlatform.value !== 'win32') expect(statSync(config).mode & 0o777).toBe(0o600);
    expect(readFileSync(config, 'utf8')).toBe(`${URL}\n`);
    expect(unit).toContain(join(fixture.home, '.npm-global', 'bin'));
    expect(unit).toContain(join(savedRoot(), 'runtime', '3.4.6'));
    expect(unit).toContain('--server-url-file');
    expect(unit).toContain('Worker $test%%h \\"one\\"');
    expect(unit).toContain(`ExecStart=":${process.execPath}"`);
    expect(unit).not.toContain('private-fixture');
    expect(
      fixture.spawn.mock.calls
        .filter(([command]) => command === 'systemctl')
        .map(([, args]) => args[1]),
    ).toEqual(['show', 'show', 'daemon-reload', 'start', 'show', 'enable']);
    startAutostart(URL, [], '3.4.6');
    expect(fixture.spawn.mock.calls.filter(([command]) => command === '/usr/bin/npm')).toHaveLength(
      1,
    );
    expect(fixture.spawn.mock.calls.filter(([, args]) => args[1] === 'start')).toHaveLength(1);
    await expect(restartAutostart(URL)).resolves.toBe(true);
    expect(hasAutostart(URL)).toBe(true);
  });

  it('reuses an already healthy manually started connector', () => {
    systemdFixture({ existing: true });
    startAutostart(URL, [], '3.4.6');
    expect(fixture.spawn.mock.calls.some(([, args]) => args[1] === 'start')).toBe(false);
    expect(hasAutostart(URL)).toBe(true);
  });

  it.each([{ handshake: false }, { enable: false }])(
    'removes enrollment when activation fails (%o)',
    options => {
      systemdFixture(options);
      expect(() => startAutostart(URL, [], '3.4.6')).toThrow();
      expect(fixture.spawn.mock.calls.some(([, args]) => args.includes('disable'))).toBe(true);
      expect(hasAutostart(URL)).toBe(false);
      expect(readdirSync(unitRoot())).toEqual([]);
    },
  );
});

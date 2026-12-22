import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DAEMON_HOME,
  hashKey,
  isLiveUnixSocket,
  keyedConfigFile,
  keyedDir,
  keyedLogFile,
  runtimeSocketDir,
} from '../paths';

const temporaryDirectories: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('DAEMON_HOME', () => {
  it('roots under the user home directory', () => {
    expect(DAEMON_HOME).toBe(join(homedir(), '.mearl'));
  });
});

describe('hashKey', () => {
  it('is the first 16 hex chars of the sha256 of the key', () => {
    const expected = createHash('sha256')
      .update('http://localhost:8080')
      .digest('hex')
      .slice(0, 16);
    expect(hashKey('http://localhost:8080')).toBe(expected);
  });

  it('produces a 16-char lowercase hex string', () => {
    expect(hashKey('anything')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('is deterministic and collision-distinct for different keys', () => {
    expect(hashKey('a')).toBe(hashKey('a'));
    expect(hashKey('a')).not.toBe(hashKey('b'));
  });
});

describe('keyed path helpers', () => {
  it('keyedDir joins the subdir under DAEMON_HOME', () => {
    expect(keyedDir('connectors')).toBe(join(DAEMON_HOME, 'connectors'));
  });

  it('keyedConfigFile derives <hash>.json inside the subdir', () => {
    const key = 'wss://cloud.example/agent';
    expect(keyedConfigFile('connectors', key)).toBe(
      join(DAEMON_HOME, 'connectors', `${hashKey(key)}.json`),
    );
  });

  it('keyedLogFile derives <hash>.log inside the subdir', () => {
    const key = 'wss://cloud.example/agent';
    expect(keyedLogFile('connectors', key)).toBe(
      join(DAEMON_HOME, 'connectors', `${hashKey(key)}.log`),
    );
  });

  it('config and log files for the same key share a basename', () => {
    const cfg = keyedConfigFile('connectors', 'k');
    const log = keyedLogFile('connectors', 'k');
    expect(cfg.replace(/\.json$/, '')).toBe(log.replace(/\.log$/, ''));
  });
});

describe('runtimeSocketDir', () => {
  it('prefers a private user-owned XDG_RUNTIME_DIR over ephemeral TMPDIR on Linux', () => {
    if (process.platform !== 'linux') return;
    const xdgDir = mkdtempSync('/tmp/mr-xdg-');
    const ephemeralTmp = mkdtempSync('/tmp/mr-task-');
    temporaryDirectories.push(xdgDir, ephemeralTmp);
    chmodSync(xdgDir, 0o700);
    vi.stubEnv('XDG_RUNTIME_DIR', xdgDir);
    vi.stubEnv('TMPDIR', ephemeralTmp);

    expect(runtimeSocketDir()).toBe(xdgDir);
  });

  it('ignores non-private or overly long XDG_RUNTIME_DIR and never selects an ephemeral TMPDIR on Linux', () => {
    if (process.platform !== 'linux') return;
    const worldReadable = mkdtempSync('/tmp/mr-pub-');
    const longDir = mkdtempSync('/tmp/mr-xdg-directory-name-exceeding-forty-eight-bytes-');
    const ephemeralTmp = mkdtempSync('/tmp/mr-task-');
    temporaryDirectories.push(worldReadable, longDir, ephemeralTmp);
    chmodSync(worldReadable, 0o755);
    chmodSync(longDir, 0o700);
    vi.stubEnv('TMPDIR', ephemeralTmp);

    for (const candidate of [worldReadable, longDir]) {
      vi.stubEnv('XDG_RUNTIME_DIR', candidate);
      const resolved = runtimeSocketDir();
      expect(resolved).not.toBe(candidate);
      expect(resolved).not.toBe(ephemeralTmp);
      expect([`/run/user/${process.getuid?.()}`, '/tmp']).toContain(resolved);
    }
  });

  it('ignores an ephemeral TMPDIR on non-Windows Unix platforms', () => {
    if (process.platform === 'win32') return;
    const ephemeralTmp = mkdtempSync('/tmp/mr-task-');
    temporaryDirectories.push(ephemeralTmp);
    vi.stubEnv('TMPDIR', ephemeralTmp);

    const resolved = runtimeSocketDir();
    expect(resolved).not.toBe(ephemeralTmp);
    if (process.platform !== 'linux') {
      expect(resolved).toBe('/tmp');
    }
  });
});

describe('isLiveUnixSocket', () => {
  it('requires a non-empty existing Unix socket path on Unix', async () => {
    expect(isLiveUnixSocket('')).toBe(false);
    if (process.platform === 'win32') {
      expect(isLiveUnixSocket('\\\\.\\pipe\\mearl-test')).toBe(true);
      return;
    }

    const directory = mkdtempSync(join(tmpdir(), 'mr-sock-'));
    temporaryDirectories.push(directory);
    const regularFile = join(directory, 'regular.sock');
    const missingFile = join(directory, 'missing.sock');
    const socketFile = join(directory, 'live.sock');
    writeFileSync(regularFile, '');

    expect(isLiveUnixSocket(missingFile)).toBe(false);
    expect(isLiveUnixSocket(regularFile)).toBe(false);

    const server = net.createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketFile, () => resolve());
    });
    try {
      expect(isLiveUnixSocket(socketFile)).toBe(true);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});

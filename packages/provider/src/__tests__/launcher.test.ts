import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { spawnMock, testHome } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  testHome: `/tmp/mearl-provider-launcher-${process.pid}`,
}));

vi.mock('node:os', () => ({
  homedir: () => testHome,
  tmpdir: () => '/tmp',
}));

vi.mock('node:child_process', () => ({
  spawn: spawnMock,
}));

import { ensureInstalledProvidersRunning } from '../launcher.js';
import { MEARL_PROVIDER_PROTOCOL_VERSION } from '../types.js';
import {
  listLiveProviders,
  liveProviderFile,
  readProviderStart,
  reapOrphanedLiveProvider,
  stopProvider,
} from '../registry.js';
import { hashKey } from '@mearl/daemon-core';

const installedDir = join(testHome, '.mearl', 'providers', 'installed');
const liveDir = join(testHome, '.mearl', 'providers', 'live');

beforeEach(() => {
  rmSync(testHome, { recursive: true, force: true });
  mkdirSync(installedDir, { recursive: true });
  mkdirSync(liveDir, { recursive: true });
  vi.stubEnv('MEARL_DEBUG', '');
  vi.useFakeTimers();
  spawnMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(testHome, { recursive: true, force: true });
});

describe('installed provider launcher', () => {
  it('prunes old orphan logs during discovery and keeps logs with a runtime owner', async () => {
    const logs = join(testHome, '.mearl', 'providers', 'logs');
    mkdirSync(logs);
    const old = new Date(Date.now() - 8 * 86400_000);
    const orphan = join(logs, `${hashKey('orphan')}.log`);
    const active = join(logs, `${hashKey('active')}.log`);
    const recent = join(logs, `${hashKey('recent')}.log`);
    for (const file of [orphan, active, recent]) writeFileSync(file, 'diagnostics');
    for (const file of [orphan, active]) utimesSync(file, old, old);
    writeFileSync(liveProviderFile('active'), JSON.stringify({ pid: process.pid }));

    await ensureInstalledProvidersRunning();
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(active)).toBe(true);
    expect(existsSync(recent)).toBe(true);
  });

  it.each([false, true])(
    'extends only external-control startup for its control-host prerequisite (%s)',
    async external => {
      const packageRoot = join(testHome, 'prerequisite-package');
      const entryPath = join(packageRoot, 'runtime.js');
      mkdirSync(packageRoot, { recursive: true });
      writeFileSync(entryPath, 'export {};');
      writeFileSync(
        join(installedDir, 'fixture.json'),
        JSON.stringify({
          providerId: 'fixture',
          name: 'Fixture',
          version: '1.0.0',
          protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
          browserType: {
            name: 'Fixture',
            inputSchema: { type: 'object', properties: {} },
            ...(external ? { controlSessionModes: ['external'] } : {}),
          },
          packageName: 'fixture-package',
          packageRoot,
          entryPath,
        }),
      );
      spawnMock.mockImplementation(() => {
        setTimeout(
          () =>
            writeFileSync(
              liveProviderFile('fixture'),
              JSON.stringify({
                pid: process.pid,
                providerId: 'fixture',
                providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
              }),
            ),
          3000,
        );
        const child = Object.assign(new EventEmitter(), { pid: process.pid, unref: vi.fn() });
        queueMicrotask(() => child.emit('spawn'));
        return child;
      });
      const result = ensureInstalledProvidersRunning(['fixture']);
      await vi.runAllTimersAsync();
      expect(await result).toEqual(external ? [] : [expect.stringContaining('within 2s')]);
      expect(spawnMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Array),
        expect.objectContaining({ stdio: ['ignore', 'ignore', 'ignore'] }),
      );
      expect(existsSync(join(testHome, '.mearl', 'providers', 'logs'))).toBe(false);
    },
  );
  it.each([undefined, MEARL_PROVIDER_PROTOCOL_VERSION - 1, MEARL_PROVIDER_PROTOCOL_VERSION])(
    'checks the running protocol %s even with an up-to-date installation',
    async providerProtocolVersion => {
      const packageRoot = join(testHome, 'live-package'),
        entryPath = join(packageRoot, 'runtime.js');
      mkdirSync(packageRoot, { recursive: true });
      writeFileSync(entryPath, 'export {};');
      writeFileSync(
        join(installedDir, 'fixture.json'),
        JSON.stringify({
          providerId: 'fixture',
          name: 'Fixture',
          version: '1.0.0',
          protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
          browserType: { name: 'Fixture', inputSchema: { type: 'object', properties: {} } },
          packageName: 'fixture-package',
          packageRoot,
          entryPath,
        }),
      );
      writeFileSync(
        liveProviderFile('fixture'),
        JSON.stringify({ pid: process.pid, providerId: 'fixture', providerProtocolVersion }),
      );
      const warnings = await ensureInstalledProvidersRunning(['fixture']);
      expect(warnings).toEqual(
        providerProtocolVersion === MEARL_PROVIDER_PROTOCOL_VERSION
          ? []
          : [expect.stringContaining('PROVIDER_PROTOCOL_MISMATCH')],
      );
      expect(spawnMock).not.toHaveBeenCalled();
    },
  );
  it('starts only selected providers and ignores unrelated broken installations', async () => {
    const packageRoot = join(testHome, 'selected-package'),
      entryPath = join(packageRoot, 'runtime.js');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(entryPath, 'export {};');
    writeFileSync(
      join(installedDir, 'selected.json'),
      JSON.stringify({
        providerId: 'selected',
        name: 'Selected',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: { name: 'Browser', inputSchema: { type: 'object', properties: {} } },
        packageName: 'test-selected',
        packageRoot,
        entryPath,
      }),
    );
    writeFileSync(
      join(installedDir, 'unrelated.json'),
      JSON.stringify({ providerId: 'unrelated', packageRoot: 'missing' }),
    );
    spawnMock.mockImplementation(() => {
      writeFileSync(
        liveProviderFile('selected'),
        JSON.stringify({
          pid: process.pid,
          providerId: 'selected',
          providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        }),
      );
      const child = Object.assign(new EventEmitter(), { pid: process.pid, unref: vi.fn() });
      queueMicrotask(() => child.emit('spawn'));
      return child;
    });
    const result = ensureInstalledProvidersRunning(['selected']);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual([]);
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock.mock.calls[0]?.[1]).toEqual([entryPath]);
  });
  it('starts an installed on-demand provider and waits for its live record', async () => {
    const packageRoot = join(testHome, 'fixture-package');
    const entryPath = join(packageRoot, 'runtime.js');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(entryPath, 'export {};\n');
    writeFileSync(
      join(installedDir, 'fixture.json'),
      JSON.stringify({
        providerId: 'fixture',
        name: 'Fixture provider',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: {
          name: 'Fixture browser',
          inputSchema: { type: 'object', properties: {} },
        },
        packageName: '@example/provider-fixture',
        packageRoot,
        entryPath,
      }),
    );
    spawnMock.mockImplementation(() => {
      writeFileSync(
        liveProviderFile('fixture'),
        JSON.stringify({
          pid: process.pid,
          providerId: 'fixture',
          providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        }),
      );
      const child = new EventEmitter() as EventEmitter & {
        pid: number;
        unref: ReturnType<typeof vi.fn>;
      };
      child.pid = process.pid;
      child.unref = vi.fn();
      queueMicrotask(() => child.emit('spawn'));
      return child;
    });

    const resultPromise = ensureInstalledProvidersRunning();
    await vi.runAllTimersAsync();

    await expect(resultPromise).resolves.toEqual([]);
    expect(spawnMock).toHaveBeenCalledWith(
      process.execPath,
      [entryPath],
      expect.objectContaining({
        cwd: packageRoot,
        detached: true,
      }),
    );
  });

  it('reports an invalid manifest without executing it', async () => {
    writeFileSync(
      join(installedDir, 'invalid.json'),
      JSON.stringify({
        providerId: 'invalid',
        name: 'Invalid provider',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: {
          name: 'Invalid browser',
          inputSchema: { type: 'object', properties: {} },
        },
        packageName: '@example/provider-invalid',
        packageRoot: 'relative/package',
        entryPath: 'relative/package/runtime.js',
      }),
    );

    await expect(ensureInstalledProvidersRunning()).resolves.toEqual([
      'provider invalid: packageRoot must be an absolute path',
    ]);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('reports a missing package entry without breaking provider discovery', async () => {
    const packageRoot = join(testHome, 'malformed-package');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(
      join(installedDir, 'malformed.json'),
      JSON.stringify({
        providerId: 'malformed',
        name: 'Malformed provider',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: {
          name: 'Malformed browser',
          inputSchema: { type: 'object', properties: {} },
        },
        packageName: '@example/provider-malformed',
        packageRoot,
        entryPath: join(packageRoot, 'missing.js'),
      }),
    );

    await expect(ensureInstalledProvidersRunning()).resolves.toEqual([
      'provider malformed: entryPath does not exist or is not a file',
    ]);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('coalesces concurrent startup requests for the same provider', async () => {
    const packageRoot = join(testHome, 'fixture-package');
    const entryPath = join(packageRoot, 'runtime.js');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(entryPath, 'export {};\n');
    writeFileSync(
      join(installedDir, 'fixture.json'),
      JSON.stringify({
        providerId: 'fixture',
        name: 'Fixture provider',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: {
          name: 'Fixture browser',
          inputSchema: { type: 'object', properties: {} },
        },
        packageName: '@example/provider-fixture',
        packageRoot,
        entryPath,
      }),
    );
    spawnMock.mockImplementation(() => {
      const child = new EventEmitter() as EventEmitter & {
        pid: number;
        unref: ReturnType<typeof vi.fn>;
      };
      child.pid = process.pid;
      child.unref = vi.fn();
      queueMicrotask(() => child.emit('spawn'));
      setTimeout(() => {
        writeFileSync(
          liveProviderFile('fixture'),
          JSON.stringify({
            pid: process.pid,
            providerId: 'fixture',
            providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
          }),
        );
      }, 100);
      return child;
    });

    const first = ensureInstalledProvidersRunning();
    const second = ensureInstalledProvidersRunning();
    await vi.runAllTimersAsync();

    await expect(first).resolves.toEqual([]);
    await expect(second).resolves.toEqual([]);
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it('reaps and restarts a live provider whose Unix socket has vanished', async () => {
    if (process.platform === 'win32') return;
    const packageRoot = join(testHome, 'orphaned-package');
    const entryPath = join(packageRoot, 'runtime.js');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(entryPath, 'export {};\n');
    writeFileSync(
      join(installedDir, 'fixture.json'),
      JSON.stringify({
        providerId: 'fixture',
        name: 'Fixture provider',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: {
          name: 'Fixture browser',
          inputSchema: { type: 'object', properties: {} },
        },
        packageName: '@example/provider-fixture',
        packageRoot,
        entryPath,
      }),
    );
    const vanishedSocket = join(testHome, 'vanished.sock');
    const freshSocket = join(testHome, 'fresh.sock');
    const server = net.createServer();
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(freshSocket, () => resolve());
    });
    try {
      writeFileSync(
        liveProviderFile('fixture'),
        JSON.stringify({
          pid: process.pid,
          providerId: 'fixture',
          providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
          socketPath: vanishedSocket,
        }),
      );
      expect(listLiveProviders()).toEqual([]);
      expect(existsSync(liveProviderFile('fixture'))).toBe(true);

      spawnMock.mockImplementation(() => {
        const child = new EventEmitter() as EventEmitter & {
          pid: number;
          unref: ReturnType<typeof vi.fn>;
        };
        child.pid = process.pid;
        child.unref = vi.fn();
        queueMicrotask(() => child.emit('spawn'));
        setTimeout(() => {
          writeFileSync(
            liveProviderFile('fixture'),
            JSON.stringify({
              pid: process.pid,
              providerId: 'fixture',
              providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
              socketPath: freshSocket,
            }),
          );
        }, 100);
        return child;
      });

      const result = ensureInstalledProvidersRunning(['fixture']);
      await vi.runAllTimersAsync();
      await expect(result).resolves.toEqual([]);
      expect(spawnMock).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('terminates distinct-PID orphaned providers in reapOrphanedLiveProvider and stopProvider, tolerating EPERM', () => {
    if (process.platform === 'win32') return;
    const distinctPid = process.pid + 100_000;
    const vanishedSocket = join(testHome, 'vanished-distinct.sock');
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === distinctPid && signal === 0) return true;
      if (pid === distinctPid && signal === 'SIGTERM') return true;
      return true;
    });
    try {
      writeFileSync(
        liveProviderFile('orphan-stop'),
        JSON.stringify({
          pid: distinctPid,
          providerId: 'orphan-stop',
          providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
          socketPath: vanishedSocket,
        }),
      );
      expect(stopProvider('orphan-stop')).toBe(true);
      expect(killSpy).toHaveBeenCalledWith(distinctPid, 'SIGTERM');

      killSpy.mockClear();
      expect(reapOrphanedLiveProvider('orphan-stop')).toBe(true);
      expect(killSpy).toHaveBeenCalledWith(distinctPid, 'SIGTERM');
      expect(existsSync(liveProviderFile('orphan-stop'))).toBe(false);

      killSpy.mockImplementation((pid, signal) => {
        if (pid === distinctPid && signal === 0) return true;
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      });
      writeFileSync(
        liveProviderFile('orphan-eperm'),
        JSON.stringify({
          pid: distinctPid,
          providerId: 'orphan-eperm',
          providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
          socketPath: vanishedSocket,
        }),
      );
      expect(reapOrphanedLiveProvider('orphan-eperm')).toBe(true);
      expect(existsSync(liveProviderFile('orphan-eperm'))).toBe(false);
    } finally {
      killSpy.mockRestore();
    }
  });

  it('rejects a provider before spawning when host Node.js does not satisfy engines.node', async () => {
    const packageRoot = join(testHome, 'engine-mismatch-package');
    const entryPath = join(packageRoot, 'runtime.js');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(entryPath, 'export {};');
    writeFileSync(
      join(packageRoot, 'package.json'),
      JSON.stringify({ name: 'fixture-package', engines: { node: '>=99.0.0' } }),
    );
    writeFileSync(
      join(installedDir, 'fixture.json'),
      JSON.stringify({
        providerId: 'fixture',
        name: 'Fixture',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: { name: 'Fixture', inputSchema: { type: 'object', properties: {} } },
        packageName: 'fixture-package',
        packageRoot,
        entryPath,
      }),
    );

    const warnings = await ensureInstalledProvidersRunning(['fixture']);
    expect(warnings).toEqual([
      expect.stringContaining(
        `requires Node.js >=99.0.0, but host is running Node.js ${process.versions.node}`,
      ),
    ]);
    expect(spawnMock).not.toHaveBeenCalled();

    // When a compatible live provider is already running, skip the spawn-time engine warning.
    writeFileSync(
      liveProviderFile('fixture'),
      JSON.stringify({
        pid: process.pid,
        providerId: 'fixture',
        providerProtocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
      }),
    );
    await expect(ensureInstalledProvidersRunning(['fixture'])).resolves.toEqual([]);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('fails fast when a spawned provider process exits before becoming ready', async () => {
    const packageRoot = join(testHome, 'early-exit-package');
    const entryPath = join(packageRoot, 'runtime.js');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(entryPath, 'export {};');
    writeFileSync(
      join(installedDir, 'fixture.json'),
      JSON.stringify({
        providerId: 'fixture',
        name: 'Fixture',
        version: '1.0.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        browserType: { name: 'Fixture', inputSchema: { type: 'object', properties: {} } },
        packageName: 'fixture-package',
        packageRoot,
        entryPath,
      }),
    );
    const deadPid = 999_999_999;
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === deadPid && signal === 0)
        throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      return true;
    });
    spawnMock.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), { pid: deadPid, unref: vi.fn() });
      queueMicrotask(() => child.emit('spawn'));
      return child;
    });
    try {
      const result = ensureInstalledProvidersRunning(['fixture']);
      await vi.advanceTimersByTimeAsync(250);
      expect(await result).toEqual([expect.stringContaining('exited before becoming ready')]);
      expect(readProviderStart('fixture')).toBeNull();
    } finally {
      killSpy.mockRestore();
    }
  });
});

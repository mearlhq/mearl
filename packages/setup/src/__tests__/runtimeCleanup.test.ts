import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeRecord } from '@mearl/daemon-core';

let home: string;
let customRegistry = false;
const state = vi.hoisted(() => ({ home: '/tmp/mearl-cleanup-unused' }));
vi.mock('node:os', async importOriginal => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: () => state.home,
}));
vi.mock('@mearl/client/plugin', () => ({
  cleanupPluginRuntime: vi.fn(async ({ removeData }: { removeData: () => void }) => removeData()),
  pluginDirectory: () => join(home, customRegistry ? 'custom' : '.mearl/plugins'),
}));
vi.mock('@mearl/provider/host', () => ({ listInstalledProviders: () => [] }));
import {
  cleanupUninstalledRuntime,
  restartOutdatedExtensionNativeHosts,
} from '../runtimeCleanup.js';
import { cleanupPluginRuntime } from '@mearl/client/plugin';

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'mearl-setup-cleanup-'));
  state.home = home;
  customRegistry = false;
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  vi.clearAllMocks();
});
function file(path: string) {
  const target = join(home, '.mearl', path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, 'content');
  return target;
}

it('deletes the entire data directory, including preset resources and user data', async () => {
  for (const path of [
    'capabilities/active-node.json',
    'capabilities/rollback.json',
    'capabilities/installations/receipt.json',
    'capabilities/blobs/resource.bin',
    'cli-auto-update-state.json',
    'chrome-extension/manifest.json',
    'plugins/.host/state/preferences.json',
    'providers/data/private.json',
    'providers/live/aaaaaaaaaaaaaaaa.json',
    'providers/installed/incomplete.json',
    'notes/note.json',
    'config.json',
    'managed-profiles/profile/data',
    'plugin-pages/aaaaaaaaaaaaaaaa.json.d/persistent-bbbbbbbbbbbbbbbb.json',
    'unknown/old-file',
  ])
    file(path);
  const sibling = join(home, 'other.txt');
  writeFileSync(sibling, 'outside Mearl');
  await cleanupUninstalledRuntime();
  expect(cleanupPluginRuntime).toHaveBeenCalledExactlyOnceWith({
    removeData: expect.any(Function),
    defaultRegistry: join(home, '.mearl', 'plugins'),
  });
  expect(existsSync(join(home, '.mearl'))).toBe(false);
  expect(existsSync(sibling)).toBe(true);
  await cleanupUninstalledRuntime();
  expect(existsSync(join(home, '.mearl'))).toBe(false);
});

it('deletes default data with a separate plugin registry without recursively deleting that registry', async () => {
  customRegistry = true;
  const external = join(home, 'custom');
  mkdirSync(external);
  writeFileSync(join(external, 'personal.txt'), 'personal');
  file('notes/note.json');
  await cleanupUninstalledRuntime();
  expect(cleanupPluginRuntime).toHaveBeenCalledExactlyOnceWith({
    removeData: expect.any(Function),
    defaultRegistry: join(home, '.mearl', 'plugins'),
  });
  expect(existsSync(join(home, '.mearl'))).toBe(false);
  expect(existsSync(join(external, 'personal.txt'))).toBe(true);
});

it('unlinks a symlinked data directory without traversing it', async () => {
  const target = join(home, 'target');
  mkdirSync(target);
  const userData = join(target, 'personal.txt');
  writeFileSync(userData, 'personal');
  symlinkSync(target, join(home, '.mearl'), 'junction');
  await cleanupUninstalledRuntime();
  expect(existsSync(join(home, '.mearl'))).toBe(false);
  expect(existsSync(userData)).toBe(true);
  expect(cleanupPluginRuntime).not.toHaveBeenCalled();
});

it.each([
  ['providers/live', 'Providers are still running'],
  ['providers/starting', 'Providers are still running'],
  ['managed-browsers', 'Managed browsers are still running'],
  ['connectors', 'Cloud connectors are still running'],
  ['browsers', 'Could not stop Mearl Native Host'],
])(
  'retains the directory while %s has an owner that cannot be stopped',
  async (directory, error) => {
    const note = file('notes/note.json');
    const lease = file(`${directory}/aaaaaaaaaaaaaaaa.json`);
    writeRecord(lease, { pid: process.pid, transport: 'extension' });
    await expect(cleanupUninstalledRuntime()).rejects.toThrow(error);
    expect(existsSync(note)).toBe(true);
    expect(cleanupPluginRuntime).not.toHaveBeenCalled();
  },
);

it('keeps local data available for retry when the plugin service cannot stop', async () => {
  vi.mocked(cleanupPluginRuntime).mockRejectedValueOnce(new Error('plugin service still running'));
  const note = file('notes/note.json');
  await expect(cleanupUninstalledRuntime()).rejects.toThrow('plugin service still running');
  expect(existsSync(note)).toBe(true);
});

it('keeps data when a stopped connector still has a boot enrollment', async () => {
  const entry = file('connector-autostart/aaaaaaaaaaaaaaaa.url');
  await expect(cleanupUninstalledRuntime()).rejects.toThrow(
    'Cloud connector autostart is configured',
  );
  expect(existsSync(entry)).toBe(true);
  expect(cleanupPluginRuntime).not.toHaveBeenCalled();
});

it('rechecks for processes that start while the plugin service stops', async () => {
  const note = file('notes/note.json');
  vi.mocked(cleanupPluginRuntime).mockImplementationOnce(async options => {
    writeRecord(file('providers/starting/aaaaaaaaaaaaaaaa.json'), { pid: process.pid });
    options?.removeData?.();
  });
  await expect(cleanupUninstalledRuntime()).rejects.toThrow('Providers are still running');
  expect(existsSync(note)).toBe(true);
});

it('does not signal a reused PID with a Native Host name in its arguments', async () => {
  const child = spawn(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)', 'mearl-native-host'],
    {
      stdio: 'ignore',
    },
  );
  const exited = once(child, 'exit');
  try {
    await once(child, 'spawn');
    expect(child.pid).toBeDefined();
    writeRecord(file('browsers/aaaaaaaaaaaaaaaa.json'), {
      pid: child.pid!,
      transport: 'extension',
      socketPath: join(home, `mearl-agent-${child.pid}.sock`),
    });
    await expect(cleanupUninstalledRuntime()).rejects.toThrow('Could not stop Mearl Native Host');
    expect(child.exitCode).toBeNull();
    expect(child.signalCode).toBeNull();
  } finally {
    child.kill();
    await exited;
  }
});

it('gracefully restarts outdated extension-mode Native Hosts and skips daemons and update lock owners', async () => {
  const spawnSleeper = async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
    });
    const exited = once(child, 'exit');
    await once(child, 'spawn');
    return { child, exited };
  };

  const idleOld = await spawnSleeper();
  const busyOld = await spawnSleeper();
  const legacyOld = await spawnSleeper();
  const legacyFailing = await spawnSleeper();
  const currentExt = await spawnSleeper();
  const cdpDaemon = await spawnSleeper();
  const lockOwner = await spawnSleeper();
  const explicitlySkipped = await spawnSleeper();

  try {
    writeFileSync(
      file('native-host-update.lock'),
      JSON.stringify({ pid: lockOwner.child.pid!, startedAt: Date.now() }),
    );
    writeRecord(file('browsers/idle-old.json'), {
      pid: idleOld.child.pid!,
      transport: 'extension',
      nativeHostVersion: '2.4.0',
      socketPath: join(home, `mearl-agent-${idleOld.child.pid}.sock`),
    });
    writeRecord(file('browsers/busy-old.json'), {
      pid: busyOld.child.pid!,
      transport: 'extension',
      nativeHostVersion: '2.4.0',
      socketPath: join(home, `mearl-agent-${busyOld.child.pid}.sock`),
    });
    writeRecord(file('browsers/legacy-old.json'), {
      pid: legacyOld.child.pid!,
      transport: 'extension',
      nativeHostVersion: '2.3.0',
      socketPath: join(home, `mearl-agent-${legacyOld.child.pid}.sock`),
    });
    writeRecord(file('browsers/legacy-failing.json'), {
      pid: legacyFailing.child.pid!,
      transport: 'extension',
      nativeHostVersion: '2.3.0',
      socketPath: join(home, `mearl-agent-${legacyFailing.child.pid}.sock`),
    });
    writeRecord(file('browsers/current-ext.json'), {
      pid: currentExt.child.pid!,
      transport: 'extension',
      nativeHostVersion: '2.5.0',
      socketPath: join(home, `mearl-agent-${currentExt.child.pid}.sock`),
    });
    writeRecord(file('browsers/cdp-daemon.json'), {
      pid: cdpDaemon.child.pid!,
      transport: 'cdp',
      nativeHostVersion: '2.4.0',
      socketPath: join(home, `mearl-agent-${cdpDaemon.child.pid}.sock`),
    });
    writeRecord(file('browsers/lock-owner.json'), {
      pid: lockOwner.child.pid!,
      transport: 'extension',
      nativeHostVersion: '2.4.0',
      socketPath: join(home, `mearl-agent-${lockOwner.child.pid}.sock`),
    });
    writeRecord(file('browsers/explicitly-skipped.json'), {
      pid: explicitlySkipped.child.pid!,
      transport: 'extension',
      nativeHostVersion: '2.4.0',
      socketPath: join(home, `mearl-agent-${explicitlySkipped.child.pid}.sock`),
    });

    const invokeHost = vi.fn(
      async (action: string, _data?: unknown, opts?: { socketPath?: string }) => {
        expect(action).toBe('host_restart');
        if (opts?.socketPath === join(home, `mearl-agent-${idleOld.child.pid}.sock`)) {
          return { status: 'restarting', version: '2.4.0' };
        }
        if (opts?.socketPath === join(home, `mearl-agent-${busyOld.child.pid}.sock`)) {
          return { status: 'deferred', version: '2.4.0' };
        }
        if (opts?.socketPath === join(home, `mearl-agent-${legacyOld.child.pid}.sock`)) {
          throw new Error('Unsupported action: host_restart');
        }
        if (opts?.socketPath === join(home, `mearl-agent-${legacyFailing.child.pid}.sock`)) {
          throw new Error('Unknown action: host_restart');
        }
        throw new Error(`Unexpected socket: ${opts?.socketPath}`);
      },
    );
    const stopHost = vi.fn(async (record: { pid: number }) => {
      if (record.pid === legacyFailing.child.pid) {
        throw new Error('Could not stop Mearl Native Host');
      }
    });

    const result = await restartOutdatedExtensionNativeHosts({
      targetVersion: '2.5.0',
      dataDir: join(home, '.mearl'),
      skipPids: [explicitlySkipped.child.pid!],
      invokeHost: invokeHost as never,
      stopHost,
      reconnectTimeoutMs: 0,
    });

    expect(result).toEqual({ restarted: 2, deferred: 1, skipped: 3, failed: 1 });
    expect(invokeHost).toHaveBeenCalledTimes(4);
    expect(stopHost).toHaveBeenCalledTimes(2);
    expect(stopHost).toHaveBeenCalledWith(expect.objectContaining({ pid: legacyOld.child.pid }));
    expect(stopHost).toHaveBeenCalledWith(
      expect.objectContaining({ pid: legacyFailing.child.pid }),
    );
  } finally {
    for (const { child, exited } of [
      idleOld,
      busyOld,
      legacyOld,
      legacyFailing,
      currentExt,
      cdpDaemon,
      lockOwner,
      explicitlySkipped,
    ]) {
      child.kill();
      await exited;
    }
  }
});

it('waits for restarted extension Native Hosts to reconnect before returning', async () => {
  const spawnSleeper = async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60_000)'], {
      stdio: 'ignore',
    });
    const exited = once(child, 'exit');
    await once(child, 'spawn');
    return { child, exited };
  };
  const oldHost = await spawnSleeper();
  const newHost = await spawnSleeper();
  try {
    writeRecord(file('browsers/old.json'), {
      pid: oldHost.child.pid!,
      transport: 'extension',
      nativeHostVersion: '3.11.0',
      socketPath: join(home, `mearl-agent-${oldHost.child.pid}.sock`),
    });

    let polls = 0;
    const sleep = vi.fn(async () => {
      polls += 1;
      if (polls === 2) {
        writeRecord(file('browsers/new.json'), {
          pid: newHost.child.pid!,
          transport: 'extension',
          nativeHostVersion: '3.12.0',
          socketPath: join(home, `mearl-agent-${newHost.child.pid}.sock`),
        });
      }
    });

    const result = await restartOutdatedExtensionNativeHosts({
      targetVersion: '3.12.0',
      dataDir: join(home, '.mearl'),
      invokeHost: vi.fn(async () => ({ status: 'restarting' })) as never,
      reconnectTimeoutMs: 2_000,
      reconnectPollMs: 10,
      sleep,
    });

    expect(result).toEqual({ restarted: 1, deferred: 0, skipped: 0, failed: 0 });
    expect(sleep).toHaveBeenCalledTimes(2);
  } finally {
    for (const { child, exited } of [oldHost, newHost]) {
      child.kill();
      await exited;
    }
  }
});

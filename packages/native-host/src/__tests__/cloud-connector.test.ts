import { EventEmitter } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { OFFICIAL_NPM_REGISTRY } from '@mearl/setup/npm-registry';
import { CONNECTOR_AUTOSTART_UNAVAILABLE_PREFIX } from '@mearl/cloud-types';
import {
  isAlive,
  isDaemonRecordAlive,
  readLiveRecords,
  readRecord,
  stopConnectorAutostart,
} from '@mearl/daemon-core';
import { initCloudConnector, startCloudConnector, stopCloudConnector } from '../cloud-connector.js';

vi.mock('node:child_process', () => ({ spawn: vi.fn(), spawnSync: vi.fn() }));
vi.mock('@mearl/daemon-core', async importOriginal => ({
  ...(await importOriginal<typeof import('@mearl/daemon-core')>()),
  isAlive: vi.fn(() => false),
  isDaemonRecordAlive: vi.fn(() => false),
  keyedDir: () => '/unused/connectors',
  keyedConfigFile: () => '/unused/connector.json',
  readRecord: vi.fn(() => null),
  removeRecordIfPid: vi.fn(),
  readLiveRecords: vi.fn(() => []),
  stopConnectorAutostart: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('stops the current supervised connector after the adopted process is replaced', async () => {
  const serverUrl = 'wss://supervised.example/';
  const adopted = { serverUrl, pid: 43111 };
  const replacement = { serverUrl, pid: 43112 };
  vi.mocked(isAlive).mockReturnValue(true);
  vi.mocked(isDaemonRecordAlive).mockReturnValue(true);
  vi.mocked(readRecord).mockReturnValue(adopted);
  vi.mocked(readLiveRecords).mockReturnValue([adopted]);
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  initCloudConnector({
    log: vi.fn(),
    isDaemonMode: true,
    sendToExtension: vi.fn(),
    version: '3.4.0',
  });

  await expect(startCloudConnector(serverUrl)).resolves.toMatchObject({
    pid: adopted.pid,
    reused: true,
  });
  vi.mocked(readRecord).mockReturnValue(replacement);
  vi.mocked(readLiveRecords).mockReturnValue([replacement]);

  expect(stopCloudConnector(serverUrl + '#autostart')).toEqual({ success: true });
  expect(kill).toHaveBeenCalledExactlyOnceWith(replacement.pid);
});

it('revokes an enrolled connector from the extension even after its live record is gone', () => {
  const serverUrl = 'wss://enrolled.example/';
  vi.mocked(readRecord).mockReturnValue(null);
  vi.mocked(readLiveRecords).mockReturnValue([]);
  vi.mocked(stopConnectorAutostart).mockReturnValue(true);
  initCloudConnector({
    log: vi.fn(),
    isDaemonMode: true,
    sendToExtension: vi.fn(),
    version: '3.4.0',
  });
  expect(stopCloudConnector(serverUrl)).toEqual({ success: true });
  expect(stopConnectorAutostart).toHaveBeenCalledExactlyOnceWith(serverUrl);
});

it('uses the same official registry for global install and its npx fallback', async () => {
  vi.stubEnv('npm_config_registry', 'https://mirror.example/');
  vi.stubEnv('npm_config_package', '@mearl/client@3.0.0');
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stdout: '', stderr: '' } as ReturnType<
    typeof spawnSync
  >);
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
    unref: vi.fn(),
  });
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
  initCloudConnector({
    log: vi.fn(),
    isDaemonMode: true,
    sendToExtension: vi.fn(),
    version: '2.20.0',
  });
  const result = startCloudConnector('wss://cloud.example/');
  child.emit('error', new Error('test process unavailable'));
  await expect(result).resolves.toMatchObject({ success: false });

  const installCall = vi.mocked(spawnSync).mock.calls.find(([, args]) => args?.[0] === 'install');
  expect(installCall?.[1]).toEqual([
    'install',
    '-g',
    '@mearl/cloud-connector@2.20.0',
    '--prefer-offline',
  ]);
  expect(installCall?.[2]?.env?.npm_config_registry).toBe(OFFICIAL_NPM_REGISTRY);
  expect(spawn).toHaveBeenCalledWith(
    expect.stringMatching(/npx(?:\.cmd)?$/),
    ['@mearl/cloud-connector@2.20.0', 'wss://cloud.example/', '--fail-fast'],
    expect.objectContaining({
      env: expect.objectContaining({ npm_config_registry: OFFICIAL_NPM_REGISTRY }),
    }),
  );
  expect(process.env.npm_config_registry).toBe('https://mirror.example/');
  expect(vi.mocked(spawn).mock.calls[0][2]?.env).not.toHaveProperty('npm_config_package');
});

it.each([true, false])(
  'runs autostart and adopts the surviving connector (fallback=%s)',
  async fallback => {
    const serverUrl = 'wss://cloud.example/ws?token=fixture';
    const record = { serverUrl, pid: 43114 };
    vi.mocked(isDaemonRecordAlive).mockReturnValue(true);
    vi.mocked(readRecord).mockReturnValue(record);
    vi.mocked(readLiveRecords).mockReturnValue([record]);
    vi.mocked(spawnSync).mockReturnValue({ status: 1, stdout: '', stderr: '' } as ReturnType<
      typeof spawnSync
    >);
    const child = Object.assign(new EventEmitter(), {
      pid: 43113,
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
      unref: vi.fn(),
    });
    vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>);
    initCloudConnector({
      log: vi.fn(),
      isDaemonMode: true,
      sendToExtension: vi.fn(),
      version: '3.4.8-beta.1',
    });

    const result = fallback
      ? startCloudConnector(serverUrl, true)
      : startCloudConnector(serverUrl + '#autostart');
    expect(spawn).toHaveBeenCalledWith(
      expect.any(String),
      ['@mearl/cloud-connector@3.4.8-beta.1', 'start', '--autostart', serverUrl, '--fail-fast'],
      expect.anything(),
    );
    if (fallback) {
      child.stderr.emit('data', Buffer.from(CONNECTOR_AUTOSTART_UNAVAILABLE_PREFIX.slice(0, 20)));
      child.stderr.emit(
        'data',
        Buffer.from(CONNECTOR_AUTOSTART_UNAVAILABLE_PREFIX.slice(20) + 'Unavailable here.\n'),
      );
    }
    child.emit('close', 0, null);
    await expect(result).resolves.toEqual({
      success: true,
      pid: record.pid,
      autostartEnabled: !fallback,
    });
  },
);

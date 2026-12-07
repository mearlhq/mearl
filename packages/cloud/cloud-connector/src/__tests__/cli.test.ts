import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { hashKey } from '@mearl/daemon-core';
import { main, parseCloudConnectorArgs } from '../cli.js';
import * as autostart from '../autostart.js';
import * as daemon from '../daemon.js';

describe('parseCloudConnectorArgs', () => {
  it('parses a bare endpoint as a foreground connector', () => {
    expect(
      parseCloudConnectorArgs([
        'wss://cloud.example.com/ws?token=test',
        '--heartbeat=20',
        '--fail-fast',
      ]),
    ).toMatchObject({
      command: null,
      foreground: true,
      options: {
        failFast: true,
        heartbeatInterval: 20,
        serverUrl: 'wss://cloud.example.com/ws?token=test',
      },
    });
  });

  it.each([{ args: [] }, { args: ['start'] }])(
    'honors a WebSocket autostart fragment (%j)',
    ({ args }) => {
      const serverUrl = 'wss://cloud.example.com/ws?token=test%23value';
      expect(parseCloudConnectorArgs([...args, serverUrl + '#autostart'])).toMatchObject({
        command: 'start',
        autostart: true,
        foreground: false,
        serverUrl,
      });
      expect(parseCloudConnectorArgs(['stop', serverUrl + '#autostart'])).toMatchObject({
        command: 'stop',
        serverUrl,
      });
    },
  );

  it('rejects fragments outside the WebSocket autostart contract', () => {
    for (const target of ['ws://localhost/ws#other', 'qoder://pair/code#autostart']) {
      expect(() => parseCloudConnectorArgs(['start', target])).toThrow('valid connector URL');
    }
  });

  it('parses a background start and canonicalizes daemon options', () => {
    expect(
      parseCloudConnectorArgs([
        'start',
        'qoder://pair/pairing-code-1234',
        '--reconnect',
        '2500',
        '--name',
        'worker-a',
      ]),
    ).toMatchObject({
      command: 'start',
      daemonArgs: ['--reconnect', '2500', '--name', 'worker-a'],
      foreground: false,
      serverUrl: 'qoder://pair/pairing-code-1234',
    });
  });

  it('accepts the daemon child foreground form', () => {
    expect(
      parseCloudConnectorArgs([
        '--foreground',
        'ws://localhost:8080/ws',
        '--connector-id',
        'local-a',
      ]),
    ).toMatchObject({
      command: null,
      foreground: true,
      options: { connectorId: 'local-a' },
    });
  });

  it('reads a WebSocket URL and foreground options from a file-backed invocation', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mearl-connector-cli-'));
    const file = join(directory, 'connector.url');
    const url = 'wss://cloud.example.com/ws?token=example&extra=value';
    try {
      writeFileSync(file, `${url}\r\n`, { mode: 0o600 });
      expect(
        parseCloudConnectorArgs(['--server-url-file', file, '--name', 'worker-a']),
      ).toMatchObject({
        command: null,
        foreground: true,
        options: { serverUrl: url, connectorName: 'worker-a' },
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('does not start a detached child with a URL changed since the parent read the file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mearl-connector-cli-'));
    const file = join(directory, 'connector.url');
    const url = 'wss://cloud.example.com/ws?token=current';
    const args = ['--server-url-file', file, '--expected-server-url-key', hashKey(url)];
    try {
      writeFileSync(file, url, { mode: 0o600 });
      expect(parseCloudConnectorArgs(args)).toMatchObject({ foreground: true, serverUrl: url });
      writeFileSync(file, 'wss://cloud.example.com/ws?token=rotated', { mode: 0o600 });
      expect(() => parseCloudConnectorArgs(args)).toThrow('The WebSocket URL file changed');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects malformed, multi-line and pairing URLs in the service configuration file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mearl-connector-cli-'));
    const file = join(directory, 'connector.url');
    try {
      for (const contents of ['', 'qoder://pair/example', 'wss://cloud.example.com\n/ws']) {
        writeFileSync(file, contents, { mode: 0o600 });
        expect(() => parseCloudConnectorArgs(['--server-url-file', file])).toThrow(
          /must contain a single ws:\/\/ or wss:\/\/ URL/,
        );
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects mixing a URL file with positional endpoints', () => {
    expect(() =>
      parseCloudConnectorArgs(['wss://cloud.example.com/ws', '--server-url-file', 'connector.url']),
    ).toThrow('cannot be combined');
  });

  it('uses the same private connection file for enrollment and disconnect', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mearl-connector-cli-'));
    const file = join(directory, 'connector.url');
    const url = 'wss://cloud.example.com/ws?token=test';
    try {
      writeFileSync(file, url, { mode: 0o600 });
      expect(
        parseCloudConnectorArgs(['start', '--autostart', '--server-url-file', file]),
      ).toMatchObject({
        command: 'start',
        autostart: true,
        foreground: false,
        serverUrl: url,
      });
      expect(parseCloudConnectorArgs(['stop', '--server-url-file', file])).toMatchObject({
        command: 'stop',
        serverUrl: url,
      });
      expect(() => parseCloudConnectorArgs(['start', '--server-url-file', file])).toThrow(
        'requires --autostart',
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('lets managed deployments enable autostart for the ordinary WebSocket start command', () => {
    vi.stubEnv('MEARL_CONNECTOR_AUTOSTART', '1');
    try {
      expect(parseCloudConnectorArgs(['start', 'wss://cloud.example.com/ws']).autostart).toBe(true);
      expect(parseCloudConnectorArgs(['start', 'qoder://pair/code']).autostart).toBeUndefined();
      expect(parseCloudConnectorArgs(['wss://cloud.example.com/ws']).autostart).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
    expect(() =>
      parseCloudConnectorArgs(['start', 'wss://cloud.example.com/ws', '--autostart', '-f']),
    ).toThrow('cannot run in the foreground');
  });

  it('rejects typo commands instead of starting a connector', () => {
    expect(() => parseCloudConnectorArgs(['strat', 'wss://cloud.example.com/ws'])).toThrow(
      'Unknown command',
    );
  });

  it('strictly validates options and numeric values', () => {
    expect(() => parseCloudConnectorArgs(['start', 'ws://localhost', '--name'])).toThrow(
      'argument missing',
    );
    expect(() =>
      parseCloudConnectorArgs(['start', 'ws://localhost', '--reconnect', '5000ms']),
    ).toThrow('reconnect must');
    expect(() => parseCloudConnectorArgs(['list', '--fail-fast'])).toThrow(
      'not available for list',
    );
  });

  it('supports stopping by pid', () => {
    expect(parseCloudConnectorArgs(['stop', '12345'])).toMatchObject({
      command: 'stop',
      stopAll: false,
      stopPid: 12345,
    });
    expect(() => parseCloudConnectorArgs(['stop', '0'])).toThrow('positive pid');
    expect(() => parseCloudConnectorArgs(['stop', '123x'])).toThrow('positive pid');
  });

  it('supports stop --all and rejects ambiguous stop targets', () => {
    expect(parseCloudConnectorArgs(['stop', '--all'])).toMatchObject({
      command: 'stop',
      stopAll: true,
    });
    expect(() => parseCloudConnectorArgs(['stop', 'ws://localhost', '--all'])).toThrow(
      'either a server-url, pid, or --all',
    );
    expect(() => parseCloudConnectorArgs(['stop', '12345', '--all'])).toThrow(
      'either a server-url, pid, or --all',
    );
  });

  it('parses help and version without requiring an endpoint', () => {
    expect(parseCloudConnectorArgs(['--help'])).toMatchObject({ help: true });
    expect(parseCloudConnectorArgs(['--version'])).toMatchObject({ version: true });
  });
});

describe('cloud connector start', () => {
  it('reports failure when the ordinary daemon cannot connect after fallback', async () => {
    const exitCode = process.exitCode;
    const enroll = vi.spyOn(autostart, 'startAutostart').mockReturnValue(false);
    const start = vi.spyOn(daemon, 'startDaemon').mockImplementation(async () => {
      process.exitCode = 1;
    });
    try {
      await expect(main(['start', '--autostart', 'wss://cloud.example/ws'])).resolves.toBe(1);
    } finally {
      process.exitCode = exitCode;
      start.mockRestore();
      enroll.mockRestore();
    }
  });

  it('uses the original private URL file when autostart is unavailable', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mearl-connector-cli-'));
    const file = join(directory, 'connector.url');
    const url = 'wss://cloud.example.test/ws?token=private-fixture';
    const enroll = vi.spyOn(autostart, 'startAutostart').mockReturnValue(false);
    const start = vi.spyOn(daemon, 'startDaemon').mockResolvedValue(undefined);
    try {
      writeFileSync(file, url, { mode: 0o600 });
      await expect(
        main(['start', '--autostart', '--server-url-file', file, '--name', 'worker-a']),
      ).resolves.toBe(0);
      expect(enroll).toHaveBeenCalledOnce();
      expect(start).toHaveBeenCalledExactlyOnceWith(url, ['--name', 'worker-a'], file);
    } finally {
      start.mockRestore();
      enroll.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

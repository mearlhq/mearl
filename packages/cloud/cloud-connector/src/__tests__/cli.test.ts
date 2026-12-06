import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseCloudConnectorArgs } from '../cli.js';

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

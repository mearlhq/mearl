import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  normalizeCdpEndpointConfig,
  parseCdpEndpointFileContent,
  readCdpEndpointFile,
} from '../endpoint.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('CDP endpoint config parsing', () => {
  it('parses a plain WebSocket URL with surrounding whitespace', () => {
    expect(
      parseCdpEndpointFileContent('  wss://browser.example.test/devtools/browser/abc?token=123\n'),
    ).toEqual({
      url: 'wss://browser.example.test/devtools/browser/abc?token=123',
    });
  });

  it('parses a JSON endpoint config with headers and handshakeTimeoutMs', () => {
    const raw = JSON.stringify({
      url: 'wss://browser.example.test/devtools/browser/abc',
      headers: {
        Authorization: 'Bearer secret-token',
        'X-Custom-Header': 'value',
      },
      handshakeTimeoutMs: 20000,
    });
    expect(parseCdpEndpointFileContent(raw)).toEqual({
      url: 'wss://browser.example.test/devtools/browser/abc',
      headers: {
        Authorization: 'Bearer secret-token',
        'X-Custom-Header': 'value',
      },
      handshakeTimeoutMs: 20000,
    });
  });

  it('omits empty headers objects', () => {
    expect(
      normalizeCdpEndpointConfig({
        url: 'ws://127.0.0.1:9222/devtools/browser/test',
        headers: {},
      }),
    ).toEqual({
      url: 'ws://127.0.0.1:9222/devtools/browser/test',
    });
  });

  it('rejects empty content and invalid JSON without echoing secret tokens', () => {
    expect(() => parseCdpEndpointFileContent('   ')).toThrow(/empty/i);
    let caught: unknown;
    try {
      parseCdpEndpointFileContent(
        '{"url":"wss://example.test","headers":{"Authorization":"Bearer super-secret"}}oops',
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('Invalid JSON in CDP endpoint file');
    expect((caught as Error).message).not.toContain('super-secret');
  });

  it('validates URL protocol, header names/values, and handshakeTimeoutMs without leaking secrets', () => {
    expect(() => parseCdpEndpointFileContent('https://browser.example.test/cdp')).toThrow(
      /Unsupported CDP endpoint protocol/,
    );
    expect(() => parseCdpEndpointFileContent('not-a-url?token=secret-url-token')).toThrow(
      /^Invalid CDP WebSocket URL$/,
    );
    expect(() => parseCdpEndpointFileContent('{}')).toThrow(/requires a non-empty string "url"/);

    let badHeaderNameError: unknown;
    try {
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        headers: { 'Authorization: Bearer leaked-secret': '' },
      });
    } catch (error) {
      badHeaderNameError = error;
    }
    expect(badHeaderNameError).toBeInstanceOf(Error);
    expect((badHeaderNameError as Error).message).toBe('Invalid CDP WebSocket header name');
    expect((badHeaderNameError as Error).message).not.toContain('leaked-secret');

    let badHeaderValueError: unknown;
    try {
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        headers: { Authorization: 'Bearer secret-val\r\nX-Injected: 1' },
      });
    } catch (error) {
      badHeaderValueError = error;
    }
    expect(badHeaderValueError).toBeInstanceOf(Error);
    expect((badHeaderValueError as Error).message).toMatch(/Invalid CDP WebSocket header value/);
    expect((badHeaderValueError as Error).message).not.toContain('secret-val');

    expect(() =>
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        headers: { Authorization: 'Bearer zero-width\u200btoken' },
      }),
    ).toThrow(/Invalid CDP WebSocket header value/);
    expect(() =>
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        headers: { Authorization: 123 as unknown as string },
      }),
    ).toThrow(/Invalid CDP WebSocket header value/);
    expect(() =>
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        headers: [] as unknown as Record<string, string>,
      }),
    ).toThrow(/must be an object/);
    expect(() =>
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        handshakeTimeoutMs: 0,
      }),
    ).toThrow(/positive 32-bit integer/);
    expect(() =>
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        handshakeTimeoutMs: 12.5,
      }),
    ).toThrow(/positive 32-bit integer/);
    expect(() =>
      normalizeCdpEndpointConfig({
        url: 'wss://browser.example.test/cdp',
        handshakeTimeoutMs: 0x80000000,
      }),
    ).toThrow(/positive 32-bit integer/);
  });

  it('reads JSON endpoint configs from disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mearl-cdp-endpoint-'));
    tempDirs.push(dir);
    const file = join(dir, 'endpoint.json');
    writeFileSync(
      file,
      JSON.stringify({
        url: 'wss://browser.example.test/devtools/browser/session-1',
        headers: { Authorization: 'Bearer file-token' },
      }),
      'utf8',
    );

    expect(readCdpEndpointFile(file)).toEqual({
      url: 'wss://browser.example.test/devtools/browser/session-1',
      headers: { Authorization: 'Bearer file-token' },
    });
  });
});

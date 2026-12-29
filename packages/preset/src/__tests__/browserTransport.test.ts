import { expect, it } from 'vitest';
import {
  browserTransportUrl,
  browserTransportPolicies,
  validateViewDefinition,
} from '../bundles.js';

it('validates finite read transports and excludes privileged setting keys', () => {
  const manifest = {
    schemaVersion: 2 as const,
    id: 'sample',
    version: '2.0.0',
    resources: { 'view.html': { sha256: 'a'.repeat(64), byteLength: 10 } },
    contributions: {
      settings: { exampleEnabled: { type: 'boolean' as const, label: { en: 'Example' } } },
    },
  };
  const view = {
    schemaVersion: 2,
    entry: 'view.html',
    actions: {},
    transports: { capture: { kind: 'websocket', settingRef: 'exampleEnabled' } },
  };
  expect(validateViewDefinition(view, 'capture', manifest).transports?.capture.kind).toBe(
    'websocket',
  );
  for (const transport of [
    { kind: 'socket', settingRef: 'exampleEnabled' },
    { kind: 'eventSource', settingRef: 'agentEnabled' },
    { kind: 'eventSource', settingRef: 'exampleEnabled', code: 'evil' },
  ])
    expect(() =>
      validateViewDefinition({ ...view, transports: { capture: transport } }, 'capture', manifest),
    ).toThrow();
});
it('maps socket URLs to their Chrome permission origins without exposing credentials or fragments', () => {
  expect(browserTransportUrl('wss://example.com:8080/capture?user=1', 'websocket')).toEqual({
    url: 'wss://example.com:8080/capture?user=1',
    permissionUrl: 'https://example.com:8080/capture?user=1',
  });
  expect(browserTransportUrl('ws://127.0.0.1:1234/', 'websocket').permissionUrl).toBe(
    'http://127.0.0.1:1234/',
  );
  expect(browserTransportUrl('https://example.com/sse', 'eventSource').url).toBe(
    'https://example.com/sse',
  );
  for (const url of [
    'file:///tmp/file',
    'javascript:alert(1)',
    'https://user:pass@example.com',
    'https://example.com/#fragment',
  ])
    expect(() => browserTransportUrl(url, 'eventSource')).toThrow();
  expect(() => browserTransportUrl('https://example.com/', 'websocket')).toThrow();
  expect(() => browserTransportUrl('wss://example.com/', 'eventSource')).toThrow();
});
it('intersects independent domain choices and Chrome grants without permitting policy injection', () => {
  expect(
    browserTransportPolicies(
      ['*://*.example.com/*', "*://evil'; connect-src */*"],
      ['https://api.example.com/*'],
      false,
      'eventSource',
    ),
  ).toEqual([
    'connect-src http://example.com:* http://*.example.com:* https://example.com:* https://*.example.com:* ws://example.com:* ws://*.example.com:* wss://example.com:* wss://*.example.com:*',
    'connect-src https://api.example.com:*',
  ]);
  expect(browserTransportPolicies([], [], false, 'eventSource')).toEqual([
    "connect-src 'none'",
    "connect-src 'none'",
  ]);
  expect(
    browserTransportPolicies(
      ['<all_urls>', 'https://example.com/*', '*://*/*'],
      [],
      false,
      'eventSource',
    )[0],
  ).toBe("connect-src 'none'");
  expect(browserTransportPolicies([], ['<all_urls>'], true, 'eventSource')).toEqual([
    'connect-src http: https: ws: wss:',
    'connect-src https: http:',
  ]);
});
it('does not widen HTTP-only Chrome grants through CSP implicit HTTPS upgrades', () => {
  expect(browserTransportPolicies([], ['http://only.example.com/*'], true, 'eventSource')[1]).toBe(
    "connect-src 'none'",
  );
  expect(
    browserTransportPolicies(
      [],
      ['http://*.example.com/*', 'https://api.example.com/*'],
      true,
      'eventSource',
    )[1],
  ).toBe('connect-src https://api.example.com:* http://api.example.com:*');
  expect(
    browserTransportPolicies(
      [],
      ['https://*.example.com/*', 'http://api.example.com/*'],
      true,
      'eventSource',
    )[1],
  ).toBe('connect-src https://example.com:* https://*.example.com:* http://api.example.com:*');
  expect(
    browserTransportPolicies([], ['http://only.example.com/*'], true, 'websocket')[1],
  ).toContain('ws://only.example.com:*');
});

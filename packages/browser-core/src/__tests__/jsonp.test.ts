import { describe, expect, it } from 'vitest';
import {
  inferResourceTypeFromContentType,
  inferResourceTypeFromUrl,
  isJsonpRequest,
  isJsonpResponse,
  isPotentialJsonpScriptUrl,
  normalizeNonProtocolResourceType,
  parseJsonResponseText,
} from '../jsonp.js';

describe('jsonp and non-protocol resource classification', () => {
  it.each([
    ['jsonp3({"ok":true,"items":[1,2]})', { ok: true, items: [1, 2] }],
    ['/**/ jsonp17({"ok":true});', { ok: true }],
    ['/**/ typeof jsonp42 === \'function\' && jsonp42({"ok":false})', { ok: false }],
    ['try{jsonp248({"code":0})}catch(e){}', { code: 0 }],
    ['window.jsonp9({"nested":{"v":1}});', { nested: { v: 1 } }],
    ['/**/ typeof window.cb === "function" && window.cb([1,2,3]);', [1, 2, 3]],
    ['cbs[0]({"indexed":true});', { indexed: true }],
    ['window["cb-1"]({"quoted":true});', { quoted: true }],
    ['var userData={"name":"demo"};Client.Global.run();', { name: 'demo' }],
    ['{"plain":"json"}', { plain: 'json' }],
    ['false', false],
    ['null', null],
    ['0', 0],
  ])('parses JSON and JSONP body variants: %s', (raw, expected) => {
    expect(parseJsonResponseText(raw)).toEqual(expected);
  });

  it('preserves raw strings for plain text, invalid JSONP payloads, and HTML documents with inline scripts', () => {
    expect(parseJsonResponseText('plain text')).toBe('plain text');
    expect(parseJsonResponseText('cb({not valid json})')).toBe('cb({not valid json})');
    expect(parseJsonResponseText('function f() { return 1; }')).toBe('function f() { return 1; }');
    const html = '<html><body><script>var state={"ok":true};init();</script></body></html>';
    expect(parseJsonResponseText(html)).toBe(html);
    expect(isJsonpResponse(html)).toBe(false);
  });

  it('detects dot-notation and bracket-indexed JSONP responses', () => {
    expect(isJsonpResponse('window.cb({"ok":true});')).toBe(true);
    expect(isJsonpResponse('cbs[0]({"ok":true})')).toBe(true);
    expect(isJsonpResponse('try{window.cb([1,2])}catch(e){}')).toBe(true);
    expect(isJsonpResponse('{"plain":"json"}')).toBe(false);
  });

  it('classifies JSONP candidates while excluding static scripts and dev-server modules', () => {
    expect(isJsonpRequest('https://api.example/item?callback=jsonp1')).toBe(true);
    expect(isJsonpRequest('https://api.example/item?jsonp=cb')).toBe(true);
    expect(isJsonpRequest('https://api.example/item')).toBe(false);

    expect(isPotentialJsonpScriptUrl('https://api.example/item?callback=cb')).toBe(true);
    expect(isPotentialJsonpScriptUrl('https://api.example/api/feed')).toBe(true);
    expect(isPotentialJsonpScriptUrl('https://cdn.example/static/app.js')).toBe(false);
    expect(isPotentialJsonpScriptUrl('http://localhost:3000/src/App.tsx')).toBe(false);
    expect(isPotentialJsonpScriptUrl('http://localhost:3000/@vite/client')).toBe(false);

    const jsHeaders = [{ name: 'Content-Type', value: 'application/javascript; charset=utf-8' }];
    expect(
      normalizeNonProtocolResourceType('script', 'https://api.example/item?callback=cb', undefined),
    ).toBe('jsonp');
    expect(
      normalizeNonProtocolResourceType('script', 'https://api.example/api/feed', jsHeaders),
    ).toBe('jsonp');
    expect(
      normalizeNonProtocolResourceType('script', 'https://cdn.example/app.js', jsHeaders),
    ).toBe('script');
    expect(
      normalizeNonProtocolResourceType('fetch', 'https://api.example/api/feed', jsHeaders),
    ).toBe('jsonp');
    expect(inferResourceTypeFromContentType('text/css')).toBe('stylesheet');
    expect(inferResourceTypeFromUrl('https://cdn.example/logo.png')).toBe('image');
  });
});

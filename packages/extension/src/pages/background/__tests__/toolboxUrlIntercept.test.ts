import type { ToolboxPluginTool } from '@mearl/browser-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compileToolboxUrlHandlers,
  createToolboxUrlInterceptor,
  sanitizeInterceptUrl,
} from '../toolboxUrlIntercept';

function makeTool(plugin: string, overrides: Partial<ToolboxPluginTool> = {}): ToolboxPluginTool {
  return {
    id: `plugin:${plugin}`,
    plugin,
    title: plugin,
    order: 100,
    ...overrides,
  };
}

describe('sanitizeInterceptUrl', () => {
  it('accepts http(s) URLs, strips fragments, and rejects unsafe or bypass URLs', () => {
    const clean = sanitizeInterceptUrl(
      'https://example.com/scripts/Demo.User.JS?version=1#access_token=secret',
    );
    expect(clean).toEqual({
      normalizedUrl: 'https://example.com/scripts/Demo.User.JS?version=1',
      pathnameLower: '/scripts/demo.user.js',
      dedupKey: 'https://example.com/scripts/Demo.User.JS',
    });

    expect(sanitizeInterceptUrl('https://example.com/demo.user.js?mearl_raw=1')).toBeNull();
    expect(sanitizeInterceptUrl('https://user:pass@example.com/demo.user.js')).toBeNull();
    expect(sanitizeInterceptUrl('file:///tmp/demo.user.js')).toBeNull();
    expect(sanitizeInterceptUrl(`https://example.com/${'a'.repeat(500)}.user.js`)).toBeNull();
    expect(sanitizeInterceptUrl(undefined)).toBeNull();
  });
});

describe('compileToolboxUrlHandlers', () => {
  it('skips popup-only or invalid tools and orders by suffix length then plugin id (ignoring order)', () => {
    const compiled = compileToolboxUrlHandlers([
      makeTool('zebra', {
        order: 1,
        urlHandlers: [{ pathSuffix: '.user.js', queryParam: 'install-url' }],
      }),
      makeTool('alpha', {
        order: 999,
        urlHandlers: [{ pathSuffix: '.user.js' }, { pathSuffix: '.tamper-user.js' }],
      }),
      makeTool('popup-tool', {
        displayMode: 'popup',
        urlHandlers: [{ pathSuffix: '.user.css' }],
      }),
      makeTool('malformed', {
        urlHandlers: [{ pathSuffix: '.js' }],
      }),
    ]);

    expect(compiled).toEqual([
      {
        toolId: 'plugin:alpha',
        plugin: 'alpha',
        pathSuffix: '.tamper-user.js',
        queryParam: 'url',
      },
      { toolId: 'plugin:alpha', plugin: 'alpha', pathSuffix: '.user.js', queryParam: 'url' },
      {
        toolId: 'plugin:zebra',
        plugin: 'zebra',
        pathSuffix: '.user.js',
        queryParam: 'install-url',
      },
    ]);
  });
});

describe('createToolboxUrlInterceptor', () => {
  beforeEach(() => {
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        getURL: (path: string) => `chrome-extension://ext-id/${path}`,
      },
    };
  });

  it('redirects matching URLs using cached handlers, deduplicates by origin+pathname, and rate-limits', async () => {
    let clock = 10_000;
    const updateTab = vi.fn().mockResolvedValue(undefined);
    const interceptor = createToolboxUrlInterceptor({
      updateTab,
      now: () => clock,
      storage: null,
    });
    interceptor.updateTools([
      makeTool('monkey', {
        urlHandlers: [{ pathSuffix: '.user.js', queryParam: 'install-url' }],
      }),
    ]);

    const url = 'https://gist.githubusercontent.com/u/id/raw/demo.user.js#frag';
    expect(await interceptor.maybeIntercept(42, url)).toBe(true);
    expect(updateTab).toHaveBeenCalledTimes(1);
    const [tabId, target] = updateTab.mock.calls[0];
    expect(tabId).toBe(42);
    const parsed = new URL(target);
    expect(parsed.pathname).toBe('/plugin/index.html');
    expect(parsed.hash).toBe('#monkey');
    expect(parsed.searchParams.get('install-url')).toBe(
      'https://gist.githubusercontent.com/u/id/raw/demo.user.js',
    );

    // Same origin+pathname within dedup window is ignored even if query changes
    expect(
      await interceptor.maybeIntercept(
        42,
        'https://gist.githubusercontent.com/u/id/raw/demo.user.js?retry=1',
      ),
    ).toBe(false);
    expect(updateTab).toHaveBeenCalledTimes(1);

    // Second distinct URL in same 10s window succeeds, third is rate-limited
    clock += 1000;
    expect(await interceptor.maybeIntercept(42, 'https://example.com/other.user.js')).toBe(true);
    expect(await interceptor.maybeIntercept(42, 'https://example.com/third.user.js')).toBe(false);
    expect(updateTab).toHaveBeenCalledTimes(2);

    // Clearing the tab resets dedup and rate-limit state
    interceptor.clearTab(42);
    expect(await interceptor.maybeIntercept(42, 'https://example.com/third.user.js')).toBe(true);
    expect(updateTab).toHaveBeenCalledTimes(3);
  });

  it('hydrates cached handlers from session storage across cold service worker restarts', async () => {
    const store: Record<string, unknown> = {};
    const storage = {
      get: vi.fn(async (key: string) => ({ [key]: store[key] })),
      set: vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(store, items);
      }),
    };

    const first = createToolboxUrlInterceptor({ storage });
    first.updateTools([
      makeTool('monkey', {
        urlHandlers: [{ pathSuffix: '.user.js', queryParam: 'install-url' }],
      }),
    ]);

    const updateTab = vi.fn().mockResolvedValue(undefined);
    const coldWorker = createToolboxUrlInterceptor({ updateTab, storage });
    expect(await coldWorker.maybeIntercept(7, 'https://example.com/helper.user.js')).toBe(true);
    expect(storage.get).toHaveBeenCalledTimes(1);
    expect(updateTab).toHaveBeenCalledTimes(1);

    // Subsequent navigations use the in-memory cache without hitting storage again
    expect(await coldWorker.maybeIntercept(7, 'https://example.com/app.js')).toBe(false);
    expect(storage.get).toHaveBeenCalledTimes(1);
  });
});

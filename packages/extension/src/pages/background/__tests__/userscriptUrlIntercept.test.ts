import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createUserscriptUrlInterceptor, isUserscriptInstallUrl } from '../userscriptUrlIntercept';

describe('isUserscriptInstallUrl', () => {
  it('matches http(s) .user.js URLs and ignores non-userscript or raw bypass URLs', () => {
    expect(
      isUserscriptInstallUrl(
        'https://gist.githubusercontent.com/F-loat/f81d9c92203ad7cbb30e9c6fbbc0aef7/raw/zhihu-classic.user.js',
      ),
    ).toBe(true);
    expect(
      isUserscriptInstallUrl('https://greasyfork.org/scripts/123/code/demo.user.js?version=1'),
    ).toBe(true);
    expect(isUserscriptInstallUrl('https://example.com/demo.user.js?mearl_raw=1')).toBe(false);
    expect(isUserscriptInstallUrl('https://example.com/app.js')).toBe(false);
    expect(isUserscriptInstallUrl('file:///tmp/demo.user.js')).toBe(false);
    expect(isUserscriptInstallUrl(undefined)).toBe(false);
  });
});

describe('createUserscriptUrlInterceptor', () => {
  beforeEach(() => {
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        getURL: (path: string) => `chrome-extension://ext-id/${path}`,
      },
    };
  });

  it('does nothing when agent-monkey (plugin:monkey) is not installed', async () => {
    const updateTab = vi.fn().mockResolvedValue(undefined);
    const interceptor = createUserscriptUrlInterceptor(
      async () => ({ tools: [{ id: 'plugin:notebook' }] }),
      updateTab,
    );

    const intercepted = await interceptor.maybeIntercept(10, 'https://example.com/script.user.js');
    expect(intercepted).toBe(false);
    expect(updateTab).not.toHaveBeenCalled();
  });

  it('redirects .user.js navigation to the agent-monkey toolbox install view when installed', async () => {
    const updateTab = vi.fn().mockResolvedValue(undefined);
    const interceptor = createUserscriptUrlInterceptor(
      async () => ({ tools: [{ id: 'plugin:monkey' }] }),
      updateTab,
    );

    const url = 'https://gist.githubusercontent.com/u/id/raw/demo.user.js';
    const intercepted = await interceptor.maybeIntercept(42, url);
    expect(intercepted).toBe(true);
    expect(updateTab).toHaveBeenCalledTimes(1);
    const [tabId, target] = updateTab.mock.calls[0];
    expect(tabId).toBe(42);
    const parsed = new URL(target);
    expect(parsed.pathname).toBe('/plugin/index.html');
    expect(parsed.hash).toBe('#monkey');
    expect(parsed.searchParams.get('install-url')).toBe(url);

    // Deduplicates rapid duplicate onUpdated events for the same tab and URL
    const second = await interceptor.maybeIntercept(42, url);
    expect(second).toBe(false);
    expect(updateTab).toHaveBeenCalledTimes(1);
  });
});

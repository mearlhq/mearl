import { describe, expect, it, vi } from 'vitest';
import { TOOLBOX_RESULT_CHUNK_BYTES } from '@mearl/browser-core';
import { handleBrowserInstanceInvoke } from '../browser-instance-invoke.js';
import { PluginPageResults } from '../plugin-page-results.js';

describe('handleBrowserInstanceInvoke', () => {
  it('pins local browser targets and forwards action and payload', async () => {
    const invoke = vi.fn().mockResolvedValue({ tabs: [{ tabId: 1, title: 'Home' }] });
    const disconnect = vi.fn();

    const reply = await handleBrowserInstanceInvoke(
      {
        operation: 'invoke',
        browser: 'chrome-main',
        action: 'tab_list',
        payload: {},
      },
      {
        createClient: () => ({ invoke, disconnect }),
        results: new PluginPageResults(),
      },
    );

    expect(invoke).toHaveBeenCalledExactlyOnceWith(
      'tab_list',
      {},
      {
        browser: 'mearl:local:chrome-main',
        local: true,
      },
    );
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(reply).toEqual({
      kind: 'value',
      value: { tabs: [{ tabId: 1, title: 'Home' }] },
    });
  });

  it('rejects unknown operations directly', async () => {
    await expect(
      handleBrowserInstanceInvoke(
        { operation: 'other', browser: 'b1', action: 'tab_list' },
        { results: new PluginPageResults() },
      ),
    ).rejects.toThrow('Invalid browser instance operation');
  });

  it('disconnects client even when invocation fails', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('Tab closed'));
    const disconnect = vi.fn();

    await expect(
      handleBrowserInstanceInvoke(
        {
          operation: 'invoke',
          browser: 'chrome-main',
          action: 'page_snapshot',
          payload: { tabId: 9 },
        },
        {
          createClient: () => ({ invoke, disconnect }),
          results: new PluginPageResults(),
        },
      ),
    ).rejects.toThrow('Tab closed');

    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported actions, non-release browser_manage, remote targets, and invalid payloads', async () => {
    const createClient = vi.fn();
    const deps = { createClient, results: new PluginPageResults() };

    await expect(
      handleBrowserInstanceInvoke(
        { operation: 'invoke', browser: 'b1', action: 'page_runtime' },
        deps,
      ),
    ).rejects.toThrow('Unsupported browser action');

    await expect(
      handleBrowserInstanceInvoke(
        {
          operation: 'invoke',
          browser: 'b1',
          action: 'browser_manage',
          payload: { operation: 'close' },
        },
        deps,
      ),
    ).rejects.toThrow('only supports operation "release"');

    await expect(
      handleBrowserInstanceInvoke(
        {
          operation: 'invoke',
          browser: 'mearl:remote:conn-1:b1',
          action: 'tab_list',
        },
        deps,
      ),
    ).rejects.toThrow('only targets local browsers');

    await expect(
      handleBrowserInstanceInvoke(
        {
          operation: 'invoke',
          browser: 'b1',
          action: 'tab_list',
          payload: ['bad'] as unknown as Record<string, unknown>,
        },
        deps,
      ),
    ).rejects.toThrow('payload must be a JSON object');

    expect(createClient).not.toHaveBeenCalled();
  });

  it('allows browser_manage release', async () => {
    const invoke = vi.fn().mockResolvedValue({ released: true });
    const disconnect = vi.fn();

    const reply = await handleBrowserInstanceInvoke(
      {
        operation: 'invoke',
        browser: 'chrome-main',
        action: 'browser_manage',
        payload: { operation: 'release' },
      },
      {
        createClient: () => ({ invoke, disconnect }),
        results: new PluginPageResults(),
      },
    );

    expect(invoke).toHaveBeenCalledWith(
      'browser_manage',
      { operation: 'release' },
      { browser: 'mearl:local:chrome-main', local: true },
    );
    expect(reply).toEqual({ kind: 'value', value: { released: true } });
  });

  it('chunks large responses and serves result_chunk and result_release', async () => {
    const results = new PluginPageResults();
    const largeData = 'A'.repeat(TOOLBOX_RESULT_CHUNK_BYTES + 1024);
    const invoke = vi.fn().mockResolvedValue({ meta: { format: 'png' }, data: largeData });
    const disconnect = vi.fn();

    const reply = await handleBrowserInstanceInvoke(
      {
        operation: 'invoke',
        browser: 'chrome-main',
        action: 'page_screenshot',
        payload: { tabId: 1 },
      },
      { createClient: () => ({ invoke, disconnect }), results },
    );

    expect(reply).toMatchObject({ kind: 'resource', chunks: 2 });
    const resource = reply as { resultId: string; chunks: number };

    const chunk0 = await handleBrowserInstanceInvoke(
      { operation: 'result_chunk', resultId: resource.resultId, index: 0 },
      { results },
    );
    const chunk1 = await handleBrowserInstanceInvoke(
      { operation: 'result_chunk', resultId: resource.resultId, index: 1 },
      { results },
    );
    const decoded = JSON.parse(
      Buffer.concat([
        Buffer.from((chunk0 as { data: string }).data, 'base64'),
        Buffer.from((chunk1 as { data: string }).data, 'base64'),
      ]).toString('utf8'),
    );
    expect(decoded).toEqual({ meta: { format: 'png' }, data: largeData });

    const released = await handleBrowserInstanceInvoke(
      { operation: 'result_release', resultId: resource.resultId },
      { results },
    );
    expect(released).toEqual({ released: true });
  });
});

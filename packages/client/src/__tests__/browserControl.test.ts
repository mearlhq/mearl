import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDefaultBrowser, writeDefaultBrowser } from '@mearl/daemon-core';

const { browsers } = vi.hoisted(() => ({
  browsers: [
    {
      pid: 1,
      browserId: 'chrome-a',
      socketPath: '/tmp/chrome-a.sock',
      browserName: 'Chrome',
      transport: 'extension' as const,
      startedAt: '2026-01-01T00:00:01.000Z',
    },
    {
      pid: 2,
      browserId: 'edge-b',
      socketPath: '/tmp/edge-b.sock',
      browserName: 'Edge',
      transport: 'cdp' as const,
      startedAt: '2026-01-01T00:00:02.000Z',
    },
  ],
}));

vi.mock('../browserRegistry.js', () => ({
  listLiveBrowsers: () => browsers,
  findBrowser: (items: typeof browsers, selector: string) => {
    const normalized = selector.toLowerCase();
    return (
      items.find(item => item.browserId === normalized) ??
      items.find(item => item.browserName.toLowerCase() === normalized) ??
      null
    );
  },
  describeBrowser: (browser: (typeof browsers)[number]) => browser.browserName,
}));

import { decorateBrowserListResult, invoke, setDefaultBrowser } from '../socket.js';

let homeDir: string;

beforeEach(() => {
  homeDir = mkdtempSync(join(tmpdir(), 'mearl-browser-control-'));
  vi.stubEnv('HOME', homeDir);
  vi.stubEnv('USERPROFILE', homeDir);
  vi.stubEnv('MEARL_BROWSER', '');
  setDefaultBrowser(undefined);
});

afterEach(async () => {
  await invoke('browser_manage', { operation: 'select' });
  vi.unstubAllEnvs();
  rmSync(homeDir, { recursive: true, force: true });
});

describe('browser routing actions', () => {
  it('decorates the unified browser list and selects a default target asynchronously', async () => {
    const inventory = {
      count: 2,
      connectedCount: 2,
      browsers: [
        { browserId: 'chrome-a', name: 'Chrome', type: 'regular', status: 'connected' },
        { browserId: 'edge-b', name: 'Edge', type: 'regular', status: 'connected' },
      ],
    };
    expect(decorateBrowserListResult(inventory)).toEqual({
      defaultBrowserId: 'chrome-a',
      browsers: inventory.browsers,
    });

    await expect(
      invoke('browser_manage', { operation: 'select', browser: 'Edge' }),
    ).resolves.toEqual({
      selected: { browserId: 'edge-b', name: 'Edge' },
    });
    expect(readDefaultBrowser()).toBe('edge-b');
    expect(decorateBrowserListResult(inventory)).toMatchObject({
      defaultBrowserId: 'edge-b',
    });

    // Clearing the in-process override still honors the persisted default across CLI invocations.
    setDefaultBrowser(undefined);
    expect(decorateBrowserListResult(inventory)).toMatchObject({
      defaultBrowserId: 'edge-b',
    });

    // External persisted updates (including mearl:local: targets) take effect immediately.
    writeDefaultBrowser('mearl:local:chrome-a');
    expect(decorateBrowserListResult(inventory)).toMatchObject({
      defaultBrowserId: 'chrome-a',
    });

    await expect(invoke('browser_manage', { operation: 'select' })).resolves.toMatchObject({
      selected: null,
    });
    expect(readDefaultBrowser()).toBeUndefined();
    expect(decorateBrowserListResult(inventory)).toMatchObject({
      defaultBrowserId: 'chrome-a',
    });
  });

  it('does not fall back to another browser when a persisted default is offline', async () => {
    writeDefaultBrowser('chrome-offline');
    const inventory = {
      count: 2,
      connectedCount: 2,
      browsers: [
        { browserId: 'chrome-a', name: 'Chrome', type: 'regular', status: 'connected' },
        { browserId: 'edge-b', name: 'Edge', type: 'regular', status: 'connected' },
      ],
    };
    expect(decorateBrowserListResult(inventory).defaultBrowserId).toBeNull();
    await expect(invoke('tab_list', {})).rejects.toThrow(
      /Default browser "b_[0-9a-f]{15}" is not connected/,
    );
  });

  it('never marks a disconnected managed browser as the default target', () => {
    const result = decorateBrowserListResult({
      count: 2,
      connectedCount: 1,
      browsers: [
        {
          browserId: 'managed:offline',
          name: 'offline',
          type: 'managed',
          status: 'running_disconnected',
        },
        { browserId: 'chrome-a', name: 'Chrome', type: 'regular', status: 'connected' },
      ],
    });

    expect(result.defaultBrowserId).toBe('chrome-a');
  });

  it('requires a full browser id when connected browser names are duplicated', () => {
    vi.stubEnv('MEARL_BROWSER', 'shared');

    expect(() =>
      decorateBrowserListResult({
        count: 2,
        connectedCount: 2,
        browsers: [
          { browserId: 'managed:local', name: 'Shared', type: 'managed', status: 'connected' },
          {
            browserId: 'example-cloud:session',
            name: 'Shared',
            type: 'example-cloud',
            status: 'connected',
          },
        ],
      }),
    ).toThrow(/ambiguous.*managed:local, example-cloud:session/i);
  });

  it('prefers a full browser id even when browser names are duplicated', () => {
    vi.stubEnv('MEARL_BROWSER', 'example-cloud:session');

    expect(
      decorateBrowserListResult({
        count: 2,
        connectedCount: 2,
        browsers: [
          { browserId: 'managed:local', name: 'Shared', type: 'managed', status: 'connected' },
          {
            browserId: 'example-cloud:session',
            name: 'Shared',
            type: 'example-cloud',
            status: 'connected',
          },
        ],
      }),
    ).toMatchObject({ defaultBrowserId: 'example-cloud:session' });
  });
});

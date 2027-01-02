import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOSTED_TOOLBOX_STORAGE_KEY,
  installHostedTool,
  mergeToolboxTools,
  readInstalledHostedTools,
  syncHostedToolsMetadata,
  toHostedOpenResult,
  uninstallHostedTool,
} from '../hostedToolbox';
import {
  isValidHostedToolUrl,
  parseToolboxCatalog,
  type ToolboxInstallableTool,
} from '../toolboxCatalog';
import { syncToolboxUnreadTools } from '../../pages/popup/toolboxUnreadBadge';

describe('hostedToolbox', () => {
  const storage = new Map<string, unknown>();

  beforeEach(() => {
    storage.clear();
    window.localStorage.clear();
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: vi.fn(async (keys: string | string[] | null) => {
            if (keys === null) return Object.fromEntries(storage.entries());
            const list = Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(
              list.filter(key => storage.has(key)).map(key => [key, storage.get(key)]),
            );
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            for (const [key, value] of Object.entries(items)) storage.set(key, value);
          }),
          remove: vi.fn(async (keys: string | string[]) => {
            for (const key of Array.isArray(keys) ? keys : [keys]) storage.delete(key);
          }),
        },
      },
    };
  });

  it('validates and resolves hostedUrl including community entries while ignoring invalid or reserved ones', () => {
    const parsed = parseToolboxCatalog(
      {
        tools: [
          {
            id: 'plugin:convert',
            plugin: 'convert',
            repository: 'mearlhq/mearl',
            skill: 'format-converter',
            title: 'Format converter',
            description: 'Convert formats',
            icon: 'wrench',
            hostedUrl: 'tools/format-converter/',
          },
          {
            id: 'plugin:community-tool',
            plugin: 'community-tool',
            repository: 'example/mearl-skills',
            skill: 'community-tool',
            title: 'Community tool',
            description: 'Hosted externally',
            icon: 'blocks',
            hostedUrl: 'https://community.example.com/tools/demo/',
          },
          {
            id: 'plugin:bad-url',
            plugin: 'bad-url',
            repository: 'example/mearl-skills',
            skill: 'bad-url',
            title: 'Bad URL',
            description: 'Should strip invalid hostedUrl without failing catalog',
            icon: 'blocks',
            hostedUrl: 'javascript:alert(1)',
          },
          {
            id: 'plugin:browser-manager',
            plugin: 'browser-manager',
            repository: 'mearlhq/mearl',
            skill: 'browser-manager',
            title: 'Reserved',
            description: 'Cannot be hosted',
            icon: 'blocks',
            hostedUrl: 'https://mearlhq.github.io/mearl/tools/browser-manager/',
          },
        ],
      },
      'https://mearlhq.github.io/mearl/toolbox.json',
    );

    expect(parsed[0].hostedUrl).toBe('https://mearlhq.github.io/mearl/tools/format-converter/');
    expect(parsed[1].hostedUrl).toBe('https://community.example.com/tools/demo/');
    expect(parsed[2].hostedUrl).toBeUndefined();
    expect(parsed[3].hostedUrl).toBeUndefined();
    expect(isValidHostedToolUrl('tools/demo/', 'http://127.0.0.1:4321/toolbox.json')).toBe(
      'http://127.0.0.1:4321/tools/demo/',
    );
    expect(isValidHostedToolUrl('http://127.0.0.1:4321/tools/demo/')).toBe(
      'http://127.0.0.1:4321/tools/demo/',
    );
    expect(isValidHostedToolUrl('http://evil.example.com/demo/')).toBeNull();
    expect(
      isValidHostedToolUrl('http://evil.example.com/demo/', 'http://127.0.0.1:4321/toolbox.json'),
    ).toBeNull();
  });

  it('installs, syncs metadata, merges with local priority, degrades on disconnect, and uninstalls', async () => {
    const catalogTool: ToolboxInstallableTool = {
      id: 'plugin:convert',
      plugin: 'convert',
      repository: 'mearlhq/mearl',
      skill: 'format-converter',
      title: '格式转换',
      description: '双向转换',
      icon: 'wrench',
      hostedUrl: 'https://mearlhq.github.io/mearl/tools/format-converter/',
    };

    await installHostedTool(catalogTool, 'official');
    const installed = await readInstalledHostedTools();
    expect(installed).toHaveLength(1);
    expect(storage.has(HOSTED_TOOLBOX_STORAGE_KEY)).toBe(true);
    expect(toHostedOpenResult(installed[0]).page).toEqual({
      type: 'hosted',
      url: 'https://mearlhq.github.io/mearl/tools/format-converter/',
    });

    // Local + hosted deduplication: local takes priority when native host is online
    const mergedOnline = mergeToolboxTools(
      [{ id: 'plugin:convert', plugin: 'convert', title: '格式转换', order: 65 }],
      installed,
      { nativeHostAvailable: true },
    );
    expect(mergedOnline).toHaveLength(1);
    expect(mergedOnline[0].runtime).toBe('local');
    expect(mergedOnline[0].hasLocal).toBe(true);
    expect(mergedOnline[0].hasHosted).toBe(true);

    // Native host offline: hosted tool stays available
    const mergedOffline = mergeToolboxTools([], installed, { nativeHostAvailable: false });
    expect(mergedOffline).toHaveLength(1);
    expect(mergedOffline[0].runtime).toBe('hosted');
    expect(mergedOffline[0].hasLocal).toBe(false);

    // Metadata refresh from catalog
    await syncHostedToolsMetadata([{ ...catalogTool, title: '格式转换 v2' }]);
    const refreshed = await readInstalledHostedTools();
    expect(refreshed[0].title).toBe('格式转换 v2');

    await uninstallHostedTool('plugin:convert');
    expect(await readInstalledHostedTools()).toHaveLength(0);
  });

  it('does not prune local tool IDs from unread baseline when native host is offline', () => {
    expect(syncToolboxUnreadTools(['plugin:hosts', 'plugin:convert'])).toEqual([]);
    // Offline: only hosted tool visible; must not prune plugin:hosts
    expect(syncToolboxUnreadTools(['plugin:convert'], { pruneMissing: false })).toEqual([]);
    // Reconnected: plugin:hosts returns without false New badge
    expect(
      syncToolboxUnreadTools(['plugin:hosts', 'plugin:convert'], { pruneMissing: true }),
    ).toEqual([]);
  });
});

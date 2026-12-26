import { describe, expect, it, vi } from 'vitest';
import catalog from '../../test/fixtures/toolboxCatalog';
import {
  COMMUNITY_TOOLBOX_CATALOG_URL,
  fetchToolboxCatalog,
  formatToolboxRepository,
  parseToolboxCatalog,
  toolboxCatalogSources,
  toolboxSkillSource,
  toolboxToolUrl,
  TOOLBOX_CATALOG_URL,
} from '../toolboxCatalog';

describe('website toolbox catalog', () => {
  it('loads website metadata and preserves install arguments and translations', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify(catalog)));
    expect(await fetchToolboxCatalog(fetchImpl)).toEqual(catalog.tools);
    expect(fetchImpl).toHaveBeenCalledWith(
      TOOLBOX_CATALOG_URL,
      expect.objectContaining({ cache: 'no-cache', signal: expect.any(AbortSignal) }),
    );
  });

  it('allows an explicitly empty catalog', () => {
    expect(parseToolboxCatalog({ tools: [] })).toEqual([]);
  });

  it.each(['https://example.com/icon.png', '<svg xmlns="http://www.w3.org/2000/svg"/>'])(
    'preserves custom catalog icons: %s',
    icon => {
      expect(parseToolboxCatalog({ tools: [{ ...catalog.tools[0], icon }] })[0].icon).toBe(icon);
    },
  );

  it.each([
    { tools: [{ ...catalog.tools[0], id: 'plugin:other' }] },
    { tools: [catalog.tools[0], catalog.tools[0]] },
    { tools: [{ ...catalog.tools[0], repository: '--source' }] },
    { tools: [{ ...catalog.tools[0], skill: '../skill' }] },
    { tools: [{ ...catalog.tools[0], icon: 'javascript:alert(1)' }] },
    { tools: [{ ...catalog.tools[0], url: 'javascript:alert(1)' }] },
    { tools: [{ ...catalog.tools[0], url: 'http://example.com/tool' }] },
    { tools: [{ ...catalog.tools[0], locales: { en: { title: 3 } } }] },
    {},
  ])('rejects malformed installation metadata: %j', value => {
    expect(() => parseToolboxCatalog(value)).toThrow('Invalid toolbox catalog');
  });

  it('reports failed HTTP requests without interpreting the response as a catalog', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 503 }));
    await expect(fetchToolboxCatalog(fetchImpl)).rejects.toThrow('HTTP 503');
  });
});

it.each(['3.0.0', '3.0.0-beta.0'])('loads the website directory for release %s', async version => {
  vi.resetModules();
  const manifest = vi.spyOn(chrome.runtime, 'getManifest').mockReturnValue({
    manifest_version: 3,
    name: 'Mearl',
    version: '3.0.0',
    version_name: version,
  });
  try {
    const catalog = await import('../toolboxCatalog');
    expect(catalog.TOOLBOX_CATALOG_URL).toBe('https://mearlhq.github.io/mearl/toolbox.json');
    expect(catalog.COMMUNITY_TOOLBOX_CATALOG_URL).toBe(
      'https://mearlhq.github.io/mearl/toolbox-community.json',
    );
  } finally {
    manifest.mockRestore();
  }
});

it('orders preset directories before official and community while deduplicating built-in URLs', () => {
  expect(
    toolboxCatalogSources({
      team: { url: 'https://team.example/tools.json', label: 'Team' },
      duplicate: { url: TOOLBOX_CATALOG_URL },
      'duplicate-community': { url: COMMUNITY_TOOLBOX_CATALOG_URL },
      disabled: { enabled: false },
    }),
  ).toEqual([
    { id: 'team', url: 'https://team.example/tools.json', label: 'Team', kind: 'preset' },
    { id: 'official', url: TOOLBOX_CATALOG_URL, label: 'Official', kind: 'official' },
    {
      id: 'community',
      url: COMMUNITY_TOOLBOX_CATALOG_URL,
      label: 'Community',
      kind: 'community',
    },
  ]);
});

it.each([
  ['mearlhq/mearl', 'mearlhq/mearl'],
  ['trip/mearl#main', 'trip/mearl'],
  ['git@gitlab.example.com:trip/mearl.git#main', 'trip/mearl'],
  ['https://code.example.test/team/skills.git#release/v3', 'team/skills'],
  ['ssh://git@code.example.test:2222/team/skills.git#main', 'team/skills'],
])('formats repository %s as %s', (repository, expected) => {
  expect(formatToolboxRepository(repository)).toBe(expected);
});

it.each([
  [
    { repository: 'mearlhq/mearl', skill: 'agent-monkey' },
    'https://github.com/mearlhq/mearl/tree/main/skills/agent-monkey',
  ],
  [
    { repository: 'alice/mearl-tools#main', skill: 'helper' },
    'https://github.com/alice/mearl-tools',
  ],
  [
    { repository: 'git@gitlab.example.com:trip/mearl.git#main', skill: 'app-capture' },
    'https://gitlab.example.com/trip/mearl',
  ],
  [
    { repository: 'https://code.example.test/team/skills.git#release/v3', skill: 'tool' },
    'https://code.example.test/team/skills',
  ],
  [
    { repository: 'ssh://git@code.example.test/team/skills.git#main', skill: 'tool' },
    'https://code.example.test/team/skills',
  ],
  [
    { repository: 'ssh://git@code.example.test:2222/team/skills.git#main', skill: 'tool' },
    undefined,
  ],
  [
    {
      repository: 'ssh://git@code.example.test:2222/team/skills.git#main',
      skill: 'tool',
      url: 'https://docs.example.test/tool',
    },
    'https://docs.example.test/tool',
  ],
  [
    {
      repository: 'mearlhq/mearl',
      skill: 'agent-monkey',
      url: 'javascript:alert(1)',
    },
    undefined,
  ],
  [
    {
      repository: 'git@..:team/skills.git',
      skill: 'tool',
    },
    undefined,
  ],
])('derives clickable tool URL for %j', (tool, expected) => {
  expect(toolboxToolUrl(tool)).toBe(expected);
});

it('preserves a valid optional https tool url when parsing a catalog', () => {
  const parsed = parseToolboxCatalog({
    tools: [{ ...catalog.tools[0], url: 'https://example.com/tools/convert' }],
  });
  expect(parsed[0].url).toBe('https://example.com/tools/convert');
});
it.each([
  'git@code.example.test:team/skills.git#release/v3',
  'https://code.example.test/team/skills.git#release/v3',
])('preserves a trusted directory Git source for the preset-selected manager: %s', repository => {
  expect(parseToolboxCatalog({ tools: [{ ...catalog.tools[0], repository }] })[0].repository).toBe(
    repository,
  );
  expect(toolboxSkillSource(repository)).toBe(repository);
});
it.each([
  'file:///etc/passwd',
  'https://user:secret@example.com/repo',
  'ssh://user:secret@example.com/repo',
  'https://example.com/repo?token=secret',
  '--source=evil',
  'team/repo\n--yes',
])('rejects unsafe install sources %s', repository => {
  expect(() => parseToolboxCatalog({ tools: [{ ...catalog.tools[0], repository }] })).toThrow(
    'Invalid toolbox catalog',
  );
});
it('bounds downloaded directory size before parsing or caching it', async () => {
  await expect(
    fetchToolboxCatalog(
      vi.fn<typeof fetch>().mockResolvedValue(new Response('x'.repeat(256 * 1024 + 1))),
    ),
  ).rejects.toThrow('256 KiB');
});

it('makes the official GitHub source explicit without reinterpreting custom sources', () => {
  expect(toolboxSkillSource('mearlhq/mearl')).toBe('https://github.com/mearlhq/mearl');
  expect(toolboxSkillSource('trip/mearl')).toBe('trip/mearl');
  expect(toolboxSkillSource('https://github.com/example/tools')).toBe(
    'https://github.com/example/tools',
  );
});

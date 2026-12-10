import { describe, expect, it } from 'vitest';
import {
  selectHeaderWidgets,
  validateHeaderWidget,
  validateHeaderWidgetBadgeState,
  validateHeaderWidgetSvg,
} from '../headerWidgets.js';
import {
  bundleDigest,
  prepareBundle,
  verifyBundle,
  type BundleManifest,
  type PreparedBundle,
} from '../bundle.js';

const baseDefinition = () => ({
  schemaVersion: 1 as const,
  id: 'accounts',
  title: { en: 'Test Accounts', zh_CN: '测试账号' },
  icon: 'user' as const,
  surfaces: ['popup', 'panel'] as const,
  setting: 'accountsEnabled',
  badge: {
    hook: 'accounts.badge',
    placeholder: { en: 'Sign in', zh_CN: '登录' },
    cacheLabel: true,
  },
  popover: {
    entry: 'views/account-widget.bin',
    actions: {
      list: {
        hook: 'accounts.list',
        setting: 'accountsEnabled',
        disabledResult: { success: false },
      },
    },
    preferences: { filter: { area: 'local' as const } },
    logins: {
      portal: {
        url: 'https://accounts.example.test/login',
        title: { en: 'Sign in', zh_CN: '登录' },
      },
    },
    width: 300,
    maxHeight: 420,
    permissions: ['https://accounts.example.test/*'],
  },
});

async function makeBundle(
  id: string,
  widgets: Array<{
    path: string;
    definition: unknown;
    html?: string;
    svg?: { path: string; content: string };
  }>,
  bindings: Record<string, string> = { 'accounts.badge': 'badge', 'accounts.list': 'list' },
): Promise<PreparedBundle> {
  const runtimeBytes = new TextEncoder().encode(
    'module.exports = () => ({ badge: () => ({}), list: () => ({}) });',
  );
  const resources: Record<string, Uint8Array> = { 'runtime.cjs': runtimeBytes };
  const manifestResources: BundleManifest['resources'] = {
    'runtime.cjs': {
      sha256: await bundleDigest(runtimeBytes),
      byteLength: runtimeBytes.byteLength,
    },
  };
  const headerWidgets: string[] = [];
  for (const widget of widgets) {
    const defBytes = new TextEncoder().encode(JSON.stringify(widget.definition));
    resources[widget.path] = defBytes;
    manifestResources[widget.path] = {
      sha256: await bundleDigest(defBytes),
      byteLength: defBytes.byteLength,
    };
    headerWidgets.push(widget.path);
    const entry = (widget.definition as { popover?: { entry?: string } }).popover?.entry;
    if (entry && !(entry in resources)) {
      const htmlBytes = new TextEncoder().encode(widget.html ?? '<div>widget</div>');
      resources[entry] = htmlBytes;
      manifestResources[entry] = {
        sha256: await bundleDigest(htmlBytes),
        byteLength: htmlBytes.byteLength,
      };
    }
    if (widget.svg) {
      const svgBytes = new TextEncoder().encode(widget.svg.content);
      resources[widget.svg.path] = svgBytes;
      manifestResources[widget.svg.path] = {
        sha256: await bundleDigest(svgBytes),
        byteLength: svgBytes.byteLength,
      };
    }
  }
  const manifest: BundleManifest = {
    schemaVersion: 1,
    id,
    version: '1.0.0',
    requires: { mearlApi: '^1' },
    resources: manifestResources,
    contributions: {
      appProfiles: [],
      headerWidgets,
      browserRuntimes: { extension: { entry: 'runtime.cjs', bindings } },
    },
  };
  const source = `https://example.test/${id}/bundle.json`;
  const load = async (url: string) => {
    if (url === source) return new TextEncoder().encode(JSON.stringify(manifest));
    const rel = new URL(url).pathname.replace(`/${id}/`, '');
    return resources[rel];
  };
  return prepareBundle(source, { mearlApiVersion: '1.0.0', expectedId: id, load });
}

describe('headerWidgets contract', () => {
  it('validates a complete header widget definition and rejects invalid fields', () => {
    const validated = validateHeaderWidget(baseDefinition());
    expect(validated.id).toBe('accounts');
    expect(validated.popover.width).toBe(300);

    expect(() => validateHeaderWidget({ ...baseDefinition(), icon: 'not-an-icon' })).toThrow();
    expect(() => validateHeaderWidget({ ...baseDefinition(), setting: 'agentEnabled' })).toThrow();
    expect(() =>
      validateHeaderWidget({
        ...baseDefinition(),
        popover: { ...baseDefinition().popover, width: 600 },
      }),
    ).toThrow();
    for (const badOrigin of [
      'ftp://accounts.example.test/*',
      'https://*/*',
      'https://*.com/*',
      'https://a.*.example.com/*',
      '*://accounts.example.test/*',
    ]) {
      expect(() =>
        validateHeaderWidget({
          ...baseDefinition(),
          popover: {
            ...baseDefinition().popover,
            permissions: [badOrigin],
          },
        }),
      ).toThrow();
    }
    expect(() =>
      validateHeaderWidget({
        ...baseDefinition(),
        popover: {
          ...baseDefinition().popover,
          permissions: ['https://Accounts.example.test/*', 'https://accounts.example.test/*'],
        },
      }),
    ).toThrow();
  });

  it('sanitizes SVG icon resources against active or external content', () => {
    expect(
      validateHeaderWidgetSvg('<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>'),
    ).toContain('<svg');
    expect(() => validateHeaderWidgetSvg('<svg><script>alert(1)</script></svg>')).toThrow();
    expect(() => validateHeaderWidgetSvg('<svg onclick="x()"></svg>')).toThrow();
    expect(() =>
      validateHeaderWidgetSvg('<svg><image href="https://evil.test/x.png"/></svg>'),
    ).toThrow();
    expect(() =>
      validateHeaderWidgetSvg('<svg style="fill:url(https://evil.test)"></svg>'),
    ).toThrow();
    expect(() =>
      validateHeaderWidgetSvg('<svg><path fill="url(https://evil.test/x.svg#a)"/></svg>'),
    ).toThrow();
    expect(() => validateHeaderWidgetSvg('<svg><use href="#x"/></svg>')).toThrow();
    expect(() => validateHeaderWidgetSvg('<svg><animateTransform/></svg>')).toThrow();
    expect(() => validateHeaderWidgetSvg('<svg></svg><svg></svg>')).toThrow();
    expect(() => validateHeaderWidgetSvg('<svg><![CDATA[x]]></svg>')).toThrow();
  });

  it('selects widgets from multiple bundles in deterministic order and supports offline verification', async () => {
    const first = await makeBundle('bundle-a', [
      {
        path: 'widgets/accounts.json',
        definition: baseDefinition(),
      },
    ]);
    const second = await makeBundle('bundle-b', [
      {
        path: 'widgets/status.json',
        definition: {
          ...baseDefinition(),
          id: 'status',
          icon: { resource: 'icons/status.svg' },
          popover: { ...baseDefinition().popover, entry: 'views/status.bin' },
        },
        svg: {
          path: 'icons/status.svg',
          content: '<svg viewBox="0 0 16 16"><path d="M2 8h12"/></svg>',
        },
      },
    ]);
    expect((await verifyBundle(first, '1.0.0')).manifest.contributions?.headerWidgets).toEqual([
      'widgets/accounts.json',
    ]);
    const selected = selectHeaderWidgets([first, second], '1.0.0');
    expect(selected.map(item => item.key)).toEqual(['bundle-a/accounts', 'bundle-b/status']);
    expect(selected[1].svgIcon).toContain('<svg');
  });

  it('rejects missing runtime hooks, duplicate widget ids, and excessive active widgets', async () => {
    await expect(
      makeBundle('bad-hook', [{ path: 'widgets/accounts.json', definition: baseDefinition() }], {
        'accounts.list': 'list',
      }),
    ).rejects.toThrow('badge hook');

    await expect(
      makeBundle('dup-id', [
        { path: 'widgets/one.json', definition: baseDefinition() },
        { path: 'widgets/two.json', definition: baseDefinition() },
      ]),
    ).rejects.toThrow('Duplicate header widget id');

    const bundles = await Promise.all(
      [0, 1, 2].map(index =>
        makeBundle(
          `many-${index}`,
          [0, 1, 2].map(item => ({
            path: `widgets/w${item}.json`,
            definition: {
              ...baseDefinition(),
              id: `w${item}`,
              popover: { ...baseDefinition().popover, entry: `views/w${item}.bin` },
            },
          })),
        ),
      ),
    );
    expect(() => selectHeaderWidgets(bundles, '1.0.0')).toThrow('exceeds 8');
  });

  it('validates badge state payloads returned by badge.hook', () => {
    expect(
      validateHeaderWidgetBadgeState({
        label: ' tester01 ',
        tooltip: 'Active account',
        tone: 'active',
        watchCookies: [{ name: 'sid', domain: 'example.test' }],
      }),
    ).toEqual({
      label: 'tester01',
      tooltip: 'Active account',
      tone: 'active',
      watchCookies: [{ name: 'sid', domain: 'example.test' }],
    });
    expect(() => validateHeaderWidgetBadgeState({ tone: 'purple' })).toThrow();
    expect(() => validateHeaderWidgetBadgeState({ label: 'a'.repeat(65) })).toThrow();
  });
});

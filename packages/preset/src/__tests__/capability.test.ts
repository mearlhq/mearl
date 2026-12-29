import { describe, expect, it } from 'vitest';
import {
  BundleError,
  bundleDigest,
  bundleTargets,
  prepareBrowserBundleSnapshot,
  prepareBundle,
  prepareNodeBundleSnapshot,
  selectCapabilityPrimitives,
  selectControllers,
  selectControls,
  selectHeaderWidgets,
  selectRequestUi,
  selectViews,
  validateBundleManifest,
  verifyBundle,
  type BundleManifest,
  type PreparedBundle,
} from '../capabilities.js';

const encoder = new TextEncoder();

async function buildPrepared(
  id: string,
  files: Record<string, string | object>,
  overrides: Partial<Omit<BundleManifest, 'schemaVersion' | 'id' | 'version' | 'resources'>> = {},
): Promise<PreparedBundle> {
  const resources: BundleManifest['resources'] = {};
  const buffers: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(files)) {
    const bytes = encoder.encode(typeof content === 'string' ? content : JSON.stringify(content));
    resources[path] = { sha256: await bundleDigest(bytes), byteLength: bytes.byteLength };
    buffers[path] = bytes;
  }
  const manifest: BundleManifest = {
    schemaVersion: 2,
    id,
    version: '2.0.0',
    requires: { mearlApi: '^2.0.0' },
    resources,
    ...overrides,
  };
  const baseUrl = `https://cdn.example.com/${id}/`;
  const manifestUrl = `${baseUrl}bundle.json`;
  const manifestBytes = encoder.encode(JSON.stringify(manifest));
  return prepareBundle(manifestUrl, {
    expectedId: id,
    mearlApiVersion: '2.0.0',
    load: async url => {
      if (url === manifestUrl) return manifestBytes;
      const rel = url.slice(baseUrl.length);
      if (!Object.hasOwn(buffers, rel)) throw new Error(`Unexpected resource ${url}`);
      return buffers[rel];
    },
  });
}

describe('Capability Package v2', () => {
  it('prepares and verifies a minimal app-profile bundle without boilerplate', async () => {
    const bundle = await buildPrepared(
      'profile-sample',
      {
        'profiles/app.json': { name: 'profile-sample/h5' },
        'runtime.cjs': 'module.exports = { install() {} };',
      },
      {
        contributions: {
          appProfiles: ['profiles/app.json'],
          runtimes: { page: { main: 'runtime.cjs' } },
        },
      },
    );

    expect(bundleTargets(bundle)).toEqual(['browser']);
    const verified = await verifyBundle(bundle, '2.0.0');
    expect(verified.revision).toBe(bundle.revision);

    const tampered: PreparedBundle = {
      ...verified,
      resources: { ...verified.resources, 'runtime.cjs': encoder.encode('tampered') },
    };
    await expect(verifyBundle(tampered, '2.0.0')).rejects.toThrow(BundleError);
  });

  it('validates and selects full primitives, controllers, views, header widgets, controls, and request slots', async () => {
    const bundle = await buildPrepared(
      'browser-sample',
      {
        'browser.cjs': 'module.exports = () => ({});',
        'node.cjs': 'module.exports = () => ({});',
        'controllers/capture.json': {
          schemaVersion: 2,
          entry: 'views/capture.html',
          actions: { ping: { hook: 'capture.ping', settingRef: 'captureEnabled' } },
        },
        'views/capture.html': '<div>capture</div>',
        'ui/cases/view.json': {
          schemaVersion: 2,
          entry: 'views/cases.html',
          actions: { save: { hook: 'cases.save', settingRef: 'casesEnabled' } },
          preferences: {
            highlight: { area: 'session', shared: 'editor.highlight' },
          },
          authRefs: { portal: 'casesAuth' },
        },
        'views/cases.html': '<div>cases</div>',
        'ui/account/widget.json': {
          schemaVersion: 2,
          id: 'account',
          title: { en: 'Account', zh_CN: '账号' },
          icon: 'user-round',
          surfaces: ['popup', 'panel'],
          settingRef: 'accountsEnabled',
          capabilities: ['pageOverlay'],
          badge: { hook: 'accounts.badge', cacheLabel: true },
          popover: {
            entry: 'views/account.html',
            trigger: 'hover',
            actions: { list: { hook: 'accounts.list', settingRef: 'accountsEnabled' } },
            authRefs: { portal: 'accountsAuth' },
            width: 288,
            maxHeight: 340,
          },
        },
        'views/account.html': '<div>account</div>',
        'ui/env-control.json': {
          schemaVersion: 2,
          id: 'environment',
          kind: 'segmented',
          scope: 'tab',
          label: { en: 'Environment' },
          defaultValue: 'default',
          options: [
            {
              value: 'default',
              label: { en: 'Default' },
              effect: { kind: 'networkRoutes', plan: { routes: [] } },
            },
            {
              value: 'pre',
              label: { en: 'Pre' },
              effect: {
                kind: 'networkRoutes',
                plan: {
                  routes: [{ id: 'api', fromHost: 'api.example.com', toHost: 'pre.example.com' }],
                },
              },
            },
          ],
        },
        'ui/request.json': {
          schemaVersion: 2,
          apiLink: {
            settingRef: 'metadataEnabled',
            url: 'https://docs.example.com/api',
            apiParameter: 'name',
            versionParameter: 'ver',
            title: { en: 'Open docs' },
          },
          fieldDecorators: [
            {
              target: 'responseHeader',
              name: 'x-trace-id',
              kind: 'copyBadge',
              headerCopy: true,
              title: { en: 'Trace ID' },
            },
            {
              target: 'queryParam',
              name: 'spm',
              kind: 'metadataLookup',
              operation: 'tracking.spmName',
            },
          ],
          detailSections: [
            {
              id: 'rpc-meta',
              title: { en: 'RPC Metadata' },
              toggleLabel: { en: 'RPC' },
              notFound: { en: 'Not found' },
              hook: 'request.meta',
              settingRef: 'metadataEnabled',
              auth: {
                authRef: 'docsAuth',
                requiredMessage: { en: 'Please sign in' },
                errorIncludes: ['unauthorized'],
              },
            },
          ],
          actions: [{ id: 'share', title: { en: 'Share' }, icon: 'link', hook: 'request.share' }],
          caseSaver: {
            settingRef: 'casesEnabled',
            listHook: 'cases.list',
            saveHook: 'cases.save',
            identityOperation: 'capture.identity',
          },
        },
        'data/rules.json': { defaultRule: { enabled: true } },
        'data/queries.json': { defaultQuery: { enabled: true } },
      },
      {
        permissions: { origins: ['https://docs.example.com/*', 'https://accounts.example.com/*'] },
        defaults: { timeout: 30 },
        contributions: {
          runtimes: {
            browser: {
              extension: {
                entry: 'browser.cjs',
                bindings: {
                  'accounts.loginAssist': 'loginAssist',
                  'accounts.badge': 'badge',
                  'accounts.list': 'listAccounts',
                  'capture.ping': 'ping',
                  'capture.identity': 'identity',
                  'cases.list': 'listCases',
                  'cases.save': 'saveCase',
                  'request.meta': 'meta',
                  'request.share': 'share',
                  'tracking.spmName': 'spmName',
                },
              },
            },
            node: {
              'native-host': {
                entry: 'node.cjs',
                bindings: { 'sample.node': 'handle' },
              },
            },
          },
          settings: {
            accountsEnabled: { type: 'boolean', label: { en: 'Accounts' }, default: true },
            casesEnabled: { type: 'boolean', label: { en: 'Cases' }, default: true },
            captureEnabled: { type: 'boolean', label: { en: 'Capture' }, default: true },
            metadataEnabled: { type: 'boolean', label: { en: 'Metadata' }, default: true },
          },
          auth: {
            accountsAuth: { url: 'https://accounts.example.com/login', title: { en: 'Login' } },
            casesAuth: { url: 'https://cases.example.com/login', title: { en: 'Login' } },
            docsAuth: { url: 'https://docs.example.com/login', title: { en: 'Login' } },
          },
          operations: {
            loginAssist: { hook: 'accounts.loginAssist', settingRef: 'accountsEnabled' },
            'capture.identity': { hook: 'capture.identity' },
            'tracking.spmName': { hook: 'tracking.spmName' },
          },
          controllers: { captureController: 'controllers/capture.json' },
          ui: {
            views: { requestCases: 'ui/cases/view.json' },
            headerWidgets: ['ui/account/widget.json'],
            controls: ['ui/env-control.json'],
            request: 'ui/request.json',
          },
          toolCatalogs: {
            team: { url: 'https://tools.example.com/toolbox.json', label: 'Team' },
          },
          rulePresets: 'data/rules.json',
          queryPresets: 'data/queries.json',
        },
      },
    );

    expect(bundleTargets(bundle)).toEqual(['browser', 'node']);

    const primitives = selectCapabilityPrimitives([bundle]);
    expect(Object.keys(primitives.settings)).toHaveLength(4);
    expect(Object.keys(primitives.auth)).toEqual(['accountsAuth', 'casesAuth', 'docsAuth']);
    expect(Object.keys(primitives.operations)).toContain('loginAssist');
    expect(primitives.origins).toEqual([
      'https://docs.example.com/*',
      'https://accounts.example.com/*',
    ]);

    const controllers = selectControllers([bundle]);
    expect(controllers.captureController.html).toBe('<div>capture</div>');

    const views = selectViews([bundle]);
    expect(views.requestCases.definition.authRefs).toEqual({ portal: 'casesAuth' });

    const widgets = selectHeaderWidgets([bundle]);
    expect(widgets).toHaveLength(1);
    expect(widgets[0].key).toBe('browser-sample/account');
    expect(widgets[0].definition.capabilities).toEqual(['pageOverlay']);

    const controls = selectControls([bundle]);
    expect(controls).toHaveLength(1);
    expect(controls[0].definition.id).toBe('environment');

    const requestUi = selectRequestUi([bundle]);
    expect(requestUi.apiLink?.apiParameter).toBe('name');
    expect(requestUi.detailSections).toHaveLength(1);
    expect(requestUi.actions).toHaveLength(1);
    expect(requestUi.caseSaver?.identityOperation).toBe('capture.identity');

    const nodeSnap = await prepareNodeBundleSnapshot([bundle], 'native-host', '2.0.0', {
      'browser-sample': { timeout: 60 },
    });
    expect(nodeSnap.snapshot.bindings['sample.node']).toEqual({
      module: 'browser-sample',
      handler: 'handle',
    });
    expect(nodeSnap.snapshot.modules['browser-sample'].config).toEqual({ timeout: 60 });

    const browserSnap = await prepareBrowserBundleSnapshot([bundle], 'extension', '2.0.0');
    expect(browserSnap.snapshot.bindings['request.meta']).toEqual({
      module: 'browser-sample',
      handler: 'meta',
    });
  });

  it('rejects reserved setting keys and dangling settingRef/authRef references', async () => {
    expect(() =>
      validateBundleManifest(
        {
          schemaVersion: 2,
          id: 'bad-setting',
          version: '1.0.0',
          resources: { 'a.json': { sha256: 'a'.repeat(64), byteLength: 2 } },
          contributions: {
            settings: {
              agentEnabled: { type: 'boolean', label: { en: 'Agent' } },
            },
          },
        },
        '2.0.0',
      ),
    ).toThrow(/Invalid setting key/);

    const badWidgetBundle = await buildPrepared(
      'bad-widget',
      {
        'browser.cjs': 'module.exports = () => ({});',
        'widget.json': {
          schemaVersion: 2,
          id: 'w',
          title: { en: 'W' },
          icon: 'user',
          popover: {
            entry: 'w.html',
            actions: { a: { hook: 'h' } },
            authRefs: { missing: 'nope' },
          },
        },
        'w.html': '<div/>',
      },
      {
        contributions: {
          runtimes: { browser: { extension: { entry: 'browser.cjs', bindings: { h: 'h' } } } },
          ui: { headerWidgets: ['widget.json'] },
        },
      },
    );
    expect(() => selectHeaderWidgets([badWidgetBundle])).toThrow(/declared bundle auth entry/);
  });

  it('rejects shared preferences in header widgets and non-whitelisted view slots', async () => {
    const widgetWithShared = await buildPrepared(
      'bad-shared-widget',
      {
        'browser.cjs': 'module.exports = () => ({});',
        'widget.json': {
          schemaVersion: 2,
          id: 'w',
          title: { en: 'W' },
          icon: 'user',
          popover: {
            entry: 'w.html',
            actions: { a: { hook: 'h' } },
            preferences: { hl: { area: 'session', shared: 'editor.highlight' } },
          },
        },
        'w.html': '<div/>',
      },
      {
        contributions: {
          runtimes: { browser: { extension: { entry: 'browser.cjs', bindings: { h: 'h' } } } },
          ui: { headerWidgets: ['widget.json'] },
        },
      },
    );
    expect(() => selectHeaderWidgets([widgetWithShared])).toThrow(/Invalid headerWidget/);

    const launcherWithShared = await buildPrepared(
      'bad-shared-view',
      {
        'browser.cjs': 'module.exports = () => ({});',
        'view.json': {
          schemaVersion: 2,
          entry: 'v.html',
          actions: { a: { hook: 'h' } },
          preferences: { hl: { area: 'session', shared: 'editor.highlight' } },
        },
        'v.html': '<div/>',
      },
      {
        contributions: {
          runtimes: { browser: { extension: { entry: 'browser.cjs', bindings: { h: 'h' } } } },
          ui: { views: { captureLauncher: 'view.json' } },
        },
      },
    );
    expect(() => selectViews([launcherWithShared])).toThrow(/Invalid view\(captureLauncher\)/);
  });

  it('enforces exclusive networkRoutes lock across bundles and rejects colliding fieldDecorators while allowing multi-bundle detailSections', async () => {
    const makeEnvBundle = (id: string, controlId: string) =>
      buildPrepared(
        id,
        {
          'ctrl.json': {
            schemaVersion: 2,
            id: controlId,
            kind: 'segmented',
            scope: 'tab',
            label: { en: 'Env' },
            defaultValue: 'default',
            options: [
              {
                value: 'default',
                label: { en: 'Default' },
                effect: { kind: 'networkRoutes', plan: { routes: [] } },
              },
              {
                value: 'pre',
                label: { en: 'Pre' },
                effect: {
                  kind: 'networkRoutes',
                  plan: {
                    routes: [{ id: 'r', fromHost: 'a.example.com', toHost: 'b.example.com' }],
                  },
                },
              },
            ],
          },
        },
        { contributions: { ui: { controls: ['ctrl.json'] } } },
      );

    const envA = await makeEnvBundle('pkg-a', 'env-a');
    const envB = await makeEnvBundle('pkg-b', 'env-b');
    expect(() => selectControls([envA, envB])).toThrow(/BUNDLE_CONFLICT/);

    const reqA = await buildPrepared(
      'req-a',
      {
        'b.cjs': 'module.exports = () => ({});',
        'req.json': {
          schemaVersion: 2,
          detailSections: [
            {
              id: 'sec',
              title: { en: 'A' },
              toggleLabel: { en: 'A' },
              notFound: { en: 'None' },
              hook: 'h.a',
            },
          ],
          fieldDecorators: [{ target: 'queryParam', name: 'traceId', kind: 'copyBadge' }],
        },
      },
      {
        contributions: {
          runtimes: { browser: { extension: { entry: 'b.cjs', bindings: { 'h.a': 'a' } } } },
          ui: { request: 'req.json' },
        },
      },
    );

    const reqB = await buildPrepared(
      'req-b',
      {
        'b.cjs': 'module.exports = () => ({});',
        'req.json': {
          schemaVersion: 2,
          detailSections: [
            {
              id: 'sec',
              title: { en: 'B' },
              toggleLabel: { en: 'B' },
              notFound: { en: 'None' },
              hook: 'h.b',
            },
          ],
        },
      },
      {
        contributions: {
          runtimes: { browser: { extension: { entry: 'b.cjs', bindings: { 'h.b': 'b' } } } },
          ui: { request: 'req.json' },
        },
      },
    );

    const combined = selectRequestUi([reqA, reqB]);
    expect(combined.detailSections.map(s => s.key)).toEqual(['req-a:sec', 'req-b:sec']);

    const reqConflict = await buildPrepared(
      'req-c',
      {
        'req.json': {
          schemaVersion: 2,
          fieldDecorators: [{ target: 'queryParam', name: 'TRACEID', kind: 'copyBadge' }],
        },
      },
      { contributions: { ui: { request: 'req.json' } } },
    );
    expect(() => selectRequestUi([reqA, reqConflict])).toThrow(/BUNDLE_CONFLICT/);
  });

  it('enforces bundle origin fence on view/controller permissions, control kind fields, BundleError wrapping, and primitive conflicts', async () => {
    const leakyView = await buildPrepared(
      'leaky-view',
      {
        'b.cjs': 'module.exports = () => ({});',
        'v.json': {
          schemaVersion: 2,
          entry: 'v.html',
          actions: { a: { hook: 'h' } },
          permissions: ['https://unlisted.example.org/*'],
        },
        'v.html': '<div/>',
      },
      {
        permissions: { origins: ['https://allowed.example.com/*'] },
        contributions: {
          runtimes: { browser: { extension: { entry: 'b.cjs', bindings: { h: 'h' } } } },
          ui: { views: { captureLauncher: 'v.json' } },
        },
      },
    );
    expect(() => selectViews([leakyView])).toThrow(/bundle permissions\.origins/);

    const badActionCtrl = await buildPrepared(
      'bad-ctrl',
      {
        'b.cjs': 'module.exports = () => ({});',
        'c.json': {
          schemaVersion: 2,
          id: 'act',
          kind: 'action',
          scope: 'tab',
          label: { en: 'Act' },
          hook: 'h',
          defaultValue: 'bad',
        },
      },
      {
        contributions: {
          runtimes: { browser: { extension: { entry: 'b.cjs', bindings: { h: 'h' } } } },
          ui: { controls: ['c.json'] },
        },
      },
    );
    expect(() => selectControls([badActionCtrl])).toThrow(/Action control cannot declare/);

    const nonObjectView = await buildPrepared(
      'non-obj-view',
      { 'v.json': '[]', 'v.html': '<div/>' },
      { contributions: { ui: { views: { captureLauncher: 'v.json' } } } },
    );
    try {
      selectViews([nonObjectView]);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BundleError);
    }

    const primA = await buildPrepared(
      'prim-a',
      { 'a.txt': 'ok' },
      { contributions: { settings: { sharedEnabled: { type: 'boolean', label: { en: 'A' } } } } },
    );
    const primB = await buildPrepared(
      'prim-b',
      { 'b.txt': 'ok' },
      { contributions: { settings: { sharedEnabled: { type: 'boolean', label: { en: 'B' } } } } },
    );
    expect(() => selectCapabilityPrimitives([primA, primB])).toThrow(/BUNDLE_CONFLICT/);
  });
});

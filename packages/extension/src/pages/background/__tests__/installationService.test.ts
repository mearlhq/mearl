import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseInstallationConfig } from '@mearl/preset/installation';
import { createInstallationService } from '../installationService';
import { createBrowserCapabilityRegistry } from '../browserCapabilityRegistry';
import { getAgentAllowedOrigins } from '../../../shared/proxyPermissions';
import {
  INSTALLATION_ACTION,
  INSTALLATION_BRIDGE_URL,
  INSTALLATION_SITE,
  INSTALLATION_VIEW_PATH,
  SHOW_PRESET_INSTALLATION_POPUP,
} from '../../../shared/installation';

const agent = vi.hoisted(() => ({
  allowed: ['*://*.example.test/*'],
  disabled: [] as string[],
  all: false,
}));
vi.mock('../../../shared/proxyPermissions', () => ({
  getAgentAllowAllDomains: vi.fn(async () => agent.all),
  getAgentAllowedOrigins: vi.fn(async () =>
    agent.allowed.filter(origin => !agent.disabled.includes(origin)),
  ),
  getAllStoredAgentOrigins: vi.fn(async () => agent.allowed),
  getDisabledBuiltinOrigins: vi.fn(async () => agent.disabled),
  setStoredAgentOrigins: vi.fn(async value => {
    agent.allowed = value;
  }),
  setDisabledBuiltinOrigins: vi.fn(async value => {
    agent.disabled = value;
  }),
}));
vi.mock('../browserCapabilityRegistry', () => ({
  BROWSER_BUNDLE_API_VERSION: '2.0.0',
  browserCapabilityRegistry: vi.fn(),
  createBrowserCapabilityRegistry: vi.fn(),
}));
vi.mock('../utils/dnr', () => ({ withCookieInjection: vi.fn((_url, call) => call()) }));
vi.mock('../installPage', () => ({
  CUSTOM_INSTALL_PAGE_URL: 'https://configured.example.test/installed.html',
  CUSTOM_INSTALLATION_CATALOG_URL: 'https://configured.example.test/installation.json',
}));

let records: Record<string, any>;
let config: ReturnType<typeof parseInstallationConfig>;
let now: number;
let grants: boolean;
let topUrl: string;
let frame: any;
let status: any;
let tabs: Map<number, { id: number; url: string }>;
let nextTab: number;
let selection: {
  activeRevision: string | null;
  installationToken: string | null;
  revisions: Record<string, string>;
};
const owner = () =>
  ({
    url: INSTALLATION_BRIDGE_URL,
    origin: INSTALLATION_SITE.origin,
    tab: { id: 1 },
    frameId: 2,
    documentId: 'bridge-document',
    documentLifecycle: 'active',
  }) as chrome.runtime.MessageSender;
const input = (operation = 'open', presetId = 'team') => ({
  action: INSTALLATION_ACTION,
  operation,
  presetId,
  catalogUrl: 'https://guide.example.test/catalog.json',
});
const make = (
  install = vi.fn(async () => {
    status = {
      ...status,
      browserReady: true,
      presetId: 'team',
      presetSource: config.presets!.team.source,
    };
  }),
) => ({
  install,
  service: createInstallationService({
    configuration: async () => structuredClone(config),
    registry: {
      installationStatus: async () => status,
      captureInstallationSelection: async () => structuredClone(selection),
    } as any,
    install,
    now: () => now,
  }),
});
const uiSender = (id: string) => {
  const value = records[`mearl-installation:${id}`];
  return {
    id: 'installed-extension',
    url: `chrome-extension://installed-extension/${INSTALLATION_VIEW_PATH}?session=${id}`,
    tab: { id: value.viewTabId },
    frameId: 0,
  } as chrome.runtime.MessageSender;
};
const internal = (operation: string, session: string, authorize?: boolean) => ({
  action: INSTALLATION_ACTION,
  operation,
  session,
  ...(authorize ? { authorize } : {}),
});

async function openManaged(
  service: ReturnType<typeof createInstallationService>,
  presetId = 'team',
  existing?: chrome.runtime.MessageSender,
) {
  const url = chrome.runtime.getURL(INSTALLATION_VIEW_PATH);
  const tab = existing?.tab ?? (await chrome.tabs.create({ url }));
  const sender =
    existing ??
    ({
      id: chrome.runtime.id,
      url,
      tab,
      frameId: 0,
    } as chrome.runtime.MessageSender);
  const previous = status;
  status = { ...status, presetId, presetSource: config.presets![presetId].source };
  try {
    const result = (await service.internal(
      { action: INSTALLATION_ACTION, operation: 'restart' },
      sender,
    )) as { session: string };
    tabs.get(tab.id!)!.url = `${url}?session=${result.session}`;
    return result;
  } finally {
    status = previous;
  }
}

it('leaves the guide idle after status checks and rejects unknown requests', async () => {
  const { service, install } = make();
  await expect(service.external(input('status'), owner())).resolves.toMatchObject({
    browserReady: false,
  });
  await expect(service.external(input('unknownAction'), owner())).rejects.toThrow(
    'INVALID_INSTALLATION_REQUEST',
  );
  expect(chrome.tabs.create).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
});

beforeEach(() => {
  vi.clearAllMocks();
  records = {};
  now = 1000;
  grants = true;
  nextTab = 90;
  tabs = new Map();
  agent.allowed = ['*://*.example.test/*'];
  agent.disabled = [];
  agent.all = false;
  config = parseInstallationConfig(
    {
      schemaVersion: 2,
      guide: {
        url: 'https://guide.example.test/installed.html',
      },
      presets: {
        team: {
          label: 'Team',
          source: 'https://guide.example.test/presets/team.json',
          allowedOrigins: ['*://*.example.test/*'],
        },
      },
    },
    INSTALLATION_SITE.origin,
  );
  topUrl = config.guide!.url;
  frame = {
    url: INSTALLATION_BRIDGE_URL,
    parentFrameId: 0,
    documentId: 'bridge-document',
    parentDocumentId: 'top-document',
    documentLifecycle: 'active',
  };
  status = { browserReady: false, settingsPending: [], pending: [] };
  selection = { activeRevision: null, installationToken: null, revisions: {} };
  Object.assign(chrome, {
    runtime: {
      id: 'installed-extension',
      getURL: (path: string) => `chrome-extension://installed-extension/${path}`,
      getManifest: () => ({ version: '3.0.0' }),
      getContexts: vi.fn(async ({ tabIds = [] }: { tabIds?: number[] }) =>
        tabIds.flatMap(tabId => {
          const tab = tabs.get(tabId);
          return tab?.url.startsWith('chrome-extension://installed-extension/')
            ? [{ tabId, frameId: 0, documentUrl: tab.url }]
            : [];
        }),
      ),
      sendMessage: vi.fn(async () => undefined),
    },
    permissions: { contains: vi.fn(async () => grants) },
    storage: {
      local: (() => {
        const localRecords: Record<string, unknown> = {};
        return {
          get: vi.fn(async (key: string | null) =>
            key === null
              ? structuredClone(localRecords)
              : { [key]: structuredClone(localRecords[key]) },
          ),
          set: vi.fn(async (value: object) => {
            Object.assign(localRecords, structuredClone(value));
          }),
          remove: vi.fn(async (keys: string | string[]) => {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete localRecords[key];
          }),
        };
      })(),
      session: {
        get: vi.fn(async (key: string | null) =>
          key === null ? structuredClone(records) : { [key]: structuredClone(records[key]) },
        ),
        set: vi.fn(async (value: object) => {
          Object.assign(records, structuredClone(value));
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete records[key];
        }),
      },
    },
    webNavigation: {
      getFrame: vi.fn(async ({ frameId }: { frameId: number }) =>
        frameId === 0
          ? {
              url: topUrl,
              parentFrameId: -1,
              documentId: 'top-document',
              documentLifecycle: 'active',
            }
          : frame,
      ),
    },
    windows: {
      getLastFocused: vi.fn(async () => undefined),
      create: vi.fn(async ({ url }) => {
        const tab = await chrome.tabs.create({ url });
        return { id: tab.id, tabs: [tab] };
      }),
      update: vi.fn(async () => {}),
      remove: vi.fn(async id => tabs.delete(id)),
    },
    tabs: {
      create: vi.fn(async () => {
        const tab = { id: ++nextTab, url: 'about:blank' };
        tabs.set(tab.id, tab);
        return tab;
      }),
      get: vi.fn(async id => {
        const tab = tabs.get(id);
        if (!tab) throw new Error('closed');
        return tab;
      }),
      update: vi.fn(async (id, patch) => {
        const tab = tabs.get(id)!;
        if (patch.url) {
          const session = new URL(patch.url).searchParams.get('session');
          expect(records[`mearl-installation:${session}`].viewTabId).toBe(id);
          tab.url = patch.url;
        }
        return tab;
      }),
      reload: vi.fn(async () => {}),
      remove: vi.fn(async id => tabs.delete(id)),
    },
  });
});

describe('website installation authority', () => {
  it('requires an explicit catalog for both website transports', async () => {
    const { service } = make();
    const { catalogUrl: _catalogUrl, ...request } = input('open');
    const direct = {
      ...owner(),
      id: chrome.runtime.id,
      url: config.guide!.url,
      origin: new URL(config.guide!.url).origin,
      frameId: 0,
      documentId: 'top-document',
    };
    await expect(
      service.website({ ...request, action: 'mearlWebsiteInstallation' }, direct),
    ).rejects.toThrow('INVALID_INSTALLATION_REQUEST');
    await expect(service.external(request, owner())).rejects.toThrow(
      'INVALID_INSTALLATION_REQUEST',
    );
    await expect(service.external({ ...input(), operation: ['status'] }, owner())).rejects.toThrow(
      'INVALID_INSTALLATION_REQUEST',
    );
    await expect(
      service.external({ ...input(), source: 'https://attacker.example/' }, owner()),
    ).rejects.toThrow('INVALID_INSTALLATION_REQUEST');
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
  it.each([
    { origin: 'https://attacker.example.test' },
    { id: 'other-extension' },
    { documentLifecycle: 'prerender' },
    { documentId: 'stale-document' },
    { url: `${INSTALLATION_BRIDGE_URL}?source=evil` },
  ])('rejects an untrusted or stale external document %j', async patch => {
    const { service } = make();
    await expect(
      service.external(input(), { ...owner(), ...patch } as chrome.runtime.MessageSender),
    ).rejects.toThrow();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
  it('requires a direct frame under a page on the catalog origin', async () => {
    const { service } = make();
    frame.parentFrameId = 7;
    await expect(service.external(input(), owner())).rejects.toThrow('SOURCE_DENIED');
    frame.parentFrameId = 0;
    topUrl = 'https://other.example.test/untrusted.html';
    await expect(service.external(input(), owner())).rejects.toThrow('SOURCE_DENIED');
  });
  it('rejects a request from a bridge attached to a replaced top-level document', async () => {
    const { service } = make();
    frame.parentDocumentId = 'previous-top-document';
    await expect(service.external(input(), owner())).rejects.toThrow('INSTALLATION_PARENT_DENIED');
  });
  it.each(['bridge.html', 'connect.html', 'en/connect.html'])(
    'rejects top-level installation requests from %s',
    async path => {
      const { service } = make();
      topUrl = new URL(path, INSTALLATION_SITE).href;
      await expect(
        service.external(input('open'), {
          ...owner(),
          url: topUrl,
          frameId: 0,
          documentId: 'top-document',
        }),
      ).rejects.toThrow('SOURCE_DENIED');
      expect(chrome.tabs.create).not.toHaveBeenCalled();
    },
  );
  it('reports ready only for the catalog source and identity', async () => {
    const { service } = make();
    const { session } = await openManaged(service);
    const inspect = () => service.internal(internal('inspect', session), uiSender(session));
    status = {
      ...status,
      browserReady: true,
      presetId: 'team',
      presetSource: 'https://other.example.test/team.json',
      pending: [{ id: 'node' }],
    };
    expect(await inspect()).toMatchObject({
      browserReady: false,
      localComponentCount: 0,
    });
    status.presetSource = config.presets!.team.source;
    expect(await inspect()).toMatchObject({
      browserReady: true,
      localComponentCount: 1,
    });
    status.settingsPending = ['simulation'];
    expect(await inspect()).toMatchObject({ browserReady: false });
    status.settingsPending = [];
    grants = false;
    expect(await inspect()).toMatchObject({ browserReady: false });
    grants = true;
    agent.allowed = [];
    expect(await inspect()).toMatchObject({ browserReady: false });
  });
  it('reuses its own view when Chrome omits the tab URL', async () => {
    const { service } = make();
    const one = (await service.external(input(), owner())) as { session: string };
    vi.mocked(chrome.tabs.get).mockResolvedValue({ id: 91 } as chrome.tabs.Tab);
    const two = (await service.external(input(), owner())) as { session: string };
    expect(two.session).toBe(one.session);
    expect(chrome.runtime.getContexts).toHaveBeenCalledWith({
      contextTypes: ['TAB'],
      tabIds: [91],
    });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.reload).toHaveBeenCalledWith(91);
  });
  it.each([
    { frameId: 1 },
    { documentUrl: 'chrome-extension://installed-extension/src/pages/options/index.html' },
    {
      documentUrl: `chrome-extension://installed-extension/${INSTALLATION_VIEW_PATH}?session=other`,
    },
  ])('requires the allocated top-level installation context %j', async patch => {
    const { service } = make();
    const { session } = (await service.external(input(), owner())) as { session: string };
    Object.assign(chrome.runtime, {
      getContexts: vi.fn(async () => [
        {
          tabId: 91,
          frameId: 0,
          documentUrl: `chrome-extension://installed-extension/${INSTALLATION_VIEW_PATH}?session=${session}`,
          ...patch,
        },
      ]),
    });
    await service.external(input(), owner());
    expect(chrome.tabs.create).toHaveBeenCalledTimes(2);
    expect(chrome.tabs.reload).not.toHaveBeenCalled();
  });
  it('reuses the current view and does not navigate a tab that the user took elsewhere', async () => {
    const { service } = make();
    const one = (await service.external(input(), owner())) as { session: string };
    const two = (await service.external(input(), owner())) as { session: string };
    expect(two.session).toBe(one.session);
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    tabs.get(91)!.url = 'https://user.example.test/';
    await service.external(input(), owner());
    expect(chrome.tabs.create).toHaveBeenCalledTimes(2);
    expect(tabs.get(91)!.url).toBe('https://user.example.test/');
  });
});

describe('website source confirmation', () => {
  const catalogUrl = 'https://guide.example.test/catalog.json';
  const sender = () => ({
    ...owner(),
    id: chrome.runtime.id,
    url: config.guide!.url,
    origin: new URL(config.guide!.url).origin,
    frameId: 0,
    documentId: 'top-document',
  });
  const website = (operation = 'open', patch = {}) => ({
    action: 'mearlWebsiteInstallation',
    operation,
    presetId: 'team',
    catalogUrl,
    ...patch,
  });
  const setup = () => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify(config), { headers: { 'content-type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', fetcher);
    const install = vi.fn(async () => {
      status = {
        ...status,
        browserReady: true,
        presetId: 'team',
        presetSource: config.presets!.team.source,
      };
    });
    const native = { capture: vi.fn(async () => undefined), request: vi.fn() };
    const service = createInstallationService({
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      install,
      native,
      now: () => now,
    });
    return { service, fetcher, install, native };
  };
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    { granted: true, catalogPath: 'installation.json', skips: true },
    { granted: false, catalogPath: 'installation.json', skips: false },
    { granted: true, catalogPath: 'other.json', skips: false },
  ])(
    'skips source confirmation for the configured catalog with Chrome access ($granted, $catalogPath)',
    async ({ granted, catalogPath, skips }) => {
      const f = setup();
      topUrl = 'https://configured.example.test/installed.html';
      config.guide = { url: topUrl };
      grants = granted;
      const request = { catalogUrl: new URL(catalogPath, topUrl).href };
      await expect(f.service.website(website('status', request), sender())).resolves.toMatchObject({
        requiresSourceConfirmation: !skips,
      });
      expect(f.fetcher).not.toHaveBeenCalled();

      const { session } = (await f.service.website(website('open', request), sender())) as {
        session: string;
      };
      const view = await f.service.internal(internal('inspect', session), uiSender(session));
      expect(view).toMatchObject({ needsInstall: true });
      if (skips) {
        expect(view).toMatchObject({ presetId: 'team', source: config.presets!.team.source });
        expect(f.fetcher).toHaveBeenCalledOnce();
        expect(await f.service.website(website('open', request), sender())).toEqual({ session });
        expect(chrome.windows.create).toHaveBeenCalledOnce();
      } else {
        expect(view).toHaveProperty('needsSourceConfirmation', true);
        expect(f.fetcher).not.toHaveBeenCalled();
      }
      expect(f.install).not.toHaveBeenCalled();
    },
  );
  it('previews all choices with existing Chrome access and shares inherited manifest downloads', async () => {
    const { service, fetcher, install } = setup();
    const teamSource = config.presets!.team.source;
    const toolsSource = new URL('./tools.json', teamSource).href;
    const baseSource = new URL('./base.json', teamSource).href;
    config.presets!.tools = {
      ...config.presets!.team,
      label: 'Tools',
      source: toolsSource,
    };
    const { session } = (await service.website(website(), sender())) as { session: string };
    const ui = uiSender(session);
    agent.allowed = [];
    await expect(service.internal(internal('preview', session), ui)).rejects.toThrow(
      'INSTALLATION_SOURCE_CONFIRMATION_REQUIRED',
    );
    expect(fetcher).not.toHaveBeenCalled();
    await service.internal(internal('confirmSource', session), ui);

    const purpose = { en: 'Inspect and replay requests', zh_CN: '检查和回放请求' };
    fetcher.mockImplementation(async url => {
      const source = String(url);
      if (source === teamSource || source === toolsSource)
        return Response.json({
          schemaVersion: 2,
          id: source === teamSource ? 'team' : 'tools',
          version: '2.0.0',
          extends: { source: './base.json' },
          packages: { legacy: { enabled: false } },
          ...(source === teamSource && {
            defaults: { host: { messages: { presetInstallPurpose: purpose } } },
          }),
        });
      if (source === baseSource)
        return Response.json({
          schemaVersion: 2,
          id: 'base',
          version: '2.0.0',
          bindings: { appProfiles: { reader: 'runtime/reader' } },
          packages: {
            runtime: { source: '../runtime/bundle.json' },
            legacy: { source: '../legacy/bundle.json' },
          },
          skills: { reader: { source: 'example/reader' } },
        });
      throw new Error('Unexpected manifest');
    });

    const counts = {
      appProfileCount: 1,
      packageCount: 1,
      skillCount: 1,
      providerCount: 0,
      items: [
        {
          kind: 'skills',
          id: 'reader',
          defaultEnabled: true,
          required: false,
        },
      ],
    };
    await expect(service.internal(internal('preview', session), ui)).resolves.toEqual({
      team: { ...counts, purpose },
      tools: counts,
    });
    expect(fetcher).toHaveBeenCalledWith(
      baseSource,
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
    expect(fetcher.mock.calls.map(([url]) => String(url)).sort()).toEqual(
      [catalogUrl, teamSource, toolsSource, baseSource].sort(),
    );
    expect(install).not.toHaveBeenCalled();
    expect(agent.allowed).toEqual([]);

    grants = false;
    await expect(service.internal(internal('preview', session), ui)).resolves.toEqual({});
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('routes a catalog from the embedded bridge into the same source-confirmation session', async () => {
    const f = setup();
    const input = (operation: string, url = catalogUrl) => ({
      action: INSTALLATION_ACTION,
      operation,
      presetId: 'team',
      catalogUrl: url,
    });
    await expect(
      f.service.external(input('open', 'https://other.example/catalog.json'), owner()),
    ).rejects.toThrow('INSTALLATION_SOURCE_DENIED');
    await expect(f.service.external(input('status'), owner())).resolves.toMatchObject({
      requiresSourceConfirmation: true,
    });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    const opened = (await f.service.external(input('open'), owner())) as { session: string };
    expect(await f.service.website(website(), sender())).toEqual(opened);
    expect(
      await f.service.internal(internal('inspect', opened.session), uiSender(opened.session)),
    ).toMatchObject({
      needsSourceConfirmation: true,
      sourceRequest: { catalogUrl, requestingPage: config.guide!.url },
    });
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.native.capture).not.toHaveBeenCalled();
  });
  it('only discovers the confirmation requirement and opens an extension view before any catalog or local-service access', async () => {
    const f = setup();
    expect(await f.service.website(website('status'), sender())).toMatchObject({
      requiresSourceConfirmation: true,
      browserReady: false,
    });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    const opened = (await f.service.website(website(), sender())) as { session: string };
    expect(
      await f.service.internal(internal('inspect', opened.session), uiSender(opened.session)),
    ).toMatchObject({
      needsSourceConfirmation: true,
      sourceRequest: { catalogUrl, requestingPage: config.guide!.url },
    });
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.install).not.toHaveBeenCalled();
    expect(f.native.capture).not.toHaveBeenCalled();
    expect(await f.service.website(website(), sender())).toEqual(opened);
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
  });
  it.each([
    'http://guide.example.test/catalog.json',
    'https://attacker.test/catalog.json',
    'https://user:secret@guide.example.test/catalog.json',
    `${catalogUrl}?token=secret`,
    `${catalogUrl}#config`,
  ])('rejects a mismatched or noncanonical catalog before fetching %s', async source => {
    const f = setup();
    await expect(
      f.service.website(website('open', { catalogUrl: source }), sender()),
    ).rejects.toThrow('SOURCE_DENIED');
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
  it('requires both an extension-owned source confirmation and an explicit installation confirmation even with existing permissions', async () => {
    const f = setup();
    const { session } = (await f.service.website(website(), sender())) as { session: string };
    const ui = uiSender(session);
    await expect(f.service.internal(internal('install', session, true), ui)).rejects.toThrow(
      'SOURCE_CONFIRMATION_REQUIRED',
    );
    await expect(f.service.internal(internal('confirmSource', session), sender())).rejects.toThrow(
      'VIEW_REQUIRED',
    );
    await expect(
      f.service.internal(internal('confirmSource', session), {
        ...ui,
        tab: { id: 999 },
      } as chrome.runtime.MessageSender),
    ).rejects.toThrow('VIEW_REQUIRED');
    expect(f.fetcher).not.toHaveBeenCalled();
    const accepted = await f.service.internal(internal('confirmSource', session), ui);
    expect(accepted).toMatchObject({
      label: 'Team',
      source: config.presets!.team.source,
      sourceRequest: { catalogUrl },
      needsInstall: true,
    });
    expect(accepted).not.toHaveProperty('needsSourceConfirmation');
    expect(f.fetcher).toHaveBeenCalledWith(
      catalogUrl,
      expect.objectContaining({ redirect: 'error', credentials: 'omit' }),
    );
    expect(f.install).not.toHaveBeenCalled();
    await expect(f.service.internal(internal('install', session), ui)).rejects.toThrow(
      'AUTHORIZATION_REQUIRED',
    );
    expect(f.install).not.toHaveBeenCalled();
    expect(await f.service.internal(internal('install', session, true), ui)).toMatchObject({
      browserReady: true,
      needsInstall: false,
    });
    expect(f.install).toHaveBeenCalledOnce();
    expect(f.install).toHaveBeenCalledWith(
      config.presets!.team.source,
      'team',
      config.presets!.team.allowedOrigins,
    );
  });
  it('requires catalog access and keeps a denied request retryable without fetching', async () => {
    const f = setup();
    grants = false;
    const { session } = (await f.service.website(website(), sender())) as { session: string };
    expect(await f.service.internal(internal('inspect', session), uiSender(session))).toMatchObject(
      { missingOrigins: ['https://guide.example.test/*'] },
    );
    await expect(
      f.service.internal(internal('confirmSource', session), uiSender(session)),
    ).rejects.toThrow('PERMISSION_REQUIRED');
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.native.capture).not.toHaveBeenCalled();
    expect(records[`mearl-installation:${session}`].kind).toBe('source-request');
  });
  it.each(['guide', 'preset', 'document'])(
    'rejects a changed %s while reading a candidate catalog',
    async change => {
      const f = setup();
      const { session } = (await f.service.website(website(), sender())) as { session: string };
      if (change === 'guide') config.guide!.url = 'https://guide.example.test/other.html';
      if (change === 'preset') delete config.presets!.team;
      if (change === 'document')
        vi.mocked(chrome.webNavigation.getFrame).mockResolvedValue({
          url: topUrl,
          documentId: 'new-document',
        } as any);
      await expect(
        f.service.internal(internal('confirmSource', session), uiSender(session)),
      ).rejects.toThrow();
      expect(f.install).not.toHaveBeenCalled();
      expect(f.native.capture).not.toHaveBeenCalled();
      expect(records[`mearl-installation:${session}`].kind).toBe('source-request');
    },
  );
  it('pins the accepted catalog and rejects changes before installation', async () => {
    const f = setup();
    const { session } = (await f.service.website(website(), sender())) as { session: string };
    await f.service.internal(internal('confirmSource', session), uiSender(session));
    config.presets!.team.allowedOrigins.push('https://new.example.test/*');
    await expect(
      f.service.internal(internal('install', session, true), uiSender(session)),
    ).rejects.toThrow('CATALOG_CHANGED');
    expect(f.install).not.toHaveBeenCalled();
  });
  it('cancels without fetching or installing and expires pending requests without restarting another installation', async () => {
    const f = setup();
    const { session } = (await f.service.website(website(), sender())) as { session: string };
    const ui = uiSender(session);
    await expect(f.service.internal(internal('cancel', session), ui)).resolves.toEqual({
      cancelled: true,
    });
    expect(records).toEqual({});
    const next = (await f.service.website(website(), sender())) as { session: string };
    const nextUi = uiSender(next.session);
    now += 16 * 60_000;
    await expect(
      f.service.internal(internal('confirmSource', next.session), nextUi),
    ).rejects.toThrow('SOURCE_EXPIRED');
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.install).not.toHaveBeenCalled();
  });
});

describe('extension installation session', () => {
  it('recovers an expired automatic view from the installed trusted preset in the same tab', async () => {
    const native = {
      capture: vi.fn(async () => ({
        protocol: 2 as const,
        selection: 'a'.repeat(64),
        id: 'team',
        source: config.presets!.team.source,
      })),
      request: vi.fn(),
    };
    const service = createInstallationService({
      configuration: async () => config,
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native,
      now: () => now,
    });
    const { session } = await openManaged(service);
    const sender = uiSender(session);
    now += 16 * 60_000;
    await expect(service.internal(internal('inspect', session), sender)).rejects.toThrow(
      'SESSION_EXPIRED',
    );
    const recovered = (await service.internal(internal('restart', session), sender)) as {
      session: string;
    };
    expect(recovered.session).not.toBe(session);
    expect(records[`mearl-installation:${recovered.session}`]).toMatchObject({
      presetId: 'team',
      viewTabId: sender.tab!.id,
      nativeSelection: 'a'.repeat(64),
    });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(native.request).not.toHaveBeenCalled();
    const updatedSender = {
      ...sender,
      url: `chrome-extension://installed-extension/${INSTALLATION_VIEW_PATH}?session=${recovered.session}`,
    };
    await expect(
      service.internal(internal('inspect', recovered.session), updatedSender),
    ).resolves.toMatchObject({ needsInstall: true });
  });
  it('cannot recover arbitrary or untrusted presets or recover from a child frame', async () => {
    const { service, install } = make();
    const { session } = await openManaged(service);
    const sender = uiSender(session);
    await expect(service.internal(internal('restart', session), sender)).rejects.toThrow(
      'PRESET_UNAVAILABLE',
    );
    status = { ...status, presetId: 'team', presetSource: 'http://attacker.test/team.json' };
    await expect(service.internal(internal('restart', session), sender)).rejects.toThrow(
      'INSTALLATION_SOURCE_DENIED',
    );
    await expect(
      service.internal({ ...internal('restart', session), presetId: 'team' }, sender),
    ).rejects.toThrow('INVALID_INSTALLATION_REQUEST');
    await expect(
      service.internal(internal('restart', session), { ...sender, frameId: 1 }),
    ).rejects.toThrow('VIEW_REQUIRED');
    expect(install).not.toHaveBeenCalled();
  });
  it('shows the accepted authorization preview offline but revalidates the catalog before installation', async () => {
    const configuration = vi.fn(async () => structuredClone(config));
    const install = vi.fn();
    const service = createInstallationService({
      configuration,
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      install,
      now: () => now,
    });
    const { session } = await openManaged(service);
    configuration.mockRejectedValue(new Error('Failed to fetch'));
    grants = false;
    await expect(
      service.internal(internal('inspect', session), uiSender(session)),
    ).resolves.toMatchObject({
      label: 'Team',
      missingOrigins: config.presets!.team.allowedOrigins,
    });
    await expect(
      service.internal(internal('install', session, true), uiSender(session)),
    ).rejects.toThrow('Failed to fetch');
    expect(install).not.toHaveBeenCalled();
  });
  it('accepts Chrome storage key ordering without weakening catalog identity checks', async () => {
    const { service } = make();
    const { session } = await openManaged(service);
    const record = records[`mearl-installation:${session}`];
    record.preset = {
      label: record.preset.label,
      allowedOrigins: record.preset.allowedOrigins,
      source: record.preset.source,
    };
    await expect(
      service.internal(internal('inspect', session), uiSender(session)),
    ).resolves.toMatchObject({ needsInstall: true });
    record.preset.allowedOrigins = ['https://attacker.test/*'];
    await expect(service.internal(internal('inspect', session), uiSender(session))).rejects.toThrow(
      'CATALOG_CHANGED',
    );
  });
  it('allows only its allocated top-level extension view', async () => {
    const { service, install } = make();
    const { session } = await openManaged(service);
    const sender = uiSender(session);
    for (const patch of [
      { url: 'https://guide.example.test/' },
      { url: 'chrome-extension://installed-extension/popup.html' },
      { tab: { id: 500 } },
      { frameId: 3 },
    ]) {
      await expect(
        service.internal(internal('install', session), {
          ...sender,
          ...patch,
        } as chrome.runtime.MessageSender),
      ).rejects.toThrow('VIEW_REQUIRED');
    }
    expect(install).not.toHaveBeenCalled();
    await expect(service.internal(internal('install', session), sender)).resolves.toMatchObject({
      browserReady: true,
      needsInstall: false,
    });
  });
  it('requires browser grants and explicit Agent authorization before changing stored domains', async () => {
    const { service, install } = make();
    const { session } = await openManaged(service);
    const sender = uiSender(session);
    agent.allowed = [];
    expect(await service.internal(internal('inspect', session), sender)).toMatchObject({
      missingAuthorization: config.presets!.team.allowedOrigins,
    });
    await expect(service.internal(internal('install', session), sender)).rejects.toThrow(
      'AUTHORIZATION_REQUIRED',
    );
    grants = false;
    await expect(service.internal(internal('install', session, true), sender)).rejects.toThrow(
      'PERMISSION_REQUIRED',
    );
    expect(agent.allowed).toEqual([]);
    expect(install).not.toHaveBeenCalled();
    grants = true;
    await service.internal(internal('install', session, true), sender);
    expect(agent.allowed).toEqual(
      config.presets!.team.allowedOrigins.map(origin => origin.replace(/^(?:https?|\*):/, '*:')),
    );
  });
  it('does not restore authorization revoked after an automatic request was accepted', async () => {
    const { service, install } = make();
    const { session } = await openManaged(service);
    agent.allowed = [];
    vi.mocked(getAgentAllowedOrigins).mockResolvedValueOnce(config.presets!.team.allowedOrigins);
    await expect(service.internal(internal('install', session), uiSender(session))).rejects.toThrow(
      'AUTHORIZATION_REQUIRED',
    );
    expect(agent.allowed).toEqual([]);
    expect(install).not.toHaveBeenCalled();
  });
  it('deduplicates a live install and preserves a completed receipt across worker recreation', async () => {
    let complete!: () => void;
    const install = vi.fn(
      () =>
        new Promise<void>(resolve => {
          complete = () => {
            status = {
              ...status,
              browserReady: true,
              presetId: 'team',
              presetSource: config.presets!.team.source,
            };
            resolve();
          };
        }),
    );
    const { service } = make(install);
    const { session } = await openManaged(service);
    const sender = uiSender(session);
    const first = service.internal(internal('install', session), sender);
    const second = service.internal(internal('install', session), sender);
    await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(1));
    complete();
    await Promise.all([first, second]);
    const recreated = make().service;
    await expect(recreated.internal(internal('inspect', session), sender)).resolves.toMatchObject({
      browserReady: true,
      needsInstall: false,
    });
    status.browserReady = false;
    await expect(recreated.internal(internal('inspect', session), sender)).resolves.toMatchObject({
      browserReady: false,
      needsInstall: false,
    });
  });
  it('pins the selection before work and never re-applies a completed session', async () => {
    const { service, install } = make();
    const { session } = await openManaged(service);
    const sender = uiSender(session);
    selection.installationToken = 'a'.repeat(64);
    await expect(service.internal(internal('inspect', session), sender)).rejects.toThrow(
      'SELECTION_CHANGED',
    );
    await expect(service.internal(internal('install', session), sender)).rejects.toThrow(
      'SELECTION_CHANGED',
    );
    expect(install).not.toHaveBeenCalled();
    await openManaged(service, 'team', sender);
    await service.internal(internal('install', session), sender);
    selection.activeRevision = 'b'.repeat(64);
    status.presetId = 'other';
    expect(await service.internal(internal('inspect', session), sender)).toMatchObject({
      needsInstall: false,
      browserReady: false,
    });
    expect(await service.internal(internal('install', session), sender)).toMatchObject({
      needsInstall: false,
      browserReady: false,
    });
    expect(install).toHaveBeenCalledTimes(1);
  });
  it('keeps authorization grants from concurrent installation views', async () => {
    config.presets!.second = {
      label: 'Second',
      source: 'https://second.test/preset.json',
      allowedOrigins: ['https://second.test/*'],
    };
    agent.allowed = [];
    const { service } = make();
    const one = await openManaged(service);
    const two = await openManaged(service, 'second');
    await Promise.all([
      service.internal(internal('install', one.session, true), uiSender(one.session)),
      service.internal(internal('install', two.session, true), uiSender(two.session)),
    ]);
    expect(agent.allowed).toEqual(
      [...config.presets!.team.allowedOrigins, ...config.presets!.second.allowedOrigins].map(
        origin => origin.replace(/^(?:https?|\*):/, '*:'),
      ),
    );
  });
  it('expires sessions and rejects catalog changes before installation', async () => {
    const { service, install } = make();
    const { session } = await openManaged(service);
    const sender = uiSender(session);
    config.presets!.team.source = 'https://guide.example.test/changed.json';
    await expect(service.internal(internal('install', session), sender)).rejects.toThrow(
      'CATALOG_CHANGED',
    );
    now += 16 * 60_000;
    await expect(service.internal(internal('install', session), sender)).rejects.toThrow(
      'SESSION_EXPIRED',
    );
    expect(records).toEqual({});
    expect(install).not.toHaveBeenCalled();
  });
});

describe('catalog resource and commit authority', () => {
  const realDownload = async (resource?: string, beforeConfirm?: () => void) => {
    const committed = vi.fn();
    vi.mocked(createBrowserCapabilityRegistry).mockImplementation(
      (_store, load) =>
        ({
          applyPreset: async (input: any) => {
            expect(input.expectedSelection).toEqual(selection);
            await load(resource ?? config.presets!.team.source, { maxBytes: 4096 });
            beforeConfirm?.();
            await input.confirm();
            committed();
            status = {
              ...status,
              browserReady: true,
              presetId: 'team',
              presetSource: config.presets!.team.source,
            };
            return { pending: [] };
          },
        }) as any,
    );
    const service = createInstallationService({
      configuration: async () => structuredClone(config),
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
    });
    const { session } = await openManaged(service);
    const request = service.internal(internal('install', session), uiSender(session));
    return { request, committed };
  };
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    'http://guide.example.test/preset.json',
    'https://attacker.test/preset.json',
    'https://user:secret@guide.example.test/preset.json',
  ])('rejects an undeclared resource before fetch %s', async resource => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const { request, committed } = await realDownload(resource);
    await expect(request).rejects.toThrow('RESOURCE_DENIED');
    expect(fetcher).not.toHaveBeenCalled();
    expect(committed).not.toHaveBeenCalled();
  });
  it('does not expand an HTTP catalog scope into HTTPS even when Chrome already permits it', async () => {
    config.presets!.team.allowedOrigins.push('http://legacy.test/*');
    agent.all = true;
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const { request } = await realDownload('https://legacy.test/bundle.json');
    await expect(request).rejects.toThrow('RESOURCE_DENIED');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(['catalog', 'permission'])(
    'confirms the accepted catalog and permissions immediately before activation: %s',
    async change => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('{}')),
      );
      const { request, committed } = await realDownload(undefined, () => {
        if (change === 'catalog')
          config.presets!.team.source = 'https://guide.example.test/new.json';
        else grants = false;
      });
      await expect(request).rejects.toThrow(
        change === 'catalog' ? 'CATALOG_CHANGED' : 'PERMISSION_CHANGED',
      );
      expect(committed).not.toHaveBeenCalled();
    },
  );
});

describe('attached native installation', () => {
  const receipt = 'a'.repeat(64);
  const setup = (
    apply: (data: any) => Promise<any>,
    nativeStatus: () => any = () => ({
      id: 'team',
      revision: receipt,
      ready: true,
      browserSyncRequired: true,
    }),
  ) => {
    const native = {
      capture: vi.fn(async () => ({ protocol: 2 as const, selection: null })),
      request: vi.fn(async data =>
        ['apply', 'resume'].includes(data.operation) ? apply(data) : nativeStatus(),
      ),
    };
    const service = createInstallationService({
      configuration: async () => structuredClone(config),
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native,
      now: () => now,
    });
    return { native, service };
  };
  afterEach(() => vi.unstubAllGlobals());
  it.each(['SKILL_PLUGIN_REGISTRATION_CONFLICT', 'SKILL_PLUGIN_REGISTRATION_REQUIRED'])(
    'allows explicit replacement for a current registration issue: %s',
    async reason => {
      const f = setup(
        async () => {
          status = {
            ...status,
            presetId: 'team',
            presetSource: config.presets!.team.source,
            browserReady: true,
          };
          return { id: 'team', revision: receipt };
        },
        () => ({
          id: 'team',
          revision: receipt,
          ready: false,
          hosts: [{ state: 'active' }],
          pending: [{ runtime: 'node', id: 'helper', reason }],
        }),
      );
      const opened = await openManaged(f.service);
      const ui = uiSender(opened.session);
      await f.service.internal(internal('install', opened.session), ui);
      await f.service.internal(
        { ...internal('retry', opened.session, true), replaceSkills: ['helper'] },
        ui,
      );
      expect(f.native.request).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'resume', replaceSkills: ['helper'] }),
        expect.any(Number),
      );
    },
  );
  it('forwards only explicitly confirmed pending Skill conflicts on a retry and does not persist replacement authority', async () => {
    const f = setup(
      async () => {
        status = {
          ...status,
          presetId: 'team',
          presetSource: config.presets!.team.source,
          browserReady: true,
        };
        return { id: 'team', revision: receipt };
      },
      () => ({
        id: 'team',
        revision: receipt,
        ready: false,
        hosts: [{ state: 'active' }],
        pending: [{ runtime: 'node', id: 'helper', reason: 'SKILL_SOURCE_CONFLICT' }],
      }),
    );
    const opened = await openManaged(f.service);
    const ui = uiSender(opened.session);
    await f.service.internal(internal('install', opened.session), ui);
    await expect(
      f.service.internal(
        { ...internal('install', opened.session, true), replaceSkills: ['helper'] },
        ui,
      ),
    ).rejects.toThrow('INVALID_INSTALLATION_REQUEST');
    await expect(
      f.service.internal({ ...internal('retry', opened.session), replaceSkills: ['helper'] }, ui),
    ).rejects.toThrow('INVALID_INSTALLATION_REQUEST');
    await expect(
      f.service.internal(
        { ...internal('retry', opened.session, true), replaceSkills: ['other'] },
        ui,
      ),
    ).rejects.toThrow('INVALID_SKILL_REPLACEMENT_SELECTION');
    await f.service.internal(
      { ...internal('retry', opened.session, true), replaceSkills: ['helper'] },
      ui,
    );
    expect(f.native.request).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'resume',
        replaceSkills: ['helper'],
        expectedRevision: receipt,
      }),
      expect.any(Number),
    );
    expect(records[`mearl-installation:${opened.session}`]).not.toHaveProperty('replaceSkills');
    await f.service.internal(internal('retry', opened.session, true), ui);
    const resumes = f.native.request.mock.calls.filter(([data]) => data.operation === 'resume');
    expect(resumes.at(-1)![0]).not.toHaveProperty('replaceSkills');
  });
  it('reports local component reasons without treating another browser grant as a local failure', async () => {
    let pending = [
      { runtime: 'browser', id: 'browser-module', reason: 'BROWSER_SYNC_REQUIRED' },
      { runtime: 'node', id: 'existing-skill', reason: 'SKILL_SOURCE_CONFLICT' },
    ];
    const f = setup(
      async () => {
        status = {
          ...status,
          presetId: 'team',
          presetSource: config.presets!.team.source,
          browserReady: true,
        };
        return { id: 'team', revision: receipt };
      },
      () => ({
        id: 'team',
        revision: receipt,
        ready: false,
        hosts: [{ state: 'active' }],
        pending,
      }),
    );
    const opened = await openManaged(f.service);
    await expect(
      f.service.internal(internal('install', opened.session), uiSender(opened.session)),
    ).resolves.toMatchObject({
      localStatus: 'pending',
      localIssues: [{ id: 'existing-skill', reason: 'SKILL_SOURCE_CONFLICT' }],
    });
    pending = pending.filter(entry => entry.runtime === 'browser');
    await expect(
      f.service.internal(internal('inspect', opened.session), uiSender(opened.session)),
    ).resolves.toMatchObject({ localStatus: 'ready', localIssues: [], ready: true });
  });
  it('reads each resource once in bounded chunks and releases the captured scope after installation', async () => {
    const bytes = new Uint8Array(150_000).fill(97);
    const fetcher = vi.fn(async () => new Response(bytes));
    vi.stubGlobal('fetch', fetcher);
    let captured!: string;
    const f = setup(async data => {
      captured = data.session;
      expect(data.expectedRevision).toBe(null);
      const first = (await service.native(
        {
          operation: 'resource',
          session: data.session,
          source: config.presets!.team.source,
          offset: 0,
          maxBytes: bytes.byteLength,
        },
        vi.fn(),
      )) as any;
      const second = (await service.native(
        {
          operation: 'resource',
          session: data.session,
          source: config.presets!.team.source,
          offset: 131072,
          maxBytes: bytes.byteLength,
        },
        vi.fn(),
      )) as any;
      expect(atob(first.data)).toHaveLength(131072);
      expect(atob(second.data)).toHaveLength(18928);
      await service.native({ operation: 'confirm', session: data.session }, vi.fn());
      status = {
        ...status,
        presetId: 'team',
        presetSource: config.presets!.team.source,
        browserReady: true,
      };
      return { id: 'team', revision: receipt };
    });
    const { service } = f;
    const opened = await openManaged(service);
    expect(
      await service.internal(internal('install', opened.session), uiSender(opened.session)),
    ).toMatchObject({ ready: true, localStatus: 'ready' });
    expect(fetcher).toHaveBeenCalledOnce();
    await expect(
      service.native(
        {
          operation: 'resource',
          session: captured,
          source: config.presets!.team.source,
          offset: 0,
          maxBytes: bytes.byteLength,
        },
        vi.fn(),
      ),
    ).rejects.toThrow('SESSION_EXPIRED');
  });
  it('resumes the same session after Node commit and temporary browser synchronization failure', async () => {
    const module = await import('../browserPresetSync');
    let failed = false;
    const sync = vi
      .spyOn(module, 'synchronizeBrowserPreset')
      .mockImplementation(async (_input, _transport, _registry, options) => {
        await options?.accepted?.confirm();
        if (!failed) {
          failed = true;
          return { ...status, ready: false, accepted: false, error: 'temporarily unavailable' };
        }
        selection.activeRevision = 'b'.repeat(64);
        selection.installationToken = 'c'.repeat(64);
        status = {
          ...status,
          browserReady: true,
          ready: true,
          presetId: 'team',
          presetSource: config.presets!.team.source,
        };
        return status;
      });
    try {
      const f = setup(async data => {
        const result = (await service.native(
          { operation: 'sync', session: data.session, installationRevision: receipt },
          vi.fn(),
        )) as any;
        if (result.accepted === false) throw new Error('Browser activation rejected');
        return { id: 'team', revision: receipt };
      });
      const { service } = f;
      const opened = await openManaged(service);
      await expect(
        service.internal(internal('install', opened.session), uiSender(opened.session)),
      ).rejects.toThrow('Browser activation rejected');
      expect(records[`mearl-installation:${opened.session}`].nativeSelection).toBe(receipt);
      expect(
        await service.internal(internal('inspect', opened.session), uiSender(opened.session)),
      ).toMatchObject({ needsInstall: true });
      expect(
        await service.internal(internal('install', opened.session), uiSender(opened.session)),
      ).toMatchObject({ ready: true, localStatus: 'ready' });
      expect(
        f.native.request.mock.calls
          .filter(([data]) => ['apply', 'resume'].includes(data.operation))
          .map(([data]) => data.expectedRevision),
      ).toEqual([null, receipt]);
    } finally {
      sync.mockRestore();
    }
  });
  it('retains Node-only success without modifying an independent browser selection', async () => {
    status = {
      ...status,
      browserReady: true,
      presetId: 'independent',
      presetSource: 'https://independent.test/preset.json',
    };
    selection.activeRevision = 'b'.repeat(64);
    let disconnected = false;
    const f = setup(
      async () => ({
        id: 'team',
        revision: receipt,
        browserSyncRequired: false,
        localComponentCount: 1,
      }),
      () => {
        if (disconnected) throw new Error('Native host has exited.');
        return { id: 'team', revision: receipt, ready: true, browserSyncRequired: false };
      },
    );
    const opened = await openManaged(f.service);
    expect(
      await f.service.internal(internal('install', opened.session), uiSender(opened.session)),
    ).toMatchObject({
      ready: true,
      browserReady: false,
      browserRequired: false,
      localStatus: 'ready',
    });
    expect(selection.activeRevision).toBe('b'.repeat(64));
    expect(status.presetId).toBe('independent');
    disconnected = true;
    expect(
      await f.service.internal(internal('inspect', opened.session), uiSender(opened.session)),
    ).toMatchObject({
      ready: false,
      browserReady: false,
      browserRequired: false,
      localStatus: 'setup-required',
      localComponentCount: 1,
    });
  });
  it('does not restore a local installation whose receipt was replaced elsewhere', async () => {
    let replaced = false;
    const f = setup(
      async () => {
        status = {
          ...status,
          browserReady: true,
          presetId: 'team',
          presetSource: config.presets!.team.source,
        };
        return { id: 'team', revision: receipt };
      },
      () =>
        replaced
          ? { ready: false, changed: true }
          : { id: 'team', revision: receipt, ready: false, browserSyncRequired: true },
    );
    const opened = await openManaged(f.service);
    expect(
      await f.service.internal(internal('install', opened.session), uiSender(opened.session)),
    ).toMatchObject({ localStatus: 'pending' });
    replaced = true;
    await expect(
      f.service.internal(
        { ...internal('install', opened.session), operation: 'retry' },
        uiSender(opened.session),
      ),
    ).rejects.toThrow('SELECTION_CHANGED');
    expect(f.native.request.mock.calls.filter(([data]) => data.operation === 'apply')).toHaveLength(
      1,
    );
  });
});

describe('trusted automatic preset updates', () => {
  beforeEach(() => {
    const local: Record<string, unknown> = {};
    chrome.storage.local = {
      get: vi.fn(async key => ({ [key]: local[key] })),
      set: vi.fn(async patch => {
        Object.assign(local, patch);
      }),
      remove: vi.fn(async key => {
        delete local[key];
      }),
    } as any;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          schemaVersion: 2,
          id: 'team',
          version: '1.0.1',
          permissions: { origins: ['*://*.example.test/*'] },
        }),
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());
  const installed = () => {
    selection.activeRevision = 'a'.repeat(64);
    status = {
      ...status,
      presetId: 'team',
      presetSource: config.presets!.team.source,
      browserReady: true,
    };
  };
  it('updates an installed browser preset without opening a tab or promoting it to Node installation', async () => {
    installed();
    const install = vi.fn(async () => {
      selection.activeRevision = 'b'.repeat(64);
    });
    const native = {
      capture: vi.fn(async () => ({ protocol: 2 as const, selection: null })),
      request: vi.fn(),
    };
    const service = createInstallationService({
      configuration: async () => config,
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      install,
      native,
      now: () => now,
    });
    expect(await service.autoUpdate()).toMatchObject({ status: 'updated', id: 'team' });
    expect(native.request).not.toHaveBeenCalled();
    expect(install).toHaveBeenCalledWith(
      config.presets!.team.source,
      'team',
      config.presets!.team.allowedOrigins,
    );
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(Object.keys(records)).toEqual([]);
  });
  it('skips when no preset is installed and rejects non-HTTPS or mismatched-ID sources', async () => {
    const f = make();
    expect(await f.service.autoUpdate()).toEqual({ status: 'skipped' });
    installed();
    status.presetSource = 'file:///tmp/team.json';
    expect(await f.service.autoUpdate()).toMatchObject({ status: 'untrusted' });
    status.presetSource = config.presets!.team.source;
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ schemaVersion: 2, id: 'other', version: '1.0.1' }),
    );
    expect(await f.service.autoUpdate()).toMatchObject({ status: 'untrusted' });
    expect(f.install).not.toHaveBeenCalled();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
  it('only updates the saved source on behalf of a settings button', async () => {
    installed();
    const f = make();
    const { source } = config.presets!.team;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ schemaVersion: 2, id: 'team', version: '1.0.1' })),
    );
    expect(
      await f.service.autoUpdate({ id: 'team', source: 'https://other.example.test/team.json' }),
    ).toEqual({ status: 'skipped' });
    expect(f.install).not.toHaveBeenCalled();
    expect(await f.service.autoUpdate({ id: 'team', source })).toMatchObject({ status: 'current' });
    expect(f.install).toHaveBeenCalledOnce();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
  it('reports additional manifest permissions for a settings update without opening a tab', async () => {
    installed();
    const f = make();
    const { source } = config.presets!.team;
    const newOrigin = 'https://new.example.org/*';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          schemaVersion: 2,
          id: 'team',
          version: '1.0.1',
          permissions: { origins: [newOrigin] },
        }),
      ),
    );
    vi.mocked(chrome.permissions.contains).mockImplementation(
      async ({ origins }) => !origins?.includes(newOrigin),
    );

    expect(await f.service.autoUpdate({ id: 'team', source })).toMatchObject({
      status: 'permission-required',
      origins: [newOrigin],
    });
    expect(f.install).not.toHaveBeenCalled();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
  it('keeps a shared browser snapshot when its Native Host is unavailable', async () => {
    installed();
    status.installationRevision = 'c'.repeat(64);
    const f = make();
    expect(await f.service.autoUpdate()).toMatchObject({ status: 'waiting-native' });
    expect(f.install).not.toHaveBeenCalled();
  });
  it('classifies native preset mismatch and outdated native host during autoUpdate', async () => {
    installed();
    status.installationRevision = 'c'.repeat(64);
    const mismatch = createInstallationService({
      configuration: async () => config,
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native: {
        capture: async () => ({
          protocol: 2 as const,
          selection: 'd'.repeat(64),
          id: 'other',
          source: 'https://other.example.test/other.json',
          browserRequired: true,
        }),
        request: vi.fn(),
      },
    });
    expect(await mismatch.autoUpdate({ id: 'team', source: config.presets!.team.source })).toEqual({
      status: 'waiting-native',
      id: 'team',
      source: config.presets!.team.source,
      error: 'INSTALLATION_NATIVE_MISMATCH',
    });

    const outdated = createInstallationService({
      configuration: async () => config,
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native: {
        capture: async () => undefined,
        request: vi.fn(),
        isOutdated: () => true,
      },
    });
    expect(await outdated.autoUpdate({ id: 'team', source: config.presets!.team.source })).toEqual({
      status: 'waiting-native',
      id: 'team',
      source: config.presets!.team.source,
      error: 'INSTALLATION_HOST_OUTDATED',
    });
  });
  it('runs explicit update through attached Native Host even before initial browser sync', async () => {
    const { source } = config.presets!.team;
    const revision = 'c'.repeat(64);
    let synced = false;
    const native = {
      capture: vi.fn(async () => ({
        protocol: 2 as const,
        selection: revision,
        id: 'team',
        source,
        browserRequired: true,
      })),
      request: vi.fn(async (input: Record<string, unknown>) => {
        if (input.operation === 'update') {
          synced = true;
          return { id: 'team', revision, browserSyncRequired: true };
        }
        return {
          ready: true,
          id: 'team',
          revision,
          browserSyncRequired: true,
          hosts: [{ id: 'node', state: 'active' }],
          pending: [],
        };
      }),
    };
    const service = createInstallationService({
      configuration: async () => config,
      registry: {
        installationStatus: async () =>
          synced
            ? {
                ...status,
                presetId: 'team',
                presetSource: source,
                browserRevision: 'b'.repeat(64),
                installationRevision: revision,
                browserReady: true,
                ready: true,
              }
            : status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native,
    });
    expect(await service.autoUpdate()).toMatchObject({ status: 'waiting-native' });
    expect(native.request).not.toHaveBeenCalled();

    expect(await service.autoUpdate({ id: 'team', source })).toEqual({
      status: 'updated',
      id: 'team',
      source,
    });
    expect(native.request).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'update',
        presetId: 'team',
        source,
        expectedRevision: revision,
      }),
      expect.any(Number),
    );
  });
  it('lets the first Native sync prompt for the saved preset before checking updates', async () => {
    const { source, allowedOrigins: origins } = config.presets!.team;
    const sourceOrigin = `${new URL(source).origin}/*`;
    vi.mocked(chrome.permissions.contains).mockImplementation(async ({ origins: req }) =>
      Boolean(req?.every(origin => origin === sourceOrigin)),
    );
    const revision = 'c'.repeat(64);
    const native = {
      capture: vi.fn(async () => ({
        protocol: 2 as const,
        selection: revision,
        id: 'team',
        source,
        browserRequired: true,
      })),
      request: vi.fn(),
    };
    const service = createInstallationService({
      configuration: async () => config,
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native,
    });
    expect(await service.autoUpdate()).toMatchObject({ status: 'waiting-native' });
    installed();
    status = {
      ...status,
      browserRevision: selection.activeRevision,
      installationRevision: revision,
      permissionPending: [...origins],
    };
    vi.mocked(chrome.runtime.getContexts).mockImplementationOnce(async () => [
      {
        contextId: 'preset-prompt',
        contextType: 'TAB' as chrome.runtime.ContextType,
        frameId: 0,
        tabId: 42,
        windowId: 42,
        incognito: false,
      },
    ]);
    expect(await service.autoUpdate()).toMatchObject({
      status: 'permission-required',
      origins: ['*://*.example.test/*'],
    });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(await service.autoUpdate()).toMatchObject({
      status: 'permission-required',
      origins: ['*://*.example.test/*'],
    });
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
    expect(native.request).not.toHaveBeenCalled();
  });
  it('stops before installation for new grants and opens one background authorization view', async () => {
    installed();
    const sourceOrigin = `${new URL(config.presets!.team.source).origin}/*`;
    vi.mocked(chrome.permissions.contains).mockImplementation(async ({ origins: req }) =>
      Boolean(req?.every(origin => origin === sourceOrigin)),
    );
    const f = make();
    expect(await f.service.autoUpdate()).toMatchObject({ status: 'permission-required' });
    expect(await f.service.autoUpdate()).toMatchObject({ status: 'permission-required' });
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.update).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ active: false }),
    );
    expect(f.install).not.toHaveBeenCalled();
    expect(selection.activeRevision).toBe('a'.repeat(64));
  });
  it('updates a matching installed native preset through its captured selection', async () => {
    installed();
    status.installationRevision = 'c'.repeat(64);
    const native = {
      capture: vi.fn(async () => ({
        protocol: 2 as const,
        selection: 'c'.repeat(64),
        id: 'team',
        source: config.presets!.team.source,
      })),
      request: vi.fn(async data =>
        data.operation === 'update'
          ? { id: 'team', revision: 'd'.repeat(64) }
          : { ready: true, id: 'team', revision: 'd'.repeat(64) },
      ),
    };
    const service = createInstallationService({
      configuration: async () => config,
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native,
      now: () => now,
    });
    expect(await service.autoUpdate()).toMatchObject({ status: 'updated' });
    expect(native.request).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'update', expectedRevision: 'c'.repeat(64) }),
      expect.any(Number),
    );
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });
});

it('does not replace a newer browser selection accepted while loading the update manifest', async () => {
  selection.activeRevision = 'a'.repeat(64);
  status = {
    ...status,
    presetId: 'team',
    presetSource: config.presets!.team.source,
    browserReady: true,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      selection.activeRevision = 'b'.repeat(64);
      return Response.json({ schemaVersion: 2, id: 'team', version: '1.0.1' });
    }),
  );
  const install = vi.fn();
  const service = createInstallationService({
    registry: {
      installationStatus: async () => status,
      captureInstallationSelection: async () => structuredClone(selection),
    } as any,
    install,
  });
  try {
    expect(await service.autoUpdate()).toMatchObject({ status: 'skipped' });
    expect(install).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('preset selection from settings', () => {
  const settingsSender = () =>
    ({
      id: chrome.runtime.id,
      url: chrome.runtime.getURL('src/pages/options/index.html?iframe=1'),
      documentId: 'settings-document',
      frameId: 1,
    }) as chrome.runtime.MessageSender;
  beforeEach(() => {
    topUrl = 'https://configured.example.test/installed.html';
    config.guide = { url: topUrl };
    config.presets!.tools = {
      label: 'Tools',
      source: 'https://tools.example.test/presets/tools.json',
      allowedOrigins: ['https://tools.example.test/*'],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(config)),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads a user-entered Preset after consent and enables it after separate confirmation', async () => {
    const { service, install } = make();
    const sender = settingsSender();
    const source = 'https://custom.example.test/preset.json';
    const origins = ['https://custom.example.test/*', 'https://api.example.test/*'];
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json({
        schemaVersion: 2,
        id: 'custom',
        version: '1.0.0',
        permissions: { origins: [origins[1]] },
      }),
    );
    await expect(
      service.openPresetSelector(sender, true, undefined, 'http://custom.example.test/preset.json'),
    ).rejects.toThrow('INSTALLATION_SOURCE_DENIED');

    let sourceGranted = false;
    vi.mocked(chrome.permissions.contains).mockImplementation(
      async ({ origins: requested }) =>
        sourceGranted || !requested?.includes('https://custom.example.test/*'),
    );
    const { session } = await service.openPresetSelector(sender, true, undefined, source);
    await expect(service.internal(internal('inspect', session), sender)).resolves.toMatchObject({
      needsSourceConfirmation: true,
      sourceRequest: { presetUrl: source },
    });
    await expect(service.internal(internal('install', session, true), sender)).rejects.toThrow(
      'INSTALLATION_SOURCE_CONFIRMATION_REQUIRED',
    );
    expect(fetch).not.toHaveBeenCalled();

    sourceGranted = true;
    await expect(
      service.internal(internal('confirmSource', session), sender),
    ).resolves.toMatchObject({
      presetId: 'custom',
      source,
      origins,
      needsInstall: true,
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      source,
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
    await expect(service.internal(internal('install', session), sender)).rejects.toThrow(
      'INSTALLATION_AUTHORIZATION_REQUIRED',
    );
    expect(install).not.toHaveBeenCalled();
    await service.internal(internal('install', session, true), sender);
    expect(install).toHaveBeenCalledExactlyOnceWith(source, 'custom', origins);

    // Already granted source origins skip the redundant source confirmation step.
    const { session: directSession } = await service.openPresetSelector(
      sender,
      true,
      undefined,
      source,
    );
    await expect(
      service.internal(internal('inspect', directSession), sender),
    ).resolves.toMatchObject({
      presetId: 'custom',
      source,
      origins,
      needsInstall: true,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('reports the missing site permission before fetching an inherited manifest', async () => {
    const { service } = make();
    const sender = settingsSender();
    const source = 'https://custom.example.test/preset.json';
    const parent = 'https://parent.example.test/preset.json';
    vi.mocked(chrome.permissions.contains).mockImplementation(
      async ({ origins }) => !origins?.includes('https://parent.example.test/*'),
    );
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        schemaVersion: 2,
        id: 'custom',
        version: '1.0.0',
        extends: { source: parent },
      }),
    );

    await expect(service.openPresetSelector(sender, true, undefined, source)).rejects.toThrow(
      'INSTALLATION_MANIFEST_PERMISSION_REQUIRED https://parent.example.test',
    );
    expect(fetch).toHaveBeenCalledExactlyOnceWith(source, expect.anything());
  });

  it('uses the embedded settings document and the chosen preset permissions', async () => {
    const { service, install } = make();
    const sender = settingsSender();
    const { session, inline } = await service.openPresetSelector(sender, true);
    expect(inline).toBe(true);
    expect(await service.openPresetSelector(sender, true)).toEqual({ session, inline: true });
    expect(chrome.windows.create).not.toHaveBeenCalled();
    await expect(
      service.internal(internal('inspect', session), {
        ...sender,
        documentId: 'other-settings',
      }),
    ).rejects.toThrow('INSTALLATION_VIEW_REQUIRED');
    await expect(service.internal(internal('inspect', session), sender)).resolves.toMatchObject({
      presetId: 'team',
      presetChoices: [
        { id: 'team', label: 'Team' },
        { id: 'tools', label: 'Tools' },
      ],
    });
    await expect(
      service.internal(
        {
          ...internal('selectPreset', session),
          presetId: 'unlisted',
        },
        sender,
      ),
    ).rejects.toThrow('INSTALLATION_PRESET_UNAVAILABLE');
    await expect(
      service.internal(
        {
          ...internal('selectPreset', session),
          presetId: 'tools',
        },
        sender,
      ),
    ).resolves.toMatchObject({
      presetId: 'tools',
      source: config.presets!.tools.source,
      origins: config.presets!.tools.allowedOrigins,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(
      service.internal(
        {
          ...internal('install', session, true),
          presetId: 'team',
        },
        sender,
      ),
    ).rejects.toThrow('INSTALLATION_SELECTION_CHANGED');
    expect(install).not.toHaveBeenCalled();
    await service.internal({ ...internal('install', session, true), presetId: 'tools' }, sender);
    expect(install).toHaveBeenCalledExactlyOnceWith(
      config.presets!.tools.source,
      'tools',
      config.presets!.tools.allowedOrigins,
    );
  });

  it('binds settings in a toolbar popup without tab metadata to their own URL', async () => {
    const { service } = make();
    const sender = { ...settingsSender(), documentId: undefined, frameId: undefined };
    const { session, inline } = await service.openPresetSelector(sender, true);
    expect(inline).toBe(true);
    expect(chrome.windows.create).not.toHaveBeenCalled();
    const inspect = internal('inspect', session);
    await expect(
      service.internal(inspect, { ...sender, url: sender.url + '&tabId=7' }),
    ).rejects.toThrow('INSTALLATION_VIEW_REQUIRED');
    await expect(
      service.internal(inspect, { ...sender, tab: { id: 7 } as chrome.tabs.Tab }),
    ).rejects.toThrow('INSTALLATION_VIEW_REQUIRED');
    await expect(service.internal(inspect, sender)).resolves.toMatchObject({
      presetId: 'team',
      presetChoices: [
        { id: 'team', label: 'Team' },
        { id: 'tools', label: 'Tools' },
      ],
    });
  });

  it('requests access to the catalog before preselecting the installed preset', async () => {
    const { service } = make();
    grants = false;
    const sender = settingsSender();
    const { session } = await service.openPresetSelector(sender, true, 'tools');
    await expect(service.internal(internal('inspect', session), sender)).resolves.toMatchObject({
      needsSourceConfirmation: true,
      missingOrigins: ['https://configured.example.test/*'],
    });
    expect(fetch).not.toHaveBeenCalled();
    grants = true;
    await expect(
      service.internal(internal('confirmSource', session), sender),
    ).resolves.toMatchObject({
      presetId: 'tools',
      presetChoices: [
        { id: 'team', label: 'Team' },
        { id: 'tools', label: 'Tools' },
      ],
    });
  });

  it.each([true, false])(
    'uses the open toolbar popup or falls back to an installation window (%s)',
    async acknowledged => {
      const { service } = make();
      chrome.runtime.getContexts = vi.fn(async () => [
        { documentId: 'toolbar-popup' },
      ]) as unknown as typeof chrome.runtime.getContexts;
      vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce({ opened: acknowledged });
      const { session } = await service.openPresetSelector(settingsSender(), false);
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
        action: SHOW_PRESET_INSTALLATION_POPUP,
        session,
      });
      expect(chrome.windows.create).toHaveBeenCalledTimes(acknowledged ? 0 : 1);
      const sender = acknowledged
        ? {
            id: chrome.runtime.id,
            url: chrome.runtime.getURL('src/pages/popup/index.html'),
          }
        : uiSender(session);
      await expect(service.internal(internal('inspect', session), sender)).resolves.toMatchObject({
        presetId: 'team',
      });
    },
  );

  it.each(['settings-document', undefined])(
    'starts the site grant on the click message from settings with document ID %s',
    async documentId => {
      const { service, install } = make();
      const sender = { ...settingsSender(), documentId };
      const { session } = await service.openPresetSelector(sender, true);
      let approve!: (approved: boolean) => void;
      chrome.permissions.request = vi.fn(
        () =>
          new Promise<boolean>(resolve => {
            approve = resolve;
          }),
      ) as typeof chrome.permissions.request;
      const origins = config.presets!.team.allowedOrigins;
      const installation = service.internal(
        {
          ...internal('grant', session),
          presetId: 'team',
          origins,
        },
        sender,
      );
      expect(chrome.permissions.request).toHaveBeenCalledExactlyOnceWith({ origins });
      expect(install).not.toHaveBeenCalled();
      approve(true);
      await installation;
      expect(install).toHaveBeenCalledExactlyOnceWith(config.presets!.team.source, 'team', origins);
    },
  );

  it('checks the session owner and selected preset before opening the Chrome prompt', async () => {
    const { service } = make();
    const sender = settingsSender();
    const { session } = await service.openPresetSelector(sender, true);
    chrome.permissions.request = vi.fn().mockResolvedValue(true);
    const request = {
      ...internal('grant', session),
      presetId: 'team',
      origins: config.presets!.team.allowedOrigins,
    };
    await expect(
      service.internal(request, { ...sender, documentId: 'another-settings-view' }),
    ).rejects.toThrow('INSTALLATION_VIEW_REQUIRED');
    await expect(
      service.internal({ ...request, origins: ['https://unlisted.example.test/*'] }, sender),
    ).rejects.toThrow('INSTALLATION_SELECTION_CHANGED');
    await service.internal({ ...internal('selectPreset', session), presetId: 'tools' }, sender);
    await expect(service.internal(request, sender)).rejects.toThrow(
      'INSTALLATION_SELECTION_CHANGED',
    );
    expect(chrome.permissions.request).not.toHaveBeenCalled();
  });

  it('restores a session after the worker restarts and prompts on the next click', async () => {
    const sender = settingsSender();
    const { session } = await make().service.openPresetSelector(sender, true);
    const { service } = make();
    chrome.permissions.request = vi.fn().mockResolvedValue(false);
    const request = {
      ...internal('grant', session),
      presetId: 'team',
      origins: config.presets!.team.allowedOrigins,
    };
    await expect(service.internal(request, sender)).rejects.toThrow(
      'INSTALLATION_PERMISSION_RETRY',
    );
    expect(chrome.permissions.request).not.toHaveBeenCalled();
    await expect(service.internal(request, sender)).rejects.toThrow(
      'INSTALLATION_PERMISSION_REQUIRED',
    );
    expect(chrome.permissions.request).toHaveBeenCalledExactlyOnceWith({
      origins: request.origins,
    });
  });
});

describe('default preset on first install', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(config)),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('goes directly to preset confirmation when the custom website is already allowed', async () => {
    const { service, install } = make();
    agent.allowed = [];
    await service.installDefaultForGuide(topUrl);

    const [session] = Object.values(records);
    const view = await service.internal(internal('inspect', session.id), uiSender(session.id));
    expect(view).toMatchObject({
      presetId: 'team',
      needsInstall: true,
      missingAuthorization: config.presets!.team.allowedOrigins,
    });
    expect(view).not.toHaveProperty('needsSourceConfirmation');
    expect(fetch).toHaveBeenCalledOnce();
    expect(install).not.toHaveBeenCalled();
  });

  it('installs the first preset from the custom guide catalog when permissions are already granted', async () => {
    const { service, install } = make();
    config.presets!.other = { ...config.presets!.team, label: 'Other' };

    await service.installDefaultForGuide(topUrl);

    const preset = config.presets!.team;
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      new URL('installation.json', topUrl).href,
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
    expect(install).toHaveBeenCalledExactlyOnceWith(preset.source, 'team', preset.allowedOrigins);
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(Object.keys(records)).toEqual([]);
  });

  it('requests catalog access before reading and installs the default after preset approval', async () => {
    const { service, install } = make();
    grants = false;
    agent.allowed = [];

    await service.installDefaultForGuide(topUrl);

    expect(install).not.toHaveBeenCalled();
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(chrome.windows.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'popup', width: 520, height: 560, focused: true }),
    );
    expect(chrome.tabs.update).toHaveBeenCalledWith(
      expect.any(Number),
      expect.objectContaining({ active: true }),
    );
    const [session] = Object.values(records);
    const sender = uiSender(session.id);
    const catalogUrl = new URL('installation.json', topUrl).href;
    await expect(service.internal(internal('inspect', session.id), sender)).resolves.toMatchObject({
      needsSourceConfirmation: true,
      missingOrigins: [`${new URL(topUrl).origin}/*`],
      sourceRequest: { catalogUrl, requestingPage: topUrl },
    });
    expect(fetch).not.toHaveBeenCalled();

    grants = true;
    await expect(
      service.internal(internal('confirmSource', session.id), sender),
    ).resolves.toMatchObject({
      presetId: 'team',
      missingAuthorization: config.presets!.team.allowedOrigins,
      needsInstall: true,
    });
    expect(install).not.toHaveBeenCalled();
    expect(agent.allowed).toEqual([]);
    await service.internal(internal('install', session.id, true), sender);
    expect(install).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([catalogUrl, catalogUrl]);
  });

  it('uses only the custom catalog when it is unavailable or has no default', async () => {
    const { service, install } = make();
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(service.installDefaultForGuide(topUrl)).rejects.toThrow('Failed to fetch');
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ...config, presets: {} }));
    await expect(service.installDefaultForGuide(topUrl)).rejects.toThrow(
      'INSTALLATION_PRESET_UNAVAILABLE',
    );

    const catalogUrl = new URL('installation.json', topUrl).href;
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([catalogUrl, catalogUrl]);
    expect(install).not.toHaveBeenCalled();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it.each(['browser', 'native', 'concurrent browser'])(
    'preserves an existing %s selection',
    async existing => {
      if (existing === 'browser') selection.activeRevision = 'a'.repeat(64);
      const install = vi.fn();
      vi.mocked(fetch).mockImplementationOnce(async () => {
        if (existing === 'concurrent browser') selection.activeRevision = 'b'.repeat(64);
        return Response.json(config);
      });
      const service = createInstallationService({
        registry: {
          captureInstallationSelection: async () => structuredClone(selection),
        } as any,
        install,
        native: {
          capture: async () => ({
            protocol: 2,
            selection: existing === 'native' ? 'c'.repeat(64) : null,
          }),
          request: vi.fn(),
        },
      });

      const attempt = service.installDefaultForGuide(topUrl);
      if (existing === 'concurrent browser')
        await expect(attempt).rejects.toThrow('INSTALLATION_SELECTION_CHANGED');
      else await attempt;

      expect(fetch).toHaveBeenCalledTimes(existing === 'concurrent browser' ? 1 : 0);
      expect(install).not.toHaveBeenCalled();
      expect(chrome.tabs.create).not.toHaveBeenCalled();
    },
  );

  it('persists a failed default install and recovers silently on autoUpdate when network returns', async () => {
    const { service, install } = make();
    agent.allowed = config.presets!.team.allowedOrigins;

    vi.mocked(fetch).mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(service.installDefaultForGuide(topUrl)).rejects.toThrow('Failed to fetch');

    const pending = await service.pendingDefaultPreset();
    expect(pending).toMatchObject({
      guide: topUrl,
      status: 'failed',
      attempts: 1,
      lastError: 'Failed to fetch',
    });

    vi.mocked(fetch).mockResolvedValueOnce(Response.json(config));
    const recovered = await service.autoUpdate();
    expect(recovered).toEqual({
      status: 'updated',
      id: 'team',
      source: config.presets!.team.source,
    });
    expect(install).toHaveBeenCalledOnce();
    expect(chrome.tabs.create).not.toHaveBeenCalled();
    expect(await service.pendingDefaultPreset()).toBeNull();
  });

  it('does not open tabs on autoUpdate when pending default install lacks permissions and stops retrying after dismiss', async () => {
    const { service } = make();
    grants = false;

    await service.installDefaultForGuide(topUrl);
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
    vi.mocked(chrome.tabs.create).mockClear();

    const retry = await service.autoUpdate();
    expect(retry.status).toBe('permission-required');
    expect(chrome.tabs.create).not.toHaveBeenCalled();

    await service.dismissPendingDefaultPreset();
    expect(await service.pendingDefaultPreset()).toBeNull();
    expect(await service.autoUpdate()).toEqual({ status: 'skipped' });
  });

  it('records a deferred default install when initial guide probe fails offline and recovers later', async () => {
    const { service, install } = make();
    agent.allowed = config.presets!.team.allowedOrigins;

    await service.recordDeferredDefaultInstall(topUrl, 'Guide unavailable');
    expect(await service.pendingDefaultPreset()).toMatchObject({
      guide: topUrl,
      status: 'failed',
      lastError: 'Guide unavailable',
    });

    vi.mocked(fetch).mockResolvedValueOnce(Response.json(config));
    const recovered = await service.autoUpdate();
    expect(recovered).toEqual({
      status: 'updated',
      id: 'team',
      source: config.presets!.team.source,
    });
    expect(install).toHaveBeenCalledOnce();
    expect(await service.pendingDefaultPreset()).toBeNull();
  });

  it('checks the installed preset source directly during autoUpdate without loading installation.json', async () => {
    const presetSource = 'https://configured.example.test/presets/team.json';
    status = {
      ...status,
      presetId: 'team',
      presetSource,
      browserRevision: 'rev-1',
      browserReady: true,
    };
    agent.all = true;
    (chrome.permissions.contains as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json({
        schemaVersion: 2,
        id: 'team',
        version: '1.0.1',
        permissions: { origins: ['https://configured.example.test/*'] },
      }),
    );
    const install = vi.fn(async () => {
      selection.activeRevision = 'b'.repeat(64);
    });
    const service = createInstallationService({
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      install,
      now: () => now,
    });

    const result = await service.autoUpdate();
    expect(result).toEqual({
      status: 'updated',
      id: 'team',
      source: presetSource,
    });
    expect(fetch).toHaveBeenCalledWith(presetSource, expect.any(Object));
    expect(fetch).not.toHaveBeenCalledWith(
      expect.stringContaining('installation.json'),
      expect.anything(),
    );
  });

  it('upgrades attached legacy v1 browser and native host together instead of deadlocking on waiting-native', async () => {
    const v1Url = 'https://configured.example.test/v1/team.json';
    const v2Url = 'https://configured.example.test/v2/team.json';
    const legacyRev = '1'.repeat(64);
    const v2Rev = '2'.repeat(64);
    const status: any = {
      browserReady: false,
      requiredOrigins: [],
      permissionPending: [],
      presetId: undefined,
      presetSource: undefined,
      legacySource: v1Url,
      legacyInstallationRevision: legacyRev,
      installationRevision: null,
      browserRevision: null,
      ready: false,
      settingsReady: false,
      settingsPending: [],
      pending: [],
    };
    agent.all = true;
    (chrome.permissions.contains as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    vi.mocked(fetch).mockImplementation(async url => {
      if (String(url) === v1Url) {
        return Response.json({
          schemaVersion: 1,
          id: 'team',
          version: '1.0.0',
          upgrade: v2Url,
        });
      }
      return Response.json({
        schemaVersion: 2,
        id: 'team',
        version: '2.0.0',
        permissions: { origins: ['https://configured.example.test/*'] },
      });
    });
    const nativeRequest = vi.fn(async (input: any) => {
      if (input.operation === 'update') {
        return { id: 'team', revision: v2Rev, browserSyncRequired: true };
      }
      return { ready: true };
    });
    const service = createInstallationService({
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native: {
        capture: async () =>
          ({
            protocol: 2 as const,
            selection: legacyRev,
            source: v1Url,
            browserRequired: true,
            legacy: true,
          }) as any,
        request: nativeRequest,
      },
      now: () => now,
    });

    const result = await service.autoUpdate();
    expect(result).toMatchObject({
      status: 'updated',
      id: 'team',
      source: v2Url,
    });
    expect(nativeRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'update',
        source: v2Url,
        presetId: 'team',
        expectedRevision: legacyRev,
      }),
      expect.any(Number),
    );
  });

  it('attaches and upgrades a late-reconnecting legacy native host when browser is already on v2', async () => {
    const v1Url = 'https://configured.example.test/v1/team.json';
    const v2Url = 'https://configured.example.test/v2/team.json';
    const legacyRev = '3'.repeat(64);
    const v2Rev = '4'.repeat(64);
    const status: any = {
      browserReady: true,
      requiredOrigins: ['https://configured.example.test/*'],
      permissionPending: [],
      presetId: 'team',
      presetSource: v2Url,
      installationRevision: null,
      browserRevision: 'rev-v2',
      ready: false,
      settingsReady: false,
      settingsPending: [],
      pending: [],
    };
    agent.all = true;
    (chrome.permissions.contains as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    vi.mocked(fetch).mockImplementation(async url => {
      if (String(url) === v1Url) {
        return Response.json({
          schemaVersion: 1,
          id: 'team',
          version: '1.0.0',
          upgrade: v2Url,
        });
      }
      return Response.json({
        schemaVersion: 2,
        id: 'team',
        version: '2.0.0',
        permissions: { origins: ['https://configured.example.test/*'] },
      });
    });
    const nativeRequest = vi.fn(async (input: any) => {
      if (input.operation === 'update') {
        return { id: 'team', revision: v2Rev, browserSyncRequired: true };
      }
      return { ready: true };
    });
    const service = createInstallationService({
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      native: {
        capture: async () =>
          ({
            protocol: 2 as const,
            selection: legacyRev,
            source: v1Url,
            browserRequired: true,
            legacy: true,
          }) as any,
        request: nativeRequest,
      },
      now: () => now,
    });

    const result = await service.autoUpdate();
    expect(result).toMatchObject({
      status: 'updated',
      id: 'team',
      source: v2Url,
    });
    expect(nativeRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'update',
        source: v2Url,
        presetId: 'team',
        expectedRevision: legacyRev,
      }),
      expect.any(Number),
    );
  });

  it('waits for native host before upgrading a previously bound legacy browser preset', async () => {
    const v1Url = 'https://configured.example.test/v1/team.json';
    const v2Url = 'https://configured.example.test/v2/team.json';
    const status: any = {
      browserReady: false,
      requiredOrigins: [],
      permissionPending: [],
      legacySource: v1Url,
      legacyInstallationRevision: '5'.repeat(64),
      installationRevision: null,
      browserRevision: null,
      ready: false,
      settingsReady: false,
      settingsPending: [],
      pending: [],
    };
    agent.all = true;
    (chrome.permissions.contains as ReturnType<typeof vi.fn>).mockResolvedValue(true);
    vi.mocked(fetch).mockImplementation(async url => {
      if (String(url) === v1Url) {
        return Response.json({
          schemaVersion: 1,
          id: 'team',
          version: '1.0.0',
          upgrade: v2Url,
        });
      }
      return Response.json({
        schemaVersion: 2,
        id: 'team',
        version: '2.0.0',
        permissions: { origins: ['https://configured.example.test/*'] },
      });
    });
    const install = vi.fn();
    const service = createInstallationService({
      registry: {
        installationStatus: async () => status,
        captureInstallationSelection: async () => structuredClone(selection),
      } as any,
      install,
      native: {
        capture: async () => undefined,
        request: vi.fn(),
      },
      now: () => now,
    });

    const result = await service.autoUpdate();
    expect(result).toEqual({
      status: 'waiting-native',
      id: 'team',
      source: v2Url,
    });
    expect(install).not.toHaveBeenCalled();
  });
});

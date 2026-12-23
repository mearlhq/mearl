import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { invokeLocal, loadLocalConnectorId, resolveLocalActionTarget } = vi.hoisted(() => ({
  invokeLocal: vi.fn(),
  resolveLocalActionTarget: vi.fn(),
  loadLocalConnectorId: vi.fn<() => string | null>(() => null),
}));

vi.mock('../socket.js', () => ({
  invoke: invokeLocal,
  resolveLocalActionTarget,
}));

vi.mock('../unifiedConfig.js', () => ({
  loadCloudServerConfig: vi.fn(() => null),
  loadLocalConnectorId,
  resolveServer: vi.fn(() => ({ serverUrl: 'ws://127.0.0.1:9091/ws' })),
}));

let persistedDefaultBrowser: string | undefined;

vi.mock('@mearl/daemon-core', async importOriginal => {
  const core = await importOriginal<typeof import('@mearl/daemon-core')>();
  return {
    ...core,
    readDefaultBrowser: () => persistedDefaultBrowser,
    writeDefaultBrowser: (browserId: string | undefined) => {
      const trimmed = typeof browserId === 'string' ? browserId.trim() : '';
      persistedDefaultBrowser = trimmed || undefined;
    },
    clearDefaultBrowser: () => {
      persistedDefaultBrowser = undefined;
    },
    keyedConfigFile: (subdir: string, key: string) =>
      subdir === 'browser-routes'
        ? join(routeDirectory, `${key}.json`)
        : core.keyedConfigFile(subdir, key),
  };
});

import { UnifiedClient, decodeBrowserTarget } from '../unified.js';

let routeDirectory: string;
const shortBrowserId = expect.stringMatching(/^b_[a-f0-9]{15}$/);

const CONNECTOR = {
  connectorId: 'node-a',
  name: 'work-mac',
  connectedAt: '2026-01-01T00:00:00.000Z',
  lastHeartbeatAt: '2026-01-01T00:00:00.000Z',
  pendingRequests: 0,
  pinnedBrowserTargets: true,
};

function createConnectedClient() {
  const client = new UnifiedClient({ serverUrl: 'ws://127.0.0.1:8081/ws' });
  const send = vi.fn();
  (client as any).cloud.ws = { readyState: 1, send, close: vi.fn() };
  return { client, send };
}

function messageAt(send: ReturnType<typeof vi.fn>, index: number): Record<string, any> {
  return JSON.parse(send.mock.calls[index]![0]);
}

function respond(
  client: UnifiedClient,
  send: ReturnType<typeof vi.fn>,
  index: number,
  data: any,
  success = true,
): void {
  const message = messageAt(send, index);
  (client as any).cloud.handleResponse({
    id: message.id,
    success,
    ...(success ? { data } : { error: String(data) }),
  });
}

beforeEach(() => {
  routeDirectory = mkdtempSync(join(tmpdir(), 'mearl-browser-routes-'));
  persistedDefaultBrowser = undefined;
  vi.stubEnv('MEARL_BROWSER', '');
  invokeLocal.mockReset();
  resolveLocalActionTarget.mockReset().mockReturnValue(undefined);
  loadLocalConnectorId.mockReset();
  loadLocalConnectorId.mockReturnValue(null);
});

afterEach(() => {
  rmSync(routeDirectory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it('keeps persisted default across fresh UnifiedClient instances and scopes host overrides', async () => {
  invokeLocal.mockImplementation(async action => {
    if (action === 'browser_list') {
      return {
        defaultBrowserId: 'chrome-a',
        browsers: [
          { browserId: 'chrome-a', name: 'Chrome A', status: 'connected', type: 'regular' },
          { browserId: 'chrome-b', name: 'Chrome B', status: 'connected', type: 'regular' },
        ],
      };
    }
    return { tabs: [] };
  });

  const first = new UnifiedClient();
  await first.invoke('browser_manage', { operation: 'select' }, { browser: 'Chrome B' });
  expect(persistedDefaultBrowser).toBe('mearl:local:chrome-b');

  // Fresh client instance sees the persisted default without passing defaultBrowser.
  const second = new UnifiedClient();
  const listing = await second.invoke('browser_list');
  expect(listing.defaultBrowserId).toBe(
    listing.browsers.find((b: any) => b.name === 'Chrome B')?.browserId,
  );

  // External change to the persisted default takes effect immediately even on the first client.
  persistedDefaultBrowser = 'mearl:local:chrome-a';
  const refreshed = await first.invoke('browser_list');
  expect(refreshed.defaultBrowserId).toBe(
    refreshed.browsers.find((b: any) => b.name === 'Chrome A')?.browserId,
  );

  // Remote persisted default is ignored by --local listing and local actions.
  persistedDefaultBrowser = 'mearl:remote:node-a:remote-chrome';
  const localListing = await second.invoke('browser_list', {}, { local: true });
  expect(localListing.defaultBrowserId).toBe(
    localListing.browsers.find((b: any) => b.name === 'Chrome A')?.browserId,
  );
  await second.invoke('tab_list', {}, { local: true });
  expect(invokeLocal.mock.lastCall?.[2]?.browser).toBeUndefined();

  // Offline persisted default does not block browser_manage launch.
  persistedDefaultBrowser = 'mearl:local:offline-chrome';
  await second.invoke('browser_manage', { operation: 'launch', name: 'Temp' });
  expect(invokeLocal.mock.lastCall?.[0]).toBe('browser_manage');
  expect(invokeLocal.mock.lastCall?.[2]?.browser).toBeUndefined();
});

it('ignores local persisted default when targeting an explicit remote connector', async () => {
  persistedDefaultBrowser = 'mearl:local:chrome-a';
  const { client, send } = createConnectedClient();
  const tabsPromise = client.invoke('tab_list', {}, { connector: 'node-a' });

  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  respond(client, send, 0, { count: 1, connectors: [CONNECTOR] });
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(messageAt(send, 1)).toMatchObject({
    action: 'tab_list',
    connector: { id: 'node-a' },
  });
  expect(messageAt(send, 1).browser).toBeUndefined();
  respond(client, send, 1, { tabs: [] });
  await expect(tabsPromise).resolves.toEqual({ tabs: [] });
});

it('preserves explicit local Provider discovery and rejects ambiguous sources before dispatch', async () => {
  const client = new UnifiedClient();
  const params = { provider: 'ego', launchForm: { variant: 'attach', values: { name: 'kept' } } };
  for (const options of [
    {},
    { local: true, connector: 'remote' },
    { local: true, session: 'existing' },
    { local: true, browser: 'fixture' },
  ]) {
    await expect(client.invoke('browser_list', params, options)).rejects.toThrow(
      'explicit --local',
    );
  }
  expect(invokeLocal).not.toHaveBeenCalled();
  const discovery = {
    provider: 'ego',
    launchForm: { inputSchema: { type: 'object', properties: {} } },
  };
  invokeLocal.mockResolvedValueOnce({ browsers: [], discovery });
  expect(await client.invoke('browser_list', params, { local: true })).toMatchObject({ discovery });
  expect(invokeLocal).toHaveBeenCalledWith(
    'browser_list',
    params,
    expect.objectContaining({ controlSource: 'local' }),
  );
  invokeLocal.mockResolvedValueOnce({ browsers: [], discovery });
  await expect(
    client.invoke('browser_list', { ...params, provider: '@provider-id' }, { local: true }),
  ).resolves.toMatchObject({ discovery });
  invokeLocal.mockResolvedValueOnce({ browsers: [] });
  await expect(client.invoke('browser_list', params, { local: true })).rejects.toThrow(
    'not supported',
  );
});

it.each(['definition', 'launchForm', 'unsupported'])(
  'reads Provider %s from only the selected connector',
  async field => {
    const { client, send } = createConnectedClient();
    const form = { inputSchema: { type: 'object', properties: {} } };
    const params = {
      provider: 'fixture',
      ...(field === 'launchForm' ? { launchForm: { values: {} } } : {}),
    };
    const details =
      field === 'launchForm'
        ? { discovery: { provider: 'fixture', launchForm: form } }
        : field === 'definition'
          ? { providerDefinition: { provider: { id: 'fixture' }, browserType: form } }
          : {};
    try {
      const result = client.invoke('browser_list', params, { connector: CONNECTOR.name });
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(messageAt(send, 0).action).toBe('connector_list');
      respond(client, send, 0, {
        count: 2,
        connectors: [CONNECTOR, { ...CONNECTOR, connectorId: 'node-b', name: 'other-host' }],
      });
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(messageAt(send, 1)).toMatchObject({
        action: 'browser_list',
        connector: { id: CONNECTOR.connectorId },
        data: params,
      });
      respond(client, send, 1, { browsers: [], ...details });
      if (field === 'unsupported')
        await expect(result).rejects.toThrow('Provider discovery is not supported by this host');
      else await expect(result).resolves.toMatchObject(details);
      expect(invokeLocal).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      client.disconnect();
    }
  },
);

describe('global browser ids', () => {
  it('decodes readable browser id separators and legacy encoded separators', () => {
    expect(decodeBrowserTarget('mearl:local:managed:account-a')).toEqual({
      browser: 'managed:account-a',
    });
    expect(decodeBrowserTarget('mearl:local:managed%3Aaccount-a')).toEqual({
      browser: 'managed:account-a',
    });
    expect(decodeBrowserTarget('mearl:remote:node%3Aa:managed:example-cloud:cloud-a')).toEqual({
      connector: 'node:a',
      browser: 'managed:example-cloud:cloud-a',
    });
    expect(decodeBrowserTarget('mearl:remote:node%3Aa:managed%3Aexample-cloud%3Acloud-a')).toEqual({
      connector: 'node:a',
      browser: 'managed:example-cloud:cloud-a',
    });
  });
});

describe('UnifiedClient browser routing', () => {
  it('preserves remote permission errors as structured action failures', async () => {
    const { client, send } = createConnectedClient();
    const errorDetails = {
      code: 'DOMAIN_PERMISSION_REQUIRED',
      requestDispatched: false,
      action: 'tab_open',
      domain: 'example.test',
    };
    const result = client.invoke(
      'tab_open',
      { url: 'https://example.test/' },
      {
        browser: 'mearl:remote:node-a:browser',
      },
    );
    const rejection = expect(result).rejects.toMatchObject({
      ...errorDetails,
      message: 'Permission required',
    });
    try {
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      (client as any).cloud.handleResponse({
        id: messageAt(send, 0).id,
        success: false,
        error: 'Permission required',
        errorDetails,
      });
      await rejection;
    } finally {
      client.disconnect();
    }
  });

  it('rejects required page targets before browser routing', async () => {
    const client = new UnifiedClient();

    await expect(client.invoke('page_click', { selector: '#submit' })).rejects.toThrow(
      'page_click requires a numeric tabId. Call tab_open or tab_list to obtain a tabId.',
    );
    expect(invokeLocal).not.toHaveBeenCalled();
  });

  it('keeps Provider pairing metadata on the global browser_manage response', async () => {
    invokeLocal.mockResolvedValue({
      browserId: 'provider:example-device:pairing_fixture',
      name: 'Real device',
      status: 'pairing',
      pairing: {
        kind: 'qr',
        url: 'https://example.test/pair?id=pairing_fixture',
        code: 'pairing_fixture',
      },
    });
    const client = new UnifiedClient();

    await expect(
      client.invoke('browser_manage', {
        operation: 'launch',
        provider: 'example-device',
        providerOptions: {},
      }),
    ).resolves.toEqual({
      browserId: shortBrowserId,
      name: 'Real device',
      status: 'pairing',
      pairing: {
        kind: 'qr',
        url: 'https://example.test/pair?id=pairing_fixture',
        code: 'pairing_fixture',
      },
      source: { kind: 'local' },
    });
  });

  it('uses global ids even when only browsers on this machine are available', async () => {
    invokeLocal.mockResolvedValue({
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'managed:account-a',
      warnings: ['provider fixture: did not become ready'],
      browsers: [
        {
          browserId: 'managed:account-a',
          name: 'account-a',
          status: 'connected',
          type: 'managed',
          transport: 'cdp',
        },
      ],
    });
    const client = new UnifiedClient();

    const listing = await client.invoke('browser_list');
    expect(listing).toEqual({
      defaultBrowserId: shortBrowserId,
      warnings: ['provider fixture: did not become ready'],
      browsers: [
        {
          browserId: shortBrowserId,
          name: 'account-a',
          status: 'connected',
          type: 'managed',
          transport: 'cdp',
          source: { kind: 'local' },
        },
      ],
    });
    expect(listing.defaultBrowserId).toBe(listing.browsers[0].browserId);
    invokeLocal.mockResolvedValueOnce({ tabs: [] });
    const next = new UnifiedClient({ defaultBrowser: listing.defaultBrowserId });
    await expect(next.invoke('tab_list')).resolves.toEqual({ tabs: [] });
    expect(invokeLocal.mock.lastCall?.[2]).toMatchObject({
      browser: 'mearl:local:managed:account-a',
    });
  });

  it.each([
    'mearl:local:managed%3Aaccount-a',
    'managed:account-a',
    'account-a',
    '[this machine] account-a',
  ])('selects a browser with %s', async browser => {
    invokeLocal.mockResolvedValue({
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'managed:account-a',
      browsers: [
        {
          browserId: 'managed:account-a',
          name: 'account-a',
          status: 'connected',
          type: 'managed',
        },
      ],
    });
    const client = new UnifiedClient();

    await expect(
      client.invoke('browser_manage', {
        operation: 'select',
        browser,
      }),
    ).resolves.toEqual({
      selected: {
        browserId: shortBrowserId,
        name: 'account-a',
      },
    });
  });

  it('recognizes a literal instance name that starts with a source label', async () => {
    invokeLocal.mockResolvedValue({
      browsers: [
        { browserId: 'plain', name: 'Chrome', status: 'connected' },
        { browserId: 'prefixed', name: '[this machine] Chrome', status: 'connected' },
      ],
    });
    const client = new UnifiedClient();
    await expect(
      client.invoke('browser_manage', { operation: 'select', browser: 'Chrome' }),
    ).resolves.toMatchObject({
      selected: { name: 'Chrome' },
    });
    await expect(
      client.invoke('browser_manage', {
        operation: 'select',
        browser: '[this machine] [this machine] Chrome',
      }),
    ).resolves.toMatchObject({
      selected: { name: '[this machine] Chrome' },
    });
  });

  it('shares an attached browser ID across calls and rebuilds a missing route by exact ID', async () => {
    const raw = { browserId: 'provider:fixture:phone', name: 'Phone', status: 'connected' };
    invokeLocal
      .mockResolvedValueOnce(raw)
      .mockResolvedValueOnce({ browsers: [raw], defaultBrowserId: raw.browserId })
      .mockResolvedValueOnce({ detached: true });
    const client = new UnifiedClient();
    const attached = await client.invoke(
      'browser_manage',
      { operation: 'attach', provider: 'fixture', providerOptions: {} },
      { local: true },
    );
    expect(attached.browserId).toEqual(shortBrowserId);
    rmSync(join(routeDirectory, `${attached.browserId}.json`));
    const fresh = new UnifiedClient();
    await expect(
      fresh.invoke(
        'browser_manage',
        { operation: 'detach' },
        { browser: attached.browserId, local: true },
      ),
    ).resolves.toEqual({ detached: true });
    expect(invokeLocal.mock.calls.map(([action]) => action)).toEqual([
      'browser_manage',
      'browser_list',
      'browser_manage',
    ]);
    expect(invokeLocal.mock.lastCall?.[2]).toMatchObject({
      browser: `mearl:local:${raw.browserId}`,
    });
  });

  it('does not fall back to names or another target for an unknown short ID', async () => {
    const browser = 'b_0123456789abcde';
    invokeLocal.mockResolvedValueOnce({
      browsers: [{ browserId: 'chrome', name: browser, status: 'connected' }],
      defaultBrowserId: 'chrome',
    });
    await expect(new UnifiedClient().invoke('tab_list', {}, { browser })).rejects.toThrow(
      `No browser matches "${browser}"`,
    );
    expect(invokeLocal.mock.calls.map(([action]) => action)).toEqual(['browser_list']);
  });

  it('does not select a different browser by name after a qualified route disappears', async () => {
    const browser = 'mearl:local:removed';
    invokeLocal.mockResolvedValueOnce({
      browsers: [{ browserId: 'other', name: `Browser ${browser}`, status: 'connected' }],
      defaultBrowserId: 'other',
    });
    await expect(
      new UnifiedClient().invoke('browser_manage', { operation: 'select', browser }),
    ).rejects.toThrow('No connected browser matches');
  });

  it('keeps the originating browser pinned after staging a file with a short ID', async () => {
    const raw = 'managed:file-upload';
    const filePath = join(routeDirectory, 'upload.txt');
    writeFileSync(filePath, 'fixture');
    invokeLocal.mockImplementation(async (action, _payload, options) => {
      expect(options.browser).toBe(`mearl:local:${raw}`);
      if (action === '__artifact_init')
        return { browserId: raw, artifact: { artifactId: 'fixture' } };
      if (action === 'page_upload') return { uploaded: true };
      return {};
    });
    const client = new UnifiedClient();
    await expect(
      client.invoke(
        'page_upload',
        { tabId: 3, selector: 'input[type=file]', files: [{ filePath }] },
        { browser: 'mearl:local:managed:file-upload' },
      ),
    ).resolves.toEqual({ uploaded: true });
    expect(invokeLocal.mock.calls.map(([action]) => action)).toEqual([
      '__artifact_init',
      '__artifact_write',
      '__artifact_complete',
      'page_upload',
      '__artifact_remove',
    ]);
  });

  it('rejects handing a plugin page to a service configured for another cloud server', async () => {
    const { client, send } = createConnectedClient();
    await expect(
      client.invoke(
        'plugin_page',
        { plugin: 'fixture', operation: 'attach' },
        {
          browser: 'mearl:remote:node-a:fixture',
        },
      ),
    ).rejects.toThrow('Configure the same Cloud Server');
    expect(send).not.toHaveBeenCalled();
    client.disconnect();
  });

  it.each(['providers', 'installedProviders'])('lists and routes all sources (%s)', async field => {
    invokeLocal.mockImplementation(async action => {
      if (action === 'browser_list') {
        return {
          count: 1,
          connectedCount: 1,
          defaultBrowserId: 'local-chrome',
          providers: [{ id: 'ego', name: 'Ego Lite', builtin: false }],
          browsers: [
            {
              browserId: 'local-chrome',
              name: 'Chrome',
              status: 'connected',
              type: 'regular',
            },
          ],
        };
      }
      return [{ source: 'local' }];
    });
    const { client, send } = createConnectedClient();
    const listPromise = client.invoke('browser_list');

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(messageAt(send, 0).action).toBe('connector_list');
    respond(client, send, 0, { count: 1, connectors: [CONNECTOR] });

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(messageAt(send, 1)).toMatchObject({
      action: 'browser_list',
      connector: { id: 'node-a' },
    });
    respond(client, send, 1, {
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'local-chrome',
      [field]: [{ id: 'ego', name: 'Ego Lite', builtin: false }],
      browsers: [
        {
          browserId: 'local-chrome',
          name: 'cloud-browser',
          status: 'connected',
          type: 'managed',
          provider: { id: 'example-cloud', name: 'Example Cloud', builtin: false },
          ownership: 'owned',
          persistence: 'ephemeral',
          operations: ['close'],
          providerAccessUrl: 'https://provider.example/access?ticket=stale',
        },
      ],
    });

    const listing = await listPromise;
    expect(listing).toMatchObject({
      defaultBrowserId: null,
      providers: [
        { id: 'ego', name: 'Ego Lite', source: { kind: 'local' } },
        {
          id: 'ego',
          name: 'Ego Lite',
          source: { kind: 'remote', connectorId: 'node-a', connectorName: 'work-mac' },
        },
      ],
    });
    expect(listing).not.toHaveProperty('installedProviders');
    expect(listing.browsers.map((browser: any) => browser.browserId)).toEqual([
      shortBrowserId,
      shortBrowserId,
    ]);
    expect(listing.browsers[0].browserId).not.toBe(listing.browsers[1].browserId);
    expect(listing.browsers[1]).toMatchObject({
      name: 'cloud-browser',
      provider: { id: 'example-cloud', name: 'Example Cloud', builtin: false },
      source: { kind: 'remote', connectorId: 'node-a', connectorName: 'work-mac' },
    });
    expect(listing.browsers[1]).not.toHaveProperty('providerAccessUrl');

    await expect(
      client.invoke('get_logs', { tabId: 7 }, { browser: listing.browsers[0].browserId }),
    ).resolves.toEqual([{ source: 'local' }]);
    expect(invokeLocal).toHaveBeenLastCalledWith(
      'get_logs',
      { tabId: 7 },
      expect.objectContaining({ browser: 'mearl:local:local-chrome', controlSource: 'local' }),
    );

    const next = createConnectedClient();
    const remotePromise = next.client.invoke(
      'get_logs',
      { tabId: 7 },
      { browser: listing.browsers[1].browserId },
    );
    await vi.waitFor(() => expect(next.send).toHaveBeenCalledTimes(1));
    expect(messageAt(next.send, 0)).toMatchObject({
      action: 'get_logs',
      data: { tabId: 7 },
      browser: 'mearl:remote:node-a:local-chrome',
      connector: { id: 'node-a' },
    });
    respond(next.client, next.send, 0, [{ source: 'remote' }]);
    await expect(remotePromise).resolves.toEqual([{ source: 'remote' }]);
    expect(next.send).toHaveBeenCalledTimes(1);
  });

  it.each(['launch', 'attach'])(
    'keeps Provider %s and close on the selected host despite a local default',
    async operation => {
      vi.stubEnv('MEARL_BROWSER', 'mearl:local:local-chrome');
      invokeLocal.mockResolvedValue({ count: 0, connectedCount: 0, browsers: [] });
      const { client, send } = createConnectedClient();
      const data = {
        operation,
        provider: 'example-cloud',
        providerOptions: { name: 'cloud-browser' },
      };
      await expect(
        client.invoke('browser_manage', data, { local: true, connector: 'work-mac' }),
      ).rejects.toThrow('either --local or --connector');
      expect(invokeLocal).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      const launchPromise = client.invoke('browser_manage', data, { connector: 'work-mac' });

      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      respond(client, send, 0, { count: 1, connectors: [CONNECTOR] });
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      expect(messageAt(send, 1)).toMatchObject({
        action: 'browser_manage',
        connector: { id: 'node-a' },
        data: {
          operation,
          provider: 'example-cloud',
          providerOptions: { name: 'cloud-browser' },
        },
      });
      expect(messageAt(send, 1)).not.toHaveProperty('browser');
      respond(client, send, 1, {
        browserId: 'example-cloud:session-a',
        name: 'cloud-browser',
        provider: { id: 'example-cloud', name: 'Example Cloud', builtin: false },
        ownership: 'owned',
        persistence: 'ephemeral',
        operations: ['close'],
      });

      const launched = await launchPromise;
      expect(launched).toMatchObject({
        browserId: shortBrowserId,
        provider: { id: 'example-cloud', name: 'Example Cloud', builtin: false },
        source: { kind: 'remote', connectorId: 'node-a', connectorName: 'work-mac' },
      });

      const closePromise = client.invoke(
        'browser_manage',
        { operation: 'close' },
        { browser: launched.browserId },
      );
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
      expect(messageAt(send, 2)).toMatchObject({
        action: 'browser_manage',
        connector: { id: 'node-a' },
        browser: 'mearl:remote:node-a:example-cloud:session-a',
        data: { operation: 'close' },
      });
      respond(client, send, 2, { closed: true });
      await expect(closePromise).resolves.toEqual({ closed: true });
    },
  );

  it('lists sessions across hosts with globally routable browser IDs', async () => {
    invokeLocal.mockResolvedValue({
      sessions: [{ sessionId: 's_abcdefgh', browserId: 'local-chrome' }],
    });
    const { client, send } = createConnectedClient();
    const pending = client.invoke('session_list');
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    respond(client, send, 0, { connectors: [CONNECTOR] });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(messageAt(send, 1)).toMatchObject({
      action: 'session_list',
      connector: { id: 'node-a' },
    });
    respond(client, send, 1, {
      sessions: [{ sessionId: 's_ijklmnop', browserId: 'remote-chrome' }],
    });
    await expect(pending).resolves.toEqual({
      sessions: [
        { sessionId: 's_abcdefgh', browserId: shortBrowserId },
        { sessionId: 's_ijklmnop', browserId: shortBrowserId },
      ],
    });
  });

  it('uses MEARL_BROWSER while resolving targets across local and remote sources', async () => {
    vi.stubEnv('MEARL_BROWSER', 'cloud-browser');
    invokeLocal.mockResolvedValue({
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'local-chrome',
      browsers: [{ browserId: 'local-chrome', name: 'Chrome', status: 'connected' }],
    });
    const { client, send } = createConnectedClient();
    const logsPromise = client.invoke('get_logs', { tabId: 7 });

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    respond(client, send, 0, { count: 1, connectors: [CONNECTOR] });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    respond(client, send, 1, {
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'remote-chrome',
      browsers: [{ browserId: 'remote-chrome', name: 'cloud-browser', status: 'connected' }],
    });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(messageAt(send, 2)).toMatchObject({
      action: 'get_logs',
      data: { tabId: 7 },
      browser: 'mearl:remote:node-a:remote-chrome',
      connector: { id: 'node-a' },
    });
    respond(client, send, 2, [{ source: 'remote' }]);

    await expect(logsPromise).resolves.toEqual([{ source: 'remote' }]);
  });

  it('selects an attached local CDP browser with the ordinary browser selector', async () => {
    invokeLocal.mockResolvedValue({
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'local-chrome',
      browsers: [
        { browserId: 'local-chrome', name: 'Chrome', status: 'connected', transport: 'cdp' },
      ],
    });
    const { client, send } = createConnectedClient();

    await expect(
      client.invoke('browser_manage', { operation: 'select', browser: 'Chrome' }, { local: true }),
    ).resolves.toMatchObject({
      selected: { browserId: shortBrowserId },
    });
    expect(invokeLocal).toHaveBeenCalledWith(
      'browser_list',
      {},
      expect.objectContaining({ timeoutSec: expect.any(Number), controlSource: 'local' }),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('does not list the current machine twice when its connector is also online', async () => {
    loadLocalConnectorId.mockReturnValue('node-a');
    invokeLocal.mockResolvedValue({
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'extension-a',
      browsers: [
        { browserId: 'extension-a', name: 'Chrome', status: 'connected', type: 'regular' },
      ],
    });
    const { client, send } = createConnectedClient();
    const listPromise = client.invoke('browser_list');

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    respond(client, send, 0, { count: 1, connectors: [CONNECTOR] });

    await expect(listPromise).resolves.toMatchObject({
      browsers: [{ browserId: shortBrowserId }],
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('returns healthy sources with warnings when one connector fails', async () => {
    invokeLocal.mockResolvedValue({ count: 0, connectedCount: 0, browsers: [] });
    const { client, send } = createConnectedClient();
    const listPromise = client.invoke('browser_list');
    const secondConnector = { ...CONNECTOR, connectorId: 'node-b', name: 'broken-node' };

    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    respond(client, send, 0, { count: 2, connectors: [CONNECTOR, secondConnector] });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    respond(client, send, 1, {
      count: 1,
      connectedCount: 1,
      defaultBrowserId: 'remote-chrome',
      browsers: [
        { browserId: 'remote-chrome', name: 'Chrome', status: 'connected', type: 'regular' },
      ],
    });
    respond(client, send, 2, 'connector unavailable', false);

    await expect(listPromise).resolves.toMatchObject({
      browsers: [{ browserId: shortBrowserId, name: 'Chrome' }],
      warnings: ['broken-node: connector unavailable'],
    });
  });
});

it('transmits large page_eval arguments with the same browser and frame on every request', async () => {
  const client = new UnifiedClient();
  const pageWindow = {};
  invokeLocal.mockImplementation(async (action, payload) => {
    expect(action).toBe('page_eval');
    return { result: new Function('window', `return ${payload.expression}`)(pageWindow) };
  });
  await expect(
    client.invoke(
      'page_eval',
      {
        tabId: 7,
        frameId: 'frame-a',
        expression: 'value => value.length',
        args: ['x'.repeat(100000)],
      },
      { browser: 'mearl:local:chrome' },
    ),
  ).resolves.toEqual({ result: 100000 });
  expect(invokeLocal.mock.calls.length).toBeGreaterThan(2);
  for (const [, payload, options] of invokeLocal.mock.calls) {
    expect(payload).toMatchObject({ tabId: 7, frameId: 'frame-a' });
    expect(payload).not.toHaveProperty('args');
    expect(options).toMatchObject({ browser: 'mearl:local:chrome' });
  }
  expect(pageWindow).toEqual({});
});

it('resolves an implicit browser once before transferring and cleans the same browser after defaults change', async () => {
  const client = new UnifiedClient();
  const pageWindow = {};
  let changed = false;
  invokeLocal.mockImplementation(async (action, payload, options) => {
    if (action === 'browser_list')
      return {
        defaultBrowserId: 'a',
        browsers: [
          { browserId: 'a', name: 'A', status: 'connected', transport: 'extension' },
          { browserId: 'b', name: 'B', status: 'connected', transport: 'extension' },
        ],
      };
    expect(action).toBe('page_eval');
    expect(options.browser).toBe('mearl:local:a');
    if (!changed) {
      changed = true;
      (client as any).defaultBrowser = 'mearl:local:b';
      (client as any).defaultConnector = 'other-connector';
    }
    return { result: new Function('window', `return ${payload.expression}`)(pageWindow) };
  });
  await expect(
    client.invoke(
      'page_eval',
      { tabId: 7, expression: 'value => value.length', args: ['x'.repeat(100000)] },
      { local: true },
    ),
  ).resolves.toEqual({ result: 100000 });
  expect(invokeLocal.mock.calls.filter(([action]) => action === 'browser_list')).toHaveLength(1);
  expect(pageWindow).toEqual({});
});

it('filters an unsupported Provider when choosing the implicit target for large arguments', async () => {
  const client = new UnifiedClient();
  const pageWindow = {};
  invokeLocal.mockImplementation(async (action, payload, options) => {
    if (action === 'browser_list')
      return {
        defaultBrowserId: 'provider:phone',
        browsers: [
          {
            browserId: 'provider:phone',
            name: 'Phone',
            status: 'connected',
            transport: 'provider',
            capabilities: { actions: ['page_screenshot'] },
          },
          { browserId: 'chrome', name: 'Chrome', status: 'connected', transport: 'extension' },
        ],
      };
    expect(options.browser).toBe('mearl:local:chrome');
    return { result: new Function('window', `return ${payload.expression}`)(pageWindow) };
  });
  await expect(
    client.invoke(
      'page_eval',
      { tabId: 7, expression: 'value => value.length', args: ['x'.repeat(100000)] },
      { local: true },
    ),
  ).resolves.toEqual({ result: 100000 });
  expect(pageWindow).toEqual({});
});

it('keeps an explicitly configured socket throughout argument transfer', async () => {
  vi.stubEnv('MEARL_SOCKET_PATH', '/tmp/page-eval-host.sock');
  resolveLocalActionTarget.mockReturnValue({ socketPath: '/tmp/page-eval-host.sock' });
  const client = new UnifiedClient();
  const pageWindow = {};
  invokeLocal.mockImplementation(async (action, payload, options) => {
    expect(action).toBe('page_eval');
    expect(options.socketPath).toBe('/tmp/page-eval-host.sock');
    expect(options).not.toHaveProperty('browser');
    (client as any).defaultBrowser = 'mearl:local:other';
    return { result: new Function('window', `return ${payload.expression}`)(pageWindow) };
  });
  await expect(
    client.invoke(
      'page_eval',
      { tabId: 7, expression: 'value => value.length', args: ['x'.repeat(100000)] },
      { local: true },
    ),
  ).resolves.toEqual({ result: 100000 });
  expect(pageWindow).toEqual({});
});

it('uses a supported Provider route without requiring capabilities in browser_list', async () => {
  const client = new UnifiedClient();
  resolveLocalActionTarget.mockReturnValue({ browser: 'provider:phone' });
  const pageWindow = {};
  invokeLocal.mockImplementation(async (action, payload, options) => {
    expect(action).toBe('page_eval');
    expect(options.browser).toBe('mearl:local:provider:phone');
    return { result: new Function('window', `return ${payload.expression}`)(pageWindow) };
  });
  await expect(
    client.invoke(
      'page_eval',
      { tabId: 7, expression: 'value => value.length', args: ['x'.repeat(100000)] },
      { local: true },
    ),
  ).resolves.toEqual({ result: 100000 });
  expect(resolveLocalActionTarget).toHaveBeenCalledOnce();
  expect(pageWindow).toEqual({});
});
it('pins the connector action-aware target before sending any argument chunks', async () => {
  const { client, send } = createConnectedClient();
  const pageWindow = {};
  send.mockImplementation((wire: string) => {
    const message = JSON.parse(wire);
    let data;
    if (message.action === 'connector_list') data = { connectors: [CONNECTOR] };
    else if (message.action === '__resolve_action_target') {
      expect(message).toMatchObject({ connector: { id: 'node-a' }, data: { action: 'page_eval' } });
      data = { browser: 'provider:phone' };
    } else {
      expect(message).toMatchObject({
        action: 'page_eval',
        connector: { id: 'node-a' },
        browser: 'mearl:remote:node-a:provider:phone',
      });
      data = { result: new Function('window', `return ${message.data.expression}`)(pageWindow) };
    }
    queueMicrotask(() =>
      (client as any).cloud.handleResponse({ id: message.id, success: true, data }),
    );
  });
  await expect(
    client.invoke(
      'page_eval',
      { tabId: 7, expression: 'value => value.length', args: ['x'.repeat(100000)] },
      { connector: 'work-mac' },
    ),
  ).resolves.toEqual({ result: 100000 });
  const requests = send.mock.calls.map(([wire]) => JSON.parse(wire));
  expect(requests.filter(request => request.action === '__resolve_action_target')).toHaveLength(1);
  expect(requests.some(request => request.action === 'browser_list')).toBe(false);
  expect(pageWindow).toEqual({});
  await client.disconnect();
});

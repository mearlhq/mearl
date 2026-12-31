import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest';
import { Installation } from '../Installation';
import {
  setupPresetCommand,
  type InstallationPreview,
  type InstallationView,
} from '../../../shared/installation';
vi.mock('../../panel/utils/i18n', () => ({
  t: (key: string) => key,
  getCurrentLanguage: () => 'zh_CN',
}));
let state: InstallationView;
let previews: Record<string, InstallationPreview>;
const readPreviews = vi.fn();
type SendInstallationMessage = (input: { operation: string }) => Promise<unknown>;
let send: Mock<SendInstallationMessage>;
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  previews = {};
  readPreviews.mockReset().mockImplementation(async () => ({ success: true, data: previews }));
  state = {
    session: 'test',
    presetId: 'team',
    label: 'Team',
    source: 'https://example.test/team.json',
    origins: ['https://example.test/*'],
    missingOrigins: [],
    missingAuthorization: [],
    browserReady: false,
    needsInstall: true,
    localComponentCount: 1,
  };
  send = vi.fn<SendInstallationMessage>(async input => ({
    success: true,
    data:
      input.operation === 'inspect'
        ? structuredClone(state)
        : { ...state, browserReady: true, needsInstall: false },
  }));
  chrome.runtime.sendMessage = (async (input: { operation: string }) =>
    input.operation === 'preview' ? readPreviews(input) : send(input)) as any;
  chrome.permissions = { request: vi.fn(async () => true) } as any;
});
it('restarts an expired automatic view and navigates to its fresh session', async () => {
  const replace = vi.fn();
  vi.stubGlobal('location', {
    href: 'chrome-extension://installed-extension/src/pages/installation/index.html?session=expired',
    search: '?session=expired',
    replace,
  });
  send.mockImplementation(async input =>
    input.operation === 'inspect'
      ? { success: false, error: 'INSTALLATION_SESSION_EXPIRED' }
      : { success: true, data: { session: 'renewed' } },
  );
  render(<Installation />);
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith(
      'chrome-extension://installed-extension/src/pages/installation/index.html?session=renewed',
    ),
  );
  expect(send.mock.calls.map(([message]) => message.operation)).toEqual(['inspect', 'restart']);
  expect(chrome.permissions.request).not.toHaveBeenCalled();
});
it('lets users retry or close an expired website confirmation without restarting it', async () => {
  vi.stubGlobal('location', {
    href: 'chrome-extension://installed-extension/src/pages/installation/index.html?session=expired&source=website',
    search: '?session=expired&source=website',
  });
  send.mockResolvedValue({ success: false, error: 'INSTALLATION_SESSION_EXPIRED' });
  render(<Installation />);
  await screen.findByRole('alert');
  fireEvent.click(screen.getByText('presetInstallRefresh'));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  const getCurrent = vi.fn(async () => ({ id: 42 }));
  const remove = vi.fn(async () => {});
  vi.stubGlobal('chrome', { ...chrome, tabs: { getCurrent, remove } });
  fireEvent.click(screen.getByRole('button', { name: 'close' }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith(42));
  expect(send.mock.calls.map(([message]) => message.operation)).toEqual(['inspect', 'inspect']);
});
it('applies an already authorized selection automatically and refreshes a completed view without installing again', async () => {
  render(<Installation />);
  await screen.findByText('presetInstallBrowserReady');
  expect(send.mock.calls.map(([m]) => m.operation)).toEqual(['inspect', 'install']);
  state = { ...state, needsInstall: false, browserReady: false, presetId: 'other' };
  fireEvent.click(screen.getByText('presetInstallRefresh'));
  await screen.findByRole('alert');
  expect(send.mock.calls.filter(([m]) => m.operation === 'install')).toHaveLength(1);
  expect(screen.getByRole('alert')).toHaveTextContent('presetInstallSessionExpired');
});
it('requests missing Chrome scopes directly during the click and retains permission denial for retry', async () => {
  state.missingOrigins = ['https://example.test/*'];
  state.missingAuthorization = state.origins;
  render(<Installation />);
  const button = await screen.findByText('presetInstallAllow');
  let clicking = false;
  chrome.permissions.request = vi.fn(() => {
    expect(clicking).toBe(true);
    return Promise.resolve(false);
  }) as any;
  clicking = true;
  fireEvent.click(button);
  clicking = false;
  await screen.findByRole('alert');
  expect(screen.getByText('presetInstallAllow')).toBeInTheDocument();
  expect(send).toHaveBeenCalledTimes(1);
  chrome.permissions.request = vi.fn(async () => true) as any;
  fireEvent.click(screen.getByText('presetInstallAllow'));
  await screen.findByText('presetInstallBrowserReady');
  expect(send.mock.calls.at(-1)![0]).toMatchObject({ operation: 'install', authorize: true });
});
it('authorizes only Agent scopes without opening an unnecessary Chrome prompt', async () => {
  state.missingAuthorization = state.origins;
  render(<Installation />);
  fireEvent.click(await screen.findByText('presetInstallConfirmOnce'));
  await screen.findByText('presetInstallBrowserReady');
  expect(chrome.permissions.request).not.toHaveBeenCalled();
});
it('waits for source approval before reading and a second confirmation before installing with existing grants', async () => {
  const catalogUrl = 'https://example.test/catalog.json';
  state = {
    ...state,
    sourceRequest: {
      catalogUrl,
      requestingPage: 'https://example.test/installed.html',
    },
    needsSourceConfirmation: true,
  };
  send.mockImplementation(async input => {
    if (input.operation === 'confirmSource') state = { ...state, needsSourceConfirmation: false };
    return {
      success: true,
      data:
        input.operation === 'install'
          ? { ...state, browserReady: true, needsInstall: false }
          : structuredClone(state),
    };
  });
  render(<Installation />);
  fireEvent.click(await screen.findByText('presetInstallReadSource'));
  const confirm = await screen.findByText('presetInstallConfirmOnce');
  expect(send.mock.calls.map(([message]) => message.operation)).toEqual([
    'inspect',
    'confirmSource',
  ]);
  expect(screen.getByText(catalogUrl)).toBeInTheDocument();
  expect(screen.getByText(state.source)).toBeInTheDocument();
  expect(chrome.permissions.request).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await screen.findByText('presetInstallBrowserReady');
  expect(send.mock.calls.at(-1)![0]).toMatchObject({ operation: 'install', authorize: true });
});
it('retains source confirmation after a denied site permission without reading the catalog', async () => {
  state = {
    ...state,
    sourceRequest: {
      catalogUrl: 'https://example.test/catalog.json',
      requestingPage: 'https://example.test/installed.html',
    },
    needsSourceConfirmation: true,
    missingOrigins: state.origins,
  };
  chrome.permissions.request = vi.fn(async () => false) as any;
  render(<Installation />);
  fireEvent.click(await screen.findByText('presetInstallReadSource'));
  await screen.findByRole('alert');
  expect(screen.getByText('presetInstallReadSource')).toBeInTheDocument();
  expect(send.mock.calls.map(([message]) => message.operation)).toEqual(['inspect']);
});
it('does not automatically install an accepted website source after refreshing its view', async () => {
  state.sourceRequest = {
    catalogUrl: 'https://example.test/catalog.json',
    requestingPage: 'https://example.test/installed.html',
  };
  render(<Installation />);
  await screen.findByText('presetInstallConfirmOnce');
  expect(send.mock.calls.map(([message]) => message.operation)).toEqual(['inspect']);
});

it('shows the selected preset purpose and keeps the source links collapsed', async () => {
  state.sourceRequest = {
    catalogUrl: 'https://example.test/catalog.json',
    requestingPage: 'https://example.test/installed.html',
  };
  previews.team = {
    purpose: { en: 'Inspect requests', zh_CN: '检查接口请求' },
    appProfileCount: 0,
    packageCount: 1,
    skillCount: 0,
    providerCount: 0,
  };

  render(<Installation />);

  expect(await screen.findByText('检查接口请求')).toBeVisible();
  const source = screen.getByText(state.sourceRequest.catalogUrl).closest('[role="tooltip"]');
  expect(source).toHaveClass('hidden');
  expect(screen.getByRole('button', { name: 'presetInstallConfirmOnce' })).toBeVisible();
});

it('updates the preview and requests permissions for the preset selected in the popup', async () => {
  state.presetChoices = [
    { id: 'team', label: 'Team' },
    { id: 'tools', label: 'Tools' },
  ];
  const origins = ['https://tools.example.test/*'];
  previews = {
    team: {
      purpose: { en: 'Inspect requests' },
      appProfileCount: 0,
      packageCount: 1,
      skillCount: 0,
      providerCount: 0,
    },
    tools: {
      purpose: { en: 'Replay requests' },
      appProfileCount: 0,
      packageCount: 1,
      skillCount: 0,
      providerCount: 0,
    },
  };
  send.mockImplementation(async input => {
    if (input.operation === 'selectPreset') {
      state = { ...state, presetId: 'tools', label: 'Tools', origins, missingOrigins: origins };
    }
    return {
      success: true,
      data:
        input.operation === 'install'
          ? { ...state, needsInstall: false, browserReady: true }
          : structuredClone(state),
    };
  });
  render(<Installation />);

  const team = await screen.findByRole('button', { name: 'Team' });
  const tools = screen.getByRole('button', { name: 'Tools' });
  await screen.findByText('Inspect requests');
  expect(team).toHaveAttribute('aria-pressed', 'true');
  expect(tools).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByText('Replay requests').closest('[aria-hidden]')).not.toBeNull();
  fireEvent.click(tools);
  await waitFor(() => expect(tools).toHaveAttribute('aria-pressed', 'true'));
  expect(readPreviews).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Replay requests').closest('[aria-hidden]')).toBeNull();
  expect(screen.getByText('Inspect requests').closest('[aria-hidden]')).not.toBeNull();
  expect(team).toHaveAttribute('aria-pressed', 'false');
  expect(tools).toHaveAttribute('aria-pressed', 'true');
  expect(chrome.permissions.request).not.toHaveBeenCalled();
  expect(send.mock.calls.map(([message]) => message.operation)).toEqual([
    'inspect',
    'selectPreset',
  ]);

  fireEvent.click(screen.getByRole('button', { name: 'presetInstallAllow' }));
  expect(chrome.permissions.request).toHaveBeenCalledWith({ origins });
  await screen.findByText('presetInstallBrowserReady');
  expect(send.mock.calls.at(-1)![0]).toMatchObject({
    operation: 'install',
    presetId: 'tools',
    authorize: true,
  });
});
it.each([
  [
    'BUNDLE_INTEGRITY: Installed preset receipt does not match its selection',
    'presetInstallIntegrityFailed',
  ],
  ['BUNDLE_INVALID: Invalid app profile: actions', 'presetInstallConfigurationFailed'],
  ['PRESET_INVALID: packages.app.targets: invalid value', 'presetInstallConfigurationFailed'],
  ['BUNDLE_INCOMPATIBLE: Unsupported Mearl API version', 'presetInstallConfigurationFailed'],
  ['PRESET_INCOMPATIBLE: Unsupported Mearl API version', 'presetInstallConfigurationFailed'],
  ['Failed to fetch', 'presetInstallFailed'],
])('retains source approval with a classified failure: %s', async (error, message) => {
  state = {
    ...state,
    sourceRequest: {
      catalogUrl: 'https://example.test/catalog.json',
      requestingPage: 'https://example.test/installed.html',
    },
    needsSourceConfirmation: true,
  };
  send.mockImplementation(async input =>
    input.operation === 'confirmSource'
      ? { success: false, error }
      : { success: true, data: structuredClone(state) },
  );
  render(<Installation />);
  fireEvent.click(await screen.findByText('presetInstallReadSource'));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.getByText('presetInstallReadSource')).toBeInTheDocument();
  expect(send.mock.calls.map(([input]) => input.operation)).toEqual(['inspect', 'confirmSource']);
});
it('keeps Native-linked updates actionable with the single setup command', async () => {
  send.mockImplementation(async input =>
    input.operation === 'install'
      ? { success: false, error: 'INSTALLATION_NATIVE_SYNC_REQUIRED' }
      : { success: true, data: state },
  );
  render(<Installation />);
  await screen.findByText('presetInstallNativeSync');
  expect(
    screen.getByText(setupPresetCommand(state.source, /Win/.test(navigator.platform))),
  ).toBeInTheDocument();
});
it('does not update an unmounted view after a permission decision', async () => {
  state.missingOrigins = state.origins;
  let finish!: (value: boolean) => void;
  chrome.permissions.request = vi.fn(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  ) as any;
  const page = render(<Installation />);
  fireEvent.click(await screen.findByText('presetInstallAllow'));
  page.unmount();
  await act(async () => finish(true));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
});
it('quotes preset sources as a single shell argument on POSIX and PowerShell', () => {
  expect(setupPresetCommand("https://example.test/it's.json")).toBe(
    "npx @mearl/setup --preset 'https://example.test/it'\\''s.json'",
  );
  expect(setupPresetCommand("https://example.test/it's.json", true)).toBe(
    "npx @mearl/setup --preset 'https://example.test/it''s.json'",
  );
});

it('reports Native-only readiness while leaving an independent browser selection alone', async () => {
  state = {
    ...state,
    needsInstall: false,
    ready: true,
    browserReady: false,
    browserRequired: false,
    localStatus: 'ready',
  };
  render(<Installation />);
  await screen.findByText('presetInstallAllReady');
  expect(send.mock.calls.map(([m]) => m.operation)).toEqual(['inspect']);
  expect(screen.queryByText('presetInstallSetupHint')).not.toBeInTheDocument();
});
it('offers an explicit pending retry while keeping status refresh read-only', async () => {
  state = {
    ...state,
    needsInstall: false,
    browserReady: true,
    ready: false,
    localStatus: 'pending',
  };
  send.mockImplementation(async input => ({
    success: true,
    data: input.operation === 'retry' ? { ...state, ready: true, localStatus: 'ready' } : state,
  }));
  render(<Installation />);
  await screen.findByText('presetInstallLocalRetry');
  fireEvent.click(screen.getByText('presetInstallRefresh'));
  await screen.findByText('presetInstallLocalRetry');
  expect(send.mock.calls.map(([m]) => m.operation)).toEqual(['inspect', 'inspect']);
  fireEvent.click(screen.getByText('presetInstallLocalRetry'));
  await screen.findByText('presetInstallAllReady');
  expect(send.mock.calls.at(-1)![0]).toMatchObject({ operation: 'retry' });
});

it('shows actionable Native-only pending state without claiming browser activation', async () => {
  state = {
    ...state,
    needsInstall: false,
    ready: false,
    browserReady: false,
    browserRequired: false,
    localStatus: 'pending',
  };
  render(<Installation />);
  await screen.findByText('presetInstallLocalRetry');
  expect(screen.getByText('presetInstallLocalPendingTitle')).toBeInTheDocument();
  expect(screen.queryByText('presetInstallBrowserReady')).not.toBeInTheDocument();
});
it('shows missing components and source conflicts with an explanation of the paused batch', async () => {
  state = {
    ...state,
    needsInstall: false,
    browserReady: true,
    ready: false,
    localStatus: 'pending',
    localIssues: [
      { id: 'missing-skill', reason: 'SKILL_NOT_INSTALLED' },
      { id: 'existing-skill', reason: 'SKILL_SOURCE_CONFLICT' },
    ],
  };
  render(<Installation />);
  await screen.findByText('presetInstallPendingItems');
  expect(screen.getByText('missing-skill')).toBeInTheDocument();
  expect(screen.getByText('existing-skill')).toBeInTheDocument();
  expect(screen.getByText('presetInstallConflictHint')).toBeInTheDocument();
});
it('lists source replacements for confirmation and only sends the listed conflicts after an explicit approval', async () => {
  state = {
    ...state,
    needsInstall: false,
    browserReady: true,
    ready: false,
    localStatus: 'pending',
    localIssues: [
      { id: 'missing', reason: 'SKILL_NOT_INSTALLED' },
      { id: 'sample-auth', reason: 'SKILL_SOURCE_CONFLICT' },
      { id: 'mearl', reason: 'SKILL_SOURCE_CONFLICT' },
    ],
  };
  send.mockImplementation(async () => ({ success: true, data: structuredClone(state) }));
  render(<Installation />);
  fireEvent.click(await screen.findByText('presetInstallReplaceSources'));
  const dialog = screen.getByRole('alertdialog');
  expect(dialog).toHaveTextContent('sample-auth');
  expect(dialog).toHaveTextContent('mearl');
  expect(dialog).not.toHaveTextContent('missing');
  expect(send.mock.calls.map(([message]) => message.operation)).toEqual(['inspect']);
  fireEvent.click(screen.getByText('presetInstallCancel'));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  expect(send).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('presetInstallReplaceSources'));
  fireEvent.click(screen.getByText('presetInstallReplaceConfirm'));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls.at(-1)![0]).toMatchObject({
    operation: 'retry',
    authorize: true,
    replaceSkills: ['sample-auth', 'mearl'],
  });
});
it('distinguishes incomplete registrations and includes them in explicit repair confirmation', async () => {
  state = {
    ...state,
    needsInstall: false,
    browserReady: true,
    ready: false,
    localStatus: 'pending',
    localIssues: [
      { id: 'sample-request', reason: 'SKILL_PLUGIN_REGISTRATION_CONFLICT' },
      { id: 'sample-auth', reason: 'SKILL_PLUGIN_REGISTRATION_REQUIRED' },
    ],
  };
  send.mockImplementation(async () => ({ success: true, data: structuredClone(state) }));
  render(<Installation />);
  await screen.findByText(/presetInstallComponentRegistrationConflict/);
  expect(screen.getByText(/presetInstallComponentRegistrationPending/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('presetInstallReplaceSources'));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('sample-request');
  expect(screen.getByRole('alertdialog')).toHaveTextContent('sample-auth');
  fireEvent.click(screen.getByText('presetInstallReplaceConfirm'));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls.at(-1)![0]).toMatchObject({
    operation: 'retry',
    authorize: true,
    replaceSkills: ['sample-request', 'sample-auth'],
  });
});

it('renders selectable components including opt-in items and submits custom selections', async () => {
  state.sourceRequest = {
    catalogUrl: 'https://example.test/catalog.json',
    requestingPage: 'https://example.test/installed.html',
  };
  previews.team = {
    purpose: { en: 'Inspect requests', zh_CN: '检查接口请求' },
    appProfileCount: 0,
    packageCount: 1,
    skillCount: 2,
    providerCount: 0,
    items: [
      {
        kind: 'skills',
        id: 'mearl',
        label: { en: 'Mearl Guide', zh_CN: 'Mearl 指引' },
        description: { en: 'Core guide', zh_CN: '核心指引' },
        defaultEnabled: true,
        required: true,
      },
      {
        kind: 'skills',
        id: 'tdbank-account',
        label: { en: 'TDBank Account', zh_CN: 'TDBank 测试账号' },
        description: { en: 'Switch accounts', zh_CN: '切换测试账号' },
        defaultEnabled: true,
        required: false,
      },
      {
        kind: 'providers',
        id: 'mobile',
        label: { en: 'Mobile Device', zh_CN: '真机连接' },
        defaultEnabled: false,
        required: false,
      },
    ],
  };

  render(<Installation />);

  const coreBox = (await screen.findByLabelText(/Mearl 指引/)) as HTMLInputElement;
  const tdbankBox = screen.getByLabelText(/TDBank 测试账号/) as HTMLInputElement;
  const mobileBox = screen.getByLabelText(/真机连接/) as HTMLInputElement;
  expect(coreBox.checked).toBe(true);
  expect(coreBox.disabled).toBe(true);
  expect(tdbankBox.checked).toBe(true);
  expect(mobileBox.checked).toBe(false);

  fireEvent.click(tdbankBox);
  fireEvent.click(mobileBox);
  expect(tdbankBox.checked).toBe(false);
  expect(mobileBox.checked).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'presetInstallConfirmOnce' }));
  await screen.findByText('presetInstallBrowserReady');
  expect(send.mock.calls.at(-1)![0]).toMatchObject({
    operation: 'install',
    presetId: 'team',
    authorize: true,
    components: {
      skills: { 'tdbank-account': false },
      providers: { mobile: true },
    },
  });
});

it('hydrates saved component overrides and submits an empty selection when restored to defaults', async () => {
  state.sourceRequest = {
    catalogUrl: 'https://example.test/catalog.json',
    requestingPage: 'https://example.test/installed.html',
  };
  state.componentSelection = { skills: { 'tdbank-account': false } };
  previews.team = {
    purpose: { en: 'Inspect requests', zh_CN: '检查接口请求' },
    appProfileCount: 0,
    packageCount: 1,
    skillCount: 1,
    providerCount: 0,
    items: [
      {
        kind: 'skills',
        id: 'tdbank-account',
        label: { en: 'TDBank Account', zh_CN: 'TDBank 测试账号' },
        defaultEnabled: true,
        required: false,
      },
    ],
  };

  render(<Installation />);

  const tdbankBox = (await screen.findByLabelText(/TDBank 测试账号/)) as HTMLInputElement;
  expect(tdbankBox.checked).toBe(false);
  fireEvent.click(tdbankBox);
  expect(tdbankBox.checked).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'presetInstallConfirmOnce' }));
  await screen.findByText('presetInstallBrowserReady');
  expect(send.mock.calls.at(-1)![0]).toMatchObject({
    operation: 'install',
    presetId: 'team',
    authorize: true,
    components: {},
  });
});

it('omits components when installing fresh with unchanged default selections', async () => {
  state.sourceRequest = {
    catalogUrl: 'https://example.test/catalog.json',
    requestingPage: 'https://example.test/installed.html',
  };
  previews.team = {
    purpose: { en: 'Inspect requests', zh_CN: '检查接口请求' },
    appProfileCount: 0,
    packageCount: 1,
    skillCount: 1,
    providerCount: 0,
    items: [
      {
        kind: 'skills',
        id: 'tdbank-account',
        label: { en: 'TDBank Account', zh_CN: 'TDBank 测试账号' },
        defaultEnabled: true,
        required: false,
      },
    ],
  };

  render(<Installation />);

  await screen.findByLabelText(/TDBank 测试账号/);
  fireEvent.click(screen.getByRole('button', { name: 'presetInstallConfirmOnce' }));
  await screen.findByText('presetInstallBrowserReady');
  expect(send.mock.calls.at(-1)![0]).not.toHaveProperty('components');
});

it('hydrates, toggles, syncs, and handles errors for the four agent preferences once installation completes', async () => {
  const syncStore: Record<string, unknown> = {
    agentPreventForeground: false,
    agentDedicatedWindow: true,
    agentFloatingButtonEnabled: false,
    agentAllowAllDomains: true,
  };
  let storageChangeListener:
    ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void) | undefined;
  let lastError: { message: string } | undefined;
  const syncGet = vi.fn((keys: unknown, callback?: (items: Record<string, unknown>) => void) => {
    const result = Array.isArray(keys)
      ? Object.fromEntries(keys.map(key => [key, syncStore[key]]))
      : { ...(keys as Record<string, unknown>), ...syncStore };
    callback?.(result);
    return Promise.resolve(result);
  });
  const syncSet = vi.fn((patch: Record<string, unknown>, callback?: () => void) => {
    if (!lastError) Object.assign(syncStore, patch);
    callback?.();
    return Promise.resolve();
  });
  let grantPermission = true;
  const permissionsRequest = vi.fn((_req: unknown, callback?: (granted: boolean) => void) => {
    callback?.(grantPermission);
    return Promise.resolve(grantPermission);
  });
  vi.stubGlobal('chrome', {
    ...chrome,
    runtime: {
      ...chrome.runtime,
      get lastError() {
        return lastError;
      },
    },
    storage: {
      ...chrome.storage,
      sync: { get: syncGet, set: syncSet },
      onChanged: {
        addListener: vi.fn(listener => {
          storageChangeListener = listener;
        }),
        removeListener: vi.fn(),
      },
    },
    permissions: { request: permissionsRequest },
  });

  render(<Installation />);

  await screen.findByText('presetInstallBrowserReady');
  const preventForeground = screen.getByRole('switch', { name: 'agentPreventForeground' });
  const dedicatedWindow = screen.getByRole('switch', { name: 'agentDedicatedWindow' });
  const floatingButton = screen.getByRole('switch', { name: 'agentFloatingButton' });
  const allDomains = screen.getByRole('switch', { name: 'agentPermissionsAllDomains' });

  await waitFor(() => {
    expect(preventForeground).toHaveAttribute('aria-checked', 'false');
    expect(dedicatedWindow).toHaveAttribute('aria-checked', 'true');
    expect(floatingButton).toHaveAttribute('aria-checked', 'false');
    expect(allDomains).toHaveAttribute('aria-checked', 'true');
    expect(allDomains).not.toBeDisabled();
  });

  fireEvent.click(allDomains);
  await waitFor(() => expect(syncStore.agentAllowAllDomains).toBe(false));
  expect(permissionsRequest).not.toHaveBeenCalled();
  expect(allDomains).toHaveAttribute('aria-checked', 'false');

  grantPermission = false;
  fireEvent.click(allDomains);
  await screen.findByText('agentPermissionsAllDomainsFailed');
  expect(permissionsRequest).toHaveBeenCalledWith(
    { origins: ['<all_urls>'] },
    expect.any(Function),
  );

  fireEvent.click(dedicatedWindow);
  await waitFor(() => expect(syncStore.agentDedicatedWindow).toBe(false));
  expect(dedicatedWindow).toHaveAttribute('aria-checked', 'false');

  lastError = { message: 'QUOTA_BYTES' };
  fireEvent.click(floatingButton);
  await screen.findByText('settingsSaveFailed');
  expect(floatingButton).toHaveAttribute('aria-checked', 'false');
  lastError = undefined;

  act(() => {
    storageChangeListener?.(
      { agentPreventForeground: { oldValue: false, newValue: true } },
      'local',
    );
  });
  expect(preventForeground).toHaveAttribute('aria-checked', 'false');

  act(() => {
    storageChangeListener?.(
      { agentPreventForeground: { oldValue: false, newValue: true } },
      'sync',
    );
  });
  expect(preventForeground).toHaveAttribute('aria-checked', 'true');
});

it('reflects live installedComponents instead of stale snapshot componentSelection', async () => {
  state.sourceRequest = {
    catalogUrl: 'https://example.test/catalog.json',
    requestingPage: 'https://example.test/installed.html',
  };
  state.installedPresetId = 'team';
  state.componentSelection = { skills: { 'tdbank-account': true, 'agent-view': false } };
  state.installedComponents = { skills: ['agent-view'], providers: ['mobile'] };
  previews.team = {
    purpose: { en: 'Inspect requests', zh_CN: '检查接口请求' },
    appProfileCount: 0,
    packageCount: 1,
    skillCount: 2,
    providerCount: 1,
    items: [
      {
        kind: 'skills',
        id: 'tdbank-account',
        label: { en: 'TDBank Account', zh_CN: 'TDBank 测试账号' },
        defaultEnabled: true,
        required: false,
      },
      {
        kind: 'skills',
        id: 'agent-view',
        label: { en: 'Multica', zh_CN: 'Multica 任务管理' },
        defaultEnabled: false,
        required: false,
      },
      {
        kind: 'providers',
        id: 'mobile',
        label: { en: 'Mobile', zh_CN: '真机调试' },
        defaultEnabled: false,
        required: false,
      },
    ],
  };

  render(<Installation />);

  const tdbankBox = (await screen.findByLabelText(/TDBank 测试账号/)) as HTMLInputElement;
  const multicaBox = screen.getByLabelText(/Multica 任务管理/) as HTMLInputElement;
  const mobileBox = screen.getByLabelText(/真机调试/) as HTMLInputElement;
  expect(tdbankBox.checked).toBe(false);
  expect(multicaBox.checked).toBe(true);
  expect(mobileBox.checked).toBe(true);
});

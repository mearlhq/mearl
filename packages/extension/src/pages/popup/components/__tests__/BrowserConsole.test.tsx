import { ExtensionRpcError, type BrowserInfo } from '@mearl/browser-core';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_ID_STORAGE_KEY } from '../../../../shared/browserIdentity';
import { BrowserManager } from '../BrowserManager';

const managerMocks = vi.hoisted(() => ({
  request: vi.fn(),
  sessions: vi.fn(),
  toast: vi.fn(),
  copy: vi.fn(async () => true),
  locale: 'en-US',
}));

vi.mock('../../../../shared/browserManager', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../../shared/browserManager')>()),
  requestBrowserManager: managerMocks.request,
  requestBrowserSessions: managerMocks.sessions,
}));

vi.mock('../../../panel/utils/i18n', () => ({
  getCurrentLanguage: () => managerMocks.locale,
  t: (key: string, subs?: string | string[]) => {
    if (!subs) return key;
    const list = Array.isArray(subs) ? subs : [subs];
    return `${key}:${list.join(',')}`;
  },
}));

vi.mock('../../../panel/utils/toast', () => ({
  showToast: managerMocks.toast,
}));

vi.mock('../../../panel/hooks/useLaunchIdentities', () => ({
  useLaunchIdentities: () => ({
    items: [],
    initialized: true,
    loading: false,
    error: '',
    requestItems: vi.fn(async () => {}),
    retryItems: vi.fn(async () => {}),
  }),
}));

vi.mock('../../../panel/utils/clipboard', () => ({
  copyToClipboard: managerMocks.copy,
}));

const connectedChrome: BrowserInfo = {
  browserId: 'chrome-main',
  name: 'Chrome',
  type: 'regular',
  status: 'connected',
  transport: 'extension',
};

const connectedProvider: BrowserInfo = {
  browserId: 'ego-1',
  name: 'EgoLite',
  type: 'managed',
  status: 'connected',
  transport: 'provider',
  provider: { id: 'ego', name: 'Ego Lite', builtin: false, version: '1.0.0' },
  ownership: 'attached',
  persistence: 'ephemeral',
  operations: ['detach'],
};

const stoppedBrowser: BrowserInfo = {
  browserId: 'stopped-1',
  name: 'Stopped Chrome',
  type: 'managed',
  status: 'stopped',
  provider: { id: 'local', name: 'Local Chrome', builtin: true },
  ownership: 'owned',
  persistence: 'persistent',
  operations: ['start', 'deleteData'],
};

describe('BrowserConsole integration in BrowserManager', () => {
  beforeEach(() => {
    managerMocks.request.mockReset();
    managerMocks.sessions.mockReset().mockResolvedValue({ sessions: [] });
    managerMocks.toast.mockReset();
    managerMocks.copy.mockReset().mockResolvedValue(true);
    managerMocks.locale = 'en-US';
    vi.mocked(chrome.storage.local.get).mockResolvedValue({
      [BROWSER_ID_STORAGE_KEY]: 'chrome-main',
    } as never);
    (chrome as unknown as { tabs: { query: ReturnType<typeof vi.fn> } }).tabs = {
      query: vi.fn().mockResolvedValue([]),
    };
  });

  it('defaults current browser to the active webpage tab and supports one-screen prerequisite @refs', async () => {
    vi.mocked(chrome.tabs.query).mockImplementation((async (query: chrome.tabs.QueryInfo) => {
      if (query.currentWindow) {
        return [{ id: 101, url: 'https://example.test/docs', active: true }];
      }
      return [];
    }) as never);

    managerMocks.request.mockImplementation(async (operation: string, data: any) => {
      if (operation === 'list') {
        return { browsers: [connectedChrome, connectedProvider, stoppedBrowser] };
      }
      if (operation === 'invoke' && data.action === 'tab_list') {
        return {
          tabs: [
            { tabId: 202, title: 'Other Window', url: 'https://example.test/other', active: true },
            { tabId: 101, title: 'Docs', url: 'https://example.test/docs', active: true },
          ],
        };
      }
      if (operation === 'invoke' && data.action === 'get_capabilities') {
        return {
          actions: [
            'get_capabilities',
            'tab_list',
            'page_snapshot',
            'page_screenshot',
            'page_click',
          ],
          devicePresets: ['iphone-17-pro'],
          apps: { status: 'available', entries: [], issues: [] },
          limitations: [],
          help: { skill: 'mearl', commands: [] },
        };
      }
      if (operation === 'invoke' && data.action === 'page_snapshot') {
        return {
          snapshot: '- button "Sign in" [@e5]\n- textbox "Email" [@e6]',
          mode: 'interactive',
          outputNodeCount: 2,
        };
      }
      return { clicked: true };
    });

    render(<BrowserManager />);

    const chromeOpenButton = await screen.findByRole('button', {
      name: 'browserConsoleOpenAria:Chrome',
    });
    expect(
      screen.getByRole('button', { name: 'browserConsoleOpenAria:EgoLite' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'browserConsoleOpenAria:Stopped Chrome' }),
    ).not.toBeInTheDocument();

    fireEvent.click(chromeOpenButton);

    // Current browser prefers the exact current active tab (#101) from chrome.tabs.query
    const tabTrigger = await screen.findByRole('button', { name: 'browserConsoleTabLabel' });
    await waitFor(() => {
      expect(tabTrigger).toHaveAttribute('data-selected-tab', '101');
    });

    // Live CLI command preview reflects the active action, browser, and tab payload
    expect(screen.getByTestId('browser-console-cli-command')).toHaveTextContent(
      `mearl page_snapshot --browser chrome-main --payload '{"tabId":101,"mode":"interactive"}'`,
    );

    // Capabilities filter sidebar to supported actions (page_eval is not in mock capabilities)
    expect(screen.getByRole('heading', { name: 'Page Snapshot' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Screenshot/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Evaluate JS/ })).not.toBeInTheDocument();

    // Switch directly to Click and load @refs in one screen without leaving page_click
    fireEvent.click(screen.getByRole('button', { name: /Click/ }));
    fireEvent.click(screen.getByRole('button', { name: 'browserConsolePrereqLoadRefs' }));

    const refChip = await screen.findByRole('button', { name: /@e5 · button "Sign in"/ });
    fireEvent.click(refChip);

    const selectorInput = screen.getByLabelText('Selector / @ref') as HTMLInputElement;
    expect(selectorInput.value).toBe('@e5');

    // Copying the live CLI command writes the exact command to clipboard
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleCopyCommand' }));
    await waitFor(() => {
      expect(managerMocks.copy).toHaveBeenCalledWith(
        `mearl page_click --browser chrome-main --payload '{"tabId":101,"selector":"@e5"}'`,
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleRun' }));
    await waitFor(() => {
      expect(managerMocks.request).toHaveBeenCalledWith('invoke', {
        browser: 'chrome-main',
        action: 'page_click',
        payload: { tabId: 101, selector: '@e5' },
      });
    });

    // Navigate back to browser list
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleBack' }));
    expect(await screen.findByText('Stopped Chrome')).toBeInTheDocument();
  });

  it('ignores stale in-flight results and resyncs JSON mode when switching browsers', async () => {
    let resolveSlowEval!: (value: unknown) => void;
    managerMocks.request.mockImplementation(async (operation: string, data: any) => {
      if (operation === 'list') {
        return { browsers: [connectedChrome, connectedProvider] };
      }
      if (operation === 'invoke' && data.action === 'tab_list') {
        return {
          tabs:
            data.browser === 'chrome-main'
              ? [{ tabId: 11, title: 'Chrome Tab', url: 'https://example.test/c', active: true }]
              : [{ tabId: 77, title: 'Ego Tab', url: 'https://example.test/e', active: true }],
        };
      }
      if (operation === 'invoke' && data.action === 'get_capabilities') {
        return {
          actions: ['tab_list', 'page_eval', 'page_snapshot'],
          devicePresets: [],
          apps: { status: 'available', entries: [], issues: [] },
          limitations: [],
          help: { skill: 'mearl', commands: [] },
        };
      }
      if (operation === 'invoke' && data.action === 'page_eval' && data.browser === 'chrome-main') {
        return new Promise(resolve => {
          resolveSlowEval = resolve;
        });
      }
      return { ok: true };
    });

    render(<BrowserManager />);
    fireEvent.click(await screen.findByRole('button', { name: 'browserConsoleOpenAria:Chrome' }));
    await screen.findByRole('button', { name: 'browserConsoleTabLabel' });

    fireEvent.click(screen.getByRole('button', { name: /Evaluate JS/ }));
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleModeJson' }));

    const jsonBox = screen.getByRole('textbox', {
      name: 'browserConsoleModeJson',
    }) as HTMLTextAreaElement;
    expect(jsonBox.value).toContain('"tabId": 11');
    expect(jsonBox.value).toContain('"awaitPromise": true');

    // Start slow action on Chrome, then switch to EgoLite while in-flight
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleRun' }));
    await waitFor(() => {
      expect(resolveSlowEval).toBeTypeOf('function');
    });

    const browserTrigger = screen.getByRole('button', { name: 'browserConsoleSwitchBrowser' });
    fireEvent.click(browserTrigger);
    fireEvent.click(screen.getByRole('option', { name: /EgoLite/ }));

    // Resets running state and resyncs JSON payload to EgoLite's tabId (#77)
    await waitFor(() => {
      expect(jsonBox.value).toContain('"tabId": 77');
    });
    expect(screen.getByRole('button', { name: 'browserConsoleRun' })).toBeEnabled();

    // Settling the old Chrome request must not pollute EgoLite's result panel
    resolveSlowEval({ leaked: 'from-chrome' });
    await Promise.resolve();
    expect(screen.queryByText(/from-chrome/)).not.toBeInTheDocument();
  });

  it('renders screenshot preview, handles tab_open refresh, and shows host-update prompt on RPC errors', async () => {
    let tabListCalls = 0;
    managerMocks.request.mockImplementation(async (operation: string, data: any) => {
      if (operation === 'list') {
        return { browsers: [connectedChrome] };
      }
      if (operation === 'invoke' && data.action === 'tab_list') {
        tabListCalls += 1;
        return {
          tabs:
            tabListCalls === 1
              ? [{ tabId: 10, title: 'Old', url: 'https://example.test/old', active: true }]
              : [
                  { tabId: 10, title: 'Old', url: 'https://example.test/old', active: false },
                  { tabId: 20, title: 'New', url: 'https://example.test/new', active: true },
                ],
        };
      }
      if (operation === 'invoke' && data.action === 'get_capabilities') {
        return {
          actions: ['tab_list', 'tab_open', 'page_screenshot', 'page_frames'],
          devicePresets: [],
          apps: { status: 'available', entries: [], issues: [] },
          limitations: [],
          help: { skill: 'mearl', commands: [] },
        };
      }
      if (operation === 'invoke' && data.action === 'page_screenshot') {
        return {
          meta: { format: 'png', width: 1280, height: 720, size: 2048, title: 'Old' },
          data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        };
      }
      if (operation === 'invoke' && data.action === 'tab_open') {
        return { tabId: 20, url: 'https://example.test/new', opened: true };
      }
      if (operation === 'invoke' && data.action === 'page_frames') {
        throw new ExtensionRpcError('PROTOCOL_MISMATCH', 'Update required');
      }
      return {};
    });

    render(<BrowserManager />);
    fireEvent.click(await screen.findByRole('button', { name: 'browserConsoleOpenAria:Chrome' }));

    const tabTrigger = await screen.findByRole('button', {
      name: 'browserConsoleTabLabel',
    });
    expect(tabTrigger).toHaveAttribute('data-selected-tab', '10');

    // Run screenshot and verify image preview auto-expands, and supports manual collapse/expand
    fireEvent.click(screen.getByRole('button', { name: /Screenshot/ }));
    expect(screen.getByRole('button', { name: 'browserConsoleResultExpand' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleRun' }));
    const img = await screen.findByRole('img', { name: 'Old' });
    expect(img).toHaveAttribute('src', expect.stringContaining('data:image/png;base64,'));
    expect(screen.getByText('1280 × 720')).toBeInTheDocument();

    // Manual collapse hides result body while keeping status bar, then re-expand restores it
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleResultCollapse' }));
    expect(screen.queryByRole('img', { name: 'Old' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleResultExpand' }));
    expect(screen.getByRole('img', { name: 'Old' })).toBeInTheDocument();

    // Switching to an unrun action collapses the result panel to the bottom bar
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleTabOpenQuick' }));
    expect(screen.queryByRole('img', { name: 'Old' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'browserConsoleResultExpand' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/URL/), {
      target: { value: 'https://example.test/new' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleRun' }));
    await waitFor(() => {
      expect(tabTrigger).toHaveAttribute('data-selected-tab', '20');
    });

    // PROTOCOL_MISMATCH surfaces friendly host update message
    fireEvent.click(screen.getByRole('button', { name: /List Frames/ }));
    fireEvent.click(screen.getByRole('button', { name: 'browserConsoleRun' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('browserConsoleHostUpdateRequired')).toBeInTheDocument();
  });
});

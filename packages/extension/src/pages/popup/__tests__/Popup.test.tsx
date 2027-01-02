import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolboxPluginTool } from '@mearl/browser-core';
import { Popup } from '../Popup';
import type { ExtensionConfig } from '../../panel/utils/config';
import { cacheToolboxNavigation } from '../toolboxNavigationCache';

const bootstrapConfig: ExtensionConfig = {
  language: 'en',
  sseMonitoringEnabled: true,
  jsonPageAutoFormatEnabled: false,
  agentEnabled: true,
  agentPreventForeground: false,
  agentDedicatedWindow: false,
  agentFloatingButtonEnabled: false,
  globalTranslation: 'none',
  accountsEnabled: false,
  requestCasesEnabled: true,
  requestMetadataEnabled: true,
  requestImportEnabled: true,
  trackingMetadataEnabled: true,
  services: {},
  queryPresets: [],
  seenBuiltinPresetIds: [],
};

const openSidePanel = vi.fn();
const configMocks = vi.hoisted(() => ({
  getConfig: vi.fn(),
}));
const jsonInputMocks = vi.hoisted(() => ({
  useActual: false,
  inputText: '',
  isInitialized: true,
  processInputText: vi.fn(),
  setInputText: vi.fn(),
}));
const undoMocks = vi.hoisted(() => ({
  pushSnapshot: vi.fn(),
}));
const clipboardMocks = vi.hoisted(() => ({
  readClipboardContent: vi.fn(),
}));
const qrDecoderMocks = vi.hoisted(() => ({
  decodeQrCodeFromImage: vi.fn(),
}));
const toastMocks = vi.hoisted(() => ({
  showToast: vi.fn(),
}));
const toolboxMocks = vi.hoisted(() => ({
  list: vi.fn(),
}));

vi.mock('../../../shared/agentSidePanelState', () => ({
  agentSidePanelShortcutLabel: () => 'Shortcut',
}));

vi.mock('../../panel/utils/config', async importOriginal => ({
  ...(await importOriginal<typeof import('../../panel/utils/config')>()),
  getConfig: configMocks.getConfig,
  onConfigChange: vi.fn(() => () => {}),
}));

vi.mock('../../panel/utils/i18n', () => ({
  initI18n: vi.fn(async () => {}),
  getCurrentLanguage: () => 'en',
  t: (key: string) => key,
}));

vi.mock('../hooks/useJsonInput', async importOriginal => {
  const actual = await importOriginal<typeof import('../hooks/useJsonInput')>();
  return {
    useJsonInput: (options: Parameters<typeof actual.useJsonInput>[0]) =>
      jsonInputMocks.useActual
        ? actual.useJsonInput(options)
        : {
            inputText: jsonInputMocks.inputText,
            inputSource: jsonInputMocks.inputText,
            setInputText: jsonInputMocks.setInputText,
            parseError: null,
            isStandalonePage: false,
            isInitialized: jsonInputMocks.isInitialized,
            processInputText: jsonInputMocks.processInputText,
          },
  };
});

vi.mock('../hooks/useUndoHistory', async importOriginal => {
  const actual = await importOriginal<typeof import('../hooks/useUndoHistory')>();
  const { useCallback } = await import('react');
  return {
    useUndoHistory: (options: Parameters<typeof actual.useUndoHistory>[0]) => {
      const history = actual.useUndoHistory(options);
      const pushSnapshot = useCallback(
        (snapshot: unknown) => {
          undoMocks.pushSnapshot(snapshot);
          history.pushSnapshot(snapshot);
        },
        [history.pushSnapshot],
      );
      return { ...history, pushSnapshot };
    },
  };
});

vi.mock('../../panel/utils/clipboard', () => ({
  copySvgImageToClipboard: vi.fn(),
  copyToClipboard: vi.fn(),
  readClipboardContent: clipboardMocks.readClipboardContent,
}));

vi.mock('../../../shared/qrCodeDecoder', () => ({
  decodeQrCodeFromImage: qrDecoderMocks.decodeQrCodeFromImage,
}));

vi.mock('../../panel/utils/toast', () => ({ showToast: toastMocks.showToast }));
vi.mock('../toolboxRequest', () => ({ requestToolbox: toolboxMocks.list }));

vi.mock('../../panel/hooks/useSearchUI', () => ({
  useSearchUI: () => ({
    searchQuery: '',
    setSearchQuery: vi.fn(),
    currentMatchIndex: 0,
    matchNavigationVersion: 0,
    totalMatches: 0,
    setTotalMatches: vi.fn(),
    showSearch: false,
    setShowSearch: vi.fn(),
    searchInputRef: { current: null },
    handleNextMatch: vi.fn(),
    handlePrevMatch: vi.fn(),
    handleClose: vi.fn(),
  }),
}));

vi.mock('../../panel/hooks/useAgentBridgeStatus', () => ({
  useAgentBridgeStatus: () => ({ agentConnected: false }),
}));

vi.mock('../../panel/hooks/useCloudConnectorStatus', () => ({
  useCloudConnectorStatus: () => ({ state: { connected: false } }),
}));

vi.mock('../../panel/components/json-tree/JsonTree', async () => {
  const { createElement } = await vi.importActual<typeof import('react')>('react');
  return {
    JsonTree: ({ data, onInteractionChange }: any) => {
      return createElement(
        'div',
        null,
        createElement('output', { 'data-testid': 'formatter-input' }, data),
        createElement(
          'button',
          { onClick: () => onInteractionChange?.({ type: 'add', path: [] }) },
          'start add item',
        ),
        createElement('button', { onClick: () => onInteractionChange?.(null) }, 'finish add item'),
        createElement(
          'button',
          { onClick: () => onInteractionChange?.({ type: 'edit', path: ['id'] }) },
          'start edit item',
        ),
        createElement('button', { onClick: () => onInteractionChange?.(null) }, 'finish edit item'),
      );
    },
  };
});
vi.mock('../../panel/components/detail/SearchBar', () => ({ SearchBar: () => null }));
vi.mock('../../panel/components/JsonKeyboardHints', () => ({
  JsonKeyboardHints: ({ rightSlot }: { rightSlot?: ReactNode }) => <>{rightSlot ?? null}</>,
}));
vi.mock('../../sidepanel/SidepanelChat', () => ({
  SidepanelChat: ({
    windowId,
    footerAction,
  }: {
    windowId: number | null;
    footerAction?: (flushDraft: () => void) => ReactNode;
  }) => (
    <div>
      <footer>{footerAction?.(() => {})}</footer>
      <div data-window-id={windowId}>agent chat content</div>
    </div>
  ),
}));
vi.mock('../../panel/components/ToastContainer', () => ({ ToastContainer: () => null }));
vi.mock('../../panel/components/SettingsModal', () => ({ SettingsModal: () => null }));
vi.mock('../../panel/components/AgentStatusModal', () => ({
  AgentStatusModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (
    <div data-testid="agent-status-modal" data-open={isOpen}>
      <button type="button" onClick={onClose}>
        close agent modal
      </button>
    </div>
  ),
}));
vi.mock('../../panel/components/header/HeaderWidgetBar', () => ({
  HeaderWidgetBar: () => null,
}));
vi.mock('../../panel/components/header/Banner', () => ({ Banner: () => null }));
vi.mock('../../panel/components/header/QuickSettingsMenu', () => ({
  QuickSettingsMenu: () => null,
}));
vi.mock('../../panel/hooks/useRemoteConfig', () => ({ useRemoteConfig: () => null }));
vi.mock('../components/UrlQueryPresetButton', () => ({ UrlQueryPresetButton: () => null }));
vi.mock('../components/Toolbox', async importOriginal => ({
  ...(await importOriginal<typeof import('../components/Toolbox')>()),
  clearStoredToolboxSelection: () =>
    window.localStorage.removeItem('mearl.popup.toolbox.activeTool'),
  Toolbox: ({
    initialSelectionOverride,
    directEntry,
    onSelectionChange,
    onSelectBuiltIn,
    toolOrder,
    pinnedCount,
    onPinnedCountChange,
    onToolsChange,
    activeDrag,
    onDragStateChange,
    onUnpinTool,
  }: {
    initialSelectionOverride?: { id?: string } | null;
    directEntry?: boolean;
    onSelectionChange?: (toolId: string | null) => void;
    onSelectBuiltIn?: (view: 'chat' | 'rules') => void;
    toolOrder?: string[];
    pinnedCount?: number;
    onPinnedCountChange?: (count: number) => void;
    onToolsChange?: (tools: ToolboxPluginTool[]) => void;
    activeDrag?: { id: string; source: 'header' | 'toolbox' } | null;
    onDragStateChange?: (item: { id: string; source: 'header' | 'toolbox' } | null) => void;
    onUnpinTool?: (id: string, targetGridIndex: number) => void;
  }) => (
    <div
      data-selected-tool={initialSelectionOverride?.id ?? ''}
      data-tool-order={JSON.stringify(toolOrder ?? [])}
      data-pinned-count={pinnedCount ?? ''}
      data-active-drag={activeDrag ? `${activeDrag.source}:${activeDrag.id}` : ''}
      data-initial-selection={
        initialSelectionOverride === undefined
          ? 'stored'
          : initialSelectionOverride === null
            ? 'list'
            : 'direct'
      }
      data-direct-entry={String(Boolean(directEntry))}
    >
      toolbox content
      <button onClick={() => onSelectBuiltIn?.('chat')}>open hidden chat</button>
      <button onClick={() => onSelectBuiltIn?.('rules')}>open hidden rules</button>
      <button onClick={() => onSelectionChange?.('plugin:notebook')}>select-tool</button>
      <button onClick={() => onSelectionChange?.(null)}>back-to-tools</button>
      <button onClick={() => onPinnedCountChange?.(1)}>pin-one-tool</button>
      <button onClick={() => onDragStateChange?.({ id: 'plugin:beta', source: 'toolbox' })}>
        start-toolbox-drag
      </button>
      <button onClick={() => onUnpinTool?.('builtin:chat', 1)}>drop-unpin-chat</button>
      <button onClick={async () => onToolsChange?.((await toolboxMocks.list()).tools)}>
        load-tools
      </button>
    </div>
  ),
}));
vi.mock('../../options/components/RulesEditor', () => ({
  default: ({ onBack, headerActions }: { onBack?: () => void; headerActions?: ReactNode }) => (
    <div>
      request rules content
      {onBack && (
        <button aria-label="toolboxBack" onClick={onBack}>
          back
        </button>
      )}
      {headerActions}
    </div>
  ),
}));

describe('Popup Agent side panel shortcut', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    jsonInputMocks.useActual = false;
    jsonInputMocks.inputText = '';
    jsonInputMocks.isInitialized = true;
    configMocks.getConfig.mockReset().mockResolvedValue({
      language: 'en',
      accountsEnabled: false,
      requestCasesEnabled: true,
      agentEnabled: true,
    });
    openSidePanel.mockReset().mockResolvedValue(undefined);
    chrome.sidePanel = { ...chrome.sidePanel, open: openSidePanel };
    clipboardMocks.readClipboardContent.mockResolvedValue({ text: null, image: null });
    qrDecoderMocks.decodeQrCodeFromImage.mockResolvedValue({
      success: false,
      error: 'not_found',
    });
    toolboxMocks.list.mockReset().mockResolvedValue({ tools: [] });
    chrome.windows = {
      getLastFocused: vi.fn().mockResolvedValue({ id: 17 }),
      create: vi.fn().mockResolvedValue({ id: 18 }),
    } as any;
    chrome.tabs = {
      create: vi.fn().mockResolvedValue({ id: 19 }),
    } as unknown as typeof chrome.tabs;
    chrome.runtime.getURL = vi.fn(
      path => `chrome-extension://extension-id/${path}`,
    ) as typeof chrome.runtime.getURL;
    vi.spyOn(window, 'close').mockImplementation(() => {});
    window.history.replaceState({}, '', '/');
    window.localStorage.clear();
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '3');
  });

  it('does not render the welcome content before the input source is resolved', () => {
    jsonInputMocks.inputText = '{"api":"mtop.devtools.welcome.get"}';
    jsonInputMocks.isInitialized = false;

    render(<Popup />);

    expect(screen.queryByText('start add item')).not.toBeInTheDocument();
  });

  it('keeps formatter tools hidden before the input has been parsed', () => {
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    expect(screen.getByTestId('formatter-tools')).toHaveClass('opacity-0');
    expect(screen.getByTestId('formatter-tools')).not.toHaveClass('opacity-100');
    expect(toastMocks.showToast).not.toHaveBeenCalled();
  });

  it('restores the active page URL once on undo and redoes the clipboard JSON', () => {
    jsonInputMocks.useActual = true;
    const inputText = 'https://example.com/current?a=1';
    const text = '{"copied":true}';
    render(
      <Popup
        bootstrapConfig={bootstrapConfig}
        bootstrapInput={{
          inputText,
          clipboard: { text, parsed: { parsed: { copied: true } } },
          isStandalonePage: false,
        }}
      />,
    );

    expect(screen.getByTestId('formatter-input')).toHaveTextContent(text);
    expect(toastMocks.showToast).toHaveBeenCalledExactlyOnceWith('clipboardAutoPasteNotice');
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    expect(screen.getByTestId('formatter-input')).toHaveTextContent(inputText);
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    expect(screen.getByTestId('formatter-input')).toHaveTextContent(inputText);
    expect(undoMocks.pushSnapshot).toHaveBeenCalledOnce();

    fireEvent.keyDown(document, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('formatter-input')).toHaveTextContent(text);
    expect(toastMocks.showToast).toHaveBeenCalledOnce();
  });

  it('uses a fixed viewport for the Chrome popup to avoid resize feedback', () => {
    const { container } = render(<Popup bootstrapConfig={bootstrapConfig} />);

    expect(container.firstElementChild).toHaveStyle({ width: '680px', height: '560px' });
  });

  it('opens the shared chat and shows the side-panel shortcut only there', async () => {
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    expect(
      screen.queryByRole('button', { name: 'openAgentSidePanelFromPage' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'agentChatTitle' }));
    const shortcut = await screen.findByRole('button', { name: 'openAgentSidePanelFromPage' });
    expect(shortcut).toHaveTextContent('Shortcut agentChatSidePanelLabel');
    expect(shortcut).toHaveAttribute('title', 'openAgentSidePanelFromPage (Shortcut)');
    const chat = await screen.findByText('agent chat content');
    await waitFor(() => expect(chat).toHaveAttribute('data-window-id', '17'));
    fireEvent.keyDown(document, { key: 'v', ctrlKey: true });
    expect(clipboardMocks.readClipboardContent).not.toHaveBeenCalled();
    expect(configMocks.getConfig).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    expect(
      screen.queryByRole('button', { name: 'openAgentSidePanelFromPage' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the side-panel shortcut absent when bootstrapped config disables Agent', () => {
    render(<Popup bootstrapConfig={{ ...bootstrapConfig, agentEnabled: false }} />);

    expect(screen.queryByRole('button', { name: 'agentChatTitle' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'openAgentSidePanelFromPage' }),
    ).not.toBeInTheDocument();
    expect(configMocks.getConfig).not.toHaveBeenCalled();
  });

  it('keeps the Agent modal mounted after its first open so it can finish closing', async () => {
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(screen.getByRole('button', { name: 'agent' }));
    expect(await screen.findByTestId('agent-status-modal')).toHaveAttribute('data-open', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'close agent modal' }));
    expect(screen.getByTestId('agent-status-modal')).toHaveAttribute('data-open', 'false');
  });

  it('decodes a pasted image and displays its QR content', async () => {
    const image = new Blob(['qr'], { type: 'image/png' });
    clipboardMocks.readClipboardContent.mockResolvedValueOnce({ text: null, image });
    qrDecoderMocks.decodeQrCodeFromImage.mockResolvedValueOnce({
      success: true,
      text: 'https://example.com/from-qr',
    });
    render(<Popup />);

    fireEvent.keyDown(document, { key: 'v', ctrlKey: true });

    await waitFor(() =>
      expect(jsonInputMocks.processInputText).toHaveBeenCalledWith('https://example.com/from-qr'),
    );
    expect(qrDecoderMocks.decodeQrCodeFromImage).toHaveBeenCalledWith(image);
    expect(undoMocks.pushSnapshot).toHaveBeenCalledOnce();
    expect(toastMocks.showToast).toHaveBeenCalledWith('qrPasteDetected', 'success');
  });

  it('opens the side panel for the focused normal window before closing the popup', async () => {
    let finishOpening!: () => void;
    openSidePanel.mockReturnValueOnce(
      new Promise<void>(resolve => {
        finishOpening = resolve;
      }),
    );
    render(<Popup />);

    fireEvent.click(await screen.findByRole('button', { name: 'agentChatTitle' }));
    const button = await screen.findByRole('button', { name: 'openAgentSidePanelFromPage' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    expect(chrome.windows.getLastFocused).toHaveBeenCalledWith({ windowTypes: ['normal'] });
    expect(openSidePanel).toHaveBeenCalledWith({ windowId: 17 });
    expect(window.close).not.toHaveBeenCalled();
    await act(async () => finishOpening());
    expect(window.close).toHaveBeenCalledOnce();
  });

  it('keeps the popup open and allows retrying when the side panel fails to open', async () => {
    openSidePanel.mockRejectedValueOnce(new Error('open failed'));
    render(<Popup />);

    fireEvent.click(await screen.findByRole('button', { name: 'agentChatTitle' }));
    const button = await screen.findByRole('button', { name: 'openAgentSidePanelFromPage' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(toastMocks.showToast).toHaveBeenCalledWith('openAgentSidePanelFailed', 'error'),
    );
    expect(window.close).not.toHaveBeenCalled();

    fireEvent.click(button);
    await waitFor(() => expect(window.close).toHaveBeenCalledOnce());
    expect(openSidePanel).toHaveBeenCalledTimes(2);
  });

  it('hides the Agent side-panel shortcut when Agent service is disabled', async () => {
    configMocks.getConfig.mockResolvedValueOnce({
      language: 'en',
      accountsEnabled: false,
      requestCasesEnabled: true,
      agentEnabled: false,
    });
    render(<Popup />);

    await waitFor(() => expect(configMocks.getConfig).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'openAgentSidePanelFromPage' })).toBeNull();
    expect(chrome.windows.getLastFocused).not.toHaveBeenCalled();
  });

  it('temporarily hides the QR code while an item is being added', async () => {
    jsonInputMocks.inputText = 'https://example.com/';
    render(<Popup />);

    expect(await screen.findByRole('img', { name: 'QR Code' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'start add item' }));
    expect(screen.queryByRole('img', { name: 'QR Code' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'finish add item' }));
    expect(await screen.findByRole('img', { name: 'QR Code' })).toBeInTheDocument();
  });

  it('temporarily hides the QR code while an item is being edited', async () => {
    jsonInputMocks.inputText = 'https://example.com/';
    render(<Popup />);

    expect(await screen.findByRole('img', { name: 'QR Code' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'start edit item' }));
    expect(screen.queryByRole('img', { name: 'QR Code' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'finish edit item' }));
    expect(await screen.findByRole('img', { name: 'QR Code' })).toBeInTheDocument();
  });

  it('switches between formatter, browser manager, request rules, and toolbox', async () => {
    toolboxMocks.list.mockResolvedValueOnce({
      tools: [
        {
          id: 'plugin:notebook',
          plugin: 'notebook',
          title: 'Workspace Notes',
          order: 100,
        },
      ],
    });
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '2');
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    expect(screen.queryByRole('button', { name: 'popupToolRules' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));
    fireEvent.click(screen.getByRole('button', { name: 'open hidden rules' }));
    expect(await screen.findByText('request rules content')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('popupToolRules - Mearl'));
    fireEvent.click(screen.getByRole('button', { name: 'toolboxBack' }));

    fireEvent.click(await screen.findByRole('button', { name: 'popupToolToolbox' }));
    expect(screen.getByText('toolbox content')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('popupToolToolbox - Mearl'));

    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    expect(screen.queryByText('request rules content')).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('popupToolFormatter - Mearl'));
  });

  it.each([0, 1, 8])('restores %s header tools and keeps the toolbox entry', async count => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', String(count));
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    expect(Boolean(screen.queryByRole('button', { name: 'popupToolFormatter' }))).toBe(count > 0);
    expect(Boolean(screen.queryByRole('button', { name: 'popupToolRules' }))).toBe(count >= 3);
    expect(screen.getByRole('button', { name: 'popupToolToolbox' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));
    fireEvent.click(await screen.findByRole('button', { name: 'pin-one-tool' }));
    expect(screen.getByRole('button', { name: 'popupToolFormatter' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'popupToolRules' })).toBeNull();
  });

  it.each(['formatter', 'toolbox'])(
    'restores pinned plugin icons and selection before the host responds in %s',
    async view => {
      const tools: ToolboxPluginTool[] = [
        {
          id: 'plugin:notebook',
          plugin: 'notebook',
          title: 'Workspace Notes',
          icon: 'git-branch',
          order: 100,
        },
      ];
      cacheToolboxNavigation(tools);
      window.localStorage.setItem('mearl.popup.activeView', view);
      window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '1');
      window.localStorage.setItem('mearl.popup.toolbox.order', JSON.stringify(['plugin:notebook']));
      window.localStorage.setItem(
        'mearl.popup.toolbox.activeTool',
        JSON.stringify({
          kind: 'plugin',
          id: 'plugin:notebook',
          title: 'Workspace Notes',
          icon: 'git-branch',
        }),
      );
      let resolveList!: (result: { tools: ToolboxPluginTool[] }) => void;
      toolboxMocks.list.mockReturnValue(
        new Promise(resolve => {
          resolveList = resolve;
        }),
      );
      render(<Popup bootstrapConfig={bootstrapConfig} />);

      const pinned = screen.getByRole('button', { name: 'Workspace Notes' });
      const icon = pinned.querySelector('svg');
      expect(icon).toHaveClass('lucide-git-branch');
      expect(pinned).toHaveAttribute('aria-pressed', String(view === 'toolbox'));
      const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
      expect(entry.querySelector('svg')).toHaveClass('lucide-wrench');
      expect(entry).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByRole('button', { name: 'popupToolFormatter' })).toBeNull();

      if (view === 'toolbox') fireEvent.click(screen.getByRole('button', { name: 'load-tools' }));
      await act(async () => resolveList({ tools }));
      expect(pinned.querySelector('svg')).toBe(icon);
      expect(entry.querySelector('svg')).toHaveClass('lucide-wrench');
    },
  );

  it('refreshes cached navigation and removes uninstalled tools after a successful response', async () => {
    cacheToolboxNavigation([
      {
        id: 'plugin:notebook',
        plugin: 'notebook',
        title: 'Workspace Notes',
        icon: 'git-branch',
        order: 100,
      },
    ]);
    window.localStorage.setItem('mearl.popup.toolbox.order', JSON.stringify(['plugin:notebook']));
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    expect(screen.getByRole('button', { name: 'Workspace Notes' })).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Workspace Notes' })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: 'agentChatTitle' })).toBeInTheDocument();
    expect(window.localStorage.getItem('mearl.popup.toolbox.navigation')).toContain('"tools":[]');
  });

  it('keeps cached navigation when the host is temporarily unavailable', async () => {
    cacheToolboxNavigation([
      {
        id: 'plugin:notebook',
        plugin: 'notebook',
        title: 'Workspace Notes',
        icon: 'git-branch',
        order: 100,
      },
    ]);
    window.localStorage.setItem('mearl.popup.toolbox.order', JSON.stringify(['plugin:notebook']));
    toolboxMocks.list.mockRejectedValue(new Error('host unavailable'));
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Workspace Notes' })).toBeInTheDocument();
  });

  it('shows the first three sorted tools in the header and opens a plugin directly', async () => {
    window.localStorage.setItem(
      'mearl.popup.toolbox.order',
      JSON.stringify(['plugin:notebook', 'builtin:formatter', 'builtin:rules']),
    );
    toolboxMocks.list.mockResolvedValue({
      tools: [{ id: 'plugin:notebook', plugin: 'notebook', title: 'Workspace Notes', order: 100 }],
    });
    window.localStorage.setItem(
      'mearl.popup.toolbox.activeTool',
      JSON.stringify({ kind: 'plugin', id: 'plugin:saved', title: 'Saved Tool' }),
    );
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Workspace Notes' }));
    expect(screen.getByText('toolbox content')).toHaveAttribute(
      'data-selected-tool',
      'plugin:notebook',
    );
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-direct-entry', 'true');
    expect(window.localStorage.getItem('mearl.popup.toolbox.activeTool')).toContain('plugin:saved');
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-selected-tool', '');
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-direct-entry', 'false');
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-initial-selection', 'stored');
  });

  it('reorders pinned header tools by drag and drop, persists order, and syncs Toolbox', async () => {
    toolboxMocks.list.mockResolvedValue({
      tools: [
        { id: 'plugin:notebook', plugin: 'notebook', title: 'Workspace Notes', order: 100 },
        { id: 'plugin:extra', plugin: 'extra', title: 'Extra Tool', order: 200 },
      ],
    });
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '3');
    window.localStorage.setItem(
      'mearl.popup.toolbox.order',
      JSON.stringify([
        'builtin:formatter',
        'builtin:chat',
        'builtin:rules',
        'plugin:notebook',
        'plugin:extra',
        'plugin:offline',
      ]),
    );
    const { container } = render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));
    await waitFor(() => expect(toolboxMocks.list).toHaveBeenCalled());
    const formatterBtn = container.querySelector('[data-nav-tool-id="builtin:formatter"]')!;
    const rulesBtn = container.querySelector('[data-nav-tool-id="builtin:rules"]')!;
    vi.spyOn(rulesBtn, 'getBoundingClientRect').mockReturnValue({
      left: 60,
      width: 24,
    } as DOMRect);

    const transfer = { effectAllowed: '', dropEffect: '', setData: vi.fn() };
    fireEvent.dragStart(formatterBtn, { dataTransfer: transfer });
    const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
    Object.assign(dragOverEvent, { dataTransfer: transfer, clientX: 80 });
    fireEvent(rulesBtn, dragOverEvent);
    fireEvent.drop(rulesBtn, { dataTransfer: transfer });
    fireEvent.dragEnd(formatterBtn);

    const navIds = Array.from(container.querySelectorAll('[data-nav-tool-id]')).map(el =>
      el.getAttribute('data-nav-tool-id'),
    );
    expect(navIds).toEqual(['builtin:chat', 'builtin:rules', 'builtin:formatter', 'toolbox']);
    const expectedOrder = [
      'builtin:chat',
      'builtin:rules',
      'builtin:formatter',
      'plugin:notebook',
      'plugin:extra',
      'plugin:offline',
    ];
    expect(JSON.parse(window.localStorage.getItem('mearl.popup.toolbox.order') || '[]')).toEqual(
      expectedOrder,
    );
    expect(screen.getByText('toolbox content')).toHaveAttribute(
      'data-tool-order',
      JSON.stringify(expectedOrder),
    );
  });

  it.each(['saved', 'direct', 'list'])(
    'keeps a pinned plugin distinct from the toolbox when opened via %s',
    async source => {
      window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '6');
      toolboxMocks.list.mockResolvedValue({
        tools: [{ id: 'plugin:notebook', title: 'Workspace Notes', icon: 'git-branch' }],
      });
      if (source === 'saved') {
        window.localStorage.setItem('mearl.popup.activeView', 'toolbox');
        window.localStorage.setItem(
          'mearl.popup.toolbox.activeTool',
          JSON.stringify({ kind: 'plugin', id: 'plugin:notebook', title: 'Workspace Notes' }),
        );
      }
      render(<Popup bootstrapConfig={bootstrapConfig} />);
      if (source === 'saved') fireEvent.click(screen.getByRole('button', { name: 'load-tools' }));
      const pinned = await screen.findByRole('button', { name: 'Workspace Notes' });
      const toolbox = screen.getByRole('button', { name: 'popupToolToolbox' });
      if (source === 'direct') fireEvent.click(pinned);
      if (source === 'list') {
        fireEvent.click(toolbox);
        fireEvent.click(await screen.findByRole('button', { name: 'select-tool' }));
      }
      expect(pinned).toHaveAttribute('aria-pressed', 'true');
      expect(toolbox).toHaveAttribute('aria-pressed', 'false');
      expect(toolbox.querySelector('svg')).toHaveClass('lucide-wrench');
      expect(toolbox).toHaveAttribute('title', 'popupToolToolbox');
      expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1);

      if (source === 'direct') {
        fireEvent.click(toolbox);
        expect(toolbox).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByText('toolbox content')).toHaveAttribute('data-direct-entry', 'false');
        return;
      }
      fireEvent.click(screen.getByRole('button', { name: 'pin-one-tool' }));
      expect(screen.queryByRole('button', { name: 'Workspace Notes' })).toBeNull();
      expect(toolbox.querySelector('svg')).toHaveClass('lucide-git-branch');
      expect(toolbox).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(toolbox);
      expect(toolbox.querySelector('svg')).toHaveClass('lucide-wrench');
      expect(screen.getByText('toolbox content')).toHaveAttribute('data-initial-selection', 'list');
    },
  );

  it('remembers the collapsed tool when switching to pinned plugins and built-in tools', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '2');
    window.localStorage.setItem(
      'mearl.popup.toolbox.order',
      JSON.stringify(['plugin:notes', 'builtin:formatter']),
    );
    toolboxMocks.list.mockResolvedValue({
      tools: [
        { id: 'plugin:notes', title: 'Notes', icon: 'notebook-pen' },
        { id: 'plugin:notebook', title: 'Workspace Notes', icon: 'git-branch' },
      ],
    });
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    const notes = await screen.findByRole('button', { name: 'Notes' });
    const toolbox = screen.getByRole('button', { name: 'popupToolToolbox' });
    fireEvent.click(toolbox);
    fireEvent.click(await screen.findByRole('button', { name: 'select-tool' }));
    window.localStorage.setItem(
      'mearl.popup.toolbox.activeTool',
      JSON.stringify({ kind: 'plugin', id: 'plugin:notebook', title: 'Workspace Notes' }),
    );
    fireEvent.click(notes);
    expect(notes).toHaveAttribute('aria-pressed', 'true');
    expect(toolbox).toHaveAttribute('aria-pressed', 'false');
    expect(toolbox.querySelector('svg')).toHaveClass('lucide-git-branch');
    expect(toolbox).toHaveAttribute('title', 'Workspace Notes');
    fireEvent.click(screen.getByRole('button', { name: 'back-to-tools' }));
    expect(toolbox.querySelector('svg')).toHaveClass('lucide-git-branch');
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-direct-entry', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'select-tool' }));
    expect(toolbox).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-direct-entry', 'false');
    expect(toolbox.querySelector('svg')).toHaveClass('lucide-git-branch');
    fireEvent.click(notes);
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    expect(toolbox.querySelector('svg')).toHaveClass('lucide-git-branch');
    fireEvent.click(toolbox);
    expect(toolbox).toHaveAttribute('aria-pressed', 'true');
    expect(notes).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-initial-selection', 'stored');
    expect(window.localStorage.getItem('mearl.popup.toolbox.activeTool')).toContain(
      'plugin:notebook',
    );
  });

  it('restores the selected toolbox tool after switching to another view', async () => {
    toolboxMocks.list.mockResolvedValue({
      tools: [{ id: 'plugin:notebook', plugin: 'notebook', title: 'Workspace Notes', order: 100 }],
    });
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(await screen.findByRole('button', { name: 'popupToolToolbox' }));
    window.localStorage.setItem(
      'mearl.popup.toolbox.activeTool',
      JSON.stringify({ kind: 'plugin', id: 'plugin:notebook', title: 'Workspace Notes' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));

    expect(screen.getByText('toolbox content')).toHaveAttribute('data-initial-selection', 'stored');
    expect(window.localStorage.getItem('mearl.popup.toolbox.activeTool')).toContain(
      'plugin:notebook',
    );
  });

  it('shows the active tool icon in the toolbox entry and restores the wrench on return', async () => {
    toolboxMocks.list.mockResolvedValue({
      tools: [{ id: 'plugin:notebook', title: 'Workspace Notes', icon: 'git-branch' }],
    });
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(await screen.findByRole('button', { name: 'popupToolToolbox' }));
    await screen.findByText('toolbox content');
    const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
    expect(entry.querySelector('svg')).toHaveClass('lucide-wrench');
    fireEvent.click(screen.getByRole('button', { name: 'select-tool' }));
    await waitFor(() => expect(entry.querySelector('svg')).toHaveClass('lucide-git-branch'));
    expect(entry).toHaveAttribute('title', 'Workspace Notes');
    expect(entry).toHaveClass('bg-bg-primary');
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    expect(entry.querySelector('svg')).toHaveClass('lucide-git-branch');
    expect(entry).not.toHaveClass('bg-bg-primary');
    fireEvent.click(entry);
    expect(entry.querySelector('svg')).toHaveClass('lucide-git-branch');
    fireEvent.click(screen.getByRole('button', { name: 'back-to-tools' }));
    expect(entry.querySelector('svg')).toHaveClass('lucide-wrench');
    expect(entry).toHaveAttribute('title', 'popupToolToolbox');
  });

  it('renders the selected custom SVG in the toolbox entry using the surrounding color', async () => {
    toolboxMocks.list.mockResolvedValue({
      tools: [
        {
          id: 'plugin:notebook',
          title: 'Workspace Notes',
          icon: '<svg fill="currentColor"><path d="M0 0h4v4H0z"/></svg>',
        },
      ],
    });
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(await screen.findByRole('button', { name: 'popupToolToolbox' }));
    fireEvent.click(await screen.findByRole('button', { name: 'select-tool' }));
    const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
    await waitFor(() => expect(entry.querySelector('.bg-current')).toBeInTheDocument());
    expect((entry.querySelector('.bg-current') as HTMLElement).style.maskImage).toContain(
      'data:image/svg+xml,',
    );
  });

  it.each(['formatter', 'toolbox'])(
    'restores the tool icon on the first render in %s while metadata is pending',
    view => {
      window.localStorage.setItem('mearl.popup.activeView', view);
      window.localStorage.setItem(
        'mearl.popup.toolbox.activeTool',
        JSON.stringify({
          kind: 'plugin',
          id: 'plugin:notebook',
          title: 'Workspace Notes',
          icon: 'git-branch',
        }),
      );
      toolboxMocks.list.mockReturnValue(new Promise(() => {}));
      render(<Popup bootstrapConfig={bootstrapConfig} />);
      const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
      expect(entry.querySelector('svg')).toHaveClass('lucide-git-branch');
      expect(entry).toHaveAttribute('title', 'Workspace Notes');
    },
  );

  it('keeps the toolbox entry when no plugin tools are registered', async () => {
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));

    expect(await screen.findByText('toolbox content')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('popupToolToolbox - Mearl'));
  });

  it('ignores an obsolete saved capture view and falls back to formatter', async () => {
    window.localStorage.setItem('mearl.popup.activeView', 'capture');
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    await waitFor(() => expect(document.title).toBe('popupToolFormatter - Mearl'));
  });

  it('shows the toolbox without waiting for the plugin list', () => {
    toolboxMocks.list.mockReturnValue(new Promise(() => {}));

    render(<Popup bootstrapConfig={bootstrapConfig} />);

    expect(screen.getByRole('button', { name: 'popupToolToolbox' })).toBeInTheDocument();
  });

  it('restores an empty toolbox view', async () => {
    window.localStorage.setItem('mearl.popup.activeView', 'toolbox');
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    expect(screen.getByRole('button', { name: 'popupToolToolbox' })).toBeInTheDocument();
    expect(await screen.findByText('toolbox content')).toBeInTheDocument();
    expect(window.localStorage.getItem('mearl.popup.activeView')).toBe('toolbox');
  });

  it.each([null, '{"name":"mearl.welcome","data":"user input"}'])(
    'opens a bookmarkable formatter tab with input source %s',
    async inputSource => {
      jsonInputMocks.useActual = true;
      render(
        <Popup
          bootstrapConfig={bootstrapConfig}
          bootstrapInput={{ inputText: inputSource ?? undefined, isStandalonePage: false }}
        />,
      );

      fireEvent.click(await screen.findByTitle('openInNewTab'));

      await waitFor(() =>
        expect(chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({
          url: 'chrome-extension://extension-id/src/pages/popup/index.html?view=formatter&standalone=1',
          active: true,
        }),
      );
      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        jsonFormatterData: inputSource,
        jsonFormatterExpandedPaths: {},
      });
      expect(window.close).toHaveBeenCalledOnce();
    },
  );

  it('restores the last selected popup mode and lets an explicit URL mode override it', async () => {
    const first = render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(screen.getByRole('button', { name: 'popupToolRules' }));
    expect(window.localStorage.getItem('mearl.popup.activeView')).toBe('rules');
    first.unmount();

    const restored = render(<Popup bootstrapConfig={bootstrapConfig} />);
    expect(await screen.findByText('request rules content')).toBeInTheDocument();
    restored.unmount();

    window.history.replaceState({}, '', '?view=toolbox');
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    expect(await screen.findByText('toolbox content')).toBeInTheDocument();
  });

  it('provides tool navigation for an unpinned built-in: rules', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '1');
    window.localStorage.setItem('mearl.popup.activeView', 'toolbox');
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(await screen.findByRole('button', { name: 'open hidden rules' }));
    await screen.findByText('request rules content');
    expect(screen.getByRole('button', { name: 'toolboxBack' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'toolboxSwitchTool' })).toBeInTheDocument();
    const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
    expect(entry).toHaveAttribute('aria-pressed', 'true');
    expect(entry).toHaveAttribute('title', 'popupToolRules');
    fireEvent.click(screen.getByRole('button', { name: 'openInNewTab' }));
    await waitFor(() =>
      expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: 'chrome-extension://extension-id/src/pages/popup/index.html?view=rules&standalone=1',
        active: true,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'toolboxBack' }));
    await screen.findByText('toolbox content');
    expect(screen.queryByRole('button', { name: 'toolboxBack' })).toBeNull();
    expect(entry.querySelector('svg')).toHaveClass('lucide-wrench');
  });

  it('remembers the unpinned rules tool across formatter navigation', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '1');
    window.localStorage.setItem('mearl.popup.activeView', 'toolbox');
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(await screen.findByRole('button', { name: 'open hidden rules' }));
    await screen.findByText('request rules content');
    const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    expect(entry).toHaveAttribute('title', 'popupToolRules');
    expect(entry).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(entry);
    expect(await screen.findByText('request rules content')).toBeInTheDocument();
    expect(entry).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('toolbox content')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'toolboxBack' }));
    await screen.findByText('toolbox content');
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    fireEvent.click(entry);
    expect(await screen.findByText('toolbox content')).toBeInTheDocument();
    expect(entry.querySelector('svg')).toHaveClass('lucide-wrench');
  });

  it('remembers an initially open unpinned rules tool', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '1');
    window.localStorage.setItem('mearl.popup.activeView', 'rules');
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    await screen.findByText('request rules content');
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));
    expect(await screen.findByText('request rules content')).toBeInTheDocument();
    expect(screen.queryByText('toolbox content')).toBeNull();
  });

  it('preserves the collapsed plugin when a pinned built-in is initially open', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '3');
    window.localStorage.setItem('mearl.popup.activeView', 'rules');
    window.localStorage.setItem(
      'mearl.popup.toolbox.activeTool',
      JSON.stringify({
        kind: 'plugin',
        id: 'plugin:notebook',
        title: 'Workspace Notes',
        icon: 'git-branch',
      }),
    );
    cacheToolboxNavigation([
      {
        id: 'plugin:notebook',
        plugin: 'notebook',
        title: 'Workspace Notes',
        icon: 'git-branch',
        order: 100,
      },
    ]);
    toolboxMocks.list.mockReturnValue(new Promise(() => {}));
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    await screen.findByText('request rules content');
    const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
    expect(entry).toHaveAttribute('title', 'Workspace Notes');
    fireEvent.click(entry);
    expect(await screen.findByText('toolbox content')).toBeInTheDocument();
    expect(entry).toHaveAttribute('title', 'Workspace Notes');
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-initial-selection', 'stored');
  });

  it('opens an unpinned chat from the toolbox and returns to the tool list', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '1');
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));
    fireEvent.click(screen.getByRole('button', { name: 'open hidden chat' }));
    expect(await screen.findByText('agent chat content')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'popupToolToolbox' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'toolboxBack' }));
    expect(screen.getByText('toolbox content')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'openAgentSidePanelFromPage' }),
    ).not.toBeInTheDocument();
  });

  it('remembers an unpinned plugin selected from the built-in tool switcher', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '1');
    window.localStorage.setItem('mearl.popup.activeView', 'toolbox');
    toolboxMocks.list.mockResolvedValue({
      tools: [{ id: 'plugin:notebook', title: 'Workspace Notes', icon: 'git-branch' }],
    });
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(await screen.findByRole('button', { name: 'load-tools' }));
    await waitFor(() =>
      expect(window.localStorage.getItem('mearl.popup.toolbox.navigation')).toContain(
        'plugin:notebook',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'open hidden rules' }));
    await screen.findByText('request rules content');
    fireEvent.keyDown(screen.getByRole('button', { name: 'toolboxSwitchTool' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Workspace Notes' }));
    expect(await screen.findByText('toolbox content')).toHaveAttribute(
      'data-selected-tool',
      'plugin:notebook',
    );
    const entry = screen.getByRole('button', { name: 'popupToolToolbox' });
    expect(entry).toHaveAttribute('title', 'Workspace Notes');
    expect(entry.querySelector('svg')).toHaveClass('lucide-git-branch');
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    fireEvent.click(entry);
    expect(await screen.findByText('toolbox content')).toBeInTheDocument();
    expect(screen.queryByText('request rules content')).toBeNull();
    expect(entry).toHaveAttribute('title', 'Workspace Notes');
  });

  it('switches between unpinned built-ins and returns to the toolbox through its entry', async () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '1');
    window.localStorage.setItem('mearl.popup.activeView', 'toolbox');
    render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(await screen.findByRole('button', { name: 'open hidden chat' }));
    await screen.findByText('agent chat content');
    fireEvent.keyDown(screen.getByRole('button', { name: 'toolboxSwitchTool' }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'popupToolRules' }));
    await screen.findByText('request rules content');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'popupToolToolbox' }));
    expect(await screen.findByText('toolbox content')).toBeInTheDocument();
  });

  it('does not show standalone-page actions in request rules', () => {
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '4');
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    fireEvent.click(screen.getByRole('button', { name: 'popupToolRules' }));
    expect(screen.queryByTitle('openInNewTab')).toBeNull();
  });

  it('restores a pinned plugin tool when reopening the popup without clobbering collapsed toolbox selection', async () => {
    window.localStorage.setItem(
      'mearl.popup.toolbox.order',
      JSON.stringify(['builtin:formatter', 'plugin:browser-manager', 'builtin:rules']),
    );
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '3');
    window.localStorage.setItem(
      'mearl.popup.toolbox.activeTool',
      JSON.stringify({ kind: 'plugin', id: 'plugin:saved', title: 'Saved Tool' }),
    );
    toolboxMocks.list.mockResolvedValue({
      tools: [
        { id: 'plugin:browser-manager', plugin: 'browser-manager', title: 'Browsers', order: 5 },
      ],
    });
    const first = render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Browsers' }));
    expect(window.localStorage.getItem('mearl.popup.activeView')).toBe('toolbox');
    expect(window.localStorage.getItem('mearl.popup.activePinnedPlugin')).toContain(
      'plugin:browser-manager',
    );
    expect(window.localStorage.getItem('mearl.popup.toolbox.activeTool')).toContain('plugin:saved');
    first.unmount();

    render(<Popup bootstrapConfig={bootstrapConfig} />);
    expect(screen.getByText('toolbox content')).toHaveAttribute(
      'data-selected-tool',
      'plugin:browser-manager',
    );
    expect(screen.getByText('toolbox content')).toHaveAttribute('data-direct-entry', 'true');
  });

  it('supports pinning base JSON, pasting new content to diff, swapping, and exiting with Escape', async () => {
    jsonInputMocks.useActual = true;
    clipboardMocks.readClipboardContent.mockResolvedValue({
      text: JSON.stringify({ a: 1, b: 3, added: true }),
    });

    render(
      <Popup
        bootstrapConfig={bootstrapConfig}
        bootstrapInput={{
          inputText: JSON.stringify({ a: 1, b: 2, removed: 'x' }),
          isStandalonePage: false,
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'jsonDiffPinBase' }));
    expect(screen.getByTestId('json-diff-bar')).toBeInTheDocument();
    expect(screen.getByText('jsonDiffWaitingHint')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'jsonDiffPasteCompare' }));
    const diffTree = await screen.findByTestId('json-diff-tree');
    expect(diffTree).toHaveTextContent('b');
    expect(diffTree).toHaveTextContent('added');
    expect(diffTree).toHaveTextContent('removed');
    expect(screen.getByTestId('json-diff-bar')).toHaveTextContent('+1');
    expect(screen.getByTestId('json-diff-bar')).toHaveTextContent('-1');
    expect(screen.getByTestId('json-diff-bar')).toHaveTextContent('jsonDiffModifiedCount');

    fireEvent.click(screen.getByRole('button', { name: 'jsonDiffSwap' }));
    expect(screen.getByTestId('json-diff-tree')).toHaveTextContent('removed');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('json-diff-tree')).toBeNull();
    expect(screen.queryByTestId('json-diff-bar')).toBeNull();
  });

  it('offers one-click diff with previous snapshot after pasting new JSON', async () => {
    jsonInputMocks.useActual = true;
    clipboardMocks.readClipboardContent.mockResolvedValue({
      text: JSON.stringify({ version: 2, unchanged: 'same' }),
    });

    render(
      <Popup
        bootstrapConfig={bootstrapConfig}
        bootstrapInput={{
          inputText: JSON.stringify({ version: 1, unchanged: 'same' }),
          isStandalonePage: false,
        }}
      />,
    );

    expect(screen.queryByRole('button', { name: 'jsonDiffComparePrevious' })).toBeNull();

    fireEvent.keyDown(document, { key: 'v', metaKey: true });
    const compareBtn = await screen.findByRole('button', { name: 'jsonDiffComparePrevious' });
    fireEvent.click(compareBtn);

    const diffTree = await screen.findByTestId('json-diff-tree');
    expect(diffTree).toHaveTextContent('version');
    expect(diffTree).toHaveTextContent('1');
    expect(diffTree).toHaveTextContent('2');
  });

  it('guards D and Escape diff shortcuts to formatter view and keeps Escape single-press after Cmd+F in diff mode', async () => {
    jsonInputMocks.useActual = true;
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '4');

    render(
      <Popup
        bootstrapConfig={bootstrapConfig}
        bootstrapInput={{
          inputText: JSON.stringify({ a: 2 }),
          diffBaseText: JSON.stringify({ a: 1 }),
          isStandalonePage: true,
        }}
      />,
    );

    expect(screen.getByTestId('json-diff-tree')).toBeInTheDocument();

    // Cmd+F should not open hidden search bar during diff comparison, so single Escape exits diff
    fireEvent.keyDown(document, { key: 'f', metaKey: true });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('json-diff-tree')).toBeNull();

    // Switch to rules view and press D: should not trigger diff waiting mode
    fireEvent.click(screen.getByRole('button', { name: 'popupToolRules' }));
    fireEvent.keyDown(document, { key: 'd' });
    fireEvent.click(screen.getByRole('button', { name: 'popupToolFormatter' }));
    expect(screen.queryByTestId('json-diff-bar')).toBeNull();

    // Pressing D in formatter enters waiting diff mode
    fireEvent.keyDown(document, { key: 'd' });
    expect(screen.getByTestId('json-diff-bar')).toBeInTheDocument();
  });

  it('remembers the previous JSON across popup reopens via chrome.storage.session for Diff Previous', async () => {
    jsonInputMocks.useActual = true;
    const sessionData: Record<string, unknown> = {};
    const originalSession = chrome.storage.session;
    Object.defineProperty(chrome.storage, 'session', {
      configurable: true,
      value: {
        get: vi.fn(async (key: string) => ({ [key]: sessionData[key] })),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(sessionData, items);
        }),
      },
    });

    try {
      const first = render(
        <Popup
          bootstrapConfig={bootstrapConfig}
          bootstrapInput={{
            inputText: JSON.stringify({ user: 'alice', count: 1 }),
            isStandalonePage: false,
          }}
        />,
      );
      await waitFor(() => {
        expect(sessionData['mearl.popup.lastJsonSnapshot']).toBe(
          JSON.stringify({ user: 'alice', count: 1 }),
        );
      });
      first.unmount();

      render(
        <Popup
          bootstrapConfig={bootstrapConfig}
          bootstrapInput={{
            inputText: 'https://example.com/page',
            clipboard: {
              text: JSON.stringify({ user: 'alice', count: 2 }),
              parsed: { parsed: { user: 'alice', count: 2 }, format: { id: 'json' } as any },
            },
            isStandalonePage: false,
          }}
        />,
      );

      const compareBtn = await screen.findByRole('button', { name: 'jsonDiffComparePrevious' });
      fireEvent.click(compareBtn);

      const diffTree = await screen.findByTestId('json-diff-tree');
      expect(diffTree).toHaveTextContent('count');
      expect(diffTree).toHaveTextContent('1');
      expect(diffTree).toHaveTextContent('2');
      expect(diffTree).not.toHaveTextContent('protocol');
    } finally {
      Object.defineProperty(chrome.storage, 'session', {
        configurable: true,
        value: originalSession,
      });
    }
  });

  it('wires cross-zone drag to pin to header and unpin to toolbox with toast feedback', async () => {
    window.localStorage.setItem('mearl.popup.activeView', 'toolbox');
    window.localStorage.setItem('mearl.popup.toolbox.pinnedCount', '2');
    const tools: ToolboxPluginTool[] = [
      {
        id: 'plugin:alpha',
        plugin: 'alpha',
        title: 'Alpha Tool',
        description: 'Alpha description',
        displayMode: 'both',
        order: 1,
      },
      {
        id: 'plugin:beta',
        plugin: 'beta',
        title: 'Beta Tool',
        description: 'Beta description',
        displayMode: 'both',
        order: 2,
      },
    ];
    toolboxMocks.list.mockResolvedValue({ tools });

    const { container } = render(<Popup bootstrapConfig={bootstrapConfig} />);
    fireEvent.click(screen.getByRole('button', { name: 'load-tools' }));
    await waitFor(() => {
      expect(container.querySelector('[data-pinned-count="2"]')).toBeInTheDocument();
    });

    const navBtn = (id: string) => container.querySelector(`[data-nav-tool-id="${id}"]`)!;
    const navBar = () => container.querySelector('[data-testid="popup-tool-nav"]')!;
    const pinnedIds = () =>
      [...container.querySelectorAll('[data-nav-tool-id]')]
        .map(el => el.getAttribute('data-nav-tool-id'))
        .filter(id => id !== 'toolbox');

    const makeTransfer = () => ({ effectAllowed: '', dropEffect: '', setData: vi.fn() });
    const fireDragOverAt = (
      element: Element,
      transfer: ReturnType<typeof makeTransfer>,
      clientX: number,
    ) => {
      const event = new Event('dragover', { bubbles: true, cancelable: true });
      Object.assign(event, { dataTransfer: transfer, clientX });
      fireEvent(element, event);
    };

    expect(pinnedIds()).toEqual(['builtin:formatter', 'builtin:chat']);

    // 1. Drag from toolbox to top bar (between formatter and chat)
    vi.spyOn(navBtn('builtin:chat'), 'getBoundingClientRect').mockReturnValue({
      left: 30,
      width: 24,
    } as DOMRect);
    fireEvent.click(screen.getByRole('button', { name: 'start-toolbox-drag' }));
    expect(navBar()).toHaveAttribute('data-drop-ready', 'true');
    const transfer1 = makeTransfer();
    fireDragOverAt(navBtn('builtin:chat'), transfer1, 32);
    expect(navBar()).toHaveAttribute('data-drop-active', 'true');
    fireEvent.drop(navBtn('builtin:chat'), { dataTransfer: transfer1 });

    expect(pinnedIds()).toEqual(['builtin:formatter', 'plugin:beta', 'builtin:chat']);
    expect(window.localStorage.getItem('mearl.popup.toolbox.pinnedCount')).toBe('3');
    expect(toastMocks.showToast).toHaveBeenCalledWith('toolboxPinnedToHeader', 'success');

    // 2. Drag from top bar down to toolbox unpins and updates order + pinnedCount
    const transfer2 = makeTransfer();
    fireEvent.dragStart(navBtn('builtin:chat'), { dataTransfer: transfer2 });
    expect(container.querySelector('[data-active-drag="header:builtin:chat"]')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'drop-unpin-chat' }));

    expect(pinnedIds()).toEqual(['builtin:formatter', 'plugin:beta']);
    expect(window.localStorage.getItem('mearl.popup.toolbox.pinnedCount')).toBe('2');
    expect(toastMocks.showToast).toHaveBeenCalledWith('toolboxUnpinnedFromHeader', 'success');
  });

  it('shows a labeled grant button in the footer for JSON pages and icon-only for regular pages', async () => {
    let granted = false;
    const contains = vi.fn((_query, cb?: (result: boolean) => void) => cb?.(granted));
    const request = vi.fn((_query, cb?: (result: boolean) => void) => {
      granted = true;
      cb?.(true);
    });
    const storedOrigins: Record<string, unknown> = {};
    const query = vi.fn().mockResolvedValue([{ id: 1, url: 'https://www.reddit.com/' }]);
    const chromeObj = (globalThis as unknown as { chrome: Record<string, unknown> }).chrome;
    chromeObj.tabs = {
      ...(chromeObj.tabs as Record<string, unknown>),
      query,
    };
    chromeObj.permissions = {
      contains,
      request,
    };
    chromeObj.storage = {
      ...(chromeObj.storage as Record<string, unknown>),
      sync: {
        get: vi.fn((_keys, cb?: (result: Record<string, unknown>) => void) => cb?.(storedOrigins)),
        set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
          Object.assign(storedOrigins, items);
          cb?.();
        }),
      },
    };

    const { unmount } = render(<Popup bootstrapConfig={bootstrapConfig} />);
    const iconOnlyButton = await screen.findByRole('button', { name: 'hostPermissionGrant' });
    expect(iconOnlyButton).toHaveTextContent('');
    unmount();

    query.mockResolvedValue([{ id: 2, url: 'https://api.example.com/v1/items.json' }]);
    render(<Popup bootstrapConfig={bootstrapConfig} />);

    const labeledButton = await screen.findByRole('button', { name: 'hostPermissionGrant' });
    expect(labeledButton).toHaveTextContent('hostPermissionGrant');
    fireEvent.click(labeledButton);

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        { origins: ['*://*.example.com/*'] },
        expect.any(Function),
      );
      expect(screen.queryByRole('button', { name: 'hostPermissionGrant' })).not.toBeInTheDocument();
      expect(toastMocks.showToast).toHaveBeenCalledWith('hostPermissionGranted', 'success');
    });
  });
});

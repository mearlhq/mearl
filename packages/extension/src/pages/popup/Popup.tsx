import { useExtensionConfig } from '../panel/hooks/useExtensionConfig';
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useCallback,
  lazy,
  Suspense,
  type ComponentProps,
  type ComponentType,
  FC,
} from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Bot,
  Search,
  Copy,
  Check,
  Code2,
  Download,
  Braces,
  ClipboardPaste,
  GitCompareArrows,
  Wrench,
  Maximize2,
  QrCode,
  Cloud,
  ShieldAlert,
  X,
} from 'lucide-react';
import { JsonTree, type JsonTreeInteraction } from '../panel/components/json-tree/JsonTree';
import { JsonDiffTree } from '../panel/components/json-tree/JsonDiffTree';
import { computeJsonDiff, hasDiffChanges } from '../panel/utils/jsonDiff';
import { SearchBar } from '../panel/components/detail/SearchBar';
import { JsonKeyboardHints } from '../panel/components/JsonKeyboardHints';
import { ToastContainer } from '../panel/components/ToastContainer';
import { HeaderWidgetBar } from '../panel/components/header/HeaderWidgetBar';
import { Banner } from '../panel/components/header/Banner';
import { QuickSettingsMenu } from '../panel/components/header/QuickSettingsMenu';
import { PermissionDialog } from './components/PermissionDialog';
import { PresetInstallDialog } from './components/PresetInstallDialog';
import { UrlQueryPresetButton } from './components/UrlQueryPresetButton';
import {
  Toolbox,
  readStoredToolboxSelection,
  type BootstrapToolboxTool,
} from './components/Toolbox';
import { requestToolbox } from './toolboxRequest';
import { mergeToolboxTools, readInstalledHostedTools } from '../../shared/hostedToolbox';
import { formatJsonLossless, parseJsonLossless } from '../json-viewer/parseJsonLossless';
import type { ToolboxPluginTool } from '@mearl/browser-core';
import { cacheToolboxNavigation, readToolboxNavigationCache } from './toolboxNavigationCache';
import {
  markToolboxToolRead,
  readToolboxUnreadState,
  syncToolboxUnreadTools,
} from './toolboxUnreadBadge';
import { localizeToolboxMetadata } from '../../shared/toolboxLocale';
import { GlobeCheck, ToolboxIcon } from '../../shared/toolboxIcons';
import { ToolSwitcher } from './components/ToolSwitcher';
import {
  pinToolInOrder,
  readPinnedToolCount,
  readToolOrder,
  reorderToolIds,
  sortToolsByOrder,
  unpinToolInOrder,
  writePinnedToolCount,
  writeToolOrder,
  type ToolboxDragItem,
} from './toolboxOrder';
import { ToolNavigationBar } from './components/ToolNavigationBar';
import { togglePresetInQuery, type UrlQueryPreset } from '../panel/utils/urlQueryPresets';
import { useSearchUI } from '../panel/hooks/useSearchUI';
import { useJsonInput, type JsonInputSnapshot } from './hooks/useJsonInput';
import { usePopupHostPermission } from '../panel/hooks/useHostPermissionPrompt';
import { useUndoHistory } from './hooks/useUndoHistory';
import { useAgentBridgeStatus } from '../panel/hooks/useAgentBridgeStatus';
import { useCloudConnectorStatus } from '../panel/hooks/useCloudConnectorStatus';
import { useRemoteConfig } from '../panel/hooks/useRemoteConfig';
import { t, initI18n } from '../panel/utils/i18n';
import type { ExtensionConfig } from '../panel/utils/config';
import {
  copySvgImageToClipboard,
  copyToClipboard,
  readClipboardContent,
} from '../panel/utils/clipboard';
import {
  setValueByPathInParsedData,
  serializeWithFormat,
  tryParseJsonString,
} from '../panel/utils/helpers';
import { generateQrCodeSvgMarkup } from '../panel/utils/qrCode';
import { showToast } from '../panel/utils/toast';
import { MEARL_DOC_URL } from '../../shared/constants';
import { AgentSidePanelShortcut } from '../sidepanel/components/AgentSidePanelShortcut';
import { openExtensionTab } from '../../shared/extensionTab';
import { setExtensionPageTitle } from '../../shared/pageTitle';
import { clsx } from 'clsx';

const SettingsModal = lazy(() =>
  import('../panel/components/SettingsModal').then(module => ({
    default: module.SettingsModal,
  })),
);

const AgentStatusModal = lazy(() =>
  import('../panel/components/AgentStatusModal').then(module => ({
    default: module.AgentStatusModal,
  })),
);

type RulesEditorComponent = ComponentType<
  ComponentProps<typeof import('../options/components/RulesEditor').default>
>;
type AgentChatComponent = ComponentType<
  ComponentProps<typeof import('../sidepanel/SidepanelChat').SidepanelChat>
>;

let loadedRulesEditor: RulesEditorComponent | null = null;
const loadRulesEditor = () => import('../options/components/RulesEditor');
export const preloadRulesEditor = () =>
  loadRulesEditor().then(module => {
    loadedRulesEditor = module.default;
  });
const LazyRulesEditor = lazy(loadRulesEditor);

let loadedAgentChat: AgentChatComponent | null = null;
const loadAgentChat = () =>
  import('../sidepanel/SidepanelChat').then(module => ({
    default: module.SidepanelChat,
  }));
export const preloadAgentChat = () =>
  loadAgentChat().then(module => {
    loadedAgentChat = module.default;
  });
const LazyAgentChat = lazy(loadAgentChat);

interface PopupProps {
  isSidePanel?: boolean;
  bootstrapConfig?: ExtensionConfig;
  bootstrapInput?: JsonInputSnapshot;
  bootstrapToolboxTool?: BootstrapToolboxTool;
}

type PopupView = 'formatter' | 'chat' | 'rules' | 'toolbox';
const POPUP_VIEW_STORAGE_KEY = 'mearl.popup.activeView';
const POPUP_PINNED_PLUGIN_STORAGE_KEY = 'mearl.popup.activePinnedPlugin';
const POPUP_LAST_JSON_SESSION_KEY = 'mearl.popup.lastJsonSnapshot';
const MAX_SESSION_JSON_LENGTH = 256 * 1024;

type StoredPinnedPlugin = { kind: 'plugin'; id: string; title: string };

function readStoredPinnedPlugin(): StoredPinnedPlugin | null {
  try {
    const raw = window.localStorage.getItem(POPUP_PINNED_PLUGIN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      (parsed as Record<string, unknown>).kind === 'plugin' &&
      typeof (parsed as Record<string, unknown>).id === 'string' &&
      typeof (parsed as Record<string, unknown>).title === 'string'
    ) {
      return parsed as StoredPinnedPlugin;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredPinnedPlugin(plugin: StoredPinnedPlugin | null): void {
  try {
    if (plugin) {
      window.localStorage.setItem(POPUP_PINNED_PLUGIN_STORAGE_KEY, JSON.stringify(plugin));
    } else {
      window.localStorage.removeItem(POPUP_PINNED_PLUGIN_STORAGE_KEY);
    }
  } catch {
    // 存储不可用时仅维持当前 Popup 内的选择。
  }
}

function isPopupView(value: string | null): value is PopupView {
  return value === 'formatter' || value === 'chat' || value === 'rules' || value === 'toolbox';
}

function popupViewTitle(view: PopupView): string {
  switch (view) {
    case 'chat':
      return t('agentChatTitle');
    case 'rules':
      return t('popupToolRules');
    case 'toolbox':
      return t('popupToolToolbox');
    default:
      return t('popupToolFormatter');
  }
}

function isToolboxBuiltInView(view: PopupView): boolean {
  return view === 'chat' || view === 'rules';
}

export function initialPopupView(isSidePanel: boolean): PopupView {
  if (isSidePanel) return 'formatter';
  const requestedView = new URLSearchParams(window.location.search).get('view');
  if (isPopupView(requestedView)) return requestedView;
  try {
    const storedView = window.localStorage.getItem(POPUP_VIEW_STORAGE_KEY);
    return isPopupView(storedView) ? storedView : 'formatter';
  } catch {
    return 'formatter';
  }
}

export function initialToolboxPluginId(isSidePanel: boolean): string | null {
  if (initialPopupView(isSidePanel) !== 'toolbox') return null;
  return readStoredPinnedPlugin()?.id ?? readStoredToolboxSelection()?.id ?? null;
}

export const Popup: FC<PopupProps> = ({
  isSidePanel = false,
  bootstrapConfig,
  bootstrapInput,
  bootstrapToolboxTool,
}) => {
  const remoteConfig = useRemoteConfig();
  const containerRef = useRef<HTMLDivElement>(null);
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>(
    bootstrapInput?.expandedPaths ?? {},
  );
  const [copied, setCopied] = useState<boolean>(false);
  const [qrCodeCopied, setQrCodeCopied] = useState<boolean>(false);
  const [config, configLoaded] = useExtensionConfig(bootstrapConfig);
  const agentEnabled = configLoaded && config.agentEnabled;
  const [pluginTools, setPluginTools] = useState(readToolboxNavigationCache);
  const [unreadToolIds, setUnreadToolIds] = useState<string[]>(
    () => readToolboxUnreadState()?.unreadIds ?? [],
  );
  const [toolOrder, setToolOrder] = useState(readToolOrder);
  const [pinnedCount, setPinnedCount] = useState(readPinnedToolCount);
  const [activeToolDrag, setActiveToolDrag] = useState<ToolboxDragItem | null>(null);
  const [toolboxKey, setToolboxKey] = useState(0);
  const [initialToolboxSelection] = useState(readStoredToolboxSelection);
  const [initialPinnedPlugin] = useState(() =>
    initialPopupView(isSidePanel) === 'toolbox' ? readStoredPinnedPlugin() : null,
  );
  const [selectedToolboxId, setSelectedToolboxId] = useState<string | null>(
    () => initialPinnedPlugin?.id ?? initialToolboxSelection?.id ?? null,
  );
  const [toolboxSelectionOverride, setToolboxSelectionOverride] = useState<
    | {
        kind: 'plugin';
        id: string;
        title: string;
      }
    | null
    | undefined
  >(() => initialPinnedPlugin ?? undefined);
  const handleToolboxSelectionChange = useCallback(
    (toolId: string | null) => {
      setSelectedToolboxId(toolId);
      if (toolboxSelectionOverride?.kind !== 'plugin') {
        setToolboxEntryId(toolId);
      } else if (toolId === null) {
        writeStoredPinnedPlugin(null);
      } else if (toolId !== toolboxSelectionOverride.id) {
        setToolboxEntryId(toolId);
        setToolboxSelectionOverride(undefined);
        writeStoredPinnedPlugin(null);
      }
    },
    [toolboxSelectionOverride],
  );
  const isJsonPageEmbed = new URLSearchParams(window.location.search).get('mode') === 'json-page';
  const [jsonPageSourceUrl, setJsonPageSourceUrl] = useState('');
  const [activeView, setActiveView] = useState<PopupView>(() =>
    isJsonPageEmbed ? 'formatter' : initialPopupView(isSidePanel),
  );
  const [toolboxEntryId, setToolboxEntryId] = useState<string | null>(
    () => initialToolboxSelection?.id ?? null,
  );
  const initialViewRef = useRef(activeView);
  const bootstrapToolboxToolRef = useRef(bootstrapToolboxTool);
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [showAgentModal, setShowAgentModal] = useState<boolean>(false);
  const [hasOpenedAgentModal, setHasOpenedAgentModal] = useState<boolean>(false);
  const loadedLanguageRef = useRef(bootstrapConfig?.language);
  const [i18nReady, setI18nReady] = useState<boolean>(bootstrapConfig !== undefined);
  const [qrCodeManualOverride, setQrCodeManualOverride] = useState<boolean | null>(null);
  const [jsonTreeInteraction, setJsonTreeInteraction] = useState<JsonTreeInteraction | null>(null);
  const [sidePanelWindowId, setSidePanelWindowId] = useState<number | null>(null);
  const [i18nRevision, forceUpdate] = useState({});
  const [diffMode, setDiffMode] = useState<
    | { phase: 'idle' }
    | { phase: 'waiting'; baseText: string }
    | { phase: 'comparing'; baseText: string }
  >(() =>
    bootstrapInput?.diffBaseText
      ? { phase: 'comparing', baseText: bootstrapInput.diffBaseText }
      : { phase: 'idle' },
  );
  const [diffOnlyChanges, setDiffOnlyChanges] = useState<boolean>(true);
  const [previousInputText, setPreviousInputText] = useState<string | null>(() => {
    const candidate = bootstrapInput?.previousInputText;
    const current = bootstrapInput?.clipboard?.text ?? bootstrapInput?.inputText;
    if (!candidate || !current || candidate === current) return null;
    const parsed = bootstrapInput?.clipboard?.parsed ?? tryParseJsonString(current);
    if (!parsed.parsed || parsed.format?.id === 'url') return null;
    return candidate;
  });
  const enterNavigateRef = useRef<{
    isUrlFormat: boolean;
    urlForQRCode: string;
    showSearch: boolean;
  }>({ isUrlFormat: false, urlForQRCode: '', showSearch: false });

  const {
    inputText,
    inputSource,
    setInputText,
    parseError,
    isStandalonePage,
    isInitialized: isInputInitialized,
    autoPasteUndoInput,
    parsedClipboardInput,
    processInputText,
  } = useJsonInput({
    enableAutoLoad: activeView === 'formatter' && !isJsonPageEmbed,
    initialInput: bootstrapInput,
    onExpandedPathsRestore: setExpandedPaths,
  });

  useEffect(() => {
    if (!isJsonPageEmbed) return;
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const message = event.data as { type?: string; raw?: unknown; url?: unknown } | undefined;
      if (message?.type === 'mearl-json-viewer-data' && typeof message.raw === 'string') {
        setInputText(message.raw);
        if (typeof message.url === 'string') setJsonPageSourceUrl(message.url);
      }
    };
    window.addEventListener('message', handleMessage);
    window.parent.postMessage({ type: 'mearl-json-viewer-ready' }, '*');
    return () => window.removeEventListener('message', handleMessage);
  }, [isJsonPageEmbed, setInputText]);

  const topLevelParsed = useMemo(() => {
    if ((!isInputInitialized && !isJsonPageEmbed) || !inputText) return undefined;
    if (isJsonPageEmbed) {
      try {
        return { parsed: parseJsonLossless(inputText) };
      } catch {
        // Fallback to general parser when user edits or pastes non-JSON content.
      }
    }
    return parsedClipboardInput ?? tryParseJsonString(inputText);
  }, [inputText, isInputInitialized, isJsonPageEmbed, parsedClipboardInput]);
  const parsedData = topLevelParsed?.parsed ?? null;
  const inputFormat =
    topLevelParsed && 'format' in topLevelParsed ? topLevelParsed.format : undefined;
  const inputPrefix =
    topLevelParsed && 'prefix' in topLevelParsed ? topLevelParsed.prefix : undefined;
  const isStandaloneRoute = new URLSearchParams(window.location.search).get('standalone') === '1';
  const chatAvailable =
    agentEnabled && !isSidePanel && !isStandalonePage && !isStandaloneRoute && !isJsonPageEmbed;
  const {
    currentHost: activeTabHost,
    isJsonPage: isActiveTabJsonPage,
    needsPermission: needsActiveTabHostPermission,
    granting: grantingActiveTabHostPermission,
    grantCurrentHostPermission: grantActiveTabHostPermission,
  } = usePopupHostPermission(!isStandalonePage && !isStandaloneRoute && !isJsonPageEmbed);

  // 撤销和重做同时恢复输入文本和展开状态。
  const { pushSnapshot, undo, redo } = useUndoHistory<{
    inputText: string | null;
    expandedPaths: Record<string, boolean>;
  }>({
    onRestore: snapshot => {
      setInputText(snapshot.inputText);
      setExpandedPaths(snapshot.expandedPaths);
    },
  });

  // 通过 ref 保存最新状态，便于在压栈/撤销时拿到快照而不依赖闭包
  const snapshotRef = useRef({ inputText: inputSource, expandedPaths });
  snapshotRef.current = { inputText: inputSource, expandedPaths };
  const inputTextRef = useRef(inputText);
  inputTextRef.current = inputText;
  const diffModeRef = useRef(diffMode);
  diffModeRef.current = diffMode;
  const canStartDiffRef = useRef(false);
  canStartDiffRef.current =
    activeView === 'formatter' &&
    isInputInitialized &&
    Boolean(parsedData) &&
    !showSettingsModal &&
    !showAgentModal;
  const modalOpenRef = useRef(false);
  modalOpenRef.current = showSettingsModal || showAgentModal;

  const recordSnapshot = () => {
    pushSnapshot({ ...snapshotRef.current });
    if (inputTextRef.current) {
      setPreviousInputText(inputTextRef.current);
    }
  };

  const autoPasteRecorded = useRef(false);
  useLayoutEffect(() => {
    if (autoPasteUndoInput === undefined || autoPasteRecorded.current) return;
    autoPasteRecorded.current = true;
    pushSnapshot({ inputText: autoPasteUndoInput, expandedPaths: {} });
    if (autoPasteUndoInput) {
      const undoFormat = tryParseJsonString(autoPasteUndoInput).format?.id;
      const currentIsUrl = inputFormat?.id === 'url';
      const undoIsUrl = undoFormat === 'url';
      // 避免打开 Popup 自动载入剪贴板 JSON 时，把浏览器地址栏 URL 当作「对比上一份」的基准
      if (currentIsUrl === undoIsUrl) {
        setPreviousInputText(autoPasteUndoInput);
      }
    }
  }, [autoPasteUndoInput, inputFormat?.id, pushSnapshot]);

  // 跨 Popup 重开记住上一份有效 JSON（仅会话内存，关闭浏览器自动清空）
  const sessionJsonLoadedRef = useRef(previousInputText !== null);
  useEffect(() => {
    if (!isInputInitialized || !inputSource || !parsedData || inputFormat?.id === 'url') return;
    const sessionStorage = chrome.storage?.session;
    if (!sessionStorage?.get || !sessionStorage?.set) return;

    const currentSnapshot = inputSource;
    let disposed = false;

    const syncSessionSnapshot = async () => {
      try {
        if (!sessionJsonLoadedRef.current) {
          sessionJsonLoadedRef.current = true;
          const stored = await sessionStorage.get(POPUP_LAST_JSON_SESSION_KEY);
          if (disposed) return;
          const lastJson = stored?.[POPUP_LAST_JSON_SESSION_KEY];
          if (typeof lastJson === 'string' && lastJson && lastJson !== currentSnapshot) {
            setPreviousInputText(prev => prev ?? lastJson);
          }
        }
        if (currentSnapshot.length <= MAX_SESSION_JSON_LENGTH) {
          await sessionStorage.set({ [POPUP_LAST_JSON_SESSION_KEY]: currentSnapshot });
        }
      } catch {
        // 会话存储不可用时静默降级为当前 Popup 内存态
      }
    };

    void syncSessionSnapshot();
    return () => {
      disposed = true;
    };
  }, [inputFormat?.id, inputSource, isInputInitialized, parsedData]);

  const autoPasteNotified = useRef(false);
  useEffect(() => {
    if (!i18nReady || activeView !== 'formatter' || autoPasteUndoInput === undefined) return;
    if (autoPasteNotified.current) return;
    autoPasteNotified.current = true;
    showToast(t('clipboardAutoPasteNotice'));
  }, [activeView, autoPasteUndoInput, i18nReady]);

  useEffect(() => {
    if (!configLoaded || loadedLanguageRef.current === config.language) return;
    let disposed = false;
    void initI18n(config.language).then(() => {
      if (disposed) return;
      loadedLanguageRef.current = config.language;
      setI18nReady(true);
      forceUpdate({});
    });
    return () => {
      disposed = true;
    };
  }, [config.language, configLoaded]);

  useEffect(() => {
    if (!i18nReady) return;
    setExtensionPageTitle(popupViewTitle(activeView));
  }, [activeView, i18nReady, i18nRevision]);

  const handleToolboxToolsChange = useCallback(
    (tools: ToolboxPluginTool[], options?: { nativeHostAvailable?: boolean }) => {
      setPluginTools(tools);
      cacheToolboxNavigation(tools);
      setUnreadToolIds(
        syncToolboxUnreadTools(
          tools.map(tool => tool.id),
          { pruneMissing: options?.nativeHostAvailable !== false },
        ),
      );
    },
    [],
  );

  const handleMarkToolboxToolRead = useCallback((toolId: string) => {
    setUnreadToolIds(markToolboxToolRead(toolId));
  }, []);

  useEffect(() => {
    if (isSidePanel || initialViewRef.current === 'toolbox') return;

    let active = true;
    const refreshAvailability = async () => {
      const hostedTools = await readInstalledHostedTools();
      try {
        const result = await requestToolbox('toolbox_tools_list');
        if (active) {
          handleToolboxToolsChange(
            mergeToolboxTools(result.tools, hostedTools, { nativeHostAvailable: true }),
            { nativeHostAvailable: true },
          );
        }
      } catch {
        if (active && hostedTools.length > 0) {
          handleToolboxToolsChange(
            mergeToolboxTools([], hostedTools, { nativeHostAvailable: false }),
            { nativeHostAvailable: false },
          );
        }
      }
    };
    void refreshAvailability();
    return () => {
      active = false;
    };
  }, [isSidePanel, handleToolboxToolsChange]);

  useEffect(() => {
    if (!chatAvailable || activeView !== 'chat') {
      setSidePanelWindowId(null);
      return;
    }

    let active = true;
    chrome.windows
      .getLastFocused({ windowTypes: ['normal'] })
      .then(window => {
        if (active) setSidePanelWindowId(typeof window.id === 'number' ? window.id : null);
      })
      .catch(() => {
        if (!active) return;
        setSidePanelWindowId(null);
      });

    return () => {
      active = false;
    };
  }, [chatAvailable, activeView]);

  const {
    searchQuery,
    setSearchQuery,
    currentMatchIndex,
    matchNavigationVersion,
    totalMatches,
    setTotalMatches,
    showSearch,
    setShowSearch,
    searchInputRef,
    handleNextMatch,
    handlePrevMatch,
    handleClose,
  } = useSearchUI(containerRef, {
    bindCtrlF: activeView === 'formatter' && diffMode.phase !== 'comparing',
  });

  // Agent 连接状态
  const { agentConnected } = useAgentBridgeStatus({
    tabId: null,
    configReady: i18nReady,
    agentEnabled,
  });

  // 云端连接器状态：用于在 agent 徽标上展示云图标
  const { state: cloudConnectorState } = useCloudConnectorStatus(agentEnabled);

  // 快捷键支持（粘贴 / URL 回车跳转）
  useEffect(() => {
    if (activeView === 'chat') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // 检查是否在可编辑元素中，如果是则不拦截
      const target = e.target as HTMLElement;
      const isEditable =
        target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';

      if ((e.ctrlKey || e.metaKey) && e.key === 'v' && !isEditable) {
        e.preventDefault();
        handlePaste();
      }

      // Cmd/Ctrl + Z 撤销 / Cmd/Ctrl + Shift + Z 重做（仅在非输入场景生效，避免与系统原生撤销冲突）
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && !isEditable) {
        e.preventDefault();
        if (e.shiftKey) {
          redo({ ...snapshotRef.current });
        } else {
          undo({ ...snapshotRef.current });
        }
      }

      // Esc 退出 Diff 模式（仅在 formatter 视图、非编辑态、非搜索态、无弹窗）
      if (
        activeView === 'formatter' &&
        e.key === 'Escape' &&
        !isEditable &&
        !modalOpenRef.current &&
        !enterNavigateRef.current.showSearch &&
        diffModeRef.current.phase !== 'idle'
      ) {
        e.preventDefault();
        setDiffMode({ phase: 'idle' });
        return;
      }

      // D 键快速将当前内容设为 Diff 基准（仅在 formatter 视图、非编辑态、非搜索态、无修饰键）
      if (
        activeView === 'formatter' &&
        (e.key === 'd' || e.key === 'D') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isEditable &&
        !enterNavigateRef.current.showSearch &&
        diffModeRef.current.phase === 'idle' &&
        canStartDiffRef.current &&
        inputTextRef.current
      ) {
        e.preventDefault();
        setDiffMode({ phase: 'waiting', baseText: inputTextRef.current });
        return;
      }

      // URL 格式时按 Enter 跳转（仅在 formatter 视图、非编辑态、非搜索态）
      const nav = enterNavigateRef.current;
      if (
        activeView === 'formatter' &&
        e.key === 'Enter' &&
        !isEditable &&
        !modalOpenRef.current &&
        nav.isUrlFormat &&
        nav.urlForQRCode &&
        !nav.showSearch &&
        diffModeRef.current.phase === 'idle'
      ) {
        e.preventDefault();
        handleEnterNavigate();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [activeView]);

  const handleToggleExpand = (paths: Record<string, boolean>) => {
    setExpandedPaths(prev => ({
      ...prev,
      ...paths,
    }));
  };

  const handleValueChange = (path: string[], newValue: any) => {
    if (!parsedData) return;

    const updatedData = setValueByPathInParsedData(parsedData, parsedData, path, newValue);

    // 改变前记录快照，用于撤销
    recordSnapshot();

    // 顶层替换且新值已是字符串（如 raw 模式编辑 URL），直接作为输入文本
    if (path.length === 0 && typeof updatedData === 'string') {
      setInputText(updatedData);
      if (diffModeRef.current.phase === 'waiting') {
        setDiffMode({ phase: 'comparing', baseText: diffModeRef.current.baseText });
      }
      return;
    }

    // 使用 serialize 方法自动选择正确的序列化格式
    setInputText(serialize(updatedData));
    if (diffModeRef.current.phase === 'waiting') {
      setDiffMode({ phase: 'comparing', baseText: diffModeRef.current.baseText });
    }
  };

  const handleCopy = () => {
    let content: string | null;
    if (isJsonPageEmbed && inputText) {
      try {
        content = formatJsonLossless(inputText);
      } catch {
        content = parsedData ? serialize(parsedData) : inputText;
      }
    } else {
      content = parsedData ? serialize(parsedData) : inputText;
    }

    if (content) {
      copyToClipboard(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownloadJsonPage = () => {
    if (!inputText) return;
    let content = inputText;
    try {
      content = formatJsonLossless(inputText);
    } catch {
      if (parsedData) content = serialize(parsedData);
    }
    let fileName = 'data.json';
    try {
      const seg = new URL(jsonPageSourceUrl).pathname.split('/').filter(Boolean).pop() ?? 'data';
      const clean = seg.replace(/[^a-zA-Z0-9._-]/g, '_');
      fileName = clean.endsWith('.json') ? clean : `${clean}.json`;
    } catch {
      // Keep default filename.
    }
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(objectUrl);
    showToast(t('jsonViewerDownloaded'), 'success');
  };

  const handleToggleJsonPageRaw = () => {
    window.parent.postMessage({ type: 'mearl-json-viewer-toggle-raw', rawMode: true }, '*');
  };

  const handlePaste = async (notifyWhenEmpty = false) => {
    const { text, image } = await readClipboardContent();
    if (text?.trim()) {
      recordSnapshot();
      processInputText(text);
      if (diffModeRef.current.phase === 'waiting') {
        setDiffMode({ phase: 'comparing', baseText: diffModeRef.current.baseText });
      }
      return;
    }
    if (!image) {
      if (notifyWhenEmpty) {
        showToast(t('jsonDiffClipboardEmpty'), 'info');
      }
      return;
    }

    const { decodeQrCodeFromImage } = await import('../../shared/qrCodeDecoder');
    const result = await decodeQrCodeFromImage(image);
    if (result.success) {
      recordSnapshot();
      processInputText(result.text);
      if (diffModeRef.current.phase === 'waiting') {
        setDiffMode({ phase: 'comparing', baseText: diffModeRef.current.baseText });
      }
      showToast(t('qrPasteDetected'), 'success');
      return;
    }
    if (result.error === 'not_found') {
      showToast(t('qrPasteNotFound'), 'info');
      return;
    }
    showToast(t('qrPasteFailed'), 'error');
  };

  const handlePinDiffBase = () => {
    if (!inputText) return;
    setShowSearch(false);
    setDiffMode({ phase: 'waiting', baseText: inputText });
  };

  const handleComparePrevious = () => {
    if (!previousInputText || !inputText) return;
    setShowSearch(false);
    setDiffMode({ phase: 'comparing', baseText: previousInputText });
  };

  const handleSwapDiff = () => {
    if (diffMode.phase !== 'comparing') return;
    const currentText = inputText;
    const nextInput = diffMode.baseText;
    recordSnapshot();
    setInputText(nextInput);
    setDiffMode({ phase: 'comparing', baseText: currentText });
  };

  const handleOpenInTab = async () => {
    const payload: Record<string, unknown> = {
      jsonFormatterData: inputSource,
      jsonFormatterExpandedPaths: expandedPaths,
    };
    if (diffMode.phase === 'comparing') {
      payload.jsonFormatterDiffBase = diffMode.baseText;
    } else {
      await chrome.storage.local.remove('jsonFormatterDiffBase');
    }
    await chrome.storage.local.set(payload);

    const popupUrl = chrome.runtime.getURL(
      'src/pages/popup/index.html?view=formatter&standalone=1',
    );
    await openExtensionTab(popupUrl);
    window.close();
  };

  const handleEnterNavigate = () => {
    const nav = enterNavigateRef.current;
    if (nav.isUrlFormat && nav.urlForQRCode && !nav.showSearch) {
      chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
        if (tab?.id) {
          chrome.tabs.update(tab.id, { url: nav.urlForQRCode });
          window.close();
        }
      });
    }
  };

  const handleToggleQueryPreset = (preset: UrlQueryPreset) => {
    if (!parsedData) return;
    const currentQuery = typeof parsedData.query === 'string' ? parsedData.query : '';
    const nextQuery = togglePresetInQuery(currentQuery, preset);

    // 切换前记录快照，用于撤销
    recordSnapshot();

    const updated = { ...parsedData };
    if (nextQuery) updated.query = nextQuery;
    else delete updated.query;
    setInputText(serialize(updated));
    if (diffModeRef.current.phase === 'waiting') {
      setDiffMode({ phase: 'comparing', baseText: diffModeRef.current.baseText });
    }
  };

  const handleOpenAgentSidePanel = async () => {
    if (sidePanelWindowId === null) return;

    try {
      await chrome.sidePanel.open({ windowId: sidePanelWindowId });
      window.close();
    } catch {
      showToast(t('openAgentSidePanelFailed'), 'error');
    }
  };

  useEffect(() => {
    setActiveView(view => (view === 'chat' && configLoaded && !chatAvailable ? 'formatter' : view));
  }, [chatAvailable, configLoaded]);

  const handleViewChange = (view: PopupView) => {
    bootstrapToolboxToolRef.current = undefined;
    setActiveToolDrag(null);
    const builtIn = navigationTools
      .slice(pinnedCount)
      .find(tool => isToolboxBuiltInView(tool.view) && tool.view === view);
    if (builtIn) setToolboxEntryId(builtIn.id);
    else if (unpinnedBuiltIn && view !== 'toolbox') setToolboxEntryId(unpinnedBuiltIn.id);
    setActiveView(view);
    try {
      window.localStorage.setItem(POPUP_VIEW_STORAGE_KEY, view);
    } catch {
      // 存储不可用时仅维持当前 Popup 内的选择。
    }
  };

  const serialize = (data: any) => serializeWithFormat(data, inputFormat, inputPrefix);

  const isUrlFormat = inputFormat?.id === 'url';
  const isDiffComparing = diffMode.phase === 'comparing';
  const isDiffActive = diffMode.phase !== 'idle';
  const canComparePrevious = Boolean(
    previousInputText && inputText && previousInputText !== inputText && diffMode.phase === 'idle',
  );
  const diffResult = useMemo(() => {
    if (diffMode.phase !== 'comparing') return null;
    return computeJsonDiff(diffMode.baseText, inputText);
  }, [diffMode, inputText]);

  // 二维码是否展示：手动覆盖优先，否则 URL 模式默认开启（Diff 对比态隐藏以免遮挡）
  const qrCodeEnabled = qrCodeManualOverride !== null ? qrCodeManualOverride : !!isUrlFormat;
  const showQrCode =
    qrCodeEnabled && parsedData && !isSidePanel && !jsonTreeInteraction && !isDiffComparing;
  const urlForQRCode = showQrCode ? serialize(parsedData) : '';
  const navigateUrl = isUrlFormat && parsedData ? serialize(parsedData) : '';
  const navigationTools = sortToolsByOrder(
    [
      {
        id: 'builtin:formatter',
        view: 'formatter' as PopupView,
        icon: Braces,
        label: t('popupToolFormatter'),
      },
      {
        id: 'builtin:chat',
        view: 'chat' as PopupView,
        icon: Bot,
        label: t('agentChatTitle'),
      },
      {
        id: 'builtin:rules',
        view: 'rules' as PopupView,
        icon: GlobeCheck,
        label: t('popupToolRules'),
      },
      ...pluginTools.map(tool => ({
        id: tool.id,
        view: 'toolbox' as PopupView,
        icon: tool.icon ?? 'blocks',
        label: localizeToolboxMetadata(tool).title,
      })),
    ].filter(tool => tool.view !== 'chat' || chatAvailable),
    toolOrder,
  );
  const pinnedTools = navigationTools.slice(0, pinnedCount);
  const unpinnedBuiltIn = navigationTools
    .slice(pinnedCount)
    .find(tool => isToolboxBuiltInView(tool.view) && tool.view === activeView);
  const selectedToolboxIsPinned = pinnedTools.some(tool => tool.id === selectedToolboxId);
  const toolboxEntryIsPinned = pinnedTools.some(tool => tool.id === toolboxEntryId);
  const selectedToolboxTool =
    unpinnedBuiltIn ??
    (toolboxEntryIsPinned
      ? undefined
      : (navigationTools.find(tool => tool.id === toolboxEntryId) ??
        (initialToolboxSelection?.kind === 'plugin' && initialToolboxSelection.id === toolboxEntryId
          ? {
              icon: initialToolboxSelection.icon ?? 'blocks',
              label: initialToolboxSelection.title,
            }
          : undefined)));
  const navigationItems = [
    ...pinnedTools,
    {
      id: 'toolbox',
      view: 'toolbox' as PopupView,
      icon: selectedToolboxTool?.icon ?? Wrench,
      label: t('popupToolToolbox'),
    },
  ];

  const updateToolOrder = useCallback((ids: string[]) => {
    setToolOrder(ids);
    writeToolOrder(ids);
  }, []);

  const updatePinnedCount = useCallback((count: number) => {
    setPinnedCount(count);
    writePinnedToolCount(count);
  }, []);

  const reorderPinnedTool = useCallback(
    (id: string, targetIndex: number) => {
      const next = reorderToolIds(
        navigationTools.map(tool => tool.id),
        toolOrder,
        id,
        targetIndex,
      );
      if (next) updateToolOrder(next);
    },
    [navigationTools, toolOrder, updateToolOrder],
  );

  const pinToolToHeader = useCallback(
    (id: string, targetIndex: number) => {
      const result = pinToolInOrder(
        navigationTools.map(tool => tool.id),
        toolOrder,
        pinnedCount,
        id,
        targetIndex,
      );
      if (!result) return;
      updateToolOrder(result.order);
      updatePinnedCount(result.pinnedCount);
      const tool = navigationTools.find(item => item.id === id);
      if (tool) showToast(t('toolboxPinnedToHeader', tool.label), 'success');
    },
    [navigationTools, pinnedCount, toolOrder, updatePinnedCount, updateToolOrder],
  );

  const unpinToolToToolbox = useCallback(
    (id: string, targetGridIndex: number) => {
      const result = unpinToolInOrder(
        navigationTools.map(tool => tool.id),
        toolOrder,
        pinnedCount,
        id,
        targetGridIndex,
      );
      if (!result) return;
      updateToolOrder(result.order);
      updatePinnedCount(result.pinnedCount);
      const tool = navigationTools.find(item => item.id === id);
      if (tool) showToast(t('toolboxUnpinnedFromHeader', tool.label), 'success');
    },
    [navigationTools, pinnedCount, toolOrder, updatePinnedCount, updateToolOrder],
  );

  const returnToToolbox = () => {
    bootstrapToolboxToolRef.current = undefined;
    setSelectedToolboxId(null);
    setToolboxEntryId(null);
    setToolboxSelectionOverride(null);
    writeStoredPinnedPlugin(null);
    setToolboxKey(key => key + 1);
    handleViewChange('toolbox');
  };

  const openNavigationTool = (tool: (typeof navigationItems)[number]) => {
    bootstrapToolboxToolRef.current = undefined;
    if (tool.id === 'toolbox') {
      const builtIn = navigationTools
        .slice(pinnedCount)
        .find(item => item.id === toolboxEntryId && isToolboxBuiltInView(item.view));
      if (builtIn && activeView !== builtIn.view) {
        writeStoredPinnedPlugin(null);
        handleViewChange(builtIn.view);
        return;
      }
      if (unpinnedBuiltIn) {
        returnToToolbox();
        return;
      }
      if (
        (activeView === 'toolbox' && toolboxSelectionOverride?.kind !== 'plugin') ||
        toolboxEntryIsPinned
      ) {
        setSelectedToolboxId(null);
        setToolboxEntryId(null);
        setToolboxSelectionOverride(null);
      } else {
        setSelectedToolboxId(toolboxEntryId);
        setToolboxSelectionOverride(undefined);
      }
      setToolboxKey(key => key + 1);
      writeStoredPinnedPlugin(null);
      handleViewChange('toolbox');
    } else if (tool.id.startsWith('builtin:')) {
      writeStoredPinnedPlugin(null);
      handleViewChange(tool.view);
    } else {
      const isPinned = pinnedTools.some(item => item.id === tool.id);
      const selection: StoredPinnedPlugin = { kind: 'plugin', id: tool.id, title: tool.label };
      setSelectedToolboxId(tool.id);
      if (!isPinned) setToolboxEntryId(tool.id);
      setToolboxSelectionOverride(selection);
      writeStoredPinnedPlugin(isPinned ? selection : null);
      setToolboxKey(key => key + 1);
      handleViewChange('toolbox');
    }
  };

  const builtInHeaderActions = unpinnedBuiltIn ? (
    <>
      <ToolSwitcher
        currentId={unpinnedBuiltIn.id}
        tools={navigationTools.slice(pinnedCount).map(tool => ({
          id: tool.id,
          title: tool.label,
          icon: tool.icon,
          onClick: () => openNavigationTool(tool),
        }))}
      />
      {unpinnedBuiltIn.view !== 'chat' &&
        !isStandaloneRoute &&
        !isStandalonePage &&
        !isSidePanel && (
          <button
            type="button"
            title={t('openInNewTab')}
            aria-label={t('openInNewTab')}
            className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
            onClick={() =>
              void openExtensionTab(
                chrome.runtime.getURL(
                  `src/pages/popup/index.html?view=${unpinnedBuiltIn.view}&standalone=1`,
                ),
              ).then(() => window.close())
            }
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
    </>
  ) : undefined;

  enterNavigateRef.current = { isUrlFormat: !!isUrlFormat, urlForQRCode: navigateUrl, showSearch };

  const urlQrSvgMarkup = useMemo(() => {
    if (!urlForQRCode) return '';
    try {
      return generateQrCodeSvgMarkup(urlForQRCode);
    } catch {
      return '';
    }
  }, [urlForQRCode]);

  const handleCopyQrCode = async () => {
    if (!urlQrSvgMarkup || !urlForQRCode) return;

    const success = await copySvgImageToClipboard(urlQrSvgMarkup, urlForQRCode);
    if (!success) {
      showToast(t('copyQRCodeFailed'), 'error');
      return;
    }

    setQrCodeCopied(true);
    setTimeout(() => setQrCodeCopied(false), 2000);
  };

  const ActiveAgentChat = loadedAgentChat ?? LazyAgentChat;
  const ActiveRulesEditor = loadedRulesEditor ?? LazyRulesEditor;

  return (
    <div
      ref={containerRef}
      style={
        isSidePanel || isStandaloneRoute || isJsonPageEmbed
          ? { width: '100vw', height: '100vh' }
          : { width: 680, height: 560 }
      }
      className="flex flex-col overflow-hidden bg-bg-primary text-text-primary"
    >
      {/* 头部 */}
      {!isJsonPageEmbed && (
        <div className="@container flex items-center justify-between border-b border-border bg-toolbar px-3 py-1.5">
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-medium">
              <a href={MEARL_DOC_URL} target="_blank">
                Mearl
              </a>
            </h1>
            {agentEnabled && (
              <button
                onClick={() => {
                  setHasOpenedAgentModal(true);
                  setShowAgentModal(true);
                }}
                className={clsx(
                  'px-1 rounded text-3xs font-semibold -mt-1 -ml-1 cursor-pointer inline-flex items-center gap-0.5',
                  agentConnected
                    ? 'bg-green-500/20 text-green-600 hover:bg-green-500/30 dark:bg-green-500/30 dark:text-green-400 dark:hover:bg-green-500/40'
                    : 'bg-gray-500/20 text-gray-600 hover:bg-gray-500/30 dark:bg-gray-500/30 dark:text-gray-400 dark:hover:bg-gray-500/40',
                )}
                title={`${agentConnected ? t('mcpIntegrationConnected') : t('mcpIntegrationDisconnected')}`}
              >
                {cloudConnectorState.connected && <Cloud className="w-2.5 h-2.5" />}
                <span>agent</span>
              </button>
            )}
          </div>
          <Banner config={remoteConfig} />
          <div className="flex min-w-0 items-center justify-end gap-2">
            {!isSidePanel && (
              <ToolNavigationBar
                items={navigationItems.map(tool => {
                  const isActive =
                    (tool.id === 'toolbox' && Boolean(unpinnedBuiltIn)) ||
                    (activeView === tool.view &&
                      (tool.view !== 'toolbox' ||
                        (tool.id === 'toolbox'
                          ? !selectedToolboxIsPinned
                          : selectedToolboxId === tool.id)));
                  const hasUnreadDot =
                    tool.id === 'toolbox'
                      ? unreadToolIds.some(id => !pinnedTools.some(pinned => pinned.id === id))
                      : unreadToolIds.includes(tool.id);
                  return {
                    id: tool.id,
                    icon: tool.icon,
                    label: tool.label,
                    title:
                      tool.id === 'toolbox'
                        ? (selectedToolboxTool?.label ?? tool.label)
                        : tool.label,
                    isActive,
                    hasUnreadDot,
                    draggable: tool.id !== 'toolbox',
                  };
                })}
                pinnedCount={pinnedTools.length}
                onSelect={id => {
                  const target = navigationItems.find(tool => tool.id === id);
                  if (target) openNavigationTool(target);
                }}
                onReorderPinned={reorderPinnedTool}
                canUnpin={activeView === 'toolbox' && selectedToolboxId === null}
                activeDrag={activeToolDrag}
                onDragStateChange={setActiveToolDrag}
                onPinTool={pinToolToHeader}
              />
            )}
            <HeaderWidgetBar surface="popup" />
            <QuickSettingsMenu
              onShowSettings={() => setShowSettingsModal(true)}
              dropdownAlign="far-right"
              remoteConfig={remoteConfig}
            />
          </div>
        </div>
      )}

      {/* 搜索栏 */}
      {activeView === 'formatter' && !isDiffComparing && showSearch && parsedData && (
        <SearchBar
          searchQuery={searchQuery}
          currentMatchIndex={currentMatchIndex}
          totalMatches={totalMatches}
          onSearchChange={setSearchQuery}
          onPrevMatch={handlePrevMatch}
          onNextMatch={handleNextMatch}
          onClose={handleClose}
          searchInputRef={searchInputRef}
        />
      )}

      {/* Diff 控制栏 */}
      {activeView === 'formatter' && isDiffActive && i18nReady && (
        <div
          data-testid="json-diff-bar"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-toolbar px-2.5 py-1 text-xxs"
        >
          {diffMode.phase === 'waiting' ? (
            <>
              <div className="flex min-w-0 items-center gap-1.5 text-text-secondary">
                <GitCompareArrows className="h-3.5 w-3.5 shrink-0 text-accent-blue" />
                <span className="truncate">{t('jsonDiffWaitingHint')}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handlePaste(true)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded bg-blue-600 px-2 py-0.5 text-2xs font-medium text-white transition-colors hover:bg-blue-700"
                >
                  <ClipboardPaste className="h-3 w-3" />
                  <span>{t('jsonDiffPasteCompare')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDiffMode({ phase: 'idle' })}
                  title={t('jsonDiffExit')}
                  aria-label={t('jsonDiffExit')}
                  className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-1.5">
                <GitCompareArrows className="h-3.5 w-3.5 shrink-0 text-accent-blue" />
                {diffResult && hasDiffChanges(diffResult) ? (
                  <span className="inline-flex items-center gap-1.5 font-mono text-2xs font-medium">
                    {diffResult.stats.added > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        +{diffResult.stats.added}
                      </span>
                    )}
                    {diffResult.stats.removed > 0 && (
                      <span className="text-red-500 dark:text-red-400">
                        -{diffResult.stats.removed}
                      </span>
                    )}
                    {diffResult.stats.modified > 0 && (
                      <span className="font-sans text-amber-600 dark:text-amber-400">
                        {t('jsonDiffModifiedCount', [String(diffResult.stats.modified)])}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-2xs font-medium text-emerald-600 dark:text-emerald-400">
                    {t('jsonDiffNoChanges')}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setDiffOnlyChanges(prev => !prev)}
                  className={clsx(
                    'cursor-pointer rounded border px-1.5 py-0.5 text-2xs transition-colors',
                    diffOnlyChanges
                      ? 'border-blue-600/30 bg-blue-600/10 text-accent-blue'
                      : 'border-border bg-bg-primary text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                  )}
                >
                  {diffOnlyChanges ? t('jsonDiffOnlyChanges') : t('jsonDiffShowAll')}
                </button>
                <button
                  type="button"
                  onClick={handleSwapDiff}
                  title={t('jsonDiffSwap')}
                  aria-label={t('jsonDiffSwap')}
                  className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void handlePaste(true)}
                  title={t('jsonDiffPasteCompare')}
                  aria-label={t('jsonDiffPasteCompare')}
                  className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                >
                  <ClipboardPaste className="h-3 w-3" />
                </button>
                {!isStandaloneRoute && !isStandalonePage && (
                  <button
                    type="button"
                    onClick={() => void handleOpenInTab()}
                    title={t('openInNewTab')}
                    aria-label={t('openInNewTab')}
                    className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                  >
                    <Maximize2 className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDiffMode({ phase: 'idle' })}
                  title={t('jsonDiffExit')}
                  aria-label={t('jsonDiffExit')}
                  className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {chatAvailable && activeView === 'chat' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {unpinnedBuiltIn && (
            <div className="flex shrink-0 items-center justify-between border-b border-border bg-toolbar px-2 py-1.5">
              <div className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  onClick={returnToToolbox}
                  title={t('toolboxBack')}
                  aria-label={t('toolboxBack')}
                  className="shrink-0 cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <h2 className="truncate text-xs font-medium text-text-primary">
                  {t('agentChatTitle')}
                </h2>
              </div>
              {builtInHeaderActions}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-hidden">
            <Suspense fallback={null}>
              <ActiveAgentChat
                windowId={sidePanelWindowId}
                embedded
                compact
                pageElementActions={false}
                showAllHeaderActions
                footerAction={flushDraft => (
                  <AgentSidePanelShortcut
                    onClick={() => {
                      flushDraft();
                      void handleOpenAgentSidePanel();
                    }}
                    disabled={sidePanelWindowId === null}
                  />
                )}
              />
            </Suspense>
          </div>
        </div>
      )}
      {activeView === 'toolbox' && (
        <div className="min-h-0 flex-1 overflow-hidden">
          <Toolbox
            key={toolboxKey}
            chatAvailable={chatAvailable}
            unreadToolIds={unreadToolIds}
            onToolOpened={handleMarkToolboxToolRead}
            onToolsChange={handleToolboxToolsChange}
            onSelectionChange={handleToolboxSelectionChange}
            onSelectBuiltIn={handleViewChange}
            toolOrder={toolOrder}
            pinnedCount={pinnedCount}
            onOrderChange={updateToolOrder}
            onPinnedCountChange={updatePinnedCount}
            activeDrag={activeToolDrag}
            onDragStateChange={setActiveToolDrag}
            onUnpinTool={unpinToolToToolbox}
            initialSelectionOverride={toolboxSelectionOverride}
            bootstrapToolboxTool={toolboxKey === 0 ? bootstrapToolboxToolRef.current : undefined}
            directEntry={toolboxSelectionOverride?.kind === 'plugin'}
            surface={isStandalonePage || isStandaloneRoute ? 'tab' : 'popup'}
          />
        </div>
      )}
      {activeView === 'rules' && (
        <div className="min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={null}>
            <ActiveRulesEditor
              onBack={unpinnedBuiltIn ? returnToToolbox : undefined}
              headerActions={builtInHeaderActions}
            />
          </Suspense>
        </div>
      )}

      {activeView === 'formatter' && (
        <div className="flex-1 overflow-hidden flex flex-col relative group">
          {/* 右上角工具按钮 + 二维码区域 */}
          {i18nReady && !showSearch && !isDiffComparing && (
            <div className="absolute top-2 right-2 z-10 group/qrzone pointer-events-none">
              {showQrCode && urlQrSvgMarkup && (
                <button
                  type="button"
                  onClick={handleCopyQrCode}
                  className="group/qrcopy overflow-hidden rounded bg-white p-1 shadow-xs pointer-events-auto transition-transform duration-300 group-has-[:hover]/qrzone:translate-y-7"
                  aria-label={qrCodeCopied ? t('qrCodeCopied') : t('copyQRCode')}
                >
                  <div
                    role="img"
                    aria-label="QR Code"
                    style={{ width: 200, height: 200 }}
                    dangerouslySetInnerHTML={{ __html: urlQrSvgMarkup }}
                  />
                  <span
                    aria-hidden="true"
                    className={clsx(
                      'grid transition-[grid-template-rows] duration-200 ease-out',
                      qrCodeCopied
                        ? 'grid-rows-[1fr]'
                        : 'grid-rows-[0fr] group-hover/qrcopy:grid-rows-[1fr] group-focus-visible/qrcopy:grid-rows-[1fr]',
                    )}
                  >
                    <span className="min-h-0 overflow-hidden">
                      <span className="flex items-center justify-center gap-1 px-2 pt-0.5 pb-1 text-xxs text-gray-500 cursor-pointer">
                        {qrCodeCopied ? (
                          <>
                            <Check size={12} className="text-green-600" />
                            {t('qrCodeCopied')}
                          </>
                        ) : (
                          <>
                            <Copy size={12} />
                            {t('copyQRCode')}
                          </>
                        )}
                      </span>
                    </span>
                  </span>
                </button>
              )}
              <div
                data-testid="formatter-tools"
                className={clsx(
                  'absolute top-0 right-0 z-20 flex items-center gap-1 pb-2 pointer-events-auto transition-opacity',
                  isJsonPageEmbed && parsedData
                    ? 'opacity-100'
                    : parsedData && !showQrCode
                      ? 'opacity-0 group-hover:opacity-100'
                      : showQrCode
                        ? 'opacity-0 group-has-[:hover]/qrzone:opacity-100'
                        : 'opacity-0',
                  showQrCode && 'left-0 justify-end',
                )}
              >
                {parsedData && !isSidePanel && (
                  <button
                    onClick={() => setQrCodeManualOverride(!qrCodeEnabled)}
                    className={clsx(
                      'p-1 rounded transition-colors cursor-pointer bg-toolbar hover:bg-bg-hover',
                      qrCodeEnabled
                        ? 'text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300'
                        : 'text-text-secondary hover:text-text-primary',
                    )}
                    title={qrCodeEnabled ? t('hideQRCode') : t('showQRCode')}
                  >
                    <QrCode size={12} />
                  </button>
                )}
                {parsedData && (
                  <>
                    {diffMode.phase === 'idle' && (
                      <button
                        type="button"
                        onClick={handlePinDiffBase}
                        className="p-1 rounded transition-colors cursor-pointer bg-toolbar text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                        title={t('jsonDiffPinBase')}
                        aria-label={t('jsonDiffPinBase')}
                      >
                        <GitCompareArrows size={12} />
                      </button>
                    )}
                    <button
                      onClick={handleCopy}
                      className="p-1 rounded transition-colors cursor-pointer bg-toolbar text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                      title={t('copy')}
                    >
                      {copied ? <Check size={12} className="text-green-600" /> : <Copy size={12} />}
                    </button>
                    <button
                      onClick={() => setShowSearch(true)}
                      className="p-1 rounded transition-colors cursor-pointer bg-toolbar text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                      title="Search (Ctrl/Cmd+F)"
                    >
                      <Search size={12} />
                    </button>
                    {isJsonPageEmbed ? (
                      <>
                        <button
                          type="button"
                          onClick={handleDownloadJsonPage}
                          className="p-1 rounded transition-colors cursor-pointer bg-toolbar text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                          title={t('jsonViewerDownload')}
                          aria-label={t('jsonViewerDownload')}
                        >
                          <Download size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleJsonPageRaw}
                          className="p-1 rounded transition-colors cursor-pointer bg-toolbar text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                          title={t('jsonViewerRaw')}
                          aria-label={t('jsonViewerRaw')}
                        >
                          <Code2 size={12} />
                        </button>
                      </>
                    ) : (
                      !isStandaloneRoute &&
                      !isStandalonePage && (
                        <button
                          onClick={() => void handleOpenInTab()}
                          className="p-1 rounded transition-colors cursor-pointer bg-toolbar text-text-secondary hover:bg-bg-hover hover:text-text-primary"
                          title={t('openInNewTab')}
                        >
                          <Maximize2 size={12} />
                        </button>
                      )
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          <div className="flex-1 overflow-auto p-3 font-mono text-xxs leading-4">
            {isDiffComparing && diffResult ? (
              <JsonDiffTree
                diff={diffResult}
                onlyChanges={diffOnlyChanges}
                onShowAll={() => setDiffOnlyChanges(false)}
              />
            ) : (isInputInitialized || isJsonPageEmbed) && inputText ? (
              <JsonTree
                data={inputText}
                parsedInput={topLevelParsed}
                searchQuery={searchQuery}
                currentMatchIndex={currentMatchIndex}
                matchNavigationVersion={matchNavigationVersion}
                expandedPaths={expandedPaths}
                pathPrefix="popup"
                editable={true}
                defaultExpandDepth={3}
                onMatchesFound={setTotalMatches}
                onInteractionChange={setJsonTreeInteraction}
                onValueChange={handleValueChange}
                onToggleExpand={handleToggleExpand}
              />
            ) : null}
          </div>
        </div>
      )}

      {/* 底部工具栏：快捷键提示 + 对比上一份 + URL query 快捷参数 */}
      {activeView === 'formatter' && (
        <div className="px-2.5 py-1.5 border-t border-border bg-toolbar flex items-center gap-1.5">
          <div className="flex flex-1 min-w-0 items-center gap-1 overflow-hidden">
            <div className="flex-1 min-w-0 overflow-hidden">
              <JsonKeyboardHints
                storageKey="popup-shortcuts-visible"
                compact={true}
                showUndoHint={true}
                showEnterNavigateHint={!isDiffActive && isUrlFormat && !!navigateUrl}
                showDiffHint={!isDiffActive && !isUrlFormat && !!parsedData}
                onPaste={() => void handlePaste()}
                onUndo={() => undo({ ...snapshotRef.current })}
                onEnterNavigate={
                  !isDiffActive && isUrlFormat && navigateUrl ? handleEnterNavigate : undefined
                }
                onDiff={!isDiffActive && !isUrlFormat && parsedData ? handlePinDiffBase : undefined}
                rightSlot={
                  (i18nReady && canComparePrevious) ||
                  (needsActiveTabHostPermission && activeTabHost) ? (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {i18nReady && canComparePrevious && (
                        <button
                          type="button"
                          onClick={handleComparePrevious}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-border bg-bg-primary px-1.5 py-0.5 text-3xs leading-3 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                          title={t('jsonDiffComparePrevious')}
                        >
                          <GitCompareArrows className="h-2.5 w-2.5 text-accent-blue" />
                          <span>{t('jsonDiffComparePrevious')}</span>
                        </button>
                      )}
                      {needsActiveTabHostPermission && activeTabHost && (
                        <button
                          type="button"
                          disabled={grantingActiveTabHostPermission}
                          onClick={async () => {
                            const granted = await grantActiveTabHostPermission();
                            if (!granted) {
                              showToast(t('hostPermissionGrantFailed'), 'error');
                              return;
                            }
                            showToast(t('hostPermissionGranted'), 'success');
                          }}
                          className={
                            isActiveTabJsonPage
                              ? 'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-3xs font-medium leading-3 text-amber-700 transition-colors hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-300 dark:hover:bg-amber-900/35'
                              : 'inline-flex shrink-0 cursor-pointer items-center rounded p-0.5 text-amber-600 transition-colors hover:bg-bg-hover hover:text-amber-700 disabled:opacity-50 dark:text-amber-400 dark:hover:text-amber-300'
                          }
                          title={t('hostPermissionNoticeDesc', activeTabHost)}
                          aria-label={t('hostPermissionGrant')}
                        >
                          <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                          {isActiveTabJsonPage && <span>{t('hostPermissionGrant')}</span>}
                        </button>
                      )}
                    </div>
                  ) : undefined
                }
              />
            </div>
          </div>
          {/* 识别为 URL（可生成二维码）时展示 query 快捷参数 */}
          {i18nReady && !isDiffComparing && isUrlFormat && parsedData && !isSidePanel && (
            <UrlQueryPresetButton
              query={typeof parsedData.query === 'string' ? parsedData.query : ''}
              onToggle={handleToggleQueryPreset}
            />
          )}
        </div>
      )}

      {/* 错误提示：覆盖底部快捷键栏 */}
      {activeView === 'formatter' && parseError && (
        <div className="absolute bottom-0 left-0 right-0 z-30 px-2.5 py-1.5 border-t border-border bg-red-50 dark:bg-red-950 text-xs text-red-600 dark:text-red-400">
          {parseError}
        </div>
      )}

      {/* 设置弹窗 */}
      {showSettingsModal && (
        <Suspense fallback={null}>
          <SettingsModal onClose={() => setShowSettingsModal(false)} />
        </Suspense>
      )}

      {/* Agent 状态弹窗 */}
      {agentEnabled && hasOpenedAgentModal && (
        <Suspense fallback={null}>
          <AgentStatusModal
            isOpen={showAgentModal}
            onClose={() => setShowAgentModal(false)}
            agentConnected={agentConnected}
            size="fullscreen"
          />
        </Suspense>
      )}

      <PermissionDialog />
      <PresetInstallDialog />
      <ToastContainer />
    </div>
  );
};

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  extensionRpcErrorCode,
  type BrowserCapabilityCatalog,
  type BrowserInfo,
  type BrowserInstanceInvokeAction,
  type ControlSessionInfo,
  type TabInfo,
} from '@mearl/browser-core';
import { clsx } from 'clsx';
import { requestBrowserManager } from '../../../shared/browserManager';
import { copyToClipboard } from '../../panel/utils/clipboard';
import { t } from '../../panel/utils/i18n';
import { BrowserActionForm } from './BrowserActionForm';
import {
  BrowserActionPrereqBar,
  createEmptyPrereqCache,
  extractApiNames,
  extractRulesList,
  extractWebMcpTools,
  hasPrereqBar,
  type PrereqCache,
} from './BrowserActionPrereqBar';
import { BrowserActionResult, type BrowserActionExecution } from './BrowserActionResult';
import {
  BROWSER_ACTION_CATEGORIES,
  BROWSER_ACTION_SPECS,
  buildActionPayload,
  defaultFormValues,
  extractSnapshotPreview,
  extractTabListPreview,
  formatMearlCliCommand,
  isActionSupported,
  localizeText,
  type BrowserActionCategory,
  type BrowserActionFormValues,
  type BrowserActionSpec,
} from './browserActionCatalog';

const FOCUS_RING = 'focus-visible:ring-1 focus-visible:ring-accent-blue';

function categoryLabel(category: BrowserActionCategory): string {
  switch (category) {
    case 'observe':
      return t('browserConsoleCategoryObserve');
    case 'interact':
      return t('browserConsoleCategoryInteract');
    case 'tabs':
      return t('browserConsoleCategoryTabs');
    case 'debug':
      return t('browserConsoleCategoryDebug');
    case 'env':
      return t('browserConsoleCategoryEnv');
    case 'browser':
      return t('browserConsoleCategoryBrowser');
  }
}

function formatErrorMessage(cause: unknown): string {
  const code = extensionRpcErrorCode(cause);
  if (code === 'UNSUPPORTED_ACTION' || code === 'PROTOCOL_MISMATCH') {
    return t('browserConsoleHostUpdateRequired');
  }
  const raw = cause instanceof Error ? cause.message : String(cause);
  if (/Invalid browser instance operation/i.test(raw)) {
    return t('browserConsoleHostUpdateRequired');
  }
  return raw;
}

function formatTabSummary(tab: TabInfo): string {
  const title = tab.title?.trim() || tab.url?.trim() || `Tab ${tab.tabId}`;
  return `#${tab.tabId} · ${title}`;
}

function isOwnExtensionUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const ownOrigin = chrome.runtime?.getURL?.('');
    return Boolean(ownOrigin && url.startsWith(ownOrigin));
  } catch {
    return url.startsWith('chrome-extension://');
  }
}

/**
 * Resolves the user's current active tab when operating on the current browser.
 * In Popup mode this returns the active webpage tab; in Standalone mode it avoids
 * targeting the Mearl extension tab itself and picks the most recently accessed web tab.
 */
async function resolveCurrentBrowserTabId(): Promise<number | undefined> {
  if (!chrome.tabs?.query) return undefined;
  try {
    const currentTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const current = currentTabs[0];
    if (typeof current?.id === 'number' && !isOwnExtensionUrl(current.url)) {
      return current.id;
    }
    const allTabs = await chrome.tabs.query({});
    const candidates = allTabs
      .filter(tab => typeof tab.id === 'number' && !isOwnExtensionUrl(tab.url))
      .sort((a, b) => {
        if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
        return (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
      });
    return candidates[0]?.id ?? current?.id;
  } catch {
    return undefined;
  }
}

interface BrowserConsoleProps {
  browser: BrowserInfo;
  isCurrent: boolean;
  connectedBrowsers: readonly BrowserInfo[];
  headerActions?: ReactNode;
  onSelectBrowser: (browserId: string) => void;
  onBack: () => void;
}

export function BrowserConsole({
  browser,
  isCurrent,
  connectedBrowsers,
  headerActions,
  onSelectBrowser,
  onBack,
}: BrowserConsoleProps) {
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [selectedTabId, setSelectedTabId] = useState<number | null>(null);
  const [capabilities, setCapabilities] = useState<BrowserCapabilityCatalog | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSpecId, setSelectedSpecId] = useState<string>('page_snapshot');
  const [inputMode, setInputMode] = useState<'form' | 'json'>('form');
  const [drafts, setDrafts] = useState<Record<string, BrowserActionFormValues>>({});
  const [jsonText, setJsonText] = useState<string>('{}');
  const [jsonDirty, setJsonDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [resultExpanded, setResultExpanded] = useState(false);
  const [browserMenuOpen, setBrowserMenuOpen] = useState(false);
  const [tabMenuOpen, setTabMenuOpen] = useState(false);
  const [commandExpanded, setCommandExpanded] = useState(false);
  const [copiedCommand, setCopiedCommand] = useState(false);
  const [executionsBySpec, setExecutionsBySpec] = useState<Record<string, BrowserActionExecution>>(
    {},
  );
  const [prereqCache, setPrereqCache] = useState<PrereqCache>(createEmptyPrereqCache);

  const browserMenuRef = useRef<HTMLDivElement | null>(null);
  const tabMenuRef = useRef<HTMLDivElement | null>(null);
  const copiedCommandTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const contextSeqRef = useRef(0);
  const tabsSeqRef = useRef(0);
  const runSeqRef = useRef(0);
  const selectedTabIdRef = useRef<number | null>(null);
  selectedTabIdRef.current = selectedTabId;

  const supportedSpecs = useMemo(
    () =>
      BROWSER_ACTION_SPECS.filter(spec => isActionSupported(spec, capabilities, browser.transport)),
    [capabilities, browser.transport],
  );

  const selectedSpec: BrowserActionSpec = useMemo(
    () =>
      supportedSpecs.find(spec => spec.id === selectedSpecId) ??
      supportedSpecs[0] ??
      BROWSER_ACTION_SPECS[0],
    [supportedSpecs, selectedSpecId],
  );

  const currentValues = useMemo(
    () => drafts[selectedSpec.id] ?? defaultFormValues(selectedSpec),
    [drafts, selectedSpec],
  );

  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return BROWSER_ACTION_CATEGORIES.map(category => {
      const items = supportedSpecs.filter(spec => {
        if (spec.category !== category) return false;
        if (!query) return true;
        return (
          spec.id.toLowerCase().includes(query) ||
          spec.action.toLowerCase().includes(query) ||
          spec.label.zh.toLowerCase().includes(query) ||
          spec.label.en.toLowerCase().includes(query) ||
          spec.description.zh.toLowerCase().includes(query) ||
          spec.description.en.toLowerCase().includes(query)
        );
      });
      return { category, items };
    }).filter(group => group.items.length > 0);
  }, [supportedSpecs, searchQuery]);

  const applyTabs = useCallback((nextTabs: TabInfo[], preferredTabId?: number) => {
    setTabs(nextTabs);
    if (preferredTabId !== undefined && nextTabs.some(tab => tab.tabId === preferredTabId)) {
      setSelectedTabId(preferredTabId);
      return;
    }
    const current = selectedTabIdRef.current;
    if (current !== null && nextTabs.some(tab => tab.tabId === current)) {
      return;
    }
    const activeWebTab = nextTabs.find(tab => tab.active && !isOwnExtensionUrl(tab.url));
    const activeAnyTab = nextTabs.find(tab => tab.active);
    const firstWebTab = nextTabs.find(tab => !isOwnExtensionUrl(tab.url));
    const fallback = activeWebTab ?? activeAnyTab ?? firstWebTab ?? nextTabs[0];
    setSelectedTabId(fallback ? fallback.tabId : null);
  }, []);

  const absorbResultIntoCache = useCallback(
    (action: BrowserInstanceInvokeAction, payload: Record<string, unknown>, result: unknown) => {
      const tabId = typeof payload.tabId === 'number' ? payload.tabId : selectedTabIdRef.current;
      setPrereqCache(previous => {
        if (action === 'page_snapshot' && tabId !== null) {
          const snapshot = extractSnapshotPreview(result);
          const webMcp = extractWebMcpTools(result);
          if (!snapshot && webMcp.length === 0) return previous;
          return {
            ...previous,
            ...(snapshot && snapshot.refs.length > 0
              ? {
                  refsByTab: {
                    ...previous.refsByTab,
                    [tabId]: snapshot.refs.map(ref => ({ ref, hint: snapshot.refHints[ref] })),
                  },
                }
              : {}),
            ...(webMcp.length > 0
              ? { webMcpByTab: { ...previous.webMcpByTab, [tabId]: webMcp } }
              : {}),
          };
        }

        if (action === 'tab_checkpoint' && tabId !== null && result && typeof result === 'object') {
          const cursor = (result as { cursor?: unknown }).cursor;
          if (typeof cursor === 'string' && cursor) {
            return {
              ...previous,
              checkpointByTab: { ...previous.checkpointByTab, [tabId]: cursor },
            };
          }
        }

        if (
          (action === 'get_requests' || action === 'get_logs' || action === 'get_events') &&
          tabId !== null &&
          result &&
          typeof result === 'object'
        ) {
          const nextCursor = (result as { nextCursor?: unknown }).nextCursor;
          const apis = action === 'get_requests' ? extractApiNames(result) : [];
          return {
            ...previous,
            ...(typeof nextCursor === 'string' && nextCursor
              ? {
                  nextCursorByKey: {
                    ...previous.nextCursorByKey,
                    [`${tabId}:${action}`]: nextCursor,
                  },
                }
              : {}),
            ...(apis.length > 0 ? { apisByTab: { ...previous.apisByTab, [tabId]: apis } } : {}),
          };
        }

        if (action === 'get_mocks' && tabId !== null) {
          const apis = extractApiNames(result);
          if (apis.length > 0) {
            return { ...previous, apisByTab: { ...previous.apisByTab, [tabId]: apis } };
          }
        }

        if (action === 'get_rules') {
          return { ...previous, rules: extractRulesList(result) };
        }

        if (action === 'session_list' && result && typeof result === 'object') {
          const sessions = (result as { sessions?: unknown }).sessions;
          if (Array.isArray(sessions)) {
            return { ...previous, sessions: sessions as ControlSessionInfo[] };
          }
        }

        if (action === 'session_manage' && result && typeof result === 'object') {
          const session = (result as { session?: ControlSessionInfo }).session;
          if (session?.sessionId) {
            const rest = previous.sessions.filter(item => item.sessionId !== session.sessionId);
            return {
              ...previous,
              sessions: session.status === 'released' ? rest : [session, ...rest],
            };
          }
        }

        if (action === 'page_record' && result && typeof result === 'object') {
          const record = result as { operation?: unknown; recordingId?: unknown };
          if (record.operation === 'start' && typeof record.recordingId === 'string') {
            return { ...previous, recordingId: record.recordingId };
          }
          if (record.operation === 'stop') {
            return { ...previous, recordingId: null };
          }
        }

        return previous;
      });
    },
    [],
  );

  const refreshContext = useCallback(async () => {
    const seq = ++contextSeqRef.current;
    const tabsSeq = ++tabsSeqRef.current;
    setContextLoading(true);
    setContextError(null);

    const [tabsOutcome, capabilitiesOutcome, currentTabOutcome] = await Promise.allSettled([
      requestBrowserManager('invoke', {
        browser: browser.browserId,
        action: 'tab_list',
        payload: {},
      }),
      requestBrowserManager('invoke', {
        browser: browser.browserId,
        action: 'get_capabilities',
        payload: {},
      }),
      isCurrent ? resolveCurrentBrowserTabId() : Promise.resolve(undefined),
    ]);

    if (contextSeqRef.current !== seq) return;

    if (tabsSeqRef.current === tabsSeq) {
      if (tabsOutcome.status === 'fulfilled') {
        const parsedTabs = extractTabListPreview(tabsOutcome.value) ?? [];
        const preferredTabId =
          currentTabOutcome.status === 'fulfilled' ? currentTabOutcome.value : undefined;
        applyTabs(parsedTabs, preferredTabId);
      } else {
        setTabs([]);
        setSelectedTabId(null);
      }
    }

    if (capabilitiesOutcome.status === 'fulfilled') {
      const catalog = capabilitiesOutcome.value as BrowserCapabilityCatalog | null;
      if (catalog && Array.isArray(catalog.actions)) {
        setCapabilities(catalog);
      } else {
        setCapabilities(null);
      }
    } else {
      setCapabilities(null);
    }

    if (tabsOutcome.status === 'rejected' && capabilitiesOutcome.status === 'rejected') {
      setContextError(formatErrorMessage(tabsOutcome.reason));
    }
    setContextLoading(false);
  }, [browser.browserId, isCurrent, applyTabs]);

  const syncJsonFromForm = useCallback(
    (spec: BrowserActionSpec, values: BrowserActionFormValues, tabId: number | null) => {
      const { payload } = buildActionPayload(spec, values, tabId);
      setJsonText(JSON.stringify(payload, null, 2));
      setJsonDirty(false);
    },
    [],
  );

  const resetCommandPreview = useCallback(() => {
    setCommandExpanded(false);
    setCopiedCommand(false);
    if (copiedCommandTimerRef.current !== null) {
      window.clearTimeout(copiedCommandTimerRef.current);
      copiedCommandTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    // Invalidate any in-flight invocations or tab refreshes from the previous browser.
    runSeqRef.current += 1;
    tabsSeqRef.current += 1;
    setRunning(false);
    setResultExpanded(false);
    setTabMenuOpen(false);
    resetCommandPreview();
    setTabs([]);
    setSelectedTabId(null);
    setCapabilities(null);
    setExecutionsBySpec({});
    setPrereqCache(createEmptyPrereqCache());
    setFormError(null);
    setJsonDirty(false);
    void refreshContext();
  }, [browser.browserId, refreshContext, resetCommandPreview]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedCommandTimerRef.current !== null) {
        window.clearTimeout(copiedCommandTimerRef.current);
        copiedCommandTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!browserMenuOpen && !tabMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (browserMenuOpen && browserMenuRef.current && !browserMenuRef.current.contains(target)) {
        setBrowserMenuOpen(false);
      }
      if (tabMenuOpen && tabMenuRef.current && !tabMenuRef.current.contains(target)) {
        setTabMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setBrowserMenuOpen(false);
        setTabMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [browserMenuOpen, tabMenuOpen]);

  // Keep JSON mode synchronized with browser switches, tab selection, or capability fallback
  // unless the user has manually edited the current JSON draft.
  useEffect(() => {
    if (inputMode === 'json' && !jsonDirty) {
      syncJsonFromForm(selectedSpec, currentValues, selectedTabId);
    }
  }, [
    inputMode,
    jsonDirty,
    browser.browserId,
    selectedSpec,
    currentValues,
    selectedTabId,
    syncJsonFromForm,
  ]);

  const selectAction = (spec: BrowserActionSpec) => {
    setSelectedSpecId(spec.id);
    setResultExpanded(Boolean(executionsBySpec[spec.id]));
    resetCommandPreview();
    setFormError(null);
    setJsonDirty(false);
    if (inputMode === 'json') {
      const nextValues = drafts[spec.id] ?? defaultFormValues(spec);
      syncJsonFromForm(spec, nextValues, selectedTabId);
    }
  };

  const handleModeChange = (nextMode: 'form' | 'json') => {
    setFormError(null);
    if (nextMode === 'json' && inputMode !== 'json') {
      syncJsonFromForm(selectedSpec, currentValues, selectedTabId);
    }
    setInputMode(nextMode);
  };

  const handleChangeField = (name: string, value: string | boolean) => {
    setFormError(null);
    setDrafts(previous => ({
      ...previous,
      [selectedSpec.id]: {
        ...(previous[selectedSpec.id] ?? defaultFormValues(selectedSpec)),
        [name]: value,
      },
    }));
  };

  const handleResetForm = () => {
    const defaults = defaultFormValues(selectedSpec);
    setFormError(null);
    setDrafts(previous => ({ ...previous, [selectedSpec.id]: defaults }));
    if (inputMode === 'json') {
      syncJsonFromForm(selectedSpec, defaults, selectedTabId);
    }
  };

  const handleUseRef = (ref: string, targetAction: 'page_click' | 'page_type') => {
    const targetSpec = supportedSpecs.find(spec => spec.id === targetAction);
    if (!targetSpec) return;
    setSelectedSpecId(targetSpec.id);
    setResultExpanded(Boolean(executionsBySpec[targetSpec.id]));
    resetCommandPreview();
    setInputMode('form');
    setJsonDirty(false);
    setFormError(null);
    setDrafts(previous => ({
      ...previous,
      [targetSpec.id]: {
        ...(previous[targetSpec.id] ?? defaultFormValues(targetSpec)),
        selector: ref,
      },
    }));
  };

  const invokePrerequisiteHelper = async (
    action: BrowserInstanceInvokeAction,
    payload: Record<string, unknown>,
  ): Promise<unknown> => {
    const targetBrowserId = browser.browserId;
    const seq = contextSeqRef.current;
    const result = await requestBrowserManager('invoke', {
      browser: targetBrowserId,
      action,
      payload,
    });
    if (contextSeqRef.current === seq) {
      absorbResultIntoCache(action, payload, result);
    }
    return result;
  };

  const executePayload = async (
    specSnapshot: BrowserActionSpec,
    payload: Record<string, unknown>,
  ) => {
    const seq = ++runSeqRef.current;
    const targetBrowserId = browser.browserId;
    const command = formatMearlCliCommand(specSnapshot.action, payload, targetBrowserId);
    setRunning(true);
    const startedAt = Date.now();
    const executionId = `${startedAt}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const result = await requestBrowserManager('invoke', {
        browser: targetBrowserId,
        action: specSnapshot.action,
        payload,
      });
      if (runSeqRef.current !== seq) return;

      absorbResultIntoCache(specSnapshot.action, payload, result);

      const entry: BrowserActionExecution = {
        id: executionId,
        specId: specSnapshot.id,
        action: specSnapshot.action,
        label: localizeText(specSnapshot.label),
        payload,
        command,
        ok: true,
        result,
        durationMs: Math.max(1, Date.now() - startedAt),
        timestamp: Date.now(),
      };
      setExecutionsBySpec(previous => ({ ...previous, [specSnapshot.id]: entry }));
      setResultExpanded(true);

      if (specSnapshot.id === 'tab_list') {
        const parsedTabs = extractTabListPreview(result);
        if (parsedTabs) {
          tabsSeqRef.current += 1;
          applyTabs(parsedTabs);
        }
      } else if (specSnapshot.refreshesTabs) {
        const openedTabId =
          specSnapshot.id === 'tab_open' &&
          result &&
          typeof result === 'object' &&
          typeof (result as { tabId?: unknown }).tabId === 'number'
            ? (result as { tabId: number }).tabId
            : undefined;
        const refreshSeq = ++tabsSeqRef.current;
        void requestBrowserManager('invoke', {
          browser: targetBrowserId,
          action: 'tab_list',
          payload: {},
        })
          .then(tabResult => {
            if (tabsSeqRef.current !== refreshSeq) return;
            const parsedTabs = extractTabListPreview(tabResult);
            if (parsedTabs) applyTabs(parsedTabs, openedTabId);
          })
          .catch(() => {});
      }
    } catch (cause) {
      if (runSeqRef.current !== seq) return;

      const entry: BrowserActionExecution = {
        id: executionId,
        specId: specSnapshot.id,
        action: specSnapshot.action,
        label: localizeText(specSnapshot.label),
        payload,
        command,
        ok: false,
        error: formatErrorMessage(cause),
        durationMs: Math.max(1, Date.now() - startedAt),
        timestamp: Date.now(),
      };
      setExecutionsBySpec(previous => ({ ...previous, [specSnapshot.id]: entry }));
      setResultExpanded(true);
    } finally {
      if (runSeqRef.current === seq) {
        setRunning(false);
      }
    }
  };

  const runAction = async () => {
    if (running) return;
    setFormError(null);

    let payload: Record<string, unknown>;
    if (inputMode === 'json') {
      try {
        const parsed: unknown = JSON.parse(jsonText.trim() || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setFormError(t('browserConsoleJsonMustBeObject'));
          return;
        }
        payload = parsed as Record<string, unknown>;
      } catch {
        setFormError(t('browserConsoleJsonInvalid'));
        return;
      }
    } else {
      const built = buildActionPayload(selectedSpec, currentValues, selectedTabId);
      if (built.error) {
        setFormError(built.error);
        return;
      }
      payload = built.payload;
    }

    await executePayload(selectedSpec, payload);
  };

  const currentExecution = executionsBySpec[selectedSpec.id] ?? null;
  const openTabSpec = supportedSpecs.find(spec => spec.id === 'tab_open');
  const showBrowserSwitcher = connectedBrowsers.length > 1;
  const selectedTab = useMemo(
    () => tabs.find(tab => tab.tabId === selectedTabId) ?? null,
    [tabs, selectedTabId],
  );

  const liveCommand = useMemo(() => {
    if (inputMode === 'json') {
      try {
        const parsed: unknown = JSON.parse(jsonText.trim() || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return formatMearlCliCommand(
          selectedSpec.action,
          parsed as Record<string, unknown>,
          browser.browserId,
        );
      } catch {
        return null;
      }
    }
    const { payload } = buildActionPayload(selectedSpec, currentValues, selectedTabId);
    return formatMearlCliCommand(selectedSpec.action, payload, browser.browserId);
  }, [inputMode, jsonText, selectedSpec, currentValues, selectedTabId, browser.browserId]);

  const handleCopyLiveCommand = async () => {
    if (!liveCommand) return;
    const ok = await copyToClipboard(liveCommand);
    if (!ok || !mountedRef.current) return;
    if (copiedCommandTimerRef.current !== null) {
      window.clearTimeout(copiedCommandTimerRef.current);
    }
    setCopiedCommand(true);
    copiedCommandTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setCopiedCommand(false);
      copiedCommandTimerRef.current = null;
    }, 1800);
  };

  const handleSelectTab = (tabId: number) => {
    setSelectedTabId(tabId);
    setTabMenuOpen(false);
    if (inputMode === 'json') {
      syncJsonFromForm(selectedSpec, currentValues, tabId);
    }
  };

  const prereqBar =
    inputMode === 'form' &&
    hasPrereqBar(selectedSpec, currentValues, selectedTabId, tabs, prereqCache) ? (
      <BrowserActionPrereqBar
        key={`${browser.browserId}:${selectedSpec.id}:${selectedTabId ?? 'none'}`}
        spec={selectedSpec}
        values={currentValues}
        selectedTabId={selectedTabId}
        tabs={tabs}
        cache={prereqCache}
        onChangeValue={handleChangeField}
        onInvokeHelper={invokePrerequisiteHelper}
        onQuickRun={payload => executePayload(selectedSpec, payload)}
      />
    ) : null;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg-primary">
      {/* Unified Header (Browser / Tab breadcrumb + Quick actions) */}
      <div className="flex items-center justify-between gap-1.5 border-b border-border bg-toolbar px-2 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            onClick={onBack}
            title={t('browserConsoleBack')}
            aria-label={t('browserConsoleBack')}
            className={clsx(
              'shrink-0 cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
              FOCUS_RING,
            )}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-green-500" aria-hidden="true" />

          {showBrowserSwitcher ? (
            <div ref={browserMenuRef} className="relative shrink-0">
              <button
                type="button"
                aria-label={t('browserConsoleSwitchBrowser')}
                aria-haspopup="listbox"
                aria-expanded={browserMenuOpen}
                onClick={() => {
                  setTabMenuOpen(false);
                  setBrowserMenuOpen(value => !value);
                }}
                className={clsx(
                  'flex h-[22px] max-w-44 cursor-pointer items-center gap-1 rounded px-1.5 text-xs font-medium text-text-primary transition-colors hover:bg-bg-hover',
                  FOCUS_RING,
                )}
              >
                <span className="truncate">{browser.name}</span>
                {browser.type === 'managed' && (
                  <span className="hidden shrink-0 rounded-sm bg-blue-600/10 px-1 py-px text-3xs font-normal text-blue-600 md:inline dark:text-blue-400">
                    {browser.provider.name}
                  </span>
                )}
                <ChevronDown
                  className={clsx(
                    'h-3 w-3 shrink-0 text-text-secondary transition-transform',
                    browserMenuOpen && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
              </button>
              {browserMenuOpen && (
                <div
                  role="listbox"
                  aria-label={t('browserConsoleSwitchBrowser')}
                  className="absolute left-0 top-full z-30 mt-1 min-w-48 max-w-64 overflow-hidden rounded-md border border-border bg-bg-primary py-1 shadow-lg"
                >
                  {connectedBrowsers.map(item => {
                    const selected = item.browserId === browser.browserId;
                    return (
                      <button
                        key={item.browserId}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setBrowserMenuOpen(false);
                          if (!selected) onSelectBrowser(item.browserId);
                        }}
                        className={clsx(
                          'flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-2xs transition-colors hover:bg-bg-hover focus-visible:ring-inset',
                          FOCUS_RING,
                          selected && 'bg-bg-selected font-medium',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-green-500" />
                          <span className="truncate text-text-primary">{item.name}</span>
                          {item.type === 'managed' && (
                            <span className="shrink-0 rounded-sm bg-blue-600/10 px-1 py-px text-3xs font-normal text-blue-600 dark:text-blue-400">
                              {item.provider.name}
                            </span>
                          )}
                        </span>
                        {selected && (
                          <Check className="h-3 w-3 shrink-0 text-blue-600 dark:text-blue-400" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="flex shrink-0 items-center gap-1 px-0.5">
              <h2 className="max-w-36 truncate text-xs font-medium text-text-primary">
                {browser.name}
              </h2>
              {browser.type === 'managed' && (
                <span className="hidden shrink-0 rounded-sm bg-blue-600/10 px-1 py-px text-3xs text-blue-600 md:inline dark:text-blue-400">
                  {browser.provider.name}
                </span>
              )}
            </div>
          )}

          <span
            className="shrink-0 select-none px-0.5 text-xs text-text-secondary/40"
            aria-hidden="true"
          >
            /
          </span>

          {/* Target Tab Popover */}
          {contextLoading && tabs.length === 0 ? (
            <span className="flex h-[22px] min-w-0 items-center gap-1 px-1 text-2xs text-text-secondary">
              <LoaderCircle className="h-3 w-3 shrink-0 animate-spin" />
              <span className="truncate">{t('browserConsoleTabLoading')}</span>
            </span>
          ) : tabs.length > 0 ? (
            <div ref={tabMenuRef} className="relative min-w-0 max-w-md flex-1">
              <button
                type="button"
                aria-label={t('browserConsoleTabLabel')}
                aria-haspopup="listbox"
                aria-expanded={tabMenuOpen}
                data-selected-tab={selectedTabId === null ? '' : String(selectedTabId)}
                title={
                  selectedTab
                    ? `${formatTabSummary(selectedTab)}${selectedTab.url ? `\n${selectedTab.url}` : ''}`
                    : t('browserConsoleTabLabel')
                }
                onClick={() => {
                  setBrowserMenuOpen(false);
                  setTabMenuOpen(value => !value);
                }}
                className={clsx(
                  'flex h-[22px] max-w-full cursor-pointer items-center gap-1 rounded px-1.5 text-2xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                  FOCUS_RING,
                )}
              >
                <span className="truncate text-text-primary">
                  {selectedTab ? formatTabSummary(selectedTab) : t('browserConsoleTabLabel')}
                </span>
                <ChevronDown
                  className={clsx(
                    'h-3 w-3 shrink-0 text-text-secondary transition-transform',
                    tabMenuOpen && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
              </button>
              {tabMenuOpen && (
                <div
                  role="listbox"
                  aria-label={t('browserConsoleTabLabel')}
                  className="absolute left-0 top-full z-30 mt-1 max-h-72 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-border bg-bg-primary py-1 shadow-lg"
                >
                  {tabs.map(tab => {
                    const selected = tab.tabId === selectedTabId;
                    return (
                      <button
                        key={tab.tabId}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        data-tab-id={String(tab.tabId)}
                        onClick={() => handleSelectTab(tab.tabId)}
                        className={clsx(
                          'flex w-full cursor-pointer items-start justify-between gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-bg-hover focus-visible:ring-inset',
                          FOCUS_RING,
                          selected && 'bg-bg-selected',
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="shrink-0 font-mono text-3xs text-text-secondary">
                              #{tab.tabId}
                            </span>
                            <span className="truncate text-2xs font-medium text-text-primary">
                              {tab.title?.trim() || tab.url?.trim() || `Tab ${tab.tabId}`}
                            </span>
                            {tab.active && (
                              <span className="shrink-0 rounded-sm bg-green-500/15 px-1 text-3xs text-green-700 dark:text-green-400">
                                {t('browserConsoleTabActive')}
                              </span>
                            )}
                          </span>
                          {tab.url && (
                            <span className="mt-0.5 block truncate font-mono text-3xs text-text-secondary">
                              {tab.url}
                            </span>
                          )}
                        </span>
                        {selected && (
                          <Check className="mt-0.5 h-3 w-3 shrink-0 text-blue-600 dark:text-blue-400" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <span className="flex h-[22px] min-w-0 items-center truncate px-1 text-2xs text-text-secondary">
              {t('browserConsoleTabEmpty')}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {headerActions}
          {openTabSpec && (
            <button
              type="button"
              onClick={() => selectAction(openTabSpec)}
              title={t('browserConsoleTabOpenQuick')}
              aria-label={t('browserConsoleTabOpenQuick')}
              className={clsx(
                'cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                FOCUS_RING,
              )}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            disabled={contextLoading}
            onClick={() => void refreshContext()}
            title={t('browserConsoleTabRefresh')}
            aria-label={t('browserConsoleTabRefresh')}
            className={clsx(
              'cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:opacity-50',
              FOCUS_RING,
            )}
          >
            <RefreshCw className={clsx('h-3.5 w-3.5', contextLoading && 'animate-spin')} />
          </button>
        </div>
      </div>

      {contextError && (
        <div
          role="alert"
          className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-2xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-300"
        >
          {contextError}
        </div>
      )}

      {/* Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Action Sidebar */}
        <aside className="flex w-36 shrink-0 flex-col border-r border-border bg-bg-list md:w-44">
          <div className="p-1.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-text-secondary" />
              <input
                type="text"
                value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape' && searchQuery) {
                    event.stopPropagation();
                    setSearchQuery('');
                  }
                }}
                placeholder={t('browserConsoleSearchPlaceholder')}
                className="h-6 w-full rounded border border-border bg-bg-primary pl-6 pr-6 text-2xs text-text-primary placeholder:text-text-secondary/75 focus-visible:border-accent-blue focus-visible:ring-1 focus-visible:ring-accent-blue"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={t('cancel')}
                  className={clsx(
                    'absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer rounded text-text-secondary hover:text-text-primary',
                    FOCUS_RING,
                  )}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <nav className="min-h-0 flex-1 overflow-y-auto pb-2">
            {filteredGroups.length === 0 ? (
              <div className="px-3 py-4 text-center text-3xs text-text-secondary">
                {t('browserConsoleNoActions')}
              </div>
            ) : (
              filteredGroups.map((group, index) => (
                <div key={group.category} className={clsx(index > 0 && 'mt-2')}>
                  <div className="px-2.5 pb-0.5 pt-0.5 text-3xs font-medium text-text-secondary/70">
                    {categoryLabel(group.category)}
                  </div>
                  <div className="space-y-px px-1.5">
                    {group.items.map(spec => {
                      const active = spec.id === selectedSpec.id;
                      return (
                        <button
                          key={spec.id}
                          type="button"
                          data-action={spec.action}
                          title={`${spec.action} — ${localizeText(spec.description)}`}
                          onClick={() => selectAction(spec)}
                          aria-current={active ? 'true' : undefined}
                          className={clsx(
                            'flex w-full cursor-pointer items-center rounded px-2 py-1 text-left text-2xs transition-colors',
                            FOCUS_RING,
                            active
                              ? 'bg-blue-600/10 font-medium text-blue-700 dark:bg-blue-500/20 dark:text-blue-300'
                              : 'text-text-primary hover:bg-bg-hover',
                          )}
                        >
                          <span className="truncate">{localizeText(spec.label)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </nav>
        </aside>

        {/* Right Execution Workbench */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-bg-primary">
          {/* Action Form Area */}
          <div
            className={clsx(
              'overflow-y-auto border-b px-3 py-2.5',
              resultExpanded
                ? 'max-h-[48%] shrink-0 border-border'
                : 'min-h-0 flex-1 border-transparent',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-1.5">
                <h3 className="truncate text-xs font-medium text-text-primary">
                  {localizeText(selectedSpec.label)}
                </h3>
                <code className="shrink-0 font-mono text-3xs text-text-secondary">
                  {selectedSpec.action}
                </code>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {selectedSpec.fields.length > 0 && (
                  <button
                    type="button"
                    onClick={handleResetForm}
                    title={t('browserConsoleResetForm')}
                    aria-label={t('browserConsoleResetForm')}
                    className={clsx(
                      'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary',
                      FOCUS_RING,
                    )}
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                )}

                <div className="flex h-6 items-center rounded border border-border bg-bg-secondary p-0.5">
                  <button
                    type="button"
                    onClick={() => handleModeChange('form')}
                    className={clsx(
                      'flex h-full cursor-pointer items-center rounded-sm px-1.5 text-3xs transition-colors',
                      FOCUS_RING,
                      inputMode === 'form'
                        ? 'bg-bg-primary font-medium text-text-primary shadow-2xs dark:bg-bg-hover'
                        : 'text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {t('browserConsoleModeForm')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeChange('json')}
                    className={clsx(
                      'flex h-full cursor-pointer items-center rounded-sm px-1.5 text-3xs transition-colors',
                      FOCUS_RING,
                      inputMode === 'json'
                        ? 'bg-bg-primary font-medium text-text-primary shadow-2xs dark:bg-bg-hover'
                        : 'text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {t('browserConsoleModeJson')}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={running}
                  onClick={() => void runAction()}
                  title={t('browserConsoleRunShortcut')}
                  className="flex h-6 cursor-pointer items-center gap-1 rounded bg-blue-600 px-2.5 text-2xs font-medium text-white transition-colors hover:bg-blue-700 focus-visible:ring-2 focus-visible:ring-accent-blue disabled:opacity-60"
                >
                  {running ? (
                    <LoaderCircle className="h-3 w-3 animate-spin" />
                  ) : (
                    <Play className="h-3 w-3" />
                  )}
                  <span>{t('browserConsoleRun')}</span>
                </button>
              </div>
            </div>

            <p className="mt-0.5 text-3xs text-text-secondary">
              {localizeText(selectedSpec.description)}
            </p>

            <BrowserActionForm
              key={selectedSpec.id}
              spec={selectedSpec}
              mode={inputMode}
              values={currentValues}
              jsonText={jsonText}
              capabilities={capabilities}
              prereqBar={prereqBar}
              onChangeValue={handleChangeField}
              onChangeJsonText={next => {
                setFormError(null);
                setJsonDirty(true);
                setJsonText(next);
              }}
              onRun={() => void runAction()}
            />

            {formError && (
              <div
                role="alert"
                className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-3xs text-red-600 dark:border-red-900 dark:bg-red-950/60 dark:text-red-400"
              >
                {formError}
              </div>
            )}

            {/* CLI Command Preview & Copy */}
            <div className="mt-2.5 flex items-start gap-1.5 rounded bg-bg-secondary/60 px-2 py-1">
              <span
                className="shrink-0 select-none font-mono text-3xs leading-5 text-text-secondary/60"
                aria-hidden="true"
              >
                $
              </span>
              {liveCommand ? (
                <code
                  data-testid="browser-console-cli-command"
                  role="button"
                  tabIndex={0}
                  aria-expanded={commandExpanded}
                  title={liveCommand}
                  onClick={() => {
                    if (!window.getSelection()?.toString()) {
                      setCommandExpanded(value => !value);
                    }
                  }}
                  onKeyDown={event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setCommandExpanded(value => !value);
                    }
                  }}
                  className={clsx(
                    'min-w-0 flex-1 cursor-pointer select-text rounded font-mono text-3xs leading-5 transition-colors hover:text-text-primary',
                    FOCUS_RING,
                    commandExpanded
                      ? 'whitespace-pre-wrap break-all text-text-primary'
                      : 'truncate text-text-secondary',
                  )}
                >
                  {liveCommand}
                </code>
              ) : (
                <span className="min-w-0 flex-1 truncate font-mono text-3xs leading-5 text-text-secondary/70">
                  {t('browserConsoleCommandInvalid')}
                </span>
              )}
              <button
                type="button"
                disabled={!liveCommand}
                onClick={() => void handleCopyLiveCommand()}
                title={copiedCommand ? t('browserConsoleCopied') : t('browserConsoleCopyCommand')}
                aria-label={t('browserConsoleCopyCommand')}
                className={clsx(
                  'flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:opacity-40',
                  FOCUS_RING,
                )}
              >
                {copiedCommand ? (
                  <Check className="h-3 w-3 text-green-600 dark:text-green-400" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            </div>
          </div>

          {/* Result Area */}
          <BrowserActionResult
            execution={currentExecution}
            running={running}
            expanded={resultExpanded}
            selectedTabId={selectedTabId}
            onToggleExpanded={() => setResultExpanded(value => !value)}
            onSelectTab={handleSelectTab}
            onUseRef={handleUseRef}
          />
        </div>
      </div>
    </div>
  );
}

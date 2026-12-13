import { nativeHostServiceUpdateInfo } from '../../../shared/extensionServiceRequest';
import { useControlSessions } from './ControlSessions';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, AlertTriangle, Laptop, LoaderCircle, RefreshCw } from 'lucide-react';
import type {
  BrowserInfo,
  BrowserJsonValue,
  BrowserLaunchParams,
  ManagedBrowserInfo,
  BrowserProviderOpenOperation,
} from '@mearl/browser-core';
import { clsx } from 'clsx';
import { requestBrowserManager, type BrowserProviderSummary } from '../../../shared/browserManager';
import { readStoredBrowserId } from '../../../shared/browserIdentity';
import {
  NativeHostUpdateGuide,
  type NativeHostUpdateInfo,
} from '../../panel/components/NativeHostUpdateGuide';
import { useLaunchIdentities } from '../../panel/hooks/useLaunchIdentities';
import { t } from '../../panel/utils/i18n';
import { showToast } from '../../panel/utils/toast';
import { cookieSyncSelectionToPayload, type CookieSyncSelection } from './CookieSyncScope';
import { type BrowserRowAction, BrowserRow } from './BrowserRow';
import { BrowserConsole } from './BrowserConsole';
import { LaunchForm } from './BrowserLaunchForm';
import { CookieSyncModal } from './BrowserAccountPicker';

const PAIRING_REFRESH_INTERVAL_MS = 2_000;
const BROWSER_MANAGER_PROVIDERS_CACHE_KEY = 'mearl.popup.browserManager.providers';
function isCachedProviderSummary(value: unknown): value is BrowserProviderSummary {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  const provider = candidate.provider as Record<string, unknown> | undefined;
  const browserType = candidate.browserType as Record<string, unknown> | undefined;
  const inputSchema = browserType?.inputSchema as Record<string, unknown> | undefined;
  return Boolean(
    provider &&
    typeof provider.id === 'string' &&
    typeof provider.name === 'string' &&
    typeof provider.builtin === 'boolean' &&
    browserType &&
    typeof browserType.name === 'string' &&
    inputSchema &&
    inputSchema.type === 'object' &&
    inputSchema.properties &&
    typeof inputSchema.properties === 'object',
  );
}

// 同步恢复上次拉取的 Provider 定义，避免打开弹窗时因异步补齐标签页与字段导致明显跳动。
function readCachedProviders(): BrowserProviderSummary[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(BROWSER_MANAGER_PROVIDERS_CACHE_KEY) || '[]',
    );
    return Array.isArray(parsed) ? parsed.filter(isCachedProviderSummary) : [];
  } catch {
    return [];
  }
}

function cacheProviders(providers: BrowserProviderSummary[]): void {
  try {
    window.localStorage.setItem(BROWSER_MANAGER_PROVIDERS_CACHE_KEY, JSON.stringify(providers));
  } catch {
    // 存储不可用时仅在当前会话内保留 Provider 列表。
  }
}

interface BrowserManagerProps {
  onBack?: () => void;
  headerActions?: ReactNode;
  accountsEnabled?: boolean;
}

export function BrowserManager({
  accountsEnabled = false,
  onBack,
  headerActions,
}: BrowserManagerProps) {
  const controlSessions = useControlSessions();
  const [browsers, setBrowsers] = useState<BrowserInfo[]>([]);
  const [currentBrowserId, setCurrentBrowserId] = useState<string>();
  const [providers, setProviders] = useState<BrowserProviderSummary[]>(() => readCachedProviders());
  const providersRequest = useRef<Promise<BrowserProviderSummary[]> | null>(null);
  const providersPrefetched = useRef(false);
  const accountsRequested = useRef(false);
  const accountsState = useLaunchIdentities();
  const [loading, setLoading] = useState(true);
  const [showLoading, setShowLoading] = useState(false);
  useEffect(() => {
    if (!loading) {
      setShowLoading(false);
      return;
    }
    const timer = window.setTimeout(() => setShowLoading(true), 300);
    return () => window.clearTimeout(timer);
  }, [loading]);
  const [busyAction, setBusyAction] = useState<{
    browserId: string;
    action: BrowserRowAction | 'launch';
  } | null>(null);
  const [showLaunchForm, setShowLaunchForm] = useState(false);
  const [syncTarget, setSyncTarget] = useState<ManagedBrowserInfo | null>(null);
  const [consoleBrowserId, setConsoleBrowserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [nativeHostUpdate, setNativeHostUpdate] = useState<NativeHostUpdateInfo | null>(null);

  const refresh = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const result = await requestBrowserManager('list', {});
      // The list request starts the local handshake, which persists the ID on first use.
      const browserId = await readStoredBrowserId().catch(() => undefined);
      setBrowsers(result.browsers);
      setCurrentBrowserId(browserId);
      setWarnings(result.warnings ?? []);
      setNativeHostUpdate(null);
    } catch (cause) {
      const update = await nativeHostServiceUpdateInfo(cause);
      if (update) {
        setNativeHostUpdate(update);
      } else {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!browsers.some(browser => browser.status === 'pairing')) return;

    let refreshing = false;
    const timer = window.setInterval(() => {
      if (refreshing) return;
      refreshing = true;
      void refresh({ silent: true }).finally(() => {
        refreshing = false;
      });
    }, PAIRING_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [browsers, refresh]);

  const retryNativeHost = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await chrome.runtime.sendMessage({ action: 'resetAgentBridge' });
      if (!response?.success) {
        throw new Error(response?.error || 'Failed to reset Native Host');
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setLoading(false);
    }
  }, [refresh]);

  const launch = async (
    params: BrowserLaunchParams,
    operation: BrowserProviderOpenOperation = 'launch',
  ) => {
    setBusyAction({ browserId: 'launch', action: 'launch' });
    setError(null);
    try {
      const { provider, providerOptions, ...options } = params;
      const launchOptions = (providerOptions ?? options) as Record<string, BrowserJsonValue>;
      await requestBrowserManager('launch', {
        operation,
        provider: provider ?? 'local',
        providerOptions: launchOptions,
      });
      setShowLaunchForm(false);
      showToast(
        launchOptions.copyCookieDomains
          ? t('browserManagerSyncLoginDone')
          : operation === 'attach'
            ? t('browserManagerAttached')
            : t('browserManagerLaunchDone'),
        'success',
      );
      await refresh();
    } finally {
      setBusyAction(null);
    }
  };

  const configureProvider = async (provider: string, options: Record<string, BrowserJsonValue>) => {
    await requestBrowserManager('configure', { provider, options });
  };

  const loadProviders = useCallback(
    async ({ reportError = false }: { reportError?: boolean } = {}) => {
      if (!providersRequest.current) {
        const request = requestBrowserManager('providers', {})
          .then(result => {
            const next = result.providers;
            cacheProviders(next);
            setProviders(current =>
              JSON.stringify(current) === JSON.stringify(next) ? current : next,
            );
            return next;
          })
          .finally(() => {
            if (providersRequest.current === request) providersRequest.current = null;
          });
        providersRequest.current = request;
      }
      try {
        await providersRequest.current;
      } catch (cause) {
        if (reportError) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    },
    [],
  );

  const prefetchProviders = useCallback(() => {
    if (nativeHostUpdate || providersPrefetched.current) return;
    providersPrefetched.current = true;
    void loadProviders();
  }, [loadProviders, nativeHostUpdate]);

  const openLaunchForm = async () => {
    providersPrefetched.current = true;
    setShowLaunchForm(true);
    setError(null);
    if (accountsEnabled) {
      void (accountsRequested.current ? accountsState.retryItems() : accountsState.requestItems());
      accountsRequested.current = true;
    }
    await loadProviders({ reportError: true });
  };

  const handleAction = async (action: BrowserRowAction, browser: BrowserInfo) => {
    if (action === 'sync') {
      if (browser.type === 'managed') setSyncTarget(browser);
      return;
    }

    setBusyAction({ browserId: browser.browserId, action });
    setError(null);
    try {
      if (browser.type !== 'managed') {
        return;
      } else if (action === 'close') {
        await requestBrowserManager('close', { browser: browser.browserId });
        showToast(t('browserManagerCloseDone'), 'success');
      } else if (action === 'cleanup') {
        await requestBrowserManager('close', {
          browser: browser.browserId,
          deleteProfile: true,
        });
        showToast(t('browserManagerCleanupDone'), 'success');
      } else if (action === 'detach') {
        await requestBrowserManager('detach', { browser: browser.browserId });
        showToast(t('browserManagerDetachDone'), 'success');
      } else if (action === 'access') {
        const result = await requestBrowserManager('access', { browser: browser.browserId });
        await navigator.clipboard.writeText(result.browserAccess.url);
        showToast(t('browserManagerCopyAccessDone'), 'success');
      } else {
        await requestBrowserManager('start', { browser: browser.browserId });
        showToast(t('browserManagerLaunchDone'), 'success');
      }
      if (action !== 'access') await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  };

  const syncBrowser = async (selection: CookieSyncSelection) => {
    if (!syncTarget) return;
    setBusyAction({ browserId: syncTarget.browserId, action: 'sync' });
    setError(null);
    try {
      await requestBrowserManager('syncCookies', {
        browser: syncTarget.browserId,
        scope: cookieSyncSelectionToPayload(selection),
      });
      showToast(t('browserManagerSyncLoginDone'), 'success');
      setSyncTarget(null);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusyAction(null);
    }
  };

  const connectedBrowsers = browsers.filter(browser => browser.status === 'connected');
  const consoleBrowser = consoleBrowserId
    ? (connectedBrowsers.find(browser => browser.browserId === consoleBrowserId) ?? null)
    : null;

  useEffect(() => {
    if (!loading && consoleBrowserId && !consoleBrowser) {
      setConsoleBrowserId(null);
    }
  }, [loading, consoleBrowserId, consoleBrowser]);

  if (consoleBrowser) {
    return (
      <BrowserConsole
        browser={consoleBrowser}
        isCurrent={consoleBrowser.browserId === currentBrowserId}
        connectedBrowsers={connectedBrowsers}
        headerActions={headerActions}
        onSelectBrowser={setConsoleBrowserId}
        onBack={() => {
          setConsoleBrowserId(null);
          void controlSessions.refresh();
        }}
      />
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg-primary">
      <div className="flex items-center justify-between border-b border-border bg-toolbar px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              title={t('toolboxBack')}
              aria-label={t('toolboxBack')}
              className="shrink-0 cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="shrink-0 text-xs font-medium text-text-primary">
              {t('browserManagerTitle')}
            </h2>
            <p className="truncate text-3xs text-text-secondary">
              {t('browserManagerDescription')}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {headerActions}
          <button
            type="button"
            disabled={loading}
            onClick={() => void Promise.all([refresh(), controlSessions.refresh()])}
            className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:cursor-wait disabled:opacity-50"
            title={t('browserManagerRefresh')}
            aria-label={t('browserManagerRefresh')}
          >
            <RefreshCw
              className={clsx(
                'h-3.5 w-3.5',
                loading && showLoading && browsers.length > 0 && 'animate-spin',
              )}
            />
          </button>
          <button
            type="button"
            disabled={Boolean(nativeHostUpdate)}
            onPointerEnter={prefetchProviders}
            onFocus={prefetchProviders}
            onClick={() => void openLaunchForm()}
            className="flex cursor-pointer items-center gap-1 rounded bg-blue-600 px-1.5 py-0.5 text-2xs font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('browserManagerNew')}
          </button>
        </div>
      </div>

      {error && (
        <div className="border-b border-red-200 bg-red-50 px-3 py-1.5 text-xxs text-red-600 dark:border-red-900 dark:bg-red-950 dark:text-red-400">
          {error}
        </div>
      )}

      {controlSessions.error && !nativeHostUpdate && (
        <div
          role="alert"
          className="border-b border-border px-3 py-1.5 text-3xs text-red-600 dark:text-red-400"
        >
          {controlSessions.error}
        </div>
      )}

      {warnings.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xxs text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
          {warnings.map(warning => (
            <div key={warning} className="flex items-start gap-1.5">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span className="select-text break-all">{warning}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex-1 overflow-auto">
        {nativeHostUpdate ? (
          <NativeHostUpdateGuide
            context="browser-manager"
            update={nativeHostUpdate}
            retry={retryNativeHost}
          />
        ) : loading && browsers.length === 0 ? (
          showLoading ? (
            <div
              role="status"
              className="flex h-full items-center justify-center gap-2 text-xs text-text-secondary"
            >
              <LoaderCircle className="h-4 w-4 animate-spin" />
              {t('browserManagerLoading')}
            </div>
          ) : null
        ) : browsers.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <Laptop className="mb-1.5 h-6 w-6 text-text-secondary/40" />
            <div className="text-xs text-text-primary">{t('browserManagerEmpty')}</div>
            <div className="mt-1 max-w-xs text-3xs leading-4 text-text-secondary">
              {t('browserManagerEmptyHint')}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-border border-b border-border bg-bg-primary">
            {browsers.map(browser => (
              <BrowserRow
                key={browser.browserId}
                browser={browser}
                isCurrent={browser.browserId === currentBrowserId}
                controlSessions={controlSessions}
                busyAction={
                  busyAction?.browserId === browser.browserId
                    ? (busyAction.action as BrowserRowAction)
                    : null
                }
                onAction={(action, target) => void handleAction(action, target)}
                onOpenConsole={target => setConsoleBrowserId(target.browserId)}
              />
            ))}
          </div>
        )}
      </div>

      {showLaunchForm && (
        <LaunchForm
          busy={busyAction?.browserId === 'launch'}
          accountsEnabled={accountsEnabled}
          accounts={accountsState.items}
          accountsInitialized={accountsState.initialized}
          accountsLoading={accountsState.loading}
          accountsError={accountsState.error}
          requestAccounts={accountsState.requestItems}
          retryAccounts={accountsState.retryItems}
          providers={providers}
          onCancel={() => setShowLaunchForm(false)}
          onLaunch={launch}
          onConfigure={configureProvider}
        />
      )}
      {syncTarget && (
        <CookieSyncModal
          browser={syncTarget}
          busy={busyAction?.browserId === syncTarget.browserId && busyAction.action === 'sync'}
          onCancel={() => setSyncTarget(null)}
          onSync={syncBrowser}
        />
      )}
    </div>
  );
}

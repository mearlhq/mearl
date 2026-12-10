import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readAccountList, refreshAccountList, withAccountAutoLogin } from '../utils/accounts';
import type { AccountListItem } from '../../../shared/types';
import { t } from '../utils/i18n';
import { accountHistoryKey, accountStateStorageKeys } from '../../../shared/browserUiSettings';
import {
  accountPermissionUrl,
  browserHostPermissionError,
} from '../../../shared/browserCapabilityPermissions';
import { getBrowserUiSettingsCacheScope, useBrowserUiSettings } from '../utils/browserUiSettings';
import { missingPresetPermissions } from '../../../shared/presetPermissions';
import {
  PROXY_PERMISSION_STORAGE_KEY,
  DISABLED_BUILTIN_ORIGINS_STORAGE_KEY,
  AGENT_ALLOW_ALL_DOMAINS_STORAGE_KEY,
} from '../../../shared/proxyPermissions';

interface UseAccountsResult {
  accounts: AccountListItem[];
  initialized: boolean;
  loading: boolean;
  error: string;
  requestAccounts: () => Promise<void>;
  retryAccounts: (options?: { requestPermission?: boolean }) => Promise<void>;
}

export function useAccounts(
  readCachedAccounts = false,
  { includeExpired = false } = {},
): UseAccountsResult {
  const settings = useBrowserUiSettings();
  const cacheScope = getBrowserUiSettingsCacheScope(settings);
  const { cacheKey } = accountStateStorageKeys(settings);
  const [rows, setRows] = useState<AccountListItem[]>([]);
  const generation = useRef(0);
  const fetching = useRef<Promise<void> | undefined>(undefined);
  const [requested, setRequested] = useState(false);
  const needsCachedAccounts = requested || readCachedAccounts;
  const [initialized, setInitialized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const accountLogin = settings.logins?.accounts?.url;
  const accountPermissionOrigins = settings.accountPermissionOrigins;
  const permissionUrl = accountPermissionUrl(accountLogin, error);
  const permissionOrigin = permissionUrl?.origin;
  useEffect(() => {
    generation.current++;
    fetching.current = undefined;
    setInitialized(false);
    setRows([]);
    setLoading(false);
    setError('');
    return () => {
      generation.current++;
    };
  }, [settings]);
  useEffect(() => {
    if (!needsCachedAccounts) return;
    let read = 0;
    let active = true;
    const update = async () => {
      const accepted = ++read;
      const result = await readAccountList(cacheScope);
      if (!active || accepted !== read) return;
      setRows(result.success ? (result.data ?? []) : []);
      setInitialized(true);
    };
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && (cacheKey in changes || accountHistoryKey(cacheKey) in changes))
        void update();
    };
    chrome.storage.onChanged.addListener(onChanged);
    void update();
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [needsCachedAccounts, cacheKey, cacheScope, settings]);
  const accounts = useMemo(
    () => (includeExpired ? rows : rows.filter(account => !account.expired)),
    [includeExpired, rows],
  );

  const doFetch = useCallback(async () => {
    const accepted = generation.current;
    setLoading(true);
    try {
      if (accountLogin && accountPermissionOrigins) {
        const missing = await missingPresetPermissions(accountPermissionOrigins);
        if (accepted !== generation.current) return;
        if (missing.missingOrigins.length || missing.missingAuthorization.length) {
          setError(browserHostPermissionError(new URL(accountLogin)));
          return;
        }
      }
      setError('');
      const { result } = await withAccountAutoLogin(() => refreshAccountList(cacheScope));
      if (accepted === generation.current && !result.success)
        setError(result.error || t('accountRequestFailed'));
    } catch (requestError) {
      if (accepted !== generation.current) return;
      console.error('[Accounts] Failed to fetch accounts:', requestError);
      setError(requestError instanceof Error ? requestError.message : t('accountRequestFailed'));
    } finally {
      if (accepted === generation.current) {
        fetching.current = undefined;
        setLoading(false);
      }
    }
  }, [accountLogin, accountPermissionOrigins, cacheScope]);

  const requestAccounts = useCallback(() => {
    setRequested(true);
    return fetching.current ?? (fetching.current = doFetch());
  }, [doFetch]);

  useEffect(() => {
    if (!permissionOrigin) return;
    let active = true;
    const recover = async () => {
      try {
        const missing = await missingPresetPermissions(
          accountPermissionOrigins ?? [`${permissionOrigin}/*`],
        );
        if (active && !missing.missingOrigins.length && !missing.missingAuthorization.length)
          await requestAccounts();
      } catch {
        // Keep the existing error and explicit retry when permission inspection fails.
      }
    };
    const onAdded = () => void recover();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (
        area === 'sync' &&
        [
          PROXY_PERMISSION_STORAGE_KEY,
          DISABLED_BUILTIN_ORIGINS_STORAGE_KEY,
          AGENT_ALLOW_ALL_DOMAINS_STORAGE_KEY,
        ].some(key => Object.hasOwn(changes, key))
      )
        void recover();
    };
    const added = chrome.permissions.onAdded as chrome.events.Event<
      (permissions: chrome.permissions.Permissions) => void
    >;
    added.addListener(onAdded);
    chrome.storage.onChanged.addListener(onChanged);
    // A grant can complete before the failed request reaches this mounted UI.
    void recover();
    return () => {
      active = false;
      added.removeListener(onAdded);
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [permissionOrigin, accountPermissionOrigins, requestAccounts]);

  const retryAccounts = useCallback(
    async ({ requestPermission = false } = {}) => {
      const accepted = generation.current;
      if (requestPermission && permissionOrigin) {
        const result = await chrome.runtime
          .sendMessage({
            action: 'browserUiService',
            data: {
              operation: 'authorizeAccounts',
              origin: permissionOrigin,
              ...(accountPermissionOrigins ? { origins: accountPermissionOrigins } : {}),
            },
          })
          .catch(() => null);
        if (accepted !== generation.current || !result?.success) return;
      }
      const previous = fetching.current;
      if (previous) await previous;
      if (generation.current !== accepted) return;
      await requestAccounts();
    },
    [accountPermissionOrigins, requestAccounts, permissionOrigin],
  );

  return {
    accounts,
    initialized,
    loading,
    error: permissionUrl ? t('accountsPermissionRequired', permissionUrl.hostname) : error,
    requestAccounts,
    retryAccounts,
  };
}

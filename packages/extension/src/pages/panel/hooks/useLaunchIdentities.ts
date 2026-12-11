import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchLaunchIdentities,
  withLaunchIdentityAutoLogin,
  type LaunchIdentityOption,
} from '../utils/launchIdentities';
import { useBrowserUiSettings } from '../utils/browserUiSettings';
import { t } from '../utils/i18n';

interface UseLaunchIdentitiesResult {
  items: LaunchIdentityOption[];
  initialized: boolean;
  loading: boolean;
  error: string;
  requestItems: () => Promise<void>;
  retryItems: () => Promise<void>;
}

export function useLaunchIdentities(): UseLaunchIdentitiesResult {
  const settings = useBrowserUiSettings();
  const [items, setItems] = useState<LaunchIdentityOption[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const fetching = useRef<Promise<void> | undefined>(undefined);
  const loginService = settings.logins?.launchIdentities ? 'launchIdentities' : 'accounts';

  useEffect(() => {
    generation.current++;
    fetching.current = undefined;
    setItems([]);
    setInitialized(false);
    setLoading(false);
    setError('');
    return () => {
      generation.current++;
    };
  }, [settings]);

  const doFetch = useCallback(async () => {
    const accepted = generation.current;
    setLoading(true);
    setError('');
    try {
      const cached = await fetchLaunchIdentities({ cachedOnly: true });
      if (accepted !== generation.current) return;
      if (cached.success && cached.data?.length) {
        setItems(cached.data);
        setInitialized(true);
      }
      const { result } = await withLaunchIdentityAutoLogin(
        () => fetchLaunchIdentities(),
        loginService,
      );
      if (accepted !== generation.current) return;
      if (result.success && result.data) {
        setItems(result.data);
        setInitialized(true);
      } else {
        setError(result.error || t('accountRequestFailed'));
        setInitialized(true);
      }
    } catch (requestError) {
      if (accepted !== generation.current) return;
      setError(requestError instanceof Error ? requestError.message : t('accountRequestFailed'));
      setInitialized(true);
    } finally {
      if (accepted === generation.current) {
        fetching.current = undefined;
        setLoading(false);
      }
    }
  }, [loginService]);

  const requestItems = useCallback(() => {
    return fetching.current ?? (fetching.current = doFetch());
  }, [doFetch]);

  const retryItems = useCallback(async () => {
    const accepted = generation.current;
    if (fetching.current) await fetching.current;
    if (generation.current !== accepted) return;
    await requestItems();
  }, [requestItems]);

  return {
    items,
    initialized,
    loading,
    error,
    requestItems,
    retryItems,
  };
}

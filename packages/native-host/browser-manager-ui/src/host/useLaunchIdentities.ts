import { useCallback, useState } from 'react';
import type { LaunchIdentityOption, LaunchIdentityResult } from './launchIdentities';
import { callHost } from './mearl';

export function useLaunchIdentities() {
  const [items, setItems] = useState<LaunchIdentityOption[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (cachedOnly = false) => {
    setLoading(true);
    setError(null);
    try {
      const result = await callHost<LaunchIdentityResult<LaunchIdentityOption[]>>(
        'host.browserManager.fetchLaunchIdentities',
        { cachedOnly },
      );
      if (result?.success && Array.isArray(result.data)) {
        setItems(result.data);
      } else if (result?.error) {
        setError(result.error);
      }
      setInitialized(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setInitialized(true);
    } finally {
      setLoading(false);
    }
  }, []);

  return {
    items,
    initialized,
    loading,
    error,
    requestItems: useCallback(() => load(false), [load]),
    retryItems: useCallback(() => load(false), [load]),
  };
}

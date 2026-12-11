import { callBrowserUiOperationResult, type BrowserUiProvider } from './browserUiSettings';
import { withSilentLogin } from './silentLogin';

export interface LaunchIdentityOption {
  id: string;
  label: string;
  subtitle?: string;
  provider?: BrowserUiProvider;
}

export interface LaunchIdentityResult<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export const LAUNCH_IDENTITY_LOGIN_REQUIRED = 'LOGIN_REQUIRED';

export function isLaunchIdentityLoginError(error?: string): boolean {
  return error === LAUNCH_IDENTITY_LOGIN_REQUIRED || error === 'ACCOUNT_LOGIN_REQUIRED';
}

export const withLaunchIdentityAutoLogin = <T extends { success: boolean; error?: string }>(
  operation: () => Promise<T>,
  loginService = 'launchIdentities',
) =>
  withSilentLogin({
    service: loginService,
    isLoginError: result => isLaunchIdentityLoginError(result.error),
    operation,
  });

function isLaunchIdentityOption(value: unknown): value is LaunchIdentityOption {
  const item = value as LaunchIdentityOption | undefined;
  return Boolean(
    item && typeof item.id === 'string' && item.id && typeof item.label === 'string' && item.label,
  );
}

export async function fetchLaunchIdentities({
  cachedOnly = false,
}: { cachedOnly?: boolean } = {}): Promise<LaunchIdentityResult<LaunchIdentityOption[]>> {
  try {
    const result = await callBrowserUiOperationResult<LaunchIdentityResult<unknown[]>>(
      'launchIdentities',
      { command: cachedOnly ? 'read' : 'list' },
    );
    if (!result.data?.success) {
      return { success: false, error: result.data?.error };
    }
    const items = Array.isArray(result.data.data)
      ? result.data.data.filter(isLaunchIdentityOption).map(item => ({
          ...item,
          provider: result.provider,
        }))
      : [];
    return { success: true, data: items };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function resolveLaunchIdentityUrl(
  id: string,
  provider?: BrowserUiProvider,
): Promise<LaunchIdentityResult<string>> {
  try {
    const result = await callBrowserUiOperationResult<
      LaunchIdentityResult<{ url?: string } | string>
    >('launchIdentities', { command: 'resolveLaunch', id }, { provider });
    if (!result.data?.success) {
      return { success: false, error: result.data?.error };
    }
    const url =
      typeof result.data.data === 'string'
        ? result.data.data
        : typeof result.data.data?.url === 'string'
          ? result.data.data.url
          : '';
    return url ? { success: true, data: url } : { success: false, error: 'Launch URL unavailable' };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

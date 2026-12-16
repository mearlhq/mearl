import { callHost } from './mearl';

export interface BrowserUiProvider {
  bundleId: string;
  revision: string;
}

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

export async function withLaunchIdentityAutoLogin<T extends { success: boolean; error?: string }>(
  operation: () => Promise<T>,
): Promise<{ result: T }> {
  return { result: await operation() };
}

export async function resolveLaunchIdentityUrl(
  id: string,
  provider?: BrowserUiProvider,
): Promise<LaunchIdentityResult<string>> {
  try {
    return await callHost<LaunchIdentityResult<string>>(
      'host.browserManager.resolveLaunchIdentity',
      { id, ...(provider ? { provider } : {}) },
    );
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

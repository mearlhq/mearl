import { authorizeBrowserCapabilityUrl } from './browserCapabilities';
import { invokeConfiguredBrowserOperation } from './browserUiService';
import { consumeAccountSsoInOffscreenDocument } from './accountSsoOffscreen';

const ATTEMPT_COOLDOWN_MS = 30_000;
type Provider = { bundleId: string; revision: string };

interface LoginAssistInspectResult {
  supported: boolean;
  available?: boolean;
  selector?: string;
  redirectUrl?: string;
}

interface LoginAssistExecuteResult {
  ssoUrl?: string;
  redirectUrl?: string;
}

export interface AccountAutoLoginResult {
  success: boolean;
  reason?: string;
}

const inFlightByTab = new Map<number, Promise<AccountAutoLoginResult>>();
const lastAttemptAtByTab = new Map<number, number>();

async function invokeLoginAssist<T>(
  command: 'inspect' | 'execute',
  url: string,
  provider?: Provider,
) {
  const result = await invokeConfiguredBrowserOperation(
    'loginAssist',
    { command, url },
    { provider },
  );
  const response = result.data as { success: boolean; data?: T; error?: string };
  if (!response || typeof response.success !== 'boolean') {
    throw new Error('Invalid login assist response');
  }
  return { ...response, provider: result.provider };
}

function safeRedirect(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

export async function accountAutoLoginAvailability(tabId: number, href: string) {
  if (
    inFlightByTab.has(tabId) ||
    Date.now() - (lastAttemptAtByTab.get(tabId) ?? 0) < ATTEMPT_COOLDOWN_MS
  )
    return { available: false };
  const result = await invokeLoginAssist<LoginAssistInspectResult>('inspect', href);
  const context = result.success ? result.data : undefined;
  if (
    !context?.supported ||
    !context.available ||
    typeof context.selector !== 'string' ||
    !context.selector ||
    context.selector.length > 512
  )
    return { available: false };
  return { available: true, selector: context.selector };
}

async function runAutoLogin(tabId: number, pageUrl: string): Promise<AccountAutoLoginResult> {
  const inspected = await invokeLoginAssist<LoginAssistInspectResult>('inspect', pageUrl);
  const context = inspected.success ? inspected.data : undefined;
  if (!context?.supported) return { success: false, reason: 'unsupported-page' };
  if (!context.available) return { success: false, reason: 'no-account' };

  lastAttemptAtByTab.set(tabId, Date.now());
  const executed = await invokeLoginAssist<LoginAssistExecuteResult>(
    'execute',
    pageUrl,
    inspected.provider,
  );
  const ssoUrl = executed.success ? executed.data?.ssoUrl : undefined;
  if (!executed.success || typeof ssoUrl !== 'string' || !ssoUrl) {
    return {
      success: false,
      reason: executed.error === 'INVALID_SSO_URL' ? 'invalid-ticket' : 'ticket-failed',
    };
  }
  let destination: URL;
  try {
    destination = await authorizeBrowserCapabilityUrl(ssoUrl);
  } catch {
    return { success: false, reason: 'invalid-ticket' };
  }
  if (destination.protocol !== 'https:') return { success: false, reason: 'invalid-ticket' };
  if (!(await consumeAccountSsoInOffscreenDocument(destination.href).catch(() => false))) {
    return { success: false, reason: 'navigation-failed' };
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const stillOnLogin = tab?.url
    ? await invokeLoginAssist<LoginAssistInspectResult>('inspect', tab.url, inspected.provider)
        .then(res => res.success && res.data?.supported === true)
        .catch(() => false)
    : false;
  if (!stillOnLogin) return { success: true, reason: 'page-left' };
  const redirect = safeRedirect(executed.data?.redirectUrl ?? context.redirectUrl);
  if (redirect) await chrome.tabs.update(tabId, { url: redirect });
  else await chrome.tabs.reload(tabId);
  return { success: true };
}

export function startAccountAutoLogin(
  tabId: number,
  href: string,
): Promise<AccountAutoLoginResult> {
  const current = inFlightByTab.get(tabId);
  if (current) return current;
  if (Date.now() - (lastAttemptAtByTab.get(tabId) ?? 0) < ATTEMPT_COOLDOWN_MS)
    return Promise.resolve({ success: false, reason: 'cooldown' });
  const task = runAutoLogin(tabId, href).finally(() => {
    if (inFlightByTab.get(tabId) === task) inFlightByTab.delete(tabId);
  });
  inFlightByTab.set(tabId, task);
  return task;
}

export function clearAccountAutoLoginTab(tabId: number) {
  inFlightByTab.delete(tabId);
  lastAttemptAtByTab.delete(tabId);
}

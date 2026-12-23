import type {
  BrowserAccessResult,
  BrowserCloseParams,
  BrowserInstanceInvokeAction,
  BrowserInstanceOperations,
  BrowserLaunchParams,
  BrowserManagementActionMap,
  BrowserProviderDefinition,
  BrowserProviderOperations,
  BrowserSessionOperations,
  ManagedBrowserInfo,
  OperationRequest,
  OperationResponse,
} from '@mearl/browser-core';
import type { LaunchIdentityOption } from './launchIdentities';

export interface MearlReadyInfo {
  locale?: string;
  theme?: 'light' | 'dark';
}

export interface MearlHeaderAction {
  id: string;
  label?: string;
  title?: string;
  icon?: 'refresh' | 'plus';
  variant?: 'icon' | 'primary' | 'secondary';
  disabled?: boolean;
  loading?: boolean;
}

export interface MearlPageHeader {
  subtitle?: string;
  actions?: MearlHeaderAction[];
}

interface MearlWindowSdk {
  ready(): Promise<MearlReadyInfo>;
  invoke(command: string, input?: Record<string, unknown>): Promise<unknown>;
  setHeader?(header: MearlPageHeader): void;
  onHeaderAction?(listener: (id: string) => void): () => void;
}

declare global {
  interface Window {
    mearl?: MearlWindowSdk;
  }
}

function getSdk(): MearlWindowSdk {
  if (!window.mearl) {
    throw new Error('Mearl toolbox bridge is unavailable');
  }
  return window.mearl;
}

export function waitMearlReady(): Promise<MearlReadyInfo> {
  return getSdk().ready();
}

export function callHost<T = unknown>(
  capability: string,
  input: Record<string, unknown> = {},
): Promise<T> {
  return getSdk().invoke(capability, input) as Promise<T>;
}

export type BrowserProviderSummary = BrowserProviderDefinition;

interface BrowserManagerRequestMap {
  list: BrowserManagementActionMap['browser_list'];
  'select-default': {
    request: { browser?: string };
    response: { defaultBrowserId: string | null };
  };
  launch: {
    request: BrowserLaunchParams & { operation: 'launch' | 'attach' };
    response: ManagedBrowserInfo;
  };
  close: { request: BrowserCloseParams; response: unknown };
  access: { request: { browser: string }; response: BrowserAccessResult };
  providers: BrowserProviderOperations['list'];
  configure: BrowserProviderOperations['configure'];
  launchForm: BrowserProviderOperations['launch_form'];
  start: BrowserInstanceOperations['start'];
  detach: BrowserInstanceOperations['detach'];
  syncCookies: BrowserInstanceOperations['sync_cookies'];
  invoke: {
    request: BrowserInstanceOperations['invoke']['request'];
    response: unknown;
  };
}

export type BrowserManagerOperation = keyof BrowserManagerRequestMap;
export type { BrowserInstanceInvokeAction };

export function requestBrowserManager<O extends BrowserManagerOperation>(
  operation: O,
  data: BrowserManagerRequestMap[O]['request'],
): Promise<BrowserManagerRequestMap[O]['response']> {
  return getSdk().invoke(operation, (data ?? {}) as Record<string, unknown>) as Promise<
    BrowserManagerRequestMap[O]['response']
  >;
}

export function requestBrowserSessions<R extends OperationRequest<BrowserSessionOperations>>(
  data: R,
): Promise<OperationResponse<BrowserSessionOperations, R>> {
  return getSdk().invoke('sessions', (data ?? {}) as Record<string, unknown>) as Promise<
    OperationResponse<BrowserSessionOperations, R>
  >;
}

export interface BrowserManagerHostContext {
  currentBrowserId?: string;
  accountsEnabled: boolean;
  launchIdentities: LaunchIdentityOption[];
}

export function getBrowserManagerContext(): Promise<BrowserManagerHostContext> {
  return callHost<BrowserManagerHostContext>('host.browserManager.context');
}

export interface HostTabSummary {
  id: number;
  url: string;
  title?: string;
  active?: boolean;
  currentWindow?: boolean;
}

export function listHostTabs(): Promise<HostTabSummary[]> {
  return callHost<HostTabSummary[]>('host.browserManager.listTabs');
}

export function focusHostTab(tabId: number): Promise<void> {
  return callHost<void>('host.browserManager.focusTab', { tabId });
}

export function requestHostOrigins(origins: string[]): Promise<boolean> {
  return callHost<boolean>('host.browserManager.requestOrigins', { origins });
}

export function setHostHeader(header: MearlPageHeader): void {
  window.mearl?.setHeader?.(header);
}

export function onHostHeaderAction(listener: (id: string) => void): () => void {
  return window.mearl?.onHeaderAction?.(listener) ?? (() => {});
}

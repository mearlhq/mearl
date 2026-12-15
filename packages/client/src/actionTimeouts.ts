import {
  DOMAIN_PERMISSION_ACTION_TIMEOUT_MS,
  PAGE_ACT_ACTIONS,
  PAGE_UPLOAD_FILE_TRANSFER_TIMEOUT_MS,
  resolveObservedActionTimeoutMs,
  type PageActAction,
} from '@mearl/browser-core';

const SEND_REQUEST_FILE_TRANSFER_TIMEOUT_MS = 120_000;
// Persistent Providers may need to synchronize remote state before closing an instance.
const BROWSER_CLOSE_TIMEOUT_SEC = 18 * 60;

const OBSERVED_PAGE_ACTIONS = new Set<PageActAction>(PAGE_ACT_ACTIONS);

export function resolveObservedActionTimeoutSec(data: Record<string, any>): number {
  const totalMs = resolveObservedActionTimeoutMs(data.observe);
  return Math.max(20, Math.ceil(totalMs / 1000));
}

export function resolveActionTimeoutSec(
  action: string,
  data: Record<string, any>,
  fallback = 15,
): number {
  if (action === 'request_permission')
    return Math.max(fallback, DOMAIN_PERMISSION_ACTION_TIMEOUT_MS / 1000);
  if (action === 'send_request') {
    const transferTimeoutMs =
      data.bodyFile !== undefined || (Array.isArray(data.files) && data.files.length > 0)
        ? SEND_REQUEST_FILE_TRANSFER_TIMEOUT_MS
        : 0;
    return Math.max(
      fallback,
      Math.ceil(((data.timeout ?? 30000) + transferTimeoutMs + 5000) / 1000),
    );
  }
  if (action === 'page_download')
    return Math.max(fallback, Math.ceil((Number(data.timeout ?? 30000) + 10000) / 1000));
  if (action === 'page_record' && data.operation === 'stop') return Math.max(fallback, 60);
  if (action === 'page_wait') {
    const waitMs = data.time ?? data.timeout ?? 10000;
    return Math.max(fallback, Math.ceil((Number(waitMs) + 5000) / 1000));
  }
  if (action === 'tab_open') return Math.max(fallback, 40);
  if (action === 'set_cookie' && data.reload === true) return Math.max(fallback, 40);
  if (action === 'browser_manage') {
    if (data.operation === 'launch' || data.operation === 'attach') return Math.max(fallback, 90);
    if (data.operation === 'close' || data.operation === 'detach')
      return Math.max(fallback, BROWSER_CLOSE_TIMEOUT_SEC);
  }
  if (action === 'run_actions') {
    const actions = Array.isArray(data.actions) ? data.actions : [{}];
    const timeoutSec = actions.reduce((total: number, step: Record<string, any>) => {
      const stepAction = String(step?.action ?? '');
      if (!stepAction || stepAction === 'run_actions') return total + 15;
      return total + resolveActionTimeoutSec(stepAction, step?.data ?? {}, 15);
    }, 0);
    return Math.max(fallback, timeoutSec);
  }
  // Page interaction actions observe by default, so the timeout must cover the observation and navigation window; with observe:false the action is bare and uses the default timeout
  const observedAction = OBSERVED_PAGE_ACTIONS.has(action as PageActAction);
  const observationEnabled =
    action === 'page_eval'
      ? data.observe !== null && typeof data.observe === 'object' && !Array.isArray(data.observe)
      : data.observe !== false;
  if (action === 'page_upload') {
    const actionTimeoutSec = observationEnabled ? resolveObservedActionTimeoutSec(data) : fallback;
    return Math.max(
      fallback,
      actionTimeoutSec + Math.ceil(PAGE_UPLOAD_FILE_TRANSFER_TIMEOUT_MS / 1000),
    );
  }
  if (observedAction && observationEnabled) {
    return Math.max(fallback, resolveObservedActionTimeoutSec(data));
  }
  return fallback;
}

import type { BrowserDetails, BrowserProviderObjectSchema } from './browserActionProtocol.js';

export const PROVIDER_TASK_SESSION_VERSION = 1;

/** The host injects this reserved launch parameter when creating a Provider task. */
export function declaresProviderTaskSessions(schema: BrowserProviderObjectSchema): boolean {
  const field = schema.properties.taskSession;
  return field?.type === 'object' && field.formHidden === true;
}

/** Operations on a page matched to the task's native target. */
const PROVIDER_TASK_EXTENSION_PAGE_ACTIONS = [
  'page_navigate',
  'page_snapshot',
  'page_inspect',
  'page_eval',
  'page_call_tool',
  'page_click',
  'page_drag',
  'page_type',
  'page_press',
  'page_scroll',
  'page_hover',
  'page_wait',
  'page_frames',
  'page_screenshot',
  'page_upload',
  'set_timezone',
  'set_device_emulation',
  'set_app_profile',
  'tab_checkpoint',
  'capture_checkpoint',
  'get_requests',
  'get_logs',
  'get_events',
  'set_mock',
  'get_mocks',
] as const;

/** Browser services authorized by the extension matched to a live task page. */
const PROVIDER_TASK_EXTENSION_BROWSER_ACTIONS = [
  'send_request',
  'get_cookie',
  'set_cookie',
  'request_permission',
] as const;

/** Session-scoped request rules isolated to the task's matched extension tabs. */
const PROVIDER_TASK_EXTENSION_SESSION_RULE_ACTIONS = ['set_rule', 'get_rules'] as const;

export const PROVIDER_TASK_EXTENSION_ACTIONS = [
  ...PROVIDER_TASK_EXTENSION_PAGE_ACTIONS,
  ...PROVIDER_TASK_EXTENSION_BROWSER_ACTIONS,
  ...PROVIDER_TASK_EXTENSION_SESSION_RULE_ACTIONS,
] as const;

export type ProviderTaskExtensionAction = (typeof PROVIDER_TASK_EXTENSION_ACTIONS)[number];
export function isProviderTaskExtensionAction(
  action: string,
): action is ProviderTaskExtensionAction {
  return (PROVIDER_TASK_EXTENSION_ACTIONS as readonly string[]).includes(action);
}

export function isProviderTaskExtensionBrowserAction(action: string): boolean {
  return (PROVIDER_TASK_EXTENSION_BROWSER_ACTIONS as readonly string[]).includes(action);
}

export function isProviderTaskExtensionSessionRuleAction(action: string): boolean {
  return (PROVIDER_TASK_EXTENSION_SESSION_RULE_ACTIONS as readonly string[]).includes(action);
}
/** Task handles are addressed by session ID. Each ordinary browser route remains selectable. */
export function isDiscoverableBrowser(browser: { details?: BrowserDetails }): boolean {
  return browser.details?.taskSessionScope !== 'session';
}

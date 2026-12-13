import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import * as client from '@mearl/client';

export const BROWSER_DEVICE_PRESET_NAMES = client.BROWSER_DEVICE_PRESET_NAMES;

export const MCP_DIRECT_TOOL_ACTIONS = {
  browser_send_request: 'send_request',
  browser_page_snapshot: 'page_snapshot',
  browser_page_screenshot: 'page_screenshot',
  browser_page_navigate: 'page_navigate',
  browser_page_click: 'page_click',
  browser_page_type: 'page_type',
  browser_page_wait: 'page_wait',
  browser_run_actions: 'run_actions',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_BROWSER_LIFECYCLE_OPERATIONS = [
  'launch',
  'attach',
  'detach',
  'close',
  'release',
] as const;

export const MCP_BROWSER_MANAGE_OPERATIONS = {
  list: 'browser_list',
  select: 'browser_select_browser',
  capabilities: 'get_capabilities',
  request_permission: 'request_permission',
  launch: 'browser_manage',
  attach: 'browser_manage',
  detach: 'browser_manage',
  close: 'browser_manage',
  release: 'browser_manage',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_SESSION_OPERATIONS = {
  list: 'session_list',
  new: 'session_manage',
  handoff: 'session_manage',
  resume: 'session_manage',
  end: 'session_manage',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_TAB_OPERATIONS = {
  open: 'tab_open',
  list: 'tab_list',
  close: 'tab_close',
  group: 'tab_group',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_DIAGNOSTICS_OPERATIONS = {
  checkpoint: 'tab_checkpoint',
  requests: 'get_requests',
  logs: 'get_logs',
  events: 'get_events',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_INTERCEPT_OPERATIONS = {
  get_mocks: 'get_mocks',
  set_mock: 'set_mock',
  get_rules: 'get_rules',
  set_rule: 'set_rule',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_ENVIRONMENT_OPERATIONS = {
  device: 'set_device_emulation',
  app_profile: 'set_app_profile',
  timezone: 'set_timezone',
  get_cookie: 'get_cookie',
  set_cookie: 'set_cookie',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_INSPECT_TARGETS = {
  elements: 'page_inspect',
  frames: 'page_frames',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_INTERACT_OPERATIONS = {
  hover: 'page_hover',
  drag: 'page_drag',
  scroll: 'page_scroll',
  press: 'page_press',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_EVAL_MODES = {
  expression: 'page_eval',
  toolRef: 'page_call_tool',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_MEDIA_OPERATIONS = {
  upload: 'page_upload',
  download: 'page_download',
  record_start: 'page_record',
  record_status: 'page_record',
  record_stop: 'page_record',
} as const satisfies Record<string, client.BrowserAction>;

export const MCP_COMPOUND_TOOL_OPERATIONS = {
  browser_manage: MCP_BROWSER_MANAGE_OPERATIONS,
  session_manage: MCP_SESSION_OPERATIONS,
  browser_tab: MCP_TAB_OPERATIONS,
  browser_diagnostics: MCP_DIAGNOSTICS_OPERATIONS,
  browser_intercept: MCP_INTERCEPT_OPERATIONS,
  browser_environment: MCP_ENVIRONMENT_OPERATIONS,
  browser_page_inspect: MCP_INSPECT_TARGETS,
  browser_page_interact: MCP_INTERACT_OPERATIONS,
  browser_page_eval: MCP_EVAL_MODES,
  browser_page_media: MCP_MEDIA_OPERATIONS,
} as const;

export const PLUGIN_INVOKE_TOOL_NAME = 'plugin_invoke' as const;
export const RUN_CODE_TOOL_NAME = 'browser_run_code' as const;

export type McpDirectToolName = keyof typeof MCP_DIRECT_TOOL_ACTIONS;
export type McpCompoundToolName = keyof typeof MCP_COMPOUND_TOOL_OPERATIONS;
export type McpBrowserToolName = McpDirectToolName | McpCompoundToolName;
export type McpToolName =
  McpBrowserToolName | typeof PLUGIN_INVOKE_TOOL_NAME | typeof RUN_CODE_TOOL_NAME;

type DirectAction = (typeof MCP_DIRECT_TOOL_ACTIONS)[McpDirectToolName];
type CompoundAction = {
  [
    K in McpCompoundToolName
  ]: (typeof MCP_COMPOUND_TOOL_OPERATIONS)[K][keyof (typeof MCP_COMPOUND_TOOL_OPERATIONS)[K]];
}[McpCompoundToolName];

type McpMappedAction = DirectAction | CompoundAction;
type McpOmittedAction = 'capture_checkpoint' | 'page_runtime';
export type AssertNever<T extends never> = T;
type _UnmappedMcpActions = AssertNever<
  Exclude<client.BrowserAction, McpMappedAction | McpOmittedAction>
>;

export function isMcpDirectToolName(name: string): name is McpDirectToolName {
  return Object.prototype.hasOwnProperty.call(MCP_DIRECT_TOOL_ACTIONS, name);
}

export function isMcpCompoundToolName(name: string): name is McpCompoundToolName {
  return Object.prototype.hasOwnProperty.call(MCP_COMPOUND_TOOL_OPERATIONS, name);
}

export function defineMcpTools<Name extends McpToolName>(
  tools: Array<Tool & { name: Name }>,
): Array<Tool & { name: Name }> {
  return tools;
}

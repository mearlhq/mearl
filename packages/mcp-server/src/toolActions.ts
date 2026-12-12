import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import * as client from '@mearl/client';

export const BROWSER_DEVICE_PRESET_NAMES = client.BROWSER_DEVICE_PRESET_NAMES;
export const MCP_BROWSER_MANAGE_OPERATIONS = ['launch', 'attach', 'detach', 'close', 'release'];

export const MCP_TOOL_ACTIONS = {
  browser_tab_checkpoint: 'tab_checkpoint',
  browser_get_requests: 'get_requests',
  browser_get_events: 'get_events',
  browser_get_logs: 'get_logs',
  browser_set_mock: 'set_mock',
  browser_get_mocks: 'get_mocks',
  browser_send_request: 'send_request',
  browser_set_rule: 'set_rule',
  browser_get_rules: 'get_rules',
  browser_get_capabilities: 'get_capabilities',
  browser_page_screenshot: 'page_screenshot',
  browser_manage: 'browser_manage',
  session_list: 'session_list',
  session_manage: 'session_manage',
  browser_page_download: 'page_download',
  browser_page_record: 'page_record',
  browser_tab_open: 'tab_open',
  browser_tab_close: 'tab_close',
  browser_tab_list: 'tab_list',
  browser_tab_group: 'tab_group',
  browser_page_click: 'page_click',
  browser_page_drag: 'page_drag',
  browser_page_type: 'page_type',
  browser_page_scroll: 'page_scroll',
  browser_page_hover: 'page_hover',
  browser_page_eval: 'page_eval',
  browser_page_call_tool: 'page_call_tool',
  browser_page_inspect: 'page_inspect',
  browser_page_snapshot: 'page_snapshot',
  browser_page_press: 'page_press',
  browser_page_wait: 'page_wait',
  browser_page_navigate: 'page_navigate',
  browser_page_upload: 'page_upload',
  browser_page_frames: 'page_frames',
  browser_set_device_emulation: 'set_device_emulation',
  browser_set_app_profile: 'set_app_profile',
  browser_set_timezone: 'set_timezone',
  browser_get_cookie: 'get_cookie',
  browser_set_cookie: 'set_cookie',
  browser_run_actions: 'run_actions',
  browser_list: 'browser_list',
  browser_select_browser: 'browser_select_browser',
  browser_request_permission: 'request_permission',
} as const satisfies Record<string, client.BrowserAction>;

export const PLUGIN_INVOKE_TOOL_NAME = 'plugin_invoke' as const;
export const RUN_CODE_TOOL_NAME = 'browser_run_code' as const;
export type McpBrowserToolName = keyof typeof MCP_TOOL_ACTIONS;
export type McpToolName =
  McpBrowserToolName | typeof PLUGIN_INVOKE_TOOL_NAME | typeof RUN_CODE_TOOL_NAME;
type McpMappedAction = (typeof MCP_TOOL_ACTIONS)[McpBrowserToolName];
type McpOmittedAction = 'capture_checkpoint' | 'page_runtime';
export type AssertNever<T extends never> = T;
type _UnmappedMcpActions = AssertNever<
  Exclude<client.BrowserAction, McpMappedAction | McpOmittedAction>
>;

export function defineMcpTools<Name extends McpToolName>(
  tools: Array<Tool & { name: Name }>,
): Array<Tool & { name: Name }> {
  return tools;
}

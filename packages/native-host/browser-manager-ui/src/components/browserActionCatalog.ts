import {
  actionRequiresTabId,
  BROWSER_DEVICE_PRESET_NAMES,
  type BrowserCapabilityCatalog,
  type BrowserInfo,
  type BrowserInstanceInvokeAction,
  type TabInfo,
} from '@mearl/browser-core';
import { getCurrentLanguage, t } from '../host/i18n';

export interface LocalizedText {
  zh: string;
  en: string;
}

export type BrowserActionCategory = 'observe' | 'interact' | 'tabs' | 'debug' | 'env' | 'browser';

export type BrowserActionFieldKind =
  'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'json' | 'string-list' | 'number-list';

export interface BrowserActionField {
  name: string;
  label: LocalizedText;
  kind: BrowserActionFieldKind;
  required?: boolean;
  advanced?: boolean;
  width?: 'half' | 'full';
  defaultValue?: string | boolean;
  placeholder?: LocalizedText;
  options?: readonly string[];
  dynamicOptions?: 'devicePresets' | 'appProfiles';
  /** Allow an explicit empty string to be included in payload (e.g. set_timezone reset). */
  allowEmpty?: boolean;
  /** Keep leading/trailing whitespace intact (e.g. page_type.text, set_cookie.value, page_press.key). */
  preserveWhitespace?: boolean;
}

export type BrowserActionFormValues = Record<string, string | boolean>;

export interface BrowserActionSpec {
  id: string;
  action: BrowserInstanceInvokeAction;
  category: BrowserActionCategory;
  label: LocalizedText;
  description: LocalizedText;
  /** True for actions whose tabId is optional (e.g. get_cookie, set_cookie, page_record). Required tabId is derived from actionRequiresTabId(). */
  optionalTab?: boolean;
  refreshesTabs?: boolean;
  fixedPayload?: Record<string, unknown>;
  /** Capability action name to check against get_capabilities(); 'always' skips filtering. */
  capabilityKey?: string;
  fields: readonly BrowserActionField[];
}

export function resolveTabScope(
  spec: Pick<BrowserActionSpec, 'action' | 'optionalTab'>,
): 'required' | 'optional' | 'none' {
  if (actionRequiresTabId(spec.action)) return 'required';
  if (spec.optionalTab) return 'optional';
  return 'none';
}

export const BROWSER_ACTION_CATEGORIES: readonly BrowserActionCategory[] = [
  'observe',
  'debug',
  'interact',
  'env',
  'tabs',
  'browser',
];

const ACTION_DISPLAY_ORDER: readonly string[] = [
  // observe
  'page_snapshot',
  'page_screenshot',
  'page_eval',
  'page_inspect',
  'page_frames',
  'page_call_tool',
  // debug
  'get_requests',
  'get_logs',
  'send_request',
  'get_events',
  'set_mock',
  'get_mocks',
  'set_rule',
  'get_rules',
  // interact
  'page_navigate',
  'page_click',
  'page_type',
  'page_scroll',
  'page_press',
  'page_wait',
  'page_hover',
  'page_drag',
  'run_actions',
  // env
  'set_device_emulation',
  'set_app_profile',
  'get_cookie',
  'set_cookie',
  'set_timezone',
  'request_permission',
  // tabs
  'tab_open',
  'tab_list',
  'tab_close',
  'tab_checkpoint',
  'tab_group',
  // browser
  'get_capabilities',
  'page_record',
  'session_list',
  'session_manage',
  'browser_release',
];

const ACTION_DISPLAY_RANK = new Map(ACTION_DISPLAY_ORDER.map((id, index) => [id, index]));

const RAW_BROWSER_ACTION_SPECS: readonly BrowserActionSpec[] = [
  // ── Observe ───────────────────────────────────────────────────────────────
  {
    id: 'page_snapshot',
    action: 'page_snapshot',
    category: 'observe',
    label: { zh: '页面快照', en: 'Page Snapshot' },
    description: {
      zh: '获取带 @ref 的页面结构快照（默认无障碍树）',
      en: 'Capture structured page snapshot with @ref handles',
    },
    fields: [
      {
        name: 'mode',
        label: { zh: '模式', en: 'Mode' },
        kind: 'select',
        width: 'half',
        defaultValue: 'interactive',
        options: ['interactive', 'full', 'viewport', 'dom'],
      },
      {
        name: 'queryText',
        label: { zh: '筛选文本', en: 'Filter Text' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '可选，按文本过滤节点', en: 'Optional node text filter' },
      },
      {
        name: 'queryRole',
        label: { zh: '筛选角色', en: 'Filter Role' },
        kind: 'text',
        width: 'half',
        advanced: true,
        placeholder: { zh: '如 button / link / textbox', en: 'e.g. button / link / textbox' },
      },
      {
        name: 'rootSelector',
        label: { zh: '根节点 Selector', en: 'Root Selector' },
        kind: 'text',
        width: 'half',
        advanced: true,
        placeholder: { zh: 'CSS 选择器，如 main', en: 'CSS selector, e.g. main' },
      },
      {
        name: 'rootRef',
        label: { zh: '根节点 @ref', en: 'Root @ref' },
        kind: 'text',
        width: 'half',
        advanced: true,
        placeholder: { zh: '如 @e12', en: 'e.g. @e12' },
      },
      {
        name: 'depth',
        label: { zh: '最大深度', en: 'Max Depth' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'maxChars',
        label: { zh: '最大字符数', en: 'Max Chars' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'maxNodes',
        label: { zh: '最大节点数', en: 'Max Nodes' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'page_screenshot',
    action: 'page_screenshot',
    category: 'observe',
    label: { zh: '页面截图', en: 'Screenshot' },
    description: {
      zh: '截取当前视口或指定元素的图像',
      en: 'Capture screenshot of the current viewport or an element',
    },
    fields: [
      {
        name: 'format',
        label: { zh: '格式', en: 'Format' },
        kind: 'select',
        width: 'half',
        defaultValue: 'png',
        options: ['png', 'jpeg'],
      },
      {
        name: 'selector',
        label: { zh: '元素 Selector', en: 'Selector' },
        kind: 'text',
        width: 'half',
        placeholder: {
          zh: '留空截整个视口，可填 CSS 选择器',
          en: 'Empty for viewport; optional CSS selector',
        },
      },
      {
        name: 'captureMode',
        label: { zh: '截图方式', en: 'Capture Mode' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'cdp', 'visible'],
      },
      {
        name: 'quality',
        label: { zh: 'JPEG 质量 (1-100)', en: 'JPEG Quality (1-100)' },
        kind: 'number',
        width: 'half',
        advanced: true,
        placeholder: { zh: '默认 80', en: 'Default 80' },
      },
    ],
  },
  {
    id: 'page_eval',
    action: 'page_eval',
    category: 'observe',
    label: { zh: '执行 JS', en: 'Evaluate JS' },
    description: {
      zh: '在页面上下文执行 JavaScript 表达式',
      en: 'Evaluate a JavaScript expression in the page context',
    },
    fields: [
      {
        name: 'expression',
        label: { zh: '表达式', en: 'Expression' },
        kind: 'textarea',
        required: true,
        placeholder: {
          zh: 'document.title 或 (() => ({ title: document.title, url: location.href }))()',
          en: 'document.title or (() => ({ title: document.title, url: location.href }))()',
        },
      },
      {
        name: 'awaitPromise',
        label: { zh: '等待 Promise', en: 'Await Promise' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'executionWorld',
        label: { zh: '执行环境', en: 'Execution World' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'main', 'isolated'],
      },
      {
        name: 'args',
        label: { zh: '参数 (JSON 数组)', en: 'Args (JSON array)' },
        kind: 'json',
        advanced: true,
        placeholder: { zh: '如 ["hello", 123]', en: 'e.g. ["hello", 123]' },
      },
      {
        name: 'frameId',
        label: { zh: 'Frame ID', en: 'Frame ID' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'page_inspect',
    action: 'page_inspect',
    category: 'observe',
    label: { zh: '检查元素', en: 'Inspect DOM' },
    description: {
      zh: '查询元素边界盒、计算样式、溢出与滚动容器',
      en: 'Inspect element layout boxes, computed styles, and overflow',
    },
    fields: [
      {
        name: 'selector',
        label: { zh: '选择器 / @ref / $0', en: 'Selector / @ref / $0' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: 'CSS、@e1 或 $0', en: 'CSS, @e1, or $0' },
      },
      {
        name: 'filter',
        label: { zh: '布局过滤', en: 'Layout Filter' },
        kind: 'select',
        width: 'half',
        defaultValue: 'all',
        options: ['all', 'overflowing', 'horizontal-overflow', 'vertical-overflow', 'scrollable'],
      },
      {
        name: 'maxResults',
        label: { zh: '最大结果数', en: 'Max Results' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'styles',
        label: { zh: '样式属性 (逗号分隔)', en: 'Style Props (CSV)' },
        kind: 'string-list',
        width: 'half',
        advanced: true,
        placeholder: { zh: 'display, position, z-index', en: 'display, position, z-index' },
      },
      {
        name: 'includeOuterHTML',
        label: { zh: '包含 outerHTML', en: 'Include outerHTML' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'page_frames',
    action: 'page_frames',
    category: 'observe',
    label: { zh: '页面 Frames', en: 'List Frames' },
    description: {
      zh: '列出主页面与所有 iframe',
      en: 'List the main frame and all nested iframes',
    },
    fields: [],
  },
  {
    id: 'page_call_tool',
    action: 'page_call_tool',
    category: 'observe',
    label: { zh: 'WebMCP 工具', en: 'Call WebMCP Tool' },
    description: {
      zh: '调用页面声明的 WebMCP 工具',
      en: 'Invoke a WebMCP tool exposed by the current page',
    },
    fields: [
      {
        name: 'toolRef',
        label: { zh: 'Tool Ref', en: 'Tool Ref' },
        kind: 'text',
        required: true,
        placeholder: {
          zh: '来自 page_snapshot 的 webmcp:<uuid>',
          en: 'webmcp:<uuid> from page_snapshot',
        },
      },
      {
        name: 'arguments',
        label: { zh: '调用参数 (JSON)', en: 'Arguments (JSON)' },
        kind: 'json',
        placeholder: { zh: '{"query": "example"}', en: '{"query": "example"}' },
      },
    ],
  },

  // ── Interact ──────────────────────────────────────────────────────────────
  {
    id: 'page_navigate',
    action: 'page_navigate',
    category: 'interact',
    label: { zh: '页面导航', en: 'Navigate' },
    description: {
      zh: '在当前标签页跳转 URL、刷新或前进/后退',
      en: 'Navigate to a URL, refresh, or move through history',
    },
    refreshesTabs: true,
    fields: [
      {
        name: 'url',
        label: { zh: '目标 URL', en: 'Target URL' },
        kind: 'text',
        defaultValue: 'https://example.com',
        placeholder: { zh: 'https://example.com', en: 'https://example.com' },
      },
      {
        name: 'history',
        label: { zh: '历史导航', en: 'History' },
        kind: 'select',
        width: 'half',
        options: ['', 'back', 'forward'],
      },
      {
        name: 'refresh',
        label: { zh: '刷新页面', en: 'Refresh Page' },
        kind: 'boolean',
        width: 'half',
      },
    ],
  },
  {
    id: 'page_click',
    action: 'page_click',
    category: 'interact',
    label: { zh: '点击元素', en: 'Click' },
    description: {
      zh: '通过 CSS / @ref、可见文本或坐标点击页面元素',
      en: 'Click an element by CSS / @ref, visible text, or coordinates',
    },
    fields: [
      {
        name: 'selector',
        label: { zh: '选择器 / @ref', en: 'Selector / @ref' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '如 @e5 或 button.submit', en: 'e.g. @e5 or button.submit' },
      },
      {
        name: 'text',
        label: { zh: '可见文本', en: 'Visible Text' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '如 登录 / Submit', en: 'e.g. Sign in' },
      },
      {
        name: 'role',
        label: { zh: '无障碍角色', en: 'ARIA Role' },
        kind: 'text',
        width: 'half',
        advanced: true,
        placeholder: { zh: 'button / link', en: 'button / link' },
      },
      {
        name: 'clickMode',
        label: { zh: '点击方式', en: 'Click Mode' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'auto', 'dom', 'mouse', 'touch'],
      },
      {
        name: 'captureClipboard',
        label: { zh: '捕获复制内容', en: 'Capture Clipboard' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
      {
        name: 'point',
        label: { zh: '坐标 (JSON)', en: 'Point (JSON)' },
        kind: 'json',
        width: 'half',
        advanced: true,
        placeholder: { zh: '{"x": 120, "y": 240}', en: '{"x": 120, "y": 240}' },
      },
      {
        name: 'scope',
        label: { zh: '作用域 Selector', en: 'Scope Selector' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'exact',
        label: { zh: '精确匹配文本', en: 'Exact Text Match' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'page_type',
    action: 'page_type',
    category: 'interact',
    label: { zh: '输入文本', en: 'Type Text' },
    description: {
      zh: '向指定输入框填写内容，兼容受控组件',
      en: 'Type text into an input element',
    },
    fields: [
      {
        name: 'selector',
        label: { zh: '选择器 / @ref', en: 'Selector / @ref' },
        kind: 'text',
        required: true,
        width: 'half',
        placeholder: { zh: '如 @e3 或 input[name="q"]', en: 'e.g. @e3 or input[name="q"]' },
      },
      {
        name: 'text',
        label: { zh: '输入内容', en: 'Text' },
        kind: 'text',
        required: true,
        width: 'half',
        allowEmpty: true,
        preserveWhitespace: true,
        placeholder: { zh: '要输入的文本', en: 'Text to type' },
      },
      {
        name: 'clearFirst',
        label: { zh: '先清空原内容', en: 'Clear First' },
        kind: 'boolean',
        width: 'half',
      },
    ],
  },
  {
    id: 'page_press',
    action: 'page_press',
    category: 'interact',
    label: { zh: '按下按键', en: 'Press Key' },
    description: {
      zh: '发送键盘按键、组合键或处理原生弹窗',
      en: 'Press a keyboard key or shortcut combination',
    },
    fields: [
      {
        name: 'key',
        label: { zh: '按键名', en: 'Key' },
        kind: 'text',
        required: true,
        width: 'half',
        defaultValue: 'Enter',
        preserveWhitespace: true,
        placeholder: { zh: 'Enter / Escape / Tab / ArrowDown', en: 'Enter / Escape / Tab' },
      },
      {
        name: 'modifiers',
        label: { zh: '修饰键 (逗号分隔)', en: 'Modifiers (CSV)' },
        kind: 'string-list',
        width: 'half',
        placeholder: { zh: 'Control, Shift, Meta', en: 'Control, Shift, Meta' },
      },
      {
        name: 'pressMode',
        label: { zh: '派发方式', en: 'Press Mode' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'auto', 'dom', 'keyboard'],
      },
      {
        name: 'dialogId',
        label: { zh: 'Dialog ID', en: 'Dialog ID' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'promptText',
        label: { zh: 'Prompt 文本', en: 'Prompt Text' },
        kind: 'text',
        advanced: true,
      },
    ],
  },
  {
    id: 'page_scroll',
    action: 'page_scroll',
    category: 'interact',
    label: { zh: '滚动页面', en: 'Scroll' },
    description: {
      zh: '滚动页面或指定容器',
      en: 'Scroll the page or a scrollable container',
    },
    fields: [
      {
        name: 'direction',
        label: { zh: '方向', en: 'Direction' },
        kind: 'select',
        required: true,
        width: 'half',
        defaultValue: 'down',
        options: ['down', 'up', 'top', 'bottom'],
      },
      {
        name: 'distance',
        label: { zh: '距离 (px)', en: 'Distance (px)' },
        kind: 'number',
        width: 'half',
        placeholder: { zh: '如 500', en: 'e.g. 500' },
      },
      {
        name: 'selector',
        label: { zh: '容器 Selector', en: 'Container Selector' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'containerPolicy',
        label: { zh: '容器策略', en: 'Container Policy' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'self', 'nearest'],
      },
    ],
  },
  {
    id: 'page_hover',
    action: 'page_hover',
    category: 'interact',
    label: { zh: '悬停元素', en: 'Hover' },
    description: {
      zh: '将鼠标悬停在指定元素上',
      en: 'Hover the pointer over an element',
    },
    fields: [
      {
        name: 'selector',
        label: { zh: '选择器 / @ref', en: 'Selector / @ref' },
        kind: 'text',
        required: true,
        placeholder: { zh: '如 @e4 或 .menu-trigger', en: 'e.g. @e4 or .menu-trigger' },
      },
    ],
  },
  {
    id: 'page_drag',
    action: 'page_drag',
    category: 'interact',
    label: { zh: '拖拽元素', en: 'Drag' },
    description: {
      zh: '拖动元素或坐标点到目标位置',
      en: 'Drag an element or coordinate point to a target',
    },
    fields: [
      {
        name: 'from',
        label: { zh: '起点 (Selector 或 {"x":0,"y":0})', en: 'From (Selector or {"x":0,"y":0})' },
        kind: 'text',
        required: true,
        width: 'half',
        placeholder: { zh: '@e1 或 {"x":100,"y":200}', en: '@e1 or {"x":100,"y":200}' },
      },
      {
        name: 'to',
        label: { zh: '终点 (Selector 或 {"x":0,"y":0})', en: 'To (Selector or {"x":0,"y":0})' },
        kind: 'text',
        required: true,
        width: 'half',
        placeholder: { zh: '@e2 或 {"x":300,"y":200}', en: '@e2 or {"x":300,"y":200}' },
      },
      {
        name: 'dragMode',
        label: { zh: '拖拽方式', en: 'Drag Mode' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'auto', 'dom', 'mouse', 'touch'],
      },
      {
        name: 'durationMs',
        label: { zh: '耗时 (ms)', en: 'Duration (ms)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'page_wait',
    action: 'page_wait',
    category: 'interact',
    label: { zh: '等待条件', en: 'Wait' },
    description: {
      zh: '等待指定时间、元素状态、文本出现或 JS 条件成立',
      en: 'Wait for time, element state, visible text, or JS condition',
    },
    fields: [
      {
        name: 'selector',
        label: { zh: '元素 Selector', en: 'Selector' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '可选 CSS 选择器', en: 'Optional CSS selector' },
      },
      {
        name: 'text',
        label: { zh: '等待文本', en: 'Wait for Text' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '可选可见文本', en: 'Optional visible text' },
      },
      {
        name: 'state',
        label: { zh: '元素状态', en: 'State' },
        kind: 'select',
        width: 'half',
        options: ['', 'visible', 'hidden', 'attached', 'detached'],
      },
      {
        name: 'time',
        label: { zh: '等待时间 (ms)', en: 'Duration (ms)' },
        kind: 'number',
        width: 'half',
        placeholder: { zh: '如 1000', en: 'e.g. 1000' },
      },
      {
        name: 'condition',
        label: { zh: 'JS 条件表达式', en: 'JS Condition' },
        kind: 'text',
        advanced: true,
        placeholder: {
          zh: '如 document.readyState === "complete"',
          en: 'e.g. Boolean(window.appReady)',
        },
      },
      {
        name: 'timeout',
        label: { zh: '超时 (ms)', en: 'Timeout (ms)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'exact',
        label: { zh: '精确匹配文本', en: 'Exact Text Match' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'run_actions',
    action: 'run_actions',
    category: 'interact',
    label: { zh: '批量执行', en: 'Run Actions' },
    description: {
      zh: '按顺序批量执行多个页面操作，遇错即停',
      en: 'Run multiple actions sequentially on the current tab',
    },
    fields: [
      {
        name: 'actions',
        label: { zh: '操作序列 (JSON 数组)', en: 'Actions (JSON array)' },
        kind: 'json',
        required: true,
        defaultValue:
          '[\n  { "action": "page_scroll", "data": { "direction": "down", "distance": 400 } }\n]',
      },
    ],
  },

  // ── Tabs ──────────────────────────────────────────────────────────────────
  {
    id: 'tab_list',
    action: 'tab_list',
    category: 'tabs',
    label: { zh: '标签页列表', en: 'List Tabs' },
    description: {
      zh: '列出目标浏览器中所有打开的标签页',
      en: 'List all open tabs in the target browser',
    },
    refreshesTabs: true,
    fields: [],
  },
  {
    id: 'tab_open',
    action: 'tab_open',
    category: 'tabs',
    label: { zh: '打开标签页', en: 'Open Tab' },
    description: {
      zh: '打开新页面或按规则复用已有标签页',
      en: 'Open a URL in a new or reused tab',
    },
    refreshesTabs: true,
    fields: [
      {
        name: 'url',
        label: { zh: '页面 URL', en: 'URL' },
        kind: 'text',
        required: true,
        placeholder: { zh: 'https://example.com', en: 'https://example.com' },
      },
      {
        name: 'active',
        label: { zh: '切换到前景', en: 'Focus Tab' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'reuse',
        label: { zh: '复用策略', en: 'Reuse Policy' },
        kind: 'select',
        width: 'half',
        options: ['', 'never', 'prefer', 'require'],
      },
      {
        name: 'appProfile',
        label: { zh: 'App 端模拟', en: 'App Profile' },
        kind: 'select',
        width: 'half',
        advanced: true,
        dynamicOptions: 'appProfiles',
      },
      {
        name: 'os',
        label: { zh: '容器系统', en: 'OS' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'ios', 'android'],
      },
      {
        name: 'group',
        label: { zh: '标签页分组名', en: 'Tab Group' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'tab_close',
    action: 'tab_close',
    category: 'tabs',
    label: { zh: '关闭标签页', en: 'Close Tab' },
    description: {
      zh: '关闭当前选中的目标标签页',
      en: 'Close the currently selected target tab',
    },
    refreshesTabs: true,
    fields: [],
  },
  {
    id: 'tab_group',
    action: 'tab_group',
    category: 'tabs',
    label: { zh: '标签页分组', en: 'Group Tabs' },
    description: {
      zh: '将标签页加入指定分组或取消分组',
      en: 'Group or ungroup tabs in the same window',
    },
    refreshesTabs: true,
    fields: [
      {
        name: 'tabIds',
        label: { zh: 'Tab ID 列表 (逗号分隔)', en: 'Tab IDs (CSV)' },
        kind: 'number-list',
        required: true,
        width: 'half',
        placeholder: { zh: '留空使用当前选中 Tab', en: 'Leave empty for selected tab' },
      },
      {
        name: 'title',
        label: { zh: '分组名称', en: 'Group Title' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '如 Debug', en: 'e.g. Debug' },
      },
      {
        name: 'ungroup',
        label: { zh: '取消分组', en: 'Ungroup' },
        kind: 'boolean',
        width: 'half',
      },
    ],
  },
  {
    id: 'tab_checkpoint',
    action: 'tab_checkpoint',
    category: 'tabs',
    label: { zh: '创建检查点', en: 'Tab Checkpoint' },
    description: {
      zh: '建立请求、日志和埋点的增量游标边界',
      en: 'Create an incremental cursor for requests, logs, and events',
    },
    fields: [],
  },

  // ── Debug & Network ───────────────────────────────────────────────────────
  {
    id: 'get_requests',
    action: 'get_requests',
    category: 'debug',
    label: { zh: '网络请求', en: 'Network Requests' },
    description: {
      zh: '读取目标标签页最近捕获的网络与协议请求',
      en: 'Inspect recent network and protocol requests on the tab',
    },
    fields: [
      {
        name: 'filter',
        label: { zh: 'URL / API 过滤', en: 'URL / API Filter' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '支持正则，如 /api/', en: 'Regex supported, e.g. /api/' },
      },
      {
        name: 'count',
        label: { zh: '返回条数', en: 'Count' },
        kind: 'number',
        width: 'half',
        defaultValue: '10',
      },
      {
        name: 'source',
        label: { zh: '来源', en: 'Source' },
        kind: 'select',
        width: 'half',
        defaultValue: 'all',
        options: ['all', 'protocol', 'requests'],
      },
      {
        name: 'since',
        label: { zh: '最近 N 秒', en: 'Since (sec)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'after',
        label: { zh: 'Cursor 游标', en: 'After Cursor' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'fields',
        label: { zh: '提取字段 (逗号分隔)', en: 'Fields (CSV)' },
        kind: 'string-list',
        width: 'half',
        advanced: true,
      },
      {
        name: 'includeBody',
        label: { zh: '包含正文', en: 'Include Body' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
        advanced: true,
      },
      {
        name: 'includeHeaders',
        label: { zh: '包含请求头', en: 'Include Headers' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
      {
        name: 'keysOnly',
        label: { zh: '仅返回结构 Key', en: 'Keys Only' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'get_logs',
    action: 'get_logs',
    category: 'debug',
    label: { zh: '控制台日志', en: 'Console Logs' },
    description: {
      zh: '读取目标标签页的 console 日志输出',
      en: 'Inspect console log entries from the target tab',
    },
    fields: [
      {
        name: 'level',
        label: { zh: '日志级别', en: 'Level' },
        kind: 'select',
        width: 'half',
        defaultValue: 'all',
        options: ['all', 'error', 'warn', 'info', 'log'],
      },
      {
        name: 'limit',
        label: { zh: '条数上限', en: 'Limit' },
        kind: 'number',
        width: 'half',
        defaultValue: '50',
      },
      {
        name: 'filter',
        label: { zh: '内容过滤', en: 'Filter' },
        kind: 'text',
        placeholder: { zh: '支持正则', en: 'Regex supported' },
      },
      {
        name: 'since',
        label: { zh: '最近 N 秒', en: 'Since (sec)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'after',
        label: { zh: 'Cursor 游标', en: 'After Cursor' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'get_events',
    action: 'get_events',
    category: 'debug',
    label: { zh: '埋点事件', en: 'Tracking Events' },
    description: {
      zh: '读取已安装埋点能力解析的跟踪事件',
      en: 'Read parsed tracking events for the target tab',
    },
    fields: [
      {
        name: 'event_type',
        label: { zh: '事件类型', en: 'Event Type' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '如 PV / CLK', en: 'e.g. PV / CLK' },
      },
      {
        name: 'filter',
        label: { zh: '名称 / URL 过滤', en: 'Filter' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '支持正则', en: 'Regex supported' },
      },
      {
        name: 'limit',
        label: { zh: '条数上限', en: 'Limit' },
        kind: 'number',
        width: 'half',
        defaultValue: '20',
      },
      {
        name: 'source',
        label: { zh: '来源', en: 'Source' },
        kind: 'text',
        width: 'half',
        advanced: true,
        placeholder: { zh: '默认 all', en: 'Default all' },
      },
      {
        name: 'since',
        label: { zh: '最近 N 秒', en: 'Since (sec)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'after',
        label: { zh: 'Cursor 游标', en: 'After Cursor' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'includeRaw',
        label: { zh: '包含原始字段', en: 'Include Raw' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'send_request',
    action: 'send_request',
    category: 'debug',
    label: { zh: '发送 HTTP 请求', en: 'Send HTTP Request' },
    description: {
      zh: '使用目标浏览器上下文与 Cookie 发送 HTTP 请求',
      en: 'Send an HTTP request with the target browser cookies',
    },
    fields: [
      {
        name: 'method',
        label: { zh: '方法', en: 'Method' },
        kind: 'select',
        width: 'half',
        defaultValue: 'GET',
        options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'],
      },
      {
        name: 'withCookies',
        label: { zh: '携带 Cookie', en: 'With Cookies' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'url',
        label: { zh: '请求 URL', en: 'Request URL' },
        kind: 'text',
        required: true,
        placeholder: { zh: 'https://api.example.com/status', en: 'https://api.example.com/status' },
      },
      {
        name: 'headers',
        label: { zh: '请求头 (JSON)', en: 'Headers (JSON)' },
        kind: 'json',
        advanced: true,
        placeholder: { zh: '{"Accept": "application/json"}', en: '{"Accept": "application/json"}' },
      },
      {
        name: 'params',
        label: { zh: 'Query 参数 (JSON)', en: 'Query Params (JSON)' },
        kind: 'json',
        advanced: true,
      },
      {
        name: 'body',
        label: { zh: '请求体 (JSON 或文本)', en: 'Body (JSON or text)' },
        kind: 'textarea',
        advanced: true,
      },
      {
        name: 'responseType',
        label: { zh: '响应类型', en: 'Response Type' },
        kind: 'select',
        width: 'half',
        advanced: true,
        options: ['', 'auto', 'json', 'text'],
      },
      {
        name: 'timeout',
        label: { zh: '超时 (ms)', en: 'Timeout (ms)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'get_mocks',
    action: 'get_mocks',
    category: 'debug',
    label: { zh: '查看 Mock', en: 'List Mocks' },
    description: {
      zh: '查看目标标签页当前生效的 API Mock 列表',
      en: 'List active API mocks on the target tab',
    },
    fields: [
      {
        name: 'apiName',
        label: { zh: 'API 名称过滤', en: 'API Filter' },
        kind: 'text',
        placeholder: { zh: '可选', en: 'Optional' },
      },
    ],
  },
  {
    id: 'set_mock',
    action: 'set_mock',
    category: 'debug',
    label: { zh: '设置 Mock', en: 'Set Mock' },
    description: {
      zh: '为指定 API 设置或关闭响应 Mock',
      en: 'Configure or disable an API response mock',
    },
    fields: [
      {
        name: 'apiName',
        label: { zh: 'API 名称 / 正则', en: 'API Name / Regex' },
        kind: 'text',
        required: true,
        width: 'half',
        placeholder: { zh: '如 /api/user', en: 'e.g. /api/user' },
      },
      {
        name: 'enabled',
        label: { zh: '启用', en: 'Enabled' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'mockData',
        label: { zh: 'Mock 响应数据 (JSON)', en: 'Mock Data (JSON)' },
        kind: 'json',
        placeholder: { zh: '{"ok": true}', en: '{"ok": true}' },
      },
      {
        name: 'fields',
        label: { zh: '字段覆写 (JSON 数组)', en: 'Field Patches (JSON array)' },
        kind: 'json',
        advanced: true,
        placeholder: {
          zh: '[{"path":"data.name","value":"demo"}]',
          en: '[{"path":"data.name","value":"demo"}]',
        },
      },
      {
        name: 'duration',
        label: { zh: '响应耗时 (ms)', en: 'Duration (ms)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'get_rules',
    action: 'get_rules',
    category: 'debug',
    label: { zh: '请求规则列表', en: 'List Rules' },
    description: {
      zh: '查看目标浏览器当前生效的网络请求规则',
      en: 'List active network request rules',
    },
    fields: [],
  },
  {
    id: 'set_rule',
    action: 'set_rule',
    category: 'debug',
    label: { zh: '设置请求规则', en: 'Set Rule' },
    description: {
      zh: '添加重定向/拦截/改头规则，或按 ruleId 删除规则',
      en: 'Add a redirect/block/header rule, or delete one by ruleId',
    },
    fields: [
      {
        name: 'actionType',
        label: { zh: '动作类型', en: 'Action Type' },
        kind: 'select',
        width: 'half',
        defaultValue: 'redirect',
        options: ['redirect', 'block', 'allow', 'upgradeScheme', 'modifyHeaders'],
      },
      {
        name: 'enabled',
        label: { zh: '启用（关闭时按 ruleId 删除）', en: 'Enabled (false deletes ruleId)' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'filter',
        label: { zh: 'URL 过滤规则', en: 'URL Filter' },
        kind: 'text',
        placeholder: { zh: '如 ||example.com/api/*', en: 'e.g. ||example.com/api/*' },
      },
      {
        name: 'redirectUrl',
        label: { zh: '重定向目标 URL', en: 'Redirect URL' },
        kind: 'text',
        placeholder: { zh: 'actionType=redirect 时填写', en: 'Required when actionType=redirect' },
      },
      {
        name: 'ruleId',
        label: { zh: 'Rule ID (删除用)', en: 'Rule ID (for deletion)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'description',
        label: { zh: '备注', en: 'Description' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'requestHeaders',
        label: { zh: '请求头修改 (JSON)', en: 'Request Headers (JSON)' },
        kind: 'json',
        advanced: true,
      },
      {
        name: 'responseHeaders',
        label: { zh: '响应头修改 (JSON)', en: 'Response Headers (JSON)' },
        kind: 'json',
        advanced: true,
      },
    ],
  },

  // ── Environment & Cookies ─────────────────────────────────────────────────
  {
    id: 'get_cookie',
    action: 'get_cookie',
    category: 'env',
    label: { zh: '读取 Cookie', en: 'Get Cookie' },
    description: {
      zh: '读取目标浏览器的非 HttpOnly Cookie',
      en: 'Read a non-HttpOnly cookie from the target browser',
    },
    optionalTab: true,
    fields: [
      {
        name: 'name',
        label: { zh: 'Cookie 名称', en: 'Cookie Name' },
        kind: 'text',
        required: true,
        width: 'half',
        placeholder: { zh: '如 theme', en: 'e.g. theme' },
      },
      {
        name: 'url',
        label: { zh: '目标 URL', en: 'URL' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '留空使用当前选中 Tab 的 URL', en: 'Defaults to selected tab URL' },
      },
      {
        name: 'domain',
        label: { zh: 'Domain', en: 'Domain' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'path',
        label: { zh: 'Path', en: 'Path' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'set_cookie',
    action: 'set_cookie',
    category: 'env',
    label: { zh: '设置 Cookie', en: 'Set Cookie' },
    description: {
      zh: '写入非 HttpOnly session Cookie，可选刷新页面',
      en: 'Set a non-HttpOnly session cookie with optional reload',
    },
    optionalTab: true,
    fields: [
      {
        name: 'name',
        label: { zh: 'Cookie 名称', en: 'Cookie Name' },
        kind: 'text',
        required: true,
        width: 'half',
      },
      {
        name: 'value',
        label: { zh: 'Cookie 值', en: 'Cookie Value' },
        kind: 'text',
        required: true,
        allowEmpty: true,
        preserveWhitespace: true,
        width: 'half',
      },
      {
        name: 'url',
        label: { zh: '目标 URL', en: 'URL' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: '留空使用当前 Tab URL', en: 'Defaults to selected tab URL' },
      },
      {
        name: 'reload',
        label: { zh: '设置后刷新 Tab', en: 'Reload Tab' },
        kind: 'boolean',
        width: 'half',
      },
      {
        name: 'domain',
        label: { zh: 'Domain', en: 'Domain' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'path',
        label: { zh: 'Path', en: 'Path' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'set_device_emulation',
    action: 'set_device_emulation',
    category: 'env',
    label: { zh: '设备模拟', en: 'Device Emulation' },
    description: {
      zh: '切换移动端视口、DPR、UA 与设备壳预览',
      en: 'Emulate mobile viewport, DPR, user agent, and device shell',
    },
    fields: [
      {
        name: 'enabled',
        label: { zh: '启用设备模拟', en: 'Enable Emulation' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'preset',
        label: { zh: '设备预设', en: 'Device Preset' },
        kind: 'select',
        width: 'half',
        defaultValue: 'iphone-17-pro',
        dynamicOptions: 'devicePresets',
      },
      {
        name: 'orientation',
        label: { zh: '方向', en: 'Orientation' },
        kind: 'select',
        width: 'half',
        options: ['', 'portrait', 'landscape'],
      },
      {
        name: 'deviceShell',
        label: { zh: '显示手机壳', en: 'Device Shell' },
        kind: 'boolean',
        width: 'half',
      },
      {
        name: 'width',
        label: { zh: '宽度 (px)', en: 'Width (px)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'height',
        label: { zh: '高度 (px)', en: 'Height (px)' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'deviceScaleFactor',
        label: { zh: 'DPR', en: 'Device Scale Factor' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'reload',
        label: { zh: '应用后刷新', en: 'Reload Page' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'set_app_profile',
    action: 'set_app_profile',
    category: 'env',
    label: { zh: 'App 端模拟', en: 'App Profile' },
    description: {
      zh: '为目标标签页启用或清除 App 容器模拟',
      en: 'Enable or clear an installed App WebView profile',
    },
    fields: [
      {
        name: 'enabled',
        label: { zh: '启用端模拟', en: 'Enable Profile' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'profile',
        label: { zh: 'Profile ID', en: 'Profile ID' },
        kind: 'select',
        width: 'half',
        dynamicOptions: 'appProfiles',
      },
      {
        name: 'os',
        label: { zh: '容器系统', en: 'OS' },
        kind: 'select',
        width: 'half',
        options: ['', 'ios', 'android'],
      },
      {
        name: 'reload',
        label: { zh: '应用后刷新', en: 'Reload Page' },
        kind: 'boolean',
        width: 'half',
        defaultValue: true,
      },
      {
        name: 'appVersion',
        label: { zh: 'App 版本', en: 'App Version' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
      {
        name: 'language',
        label: { zh: '语言', en: 'Language' },
        kind: 'text',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'set_timezone',
    action: 'set_timezone',
    category: 'env',
    label: { zh: '设置时区', en: 'Set Timezone' },
    description: {
      zh: '覆盖目标标签页的时区，留空恢复默认',
      en: 'Override the tab timezone; leave empty to reset',
    },
    fields: [
      {
        name: 'timezone',
        label: { zh: 'IANA 时区', en: 'IANA Timezone' },
        kind: 'text',
        allowEmpty: true,
        placeholder: {
          zh: '如 Asia/Shanghai 或 America/New_York（留空恢复）',
          en: 'e.g. Asia/Shanghai (empty to reset)',
        },
      },
    ],
  },
  {
    id: 'request_permission',
    action: 'request_permission',
    category: 'env',
    label: { zh: '申请域名权限', en: 'Request Permission' },
    description: {
      zh: '申请目标浏览器访问指定域名的权限',
      en: 'Request host permission for a domain in the target browser',
    },
    fields: [
      {
        name: 'domain',
        label: { zh: '域名', en: 'Domain' },
        kind: 'text',
        required: true,
        placeholder: { zh: 'example.com', en: 'example.com' },
      },
    ],
  },

  // ── Browser & Sessions ────────────────────────────────────────────────────
  {
    id: 'get_capabilities',
    action: 'get_capabilities',
    category: 'browser',
    label: { zh: '浏览器能力', en: 'Capabilities' },
    description: {
      zh: '查询目标浏览器支持的动作、设备预设与已安装 App 能力',
      en: 'Inspect supported actions, device presets, and installed app profiles',
    },
    fields: [
      {
        name: 'app',
        label: { zh: '指定 App ID (可选)', en: 'App ID (optional)' },
        kind: 'select',
        dynamicOptions: 'appProfiles',
      },
    ],
  },
  {
    id: 'session_list',
    action: 'session_list',
    category: 'browser',
    label: { zh: '会话列表', en: 'List Sessions' },
    description: {
      zh: '列出目标浏览器当前的控制会话',
      en: 'List active control sessions on the target browser',
    },
    capabilityKey: 'always',
    fields: [],
  },
  {
    id: 'session_manage',
    action: 'session_manage',
    category: 'browser',
    label: { zh: '会话管理', en: 'Manage Session' },
    description: {
      zh: '创建、交接、恢复或结束控制会话',
      en: 'Create, handoff, resume, or end a control session',
    },
    capabilityKey: 'always',
    fields: [
      {
        name: 'operation',
        label: { zh: '操作', en: 'Operation' },
        kind: 'select',
        required: true,
        width: 'half',
        defaultValue: 'new',
        options: ['new', 'handoff', 'resume', 'end'],
      },
      {
        name: 'sessionId',
        label: { zh: 'Session ID', en: 'Session ID' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: 'handoff/resume/end 时填写', en: 'For handoff/resume/end' },
      },
      {
        name: 'reason',
        label: { zh: '原因说明', en: 'Reason' },
        kind: 'text',
        advanced: true,
        placeholder: { zh: 'handoff 时可选', en: 'Optional for handoff' },
      },
    ],
  },
  {
    id: 'page_record',
    action: 'page_record',
    category: 'browser',
    label: { zh: '标签页录制', en: 'Record Tab' },
    description: {
      zh: '开始、查询或停止 Chrome 标签页视频录制',
      en: 'Start, check status, or stop Chrome tab video recording',
    },
    optionalTab: true,
    capabilityKey: 'page_record',
    fields: [
      {
        name: 'operation',
        label: { zh: '操作', en: 'Operation' },
        kind: 'select',
        required: true,
        width: 'half',
        defaultValue: 'start',
        options: ['start', 'status', 'stop'],
      },
      {
        name: 'recordingId',
        label: { zh: 'Recording ID', en: 'Recording ID' },
        kind: 'text',
        width: 'half',
        placeholder: { zh: 'status / stop 时填写', en: 'Required for status / stop' },
      },
      {
        name: 'maxWidth',
        label: { zh: '最大宽度', en: 'Max Width' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'maxHeight',
        label: { zh: '最大高度', en: 'Max Height' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'frameRate',
        label: { zh: '帧率', en: 'Frame Rate' },
        kind: 'number',
        width: 'half',
        advanced: true,
      },
      {
        name: 'audio',
        label: { zh: '录制音频', en: 'Record Audio' },
        kind: 'boolean',
        width: 'half',
        advanced: true,
      },
    ],
  },
  {
    id: 'browser_release',
    action: 'browser_manage',
    category: 'browser',
    label: { zh: '释放控制', en: 'Release Control' },
    description: {
      zh: '释放当前浏览器的调试与自动化控制状态',
      en: 'Release active debugging and automation control on this browser',
    },
    fixedPayload: { operation: 'release' },
    capabilityKey: 'browser_release',
    fields: [],
  },
];

export const BROWSER_ACTION_SPECS: readonly BrowserActionSpec[] = [
  ...RAW_BROWSER_ACTION_SPECS,
].sort(
  (left, right) =>
    (ACTION_DISPLAY_RANK.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
    (ACTION_DISPLAY_RANK.get(right.id) ?? Number.MAX_SAFE_INTEGER),
);

export function localizeText(text: LocalizedText): string {
  const language = getCurrentLanguage().toLowerCase();
  return language.startsWith('zh') ? text.zh : text.en;
}

export function isActionSupported(
  spec: BrowserActionSpec,
  capabilities: BrowserCapabilityCatalog | null,
  transport: BrowserInfo['transport'],
): boolean {
  if (!capabilities) return true;
  if (spec.capabilityKey === 'always') return true;
  if (spec.capabilityKey === 'browser_release') {
    return transport !== 'provider' || capabilities.actions.includes('browser_release');
  }
  if (spec.capabilityKey === 'page_record') {
    return transport !== 'provider' || capabilities.actions.includes('page_record');
  }
  const key = spec.capabilityKey ?? spec.action;
  return capabilities.actions.includes(key);
}

export function fieldOptions(
  field: BrowserActionField,
  capabilities: BrowserCapabilityCatalog | null,
): Array<{ value: string; label: string }> {
  if (field.dynamicOptions === 'devicePresets') {
    const presets = capabilities?.devicePresets.length
      ? capabilities.devicePresets
      : [...BROWSER_DEVICE_PRESET_NAMES];
    return [{ value: '', label: '' }, ...presets.map(item => ({ value: item, label: item }))];
  }
  if (field.dynamicOptions === 'appProfiles') {
    const entries = capabilities?.apps.entries ?? [];
    return [
      { value: '', label: '' },
      ...entries.map(entry => ({
        value: entry.id,
        label: entry.label ? `${entry.label} (${entry.id})` : entry.id,
      })),
    ];
  }
  return (field.options ?? []).map(item => ({ value: item, label: item }));
}

export function defaultFormValues(spec: BrowserActionSpec): BrowserActionFormValues {
  const values: BrowserActionFormValues = {};
  for (const field of spec.fields) {
    if (field.defaultValue !== undefined) {
      values[field.name] = field.defaultValue;
    } else if (field.kind === 'boolean') {
      values[field.name] = false;
    } else {
      values[field.name] = '';
    }
  }
  return values;
}

function parseJsonOrString(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  return trimmed;
}

export function buildActionPayload(
  spec: BrowserActionSpec,
  values: BrowserActionFormValues,
  selectedTabId: number | null,
): { payload: Record<string, unknown>; error?: string } {
  const payload: Record<string, unknown> = { ...(spec.fixedPayload ?? {}) };
  let firstError: string | undefined;
  const recordError = (message: string) => {
    if (!firstError) firstError = message;
  };

  const tabScope = resolveTabScope(spec);
  if (tabScope === 'required') {
    if (selectedTabId === null) {
      recordError(t('browserConsoleErrorSelectTab'));
    } else {
      payload.tabId = selectedTabId;
    }
  } else if (tabScope === 'optional' && selectedTabId !== null) {
    if (spec.id === 'page_record') {
      if ((values.operation ?? 'start') === 'start') {
        payload.tabId = selectedTabId;
      }
    } else {
      payload.tabId = selectedTabId;
    }
  }

  for (const field of spec.fields) {
    const raw = values[field.name];
    if (field.kind === 'boolean') {
      const checked = Boolean(raw);
      // Include explicit boolean when true, or when default is true (so unchecking sends false).
      if (checked || field.defaultValue === true) {
        payload[field.name] = checked;
      }
      continue;
    }

    const text = typeof raw === 'string' ? raw : '';
    const trimmed = text.trim();
    const isEmpty = field.preserveWhitespace ? text.length === 0 : trimmed.length === 0;
    const fieldLabel = localizeText(field.label);

    if (isEmpty) {
      if (spec.id === 'tab_group' && field.name === 'tabIds' && selectedTabId !== null) {
        payload.tabIds = [selectedTabId];
        continue;
      }
      if (field.allowEmpty && (field.required || spec.id === 'set_timezone')) {
        payload[field.name] = '';
        continue;
      }
      if (field.required) {
        recordError(t('browserConsoleErrorRequiredField', fieldLabel));
      }
      continue;
    }

    if (field.kind === 'number') {
      const num = Number(trimmed);
      if (!Number.isFinite(num)) {
        recordError(t('browserConsoleErrorInvalidNumber', fieldLabel));
        continue;
      }
      payload[field.name] = num;
      continue;
    }

    if (field.kind === 'json') {
      try {
        payload[field.name] = JSON.parse(trimmed);
      } catch {
        recordError(t('browserConsoleErrorInvalidJson', fieldLabel));
      }
      continue;
    }

    if (field.kind === 'string-list') {
      const list = trimmed
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
      if (list.length > 0) payload[field.name] = list;
      else if (field.required) recordError(t('browserConsoleErrorRequiredField', fieldLabel));
      continue;
    }

    if (field.kind === 'number-list') {
      const parts = trimmed
        .split(',')
        .map(item => item.trim())
        .filter(Boolean);
      if (parts.length === 0) {
        if (field.required) recordError(t('browserConsoleErrorRequiredField', fieldLabel));
        continue;
      }
      const numbers = parts.map(Number);
      if (numbers.some(num => !Number.isSafeInteger(num) || num < 0)) {
        recordError(t('browserConsoleErrorInvalidIntegerList', fieldLabel));
        continue;
      }
      payload[field.name] = numbers;
      continue;
    }

    // Special nested/typed field transforms
    if (spec.id === 'page_snapshot' && (field.name === 'queryText' || field.name === 'queryRole')) {
      const query = (payload.query as Record<string, unknown> | undefined) ?? {};
      query[field.name === 'queryText' ? 'text' : 'role'] = trimmed;
      payload.query = query;
      continue;
    }

    if (spec.id === 'page_drag' && (field.name === 'from' || field.name === 'to')) {
      try {
        payload[field.name] = parseJsonOrString(trimmed);
      } catch {
        recordError(t('browserConsoleErrorInvalidCoordinates', fieldLabel));
      }
      continue;
    }

    if (spec.id === 'send_request' && field.name === 'body') {
      try {
        payload.body = parseJsonOrString(text);
      } catch {
        payload.body = text;
      }
      continue;
    }

    payload[field.name] = field.kind === 'textarea' || field.preserveWhitespace ? text : trimmed;
  }

  // Action-specific cleanups
  if (spec.id === 'set_rule' && payload.enabled === false) {
    const ruleId = payload.ruleId;
    for (const key of Object.keys(payload)) {
      if (key !== 'enabled' && key !== 'ruleId') delete payload[key];
    }
    if (ruleId === undefined) {
      recordError(t('browserConsoleErrorDeleteRuleId'));
    }
  }

  if (spec.id === 'session_manage') {
    if (payload.operation === 'new') {
      delete payload.sessionId;
      delete payload.reason;
    } else if (payload.operation !== 'handoff') {
      delete payload.reason;
    }
  }

  if (spec.id === 'tab_group' && payload.ungroup === true) {
    delete payload.title;
  }

  if (spec.id === 'page_record') {
    if (payload.operation === 'start') {
      delete payload.recordingId;
    } else {
      delete payload.tabId;
      delete payload.maxWidth;
      delete payload.maxHeight;
      delete payload.frameRate;
      delete payload.audio;
    }
  }

  return firstError ? { payload, error: firstError } : { payload };
}

export interface ScreenshotPreview {
  dataUrl: string;
  format: string;
  width?: number;
  height?: number;
  size?: number;
  title?: string;
  url?: string;
}

export function extractScreenshotPreview(result: unknown): ScreenshotPreview | null {
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  const meta =
    record.meta && typeof record.meta === 'object'
      ? (record.meta as Record<string, unknown>)
      : undefined;

  if (typeof record.dataUrl === 'string' && record.dataUrl.startsWith('data:image/')) {
    const match = /^data:image\/([a-z0-9+.-]+);base64,/i.exec(record.dataUrl);
    return {
      dataUrl: record.dataUrl,
      format: match?.[1] ?? 'png',
      width: typeof meta?.width === 'number' ? meta.width : undefined,
      height: typeof meta?.height === 'number' ? meta.height : undefined,
      size: typeof meta?.size === 'number' ? meta.size : undefined,
      title: typeof meta?.title === 'string' ? meta.title : undefined,
      url: typeof meta?.url === 'string' ? meta.url : undefined,
    };
  }

  if (typeof record.data === 'string' && record.data.length > 0 && meta) {
    const format = typeof meta.format === 'string' && meta.format ? meta.format : 'png';
    const dataUrl = record.data.startsWith('data:image/')
      ? record.data
      : `data:image/${format};base64,${record.data}`;
    return {
      dataUrl,
      format,
      width: typeof meta.width === 'number' ? meta.width : undefined,
      height: typeof meta.height === 'number' ? meta.height : undefined,
      size: typeof meta.size === 'number' ? meta.size : undefined,
      title: typeof meta.title === 'string' ? meta.title : undefined,
      url: typeof meta.url === 'string' ? meta.url : undefined,
    };
  }

  return null;
}

export interface SnapshotPreview {
  snapshot: string;
  mode?: string;
  title?: string;
  url?: string;
  elementCount?: number;
  outputNodeCount?: number;
  truncated?: boolean;
  refs: string[];
  refHints: Record<string, string>;
}

function cleanSnapshotRefHint(line: string): string {
  const withoutBullet = line.replace(/^\s*-\s*/, '').trim();
  const withoutRef = withoutBullet
    .replace(/^@e\d+\s*/, '')
    .replace(/\s*\[@e\d+\]\s*$/, '')
    .trim();
  if (withoutRef.startsWith('[') && withoutRef.endsWith(']')) {
    return withoutRef.slice(1, -1).trim();
  }
  return withoutRef;
}

export function extractSnapshotPreview(result: unknown): SnapshotPreview | null {
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  if (typeof record.snapshot !== 'string') return null;
  const refs: string[] = [];
  const refHints: Record<string, string> = {};
  for (const line of record.snapshot.split('\n')) {
    const matches = line.match(/@e\d+/g);
    if (!matches) continue;
    const hint = cleanSnapshotRefHint(line);
    if (/^RootWebArea\b/i.test(hint)) continue;
    for (const ref of matches) {
      if (!Object.hasOwn(refHints, ref)) {
        refs.push(ref);
        refHints[ref] = hint;
      }
    }
  }
  return {
    snapshot: record.snapshot,
    mode: typeof record.mode === 'string' ? record.mode : undefined,
    title: typeof record.title === 'string' ? record.title : undefined,
    url: typeof record.url === 'string' ? record.url : undefined,
    elementCount: typeof record.elementCount === 'number' ? record.elementCount : undefined,
    outputNodeCount:
      typeof record.outputNodeCount === 'number' ? record.outputNodeCount : undefined,
    truncated: typeof record.truncated === 'boolean' ? record.truncated : undefined,
    refs,
    refHints,
  };
}

export function extractTabListPreview(result: unknown): TabInfo[] | null {
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  if (!Array.isArray(record.tabs)) return null;
  const tabs = record.tabs.filter(
    (item): item is TabInfo =>
      Boolean(item) && typeof item === 'object' && typeof (item as TabInfo).tabId === 'number',
  );
  return tabs;
}

const SAFE_SHELL_TOKEN_RE = /^[A-Za-z0-9_./:@-]+$/;

function shellQuote(value: string, forceSingleQuotes = false): string {
  if (!forceSingleQuotes && value.length > 0 && SAFE_SHELL_TOKEN_RE.test(value)) {
    return value;
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Formats the equivalent `mearl` CLI invocation for a browser console action.
 */
export function formatMearlCliCommand(
  action: BrowserInstanceInvokeAction,
  payload: Record<string, unknown>,
  browserId: string,
): string {
  const parts = ['mearl', action];
  if (browserId) {
    parts.push('--browser', shellQuote(browserId));
  }
  if (Object.keys(payload).length > 0) {
    parts.push('--payload', shellQuote(JSON.stringify(payload), true));
  }
  return parts.join(' ');
}

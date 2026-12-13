import {
  BROWSER_DEVICE_PRESET_NAMES,
  MCP_BROWSER_MANAGE_OPERATIONS,
  MCP_TAB_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function browserTools() {
  return defineMcpTools([
    {
      name: 'browser_manage',
      description:
        '管理浏览器实例、发现 Provider、切换默认目标、查询能力与申请域名权限。' +
        'operation: list（列出连接状态；传 provider/launchForm 发现可接入目标，省略 connector 时查本机）、' +
        'select（用 browser 锁定默认目标，空字符串恢复自动选择）、' +
        'capabilities（只读查询动作、设备预设与已安装 App 详情）、' +
        'request_permission（弹窗申请 domain 访问权限）、' +
        'launch / attach / detach / close / release（启动、接入、断开、关闭或释放浏览器控制；close/detach 必须传 browser）。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_BROWSER_MANAGE_OPERATIONS),
            description: '浏览器管理操作类型',
          },
          browser: {
            type: 'string',
            description:
              '目标 browserId 或唯一名称；select 时必填（空字符串表示清除锁定）；close/detach 必填；capabilities/request_permission/release 可选',
          },
          connector: {
            type: 'string',
            minLength: 1,
            description:
              'list/launch/attach 指定的远端 Connector ID 或名称；不能与 local:true 同用',
          },
          local: {
            type: 'boolean',
            description:
              'list/launch/attach 在本机执行时传 true；若此前 select 了远端浏览器，可先 select 空字符串清除选择',
          },
          provider: {
            type: 'string',
            minLength: 1,
            description:
              'list 时查询已安装 Provider 帮助与表单；launch 默认 local，attach 可选 cdp 或已注册 Provider',
          },
          launchForm: {
            type: 'object',
            description: 'list 查询动态启动/接入表单；首次查询传 { values: {} }',
            properties: {
              variant: { type: 'string', description: 'Provider 声明的表单模式' },
              values: {
                type: 'object',
                additionalProperties: true,
                description: '当前表单选择',
              },
            },
            required: ['values'],
            additionalProperties: false,
          },
          app: {
            type: 'string',
            description: 'capabilities 可选：指定目录中的完整 App ID 查询桥方法与可调设置',
          },
          domain: {
            type: 'string',
            description: 'request_permission 必填：需要授权的纯域名（如 example.com）',
          },
          deleteProfile: {
            type: 'boolean',
            description: 'close 可选：删除本地持久化 Profile',
          },
          name: {
            type: 'string',
            description: 'launch 使用默认 local Provider 时的实例名称',
          },
          providerOptions: {
            type: 'object',
            additionalProperties: true,
            description: 'launch/attach 传给所选 Provider 的结构化参数',
          },
          headless: {
            type: 'boolean',
            description: 'launch 本地 Provider 是否无头运行，默认 true',
          },
          userAgentMode: {
            type: 'string',
            enum: ['default', 'desktop'],
            description: 'launch 本地 UA 模式：default 或 desktop（匹配本机 Chrome UA）',
          },
          persistent: {
            type: 'boolean',
            description: 'launch 本地实例关闭后是否保留 Profile，默认 false',
          },
          url: {
            type: 'string',
            description: 'launch 新浏览器打开的初始 URL',
          },
          executablePath: {
            type: 'string',
            description: 'launch 自定义 Chrome 可执行文件路径',
          },
          copyCookieDomains: {
            oneOf: [
              { type: 'array', items: { type: 'string' } },
              { type: 'string', minLength: 1 },
              {
                type: 'object',
                properties: {
                  presets: { type: 'array', items: { type: 'string', minLength: 1 } },
                  domains: { type: 'array', items: { type: 'string' } },
                },
                additionalProperties: false,
              },
            ],
            description:
              'launch 从控制浏览器复制 Cookie：域名数组、已安装能力提供的范围名，或 { presets, domains }',
          },
        },
        required: ['operation'],
      },
    },
    {
      name: 'browser_tab',
      description:
        '管理浏览器标签页。operation: open（打开或按 URL 规则复用标签页，支持首屏设备/App 模拟，返回 tabId 与 webmcp）、list（列出全部标签页）、close（关闭指定 tabId）、group（按 tabIds 分组或 ungroup 取消分组，仅扩展模式支持）。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_TAB_OPERATIONS),
            description: '标签页操作类型',
          },
          tabId: {
            type: 'number',
            description: 'close 必填：要关闭的标签页 ID',
          },
          tabIds: {
            type: 'array',
            items: { type: 'number' },
            description: 'group 必填：要分组或取消分组的标签页 ID 列表',
          },
          title: {
            type: 'string',
            description: 'group 分组标题；ungroup=true 时省略',
          },
          ungroup: {
            type: 'boolean',
            description: 'group 为 true 时取消分组并保留标签页',
          },
          url: {
            type: 'string',
            description: 'open 必填：要打开或匹配复用的页面 URL',
          },
          active: {
            type: 'boolean',
            description: 'open 是否激活目标标签页，默认 false',
          },
          openerTabId: {
            type: 'number',
            description: 'open 来源标签页 ID，用于关联侧边栏对话',
          },
          closeExisting: {
            type: 'boolean',
            description: 'open 打开前是否关闭 Agent 受控的已有标签页，默认 false',
          },
          group: {
            type: 'string',
            description: 'open 把新标签页加入指定标题的分组（仅扩展模式支持）',
          },
          reuse: {
            type: 'string',
            enum: ['never', 'prefer', 'require'],
            description:
              'open 复用策略：never 始终新建，prefer 优先复用，require 仅复用；默认 never',
          },
          match: {
            type: 'object',
            description: 'open 复用标签页时的 URL 匹配规则',
            properties: {
              urlPattern: { type: 'string', description: '支持 * 的完整 URL glob' },
              ignoreSearch: { type: 'boolean', description: '忽略 URL query，默认 false' },
              ignoreHash: { type: 'boolean', description: '忽略 URL hash，默认 false' },
              onMultiple: {
                type: 'string',
                enum: ['error', 'first'],
                description: '多匹配默认报错；first 取第一个',
              },
            },
          },
          restoreFocusOnClose: {
            type: 'boolean',
            description: 'open 新建 active Tab 关闭后是否恢复原活动标签页，默认 false',
          },
          emulation: {
            type: 'object',
            description:
              'open 首屏设备模拟参数（同 browser_environment device，无 enabled/reload）',
            properties: {
              preset: { type: 'string', enum: [...BROWSER_DEVICE_PRESET_NAMES] },
              width: { type: 'number' },
              height: { type: 'number' },
              deviceScaleFactor: { type: 'number' },
              scale: { type: 'number', exclusiveMinimum: 0 },
              mobile: { type: 'boolean' },
              userAgent: { type: 'string' },
              orientation: { type: 'string', enum: ['portrait', 'landscape'] },
              touch: { type: 'boolean' },
              deviceShell: { type: 'boolean' },
              splitScreen: { type: 'boolean' },
            },
          },
          appProfile: {
            type: 'string',
            description:
              'open 首屏注入的 App Profile ID；需要系统栏时同时传 emulation.deviceShell=true',
          },
          os: {
            type: 'string',
            enum: ['ios', 'android'],
            description: 'open 配合 appProfile 使用的容器系统，默认 ios',
          },
          bridgeConfig: {
            type: 'object',
            description:
              'open 配合 appProfile 声明式覆盖桥方法，形如 { methods: { api: { behavior|response|noop, silent? } } }',
          },
        },
        required: ['operation'],
      },
    },
    {
      name: 'browser_page_screenshot',
      description:
        '获取指定标签页的视觉截图（Base64 图片返回），支持全页视口或 CSS selector 单元素截图。适用于视觉判断、Canvas、跨域 iframe 和 UI 排查；常规页面动作后优先读取内置观察结果。',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          selector: {
            type: 'string',
            description: '可选 CSS 选择器，提供后仅截取该元素区域',
          },
          format: {
            type: 'string',
            enum: ['png', 'jpeg'],
            description: '图片格式，默认 png',
            default: 'png',
          },
          quality: {
            type: 'number',
            description: 'JPEG 压缩质量（0-100），默认 80',
            default: 80,
          },
          captureMode: {
            type: 'string',
            enum: ['cdp', 'visible'],
            description:
              '默认 cdp。CDP 的 visible 会按需激活标签页；扩展的 visible 截取已活动标签页且不支持 selector',
          },
        },
        required: ['tabId'],
      },
    },
  ]);
}

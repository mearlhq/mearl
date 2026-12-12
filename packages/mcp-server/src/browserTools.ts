import {
  BROWSER_DEVICE_PRESET_NAMES,
  MCP_BROWSER_MANAGE_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function browserTools() {
  return defineMcpTools([
    {
      name: 'browser_page_screenshot',
      description:
        '获取指定浏览器标签页的视觉截图，以 Base64 编码返回。支持全页截图或指定 CSS 选择器截取单个元素（类似 DevTools "Capture node screenshot"）。适用于视觉判断、Canvas、跨域 iframe、UI 排查和保存快照；常规页面动作后优先读取其内置观察的增量结果，不要固定在每次动作后截图。',
      inputSchema: {
        type: 'object',
        properties: {
          captureMode: {
            type: 'string',
            enum: ['cdp', 'visible'],
            description:
              '默认 cdp。纯 CDP 的 visible 模式会在需要时激活目标标签页并确认可见。扩展的 visible 模式使用已活动的标签页，且不支持 selector。',
          },
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          selector: {
            type: 'string',
            description:
              'CSS 选择器。提供后只截取该元素区域（会自动滚动元素到可见区域），不提供则截取整个页面',
          },
          format: {
            type: 'string',
            enum: ['png', 'jpeg'],
            description:
              '截图格式。png: PNG 格式（无损，默认）; jpeg: JPEG 格式（有损压缩，体积更小）',
            default: 'png',
          },
          quality: {
            type: 'number',
            description:
              'JPEG 质量（仅 format 为 jpeg 时有效）。范围 0-100，默认 80。数值越高质量越好但文件越大',
            default: 80,
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_manage',
      description:
        'launch 启动实例，attach 接入 Provider 已有的目标，detach 断开接入并保留实例，close 关闭实例，release 清理浏览器级控制并保留接入。close 和 detach 必须指定 browser。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: MCP_BROWSER_MANAGE_OPERATIONS },
          browser: { type: 'string' },
          connector: {
            type: 'string',
            minLength: 1,
            description: '执行启动或接入的远端 Connector ID 或名称。',
          },
          local: {
            type: 'boolean',
            description:
              '在本机启动或接入浏览器。接入通过本机 Provider 发现的设备时传 true。若已选中远端浏览器，先用 browser_select_browser 传空字符串清除选择。',
          },
          deleteProfile: { type: 'boolean' },
          name: {
            type: 'string',
            description: '本地实例名称；使用默认 local Provider 时必填',
          },
          provider: {
            type: 'string',
            description: 'Provider ID，默认 local，可选 cdp 或已注册的 Provider',
          },
          providerOptions: {
            type: 'object',
            additionalProperties: true,
            description: '所选 Provider 声明的结构化参数',
          },
          headless: {
            type: 'boolean',
            description: '本地 Provider 是否使用 headless=new，默认 true',
          },
          userAgentMode: {
            type: 'string',
            enum: ['default', 'desktop'],
            description: '本地 UA 模式：default 使用默认 UA；desktop 使用匹配本机 Chrome 的 UA',
            default: 'default',
          },
          persistent: {
            type: 'boolean',
            description: '本地实例关闭后是否保留独立 Profile，默认 false',
            default: false,
          },
          url: {
            type: 'string',
            description: '新浏览器打开的初始 URL',
          },
          executablePath: {
            type: 'string',
            description: 'Chrome 可执行文件路径；省略时自动发现，也可用环境变量配置',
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
              '从控制浏览器复制 Cookie，可传域名数组、已安装能力提供的范围名称，或 {presets, domains} 组合。保留 HttpOnly/Secure/SameSite/过期时间等属性；所需域名权限仍由宿主管理。',
          },
        },
        required: ['operation'],
      },
    },
    {
      name: 'browser_tab_open',
      description:
        '打开或按 URL 规则复用标签页。默认新建并等待加载完成；reuse=prefer 可优先复用，reuse=require 可限制为只复用。响应的 opened/reused 可用于判断流程结束时是否应关闭该 Tab。已发现的 WebMCP 工具随 webmcp 返回。',
      inputSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: '要打开的页面 URL',
          },
          active: {
            type: 'boolean',
            description:
              '是否激活目标标签页。默认 false；扩展免打扰默认开启，使用后台焦点模拟，关闭后才切换前台。activation.mode 区分 background/foreground，visibilityState 不代表窗口在前台',
            default: false,
          },
          openerTabId: {
            type: 'number',
            description:
              '来源标签页 ID。侧边栏对话继续任务时传入，用于把新开或复用的标签页关联到同一对话',
          },
          closeExisting: {
            type: 'boolean',
            description: '打开前是否先关闭 Agent 受控的已有标签页。默认 false',
            default: false,
          },
          group: {
            type: 'string',
            description:
              '把新标签页加入指定标题的标签页分组（同窗口同名分组存在则加入，否则新建）。默认仅在控制会话内新建页时自动归入 Mearl 标签组，无会话调用不自动建组。仅扩展模式支持，CDP 模式忽略',
          },
          reuse: {
            type: 'string',
            enum: ['never', 'prefer', 'require'],
            description:
              'never 始终新建；prefer 匹配到则复用、否则新建；require 只允许复用。默认 never',
            default: 'never',
          },
          match: {
            type: 'object',
            description: '复用标签页时的 URL 匹配规则',
            properties: {
              urlPattern: {
                type: 'string',
                description: '支持 * 的完整 URL glob；省略时精确匹配 url',
              },
              ignoreSearch: {
                type: 'boolean',
                description: '匹配时是否忽略 URL query，默认 false',
              },
              ignoreHash: {
                type: 'boolean',
                description: '匹配时是否忽略 URL hash，默认 false',
              },
              onMultiple: {
                type: 'string',
                enum: ['error', 'first'],
                description: '匹配多个 Tab 时默认报错；first 显式取第一个',
              },
            },
          },
          restoreFocusOnClose: {
            type: 'boolean',
            description: '新建 active Tab 关闭后是否恢复原活动标签页，默认 false',
            default: false,
          },
          emulation: {
            type: 'object',
            description:
              '开 tab 即进入移动端模拟态，等价于随后立即调用 browser_set_device_emulation，但在导航前生效。deviceShell=true 时首屏显示系统栏和底部操作区。字段规则一致（无 enabled/reload）。',
            properties: {
              preset: {
                type: 'string',
                enum: [...BROWSER_DEVICE_PRESET_NAMES],
                description:
                  '内置设备预设，一键提供 viewport/DPR/UA。当前机型在前，旧机型 ID 继续兼容；可与下面字段组合，显式字段覆盖预设值',
              },
              width: { type: 'number', description: '视口宽度（覆盖 preset）' },
              height: { type: 'number', description: '视口高度（覆盖 preset）' },
              deviceScaleFactor: { type: 'number', description: 'devicePixelRatio（覆盖 preset）' },
              scale: {
                type: 'number',
                exclusiveMinimum: 0,
                description:
                  '画面视觉比例，不改变视口 CSS 尺寸或 devicePixelRatio；必须为有限正数，默认 1',
              },
              mobile: {
                type: 'boolean',
                description: '是否启用移动渲染模式。默认从 preset 推断，无 preset 默认 true',
              },
              userAgent: {
                type: 'string',
                description: '自定义 User-Agent（覆盖 preset）。无 preset 时必填',
              },
              orientation: {
                type: 'string',
                enum: ['portrait', 'landscape'],
                description: '横竖屏，landscape 会对调宽高。默认 portrait',
              },
              touch: {
                type: 'boolean',
                description:
                  '是否启用触摸事件并把鼠标事件转成 touch。默认从 preset 推断；无 preset 时跟随 mobile',
              },
              deviceShell: {
                type: 'boolean',
                description: '是否使用 iframe WebView 并渲染顶部状态栏与底部操作区，默认 false',
              },
              splitScreen: {
                type: 'boolean',
                description:
                  '是否在横屏时将首页与业务页分置左右 WebView；仅与 appProfile、deviceShell=true、orientation=landscape 同时生效，默认 false',
              },
            },
          },
          appProfile: {
            type: 'string',
            description:
              '开 tab 即注入 App 客户端环境与 JSBridge（等价于随后调用 browser_set_app_profile，但在首次导航前生效）。不创建根 iframe；需要系统栏时同时传 emulation.deviceShell=true',
          },
          os: {
            type: 'string',
            enum: ['ios', 'android'],
            description: '与 appProfile 配合；容器系统，默认 ios',
          },
          bridgeConfig: {
            type: 'object',
            description:
              '与 appProfile 配合；声明式覆盖桥方法，形如 {methods:{api:{behavior|response|noop,silent?}}}，不执行配置脚本',
          },
        },
        required: ['url'],
      },
    },
    {
      name: 'browser_tab_close',
      description: '关闭指定的浏览器标签页。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '要关闭的标签页 ID（从 tab_open 或 tab_list 获取）',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_get_capabilities',
      description:
        '只读查询当前目标浏览器的已安装 App、动作、设备预设、限制与 Skill/帮助入口。app 可指定目录中的完整 ID，按需获取桥方法与设置详情；不打开页面或启用模拟。支持 action 不代表已取得页面权限或真实授权。',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          app: { type: 'string', description: '可选，查询已安装 App ID 的详细能力' },
          browser: { type: 'string', description: '目标浏览器 ID 或唯一名称；省略沿用当前选择' },
        },
      },
    },
    {
      name: 'browser_tab_list',
      description: '列出当前浏览器窗口中所有标签页的信息，包括 ID、URL、标题和是否活动。',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'browser_tab_group',
      description: '将同一窗口中的标签页加入分组，或取消分组并保留标签页。仅扩展模式支持。',
      inputSchema: {
        type: 'object',
        properties: {
          tabIds: {
            type: 'array',
            items: { type: 'number' },
            description: '标签页 ID 列表，分组最多 100 个，取消分组最多 1000 个',
          },
          title: { type: 'string', description: '分组标题；取消分组时省略' },
          ungroup: { type: 'boolean', description: '为 true 时取消分组并保留标签页' },
        },
        required: ['tabIds'],
      },
    },
  ]);
}

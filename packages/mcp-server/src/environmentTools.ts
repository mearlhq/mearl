import { BROWSER_DEVICE_PRESET_NAMES, defineMcpTools } from './toolActions.js';

export function environmentTools() {
  return defineMcpTools([
    {
      name: 'browser_set_device_emulation',
      description:
        '把目标标签页切换为移动端模拟态：视口尺寸 / DPR / UA / 触摸事件按指定设备生效，并可独立调整视觉比例。deviceShell=true 时把业务页放入 iframe WebView，并在外层渲染顶部状态栏与底部操作区；false/省略时保持纯 CDP 模拟。作用域仅限该 tab，启用后默认 reload，enabled=false 清除模拟与系统栏。',
      inputSchema: {
        type: 'object',
        properties: {
          enabled: {
            type: 'boolean',
            description: '必填。true=启用模拟（按 preset/参数生效），false=清除模拟回到桌面态',
          },
          preset: {
            type: 'string',
            enum: [...BROWSER_DEVICE_PRESET_NAMES],
            description:
              '内置设备预设，一键提供 viewport/DPR/UA。当前机型在前，旧机型 ID 继续兼容；可与下面的字段组合，显式字段会覆盖预设值',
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
            description:
              '是否启用移动渲染模式（影响 hover/pointer media query、viewport meta 行为）。默认从 preset 推断，无 preset 默认 true',
          },
          userAgent: { type: 'string', description: '自定义 User-Agent（覆盖 preset）' },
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
              '是否在横屏 App 容器中将首页与业务页分置左右 WebView；仅在当前已启用端模拟、deviceShell=true、orientation=landscape 时生效，默认 false',
          },
          reload: {
            type: 'boolean',
            description:
              '启用模拟后是否重载页面（让 JS 读到新的 navigator.userAgent / window.innerWidth）。默认 true',
          },
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
        },
        required: ['tabId', 'enabled'],
      },
    },
    {
      name: 'browser_set_app_profile',
      description:
        '为目标标签页应用 Profile。用 browser_get_capabilities 查询可用 ID、限制和说明。按已安装的 Profile 和集成启用环境变量、JSBridge、桥协议和 Protocol 页面接口环境。传 emulation 时由同一个调用联动设备模拟与 iframe 系统外壳；省略 emulation 时不改变设备状态。',
      inputSchema: {
        type: 'object',
        properties: {
          enabled: {
            type: 'boolean',
            description: '必填。true=启用容器模拟，false=清除并还原设备模拟',
          },
          profile: {
            type: 'string',
            description: 'Profile ID（enabled=true 时必填），决定 UA/桥对象/环境判断特征',
          },
          os: {
            type: 'string',
            enum: ['ios', 'android'],
            description: '容器系统，默认 ios',
          },
          refreshDefinition: {
            type: 'boolean',
            description: '立即采用最新 Profile，保留用户显式设置',
          },
          lockDefinition: {
            type: 'boolean',
            description: '固定当前定义；默认在下次刷新或文档导航时自动更新',
          },
          appVersion: { type: 'string', description: '覆盖配置中的默认 App 版本号' },
          deviceModel: {
            type: 'string',
            description: 'Android 机型名（拼入 UA 与 __DEVICE_MODEL__）',
          },
          bridgeConfig: {
            type: 'object',
            description:
              '声明式覆盖桥方法，形如 {methods:{api:{behavior|response|noop,silent?}}}；扩展会先合并同一 Profile 的本地配置',
          },
          networkControl: {
            type: ['object', 'null'],
            properties: { id: { type: 'string' }, value: { type: 'string' } },
            required: ['id', 'value'],
            additionalProperties: false,
            description: '可选已安装网络控件 {id,value}；null 清除，省略时保持当前设置。',
          },
          emulation: {
            type: 'object',
            description:
              '可选设备联动参数；字段覆盖Profile 推荐的设备，空对象使用推荐设备，deviceShell 默认 true。省略时不设置或清除设备。',
            properties: {
              preset: {
                type: 'string',
                enum: [...BROWSER_DEVICE_PRESET_NAMES],
              },
              width: { type: 'number' },
              height: { type: 'number' },
              deviceScaleFactor: { type: 'number' },
              scale: { type: 'number', exclusiveMinimum: 0 },
              mobile: { type: 'boolean' },
              userAgent: { type: 'string' },
              orientation: {
                type: 'string',
                enum: ['portrait', 'landscape'],
              },
              touch: { type: 'boolean' },
              deviceShell: {
                type: 'boolean',
                description: '是否使用根 iframe WebView 并显示系统栏；在 emulation 内默认 true',
              },
              splitScreen: {
                type: 'boolean',
                description:
                  '是否在横屏时将首页与业务页分置左右 WebView；仅与 deviceShell=true、orientation=landscape 同时生效，默认 false',
              },
            },
          },
          reload: {
            type: 'boolean',
            description: '应用/清除后是否重载页面，默认 true',
          },
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
        },
        required: ['tabId', 'enabled'],
      },
    },
    {
      name: 'browser_set_timezone',
      description:
        '覆盖目标标签页的时区，作用域仅限该 tab，立即影响 Date / Intl 等页面时间 API。timezone 使用 IANA 时区标识（如 Asia/Shanghai、America/New_York）；传空字符串恢复浏览器默认时区。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          timezone: {
            type: 'string',
            description: 'IANA 时区标识；空字符串表示清除覆盖',
          },
        },
        required: ['tabId', 'timezone'],
      },
    },
    {
      name: 'browser_get_cookie',
      description:
        '从目标浏览器读取一个指定非分区 Cookie，用于验证页面分支、实验或当前账号标识。必须明确传 Cookie 名，不支持列举全部 Cookie；HttpOnly Cookie 会被拒绝，禁止读取认证 Token。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '可选；指定标签页的 Cookie 存储区，省略时使用浏览器默认存储区',
          },
          name: {
            type: 'string',
            description: 'Cookie 名称',
          },
          url: {
            type: 'string',
            description: 'Cookie 查询 URL；未传 tabId 时必填，省略时使用指定标签页 URL',
          },
          domain: {
            type: 'string',
            description: '可选精确域过滤，只允许 Cookie 查询 URL 的 host 或它的父域',
          },
          path: {
            type: 'string',
            description: '可选精确 path 过滤',
          },
        },
        required: ['name'],
        anyOf: [{ required: ['url'] }, { required: ['tabId'] }],
      },
    },
    {
      name: 'browser_set_cookie',
      description:
        '在目标浏览器设置一个指定非分区 session Cookie。url 与 tabId 至少传一个；未传 tabId 时使用浏览器默认存储区。domain 只允许目标 URL 的 host 或它的父域。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '可选；指定标签页的 Cookie 存储区，reload=true 时必填',
          },
          url: {
            type: 'string',
            description: 'Cookie 目标 URL；未传 tabId 时必填，省略时使用指定标签页 URL',
          },
          name: {
            type: 'string',
            description: 'Cookie 名称',
          },
          value: {
            type: 'string',
            description: 'Cookie 值，可传空字符串；空字符串不会删除 Cookie',
          },
          domain: {
            type: 'string',
            description: 'Cookie 域，默认目标 URL 的 host；只允许目标 host 或它的父域',
          },
          path: {
            type: 'string',
            description: 'Cookie path，默认 /',
          },
          reload: {
            type: 'boolean',
            description: '设置后是否刷新指定 tabId，默认 false；true 时必须传 tabId',
          },
        },
        required: ['name', 'value'],
        anyOf: [{ required: ['url'] }, { required: ['tabId'] }],
      },
    },
  ]);
}

import {
  BROWSER_DEVICE_PRESET_NAMES,
  MCP_ENVIRONMENT_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function environmentTools() {
  return defineMcpTools([
    {
      name: 'browser_environment',
      description:
        '配置标签页运行环境与非分区 Cookie。' +
        'operation: device（切换或清除移动端设备模拟，需 tabId + enabled）、' +
        'app_profile（应用或清除已安装 App Profile 与 JSBridge，需 tabId + enabled，可用 browser_manage capabilities 查可用 ID）、' +
        'timezone（覆盖或清除 IANA 时区，需 tabId + timezone，空字符串恢复默认）、' +
        'get_cookie（读取单个非分区非 HttpOnly Cookie，需 name 与 url/tabId 至少其一）、' +
        'set_cookie（设置非分区 session Cookie，需 name + value 与 url/tabId 至少其一）。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_ENVIRONMENT_OPERATIONS),
            description: '环境或 Cookie 操作类型',
          },
          tabId: {
            type: 'number',
            description:
              '目标标签页 ID（device/app_profile/timezone 必填；cookie 可选，reload=true 时必填）',
          },
          enabled: {
            type: 'boolean',
            description: 'device / app_profile 必填：true 启用，false 清除',
          },
          preset: {
            type: 'string',
            enum: [...BROWSER_DEVICE_PRESET_NAMES],
            description: 'device 内置设备预设，一键提供视口/DPR/UA，可被显式字段覆盖',
          },
          width: { type: 'number', description: 'device 视口宽度' },
          height: { type: 'number', description: 'device 视口高度' },
          deviceScaleFactor: { type: 'number', description: 'device DPR' },
          scale: {
            type: 'number',
            exclusiveMinimum: 0,
            description: 'device 画面视觉比例，默认 1',
          },
          mobile: { type: 'boolean', description: 'device 是否启用移动渲染模式' },
          userAgent: { type: 'string', description: 'device 自定义 UA（无 preset 时必填）' },
          orientation: {
            type: 'string',
            enum: ['portrait', 'landscape'],
            description: 'device 横竖屏，默认 portrait',
          },
          touch: { type: 'boolean', description: 'device 是否启用触摸事件' },
          deviceShell: {
            type: 'boolean',
            description: 'device 是否使用 iframe WebView 并渲染顶部状态栏与底部操作区，默认 false',
          },
          splitScreen: {
            type: 'boolean',
            description: 'device 横屏 App 容器左右分屏（需端模拟 + deviceShell=true + landscape）',
          },
          reload: {
            type: 'boolean',
            description: 'device / app_profile 默认 true；set_cookie 默认 false',
          },
          profile: {
            type: 'string',
            description: 'app_profile enabled=true 时必填：已安装的 Profile ID',
          },
          os: {
            type: 'string',
            enum: ['ios', 'android'],
            description: 'app_profile 容器系统，默认 ios',
          },
          refreshDefinition: {
            type: 'boolean',
            description: 'app_profile 立即采用最新 Profile 并保留显式设置',
          },
          lockDefinition: {
            type: 'boolean',
            description: 'app_profile 固定当前定义，默认下次导航自动更新',
          },
          appVersion: { type: 'string', description: 'app_profile 覆盖默认 App 版本号' },
          deviceModel: { type: 'string', description: 'app_profile Android 机型名' },
          bridgeConfig: {
            type: 'object',
            description:
              'app_profile 声明式覆盖桥方法，形如 { methods: { api: { behavior|response|noop, silent? } } }',
          },
          networkControl: {
            type: ['object', 'null'],
            properties: { id: { type: 'string' }, value: { type: 'string' } },
            required: ['id', 'value'],
            additionalProperties: false,
            description: 'app_profile 可选网络控件 { id, value }；null 清除，省略保持当前设置',
          },
          emulation: {
            type: 'object',
            description:
              'app_profile 联动设备模拟参数（空对象使用推荐设备，deviceShell 默认 true）；省略不改设备状态',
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
          timezone: {
            type: 'string',
            description: 'timezone 必填：IANA 时区标识（如 Asia/Shanghai），空字符串恢复默认',
          },
          name: {
            type: 'string',
            description: 'get_cookie / set_cookie 必填：Cookie 名称（不支持列举全部）',
          },
          value: {
            type: 'string',
            description: 'set_cookie 必填：Cookie 值（空字符串不会删除 Cookie）',
          },
          url: {
            type: 'string',
            description: 'get_cookie / set_cookie 查询或目标 URL；未传 tabId 时必填',
          },
          domain: {
            type: 'string',
            description: 'get_cookie / set_cookie 精确域（仅允许目标 URL host 或其父域）',
          },
          path: {
            type: 'string',
            description: 'get_cookie / set_cookie 路径（set_cookie 默认 /）',
          },
        },
        required: ['operation'],
      },
    },
  ]);
}

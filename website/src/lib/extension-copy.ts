import type { Locale } from './site';

export interface ExtensionFeatureItem {
  title: string;
  summary: string;
}

export interface CompatibilityRow {
  version: string;
  capability: string;
  note: string;
}

export interface ExtensionCopy {
  entryPoints: Array<{ id: string; title: string; text: string }>;

  integrationTitle: string;
  integrationText: string;
  integrationSetup: string;
  dndTitle: string;
  dndText: string;
  coexistTitle: string;
  coexistText: string;

  chatTitle: string;
  chatText: string;
  chatAgentsTitle: string;
  chatAgentsText: string;
  chatChartsTitle: string;
  chatChartsText: string;

  devtoolsTitle: string;
  devtoolsText: string;
  devtoolsFeatures: ExtensionFeatureItem[];
  devtoolsFlowTitle: string;
  devtoolsSteps: string[];

  toolsTitle: string;
  toolsText: string;
  updatesTitle: string;
  updatesText: string;

  compatTitle: string;
  compatLead: string;
  compatColumns: [string, string, string];
  compatRows: CompatibilityRow[];
}

export const extensionCopy: Record<Locale, ExtensionCopy> = {
  'zh-CN': {
    entryPoints: [
      {
        id: 'mearl-integration',
        title: 'Agent 集成与后台运行',
        text: 'Agent 通过 Native Messaging 读取快照、操作和调试网页，默认不切换标签页或唤起窗口。',
      },
      {
        id: 'agent-chat',
        title: 'Agent 对话与图表预览',
        text: '在弹窗或侧边栏围绕当前标签页对话、圈选批注并预览 HTML 图表。',
      },
      {
        id: 'devtools',
        title: 'DevTools 调试与设备模拟',
        text: '在 Mearl 面板查看请求、日志、Mock 响应、请求规则与手机壳模拟。',
      },
      {
        id: 'compatibility',
        title: '浏览器兼容性',
        text: 'Chrome 120+ 基础能力，以及设备外壳、用户脚本和内置翻译的版本要求。',
      },
    ],

    integrationTitle: 'Agent 集成与后台运行',
    integrationText:
      '扩展通过 Native Messaging 连接本地服务，让本地或云端 Agent 操作当前 Chrome 配置下的标签页。通过 Skills、MCP 或 CLI，Agent 可以读取页面快照、点击、输入文字、截图，也可以查看同一次操作产生的请求和日志。',
    integrationSetup: '安装扩展并启动 Mearl 本机服务，在扩展的「Agent 集成」里确认已连接。',
    dndTitle: '默认免打扰',
    dndText:
      '扩展默认开启「免打扰」：Agent 请求激活页面时，保持页面在后台运行，不切换标签页也不唤起窗口。需要 Agent 将页面带到前台时，可在设置中关闭「免打扰」；该偏好只影响前台切换，不会关闭 Agent 服务。',
    coexistTitle: '扩展和外部 Provider 如何配合',
    coexistText:
      'Agent 服务与 Native Host 完成握手后，才允许控制网页。服务开关保存在当前浏览器配置的 storage.local 中。在 macOS 上，Provider 可以通过 extensionAgentDefault.macBundleIds 指定由它接管的浏览器。如果 Native Host 的直接父进程的 Bundle ID 与之匹配，CLI、SDK 和 MCP 在查找本机浏览器时会跳过这条扩展连接，避免重复列出同一浏览器。扩展里的工具箱和 Agent 对话仍可独立使用。安装或卸载 Provider 时，规则会自动更新。升级时请同步更新扩展和 Native Host。',

    chatTitle: 'Agent 对话与图表预览',
    chatText:
      '从工具栏弹窗或 Agent 侧边栏直接围绕当前标签页发起对话。点击对话工具栏里的侧边栏图标可在侧边栏继续，并在网页上选取元素或添加批注。弹窗顶部默认提供浏览器管理，可查看本机连接及已安装的外部 Provider（如桌面 App、手机等）。',
    chatAgentsTitle: '选择与登录 Agent',
    chatAgentsText:
      '可在 Agent 菜单中切换 Codex 或 Qoder。若缺少本地组件，点击「安装」即可直接补齐；点击「登录 Qoder」在浏览器完成授权后，回到对话点击「重发」即可重新发送之前失败的纯文本消息。',
    chatChartsTitle: 'HTML 图表预览与安全边界',
    chatChartsText:
      '弹窗和侧边栏都支持预览 Codex 引用的 HTML 图表（文件保存在 ~/.mearl/visualizations 或 Codex 的 visualizations 目录；Mearl 对话会提示 Codex 将内嵌图表保存到 ~/.mearl/visualizations，只要文件仍在，历史消息就能继续展示）。预览会自动加载 jsDelivr、cdnjs、esm.sh、unpkg 上的图表库、Codex 图表与小组件运行时以及 Google Fonts / Bunny Fonts——CDN 脚本可读取预览内的图表内容，但预览会拦截 fetch() 等接口请求。',

    devtoolsTitle: 'DevTools 调试与设备模拟',
    devtoolsText:
      '在网页按 F12 打开开发者工具并切换到 Mearl 面板，把抓包、日志、Mock、请求规则和移动端预览放在同一处。',
    devtoolsFeatures: [
      {
        title: '请求查看与埋点',
        summary:
          '查看 HTTP / Protocol 请求、响应正文与埋点事件。使用固定机型手机壳时，Mearl Panel 在宽窗口自动显示在设备旁、窄窗口自动收起，可点击「调试」图标切换并拖动分隔线记住宽度；截图和操作默认以当前业务 WebView 为目标。',
      },
      {
        title: '设备模拟与手机壳',
        summary:
          '「系统栏」开关可显示顶部状态栏与底部操作区（Agent 命令通过 deviceShell 控制）。使用单个 WebView 的受支持固定机型还提供扩展专有的「手机壳」开关（默认开启，并沿用已保存偏好）。',
      },
      {
        title: '控制台日志',
        summary: '同步收集页面控制台日志，便于和同一次操作触发的网络请求对照排查。',
      },
      {
        title: '动态 Mock',
        summary:
          '借助 Chrome debugger API 动态覆写接口响应，无需改后端代码即可验证空态和异常分支。',
      },
      {
        title: '请求规则',
        summary: '基于 Declarative Net Request 配置请求重定向与请求头修改规则。',
      },
    ],
    devtoolsFlowTitle: '常见排查步骤',
    devtoolsSteps: [
      '在 Mearl 面板复现问题，先对照该请求的响应状态、正文与同一次操作触发的控制台报错。',
      '重放请求，确认接口是否稳定返回同样结果。',
      '配置 Mock 模拟空响应或报错，刷新页面验证前端处理逻辑。',
    ],

    toolsTitle: '工具箱与扩展更新',
    toolsText:
      '点击 Chrome 工具栏图标打开 Mearl 弹窗，可直接使用 JSON 与 URL 格式化、浏览器管理、请求规则（默认收在工具箱内），以及通过 Skill 插件安装的自定义工具界面。',
    updatesTitle: '更新提示',
    updatesText:
      '通过 setup 安装的版本按远端配置检测更新，Chrome 商店管理的版本在后台下载完成后提示；两种方式都由用户主动点击重新加载，并可直接查看对应版本日志。',

    compatTitle: '浏览器兼容性',
    compatLead:
      '基础调试与 Agent 控制需要 Chrome 120 及以上；部分扩展特性随 Chrome 新能力逐步开放：',
    compatColumns: ['Chrome 版本', '支持能力', '使用说明'],
    compatRows: [
      {
        version: 'Chrome 120+',
        capability: '基础扩展与 Agent 侧边栏',
        note: 'Chrome 120–140 可用快捷键打开侧边栏、通过 Chrome 侧边栏关闭按钮关闭；Chrome 141 起支持快捷键关闭。',
      },
      {
        version: 'Chrome 125+',
        capability: '设备外壳与 App 页面运行时',
        note: '支持固定机型手机壳预览以及带页面运行时的 App Profile 配置。',
      },
      {
        version: 'Chrome 135+',
        capability: '插件页面脚本',
        note: 'Chrome 135–137 需在扩展程序页开启「开发者模式」；Chrome 138 起在 Mearl 扩展详情页开启「允许用户脚本」。',
      },
      {
        version: 'Chrome 138+',
        capability: '浏览器内置翻译',
        note: '可调用浏览器原生翻译能力配合翻译类 Skill 使用。',
      },
    ],
  },

  en: {
    entryPoints: [
      {
        id: 'mearl-integration',
        title: 'Agent integration & background mode',
        text: 'Expose snapshots, actions, and telemetry over Native Messaging without stealing focus.',
      },
      {
        id: 'agent-chat',
        title: 'Agent Chat & chart previews',
        text: 'Chat about the active tab in popup or side panel, annotate elements, and render HTML charts.',
      },
      {
        id: 'devtools',
        title: 'DevTools & device simulation',
        text: 'Inspect requests, console logs, mocks, request rules, and phone frames in one panel.',
      },
      {
        id: 'compatibility',
        title: 'Browser compatibility',
        text: 'Chrome 120+ baseline and version notes for Device Shell, user scripts, and translation.',
      },
    ],

    integrationTitle: 'Agent integration & background mode',
    integrationText:
      'Exposes browser capabilities from your active Chrome profile to local or cloud AI agents over Native Messaging (supporting Skills, MCP, and CLI). Agents can read compact snapshots, click and type, take screenshots, and inspect requests and console logs.',
    integrationSetup:
      'Install the extension and start the local Mearl service, then confirm Agent Integration shows a connection.',
    dndTitle: 'Avoid foreground interruptions by default',
    dndText:
      'The extension prevents foreground activation by default: when an agent requests activation, pages stay in the background without switching tabs or raising windows. Turn off this preference in settings when you want pages brought forward; doing so only changes focus behavior and does not disable the Agent service.',
    coexistTitle: 'Handshake & external Provider coexistence',
    coexistText:
      'The Agent service completes the Native Host management handshake before enabling page control, saving the service switch in the profile storage.local. Installed Providers can declare managed browsers via extensionAgentDefault.macBundleIds: on macOS, matching direct parent Bundle IDs excludes that extension connection from local CLI, SDK, and MCP discovery to prevent duplicate targets, while the in-browser Toolbox and Agent Chat continue running with the profile settings. Discovery updates automatically when Providers are installed or removed; update the extension and Native Host together.',

    chatTitle: 'Agent Chat & chart previews',
    chatText:
      'Chat about the current tab from the toolbar popup or Agent side panel. Click the side panel icon in the Chat toolbar to continue in the side panel, pick page elements, and add annotations. Browser Management is pinned in the popup header by default so you can inspect local connections and installed external Providers (such as desktop apps or phones).',
    chatAgentsTitle: 'Agents & sign-in',
    chatAgentsText:
      'Switch between Codex and Qoder from the Agent menu. Choose Install to add missing local components directly. For Qoder, choose Sign in to Qoder to authorize in the browser, then return to Agent Chat and click Resend for any failed plain-text message.',
    chatChartsTitle: 'HTML chart previews & security boundaries',
    chatChartsText:
      'Both chat surfaces preview HTML charts referenced by Codex from ~/.mearl/visualizations or the Codex visualizations directory (Mearl directs Codex to save inline charts under ~/.mearl/visualizations so history remains viewable while files exist). Previews load chart libraries from jsDelivr, cdnjs, esm.sh, and unpkg, Codex chart/widget runtimes, and Google Fonts or Bunny Fonts — CDN scripts can read preview chart content, while API requests such as fetch() are blocked.',

    devtoolsTitle: 'DevTools debugging & device simulation',
    devtoolsText:
      'Press F12 on any page and open the Mearl panel to combine request inspection, console logs, mocks, request rules, and mobile previews.',
    devtoolsFeatures: [
      {
        title: 'Requests & analytics',
        summary:
          'Inspect HTTP / Protocol requests, response bodies, and analytics events. With a fixed phone frame, Mearl Panel sits beside the device in wide windows and collapses in narrow ones; toggle it via the Debug icon and drag the divider to persist width. Screenshots and actions target the active WebView.',
      },
      {
        title: 'Device simulation & phone frame',
        summary:
          'Toggle System bars for status and bottom controls (also controllable from agents via deviceShell). Supported fixed devices with a single WebView also include an extension-only Phone frame toggle (enabled by default, preference persisted).',
      },
      {
        title: 'Console logs',
        summary: 'Collect page console logs alongside network traffic from the same action.',
      },
      {
        title: 'Dynamic mocks',
        summary:
          'Override API responses live via the Chrome debugger API to verify empty and error states.',
      },
      {
        title: 'Request rules',
        summary: 'Redirect requests and modify headers using Declarative Net Request.',
      },
    ],
    devtoolsFlowTitle: 'Typical debugging loop',
    devtoolsSteps: [
      'Reproduce the issue in the Mearl panel and compare the HTTP status, response body, and console errors.',
      'Replay the request to verify whether the endpoint returns the same response consistently.',
      'Mock an empty or error response, refresh the page, and confirm how the UI handles it.',
    ],

    toolsTitle: 'Toolbox & updates',
    toolsText:
      'Open Mearl from the Chrome toolbar for JSON/URL formatting, Browser Management, request rules (in the Toolbox by default), and custom tool UIs installed from Skill plugins.',
    updatesTitle: 'Update notifications',
    updatesText:
      'Setup-managed installs check remote configuration, while Chrome-managed installs notify once an update finishes downloading. Both wait for you to reload explicitly and link directly to the matching release notes.',

    compatTitle: 'Browser compatibility',
    compatLead:
      'Core debugging and agent control require Chrome 120 or later; newer features unlock by Chrome version:',
    compatColumns: ['Chrome version', 'Capabilities', 'Notes'],
    compatRows: [
      {
        version: 'Chrome 120+',
        capability: 'Core extension & Agent side panel',
        note: 'On Chrome 120–140, open the side panel with the shortcut and close via Chrome’s close button. Chrome 141+ supports closing with the shortcut.',
      },
      {
        version: 'Chrome 125+',
        capability: 'Device Shell & page-runtime App profiles',
        note: 'Required for fixed phone frames and App Profiles with a page runtime.',
      },
      {
        version: 'Chrome 135+',
        capability: 'Plugin page scripts',
        note: 'Enable Developer mode on chrome://extensions for Chrome 135–137; enable Allow User Scripts in Mearl extension details on Chrome 138+.',
      },
      {
        version: 'Chrome 138+',
        capability: 'Built-in browser translation',
        note: 'Enables native browser translation for translation Skills.',
      },
    ],
  },
};

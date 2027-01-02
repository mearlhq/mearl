import type { Locale, Page } from './site';

export interface SurfaceItem {
  id: 'chrome' | 'desktop' | 'mobile' | 'cdp' | 'external';
  label: string;
  shortLabel: string;
  headline: string;
  description: string;
  command: string;
  capabilities: string[];
  targetHost: string;
  page: Page;
  anchor?: string;
}

export interface CodeLine {
  tokens: Array<{
    kind?: 'kw' | 'fn' | 'str' | 'num' | 'cmt' | 'flag' | 'key' | 'op';
    text: string;
  }>;
}

export interface CodeTab {
  id: string;
  label: string;
  badge: string;
  summary: string;
  lang: string;
  rawCode: string;
  lines: CodeLine[];
  docLabel: string;
  page: Page;
}

export interface SkillHighlight {
  id: string;
  name: string;
  summary: string;
  href?: string;
  badge?: string;
}

export interface AdapterHighlight {
  id: 'opencli' | 'bb-browser';
  name: string;
  summary: string;
  command: string;
  page: Page;
  cta: string;
}

export type ComparisonSupport = 'yes' | 'partial' | 'no';
export type ComparisonToolKey = 'mearl' | 'playwright' | 'agentBrowser' | 'opencli';

export interface ComparisonColumn {
  id: ComparisonToolKey;
  name: string;
  subtitle: string;
  highlight?: boolean;
}

export interface ComparisonCell {
  level: ComparisonSupport;
  text: string;
}

export interface ComparisonRow {
  id: string;
  capability: string;
  cells: Record<ComparisonToolKey, ComparisonCell>;
}

export interface ComparisonCopy {
  eyebrow: string;
  title: string;
  lead: string;
  dimensionLabel: string;
  legend: Record<ComparisonSupport, string>;
  columns: ComparisonColumn[];
  rows: ComparisonRow[];
  note: string;
}

export interface HomeCopy {
  metaTitle: string;
  metaDescription: string;
  eyebrowLicense: string;
  eyebrowScope: string;
  heroTitleLine1: string;
  heroTitleLine2: string;
  heroTitleAccent: string;
  heroLead: string;
  ctaPrimary: string;
  shortcuts: Array<{
    icon: 'terminal' | 'key' | 'devices' | 'puzzle';
    title: string;
    label: string;
    page: Page;
    anchor?: string;
  }>;

  surfacesEyebrow: string;
  surfacesTitle: string;
  surfacesLead: string;
  surfacesNote: string;
  surfaces: SurfaceItem[];

  codeEyebrow: string;
  codeTitle: string;
  codeLead: string;
  codeTabs: CodeTab[];

  skillsEyebrow: string;
  skillsTitle: string;
  skillsLead: string;
  skillsAllCta: string;
  skillsBuildCta: string;
  skillsList: SkillHighlight[];
  adaptersEyebrow: string;
  adaptersLead: string;
  adaptersList: AdapterHighlight[];

  comparison: ComparisonCopy;

  finaleEyebrow: string;
  finaleTitle: string;
  finaleLead: string;
  finaleSteps: Array<{ num: string; label: string }>;
  finalePrimaryCta: string;
  finaleSecondaryCta: string;
  finaleExtensionCta: string;
}

export const homeCopy: Record<Locale, HomeCopy> = {
  'zh-CN': {
    metaTitle: 'Mearl — AI Agent 浏览器、桌面与手机自动化（CLI / Skill / MCP）',
    metaDescription:
      '从已登录的 Chrome 与 CLI/Skill 起步，无需下载浏览器：让 AI Agent 操作页面、抓包、原地 Mock 接口并发送带 Cookie 请求，完成真实环境下的页面与接口验证；按需安装 Provider 可延伸至桌面原生 App 与手机真机。',
    eyebrowLicense: 'Apache-2.0 开源',
    eyebrowScope: '网页 · 桌面 · 手机',
    heroTitleLine1: '网页、桌面与手机',
    heroTitleLine2: '让 Agent 实景验证',
    heroTitleAccent: '实景验证',
    heroLead:
      '直接复用已登录的浏览器，让 Agent 操作页面、调试验证并沉淀为可复用流程，也可按需延伸至桌面 App 与手机真机。',
    ctaPrimary: '开始安装',
    shortcuts: [
      {
        icon: 'terminal',
        title: '一条命令安装',
        label: '配置 CLI 和 Agent Skill',
        page: 'installation',
      },
      {
        icon: 'key',
        title: '复用登录态',
        label: '用浏览器 Cookie 发送请求',
        page: 'authenticated-requests',
      },
      {
        icon: 'devices',
        title: '连接设备',
        label: '网页、桌面应用和手机',
        page: 'home',
        anchor: '#surfaces',
      },
      {
        icon: 'puzzle',
        title: '选择接入方式',
        label: 'Skill、CLI、SDK 和 MCP',
        page: 'home',
        anchor: '#interfaces',
      },
    ],

    surfacesEyebrow: '连接方式',
    surfacesTitle: '选择要操作的浏览器或设备',
    surfacesLead: '连接日常使用的 Chrome、独立的测试浏览器、桌面应用或手机。',
    surfacesNote: '可用操作取决于连接方式、浏览器和已安装的 Provider。',
    surfaces: [
      {
        id: 'chrome',
        label: 'Chrome 扩展',
        shortLabel: 'Chrome',
        headline: '连接日常使用的 Chrome',
        description:
          '扩展连上 Mearl 本机服务后，Agent 就能操作你已登录的网页。你也可以在 Chrome 里使用工具箱、与 Agent 对话或调试网页。',
        command: `npx @mearl/setup\nmearl check && mearl browser_list`,
        capabilities: [
          '复用标签页与 Cookie',
          'DevTools 抓包与 Mock',
          '扩展工具箱与 Agent 对话',
          '设备模拟与 App Profile',
        ],
        targetHost: 'Chrome ≥ 120 · Native Messaging',
        page: 'extension',
      },
      {
        id: 'desktop',
        label: '桌面 App',
        shortLabel: '桌面',
        headline: '操作 macOS、Windows 和 Linux 桌面应用',
        description:
          '安装 @mearl/provider-desktop 后，就能用同一套 Mearl 命令查看窗口里的控件、点击按钮和输入文字。',
        command: `npx @mearl/setup provider install @mearl/provider-desktop\nmearl desktop --help`,
        capabilities: [
          'macOS / Windows / Linux',
          '窗口和控件快照',
          '点击、输入与快捷键',
          '无需浏览器扩展',
        ],
        targetHost: '@mearl/provider-desktop',
        page: 'desktop-and-mobile',
      },
      {
        id: 'mobile',
        label: '手机与模拟器',
        shortLabel: '手机',
        headline: '调试手机网页，操作原生应用',
        description:
          '安装 @mearl/provider-mobile 后，连接真机或 iOS 模拟器，就能调试浏览器和 App 内的网页，也能操作原生控件。',
        command: `npx @mearl/setup provider install @mearl/provider-mobile\nmearl mobile --help`,
        capabilities: [
          'Android Chrome & iOS Safari',
          '已开启调试的 WebView',
          'Android / iOS 原生界面',
          '支持 iOS 模拟器',
        ],
        targetHost: '@mearl/provider-mobile',
        page: 'desktop-and-mobile',
      },
      {
        id: 'cdp',
        label: 'CDP',
        shortLabel: 'CDP',
        headline: '调试 Chromium 和 Electron 中的网页',
        description:
          '无需安装扩展。你可以启动独立的 Chrome 实例，也可以通过 CDP 连接已开启远程调试的浏览器或 Electron 应用。',
        command: `mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"endpointFile":"/path/to/cdp-url"}}'`,
        capabilities: [
          '独立的 Chrome 实例',
          'Electron 应用内的网页',
          '远程 CDP 连接（wss://）',
          '通过 Cloud Connector 转发',
        ],
        targetHost: 'Built-in CDP Provider',
        page: 'browsers',
        anchor: '#connections',
      },
      {
        id: 'external',
        label: '其他平台',
        shortLabel: '更多',
        headline: '接入更多浏览器和设备',
        description:
          'Firefox 和 EgoLite 都有官方 Provider。你也可以按照 Mearl 的接口规范开发自己的 Provider，接入其他浏览器或设备。',
        command: `npx @mearl/setup provider install @mearl/provider-firefox\nmearl get_capabilities --browser '<browserId>'`,
        capabilities: [
          'Firefox WebDriver BiDi',
          'EgoLite Agent Space',
          '自有设备和云浏览器',
          '查看支持的操作',
        ],
        targetHost: '@mearl/provider',
        page: 'reference/providers',
      },
    ],

    codeEyebrow: '开发与集成',
    codeTitle: '用对话或代码调用 Mearl',
    codeLead: '可以直接把任务交给 Agent，也可以用 CLI、TypeScript SDK 或 MCP 接入自己的程序。',
    codeTabs: [
      {
        id: 'skill',
        label: 'Agent 对话',
        badge: 'Skill / MCP',
        summary: '用 setup 配好 Skill 或 MCP 后，直接告诉 Agent 要在浏览器里做什么、检查什么。',
        lang: 'Prompt',
        rawCode:
          '用 Mearl 在我的浏览器里打开 https://example.com，检查页面加载后的主标题和网络请求；如果接口没有报错，截一张图发给我。',
        lines: [
          { tokens: [{ kind: 'str', text: '用 Mearl 在我的浏览器里打开 https://example.com，' }] },
          { tokens: [{ kind: 'str', text: '检查页面加载后的主标题和网络请求，' }] },
          { tokens: [{ kind: 'str', text: '如果接口无报错，截一张图发给我。' }] },
        ],
        docLabel: '快速上手指南',
        page: 'quick-start',
      },
      {
        id: 'cli',
        label: 'CLI 脚本',
        badge: 'mearl run',
        summary: '用 mearl run 打开网页，在终端打印页面快照。',
        lang: 'Shell',
        rawCode: `mearl browser_list
mearl run <<'JS'
const tab = await mearl.tabOpen({
  url: 'https://example.com',
  reuse: 'prefer',
});
const snap = await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' });
console.log(snap.snapshot);
JS`,
        lines: [
          { tokens: [{ kind: 'fn', text: 'mearl' }, { text: ' browser_list' }] },
          {
            tokens: [
              { kind: 'fn', text: 'mearl' },
              { text: ' run ' },
              { kind: 'op', text: '<<' },
              { kind: 'str', text: "'JS'" },
            ],
          },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' tab ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'tabOpen' },
              { text: '({' },
            ],
          },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'url' },
              { text: ': ' },
              { kind: 'str', text: "'https://example.com'" },
              { text: ',' },
            ],
          },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'reuse' },
              { text: ': ' },
              { kind: 'str', text: "'prefer'" },
              { text: ',' },
            ],
          },
          { tokens: [{ text: '});' }] },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' snap ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'pageSnapshot' },
              { text: '({' },
            ],
          },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'tabId' },
              { text: ': tab.tabId, ' },
              { kind: 'key', text: 'mode' },
              { text: ': ' },
              { kind: 'str', text: "'viewport'" },
              { text: ',' },
            ],
          },
          { tokens: [{ text: '});' }] },
          {
            tokens: [
              { text: 'console.' },
              { kind: 'fn', text: 'log' },
              { text: '(snap.snapshot);' },
            ],
          },
          { tokens: [{ kind: 'str', text: 'JS' }] },
        ],
        docLabel: 'CLI 与 SDK 参考',
        page: 'reference/cli-sdk',
      },
      {
        id: 'sdk',
        label: 'TypeScript SDK',
        badge: '@mearl/client',
        summary: '在 Node.js 项目或自动化测试中使用带类型提示的 SDK，调用与 CLI 相同的接口。',
        lang: 'TypeScript',
        rawCode: `import * as mearl from '@mearl/client';

const tab = await mearl.tabOpen({ url: 'https://example.com' });
const cp = await mearl.tabCheckpoint({ tabId: tab.tabId });
await mearl.pageClick({ tabId: tab.tabId, text: 'More information' });

const logs = await mearl.getLogs({
  tabId: tab.tabId,
  after: cp.cursor,
  level: 'error',
});
console.log(logs);`,
        lines: [
          {
            tokens: [
              { kind: 'kw', text: 'import' },
              { text: ' * ' },
              { kind: 'kw', text: 'as' },
              { text: ' mearl ' },
              { kind: 'kw', text: 'from' },
              { text: ' ' },
              { kind: 'str', text: "'@mearl/client'" },
              { text: ';' },
            ],
          },
          { tokens: [{ text: '' }] },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' tab ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'tabOpen' },
              { text: '({ ' },
              { kind: 'key', text: 'url' },
              { text: ': ' },
              { kind: 'str', text: "'https://example.com'" },
              { text: ' });' },
            ],
          },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' cp ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'tabCheckpoint' },
              { text: '({ ' },
              { kind: 'key', text: 'tabId' },
              { text: ': tab.tabId });' },
            ],
          },
          {
            tokens: [
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'pageClick' },
              { text: '({ ' },
              { kind: 'key', text: 'tabId' },
              { text: ': tab.tabId, ' },
              { kind: 'key', text: 'text' },
              { text: ': ' },
              { kind: 'str', text: "'More information'" },
              { text: ' });' },
            ],
          },
          { tokens: [{ text: '' }] },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' logs ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'getLogs' },
              { text: '({' },
            ],
          },
          { tokens: [{ text: '  ' }, { kind: 'key', text: 'tabId' }, { text: ': tab.tabId,' }] },
          { tokens: [{ text: '  ' }, { kind: 'key', text: 'after' }, { text: ': cp.cursor,' }] },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'level' },
              { text: ': ' },
              { kind: 'str', text: "'error'" },
              { text: ',' },
            ],
          },
          { tokens: [{ text: '});' }] },
          { tokens: [{ text: 'console.' }, { kind: 'fn', text: 'log' }, { text: '(logs);' }] },
        ],
        docLabel: '查看完整 SDK 文档',
        page: 'reference/cli-sdk',
      },
      {
        id: 'mcp',
        label: 'MCP 服务',
        badge: '@mearl/mcp-server',
        summary: '一行命令为支持 MCP 的桌面客户端与 IDE 注册 Mearl 工具集。',
        lang: 'Shell',
        rawCode: `# 安装并选择要配置的 MCP 客户端
npx @mearl/setup --mcp

# 重启客户端后确认本机连接
mearl check
mearl browser_list`,
        lines: [
          { tokens: [{ kind: 'cmt', text: '# 安装并选择要配置的 MCP 客户端' }] },
          {
            tokens: [
              { kind: 'fn', text: 'npx' },
              { text: ' @mearl/setup ' },
              { kind: 'flag', text: '--mcp' },
            ],
          },
          { tokens: [{ text: '' }] },
          { tokens: [{ kind: 'cmt', text: '# 重启客户端后确认本机连接' }] },
          { tokens: [{ kind: 'fn', text: 'mearl' }, { text: ' check' }] },
          { tokens: [{ kind: 'fn', text: 'mearl' }, { text: ' browser_list' }] },
        ],
        docLabel: 'MCP 接入文档',
        page: 'reference/mcp',
      },
    ],

    skillsEyebrow: 'Skills',
    skillsTitle: '把常用流程做成 Skill',
    skillsLead: '同一个 Skill 可以提供 Agent 操作指南、CLI 命令和浏览器工具箱界面。',
    skillsAllCta: '浏览全部 Skills',
    skillsBuildCta: '开发自定义 Skill',
    skillsList: [
      {
        id: 'web-terminal',
        name: 'Web 终端',
        summary: '读取浏览器内的终端面板、发送控制键并捕获脚本退出码。',
      },
      {
        id: 'agent-monkey',
        name: 'AI 油猴',
        summary: '兼容 Tampermonkey 的网页用户脚本管理器，支持 Agent 创建、调试与工具箱管理。',
      },
      {
        id: 'host-manager',
        name: 'Host 管理',
        summary: '分组管理本机 /etc/hosts 与 macOS 单域名 DNS，支持远程订阅与一键切换。',
      },
      {
        id: 'format-converter',
        name: '格式转换',
        summary: '本地转换时间戳、常见编解码（Base64 / URL / JWT）、颜色、进制与哈希。',
      },
      {
        id: 'tinypng-compress',
        name: '图片压缩',
        summary: '粘贴或拖入 PNG、JPEG、WebP 图片，通过 TinyPNG 压缩后下载。',
      },
      {
        id: 'video-downloader',
        name: '视频下载',
        badge: '社区',
        href: 'https://github.com/F-loat/mearl-skills/blob/main/skills/video-downloader/SKILL.md',
        summary: '通过本地 yt-dlp 与页面流直取，下载 B站、抖音、YouTube 等视频与音频。',
      },
    ],
    adaptersEyebrow: '生态适配器',
    adaptersLead: '一条命令接入现成站点脚本，直接复用 Mearl 登录态，无需再装额外扩展。',
    adaptersList: [
      {
        id: 'opencli',
        name: 'OpenCLI',
        summary: '运行 OpenCLI 社区与私有 Web / API 站点适配器，沿用按域名授权与多端路由。',
        command: 'npx @mearl/setup plugin install mearlhq/mearl --skill mearl-opencli',
        page: 'opencli',
        cta: '接入指南',
      },
      {
        id: 'bb-browser',
        name: 'bb-browser',
        summary: '直接复用 bb-browser（bb-sites）社区与私有站点脚本，免从零编写页面抓取。',
        command: 'npx @mearl/setup plugin install mearlhq/mearl --skill mearl-bbrowser',
        page: 'bb-browser',
        cta: '接入指南',
      },
    ],

    comparison: {
      eyebrow: '方案对比',
      title: '和其他浏览器工具有什么区别？',
      lead: '对比各工具的连接方式、网络调试功能、设备支持和流程复用方式。',
      dimensionLabel: '功能',
      legend: {
        yes: '内置支持',
        partial: '部分支持 / 侧重不同',
        no: '非主要用途',
      },
      columns: [
        {
          id: 'mearl',
          name: 'Mearl',
          subtitle: '跨端 Agent 工作环境',
          highlight: true,
        },
        {
          id: 'playwright',
          name: 'Playwright MCP',
          subtitle: '跨浏览器自动化与测试',
        },
        {
          id: 'agentBrowser',
          name: 'agent-browser',
          subtitle: '轻量 Rust 浏览器 CLI',
        },
        {
          id: 'opencli',
          name: 'OpenCLI',
          subtitle: '站点适配器与浏览器 CLI',
        },
      ],
      rows: [
        {
          id: 'signed-in',
          capability: '使用已登录的浏览器',
          cells: {
            mearl: { level: 'yes', text: '通过 Chrome 扩展或 CDP 连接' },
            playwright: { level: 'yes', text: '配套扩展或 --cdp-endpoint 接入' },
            agentBrowser: { level: 'yes', text: '用 --cdp 或 --auto-connect 连接现有浏览器' },
            opencli: { level: 'yes', text: 'Browser Bridge 扩展复用当前 Chrome' },
          },
        },
        {
          id: 'interfaces',
          capability: 'Agent 接入方式',
          cells: {
            mearl: { level: 'yes', text: 'CLI、Skill、mearl run 脚本、TS SDK，也可选用 MCP' },
            playwright: { level: 'partial', text: 'MCP 为主，CLI / SDK 需单独集成' },
            agentBrowser: { level: 'yes', text: '轻量 Rust CLI 与 @eN 快照，可选 MCP' },
            opencli: { level: 'yes', text: 'CLI、Skill 和内置站点适配器' },
          },
        },
        {
          id: 'debug-mock',
          capability: '网络诊断与实时 Mock',
          cells: {
            mearl: { level: 'yes', text: 'DevTools 调试、按检查点抓包、实时模拟响应' },
            playwright: { level: 'partial', text: '可看日志与请求，Mock 需写路由脚本' },
            agentBrowser: { level: 'partial', text: '提供基础的网络跟踪，主要用于操作页面' },
            opencli: { level: 'no', text: '主要通过命令行操作网站、提取数据' },
          },
        },
        {
          id: 'http-request',
          capability: '无需打开网页即可发送带 Cookie 的请求',
          cells: {
            mearl: {
              level: 'yes',
              text: '用 send_request 免开标签页、无感直调带 Cookie 接口（毫秒级，不抢焦点）',
            },
            playwright: { level: 'no', text: '需在测试脚本中自行构造请求上下文' },
            agentBrowser: { level: 'no', text: '以页面会话操作为主' },
            opencli: { level: 'partial', text: '站点适配器可封装接口，无通用抓包重放' },
          },
        },
        {
          id: 'desktop',
          capability: '桌面应用控制',
          cells: {
            mearl: {
              level: 'yes',
              text: 'macOS / Windows / Linux 原生控件树（支持 macOS 后台按键）',
            },
            playwright: { level: 'no', text: '仅限浏览器和 Electron 中的网页' },
            agentBrowser: { level: 'no', text: '仅浏览器' },
            opencli: { level: 'partial', text: '支持浏览器与 Electron 桌面应用' },
          },
        },
        {
          id: 'mobile',
          capability: '手机真机、模拟器与 WebView',
          cells: {
            mearl: {
              level: 'yes',
              text: 'iPhone 和 Android 真机上的浏览器、WebView 和原生界面，也支持 iOS 模拟器和 App Profile',
            },
            playwright: { level: 'partial', text: '以视口模拟为主，实验性支持 Android WebView' },
            agentBrowser: { level: 'partial', text: '视口模拟与 iOS Simulator Safari' },
            opencli: { level: 'no', text: '以桌面端浏览器为主' },
          },
        },
        {
          id: 'reuse',
          capability: '人工接管与流程复用',
          cells: {
            mearl: {
              level: 'yes',
              text: '支持人工接管；可将接口与流程沉淀为免开页 Skill / 工具箱，也兼容 OpenCLI 与 bb-browser 现成适配器',
            },
            playwright: { level: 'no', text: '侧重生成可复现的 Playwright 测试代码' },
            agentBrowser: { level: 'partial', text: '用命令行脚本复用流程' },
            opencli: { level: 'yes', text: 'YAML / TypeScript 站点适配器生态' },
          },
        },
      ],
      note: '具体能力取决于工具版本和连接方式。Mearl 的桌面和手机操作需要安装对应的 Provider。',
    },

    finaleEyebrow: '快速上手',
    finaleTitle: '运行第一个任务',
    finaleLead:
      '想沿用 Chrome 里已有的登录状态，可以安装扩展。通过 CDP 或独立的 Provider 连接时，无需安装扩展。',
    finaleSteps: [
      { num: '01', label: '运行 npx @mearl/setup' },
      { num: '02', label: '接入扩展、CDP 或 Provider' },
      { num: '03', label: '运行 mearl check 检查连接' },
    ],
    finalePrimaryCta: '完整安装指南',
    finaleSecondaryCta: '查看任务示例',
    finaleExtensionCta: '了解 Chrome 扩展',
  },

  en: {
    metaTitle: 'Mearl — Browser, Desktop & Mobile Automation for AI Agents (CLI & MCP)',
    metaDescription:
      'Start in your signed-in Chrome with CLI, Skill, or optional MCP—no browser download. Operate pages, inspect traffic, mock live APIs, and send cookie-backed requests; add optional Providers for desktop apps and phones.',
    eyebrowLicense: 'Apache-2.0 licensed',
    eyebrowScope: 'Web · Desktop · Mobile',
    heroTitleLine1: 'Let AI agents verify',
    heroTitleLine2: 'web, desktop & mobile',
    heroTitleAccent: 'verify',
    heroLead:
      'Start right in your signed-in browser. Let agents operate pages, debug and verify, save reusable workflows, and extend on demand to desktop apps and phones.',
    ctaPrimary: 'Get started',
    shortcuts: [
      {
        icon: 'terminal',
        title: 'Install in one step',
        label: 'Set up the CLI and Skill',
        page: 'installation',
      },
      {
        icon: 'key',
        title: 'Reuse your sign-in',
        label: 'Send authenticated requests',
        page: 'authenticated-requests',
      },
      {
        icon: 'devices',
        title: 'Connect a device',
        label: 'Web, desktop, and mobile',
        page: 'home',
        anchor: '#surfaces',
      },
      {
        icon: 'puzzle',
        title: 'Integrate Mearl',
        label: 'Skill, CLI, SDK, and MCP',
        page: 'home',
        anchor: '#interfaces',
      },
    ],

    surfacesEyebrow: 'Connections',
    surfacesTitle: 'Choose a browser or device',
    surfacesLead:
      'Combine the optional Chrome extension, built-in CDP, and official Providers to span web, desktop apps, and phones.',
    surfacesNote: 'Available actions depend on the connection, browser, and installed Providers.',
    surfaces: [
      {
        id: 'chrome',
        label: 'Chrome',
        shortLabel: 'Chrome',
        headline: 'Connect the Chrome profile you use every day',
        description:
          'Connect the extension to the local Mearl service so agents can use your open tabs and signed-in sessions. You can also use the Toolbox, Agent Chat, and Mearl DevTools panel.',
        command: `npx @mearl/setup\nmearl check && mearl browser_list`,
        capabilities: [
          'Signed-in tabs & cookies',
          'DevTools traffic & mocks',
          'Popup Toolbox & Chat',
          'Device & App Profiles',
        ],
        targetHost: 'Chrome ≥ 120 · Native Messaging',
        page: 'extension',
      },
      {
        id: 'desktop',
        label: 'Desktop',
        shortLabel: 'Desktop',
        headline: 'Control native macOS, Windows, and Linux apps',
        description:
          'Install @mearl/provider-desktop to inspect native window trees and operate controls with the same Mearl commands.',
        command: `npx @mearl/setup provider install @mearl/provider-desktop\nmearl desktop --help`,
        capabilities: [
          'macOS / Windows / Linux',
          'Native window snapshots',
          'Clicks, typing & shortcuts',
          'No browser extension needed',
        ],
        targetHost: '@mearl/provider-desktop',
        page: 'desktop-and-mobile',
      },
      {
        id: 'mobile',
        label: 'Mobile',
        shortLabel: 'Mobile',
        headline: 'Debug phone browsers, WebViews, and native UI',
        description:
          'Install @mearl/provider-mobile to discover physical phones and iOS simulators for Android Chrome, iOS Safari, App WebViews, and native controls.',
        command: `npx @mearl/setup provider install @mearl/provider-mobile\nmearl mobile --help`,
        capabilities: [
          'Android Chrome & iOS Safari',
          'Inspectable App WebViews',
          'Android / iOS native UI',
          'iOS Simulator support',
        ],
        targetHost: '@mearl/provider-mobile',
        page: 'desktop-and-mobile',
      },
      {
        id: 'cdp',
        label: 'CDP',
        shortLabel: 'CDP',
        headline: 'Debug web pages in Chromium and Electron',
        description:
          'Launch an isolated Chrome instance or connect over CDP to a browser or Electron app with remote debugging enabled. No extension required.',
        command: `mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"endpointFile":"/path/to/cdp-url"}}'`,
        capabilities: [
          'Isolated Chrome instances',
          'Electron renderer debugging',
          'Remote wss:// CDP support',
          'Cloud Connector relay',
        ],
        targetHost: 'Built-in CDP Provider',
        page: 'browsers',
        anchor: '#connections',
      },
      {
        id: 'external',
        label: 'Other platforms',
        shortLabel: 'More',
        headline: 'Connect more browsers and devices',
        description:
          'Install an official Provider for Firefox or EgoLite. To connect another browser or device, build your own Provider using the Mearl API.',
        command: `npx @mearl/setup provider install @mearl/provider-firefox\nmearl get_capabilities --browser '<browserId>'`,
        capabilities: [
          'Firefox WebDriver BiDi',
          'EgoLite Agent Space',
          'Custom device & cloud fleets',
          'Check supported actions',
        ],
        targetHost: '@mearl/provider',
        page: 'reference/providers',
      },
    ],

    codeEyebrow: 'Developer tools',
    codeTitle: 'Use a prompt or write code',
    codeLead:
      'Ask an agent to run a task, or use the CLI, TypeScript SDK, or MCP server in your own tools.',
    codeTabs: [
      {
        id: 'skill',
        label: 'Agent prompt',
        badge: 'Skill / MCP',
        summary:
          'Once setup connects your agent, describe the task and let Mearl act and verify the result.',
        lang: 'Prompt',
        rawCode:
          'Use Mearl to open https://example.com in my browser, check the main heading and network requests, and send me a screenshot if there are no errors.',
        lines: [
          {
            tokens: [{ kind: 'str', text: 'Use Mearl to open https://example.com in my browser,' }],
          },
          { tokens: [{ kind: 'str', text: 'check the main heading and network requests,' }] },
          { tokens: [{ kind: 'str', text: 'and send me a screenshot if there are no errors.' }] },
        ],
        docLabel: 'Quick start guide',
        page: 'quick-start',
      },
      {
        id: 'cli',
        label: 'CLI script',
        badge: 'mearl run',
        summary: 'Use mearl run to open a web page and print a snapshot in your terminal.',
        lang: 'Shell',
        rawCode: `mearl browser_list
mearl run <<'JS'
const tab = await mearl.tabOpen({
  url: 'https://example.com',
  reuse: 'prefer',
});
const snap = await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' });
console.log(snap.snapshot);
JS`,
        lines: [
          { tokens: [{ kind: 'fn', text: 'mearl' }, { text: ' browser_list' }] },
          {
            tokens: [
              { kind: 'fn', text: 'mearl' },
              { text: ' run ' },
              { kind: 'op', text: '<<' },
              { kind: 'str', text: "'JS'" },
            ],
          },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' tab ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'tabOpen' },
              { text: '({' },
            ],
          },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'url' },
              { text: ': ' },
              { kind: 'str', text: "'https://example.com'" },
              { text: ',' },
            ],
          },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'reuse' },
              { text: ': ' },
              { kind: 'str', text: "'prefer'" },
              { text: ',' },
            ],
          },
          { tokens: [{ text: '});' }] },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' snap ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'pageSnapshot' },
              { text: '({' },
            ],
          },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'tabId' },
              { text: ': tab.tabId, ' },
              { kind: 'key', text: 'mode' },
              { text: ': ' },
              { kind: 'str', text: "'viewport'" },
              { text: ',' },
            ],
          },
          { tokens: [{ text: '});' }] },
          {
            tokens: [
              { text: 'console.' },
              { kind: 'fn', text: 'log' },
              { text: '(snap.snapshot);' },
            ],
          },
          { tokens: [{ kind: 'str', text: 'JS' }] },
        ],
        docLabel: 'CLI & SDK reference',
        page: 'reference/cli-sdk',
      },
      {
        id: 'sdk',
        label: 'TypeScript SDK',
        badge: '@mearl/client',
        summary:
          'Import the typed client in Node.js services or verification suites using the same local protocol.',
        lang: 'TypeScript',
        rawCode: `import * as mearl from '@mearl/client';

const tab = await mearl.tabOpen({ url: 'https://example.com' });
const cp = await mearl.tabCheckpoint({ tabId: tab.tabId });
await mearl.pageClick({ tabId: tab.tabId, text: 'More information' });

const logs = await mearl.getLogs({
  tabId: tab.tabId,
  after: cp.cursor,
  level: 'error',
});
console.log(logs);`,
        lines: [
          {
            tokens: [
              { kind: 'kw', text: 'import' },
              { text: ' * ' },
              { kind: 'kw', text: 'as' },
              { text: ' mearl ' },
              { kind: 'kw', text: 'from' },
              { text: ' ' },
              { kind: 'str', text: "'@mearl/client'" },
              { text: ';' },
            ],
          },
          { tokens: [{ text: '' }] },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' tab ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'tabOpen' },
              { text: '({ ' },
              { kind: 'key', text: 'url' },
              { text: ': ' },
              { kind: 'str', text: "'https://example.com'" },
              { text: ' });' },
            ],
          },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' cp ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'tabCheckpoint' },
              { text: '({ ' },
              { kind: 'key', text: 'tabId' },
              { text: ': tab.tabId });' },
            ],
          },
          {
            tokens: [
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'pageClick' },
              { text: '({ ' },
              { kind: 'key', text: 'tabId' },
              { text: ': tab.tabId, ' },
              { kind: 'key', text: 'text' },
              { text: ': ' },
              { kind: 'str', text: "'More information'" },
              { text: ' });' },
            ],
          },
          { tokens: [{ text: '' }] },
          {
            tokens: [
              { kind: 'kw', text: 'const' },
              { text: ' logs ' },
              { kind: 'op', text: '=' },
              { text: ' ' },
              { kind: 'kw', text: 'await' },
              { text: ' mearl.' },
              { kind: 'fn', text: 'getLogs' },
              { text: '({' },
            ],
          },
          { tokens: [{ text: '  ' }, { kind: 'key', text: 'tabId' }, { text: ': tab.tabId,' }] },
          { tokens: [{ text: '  ' }, { kind: 'key', text: 'after' }, { text: ': cp.cursor,' }] },
          {
            tokens: [
              { text: '  ' },
              { kind: 'key', text: 'level' },
              { text: ': ' },
              { kind: 'str', text: "'error'" },
              { text: ',' },
            ],
          },
          { tokens: [{ text: '});' }] },
          { tokens: [{ text: 'console.' }, { kind: 'fn', text: 'log' }, { text: '(logs);' }] },
        ],
        docLabel: 'Full SDK reference',
        page: 'reference/cli-sdk',
      },
      {
        id: 'mcp',
        label: 'MCP server',
        badge: '@mearl/mcp-server',
        summary:
          'Register Mearl tools in any MCP-compatible desktop client or IDE with one command.',
        lang: 'Shell',
        rawCode: `# Install and pick your MCP client
npx @mearl/setup --mcp

# Restart the client, then verify local connectivity
mearl check
mearl browser_list`,
        lines: [
          { tokens: [{ kind: 'cmt', text: '# Install and pick your MCP client' }] },
          {
            tokens: [
              { kind: 'fn', text: 'npx' },
              { text: ' @mearl/setup ' },
              { kind: 'flag', text: '--mcp' },
            ],
          },
          { tokens: [{ text: '' }] },
          {
            tokens: [{ kind: 'cmt', text: '# Restart the client, then verify local connectivity' }],
          },
          { tokens: [{ kind: 'fn', text: 'mearl' }, { text: ' check' }] },
          { tokens: [{ kind: 'fn', text: 'mearl' }, { text: ' browser_list' }] },
        ],
        docLabel: 'MCP documentation',
        page: 'reference/mcp',
      },
    ],

    skillsEyebrow: 'Reuse as Skills',
    skillsTitle: 'Package proven flows as Skills',
    skillsLead:
      'A Skill bundles agent instructions, CLI commands, and browser Toolbox UIs. Install official open-source Skills or build your own.',
    skillsAllCta: 'Browse all Skills',
    skillsBuildCta: 'Build a custom Skill',
    skillsList: [
      {
        id: 'web-terminal',
        name: 'Web Terminal',
        summary: 'Read browser-hosted terminals, send control keys, and capture exit codes.',
      },
      {
        id: 'agent-monkey',
        name: 'Agentmonkey',
        summary:
          'Tampermonkey-compatible userscript manager with Agent authoring, debugging, and Toolbox UI.',
      },
      {
        id: 'host-manager',
        name: 'Host Manager',
        summary:
          'Manage local /etc/hosts profiles and macOS per-domain DNS rules with remote subscriptions and quick switching.',
      },
      {
        id: 'format-converter',
        name: 'Format Converter',
        summary:
          'Convert timestamps, common encodings (Base64 / URL / JWT), colors, radix, and hashes locally.',
      },
      {
        id: 'tinypng-compress',
        name: 'Image Compression',
        summary: 'Paste or drop PNG, JPEG, or WebP images and download TinyPNG-compressed files.',
      },
      {
        id: 'video-downloader',
        name: 'Video Downloader',
        badge: 'Community',
        href: 'https://github.com/F-loat/mearl-skills/blob/main/skills/video-downloader/SKILL.md',
        summary:
          'Download video and audio from Bilibili, Douyin, YouTube, and more via local yt-dlp.',
      },
    ],
    adaptersEyebrow: 'Site adapters',
    adaptersLead:
      'Install ready-made community site scripts in one command—reuse Mearl’s signed-in browser with no extra extension.',
    adaptersList: [
      {
        id: 'opencli',
        name: 'OpenCLI',
        summary:
          'Run community or private OpenCLI web & API adapters with Mearl’s per-domain permissions and multi-target routing.',
        command: 'npx @mearl/setup plugin install mearlhq/mearl --skill mearl-opencli',
        page: 'opencli',
        cta: 'Setup guide',
      },
      {
        id: 'bb-browser',
        name: 'bb-browser',
        summary:
          'Reuse ready-made bb-browser (bb-sites) community or private site scripts directly in your signed-in browser.',
        command: 'npx @mearl/setup plugin install mearlhq/mearl --skill mearl-bbrowser',
        page: 'bb-browser',
        cta: 'Setup guide',
      },
    ],

    comparison: {
      eyebrow: 'How Mearl compares',
      title: 'How does Mearl compare with other browser tools?',
      lead: 'Compare connections, debugging tools, device support, and reusable workflows.',
      dimensionLabel: 'Capability',
      legend: {
        yes: 'Built-in',
        partial: 'Partial / different focus',
        no: 'Out of scope',
      },
      columns: [
        {
          id: 'mearl',
          name: 'Mearl',
          subtitle: 'Cross-surface agent workspace',
          highlight: true,
        },
        {
          id: 'playwright',
          name: 'Playwright MCP',
          subtitle: 'Cross-browser automation & E2E',
        },
        {
          id: 'agentBrowser',
          name: 'agent-browser',
          subtitle: 'Fast Rust browser CLI',
        },
        {
          id: 'opencli',
          name: 'OpenCLI',
          subtitle: 'Site adapters & browser CLI',
        },
      ],
      rows: [
        {
          id: 'signed-in',
          capability: 'Signed-in browser reuse',
          cells: {
            mearl: { level: 'yes', text: 'Chrome extension on current profile or direct CDP' },
            playwright: { level: 'yes', text: 'Companion extension or --cdp-endpoint' },
            agentBrowser: { level: 'yes', text: '--cdp / --auto-connect to running Chrome' },
            opencli: { level: 'yes', text: 'Browser Bridge extension on your Chrome profile' },
          },
        },
        {
          id: 'interfaces',
          capability: 'Agent interfaces',
          cells: {
            mearl: { level: 'yes', text: 'CLI, Skill, mearl run scripts, TS SDK, optional MCP' },
            playwright: { level: 'partial', text: 'MCP-first; Playwright CLI / SDK separate' },
            agentBrowser: { level: 'yes', text: 'Lean Rust CLI with @eN snapshots; optional MCP' },
            opencli: { level: 'yes', text: 'CLI, Skills, and built-in site adapters' },
          },
        },
        {
          id: 'debug-mock',
          capability: 'Network debug & live mocking',
          cells: {
            mearl: { level: 'yes', text: 'DevTools panel, checkpoint logs, in-place Fetch mocks' },
            playwright: { level: 'partial', text: 'Logs & requests; mocking via route handlers' },
            agentBrowser: {
              level: 'partial',
              text: 'Lightweight traffic tracking; built for page actions',
            },
            opencli: {
              level: 'no',
              text: 'Built for site data & CLI actions, not DevTools debugging',
            },
          },
        },
        {
          id: 'http-request',
          capability: 'Cookie-backed HTTP (no tab)',
          cells: {
            mearl: {
              level: 'yes',
              text: 'Call cookie-authenticated APIs directly via send_request—no tabs opened, no focus stolen',
            },
            playwright: { level: 'no', text: 'Requires scripting a separate request context' },
            agentBrowser: { level: 'no', text: 'Focused on browser session actions' },
            opencli: {
              level: 'partial',
              text: 'Site adapters can wrap endpoints; no general capture/replay panel',
            },
          },
        },
        {
          id: 'desktop',
          capability: 'Desktop app control',
          cells: {
            mearl: {
              level: 'yes',
              text: 'macOS, Windows & Linux accessibility trees (background keys on macOS)',
            },
            playwright: { level: 'no', text: 'Browsers and Electron renderers only' },
            agentBrowser: { level: 'no', text: 'Web browsers only' },
            opencli: { level: 'partial', text: 'Browsers and Electron desktop apps' },
          },
        },
        {
          id: 'mobile',
          capability: 'Real phones, simulators & WebViews',
          cells: {
            mearl: {
              level: 'yes',
              text: 'Physical iPhone / Android browsers, WebViews, iOS Simulator, native UI & App Profiles',
            },
            playwright: {
              level: 'partial',
              text: 'Viewport emulation; Android WebView experimental',
            },
            agentBrowser: { level: 'partial', text: 'Viewport emulation and iOS Simulator Safari' },
            opencli: { level: 'no', text: 'Desktop browser automation' },
          },
        },
        {
          id: 'reuse',
          capability: 'Human handoff & reusable Skills',
          cells: {
            mearl: {
              level: 'yes',
              text: 'Human handoff; turn APIs & flows into tabless Skills/Toolbox, and also run existing OpenCLI & bb-browser adapters',
            },
            playwright: { level: 'no', text: 'Focused on generating Playwright test code' },
            agentBrowser: { level: 'partial', text: 'Composable shell scripts' },
            opencli: { level: 'yes', text: 'YAML / TypeScript site adapter ecosystem' },
          },
        },
      ],
      note: 'Support varies by version and connection. Mearl requires the corresponding Provider for desktop and mobile actions.',
    },

    finaleEyebrow: 'Quick start',
    finaleTitle: 'Run your first task',
    finaleLead:
      'Use the extension for your everyday Chrome profile. You can skip it for direct CDP or standalone Providers.',
    finaleSteps: [
      { num: '01', label: 'Run npx @mearl/setup' },
      { num: '02', label: 'Connect extension, CDP, or Provider' },
      { num: '03', label: 'Verify with mearl check' },
    ],
    finalePrimaryCta: 'Full installation guide',
    finaleSecondaryCta: 'See an example',
    finaleExtensionCta: 'Explore Chrome extension',
  },
};

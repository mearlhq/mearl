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

export interface Walkthrough {
  eyebrow: string;
  title: string;
  prompt: string;
  route: string;
  today: string;
  search: string;
  empty: string;
  retry: string;
  next: string;
  again: string;
  steps: Array<{
    id: 'find' | 'check' | 'mock' | 'restore';
    label: string;
    detail: string;
  }>;
}

export interface HomeCopy {
  metaTitle: string;
  metaDescription: string;
  eyebrowLicense: string;
  eyebrowScope: string;
  heroTitleLine1: string;
  heroTitleLine2: string;
  heroLead: string;
  ctaPrimary: string;
  demo: Walkthrough;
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
    metaTitle: 'Mearl · 面向 AI Agent 的浏览器工作环境',
    metaDescription:
      '用 Mearl 让 AI Agent 操作已登录的浏览器，查看请求和日志，用 Mock 和设备模拟验证页面。安装 Provider 后还可以操作桌面应用和手机。',
    eyebrowLicense: 'Apache-2.0 开源',
    eyebrowScope: '网页 · 桌面 · 手机',
    heroTitleLine1: '让 AI Agent',
    heroTitleLine2: '操作你的浏览器',
    heroLead:
      'Mearl 让 Agent 在你已登录的 Chrome 里操作网页、查看请求、验证结果。装上对应的 Provider，还能操作桌面应用和手机。',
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
        label: '用浏览器身份发送请求',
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
    demo: {
      eyebrow: '交互示例',
      title: '今天有船去灯塔岛吗？',
      prompt: '“帮我查一下今天的渡轮，再看看没有班次时，页面会怎么提示。”',
      route: '青港 → 灯塔岛',
      today: '今日班次',
      search: '查询班次',
      empty: '今天没有班次',
      retry: '请换个日期再试',
      next: '下一步',
      again: '再看一次',
      steps: [
        {
          id: 'find',
          label: '查班次',
          detail: 'Agent 读取页面快照，找到「查询班次」按钮，用引用 @e14 点击。',
        },
        {
          id: 'check',
          label: '核对请求',
          detail: '接口返回了 3 班渡轮，和页面上的时间表一致。控制台没有报错。',
        },
        {
          id: 'mock',
          label: '模拟空列表',
          detail: '用 Mock 让接口返回空列表。刷新后，页面提示今天没有班次。',
        },
        {
          id: 'restore',
          label: '恢复并复查',
          detail: '关闭 Mock，再次查询，3 个班次都回来了。这组检查可以保存为 Skill。',
        },
      ],
    },

    surfacesEyebrow: '连接方式',
    surfacesTitle: '选择要操作的浏览器或设备',
    surfacesLead: '用扩展接入已登录的 Chrome，或通过 CDP 和 Provider 连接其他环境。',
    surfacesNote: '可用操作取决于连接方式、浏览器和已安装的 Provider。',
    surfaces: [
      {
        id: 'chrome',
        label: 'Chrome 扩展',
        shortLabel: 'Chrome',
        headline: '连接日常使用的 Chrome',
        description:
          '沿用当前配置下的标签页与登录态，同时在浏览器内获得工具箱、Agent 对话与 DevTools 调试面板。',
        command: `npx @mearl/setup\nmearl check && mearl browser_list`,
        capabilities: [
          '复用标签页与 Cookie',
          'DevTools 抓包与 Mock',
          'Popup 工具箱与对话',
          '设备与 App Profile',
        ],
        targetHost: 'Chrome ≥ 120 · Native Messaging',
        page: 'extension',
      },
      {
        id: 'desktop',
        label: '桌面 App',
        shortLabel: '桌面',
        headline: '控制 macOS、Windows 与 Linux 原生应用',
        description:
          '安装 @mearl/provider-desktop，用同一套快照与交互命令读取原生窗口树、点击按钮与输入文本。',
        command: `npx @mearl/setup provider install @mearl/provider-desktop\nmearl desktop --help`,
        capabilities: [
          'macOS / Windows / Linux',
          '原生窗口结构快照',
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
        headline: '调试手机浏览器、WebView 与原生界面',
        description:
          '安装 @mearl/provider-mobile，发现真机与 iOS 模拟器，调试 Android Chrome、iOS Safari、App WebView 或操作原生控件。',
        command: `npx @mearl/setup provider install @mearl/provider-mobile\nmearl mobile --help`,
        capabilities: [
          'Android Chrome & iOS Safari',
          '可调试 App WebView',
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
        headline: '直连 Chromium 与 Electron 渲染页面',
        description:
          '无需扩展即可启动独立托管 Chrome，或接入本地与远端（wss://）开放远程调试端口的浏览器服务。',
        command: `mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"endpointFile":"/path/to/cdp-url"}}'`,
        capabilities: [
          '独立隔离 Chrome',
          'Electron 渲染调试',
          '支持 wss:// 远端 CDP',
          '支持 Cloud Connector',
        ],
        targetHost: 'Built-in CDP Provider',
        page: 'browsers',
        anchor: '#connections',
      },
      {
        id: 'external',
        label: '更多生态',
        shortLabel: '生态',
        headline: '按开放协议接入 Firefox、EgoLite 或自有平台',
        description:
          '官方提供 Firefox（WebDriver BiDi）与 EgoLite Provider；任何外部浏览器或设备平台均可按统一合同接入。',
        command: `npx @mearl/setup provider install @mearl/provider-firefox\nmearl get_capabilities --browser '<browserId>'`,
        capabilities: [
          'Firefox WebDriver BiDi',
          'EgoLite Agent Space',
          '自定义设备与云浏览器',
          '统一能力与生命周期',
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
        summary: '运行 setup 接入 Skill 或 MCP 后，直接用自然语言让 Agent 驱动浏览器并核对结果。',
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
        summary: '在终端把多步页面操作、快照与日志检查串成一段脚本执行。',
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
        summary: '在 Node.js 或自动化验证工程中直接引入强类型客户端，与 CLI 共享同一套协议。',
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
        id: 'design-overlay',
        name: '设计稿对比',
        summary: '在工具箱叠放设计稿与线上页面对齐，一键截图比对像素差异。',
      },
      {
        id: 'immersive-translate',
        name: '沉浸式翻译',
        summary: '通过本机模型或浏览器翻译网页，边浏览边看双语对照。',
      },
      {
        id: 'notes-memory',
        name: '记事本',
        summary: '随时记录笔记与图片附件，让 Agent 跨会话复用上下文。',
      },
      {
        id: 'browser-tab-manager',
        name: '标签管理',
        summary: '汇总并分组打开的标签页，一键清理 Mearl 控制的任务标签。',
      },
      {
        id: 'format-converter',
        name: '格式转换',
        summary: '本地快速转换时间戳，以及对 Base64、图片与 URL 编解码。',
      },
    ],

    comparison: {
      eyebrow: '方案对比',
      title: '和其他浏览器工具有什么区别？',
      lead: '按浏览器接入、网络调试、设备支持和流程复用等维度比较。',
      dimensionLabel: '能力维度',
      legend: {
        yes: '内置支持',
        partial: '部分支持 / 侧重不同',
        no: '非目标范围',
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
          capability: '复用已登录浏览器',
          cells: {
            mearl: { level: 'yes', text: 'Chrome 扩展直连当前配置，或直连 CDP' },
            playwright: { level: 'yes', text: '配套扩展或 --cdp-endpoint 接入' },
            agentBrowser: { level: 'yes', text: '--cdp / --auto-connect 接现有浏览器' },
            opencli: { level: 'yes', text: 'Browser Bridge 扩展复用当前 Chrome' },
          },
        },
        {
          id: 'interfaces',
          capability: 'Agent 接入与上下文成本',
          cells: {
            mearl: { level: 'yes', text: 'CLI、Skill、mearl run 脚本、TS SDK、MCP 可选' },
            playwright: { level: 'partial', text: 'MCP 为主，CLI / SDK 需单独集成' },
            agentBrowser: { level: 'yes', text: '轻量 Rust CLI 与 @eN 快照，可选 MCP' },
            opencli: { level: 'yes', text: 'CLI、Skill 与 预置站点适配器' },
          },
        },
        {
          id: 'debug-mock',
          capability: '网络诊断与实时 Mock',
          cells: {
            mearl: { level: 'yes', text: 'DevTools 面板、检查点抓包与实时响应 Mock' },
            playwright: { level: 'partial', text: '可看日志与请求，Mock 需写路由脚本' },
            agentBrowser: { level: 'partial', text: '轻量网络追踪，偏页面交互执行' },
            opencli: { level: 'no', text: '偏站点数据抓取与命令化执行，非调试面板' },
          },
        },
        {
          id: 'http-request',
          capability: '免标签页带 Cookie 请求',
          cells: {
            mearl: { level: 'yes', text: 'send_request 复用浏览器 Cookie 直发 HTTP' },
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
            playwright: { level: 'no', text: '仅浏览器与 Electron 渲染页' },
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
              text: '真机 iPhone / Android 浏览器、WebView、iOS 模拟器、原生界面与 App Profile',
            },
            playwright: { level: 'partial', text: '视口模拟为主，Android WebView 实验性' },
            agentBrowser: { level: 'partial', text: '视口模拟与 iOS Simulator Safari' },
            opencli: { level: 'no', text: '以桌面端浏览器为主' },
          },
        },
        {
          id: 'reuse',
          capability: '人工接管与流程沉淀',
          cells: {
            mearl: { level: 'yes', text: '控制会话暂停交接；可封装 Skill、CLI 与工具箱' },
            playwright: { level: 'no', text: '侧重生成可复现的 Playwright 测试代码' },
            agentBrowser: { level: 'partial', text: '以命令行脚本组合复用流程' },
            opencli: { level: 'yes', text: 'YAML / TypeScript 站点适配器生态' },
          },
        },
      ],
      note: '具体能力取决于工具版本和连接方式。Mearl 的桌面和手机操作需要安装对应的 Provider。',
    },

    finaleEyebrow: '快速上手',
    finaleTitle: '运行第一个任务',
    finaleLead: '想用当前的 Chrome，就安装扩展。直连 CDP 或使用独立的 Provider 时，可以跳过扩展。',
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
    metaTitle: 'Mearl · The browser work environment for AI agents',
    metaDescription:
      'Let AI agents use your signed-in Chrome for page actions, live network diagnostics, mocks, and device emulation — and extend to native desktop apps and phones via official Providers.',
    eyebrowLicense: 'Apache-2.0 licensed',
    eyebrowScope: 'Web · Desktop · Mobile',
    heroTitleLine1: 'Let AI agents use',
    heroTitleLine2: 'your browser',
    heroLead:
      'With Mearl, agents can use your signed-in Chrome, inspect requests, and verify results. Install a Provider to work with desktop apps and phones too.',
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
    demo: {
      eyebrow: 'Interactive example',
      title: 'Any ferries to Beacon Island?',
      prompt: '“Check today’s ferry schedule. What will passengers see if there are no sailings?”',
      route: 'Blueport → Beacon Island',
      today: 'Today’s sailings',
      search: 'Find sailings',
      empty: 'No sailings today',
      retry: 'Try another date',
      next: 'Next step',
      again: 'Start over',
      steps: [
        {
          id: 'find',
          label: 'Search',
          detail:
            'The agent finds “Find sailings” in the page snapshot and clicks it using its reference, @e14.',
        },
        {
          id: 'check',
          label: 'Check',
          detail:
            'The API returned three sailings, matching the timetable. There were no console errors.',
        },
        {
          id: 'mock',
          label: 'Mock',
          detail:
            'The agent mocks an empty list and refreshes the page. Passengers see “No sailings today”.',
        },
        {
          id: 'restore',
          label: 'Restore',
          detail:
            'With the mock off, all three sailings are back. You can save these checks as a Skill.',
        },
      ],
    },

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
          'Keep open tabs and signed-in sessions while unlocking the browser Toolbox, Agent Chat, and Mearl DevTools panel.',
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
        headline: 'Attach directly to Chromium or Electron',
        description:
          'Launch an isolated Chrome instance or connect to local and remote wss:// CDP endpoints with zero extension required.',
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
        label: 'Ecosystem',
        shortLabel: 'More',
        headline: 'Extend to Firefox, EgoLite, or custom fleets',
        description:
          'Install official Firefox (WebDriver BiDi) and EgoLite Providers, or implement the open Provider contract for any external platform.',
        command: `npx @mearl/setup provider install @mearl/provider-firefox\nmearl get_capabilities --browser '<browserId>'`,
        capabilities: [
          'Firefox WebDriver BiDi',
          'EgoLite Agent Space',
          'Custom device & cloud fleets',
          'Unified capability schema',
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
        summary:
          'Chain multi-step browser actions, snapshots, and assertions directly from your shell.',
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
        id: 'design-overlay',
        name: 'Design Overlay',
        summary: 'Overlay mockups onto live pages and diff viewport pixels with one click.',
      },
      {
        id: 'immersive-translate',
        name: 'Immersive Translate',
        summary:
          'Translate web pages with local models or browser engines for side-by-side reading.',
      },
      {
        id: 'notes-memory',
        name: 'Notes Memory',
        summary: 'Capture notes and image attachments that agents can recall across sessions.',
      },
      {
        id: 'browser-tab-manager',
        name: 'Tab Manager',
        summary: 'Group open tabs and clean up Mearl-controlled task tabs in one step.',
      },
      {
        id: 'format-converter',
        name: 'Format Converter',
        summary: 'Convert timestamps and encode/decode Base64, images, and URLs locally.',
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
          capability: 'Agent interfaces & context footprint',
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
            mearl: { level: 'yes', text: 'send_request replays HTTP with browser cookies' },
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
              text: 'Pause/handoff sessions; package as Skill, CLI & Toolbox',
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

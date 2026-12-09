import type { Locale, Page } from './site';

export interface StackLayerItem {
  id: 'act' | 'debug' | 'emulate' | 'request';
  num: string;
  label: string;
  summary: string;
  cta: string;
  page: Page;
  anchor?: string;
}

export interface SurfaceItem {
  id: 'chrome' | 'desktop' | 'mobile' | 'cdp' | 'external';
  label: string;
  shortLabel: string;
  badge: string;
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
  tag: string;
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

export type SessionPhase = 'act' | 'observe' | 'verify' | 'reuse';

export interface HeroSession {
  title: string;
  badge: string;
  prompt: string;
  phases: Array<{ id: SessionPhase; label: string }>;
  steps: Array<{
    phase: SessionPhase;
    tool: string;
    detail: string;
    tone?: 'ok' | 'mock';
    durationMs: number;
    gapMs?: number;
  }>;
  reply: string;
  replay: string;
}

export interface StackDemo {
  snapshotCaption: string;
  snapshotLines: Array<{ role: string; name: string; ref: string; hit?: boolean }>;
  clickResult: string;
  handoff: string;
  networkCaption: string;
  consoleOk: string;
  responseLabel: string;
  phoneTitle: string;
  phoneTabs: string[];
  phoneDevice: string;
  phoneOrders: Array<{
    icon: 'headphones' | 'keyboard' | 'usb';
    name: string;
    spec: string;
    status: string;
    tone: 'blue' | 'amber' | 'green';
    price: string;
  }>;
  phoneChips: string[];
  emulateCaption: string;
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
  heroSession: HeroSession;
  heroFacts: Array<{ value: string; label: string }>;

  stackEyebrow: string;
  stackTitle: string;
  stackLead: string;
  stackLayers: StackLayerItem[];
  stackMockToggle: [string, string];
  stackRequestCaption: string;
  stackDemo: StackDemo;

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
  finaleIslands: Record<'web' | 'desktop' | 'mobile', string>;
}

export const homeCopy: Record<Locale, HomeCopy> = {
  'zh-CN': {
    metaTitle: 'Mearl · 面向 AI Agent 的浏览器工作环境',
    metaDescription:
      '让 AI Agent 直接进入你日常已登录的浏览器，统一完成页面操作、网络抓包、Mock 验证与设备模拟；按需安装官方 Provider，更可用同一套语言延伸至桌面原生 App 与手机。',
    eyebrowLicense: 'Apache-2.0 开源',
    eyebrowScope: '网页 · 桌面 · 手机',
    heroTitleLine1: '让 AI Agent',
    heroTitleLine2: '进入你的工作现场',
    heroLead:
      '直接复用日常 Chrome 登录态，将页面操控、网络诊断、实时 Mock 与设备模拟融为一体；安装官方 Provider，更可用同一套语言延伸至桌面原生 App 与手机。',
    ctaPrimary: '开始安装',
    heroSession: {
      title: 'Agent 会话',
      badge: '示意',
      prompt: '打开订单页确认接口正常，再用 Mock 验证空订单状态。',
      phases: [
        { id: 'act', label: '执行' },
        { id: 'observe', label: '观察' },
        { id: 'verify', label: '验证' },
        { id: 'reuse', label: '沉淀' },
      ],
      steps: [
        {
          phase: 'act',
          tool: 'tab_open',
          detail: 'shop.example.com/orders · 复用登录态',
          durationMs: 780,
          gapMs: 150,
        },
        {
          phase: 'act',
          tool: 'page_snapshot',
          detail: 'button「刷新订单」→ @e14',
          durationMs: 300,
          gapMs: 140,
        },
        {
          phase: 'observe',
          tool: 'page_click',
          detail: '@e14 · diagnostics: GET /api/orders 200（3 条）· 0 error',
          tone: 'ok',
          durationMs: 880,
          gapMs: 260,
        },
        {
          phase: 'verify',
          tool: 'set_mock',
          detail: '/api/orders → {"orders":[],"total":0}',
          tone: 'mock',
          durationMs: 200,
          gapMs: 110,
        },
        {
          phase: 'verify',
          tool: 'page_navigate',
          detail: 'refresh · ready',
          durationMs: 560,
          gapMs: 130,
        },
        {
          phase: 'verify',
          tool: 'page_snapshot',
          detail: '空态「暂无订单」已渲染',
          tone: 'ok',
          durationMs: 280,
          gapMs: 120,
        },
        {
          phase: 'verify',
          tool: 'set_mock',
          detail: 'enabled: false · 恢复真实接口',
          durationMs: 180,
          gapMs: 220,
        },
      ],
      reply: '接口正常、无报错；Mock 空列表后空态显示正确，Mock 已关闭。可封装成 Skill 下次复用。',
      replay: '重播',
    },
    heroFacts: [
      { value: '1 条命令', label: '安装 CLI 与 Agent Skill' },
      { value: '0 次复制', label: '直接复用浏览器登录态' },
      { value: '3 类终端', label: '网页 · 桌面 · 手机' },
      { value: '4 种接口', label: 'Skill · CLI · SDK · MCP' },
    ],

    stackEyebrow: '核心能力',
    stackTitle: '每一步动作，都留下证据',
    stackLead:
      '操作、网络请求、控制台日志与模拟条件绑定在同一个检查点上，Agent 说「完成了」时，你能看到依据。以下为示意。',
    stackMockToggle: ['真实响应', 'Mock 空列表'],
    stackDemo: {
      snapshotCaption:
        '紧凑快照只保留可交互元素与引用，Agent 按引用操作，不必猜选择器；需要登录或确认时，通过控制会话交给你。',
      snapshotLines: [
        { role: 'heading', name: '我的订单', ref: '@e3' },
        { role: 'searchbox', name: '搜索订单号', ref: '@e9' },
        { role: 'button', name: '刷新订单', ref: '@e14', hit: true },
        { role: 'list', name: '订单列表 · 3 项', ref: '@e20' },
        { role: 'link', name: '下一页', ref: '@e31' },
      ],
      clickResult: 'page_click @e14 → settled · 触发 1 个请求',
      handoff: '遇到登录验证 → 控制会话交给你 → 完成后 Agent 继续',
      networkCaption:
        '检查点之后的请求、响应体和控制台报错一并可查；切到 Mock，无需改后端即可验证空态。',
      consoleOk: 'Console · 0 errors',
      responseLabel: 'Response',
      phoneTitle: '我的订单',
      phoneTabs: ['全部', '待收货', '已完成'],
      phoneDevice: 'iPhone 17 Pro · 402 × 874 · 3x',
      phoneOrders: [
        {
          icon: 'headphones',
          name: '无线降噪耳机',
          spec: '曜石黑 · ×1',
          status: '已发货',
          tone: 'blue',
          price: '¥899',
        },
        {
          icon: 'keyboard',
          name: '机械键盘 87 键',
          spec: '茶轴 · ×1',
          status: '待收货',
          tone: 'amber',
          price: '¥469',
        },
        {
          icon: 'usb',
          name: 'USB-C 扩展坞',
          spec: '7 合 1 · ×1',
          status: '已完成',
          tone: 'green',
          price: '¥239',
        },
      ],
      phoneChips: [
        'set_device_emulation · iPhone 17 Pro',
        'set_timezone · America/New_York',
        'set_app_profile · JSBridge',
      ],
      emulateCaption:
        '在桌面浏览器里切换机型视口、触摸、User-Agent 与时区，加载 App Profile 提前验证端内页面。',
    },
    stackRequestCaption:
      '复用浏览器中匹配目标域名的登录态调用已知接口，无需手动复制 Cookie 或 Token。',
    stackLayers: [
      {
        id: 'act',
        num: '01',
        label: '精准交互与人机接力',
        summary:
          '生成面向 Agent 优化的紧凑交互快照，完成点击、填表、上传下载与 WebMCP 调用；遇到登录或确认时，通过控制会话平滑交给人处理。',
        cta: '网页自动化指南',
        page: 'browser-automation',
      },
      {
        id: 'debug',
        num: '02',
        label: '网络抓包、日志与 Mock',
        summary:
          '用检查点锚定每次操作产生的 HTTP 请求、响应体与控制台报错；无需改后端代码，直接用 Mock 响应验收空态与异常分支。',
        cta: '网页调试指南',
        page: 'web-debugging',
      },
      {
        id: 'emulate',
        num: '03',
        label: '机型、时区与 App 端模拟',
        summary:
          '按需切换移动视口、触摸输入、User-Agent 与目标时区；加载 App Profile 注入身份与 JSBridge，在桌面浏览器提前验证端内页面。',
        cta: '设备与端模拟',
        page: 'emulation',
        anchor: '#device',
      },
      {
        id: 'request',
        num: '04',
        label: '带登录态直发 HTTP 请求',
        summary:
          '直接复用浏览器中匹配目标域名的登录态调用已知 HTTP 接口，或重放已捕获请求，告别手工复制凭证与繁琐鉴权。',
        cta: '带登录态请求',
        page: 'authenticated-requests',
      },
    ],

    surfacesEyebrow: '统一多端运行时',
    surfacesTitle: '一套语言，横跨全端',
    surfacesLead:
      '按需组合扩展、CDP 与官方 Provider，用同一套命令掌控浏览器、桌面原生 App 与手机。',
    surfacesNote:
      '扩展是接入日常 Chrome 的可选方案；可用动作范围随所选连接方式与已安装的 Provider 自动适配。',
    surfaces: [
      {
        id: 'chrome',
        label: 'Chrome 扩展',
        shortLabel: 'Chrome',
        badge: '可选 · 复用登录态',
        headline: '零配置接入每天在用的 Chrome',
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
        badge: '官方 Provider',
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
        badge: '官方 Provider',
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
        badge: '内置 · 免扩展',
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
        badge: '开放 Provider 协议',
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
    codeTitle: '对话即用，\n代码也能接入',
    codeLead:
      '一套底层运行时，同时提供自然语言 Skill、脚本化 CLI、TypeScript SDK 与标准 MCP 服务。',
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

    skillsEyebrow: '沉淀与复用',
    skillsTitle: '把跑通的流程封装为 Skill',
    skillsLead:
      '一个 Skill 可以同时承载 Agent 操作指引、CLI 命令与浏览器工具箱界面。先装官方开源 Skill 体验，也可以为团队定制。',
    skillsAllCta: '浏览全部 Skills',
    skillsBuildCta: '开发自定义 Skill',
    skillsList: [
      {
        id: 'web-terminal',
        name: 'Web 终端',
        tag: 'CLI + Agent',
        summary: '读取浏览器内的终端面板、发送控制键并捕获脚本退出码。',
      },
      {
        id: 'design-overlay',
        name: '设计稿对比',
        tag: 'Toolbox',
        summary: '在工具箱叠放设计稿与线上页面对齐，一键截图比对像素差异。',
      },
      {
        id: 'immersive-translate',
        name: '沉浸式翻译',
        tag: '本机模型',
        summary: '通过本机模型或浏览器翻译网页，边浏览边看双语对照。',
      },
      {
        id: 'notes-memory',
        name: '记事本',
        tag: '跨会话记忆',
        summary: '随时记录笔记与图片附件，让 Agent 跨会话复用上下文。',
      },
      {
        id: 'browser-tab-manager',
        name: '标签管理',
        tag: '效率工具',
        summary: '汇总并分组打开的标签页，一键清理 Mearl 控制的任务标签。',
      },
      {
        id: 'format-converter',
        name: '格式转换',
        tag: '本地离线',
        summary: '本地快速转换时间戳，以及对 Base64、图片与 URL 编解码。',
      },
    ],

    comparison: {
      eyebrow: '方案对比',
      title: '与常见浏览器 Agent 工具的区别',
      lead: '几类工具面向的研发阶段各不相同。下表按接入形态、调试闭环与跨端能力列出主要差异，方便按场景选用。',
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
            opencli: { level: 'yes', text: 'CLI、Skill 与 170+ 预置站点适配器' },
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
      note: '按场景选用：跨浏览器 E2E 测试选 Playwright MCP，极致轻量 CLI 选 agent-browser，现成站点适配器选 OpenCLI；Chrome 深度性能追踪可选 Chrome DevTools MCP，Python 自主网页循环可选 Browser Use。使用 Ego Lite 时可通过 @mearl/provider-ego 直接协作；需要一套工作流同时覆盖已登录 Chrome、实时 Mock、桌面原生 App 与手机调试时，Mearl 更契合。',
    },

    finaleEyebrow: '两分钟即可开始',
    finaleTitle: '把真正顺手的工作台，交给你的 AI Agent',
    finaleLead:
      '遵循「安装环境 → 选择接入方式 → 验证首个任务」。使用 CDP 或桌面/手机 Provider 时，无需安装浏览器扩展。',
    finaleSteps: [
      { num: '01', label: '运行 npx @mearl/setup' },
      { num: '02', label: '接入扩展、CDP 或 Provider' },
      { num: '03', label: 'mearl check 验证并开跑' },
    ],
    finalePrimaryCta: '完整安装指南',
    finaleSecondaryCta: '运行首个任务',
    finaleExtensionCta: '了解 Chrome 扩展',
    finaleIslands: { web: '网页', desktop: '桌面', mobile: '手机' },
  },

  en: {
    metaTitle: 'Mearl · The browser work environment for AI agents',
    metaDescription:
      'Bring AI agents into your signed-in Chrome for page actions, live network diagnostics, mocks, and device emulation — and extend to native desktop apps and phones via official Providers.',
    eyebrowLicense: 'Open Source · Apache-2.0',
    eyebrowScope: 'Web · Desktop · Mobile',
    heroTitleLine1: 'Bring AI agents into',
    heroTitleLine2: 'your real workspace',
    heroLead:
      'Reuse your signed-in Chrome to unify page actions, network inspection, instant mocks, and device emulation — and install official Providers to control native desktop apps and phones with the same commands.',
    ctaPrimary: 'Get started',
    heroSession: {
      title: 'Agent session',
      badge: 'Illustrative',
      prompt:
        'Open the orders page, check the API, then mock an empty list to verify the empty state.',
      phases: [
        { id: 'act', label: 'Act' },
        { id: 'observe', label: 'Observe' },
        { id: 'verify', label: 'Verify' },
        { id: 'reuse', label: 'Reuse' },
      ],
      steps: [
        {
          phase: 'act',
          tool: 'tab_open',
          detail: 'shop.example.com/orders · signed-in',
          durationMs: 780,
          gapMs: 150,
        },
        {
          phase: 'act',
          tool: 'page_snapshot',
          detail: 'button "Refresh orders" → @e14',
          durationMs: 300,
          gapMs: 140,
        },
        {
          phase: 'observe',
          tool: 'page_click',
          detail: '@e14 · diagnostics: GET /api/orders 200 (3) · 0 errors',
          tone: 'ok',
          durationMs: 880,
          gapMs: 260,
        },
        {
          phase: 'verify',
          tool: 'set_mock',
          detail: '/api/orders → {"orders":[],"total":0}',
          tone: 'mock',
          durationMs: 200,
          gapMs: 110,
        },
        {
          phase: 'verify',
          tool: 'page_navigate',
          detail: 'refresh · ready',
          durationMs: 560,
          gapMs: 130,
        },
        {
          phase: 'verify',
          tool: 'page_snapshot',
          detail: 'Empty state "No orders yet" rendered',
          tone: 'ok',
          durationMs: 280,
          gapMs: 120,
        },
        {
          phase: 'verify',
          tool: 'set_mock',
          detail: 'enabled: false · real API restored',
          durationMs: 180,
          gapMs: 220,
        },
      ],
      reply:
        'API healthy, no errors; the empty state renders under the mock, which is now off. Package it as a Skill to rerun.',
      replay: 'Replay',
    },
    heroFacts: [
      { value: '1 command', label: 'Installs the CLI and agent Skill' },
      { value: '0 copied tokens', label: 'Reuses your signed-in browser' },
      { value: '3 surfaces', label: 'Web · Desktop · Mobile' },
      { value: '4 interfaces', label: 'Skill · CLI · SDK · MCP' },
    ],

    stackEyebrow: 'Core capabilities',
    stackTitle: 'Every action leaves evidence.',
    stackLead:
      'Actions, network requests, console logs, and emulated conditions share one checkpoint — so when an agent says "done", you can see why. Illustrative examples below.',
    stackMockToggle: ['Live response', 'Mocked empty list'],
    stackDemo: {
      snapshotCaption:
        'Compact snapshots keep only interactive elements and refs, so agents act by ref instead of guessing selectors — and hand control to you for sign-in or approval.',
      snapshotLines: [
        { role: 'heading', name: 'My orders', ref: '@e3' },
        { role: 'searchbox', name: 'Search order ID', ref: '@e9' },
        { role: 'button', name: 'Refresh orders', ref: '@e14', hit: true },
        { role: 'list', name: 'Order list · 3 items', ref: '@e20' },
        { role: 'link', name: 'Next page', ref: '@e31' },
      ],
      clickResult: 'page_click @e14 → settled · 1 request fired',
      handoff: 'Sign-in required → control session to you → agent resumes',
      networkCaption:
        'Requests, response bodies, and console errors after a checkpoint are all inspectable. Switch to a mock to verify the empty state without touching the backend.',
      consoleOk: 'Console · 0 errors',
      responseLabel: 'Response',
      phoneTitle: 'My orders',
      phoneTabs: ['All', 'In transit', 'Delivered'],
      phoneDevice: 'iPhone 17 Pro · 402 × 874 · 3x',
      phoneOrders: [
        {
          icon: 'headphones',
          name: 'Wireless earbuds',
          spec: 'Black · ×1',
          status: 'Shipped',
          tone: 'blue',
          price: '$129',
        },
        {
          icon: 'keyboard',
          name: 'Mechanical keyboard',
          spec: 'Brown switch · ×1',
          status: 'In transit',
          tone: 'amber',
          price: '$89',
        },
        {
          icon: 'usb',
          name: 'USB-C hub',
          spec: '7-in-1 · ×1',
          status: 'Delivered',
          tone: 'green',
          price: '$45',
        },
      ],
      phoneChips: [
        'set_device_emulation · iPhone 17 Pro',
        'set_timezone · America/New_York',
        'set_app_profile · JSBridge',
      ],
      emulateCaption:
        'Switch device viewports, touch, user agent, and time zone in a desktop browser, and load App Profiles to verify in-app pages early.',
    },
    stackRequestCaption:
      'Call known endpoints with the signed-in session that matches the target domain — no copying cookies or tokens by hand.',
    stackLayers: [
      {
        id: 'act',
        num: '01',
        label: 'Structured actions & handoff',
        summary:
          'Generate compact interactive snapshots for clicks, forms, file transfers, and WebMCP tools — and smoothly hand control to a person for sign-in or approval anytime.',
        cta: 'Page automation guide',
        page: 'browser-automation',
      },
      {
        id: 'debug',
        num: '02',
        label: 'Network, console & mocks',
        summary:
          'Anchor every action with a checkpoint to inspect HTTP requests, responses, and console errors — then inject mocks to verify empty states and failures live.',
        cta: 'Web debugging guide',
        page: 'web-debugging',
      },
      {
        id: 'emulate',
        num: '03',
        label: 'Devices, time zones & App Profiles',
        summary:
          'Switch mobile viewports, touch input, user agents, and time zones on demand — or load App Profiles to emulate JSBridge and WebView containers on desktop.',
        cta: 'Device emulation guide',
        page: 'emulation',
        anchor: '#device',
      },
      {
        id: 'request',
        num: '04',
        label: 'Authenticated HTTP requests',
        summary:
          'Call known HTTP endpoints directly using matching cookies from your browser, or replay captured traffic without copying tokens by hand.',
        cta: 'Authenticated requests',
        page: 'authenticated-requests',
      },
    ],

    surfacesEyebrow: 'Unified runtime',
    surfacesTitle: 'One runtime. Every surface.',
    surfacesLead:
      'Combine the optional Chrome extension, built-in CDP, and official Providers to span web, desktop apps, and phones.',
    surfacesNote:
      'The Chrome extension is optional for reusing your daily Chrome profile. Supported actions depend on your chosen connection and installed Provider.',
    surfaces: [
      {
        id: 'chrome',
        label: 'Chrome',
        shortLabel: 'Chrome',
        badge: 'Optional · Signed-in profile',
        headline: 'Zero-friction connection to your daily Chrome',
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
        badge: 'Official Provider',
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
        badge: 'Official Provider',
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
        badge: 'Built-in · Extensionless',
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
        shortLabel: 'Ecosystem',
        badge: 'Open Provider contract',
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

    codeEyebrow: 'Developer ergonomics',
    codeTitle: 'Built for agents. First-class for engineers.',
    codeLead:
      'One underlying runtime exposed as a natural-language Skill, scriptable CLI, typed TypeScript SDK, and standard MCP server.',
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
        tag: 'CLI + Agent',
        summary: 'Read browser-hosted terminals, send control keys, and capture exit codes.',
      },
      {
        id: 'design-overlay',
        name: 'Design Overlay',
        tag: 'Toolbox',
        summary: 'Overlay mockups onto live pages and diff viewport pixels with one click.',
      },
      {
        id: 'immersive-translate',
        name: 'Immersive Translate',
        tag: 'Local model',
        summary:
          'Translate web pages with local models or browser engines for side-by-side reading.',
      },
      {
        id: 'notes-memory',
        name: 'Notes Memory',
        tag: 'Cross-session',
        summary: 'Capture notes and image attachments that agents can recall across sessions.',
      },
      {
        id: 'browser-tab-manager',
        name: 'Tab Manager',
        tag: 'Productivity',
        summary: 'Group open tabs and clean up Mearl-controlled task tabs in one step.',
      },
      {
        id: 'format-converter',
        name: 'Format Converter',
        tag: 'Offline',
        summary: 'Convert timestamps and encode/decode Base64, images, and URLs locally.',
      },
    ],

    comparison: {
      eyebrow: 'How Mearl compares',
      title: 'How Mearl fits alongside other browser agent tools',
      lead: 'Each tool is built for a different job. Here is how Mearl compares across integration style, debugging loop, and targets beyond desktop Chrome.',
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
            opencli: { level: 'yes', text: 'CLI, Skills, and 170+ built-in site adapters' },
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
      note: 'Pick Playwright MCP for cross-browser E2E suites, agent-browser for an ultra-light Rust CLI, or OpenCLI for ready-made site adapters (Chrome DevTools MCP for Chrome performance traces; Browser Use for a Python web-agent loop). Ego Lite pairs with Mearl via @mearl/provider-ego. Choose Mearl for one workflow across signed-in Chrome, live mocks, native desktop apps, and phones.',
    },

    finaleEyebrow: 'Ready in two minutes',
    finaleTitle: 'Give your AI agent a real workspace today',
    finaleLead:
      'Run setup, choose your connection or Provider, and verify your first task. Skip the Chrome extension when using CDP or standalone Providers.',
    finaleSteps: [
      { num: '01', label: 'Run npx @mearl/setup' },
      { num: '02', label: 'Connect extension, CDP, or Provider' },
      { num: '03', label: 'Verify with mearl check' },
    ],
    finalePrimaryCta: 'Full installation guide',
    finaleSecondaryCta: 'Run your first task',
    finaleExtensionCta: 'Explore Chrome extension',
    finaleIslands: { web: 'Web', desktop: 'Desktop', mobile: 'Mobile' },
  },
};

import type { Guide, Locale, Page } from './site';

type Topic = Exclude<Guide, 'installation' | 'quick-start'>;
type Reference = { label: string } & (
  { page: Page } | { path: string; shared?: true } | { url: string }
);
interface Section {
  id: string;
  title: string;
  text: string | string[];
  items?: string[];
  steps?: string[];
  command?: string;
  links?: Reference[];
}
interface TopicCopy {
  title: string;
  lead: string;
  sections: Section[];
  routes?: Array<{ id: string; title: string; text: string }>;
}

const chooseBrowser = 'mearl browser_list';
const attachRemoteCdp = `mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"endpointFile":"/path/to/private-cdp-url"}}'
mearl tab_list --local --browser '<browserId>'
mearl browser_manage --local --browser '<browserId>' --payload '{"operation":"detach"}'`;
const newSession = `mearl tab_open --browser '<browserId>' --session new --payload '{"url":"https://example.com","reuse":"prefer"}'`;
const snapshot = `mearl page_snapshot --payload '{"tabId":12345,"mode":"interactive"}'`;
const webMcp = `mearl page_snapshot --payload '{"tabId":12345,"includeWebMcp":"full"}'
mearl page_call_tool --payload '{"tabId":12345,"toolRef":"<ref>","arguments":{"orderId":"123"}}'`;
const diagnostics = `mearl tab_checkpoint --payload '{"tabId":12345}'
mearl get_requests --payload '{"tabId":12345,"after":"<cursor>","includeBody":false}'
mearl get_logs --payload '{"tabId":12345,"after":"<cursor>","level":"error"}'`;
const signedRequest = `mearl send_request --browser '<browserId>' --payload '{"url":"https://api.example.com/me"}'`;
const emulate = `mearl get_capabilities
mearl set_device_emulation --payload '{"tabId":12345,"enabled":true,"preset":"iphone-17-pro"}'
mearl set_device_emulation --payload '{"tabId":12345,"enabled":false}'`;
const findProfiles = `mearl get_capabilities --browser '<browserId>'
mearl get_capabilities --browser '<browserId>' --payload '{"app":"<profileId>"}'
mearl set_app_profile --payload '{"tabId":12345,"enabled":true,"profile":"<profileId>"}'`;
const emulateOnOpen = `mearl tab_open --payload '{"url":"https://m.example.com","emulation":{"preset":"iphone-17-pro"}}'
mearl tab_open --payload '{"url":"https://example.com/app/home","appProfile":"<profileId>","os":"android"}'`;
const profileCreatorInstall =
  'npx skills add https://github.com/mearlhq/mearl --skill mearl-profile-creator --global';
const desktopSetup = `# 1. Install once
npx @mearl/setup provider install @mearl/provider-desktop

# 2. Launch any native app and inspect its UI tree
mearl browser_manage --local --payload '{"operation":"launch","provider":"desktop","providerOptions":{"appId":"com.apple.calculator"}}'
mearl page_snapshot --browser '<browserId>' --payload '{"tabId":1}'`;
const mobileSetup = `# 1. Install once (no helper APK, no browser extension)
npx @mearl/setup provider install @mearl/provider-mobile

# 2. Attach to a connected phone (USB or Wi-Fi) — auto-selected when one device is ready
mearl browser_manage --local --payload '{"operation":"attach","provider":"mobile","providerOptions":{"platform":"ios","nativeApp":true}}'
mearl page_snapshot --browser '<browserId>' --payload '{"tabId":1}'`;
const mobileNativeSetup = `# Also works with Android (USB or direct Wi-Fi IP without external adb)
mearl browser_manage --local --payload '{"operation":"attach","provider":"mobile","providerOptions":{"platform":"android","nativeApp":true,"deviceId":"192.168.1.20:5555"}}'`;
const providerCapabilities = `mearl browser_list
mearl get_capabilities --browser '<browserId>'`;
const egoSetup = `npx @mearl/setup provider install @mearl/provider-ego
mearl browser_list
mearl session_manage --browser '<browserId>' --payload '{"operation":"new","providerOptions":{"name":"My task"}}'`;
const skillCreatorInstall =
  'npx skills add https://github.com/mearlhq/mearl --skill mearl-skill-creator --global';
const registerReportPlugin = `npx @mearl/setup plugin ./skills/report-export
mearl report-export --help`;
const adapterSetup = 'npx @mearl/setup plugin install mearl-bbrowser';
const adapterUpdate = 'mearl bbrowser site update';
const adapterCommands = `mearl bbrowser site search bilibili
mearl bbrowser site info bilibili/popular
mearl bbrowser site bilibili/popular 10`;
const opencliSetup = 'npx @mearl/setup plugin install mearl-opencli';
const opencliUpdate = 'mearl opencli update';
const opencliCommands = `mearl opencli search hackernews
mearl opencli info hackernews top
mearl opencli hackernews top --limit 5`;

export const guideContent: Record<Topic, Record<Locale, TopicCopy>> = {
  introduction: {
    'zh-CN': {
      title: '产品介绍',
      lead: '面向 Agent 和开发者的浏览器工作环境，可扩展至桌面 App 与手机。',
      sections: [
        {
          id: 'overview',
          title: 'Mearl 是什么',
          text: 'Mearl 让 Agent 和开发者在同一套流程里完成网页操作、调试和验证。它既能接入你日常已登录的浏览器处理任务，也能启动独立浏览器跑测试。操作页面的同时就能查看请求和日志，也可以随时开启 Mock、切换设备或模拟 App 环境。遇到需要登录或确认的地方，你可以随时接手，完成后再交给 Agent 继续。安装对应的 Provider 后，还能用同样的方式控制桌面应用和手机；验证过的流程也可以保存为可复用的 Skill。',
        },
        {
          id: 'capabilities',
          title: 'Mearl 如何工作',
          text: 'Mearl 通过本机服务统一调度会话和命令：安装扩展可复用日常浏览器登录态，直接连接独立浏览器、桌面应用或手机时，通过 CDP 或 Provider 适配接入。',
        },
      ],
    },
    en: {
      title: 'Introduction',
      lead: 'A browser work environment for AI agents and developers, extendable to desktop apps and phones.',
      sections: [
        {
          id: 'overview',
          title: 'What Mearl is',
          text: 'Mearl lets agents and developers automate, debug, and verify web pages in one workflow. It works with your signed-in browser for everyday tasks or launches an isolated browser for testing. As you interact with a page, you can inspect requests and console logs, turn on live mocks, switch devices, or emulate an App environment. Whenever a page needs sign-in or confirmation, you can take over and hand control back to the agent afterward. With Providers installed, the same workflow extends to desktop apps and phones, and verified flows can be saved as reusable Skills.',
        },
        {
          id: 'capabilities',
          title: 'How Mearl works',
          text: 'Mearl routes sessions and commands through a local runtime: install the extension to reuse your signed-in browser, or connect directly to isolated browsers, desktop apps, and phones through CDP or Providers.',
        },
      ],
    },
  },
  browsers: {
    en: {
      title: 'Browsers and control sessions',
      lead: 'One session model across your signed-in Chrome, isolated test browsers, remote CDP, and desktop/mobile Providers — pin task ownership without hijacking everyday tabs, and pause for human login or confirmation anytime.',
      routes: [
        {
          id: 'connections',
          title: 'Flexible connections',
          text: 'Reuse your signed-in Chrome via extension, launch isolated CDP browsers, or add desktop/mobile Providers.',
        },
        {
          id: 'sessions',
          title: 'Control sessions & handoff',
          text: 'Pin routing to one target, hand over for login or verification, and resume seamlessly.',
        },
      ],
      sections: [
        {
          id: 'local-architecture',
          title: 'One routing and session model across every target',
          text: 'Every local or cloud call flows through Mearl Native Host to your chosen Chrome extension, direct CDP instance, or external Provider — while control sessions lock target ownership and let a human step in and hand back at any step.',
        },
        {
          id: 'connections',
          title: 'Choose the right connection',
          text: 'Run mearl browser_list to see all available instances, their browserId, and connection state.',
          items: [
            'Chrome extension: reuse your current Chrome profile, open tabs, and existing sign-ins.',
            'Direct CDP: connect to local/remote Chrome or Electron renderers, or launch a separate managed instance for isolated tests.',
            'Browser Providers: extend the exact same commands to native desktop apps (@mearl/provider-desktop), phones and simulators (@mearl/provider-mobile), Firefox (@mearl/provider-firefox), or EgoLite (@mearl/provider-ego).',
            'Cloud access: Cloud Server relays requests through Cloud Connector to your Mearl host and its configured browser connections.',
          ],
          command: chooseBrowser,
          links: [
            { label: 'Desktop & mobile guide', page: 'desktop-and-mobile' },
            { label: 'Provider reference', path: 'packages/provider/README.md' },
            { label: 'Cloud Connector setup', path: 'packages/cloud/cloud-connector/README.md' },
          ],
        },
        {
          id: 'sessions',
          title: 'Pin routing with a control session',
          text: 'Pass browserId to pick an instance and tabId for page actions. Starting a control session pins routing and task ownership to that browser while preserving its existing cookies and storage.',
          command: newSession,
        },
        {
          id: 'handoff',
          title: 'Pause anytime for human handoff',
          text: 'Hit a login wall, 2FA prompt, or visual check? Pause the control session and hand control to a person. Once handed back, read a fresh snapshot before continuing; ending the session normally leaves result tabs open.',
          links: [
            { label: 'CLI session reference', path: 'packages/client/README.md' },
            { label: 'EgoLite cooperation', page: 'ego-lite' },
          ],
        },
        {
          id: 'remote-cdp',
          title: 'Advanced: attach to an existing remote CDP endpoint',
          text: [
            'If a remote browser service supplies a browser-level CDP WebSocket URL (wss://), connect directly via the built-in CDP Provider. Save the full URL in a private file on the Native Host machine (mode 0600 on Unix) and pass its absolute path as endpointFile (omit port and userDataDir).',
            'Use --local to target the local Native Host, reuse the returned browserId to list tabs, and call detach when finished (detach ends only Mearl’s link; the remote browser remains managed by your service).',
          ],
          command: attachRemoteCdp,
        },
      ],
    },
    'zh-CN': {
      title: '浏览器连接与控制会话',
      lead: '一套会话模型打通日常已登录 Chrome、隔离测试浏览器、远程 CDP 与桌面/手机 Provider —— 锁定任务归属不串页，遇到登录或确认随时交给人接管，完成后交回 Agent 继续。',
      routes: [
        {
          id: 'connections',
          title: '多种连接方式',
          text: '用扩展复用日常 Chrome 登录态、用 CDP 跑隔离测试，或按需接入桌面与手机 Provider。',
        },
        {
          id: 'sessions',
          title: '控制会话与人工接管',
          text: '绑定目标实例不抢焦点，遇到验证随时暂停交给人处理，交还后无缝衔接。',
        },
      ],
      sections: [
        {
          id: 'local-architecture',
          title: '一套路由与会话模型，覆盖所有目标环境',
          text: '无论是本机 CLI/MCP 还是云端调用，命令都经由 Mearl Native Host 统一分发到 Chrome 扩展、内置 CDP 或外部 Provider；同时由控制会话管住目标归属，支持任务中途随时人工接管与交还。',
        },
        {
          id: 'connections',
          title: '按场景选择连接方式',
          text: '运行 mearl browser_list 查看当前可用实例的 browserId 和连接状态。',
          items: [
            'Chrome 扩展：直接复用日常 Chrome 配置下的标签页与登录态，零重复登录。',
            '内置 CDP：直连本机或远程 Chrome / Electron 渲染页，或启动独立托管实例跑隔离测试。',
            '官方与外部 Provider：用同一套命令延伸到桌面原生 App（@mearl/provider-desktop）、手机与模拟器（@mearl/provider-mobile）、Firefox（@mearl/provider-firefox）和 EgoLite（@mearl/provider-ego）。',
            '云端中转：经 Cloud Server 和 Cloud Connector 转发到目标 Mearl 主机，复用主机已配置的浏览器连接。',
          ],
          command: chooseBrowser,
          links: [
            { label: '桌面与手机指南', page: 'desktop-and-mobile' },
            { label: 'Provider 文档', path: 'packages/provider/README.md' },
            { label: '云端 Connector 配置', path: 'packages/cloud/cloud-connector/README.md' },
          ],
        },
        {
          id: 'sessions',
          title: '用控制会话锁定目标实例',
          text: '用 browserId 选定实例，后续操作沿用目标页面的 tabId。开启控制会话后，任务归属会锁定到当前浏览器，并继续沿用该配置下的 Cookie 和本地存储。',
          command: newSession,
        },
        {
          id: 'handoff',
          title: '随时暂停交接，人机接力完成任务',
          text: '遇到登录、二次验证或人工复核时，暂停控制会话交给人处理；交还控制权后先读取最新页面快照再继续。释放会话时通常会保留展示结果的标签页。',
          links: [
            { label: 'CLI 会话参考', path: 'packages/client/README.md' },
            { label: '与 EgoLite 协作', page: 'ego-lite' },
          ],
        },
        {
          id: 'remote-cdp',
          title: '进阶：通过 CDP 连接已有远程浏览器',
          text: [
            '如果云端或外部浏览器服务提供浏览器级 CDP WebSocket 地址（wss://），可直接用内置 CDP Provider 接入。在运行 Native Host 的机器上将完整地址写入私有文件（Unix 权限设为 0600），把绝对路径传给 endpointFile（省略 port 和 userDataDir）。',
            '--local 将命令发往本机 Native Host；用返回的 browserId 查看标签页，结束后执行 detach（仅断开 Mearl 连接，远程浏览器仍由原服务管理）。',
          ],
          command: attachRemoteCdp,
        },
      ],
    },
  },
  'browser-automation': {
    en: {
      title: 'Automate a page',
      lead: 'Skip brittle selectors and full-page DOM dumps — act on compact @eN interactive snapshots with built-in change feedback, compose repeatable scripts or Skills, and call native WebMCP tools when sites expose them.',
      routes: [
        {
          id: 'snapshot',
          title: 'Interactive @eN snapshots',
          text: 'Compact viewport control trees with built-in action feedback — fewer tokens, fewer redundant steps.',
        },
        {
          id: 'compose',
          title: 'Scripts & reusable Skills',
          text: 'Compose conditions and loops via mearl run, TypeScript SDK, or MCP, then package proven flows as Skills.',
        },
        {
          id: 'webmcp',
          title: 'Native WebMCP tools',
          text: 'Discover and invoke structured tools registered by a site directly when Chrome WebMCP is enabled.',
        },
      ],
      sections: [
        {
          id: 'snapshot',
          title: 'Lightweight snapshots, direct @eN actions',
          text: 'Instead of scraping raw HTML or guessing CSS selectors, take a compact interactive snapshot of the current viewport. Every visible control gets a short ref (@eN) you can click, type, hover, or select directly. Refresh the snapshot after navigation or when refs change.',
          command: snapshot,
        },
        {
          id: 'observe',
          title: 'Built-in change feedback on every action',
          text: 'After a click, fill, or submission, Mearl reports main-document control changes, notifications, navigation, and newly opened tabs right in the action result — so you only take another snapshot when needed. Use screenshots for visual checks and page inspection to diagnose overlapping or clipped elements.',
          steps: [
            'Search an order: read a snapshot of the filter area, fill the order number, and submit.',
            'Check the returned count or matching row directly from the action observation; take a fresh snapshot only if you need more detail or inspect an iframe.',
            'If the site opens a new tab, continue with its returned tabId and verify the order before reading details.',
          ],
          links: [
            {
              label: 'Page action guide',
              path: 'packages/client/guides/api-page-automation.md',
              shared: true,
            },
            { label: 'Web debugging', page: 'web-debugging' },
          ],
        },
        {
          id: 'compose',
          title: 'From one-off actions to scripts and Skills',
          text: 'Use mearl run for JavaScript workflows with conditions, loops, browser actions, and Skill commands. Applications can call the TypeScript SDK directly, and MCP clients can invoke shared actions or run scripted sequences with browser_run_code.',
          links: [
            { label: 'Package a workflow as a Skill', page: 'skill-plugins' },
            { label: 'CLI and SDK reference', path: 'packages/client/README.md' },
            { label: 'MCP tools', path: 'packages/mcp-server/REFERENCE.md' },
          ],
        },
        {
          id: 'webmcp',
          title: 'Call site-native WebMCP tools',
          text: 'When a site registers structured actions through WebMCP (such as looking up an order), Mearl discovers them in the active Chrome tab over both extension and direct CDP connections so agents can call tools directly instead of clicking through forms.',
          steps: [
            'Check the webmcp array returned by tab_open, page_navigate, or page_snapshot; pass includeWebMcp: "full" if you need the complete directory.',
            'Invoke a tool with page_call_tool using its ref and input schema (pageCallTool in SDK, or browser_page_eval with toolRef in MCP). Refresh after navigation.',
            'WebMCP is experimental in Chrome and requires site or browser enablement. If a browser reports discovery-only or no callable tool is available, fall back naturally to the snapshot workflow above.',
          ],
          command: webMcp,
          links: [
            {
              label: 'Chrome WebMCP setup',
              url: 'https://developer.chrome.com/docs/ai/webmcp#get-started',
            },
            { label: 'MCP tools', path: 'packages/mcp-server/REFERENCE.md' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '自动化操作网页',
      lead: '不必啃整页 DOM，也不用写脆弱选择器 —— 用轻量交互快照 @eN 直接操作，动作自带主文档变化反馈；支持脚本与 Skill 编排，站点开放 WebMCP 时还可直调原生工具。',
      routes: [
        {
          id: 'snapshot',
          title: '交互快照 @eN',
          text: '精简列出视口内可操作控件，每次操作自带增量反馈，更稳也更省上下文。',
        },
        {
          id: 'compose',
          title: '脚本编排与 Skill',
          text: '用 mearl run、TypeScript SDK 或 MCP 组合条件与循环，并将验证通的流程沉淀为 Skill。',
        },
        {
          id: 'webmcp',
          title: 'WebMCP 原生工具',
          text: '站点启用 Chrome WebMCP 时，直接发现并调用结构化工具，省去逐个点界面。',
        },
      ],
      sections: [
        {
          id: 'snapshot',
          title: '轻量快照，用 @eN 直接操作',
          text: '交互快照只返回当前视口内精简的可交互控件树，为每个控件分配简短引用（@eN），直接用于点击、输入、悬停或选择，无需手写易碎的 CSS/XPath 选择器。页面跳转或引用失效后再重新获取快照。',
          command: snapshot,
        },
        {
          id: 'observe',
          title: '动作自带变化反馈，少走无效轮次',
          text: '点击、输入或提交后，操作结果会一并返回主文档内的控件变更、提示通知、页面跳转和新开标签页，不必每步都盲目重拍快照。需要核对视觉布局或排查 iframe / 遮挡裁切时，再按需补拍截图或使用页面检查工具。',
          steps: [
            '查订单时，先读取筛选区域的快照，填写订单号并提交查询。',
            '直接从动作反馈中核对结果数量或匹配行，信息不足时再补拍结果区快照。',
            '若站点打开了新标签页，沿用返回的新 tabId 核对订单号后再读详情。',
          ],
          links: [
            {
              label: '页面动作指南',
              path: 'packages/client/guides/api-page-automation.md',
              shared: true,
            },
            { label: '网页调试', page: 'web-debugging' },
          ],
        },
        {
          id: 'compose',
          title: '从单步操作到脚本与可复用 Skill',
          text: '用 mearl run 编写包含条件、循环、浏览器动作和 Skill 命令的 JavaScript；应用可直接调用 TypeScript SDK；MCP 客户端既可调用共享动作，也可通过 browser_run_code 执行一组脚本步骤。',
          links: [
            { label: '把流程封装成 Skill', page: 'skill-plugins' },
            { label: 'CLI 和 SDK 参考', path: 'packages/client/README.md' },
            { label: 'MCP 工具', path: 'packages/mcp-server/REFERENCE.md' },
          ],
        },
        {
          id: 'webmcp',
          title: '发现并直调站点 WebMCP 工具',
          text: '网站通过 WebMCP 注册查询订单等结构化工具时，Mearl 可在扩展或 CDP 连接下自动发现并直接调用，跳过繁琐的表单点击。',
          steps: [
            '查看 tab_open、page_navigate 或 page_snapshot 返回的 webmcp 数组；目录缺失或被截断时传 includeWebMcp: "full" 显式补查。',
            '用返回的 ref 和输入 Schema 调用 page_call_tool（SDK 为 pageCallTool，MCP 为 browser_page_eval 传 toolRef）；页面跳转后重新获取目录。',
            'WebMCP 在 Chrome 中仍是实验功能，需站点或浏览器开启；浏览器仅支持发现（discovery-only）或无可用工具时，可自然回退到上面的快照流程。',
          ],
          command: webMcp,
          links: [
            {
              label: '在 Chrome 中启用 WebMCP',
              url: 'https://developer.chrome.com/docs/ai/webmcp#get-started',
            },
            { label: 'MCP 工具', path: 'packages/mcp-server/REFERENCE.md' },
          ],
        },
      ],
    },
  },
  'web-debugging': {
    en: {
      title: 'Debug a web app',
      lead: 'Reproduce once, isolate only the new requests and errors with checkpoints, and test edge cases with live mocks — without touching backend code.',
      sections: [
        {
          id: 'change',
          title: 'Test edge cases instantly with live mocks',
          text: 'No need to edit backend responses or set up a separate proxy. Toggle “Mock an empty list” below to see the API response and ferry timetable update together. When debugging your own site, refresh or repeat the action after changing a mock or request-header rule to verify the UI.',
          links: [
            {
              label: 'Request diagnostics guide',
              path: 'packages/client/guides/api-request-debugging.md',
              shared: true,
            },
            { label: 'Replay with browser sign-in', page: 'authenticated-requests' },
          ],
        },
        {
          id: 'trace',
          title: 'Capture only this reproduction with checkpoints',
          text: 'Skip scrolling through hundreds of unrelated requests. Mark a checkpoint on the target tab, reproduce the issue, and query with the returned cursor to inspect only the new requests and console errors. Scan metadata first and read response bodies only for the failing calls.',
          command: diagnostics,
        },
        {
          id: 'devtools',
          title: 'Inspect and collaborate in Chrome DevTools',
          text: 'Open Chrome DevTools and switch to the Mearl panel to view captured requests, response bodies, console errors, and active mocks alongside your agent — humans and agents share the exact same live debugging state.',
          links: [{ label: 'Chrome extension', page: 'extension' }],
        },
      ],
    },
    'zh-CN': {
      title: '排查网页问题',
      lead: '边复现、边精准抓包、边实时 Mock —— 免改后端代码验证边界态，用检查点过滤历史噪音，人机共享同一套调试现场。',
      sections: [
        {
          id: 'change',
          title: '免改后端，用实时 Mock 验证边界场景',
          text: '不用改服务端代码，也不用另起抓包代理。直接切换下方的「模拟空列表」开关，体验接口响应与渡轮时刻表同步变化。实际调试站点时，开启或调整 Mock 与请求规则后刷新页面或重做操作，即可即时验证界面表现。',
          links: [
            {
              label: '请求诊断指南',
              path: 'packages/client/guides/api-request-debugging.md',
              shared: true,
            },
            { label: '带浏览器登录态重放请求', page: 'authenticated-requests' },
          ],
        },
        {
          id: 'trace',
          title: '用检查点只抓这次复现的请求和日志',
          text: '告别在成百上千条历史请求里大海捞针。先在目标标签页打一个检查点，再复现问题，用返回的 cursor 只拉取本次新增的请求和控制台错误。先看请求元信息，定位目标后再按需读正文，大幅节省排查与上下文开销。',
          command: diagnostics,
        },
        {
          id: 'devtools',
          title: '在 Chrome DevTools 面板随时查看和接手',
          text: '在出问题的页面打开 Chrome DevTools 并切到 Mearl 面板，即可可视化查看请求状态、响应正文、控制台报错与当前生效的 Mock；开发者在面板里的操作与 Agent 的 CLI / MCP 共享同一份实时状态。',
          links: [{ label: 'Chrome 扩展', page: 'extension' }],
        },
      ],
    },
  },
  'authenticated-requests': {
    en: {
      title: 'Send authenticated requests',
      lead: 'Stop copying cookies or cURL commands by hand — call protected HTTP endpoints directly in the background using your signed-in browser session, without stealing focus or switching tabs.',
      sections: [
        {
          id: 'replay',
          title: 'Call signed-in endpoints in the background',
          text: 'Reuse any browser where you are already signed in. Pass its browserId and target URL to send_request: Mearl sends the HTTP request in the background with matching browser cookies and returns the status, response body, and attached cookie count — leaving your active tabs untouched.',
          command: signedRequest,
        },
        {
          id: 'permission',
          title: 'Scoped domain approval and safe session handling',
          text: 'In extension mode, matching cookies are attached directly inside Chrome without exporting raw credentials to scripts. When a host requests access to a new domain, approve it in Chrome before retrying; if a response differs from the page, check whether the session expired or returned a login screen.',
          links: [
            {
              label: 'Request troubleshooting',
              path: 'packages/client/guides/api-request-debugging.md',
              shared: true,
            },
          ],
        },
        {
          id: 'choose',
          title: 'From request discovery to reusable Skills',
          text: 'Not sure what endpoint a page calls? Inspect it first in DevTools or with get_requests, verify the read-only response with send_request, then parameterize inputs (such as date ranges) and package it into a repeatable Skill. For protocol-specific or managed auth, use the corresponding installed capability.',
          steps: [
            'Apply a known filter in the page and spot the request that loads the data.',
            'Replay the same request with send_request against the same browser profile and compare the payload with the page.',
            'Package the verified call as a Skill with parameterized inputs, validating both HTTP status and response format to catch expired sessions.',
          ],
          links: [
            { label: 'Inspect and mock requests', page: 'web-debugging' },
            { label: 'Package a reusable Skill', page: 'skill-plugins' },
            { label: 'Run a site adapter', page: 'bb-browser' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '发送带登录态的请求',
      lead: '告别手动抄 Cookie 和复制 cURL —— 直接借用已登录浏览器的会话在后台发 HTTP 请求，不抢焦点、不切标签页，扩展模式下 Cookie 全程留在浏览器内。',
      sections: [
        {
          id: 'replay',
          title: '借用已登录浏览器，后台直发请求',
          text: '无需重新登录或导出凭据。用 browser_list 选定已登录的浏览器，把目标接口传给 send_request，Mearl 会在后台自动附带匹配的浏览器 Cookie 发起请求，直接返回状态码、响应正文和附带的 Cookie 数量，完全不打扰当前标签页。',
          command: signedRequest,
        },
        {
          id: 'permission',
          title: '按域名按需授权，会话可控可核对',
          text: '使用扩展连接时，匹配的 Cookie 在 Chrome 内部附加，不向脚本暴露明文凭据。访问未授权域名时按 Chrome 提示批准即可；若响应与原页面不一致，重点排查是否选错浏览器或会话已过期返回登录页。',
          links: [
            {
              label: '请求排查指南',
              path: 'packages/client/guides/api-request-debugging.md',
              shared: true,
            },
          ],
        },
        {
          id: 'choose',
          title: '从抓包发现到沉淀为可复用 Skill',
          text: '已知接口直接用 send_request 重放；不清楚接口参数时，先通过 DevTools 或 get_requests 抓一次页面请求，核对返回数据后，把日期等参数抽成输入封装为日常巡检或报表 Skill。涉及专用协议或托管身份时，使用对应已安装能力包的命令。',
          steps: [
            '在页面上套用已知筛选条件，找到加载目标数据的真实只读请求。',
            '沿用同一浏览器配置与参数执行 send_request，对比响应正文与页面展示。',
            '封装成 Skill 时把查询条件留作输入，同时校验状态码与返回结构，避免把过期跳转的登录页当成正常数据。',
          ],
          links: [
            { label: '检查与 Mock 请求', page: 'web-debugging' },
            { label: '封装可复用的 Skill', page: 'skill-plugins' },
            { label: '运行站点适配器', page: 'bb-browser' },
          ],
        },
      ],
    },
  },
  emulation: {
    en: {
      title: 'Device emulation and App Profiles',
      lead: 'Verify mobile layouts, system bars, and App WebView / JSBridge behavior right inside desktop Chrome — test most H5 flows without reaching for a physical phone every time.',
      routes: [
        {
          id: 'device',
          title: 'Mobile website presets',
          text: 'One preset sets viewport, DPR, User-Agent, touch, and optional device shell frames.',
        },
        {
          id: 'app',
          title: 'App WebView & JSBridge',
          text: 'Load an installed App Profile to emulate client User-Agent, JSBridge calls, and WebView container behavior.',
        },
      ],
      sections: [
        {
          id: 'device',
          title: 'Ready-to-use mobile viewports and device shells',
          text: 'Run get_capabilities to view built-in presets (such as iphone-17-pro, pixel-11, and ipad-mini-a17-pro) and apply viewport size, pixel ratio, User-Agent, and touch input in one call. Enable deviceShell to preview system bars and WebView chrome, and pair with set_timezone when testing locale-sensitive pages.',
          command: emulate,
        },
        {
          id: 'app',
          title: 'Emulate App WebViews and JSBridge with App Profiles',
          text: 'Test H5 pages that branch on an App’s User-Agent or JSBridge right in desktop Chrome. Query get_capabilities on the target browser to see installed Profile IDs and supported bridge methods, then turn one on with set_app_profile. Profiles emulate page-visible UA and JSBridge responses; real native sign-in or payments depend on separately available host capabilities.',
          command: findProfiles,
          steps: [
            'Open the target H5 page in a regular browser to establish a baseline.',
            'Query get_capabilities for installed Profile IDs, enable one with set_app_profile (reloads by default), and verify UA and JSBridge behavior.',
            'Reset anytime with set_app_profile (enabled: false).',
          ],
          links: [{ label: 'Install a Profile', path: 'packages/setup/README.md' }],
        },
        {
          id: 'verify',
          title: 'Active from first paint, easy to compare and reset',
          text: 'Pass emulation or appProfile directly to tab_open so the environment is active before the page’s first load and startup scripts see the right UA and viewport immediately. Compare desktop vs. mobile or in-App renders side by side, then clear the setting explicitly when done.',
          command: emulateOnOpen,
          steps: [
            'Run the same flow at desktop width and at the target device preset to capture layout breakpoints.',
            'For App-only behavior, open a fresh tab with appProfile enabled before navigation so first-load detection sees the emulated container.',
            'Re-run after your fix to compare screenshots and network calls.',
          ],
          links: [
            {
              label: 'Environment guide',
              path: 'packages/client/guides/api-page-environment.md',
              shared: true,
            },
            { label: 'Use emulation in EgoLite', page: 'ego-lite' },
          ],
        },
        {
          id: 'extend-apps',
          title: 'Build your own App Profile in minutes',
          text: 'Need to emulate an internal or custom App? Use the mearl-profile-creator Skill — share an existing config, sample client behavior, or docs with your agent to generate and update an App Profile automatically.',
          steps: [
            'Define the User-Agent and version, and add a page runtime for JSBridge callbacks or container behavior when needed.',
            'Register the Profile under contributions.appProfiles in bundle.json (and add an App ID mapping if selected by a Preset).',
            'Install it in a test browser, confirm its ID via mearl get_capabilities, and open a fresh tab to verify first-load behavior.',
          ],
          command: profileCreatorInstall,
          links: [
            {
              label: 'Profile Creator Skill',
              path: 'skills/mearl-profile-creator/SKILL.md',
              shared: true,
            },
            { label: 'App Profile reference', path: 'packages/app-profiles/README.md' },
            { label: 'Profile resource manifest', path: 'docs/browser-bundles.md' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '设备模拟与 App Profile',
      lead: '在桌面浏览器里直接还原移动视口、系统栏外壳与 App WebView / JSBridge 环境 —— 大部分 H5 布局与端内逻辑不用每次掏真机就能快速验完。',
      routes: [
        {
          id: 'device',
          title: '移动网页预设',
          text: '一条命令同时配齐视口、DPR、UA、触摸输入与可选设备外壳。',
        },
        {
          id: 'app',
          title: 'App WebView 与 JSBridge',
          text: '挂载已安装的 App Profile，在桌面端还原客户端 UA、JSBridge 回调与容器行为。',
        },
      ],
      sections: [
        {
          id: 'device',
          title: '开箱即用的移动端视口与设备外壳',
          text: '用 get_capabilities 查看内置设备预设（如 iphone-17-pro、pixel-11、ipad-mini-a17-pro），一条命令即可同步设置视口尺寸、像素比、User-Agent 和触摸输入。开启 deviceShell 还能叠加系统状态栏与 WebView 边框，配合 set_timezone 验证跨时区页面。',
          command: emulate,
        },
        {
          id: 'app',
          title: '用 App Profile 还原 WebView 与 JSBridge',
          text: '无需反复打包或拿真机扫码，在桌面 Chrome 就能测依赖客户端 UA 和 JSBridge 的 H5 页面。先用 get_capabilities 查出当前浏览器已安装的 Profile ID 及支持的桥方法，再用 set_app_profile 启用。Profile 模拟网页可见的 UA 与桥接回包；真实原生登录或支付依赖另行可用的宿主能力。',
          command: findProfiles,
          steps: [
            '在普通浏览器中打开待测页面，建立默认基线。',
            '用 get_capabilities 查出已安装的 Profile ID，执行 set_app_profile 应用（默认自动刷新），验证依赖 UA 或 JSBridge 的端内逻辑。',
            '验收完成后传 enabled: false 一键清除模拟配置。',
          ],
          links: [{ label: '安装 Profile', path: 'packages/setup/README.md' }],
        },
        {
          id: 'verify',
          title: '首屏即生效：导航前注入，一键对比与还原',
          text: '在 tab_open 时直接传入 emulation 或 appProfile，让模拟环境在首屏脚本执行前就生效，确保页面初始化判断拿到正确的 UA 和视口。便于桌面端、移动端与 App 内嵌态快速对照，用完显式清除即可恢复。',
          command: emulateOnOpen,
          steps: [
            '验收移动端页面时，分别在桌面视口和目标设备预设下跑同一套步骤，截图定位断点差异。',
            '涉及仅在 App 内触发的逻辑时，在打开新标签页前注入 appProfile，验证首屏环境判断与桥接调用。',
            '修复后重跑同一流程，对照截图和请求结果。',
          ],
          links: [
            {
              label: '环境准备指南',
              path: 'packages/client/guides/api-page-environment.md',
              shared: true,
            },
            { label: '在 EgoLite 中模拟', page: 'ego-lite' },
          ],
        },
        {
          id: 'extend-apps',
          title: '几步沉淀团队自用的 App Profile',
          text: '需要模拟自研或内部 App？交给 mearl-profile-creator Skill —— 只需提供已有配置、客户端行为样本或文档，Agent 就能帮你快速生成和更新端模拟 Profile。',
          steps: [
            '定义 User-Agent 和版本，按需补充页面运行时以实现 JSBridge 回调或容器交互。',
            '在 bundle.json 的 contributions.appProfiles 中登记 Profile（如需由 Preset 选择则补充 App ID 映射）。',
            '安装到测试浏览器，用 mearl get_capabilities 确认 ID，新开标签页验证首屏行为。',
          ],
          command: profileCreatorInstall,
          links: [
            {
              label: 'Profile Creator Skill',
              path: 'skills/mearl-profile-creator/SKILL.md',
              shared: true,
            },
            { label: 'App Profile 参考', path: 'packages/app-profiles/README.md' },
            { label: 'Profile 资源清单', path: 'docs/browser-bundles.md' },
          ],
        },
      ],
    },
  },
  'desktop-and-mobile': {
    en: {
      title: 'Control desktop apps and phones',
      lead: 'One command to install. Zero browser extensions, zero helper APKs, zero Appium setup — control macOS, Windows, Linux, Android, and iOS with the exact same Mearl workflow.',
      routes: [
        {
          id: 'desktop',
          title: 'Native desktop apps',
          text: 'macOS, Windows, and Linux native apps — instant UI tree snapshots, clicks, typing, scrolling, and screenshots.',
        },
        {
          id: 'mobile',
          title: 'Phones & simulators (USB / Wi-Fi)',
          text: 'Android & iOS native apps, Chrome/Safari/WebView debugging, live interactive screen mirroring, and wireless control.',
        },
      ],
      sections: [
        {
          id: 'workflow',
          title: 'One workflow from browser to desktop and mobile',
          text: 'Every target speaks the same Mearl protocol: browserId + tabId plus standard actions like page_snapshot, page_click, page_type, page_screenshot, and get_requests. Agents and scripts work across web, desktop, and mobile without learning a second toolset.',
          items: [
            'Run mearl <providerId> --help anytime for quick device setup tips, or mearl get_capabilities to inspect the exact actions supported by the connected target.',
            'Extensible by design: official Providers for Firefox (@mearl/provider-firefox) and EgoLite (@mearl/provider-ego) install and run with the exact same pattern.',
          ],
          command: providerCapabilities,
          links: [
            { label: 'Connections & sessions', page: 'browsers' },
            { label: 'Page automation', page: 'browser-automation' },
            { label: 'Develop custom Providers', page: 'reference/providers' },
          ],
        },
        {
          id: 'desktop',
          title: 'Desktop native apps, ready in seconds',
          text: [
            'Install @mearl/provider-desktop and Mearl talks directly to the OS accessibility tree (macOS Accessibility, Windows UI Automation, Linux AT-SPI). No Chrome extension, no custom automation build, and no per-app instrumentation.',
            'Launch or attach to any app from Browser Manager or via CLI/Agent — each app maps to a browserId and each window maps to a tabId, so your agent already knows how to snapshot, click, type, scroll, and capture screenshots.',
          ],
          items: [
            'All three desktop platforms: macOS 14+ (bundle ID or PID), Windows (exe name or path), and Linux graphical sessions (.desktop ID, binary name, or PID).',
            'Seamless Electron workflow: inspect renderer web pages over CDP and operate native menus, dialogs, and window controls through Desktop Provider.',
            'Lightweight by design: attaches cleanly to running apps and leaves them untouched on detach.',
          ],
          command: desktopSetup,
          links: [
            {
              label: 'Desktop App Provider docs',
              url: 'https://github.com/mearlhq/provider-desktop',
            },
          ],
        },
        {
          id: 'mobile',
          title: 'Phones & simulators: web, WebView, and native in one tool',
          text: [
            'Install @mearl/provider-mobile to control real Android phones, iPhones, and macOS iOS Simulators — with no helper APK installed on Android, no WebDriverAgent signing on physical iPhones, and no browser extension required.',
            'Pick a device in Browser Manager (auto-selected when one device is ready) or just ask your agent. Detaching always preserves the phone’s apps, browsers, signed-in sessions, and open tabs.',
          ],
          items: [
            'Wireless-first convenience: Android supports zero-adb direct Wi-Fi TCP (just pass IP:port) alongside USB ADB; iOS automatically enables Wi-Fi connections on first USB attach and works over both USB and Wi-Fi (including direct IP when mDNS is blocked).',
            'Full mobile web & WebView debugging: debug Android Chrome, iOS Safari, and inspectable App WebViews with existing logins — including snapshots, console logs, network capture, cookies, live mocks, header rules, timezone overrides, and file upload/download.',
            'Full native UI control: read Android and iOS (27+ physical / 17+ Simulator) accessibility trees with @eN refs, coordinate tap/drag/scroll, text input, screenshots, and deep-link URL app launches.',
            'Live interactive screen mirroring: open an on-demand localhost screen preview or embed the live phone screen directly inside Codex and Antigravity via the built-in MCP App to tap, drag, scroll, and copy screenshots.',
          ],
          command: `${mobileSetup}\n\n${mobileNativeSetup}`,
          links: [
            {
              label: 'Mobile Provider docs & wireless guide',
              url: 'https://github.com/mearlhq/provider-mobile',
            },
            { label: 'Need viewport emulation instead?', page: 'emulation' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '控制桌面 App 与手机',
      lead: '一行命令装完，免浏览器扩展、免手机辅助 APK、免折腾 Appium —— 用同一套 Mearl 能力，轻松驾驭 macOS、Windows、Linux、Android 与 iOS。',
      routes: [
        {
          id: 'desktop',
          title: '桌面原生 App',
          text: '覆盖 macOS、Windows 与 Linux 原生应用，直读系统控件树，开箱支持快照、点击、输入、滚动与截图。',
        },
        {
          id: 'mobile',
          title: '手机与模拟器（USB / Wi-Fi）',
          text: '一站搞定 Android / iOS 原生操控、Chrome / Safari / App WebView 调试、无线直连与实时投屏手控。',
        },
      ],
      sections: [
        {
          id: 'workflow',
          title: '从浏览器到桌面与手机，始终是同一套工作流',
          text: '无论目标是网页、桌面应用还是手机真机，都统一用 browserId + tabId 寻址，复用同一套 CLI、SDK 和 MCP 动作。Agent 学会一次，就能跨端协同完成全链路任务。',
          items: [
            '安装后运行 mearl <providerId> --help 随时查看精简设备指引，运行 mearl get_capabilities 查询当前目标支持的全部能力。',
            '统一扩展生态：@mearl/provider-firefox、@mearl/provider-ego 等官方 Provider 均采用同样的安装与接入方式。',
          ],
          command: providerCapabilities,
          links: [
            { label: '浏览器连接与会话', page: 'browsers' },
            { label: '网页自动化', page: 'browser-automation' },
            { label: '开发自定义 Provider', page: 'reference/providers' },
          ],
        },
        {
          id: 'desktop',
          title: '桌面原生 App，装完即用',
          text: [
            '一行命令安装 @mearl/provider-desktop，Mearl 直接对接系统原生无障碍树（macOS Accessibility、Windows UI Automation、Linux AT-SPI），无需浏览器扩展，也无需重编或注入目标应用。',
            '可在浏览器管理器里可视化启动或接入，也可直接交给 Agent 自动操作 —— 每个 App 映射为 browserId，每个窗口映射为 tabId，沿用熟悉的 page_snapshot、page_click、page_type、page_screenshot 即可完成自动化。',
          ],
          items: [
            '三端原生全覆盖：支持 macOS 14+（Bundle ID / PID）、Windows（exe 名称或路径）与 Linux 图形会话（.desktop ID / 可执行名 / PID）。',
            'Electron 应用无缝衔接：渲染层网页走 CDP 调试，原生菜单、系统弹窗和窗口控件交给 Desktop Provider。',
            '轻巧无侵入：按需接入运行中的 App，断开后原样保留应用状态。',
          ],
          command: desktopSetup,
          links: [
            {
              label: 'Desktop App Provider 文档',
              url: 'https://github.com/mearlhq/provider-desktop',
            },
          ],
        },
        {
          id: 'mobile',
          title: '手机与模拟器：网页调试 + 原生操控全覆盖',
          text: [
            '安装 @mearl/provider-mobile 即可连接 Android 真机、iPhone 真机和 macOS iOS 模拟器 —— Android 无需安装任何辅助 APK，iOS 真机无需重签 WebDriverAgent，全程无需浏览器扩展。',
            '在浏览器管理器中点选设备（单台设备自动选中）或直接告诉 Agent 要测什么即可上手；detach 断开后完整保留手机原有的 App、浏览器、登录态和标签页。',
          ],
          items: [
            '支持无线调试，摆脱数据线：Android 内置纯 Node.js Wi-Fi 直连（直接传 IP:端口，免装外部 adb），同时兼容 USB ADB；iOS 首次插线自动开启无线连接，拔线即可 Wi-Fi 调试网页与原生界面（企业网拦截 mDNS 也能填 IP 直连）。',
            '完整手机网页与 WebView 调试：覆盖 Android Chrome、iOS Safari 与可调试 App WebView，沿用真机登录态，支持快照交互、抓包、控制台日志、Cookie、实时 Mock、请求头规则、时区覆盖与文件上传下载。',
            '完整原生界面操控：支持 Android 真机、iOS 27+ 真机（USB / Wi-Fi）与 iOS 17+ 模拟器，提供无障碍树 @eN 精准点击、坐标手势、输入、滚动、截图以及带深链 URL 启动 App。',
            '内置实时交互投屏：可一键打开本地实时画面预览与手控，也可通过内置 MCP App 把手机画面直接嵌入 Codex / Antigravity 对话中点按、滑动和复制截图。',
          ],
          command: `${mobileSetup}\n\n${mobileNativeSetup}`,
          links: [
            {
              label: 'Mobile Provider 文档与无线指南',
              url: 'https://github.com/mearlhq/provider-mobile',
            },
            { label: '只需在浏览器内模拟视口？', page: 'emulation' },
          ],
        },
      ],
    },
  },
  'ego-lite': {
    en: {
      title: 'Use Mearl with EgoLite',
      lead: 'Bring Mearl’s snapshots, debugging, and device emulation straight into EgoLite Agent Spaces — with optional extension acceleration and unified handoff control.',
      sections: [
        {
          id: 'setup',
          title: 'Install and start in one command',
          text: 'Install @mearl/provider-ego (requires Node.js 22.23.4+ and an installed ego-browser), launch Ego Lite, and open a task session bound to an Agent Space.',
          command: egoSetup,
          links: [
            {
              label: 'Provider source and build instructions',
              url: 'https://github.com/mearlhq/provider-ego',
            },
          ],
        },
        {
          id: 'extension-agent',
          title: 'Native route by default, extension when available',
          text: 'Space lifecycle runs over Ego’s native channel. When the Mearl extension has Agent service enabled and matches the active page, Mearl prefers the extension for supported page actions; otherwise it seamlessly uses the Provider route.',
          items: [
            'You can toggle Agent access per browser profile in extension settings.',
            'Inspect session.task.pageTransport to see which page route is active; recheck page state before reattaching if the extension disconnects.',
          ],
        },
        {
          id: 'identify',
          title: 'One Space per task',
          text: 'Create a fresh Space with providerOptions.name or attach an existing one with providerOptions.spaceId, then reuse the returned sessionId and tabId across actions.',
        },
        {
          id: 'control',
          title: 'Unified handoff and session cleanup',
          text: 'Use session_manage to hand off, resume (only after the user explicitly returns control), and end a session. Ending closes session-created tabs by default; pass tab_list IDs in keepTabIds to preserve result pages.',
          command: `mearl session_manage --session '<sessionId>' --payload '{"operation":"handoff"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"resume"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"end","keepTabIds":[1,2]}'`,
        },
        {
          id: 'emulation',
          title: 'Device shells, WebViews, and App services',
          text: 'Configure device emulation and App Profiles independently via set_device_emulation and set_app_profile (enable deviceShell for system bars and a root WebView). Shared native host services support installed App protocols and user-approved authorization; use get_capabilities to inspect available actions.',
          links: [
            { label: 'Provider contracts', path: 'packages/provider/README.en.md', shared: true },
            { label: 'Device emulation and App Profiles', page: 'emulation' },
          ],
        },
        {
          id: 'credits',
          title: 'Open source credits',
          text: 'EgoLite is a separate browser from Citro Labs; its public ego-browser runtime is MIT licensed. The Mearl Provider uses its native automation channel.',
          links: [
            { label: 'EgoLite upstream project', url: 'https://github.com/citrolabs/ego-lite' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '与 EgoLite 协作',
      lead: '把 Mearl 的快照交互、网络调试与端模拟能力接入 EgoLite Agent Space —— 原生通道开箱即用，装上扩展还可自动加速，全程统一交接控制权。',
      sections: [
        {
          id: 'setup',
          title: '一行命令安装接入',
          text: '安装 @mearl/provider-ego（需要 Node.js 22.23.4+ 与本机 ego-browser），启动 Ego Lite 后即可新建绑定到 Agent Space 的任务会话。',
          command: egoSetup,
          links: [
            { label: 'Provider 源码与构建说明', url: 'https://github.com/mearlhq/provider-ego' },
          ],
        },
        {
          id: 'extension-agent',
          title: '原生通道保底，扩展按需加速',
          text: 'Space 生命周期由 Ego 原生通道管理。若扩展已开启 Agent 服务且匹配到同一页面，Mearl 会优先通过扩展执行受支持的页面动作；否则自动走 Provider 原生页面通道。',
          items: [
            '可在扩展设置中按浏览器配置开关 Agent 接入权限。',
            '通过 session.task.pageTransport 查看当前页面通道；扩展断开后重新关联前请先核对页面状态。',
          ],
        },
        {
          id: 'identify',
          title: '一个任务对应一个 Space',
          text: '用 providerOptions.name 创建新 Space，或用 providerOptions.spaceId 关联已有 Agent Space，后续复用返回的 sessionId 和 tabId。',
        },
        {
          id: 'control',
          title: '统一交接控制权与会话清理',
          text: '通过 session_manage 执行交接（handoff）、恢复（仅在用户明确交还后 resume）与结束（end）。end 默认关闭本次会话新建的页面，传入 keepTabIds 可保留结果页。',
          command: `mearl session_manage --session '<sessionId>' --payload '{"operation":"handoff"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"resume"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"end","keepTabIds":[1,2]}'`,
        },
        {
          id: 'emulation',
          title: '设备外壳、WebView 与 App 服务',
          text: '用 set_device_emulation 和 set_app_profile 分别配置设备模拟与 App Profile，开启 deviceShell 可使用设备外壳与根 WebView。共享原生页面宿主提供已安装 App 协议与需用户批准的授权服务，可用 get_capabilities 检查支持的操作。',
          links: [
            { label: 'Provider 接口', path: 'packages/provider/README.md', shared: true },
            { label: '设备模拟与 App Profile', page: 'emulation' },
          ],
        },
        {
          id: 'credits',
          title: '开源致谢',
          text: 'EgoLite 是 Citro Labs 的独立浏览器，其公开 ego-browser 运行时使用 MIT 许可证。Mearl Provider 使用其原生自动化通道。',
          links: [{ label: 'EgoLite 上游项目', url: 'https://github.com/citrolabs/ego-lite' }],
        },
      ],
    },
  },
  'skill-plugins': {
    en: {
      title: 'Develop Mearl Skill plugins',
      lead: 'Turn any verified browser or API workflow into a reusable Skill — complete with CLI/MCP commands and an optional Toolbox UI that shares the same logic, or let Mearl Skill Creator build and verify it for you.',
      sections: [
        {
          id: 'plugin-architecture',
          title: 'One plugin, shared by Agent CLI/MCP and Toolbox UI',
          text: 'Write business logic once in a Mearl Skill plugin: agents invoke it via CLI, SDK, or MCP, while humans can run the exact same operation from a bundled Toolbox UI — reusing Mearl’s browser actions and sign-in state whenever needed.',
          links: [{ label: 'Plugin host capabilities', path: 'docs/plugin-runtime.md' }],
        },
        {
          id: 'reuse-workflow',
          title: 'Generate and verify a Skill with Mearl Skill Creator',
          text: 'No need to wire boilerplate by hand. Install Mearl Skill Creator, describe the target site, task, and expected output, and let your agent explore, verify in the real browser, and generate a ready-to-use Skill.',
          command: skillCreatorInstall,
          steps: [
            'Describe the goal (for example, build a report-export Skill for https://example.com/reports taking a date range and returning CSV).',
            'Let the agent verify the workflow in the target browser — using verified HTTP endpoints where possible and browser actions where the UI is required.',
            'Review the generated SKILL.md and plugin code to confirm auth assumptions, inputs/outputs, and success checks.',
          ],
          links: [
            {
              label: 'Mearl Skill Creator',
              path: 'skills/mearl-skill-creator/SKILL.md',
              shared: true,
            },
            {
              label: 'API-backed Skill',
              path: 'skills/mearl-skill-creator/references/api-skill-pattern.md',
              shared: true,
            },
            {
              label: 'Page-based Skill',
              path: 'skills/mearl-skill-creator/references/page-skill-pattern.md',
              shared: true,
            },
          ],
        },
        {
          id: 'choose',
          title: 'Skill and plugin structure',
          text: 'A guidance Skill teaches an agent when and how to combine existing tools; add a plugin entry when you want custom executable commands or a Toolbox UI.',
          items: [
            'SKILL.md declares metadata and documents when to use the Skill, its inputs/outputs, and verification steps.',
            'scripts/main.mjs or scripts/main.py exports register(app) and declares JSON-friendly commands via app.command().',
            'Keep registration and --help side-effect free; place browser calls and business logic inside command handlers.',
            'For a Toolbox UI, declare toolbox metadata and bundle its assets so both UI and CLI share one implementation.',
          ],
          links: [
            {
              label: 'Skill plugin specification',
              path: 'skills/mearl-skill-creator/references/cli-plugin.md',
              shared: true,
            },
            { label: 'Browse ready-to-use Skills', page: 'reference/skills' },
          ],
        },
        {
          id: 'install',
          title: 'Register and test locally',
          text: 'Register the Skill directory, inspect its CLI help, and verify inputs/outputs on the target browser. The same registered name works with SDK invokePlugin and MCP plugin_invoke.',
          command: registerReportPlugin,
          links: [
            { label: 'CLI and TypeScript SDK', page: 'reference/cli-sdk' },
            { label: 'MCP', page: 'reference/mcp' },
          ],
        },
        {
          id: 'distribute',
          title: 'Share and distribute',
          text: 'Publish the complete skills/<name> directory (SKILL.md, scripts, and bundled assets). Standard Skills tools discover it automatically; use setup plugin install to install a Skill and register its Mearl commands in one step, or bundle Skills, Providers, and Profiles into a Preset.',
          links: [
            { label: 'Release guide', path: 'docs/releases.md' },
            { label: 'Preset reference', page: 'reference/presets' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '开发 Mearl Skill 插件',
      lead: '把验证通的网页或接口流程沉淀为可复用的 Skill —— 一份代码同时提供 Agent 命令与可视化工具箱界面，也可以一句话交给 Mearl Skill Creator 自动探索、生成并实测。',
      sections: [
        {
          id: 'plugin-architecture',
          title: '一份插件逻辑，Agent 与工具箱界面共用',
          text: '业务操作只需写一次：Agent 通过 CLI、SDK 或 MCP 调用，开发者也可从内置工具箱页面直接点选执行；需要页面上下文或登录态时，直接复用 Mearl 的浏览器能力。',
          links: [{ label: '插件宿主能力', path: 'docs/plugin-runtime.md' }],
        },
        {
          id: 'reuse-workflow',
          title: '用 Mearl Skill Creator 自动生成并验证',
          text: '不必从零手写模板。在已接入 Mearl 的 Agent 中安装 Creator，说清目标网站、操作和预期产出，让 Agent 在真实浏览器里探明流程、完成实测并生成完整 Skill。',
          command: skillCreatorInstall,
          steps: [
            '描述目标（例如把 https://example.com/reports 的报表导出做成 report-export Skill，输入日期范围，返回 CSV）。',
            '让 Agent 在目标浏览器中实测验证：有已验证接口的步骤直调接口，依赖界面的步骤走浏览器操作。',
            '核对生成的 SKILL.md 与插件代码，确认登录要求、输入输出与成功判定清晰完整。',
          ],
          links: [
            {
              label: 'Mearl Skill Creator',
              path: 'skills/mearl-skill-creator/SKILL.md',
              shared: true,
            },
            {
              label: '接口型 Skill',
              path: 'skills/mearl-skill-creator/references/api-skill-pattern.md',
              shared: true,
            },
            {
              label: '页面型 Skill',
              path: 'skills/mearl-skill-creator/references/page-skill-pattern.md',
              shared: true,
            },
          ],
        },
        {
          id: 'choose',
          title: 'Skill 与插件的结构',
          text: '指引型 Skill 告诉 Agent 何时、如何组合现有工具；需要自定义可执行命令或可视化工具箱界面时，再为 Skill 添加插件入口。',
          items: [
            'SKILL.md 声明名称和描述，写清适用场景、输入输出与结果验证方式。',
            'scripts/main.mjs 或 scripts/main.py 导出 register(app)，通过 app.command() 声明 JSON 入参/出参命令。',
            '注册和查看 --help 保持无副作用，把浏览器调用与业务逻辑放在命令处理函数中。',
            '需要工具箱界面时声明 toolbox 并随 Skill 打包资源，与命令处理函数复用同一套业务逻辑。',
          ],
          links: [
            {
              label: 'Skill 插件规范',
              path: 'skills/mearl-skill-creator/references/cli-plugin.md',
              shared: true,
            },
            { label: '浏览现成 Skills', page: 'reference/skills' },
          ],
        },
        {
          id: 'install',
          title: '本地注册并验证',
          text: '注册 Skill 目录并查看 CLI 帮助，在目标浏览器上实测入参和结果；SDK 的 invokePlugin 与 MCP 的 plugin_invoke 共用同一个注册名。',
          command: registerReportPlugin,
          links: [
            { label: 'CLI 与 TypeScript SDK', page: 'reference/cli-sdk' },
            { label: 'MCP', page: 'reference/mcp' },
          ],
        },
        {
          id: 'distribute',
          title: '分发与组合安装',
          text: '发布完整的 skills/<name> 目录（含 SKILL.md、脚本与打包资源），标准 Skills 工具即可发现；带 Mearl 插件的 Skill 用 setup plugin install 一步完成安装和命令注册，也可通过 Preset 整套分发 Skills、Providers 与 Profiles。',
          links: [
            { label: '发布说明', path: 'docs/releases.md' },
            { label: 'Preset 参考', page: 'reference/presets' },
          ],
        },
      ],
    },
  },
  'bb-browser': {
    en: {
      title: 'Run bb-browser site adapters',
      lead: 'Tap into ready-made community or private bb-browser site scripts right inside your signed-in Mearl browser — skip writing site scrapers from scratch.',
      sections: [
        {
          id: 'install',
          title: 'Install the adapter plugin',
          text: 'Register the mearl-bbrowser Skill plugin. It runs site adapters through Mearl’s Chrome extension or direct CDP connection.',
          command: adapterSetup,
        },
        {
          id: 'catalog',
          title: 'Download or update the community catalog',
          text: 'Run this command to download or refresh the community catalog. If you invoke an adapter before downloading, Mearl prints the exact update command.',
          command: adapterUpdate,
        },
        {
          id: 'run',
          title: 'Find an adapter and check its inputs',
          text: 'Search the local catalog for Bilibili adapters, then use site info to check the arguments for bilibili/popular. The first argument, count, sets how many videos to fetch. The second, page, defaults to 1. The last command requests 10 popular videos from the first page.',
          command: adapterCommands,
          links: [
            {
              label: 'Bilibili popular videos adapter',
              url: 'https://github.com/epiral/bb-sites/blob/main/bilibili/popular.js',
            },
          ],
        },
        {
          id: 'context',
          title: 'Run in the intended browser context',
          text: 'Select the browser that owns the sign-in state. An adapter with a declared domain can reuse a matching tab or open one. When the extension blocks an operation for missing site access, it prompts in the selected browser and retries the blocked operation once after approval. The script runs in the page’s main world and can use its companion _helper.js.',
          links: [
            {
              label: 'Adapter compatibility and command reference',
              path: 'skills/mearl-bbrowser/SKILL.md',
              shared: true,
            },
            { label: 'Choose a browser', page: 'browsers' },
          ],
        },
        {
          id: 'credits',
          title: 'Open source credits',
          text: 'The Mearl plugin supports the site adapter format from bb-browser (MIT). The community catalog comes from the upstream bb-sites project.',
          links: [
            { label: 'bb-browser', url: 'https://github.com/epiral/bb-browser' },
            { label: 'bb-sites', url: 'https://github.com/epiral/bb-sites' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '运行 bb-browser 站点适配器',
      lead: '在 Mearl 连接的浏览器里直接复用社区现成或私有的 bb-browser 站点脚本，沿用页面登录态，免从零编写站点自动化。',
      sections: [
        {
          id: 'install',
          title: '安装适配器插件',
          text: '注册 mearl-bbrowser Skill 插件。它通过 Mearl 扩展或 CDP 连接浏览器，运行站点适配器。',
          command: adapterSetup,
        },
        {
          id: 'catalog',
          title: '下载或更新社区目录',
          text: '需要下载或更新社区适配器目录时运行以下命令；未下载前直接调用站点命令，Mearl 也会给出对应的更新提示。',
          command: adapterUpdate,
        },
        {
          id: 'run',
          title: '查找适配器并确认参数',
          text: '先在本地目录搜索 B 站适配器，再用 site info 查看 bilibili/popular 的参数。第一个参数 count 是视频条数，第二个参数 page 是页码，默认从第 1 页开始。最后一条命令获取第 1 页的 10 条热门视频。',
          command: adapterCommands,
          links: [
            {
              label: 'B 站热门视频适配器',
              url: 'https://github.com/epiral/bb-sites/blob/main/bilibili/popular.js',
            },
          ],
        },
        {
          id: 'context',
          title: '在正确的浏览器上下文运行',
          text: '选择已经登录的浏览器。声明了域名的适配器可复用匹配的标签页，也可打开新页。扩展因缺少站点权限拦住操作时，会在选定浏览器中发起授权，用户确认后自动重试被拦住的操作一次。脚本在页面主世界运行，可以加载同目录的 _helper.js。',
          links: [
            {
              label: '适配器兼容范围和命令参考',
              path: 'skills/mearl-bbrowser/SKILL.md',
              shared: true,
            },
            { label: '选择浏览器', page: 'browsers' },
          ],
        },
        {
          id: 'credits',
          title: '开源致谢',
          text: 'Mearl 插件兼容 bb-browser（MIT）的站点适配器格式，社区目录来自上游 bb-sites 项目。',
          links: [
            { label: 'bb-browser', url: 'https://github.com/epiral/bb-browser' },
            { label: 'bb-sites', url: 'https://github.com/epiral/bb-sites' },
          ],
        },
      ],
    },
  },
  opencli: {
    en: {
      title: 'Run OpenCLI web adapters',
      lead: 'Run OpenCLI community or private web and API site adapters through Mearl — reuse Mearl’s signed-in browser, per-domain permission prompts, and multi-target routing without installing another extension or daemon.',
      sections: [
        {
          id: 'install',
          title: 'Install the OpenCLI adapter plugin',
          text: 'Install and register the mearl-opencli Skill plugin. It runs web and API adapters (PUBLIC, COOKIE, HEADER, INTERCEPT, and UI) over Mearl’s browser connection and per-domain permission checks.',
          command: opencliSetup,
        },
        {
          id: 'catalog',
          title: 'Download or update the community catalog',
          text: 'Clone or fast-forward the official jackwener/opencli adapter catalog into ~/.mearl/opencli/opencli. If you invoke an adapter before downloading, Mearl hints to run this command.',
          command: opencliUpdate,
        },
        {
          id: 'run',
          title: 'Search, inspect, and run an adapter',
          text: 'Search the local catalog, inspect a command’s arguments with info, and run it directly. PUBLIC adapters run without touching the browser; COOKIE, INTERCEPT, and UI adapters reuse or open a tab in your selected Mearl browser.',
          command: opencliCommands,
        },
        {
          id: 'scope',
          title: 'Compatibility scope and trust boundary',
          text: 'mearl-opencli supports web and API strategies (PUBLIC, COOKIE, HEADER, INTERCEPT, UI) and declarative pipelines. LOCAL/DESKTOP adapters, internal media download modules (use the community video-downloader Skill instead), and complex Playwright pseudo-selectors fail fast. OpenCLI adapters execute in the local Node.js process (including site info and site run) — only load adapters from the official catalog or trusted local directories.',
          links: [
            {
              label: 'Adapter compatibility and trust reference',
              path: 'skills/mearl-opencli/SKILL.md',
              shared: true,
            },
            { label: 'Choose a browser', page: 'browsers' },
          ],
        },
        {
          id: 'credits',
          title: 'Open source credits',
          text: 'The Mearl plugin is compatible with the web and API site adapter format from the open-source OpenCLI project.',
          links: [{ label: 'jackwener/opencli', url: 'https://github.com/jackwener/opencli' }],
        },
      ],
    },
    'zh-CN': {
      title: '运行 OpenCLI 站点适配器',
      lead: '通过 Mearl 直接运行 OpenCLI 社区或私有网页/接口站点适配器，统一复用 Mearl 登录态、按域授权与多端浏览器路由，无需再装一套扩展和后台 daemon。',
      sections: [
        {
          id: 'install',
          title: '安装 OpenCLI 适配器插件',
          text: '安装并注册 mearl-opencli Skill 插件。它基于 Mearl 的浏览器连接与按域授权机制运行网页与接口类适配器（PUBLIC、COOKIE、HEADER、INTERCEPT、UI）。',
          command: opencliSetup,
        },
        {
          id: 'catalog',
          title: '下载或更新社区目录',
          text: '从官方 jackwener/opencli 仓库克隆或快进更新社区适配器目录到 ~/.mearl/opencli/opencli；未下载前直接调用站点命令也会给出对应提示。',
          command: opencliUpdate,
        },
        {
          id: 'run',
          title: '搜索、查看参数并运行适配器',
          text: '先搜索本地目录，用 info 查看参数，再直接运行。PUBLIC 适配器不惊动浏览器即可直跑；COOKIE、INTERCEPT 与 UI 适配器会自动复用或打开选定 Mearl 浏览器中的标签页。',
          command: opencliCommands,
        },
        {
          id: 'scope',
          title: '兼容范围与信任边界',
          text: 'mearl-opencli 支持网页/接口类策略（PUBLIC、COOKIE、HEADER、INTERCEPT、UI）及声明式 pipeline；LOCAL/DESKTOP 适配器、OpenCLI 内部媒体下载模块（视频/音频下载请改用社区 video-downloader Skill）与复杂 Playwright 伪选择器会明确报错。OpenCLI 适配器在本机 Node.js 进程执行（含 site info 与 site run），请仅加载官方目录或已审核的本地适配器。',
          links: [
            {
              label: '适配器兼容范围与信任边界',
              path: 'skills/mearl-opencli/SKILL.md',
              shared: true,
            },
            { label: '选择浏览器', page: 'browsers' },
          ],
        },
        {
          id: 'credits',
          title: '开源致谢',
          text: 'Mearl 插件兼容开源项目 OpenCLI 的网页与接口类站点适配器格式。',
          links: [{ label: 'jackwener/opencli', url: 'https://github.com/jackwener/opencli' }],
        },
      ],
    },
  },
};

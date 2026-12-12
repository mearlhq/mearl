import type { Guide, Locale, Page } from './site';
import type { Screenshot } from './screenshots';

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
  flow?: { caption: string; nodes: { title: string; text: string }[] };
  screenshot?: Screenshot | Screenshot[];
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
const emulate = `mearl set_device_emulation --payload '{"tabId":12345,"enabled":true,"preset":"iphone-17-pro"}'`;
const findProfiles = 'mearl set_app_profile --help';
const profileCreatorInstall =
  'npx skills add https://github.com/mearlhq/mearl --skill mearl-profile-creator --global';
const desktopSetup = `npx @mearl/setup provider install @mearl/provider-desktop
mearl desktop --help
mearl browser_manage --local --payload '{"operation":"launch","provider":"desktop","providerOptions":{"appId":"com.apple.calculator"}}'
mearl tab_list --browser '<browserId>'
mearl page_snapshot --browser '<browserId>' --payload '{"tabId":1}'`;
const mobileSetup = `npx @mearl/setup provider install @mearl/provider-mobile
mearl mobile --help
mearl browser_list --local --payload '{"provider":"mobile","launchForm":{"variant":"ios","values":{}}}'
mearl browser_manage --local --payload '{"operation":"launch","provider":"mobile","providerOptions":{"platform":"ios","deviceId":"<deviceId>"}}'`;
const mobileNativeSetup = `mearl browser_manage --local --timeout 180 --payload '{"operation":"attach","provider":"mobile","providerOptions":{"platform":"ios","nativeApp":true}}'
mearl tab_list --browser '<browserId>'
mearl page_snapshot --browser '<browserId>' --payload '{"tabId":1}'`;
const providerCapabilities = `mearl browser_list
mearl get_capabilities --browser '<browserId>'`;
const egoSetup = `npx @mearl/setup provider install @mearl/provider-ego
mearl browser_list
mearl session_manage --browser '<browserId>' --payload '{"operation":"new","providerOptions":{"name":"My task"}}'`;
const skillCreatorInstall =
  'npx skills add https://github.com/mearlhq/mearl --skill mearl-skill-creator --global';
const registerReportPlugin = `npx @mearl/setup plugin ./skills/report-export
mearl report-export --help`;
const adapterSetup = 'npx @mearl/setup plugin install mearlhq/mearl --skill mearl-bbrowser';
const adapterUpdate = 'mearl bbrowser site update';
const adapterCommands = `mearl bbrowser site search bilibili
mearl bbrowser site info bilibili/popular
mearl bbrowser site bilibili/popular 10`;

export const guideContent: Record<Topic, Record<Locale, TopicCopy>> = {
  introduction: {
    'zh-CN': {
      title: '产品介绍',
      lead: '面向 Agent 和开发者的浏览器工作环境，可扩展至桌面 App 与手机。',
      sections: [
        {
          id: 'overview',
          title: 'Mearl 是什么',
          text: [
            'Mearl 把网页操作、调试和验证放在同一套工作流程里。Agent 可以接入已经登录的浏览器，在现有标签页里读取信息、填写表单、下载报表，也可以在独立浏览器中执行测试。开发者能回看一次操作产生的网络请求、响应和控制台日志，用 Mock 测试异常分支，或在支持的环境里模拟设备与 App WebView，验证网页在不同条件下的表现。遇到登录或确认提示时，你可以暂停控制会话，亲自操作后再让 Agent 继续。',
            'Mearl 通过 Chrome 扩展或 CDP 连接浏览器。安装对应的官方 Provider 后，你可以用同一套命令操作 macOS、Windows 和 Linux 桌面应用，调试手机浏览器和 App WebView，也能操作 Android 和 iOS 原生应用。这些能力可从 Agent、命令行或 TypeScript SDK 调用。验证过的流程还可以整理成带参数的 Skill，按需提供命令或工具箱界面，方便个人和团队重复使用。',
          ],
        },
        {
          id: 'capabilities',
          title: 'Mearl 如何工作',
          text: '你能执行哪些操作、使用哪些调试工具，取决于连接方式、已安装的 Provider 和相关配置。',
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
          text: [
            'Mearl brings page actions, debugging, and verification into one workflow. An agent can use a signed-in browser to read information, fill forms, and download reports in existing tabs, or use a separate browser to run tests. Developers can inspect the requests, responses, and console logs from an action, use mocked responses to test error paths, or emulate devices and App WebViews in supported environments to verify page behavior. When someone needs to sign in or confirm an action, a control session lets them take over and hand control back to the agent afterward.',
            'Mearl connects to browsers through the Chrome extension or CDP. With official Providers installed, the same workflow extends to native macOS, Windows, and Linux desktop apps as well as phone browsers, inspectable App WebViews, and Android / iOS native interfaces. These capabilities are available to agents and through the CLI or TypeScript SDK. Teams can package verified workflows as Skills with reusable inputs and add commands or a Toolbox interface as needed.',
          ],
        },
        {
          id: 'capabilities',
          title: 'How Mearl works',
          text: 'Available actions and debugging features depend on the target connection and installed Providers or configuration.',
        },
      ],
    },
  },
  browsers: {
    en: {
      title: 'Browsers and control sessions',
      lead: 'To reuse a sign-in, connect to the browser where you’re already signed in. For an isolated test, launch a separate instance.',
      sections: [
        {
          id: 'connections',
          title: 'Choose a connection',
          text: 'Mearl discovers connected browsers and reports each instance’s browserId and connection state.',
          items: [
            'Chrome extension: use the current Chrome profile and its signed-in pages.',
            'CDP: connect directly to local or remote Chrome, or launch a separate managed instance.',
            'Cloud access: Cloud Server relays requests through Cloud Connector on the Mearl host that manages the configured browser connection.',
            'Browser Provider: connect native desktop apps (@mearl/provider-desktop), phones and simulators (@mearl/provider-mobile), Firefox (@mearl/provider-firefox), EgoLite (@mearl/provider-ego), or other platforms. Supported actions and lifecycle operations depend on the Provider.',
          ],
          command: chooseBrowser,
          links: [
            { label: 'Desktop & mobile guide', page: 'desktop-and-mobile' },
            { label: 'Provider reference', path: 'packages/provider/README.md' },
            { label: 'Cloud Connector setup', path: 'packages/cloud/cloud-connector/README.md' },
          ],
        },
        {
          id: 'remote-cdp',
          title: 'Connect to an existing remote CDP endpoint',
          text: [
            'If your browser service supplies a browser-level CDP WebSocket URL (wss://), the local Native Host can connect to it directly through the built-in CDP Provider. Store the full URL in a private file on the machine running the Native Host, with permissions set to 0600 on Unix. Pass only the absolute file path as endpointFile and omit port and userDataDir.',
            'The --local flag sends these commands to the local Native Host. Use the browserId returned by attach to list tabs and detach when finished. Detach ends the Mearl connection. Your browser service still manages the remote browser’s lifecycle.',
          ],
          command: attachRemoteCdp,
        },
        {
          id: 'local-architecture',
          title: 'How a command reaches your browser',
          text: 'With the extension connection, actions run in the selected Chrome profile. If you pick a direct CDP connection, the Native Host sends commands to Chrome over CDP instead.',
          flow: {
            caption: 'Local browser control through the Chrome extension',
            nodes: [
              { title: 'CLI / SDK / MCP', text: 'Submit a browser action and its target.' },
              { title: 'Native Host', text: 'Resolve the browser and session over local IPC.' },
              { title: 'Mearl extension', text: 'Receive the action over Native Messaging.' },
              {
                title: 'Chrome tab',
                text: 'Run the action in the selected profile and return the result.',
              },
            ],
          },
        },
        {
          id: 'sessions',
          title: 'Keep actions on the same target',
          text: 'Use the returned browserId to select an instance and the tabId for subsequent page actions. A control session pins routing and task ownership while keeping that browser profile’s existing cookies and storage.',
          command: newSession,
        },
        {
          id: 'handoff',
          title: 'Hand control to a person',
          text: 'Pause the control session for login, a verification prompt, or manual inspection. After the person hands it back, read the page again before continuing. Releasing the session normally leaves the result tabs open.',
          links: [
            { label: 'CLI session reference', path: 'packages/client/README.md' },
            { label: 'EgoLite cooperation', page: 'ego-lite' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '浏览器连接与控制会话',
      lead: '日常操作可以沿用浏览器里的登录状态。需要隔离测试环境时，可以启动独立的浏览器实例。',
      sections: [
        {
          id: 'connections',
          title: '选择连接方式',
          text: '运行 mearl browser_list，查看每个浏览器实例的 browserId 和连接状态。',
          items: [
            '安装 Chrome 扩展后，可以继续使用当前配置下的标签页和登录状态。',
            '通过 CDP 可以连接本机或远程的 Chrome，也可以让 Mearl 启动独立的 Chrome 实例。',
            '云端调用经 Cloud Server 和 Cloud Connector 转发到 Mearl 主机，再使用主机上配置的浏览器连接。',
            '安装对应的 Provider，即可连接桌面应用（@mearl/provider-desktop）、手机浏览器和原生应用（@mearl/provider-mobile）、Firefox（@mearl/provider-firefox）或 EgoLite（@mearl/provider-ego）。各平台支持哪些页面操作和实例管理命令，由对应的 Provider 声明。',
          ],
          command: chooseBrowser,
          links: [
            { label: '桌面与手机指南', page: 'desktop-and-mobile' },
            { label: 'Provider 文档', path: 'packages/provider/README.md' },
            { label: '云端 Connector 配置', path: 'packages/cloud/cloud-connector/README.md' },
          ],
        },
        {
          id: 'remote-cdp',
          title: '通过 CDP 连接远程浏览器',
          text: [
            '如果服务商提供浏览器级别的 CDP WebSocket 地址（wss://），可以用 Native Host 内置的 CDP Provider 直接连接。在运行 Native Host 的电脑上，将完整地址保存到私有文件中（Unix 系统请将文件权限设为 0600）。把文件的绝对路径传给 endpointFile，省略 port 和 userDataDir。',
            '--local 将这些命令发给本机 Native Host。用 attach 返回的 browserId 查看标签页，用完后执行 detach。detach 只断开 Mearl 的连接，远程浏览器仍由服务商管理。',
          ],
          command: attachRemoteCdp,
        },
        {
          id: 'local-architecture',
          title: '一条命令怎样到达浏览器',
          text: '使用扩展时，命令在选定的 Chrome 配置下执行。通过 CDP 连接时，Native Host 直接把命令发给 Chrome。',
          flow: {
            caption: '通过 Chrome 扩展控制本机浏览器',
            nodes: [
              { title: 'CLI / SDK / MCP', text: '提交浏览器动作和目标。' },
              { title: 'Native Host', text: '接收本机 IPC 请求，解析浏览器和会话。' },
              { title: 'Mearl 扩展', text: '通过 Native Messaging 接收动作。' },
              { title: 'Chrome 标签页', text: '沿用选中的浏览器配置执行，返回结果。' },
            ],
          },
        },
        {
          id: 'sessions',
          title: '指定浏览器和标签页',
          text: '用 browserId 选择浏览器实例，后续操作沿用目标页面的 tabId。控制会话会将任务绑定到选定的浏览器，继续使用该配置下的 Cookie 和本地存储。',
          command: newSession,
        },
        {
          id: 'handoff',
          title: '暂停任务，手动操作',
          text: '需要登录、验证或手动检查时，可以暂停控制会话。你交还控制权后，Agent 应先查看页面的最新状态，再继续操作。释放会话时通常会保留显示结果的标签页。',
          links: [
            { label: 'CLI 会话参考', path: 'packages/client/README.md' },
            { label: '与 EgoLite 协作', page: 'ego-lite' },
          ],
        },
      ],
    },
  },
  'browser-automation': {
    en: {
      title: 'Automate a page',
      lead: 'Use a page snapshot to find controls and verify the result of an interaction, or call tools a site provides through WebMCP.',
      sections: [
        {
          id: 'snapshot',
          title: 'Start with a snapshot',
          text: 'Use the tabId returned by tab_open or tab_list in the example. An interactive snapshot returns a compact view of the viewport’s controls. Use its element refs to click, type, hover, or select. Read a fresh snapshot after navigation or when refs go stale.',
          command: snapshot,
        },
        {
          id: 'observe',
          title: 'Read what the action changed',
          text: 'Page actions can report changed controls, notifications, navigation, and newly opened tabs. Use these results to decide whether you need another snapshot. Use a screenshot to check visual layout and page inspection to diagnose an overlapping or clipped element.',
          steps: [
            'For an order search, read a snapshot of the filters, then fill the order number and submit.',
            'Check the result count or the matching order in the action observation. Take a fresh snapshot of the results if the observation is inconclusive.',
            'If the site opens a new tab, use its returned tabId. Verify the order number there before reading the details.',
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
          title: 'Compose a repeatable flow',
          text: 'Use mearl run for JavaScript with conditions, loops, and browser or Skill commands. Applications can call the TypeScript SDK directly. MCP clients can run the shared actions or use browser_run_code for a scripted sequence.',
          links: [
            { label: 'Package a workflow as a Skill', page: 'skill-plugins' },
            { label: 'CLI and SDK reference', path: 'packages/client/README.md' },
            { label: 'MCP tools', path: 'packages/mcp-server/REFERENCE.md' },
          ],
        },
        {
          id: 'webmcp',
          title: 'Discover and call WebMCP tools',
          text: 'WebMCP lets a site expose actions such as looking up an order. Mearl discovers tools registered by the main document in the selected Chrome tab. The extension connection and direct CDP both support discovery and calling, subject to the browser’s WebMCP capabilities.',
          steps: [
            'Check the webmcp array returned by tab_open, page_navigate, or page_snapshot. Discovery runs in the background. If the directory is missing or truncated, request it explicitly with includeWebMcp set to "full".',
            'Use the returned ref and the tool’s input schema with page_call_tool. The SDK exposes pageCallTool and MCP exposes browser_page_call_tool. Refresh the directory after navigation or if the ref expires.',
            'WebMCP is experimental in Chrome and must be enabled for the site or browser. If a browser can only list tools, Mearl reports discovery-only. If no callable tool is available, use the snapshot workflow above.',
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
      lead: '用页面快照找到控件，操作后核对结果。也可以直接调用网站提供的 WebMCP 工具。',
      sections: [
        {
          id: 'snapshot',
          title: '先读取页面快照',
          text: '将示例中的 tabId 替换为 tab_open 或 tab_list 返回的值。交互快照会列出当前视口内的控件。用快照中的元素引用指定要点击、输入、悬停或选择的控件。页面跳转或引用失效后，重新获取快照。',
          command: snapshot,
        },
        {
          id: 'observe',
          title: '根据操作结果决定下一步',
          text: '操作后，先看哪些控件发生了变化、有没有通知、页面是否跳转或打开了新标签页，再决定是否需要重新获取快照。可以用截图查看布局，用页面检查工具找出哪些元素被遮挡或裁切。',
          steps: [
            '查订单时，先读取筛选区域的快照，再填写订单号并提交查询。',
            '核对返回的订单数量或订单信息。如果信息不全，再获取查询结果区域的快照。',
            '如果站点打开了新标签页，沿用返回的新 tabId，核对订单号后再读详情。',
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
          title: '把重复操作写成脚本',
          text: '用 mearl run 编写包含条件、循环、浏览器动作和 Skill 命令的 JavaScript。应用可直接调用 TypeScript SDK。MCP 客户端既可调用共享动作，也可通过 browser_run_code 运行一组脚本步骤。',
          links: [
            { label: '把流程封装成 Skill', page: 'skill-plugins' },
            { label: 'CLI 和 SDK 参考', path: 'packages/client/README.md' },
            { label: 'MCP 工具', path: 'packages/mcp-server/REFERENCE.md' },
          ],
        },
        {
          id: 'webmcp',
          title: '发现和调用 WebMCP 工具',
          text: '网站可以通过 WebMCP 提供查询订单等工具。Mearl 会在当前选定的 Chrome 标签页中查找主文档注册的工具。通过扩展或 CDP 连接时都可以查找和调用工具，具体取决于浏览器对 WebMCP 的支持情况。',
          steps: [
            '查看 tab_open、page_navigate 或 page_snapshot 返回的 webmcp 数组。发现过程在后台运行。目录缺失或被截断时，把 includeWebMcp 设为 "full" 显式补查。',
            '用返回的 ref 和工具的输入 Schema 调用 page_call_tool。SDK 入口是 pageCallTool，MCP 入口是 browser_page_call_tool。页面跳转或引用失效后重新获取目录。',
            'WebMCP 在 Chrome 中仍是实验功能，需要站点或浏览器启用。浏览器只能列出工具时，Mearl 返回 discovery-only 状态。没有可调用工具时，可继续使用前面的快照工作流。',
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
      lead: 'Reproduce the issue once and inspect the requests and logs from that attempt. Change one condition and repeat the same action to verify the result.',
      sections: [
        {
          id: 'devtools',
          title: 'Open the Mearl panel',
          text: 'On the page with the issue, open Chrome DevTools and select Mearl. Reproduce the issue, then check the request status, response body, and console errors.',
          links: [{ label: 'Chrome extension', page: 'extension' }],
        },
        {
          id: 'trace',
          title: 'Trace a single reproduction',
          text: 'Record a checkpoint on the target tab. Reproduce the issue, then substitute the returned cursor to inspect only the new requests and logs. Start with request metadata and read the response body when it matters.',
          command: diagnostics,
          screenshot: 'ordersResponse',
        },
        {
          id: 'change',
          title: 'Change one condition and verify',
          text: 'To test the empty state, mock an empty order list, refresh the page, and check that it shows zero orders. Use a request rule to test a redirect or header change. Available rules vary by connection.',
          screenshot: 'ordersMock',
          links: [
            {
              label: 'Request diagnostics guide',
              path: 'packages/client/guides/api-request-debugging.md',
              shared: true,
            },
            { label: 'Replay with browser sign-in', page: 'authenticated-requests' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '排查网页问题',
      lead: '先复现一次问题，查看这次操作产生的请求和日志。再改变一个条件，重做同样的操作，核对页面结果。',
      sections: [
        {
          id: 'devtools',
          title: '打开 Mearl 调试面板',
          text: '在出现问题的网页打开 Chrome DevTools，选择 Mearl。复现问题后，检查请求状态、响应正文和控制台错误。',
          links: [{ label: 'Chrome 扩展', page: 'extension' }],
        },
        {
          id: 'trace',
          title: '只看这次复现的数据',
          text: '先在目标标签页记录一个检查点，再复现问题。把返回的 cursor 填入查询，只读取本次新增的请求和日志。先看请求元信息，定位到具体请求后再读正文。',
          command: diagnostics,
          screenshot: 'ordersResponse',
        },
        {
          id: 'change',
          title: '改变一个条件，核对结果',
          text: '要检查没有订单时页面如何显示，可以用 Mock 让订单接口返回空列表，再刷新页面，确认订单数变为 0。要测试重定向或请求头变化，则使用请求规则。可用规则取决于连接方式。',
          screenshot: 'ordersMock',
          links: [
            {
              label: '请求诊断指南',
              path: 'packages/client/guides/api-request-debugging.md',
              shared: true,
            },
            { label: '带浏览器登录态重放请求', page: 'authenticated-requests' },
          ],
        },
      ],
    },
  },
  'authenticated-requests': {
    en: {
      title: 'Send authenticated requests',
      lead: 'Replay an HTTP request using the cookies from a browser you have already signed in to.',
      sections: [
        {
          id: 'replay',
          title: 'Choose the signed-in browser',
          text: 'Open or sign in to the site in the target browser. Use browser_list to get its browserId, then replace the sample URL with a known endpoint. Mearl sends a GET request with matching browser cookies by default. The result includes the HTTP status, body, and attached cookie count.',
          command: signedRequest,
        },
        {
          id: 'permission',
          title: 'Handle permissions and expired sessions',
          text: 'If the host asks for domain access, grant access in Chrome before retrying. In extension mode, Mearl attaches the matching cookies inside the extension. Check for a login page, expired session, or unexpected browser if the response differs from what you saw in the original tab.',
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
          title: 'Choose the right request path',
          text: 'Use send_request when you know the HTTP endpoint. Inspect requests in DevTools or get_requests when you first need to learn what the page sends. For protocol-specific or managed authentication, use the installed capability’s command and its authorization flow.',
          links: [
            { label: 'Inspect and replay requests', page: 'web-debugging' },
            { label: 'Run a site adapter', page: 'bb-browser' },
          ],
        },
        {
          id: 'verify-result',
          title: 'Verify a report request before reusing it',
          text: 'For a recurring report, start with a read-only request you have observed in a successful page session.',
          steps: [
            'Apply a known date filter in the page and identify the request that loads the report.',
            'Reproduce the request with the same filter and the same browser profile. Check the response body and compare the rows with the page.',
            'Keep the date range as an input when packaging the call into a Skill. Check the response format as well as the status, since an expired session can return a login page.',
          ],
          links: [{ label: 'Package a reusable workflow', page: 'skill-plugins' }],
        },
      ],
    },
    'zh-CN': {
      title: '发送带登录态的请求',
      lead: '用浏览器里已有的登录 Cookie 重放 HTTP 请求。',
      sections: [
        {
          id: 'replay',
          title: '选择已登录的浏览器',
          text: '先在目标浏览器打开站点并登录，通过 browser_list 取得 browserId，再把示例 URL 替换为已知接口。Mearl 默认发送 GET 请求并附带匹配的浏览器 Cookie。结果包含 HTTP 状态、响应正文和附带的 Cookie 数量。',
          command: signedRequest,
        },
        {
          id: 'permission',
          title: '处理域名授权和登录过期问题',
          text: '如果宿主要求域名权限，在 Chrome 中授权后再重试。使用扩展连接时，匹配的 Cookie 在扩展内附加。如果响应和原标签页不同，检查是否返回登录页、会话已失效，或选错了浏览器。',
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
          title: '选择发送请求的方式',
          text: '如果已知 HTTP 接口，直接用 send_request。要先了解网页发出了哪些请求，可以用 DevTools 或 get_requests 查看。涉及特定协议或托管身份时，请使用对应能力包提供的命令，并按提示完成授权。',
          links: [
            { label: '检查与重放请求', page: 'web-debugging' },
            { label: '运行站点适配器', page: 'bb-browser' },
          ],
        },
        {
          id: 'verify-result',
          title: '先验证报表请求，再复用',
          text: '如果要定期读取报表，先从页面实际成功发出的一条只读请求开始。',
          steps: [
            '在页面上选择一个已知的日期范围，找到加载报表数据的请求。',
            '沿用同一个浏览器配置和日期范围重放请求，检查响应正文，对比返回的数据与页面。',
            '封装成 Skill 时，把日期范围留作输入。除了状态码，也要检查响应格式，避免把会话过期后返回的登录页当成报表。',
          ],
          links: [{ label: '封装可复用的流程', page: 'skill-plugins' }],
        },
      ],
    },
  },
  emulation: {
    en: {
      title: 'Device emulation and App Profiles',
      lead: 'Choose the environment that matches what you need to verify.',
      routes: [
        {
          id: 'device',
          title: 'Mobile website',
          text: 'Apply a device preset to a web page to check layout, touch, and viewport size.',
        },
        {
          id: 'app',
          title: 'App WebView',
          text: 'Use an installed App Profile to test a page that depends on an App’s User-Agent, JSBridge, or WebView behavior.',
        },
      ],
      sections: [
        {
          id: 'device',
          title: 'Test a mobile viewport',
          text: 'Pick a device preset for viewport size, device pixel ratio, user agent, and touch. Replace the sample tabId with your target. Use the Device Shell when you need system bars and a framed WebView. Set a time-zone override separately with set_timezone.',
          command: emulate,
          screenshot: 'phoneEmulation',
        },
        {
          id: 'app',
          title: 'Use an App Profile for WebView testing',
          text: 'App Profiles define user agent, JSBridge behavior, and WebView settings. Query the target browser’s Profile catalog for available IDs and options. Bridge responses simulate page-visible behavior. Native sign-in or payments depend on separately available capabilities.',
          command: findProfiles,
          steps: [
            'Open the page you want to test in a regular browser and capture its layout and available actions.',
            'Select an installed Profile, reload the page, and check the behavior that depends on the User-Agent or JSBridge.',
            'An Agent can use set_app_profile with the ID returned by get_capabilities.',
          ],
          links: [{ label: 'Install a Profile', path: 'packages/setup/README.md' }],
        },
        {
          id: 'verify',
          title: 'Apply before navigation when it matters',
          text: 'Pass emulation or appProfile to tab_open when a new page must see the environment on its first load. For an existing tab, apply the corresponding setting and use the response to verify the viewport and profile. Clear the setting explicitly when you want to restore the tab.',
          steps: [
            'For a mobile checkout layout, run the same steps at desktop size and at the target device preset. Capture the point where the layout changes.',
            'If the difference only appears inside an App, load its installed profile before navigation. Check the User-Agent or JSBridge behavior the page uses to choose its layout.',
            'Repeat the same steps after the fix and compare the screenshots and request results.',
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
          title: 'Create an App Profile',
          text: 'Use the mearl-profile-creator Skill to build or update emulation for an App WebView. Give your agent an existing definition, a client behavior sample, or the relevant documentation, plus the behavior your H5 page needs.',
          steps: [
            'Define the User-Agent and version. Add a page runtime to implement JSBridge callbacks or container interactions when needed.',
            'List the Profile under contributions.appProfiles in bundle.json. Add an App ID mapping if a Preset will select it.',
            'Install the Profile in a test browser, find its ID with mearl get_capabilities, and open a fresh tab with the profile enabled to verify first-load behavior.',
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
      lead: '先选要验证的环境，再按对应步骤操作。',
      routes: [
        {
          id: 'device',
          title: '移动网页',
          text: '给网页套用设备预设，检查移动端布局、触摸和视口大小。',
        },
        {
          id: 'app',
          title: 'App WebView',
          text: '用已安装的 App Profile 验证依赖客户端 User-Agent、JSBridge 或 WebView 行为的网页。',
        },
      ],
      sections: [
        {
          id: 'device',
          title: '测试移动端视口',
          text: '通过设备预设设置视口、DPR、User-Agent 和触摸。把示例中的 tabId 替换成目标页。需要系统栏和 WebView 外壳时启用设备外壳。时区可通过 set_timezone 单独设置。',
          command: emulate,
          screenshot: 'phoneEmulation',
        },
        {
          id: 'app',
          title: '用 Profile 开启 App 端模拟',
          text: 'Profile 定义 User-Agent、JSBridge 行为和 WebView 容器设置。查询目标浏览器的 Profile 列表，确认可用 ID 和设置。桥接回包模拟网页能感知的行为，真实原生登录或支付依赖另行可用的能力。',
          command: findProfiles,
          steps: [
            '在普通浏览器中打开待验证的网页，记录布局和可用操作。',
            '选择已安装的 Profile，刷新页面，检查依赖 User-Agent 或 JSBridge 的行为。',
            'Agent 可通过 get_capabilities 获取 Profile ID，再用 set_app_profile 应用。',
          ],
          links: [{ label: '安装 Profile', path: 'packages/setup/README.md' }],
        },
        {
          id: 'verify',
          title: '在页面加载前设置模拟环境',
          text: '要让模拟环境在页面首次加载时就生效，请在 tab_open 中传入 emulation 或 appProfile。对已打开的标签页，可以直接应用设置，再根据返回结果核对视口和 App Profile。要恢复原来的环境，请清除模拟配置。',
          steps: [
            '验收移动端结算页时，分别在桌面视口和目标设备预设下走同一套步骤，截图记录布局出现差异的位置。',
            '如果问题只在 App 里出现，在导航前开启对应的端模拟，检查页面用来判断环境的 User-Agent 或 JSBridge 行为。',
            '修复后跑同一套步骤，对照截图和请求结果。',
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
          title: '创建 App Profile',
          text: '使用 mearl-profile-creator Skill 新建或更新 App WebView 端模拟。提供已有配置、客户端行为样本或相关文档，并说明 H5 页面依赖哪些行为。',
          steps: [
            '定义 User-Agent 和版本。需要实现 JSBridge 回调或容器交互时，添加页面运行时。',
            '在 bundle.json 的 contributions.appProfiles 中列出 Profile。由 Preset 选择实现时，添加 App ID 映射。',
            '在测试浏览器安装 Profile，用 mearl get_capabilities 查询 ID，再应用该 Profile 打开新标签页，验证首屏行为。',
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
      lead: 'Install official Mearl Providers to automate native desktop apps and control phone browsers, App WebViews, and mobile native interfaces with the same workflow.',
      routes: [
        {
          id: 'desktop',
          title: 'Desktop apps',
          text: 'Launch or attach to native macOS, Windows, and Linux apps, read window structure, and interact with controls.',
        },
        {
          id: 'mobile',
          title: 'Phones & simulators',
          text: 'Debug Android Chrome, iOS Safari, and App WebViews, and automate Android / iOS native interfaces.',
        },
      ],
      sections: [
        {
          id: 'desktop',
          title: 'Control native desktop apps',
          text: [
            'Install @mearl/provider-desktop (requires Mearl 3.5.0 or later) to control native macOS, Windows, and Linux apps without the Chrome extension. Each app instance gets a browserId, and each accessible window gets a tabId.',
            'Snapshots read the macOS accessibility tree, Windows UI Automation tree, or Linux AT-SPI tree so agents can click, type, scroll, wait, and capture screenshots through standard Mearl actions.',
          ],
          items: [
            'macOS 14+: grant Accessibility permission to the host running the Provider (and Screen Recording for screenshots). Select apps by bundle ID (for example, com.apple.calculator) or pid:<number>.',
            'Windows: run Mearl on the signed-in user’s interactive desktop and identify apps by executable name or local absolute path.',
            'Linux: start Mearl from the user’s graphical session with Python 3.9+, PyGObject, and AT-SPI installed. Use a .desktop ID, executable name, path, or pid:<number>.',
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
          title: 'Debug phone browsers and control mobile apps',
          text: [
            'Install @mearl/provider-mobile (requires Mearl 3.5.0 or later) to work with connected Android devices, iPhones, and macOS iOS Simulators without the Chrome extension. Detaching keeps the app, browser, and tabs open.',
            'Web debugging targets reuse the phone’s existing signed-in state and support snapshots, actions, screenshots, network requests, console logs, cookies, mocks, and header rules. Native targets read the device accessibility tree and support control refs, touch coordinates, typing, scrolling, and screenshots.',
          ],
          items: [
            'Android: install Android SDK Platform-Tools (adb) and enable USB debugging or wireless debugging. Supports Chrome, inspectable App WebViews, and native screens/apps.',
            'iOS: trust the computer over USB and enable Safari Web Inspector for web pages or inspectable WebViews. Native device control uses USB on macOS with iOS 27+ and Developer Mode enabled; iOS 17+ simulators on macOS use Xcode Web Inspector and XCTest.',
            'In the example below, replace <deviceId> with an available device from browser_list, or pass nativeApp: true to attach to a native screen or app.',
          ],
          command: `${mobileSetup}\n\n# Attach to native iOS interface (use platform: "android" for Android)\n${mobileNativeSetup}`,
          links: [
            {
              label: 'Mobile Provider docs',
              url: 'https://github.com/mearlhq/provider-mobile',
            },
            { label: 'Need viewport emulation instead?', page: 'emulation' },
          ],
        },
        {
          id: 'workflow',
          title: 'Use the same actions across targets',
          text: 'Once an instance is launched or attached, pass its browserId and tabId to the same CLI, SDK, or MCP commands used for browsers. Run mearl <providerId> --help for Provider-specific setup options and mearl get_capabilities to inspect the actions supported by a target.',
          items: [
            'Check platform support and verification status in each Provider’s README before relying on a specific OS or transport path.',
            'For Electron apps, attach through CDP to work with renderer web pages, or use Desktop App Provider when you need native menus and window controls.',
            'Other official Providers follow the same installation pattern, including @mearl/provider-firefox and @mearl/provider-ego.',
          ],
          command: providerCapabilities,
          links: [
            { label: 'Connections & sessions', page: 'browsers' },
            { label: 'Page automation', page: 'browser-automation' },
            { label: 'Develop custom Providers', page: 'reference/providers' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '控制桌面 App 与手机',
      lead: '安装对应的官方 Provider 后，就能用同一套 Mearl 命令操作桌面和手机上的原生应用，也能调试手机浏览器和 App WebView。',
      routes: [
        {
          id: 'desktop',
          title: '桌面原生 App',
          text: '启动或接入 macOS、Windows 和 Linux 原生 App，读取窗口结构并操作原生控件。',
        },
        {
          id: 'mobile',
          title: '手机与模拟器',
          text: '调试 Android Chrome、iOS Safari 和 App WebView，并操作 Android / iOS 原生界面。',
        },
      ],
      sections: [
        {
          id: 'desktop',
          title: '操作桌面原生 App',
          text: [
            '安装 @mearl/provider-desktop（需要 Mearl 3.5.0 或更新版本）后，无需 Chrome 扩展即可控制 macOS、Windows 和 Linux 原生 App。每个 App 实例对应一个 browserId，每个可访问的窗口对应一个 tabId。',
            '快照读取 macOS 无障碍树、Windows UI Automation 树或 Linux AT-SPI 树，Agent 可沿用标准的 page_snapshot、page_click、page_type、page_scroll、page_wait 和 page_screenshot 完成操作。',
          ],
          items: [
            'macOS 14+：为运行 Provider 的宿主授予「辅助功能」权限（截图与预览还需「屏幕录制」权限）。通过 Bundle ID（如 com.apple.calculator）或 pid:<数字> 指定 App。',
            'Windows：在当前登录用户的交互式桌面运行 Mearl，通过 exe 名称或本地绝对路径接入 App。',
            'Linux：在图形会话中启动 Mearl，并安装系统 Python 3.9+、PyGObject 和 AT-SPI。支持 .desktop ID、可执行文件名、绝对路径或 pid:<数字>。',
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
          title: '调试手机网页，操作原生应用',
          text: [
            '安装 @mearl/provider-mobile（需要 Mearl 3.5.0 或更新版本）后，无需浏览器扩展即可接入 Android 设备、iPhone 或 macOS 上的 iOS 模拟器。断开连接后，原有的 App、浏览器和标签页都会保留。',
            '手机网页调试沿用手机原有登录态，支持页面快照、操作、截图、网络请求、控制台日志、Cookie、Mock 与请求头规则；原生模式读取设备无障碍树，支持控件引用、坐标触摸、输入、滚动和截图。',
          ],
          items: [
            'Android：安装 Android SDK Platform-Tools（adb），开启 USB 调试或无线调试。支持 Chrome、开启调试的 App WebView 以及原生屏幕与 App。',
            'iOS：USB 信任电脑并开启 Safari「Web 检查器」即可调试网页或可检查的 App WebView；原生真机控制需在 macOS 上通过 USB 连接已开启开发者模式的 iOS 27+ 设备，macOS 上的 iOS 17+ 模拟器基于 Xcode Web Inspector 与 XCTest 运行。',
            '将示例中的 <deviceId> 替换为 browser_list 返回的可用设备，或传入 nativeApp: true 接入原生界面与 App。',
          ],
          command: `${mobileSetup}\n\n# 接入 iOS 原生界面（Android 将 platform 改为 "android"）\n${mobileNativeSetup}`,
          links: [
            {
              label: 'Mobile Provider 文档',
              url: 'https://github.com/mearlhq/provider-mobile',
            },
            { label: '只需在浏览器内模拟视口？', page: 'emulation' },
          ],
        },
        {
          id: 'workflow',
          title: '跨端复用同一套命令',
          text: '启动或接入目标后，沿用相同的 browserId 和 tabId 调用 CLI、SDK 或 MCP 动作。安装后可运行 mearl <providerId> --help 查看设备准备和参数说明，用 mearl get_capabilities 查询目标实际支持的动作。',
          items: [
            '要了解哪些系统和连接方式已通过验证、有哪些限制，请查阅对应 Provider 仓库的 README。',
            '调试 Electron 应用中的网页时，通过 CDP 连接。要操作原生菜单或窗口控件，请使用桌面应用 Provider（@mearl/provider-desktop）。',
            '其他官方 Provider 同样通过 setup provider install 安装，例如 @mearl/provider-firefox 和 @mearl/provider-ego。',
          ],
          command: providerCapabilities,
          links: [
            { label: '浏览器连接与会话', page: 'browsers' },
            { label: '网页自动化', page: 'browser-automation' },
            { label: '开发自定义 Provider', page: 'reference/providers' },
          ],
        },
      ],
    },
  },
  'ego-lite': {
    en: {
      title: 'Use Mearl with EgoLite',
      lead: 'Bind a Mearl task session to an Ego Space and use either the native page route or a matching Mearl extension.',
      sections: [
        {
          id: 'setup',
          title: 'Install the independent Provider',
          text: 'Install the Ego Provider with Mearl setup. The session workflow requires Node.js 22.23.4+, support for Provider task sessions on both the Mearl host and the Provider, and an executable ego-browser. Start Ego Lite before listing browsers. With older versions, use browser_manage launch and the resulting browser ID for direct Space control.',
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
          title: 'Keep the extension optional',
          text: 'Space lifecycle uses the native Ego route. Mearl prefers the extension for supported page actions when Agent service is enabled and the extension can match the native page. Otherwise it selects the Provider page route.',
          items: [
            'You can explicitly enable or disable Agent access in extension settings. This preference stays local to the browser profile and does not sync to other browsers.',
            'The selected page route appears in session.task.pageTransport. A disconnected extension ends page dispatch on that route. Inspect the page state before reattaching.',
          ],
        },
        {
          id: 'identify',
          title: 'Use one Space per task',
          text: 'Create a session with providerOptions.name or attach an existing Agent Space with providerOptions.spaceId. Reuse the returned sessionId and tabId.',
        },
        {
          id: 'control',
          title: 'Keep control in Ego',
          text: 'Use session_manage with the session ID for handoff, resume and end. Resume after the user explicitly returns control. The end operation closes session-created pages by default. Pass numeric tab IDs from tab_list in keepTabIds to retain results.',
          command: `mearl session_manage --session '<sessionId>' --payload '{"operation":"handoff"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"resume"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"end","keepTabIds":[1,2]}'`,
        },
        {
          id: 'emulation',
          title: 'Device shells, WebViews and App services',
          text: 'Configure device and App emulation independently through set_device_emulation and set_app_profile. Enable deviceShell to use a device shell and root WebView. The shared native page host supplies installed App protocol and authorization services; real authorization requires user approval, and takeover cancels pending authorization. Retained pages depend on their page route for emulation and host services. Use get_capabilities to check available operations.',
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
      lead: '将 Mearl 会话绑定到 Ego Space，并通过匹配到同一页面的扩展或 Ego 原生通道执行页面操作。',
      sections: [
        {
          id: 'setup',
          title: '安装独立 Provider',
          text: '通过 Mearl setup 安装 Ego Provider。会话流程需要 Node.js 22.23.4+、可执行的 ego-browser，以及均支持 Provider 任务会话的 Mearl 宿主和 Provider。启动 Ego Lite 后列出浏览器。旧版可用 browser_manage launch，并用返回的浏览器 ID 操作 Space。',
          command: egoSetup,
          links: [
            { label: 'Provider 源码与构建说明', url: 'https://github.com/mearlhq/provider-ego' },
          ],
        },
        {
          id: 'extension-agent',
          title: '按需使用扩展',
          text: 'Space 生命周期由 Ego 原生通道管理。扩展已启用 Agent 服务并能匹配同一物理页面时，Mearl 优先通过扩展执行受支持的页面操作。其他情况选择 Provider 页面通道。',
          items: [
            '可在扩展设置中明确开启或关闭 Agent 接入。偏好仅保存在当前浏览器配置中，不同步到其他浏览器。',
            'session.task.pageTransport 显示会话选定的页面通道。扩展断开后该通道停止派发操作，重新关联前先核对页面状态。',
          ],
        },
        {
          id: 'identify',
          title: '一个任务对应一个 Space',
          text: '通过 providerOptions.name 创建会话，或用 providerOptions.spaceId 关联已有 Agent Space。后续复用返回的 sessionId 和页面 tabId。',
        },
        {
          id: 'control',
          title: '由 Ego 统一控制权',
          text: '通过 session_manage 和会话 ID 交接、恢复及结束任务。仅在用户明确交还后恢复。end 默认关闭本次会话新建的页面，用 keepTabIds 和 tab_list 返回的数字 ID 保留结果页。',
          command: `mearl session_manage --session '<sessionId>' --payload '{"operation":"handoff"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"resume"}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"end","keepTabIds":[1,2]}'`,
        },
        {
          id: 'emulation',
          title: '设备外壳、WebView 与 App 服务',
          text: '通过 set_device_emulation 和 set_app_profile 分别配置设备模拟与 App Profile，启用 deviceShell 可使用设备外壳和根 WebView。共享原生页面宿主提供已安装 App 的协议和授权服务；真实授权仍需用户批准，接管会取消待授权会话。保留页面的模拟和宿主服务依赖会话选定的页面通道，可用 get_capabilities 检查支持的操作。',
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
      lead: 'Define a Skill, register its commands, and use Mearl Skill Creator to build and verify a reusable workflow.',
      sections: [
        {
          id: 'choose',
          title: 'Skill and plugin structure',
          text: 'A guidance Skill describes when and how an agent should use existing tools. Add a plugin when the Skill needs its own executable commands or Toolbox interface.',
          items: [
            'SKILL.md declares the name and description and explains when to use the Skill, its inputs and outputs, and how to verify the result.',
            'Use scripts/main.mjs or scripts/main.py as the plugin entry point. The entry point exposes register(app), which declares commands through app.command().',
            'Keep registration and help free of browser calls and business operations. Put those operations in command handlers with inputs and results that can be represented as JSON.',
            'For a Toolbox interface, declare toolbox metadata and bundle its resources with the Skill. Share the business logic between the Toolbox and command handlers.',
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
          id: 'reuse-workflow',
          title: 'Build a Skill with Mearl Skill Creator',
          text: 'Install Mearl Skill Creator in an agent that can use Mearl. Give it the website, the task, and the expected result. To update a Skill, give it the existing Skill path and the behavior you want to change.',
          command: skillCreatorInstall,
          steps: [
            'Describe the task. For example, use mearl-skill-creator to build a report-export Skill for https://example.com/reports that accepts a date range and returns a CSV.',
            'Have the agent verify the workflow in the intended browser. Use an API for steps that can run through a verified endpoint and browser actions for steps that depend on the page.',
            'Review the generated SKILL.md and any plugin code. Check that the workflow documents authentication, its inputs and outputs, and how to confirm success.',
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
          id: 'plugin-architecture',
          title: 'How a Skill command runs',
          text: 'The Toolbox and agent tools can share the same business operation. The plugin defines its inputs and results, and can call Mearl browser actions when the task needs the current page or sign-in.',
          flow: {
            caption: 'Execution path for a registered Skill command',
            nodes: [
              {
                title: 'CLI / SDK / MCP or Toolbox',
                text: 'Send the command name and its inputs.',
              },
              {
                title: 'Plugin service',
                text: 'Resolve the installed command and start its task.',
              },
              {
                title: 'Isolated worker',
                text: 'Run the command. Call browser actions as needed.',
              },
              { title: 'Caller', text: 'Receive the result, such as a list or export file.' },
            ],
          },
          links: [{ label: 'Plugin host capabilities', path: 'docs/plugin-runtime.md' }],
        },
        {
          id: 'install',
          title: 'Register and verify a local plugin',
          text: 'Register the generated Skill directory and check the CLI help. Substitute your actual directory and registered plugin name for the example values. Verify the inputs and results on the intended browser, then use the same registered name with SDK invokePlugin or MCP plugin_invoke.',
          command: registerReportPlugin,
          links: [
            { label: 'CLI and TypeScript SDK', page: 'reference/cli-sdk' },
            { label: 'MCP', page: 'reference/mcp' },
          ],
        },
        {
          id: 'distribute',
          title: 'Distribute a Skill',
          text: 'Publish the complete skills/<name> directory with its SKILL.md, scripts, and bundled assets. A standard Skills manager can discover the directory. For a Skill that includes a Mearl plugin, use setup plugin install to install the Skill and register its commands together. Use a Preset to distribute Skills, Providers, Profiles, and integrations together.',
          links: [
            { label: 'Release guide', path: 'docs/releases.md' },
            { label: 'Preset reference', page: 'reference/presets' },
          ],
        },
      ],
    },
    'zh-CN': {
      title: '开发 Mearl Skill 插件',
      lead: '了解 Skill 的结构和插件命令规范，用 Mearl Skill Creator 创建并验证可复用的流程。',
      sections: [
        {
          id: 'choose',
          title: 'Skill 与插件的结构',
          text: '指引型 Skill 告诉 Agent 何时、如何调用已有工具。需要提供自己的可执行命令或工具箱界面时，可以为 Skill 添加插件。',
          items: [
            'SKILL.md 声明名称和描述，说明适用场景、输入输出和结果验证方式。',
            '用 scripts/main.mjs 或 scripts/main.py 作为插件入口。入口提供 register(app)，通过 app.command() 声明命令。',
            '注册和查看帮助时保持无副作用。浏览器调用和业务操作放在命令处理函数中，入参和返回值应能用 JSON 表示。',
            '需要工具箱界面时，声明 toolbox 并随 Skill 打包资源。工具箱与命令处理函数复用业务逻辑。',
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
          id: 'reuse-workflow',
          title: '用 Mearl Skill Creator 创建 Skill',
          text: '在已接入 Mearl 的 Agent 中安装 Creator。新建时提供网站、目标操作和预期结果。改造时提供现有 Skill 的路径和希望调整的行为。',
          command: skillCreatorInstall,
          steps: [
            '说清任务。例如，用 mearl-skill-creator 把 https://example.com/reports 的报表导出做成 report-export Skill，输入日期范围，返回 CSV。',
            '让 Agent 在目标浏览器中验证流程。能通过已验证的接口完成的步骤可直接调用接口，依赖页面的步骤使用浏览器操作。',
            '检查生成的 SKILL.md 和插件代码，确认登录要求、输入输出及成功判定都已写清楚。',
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
          id: 'plugin-architecture',
          title: '一条 Skill 命令怎样执行',
          text: '工具箱和 Agent 可以复用同一项业务操作。插件定义输入和结果，任务需要使用当前网页或登录态时，可以调用 Mearl 的浏览器动作。',
          flow: {
            caption: '已注册 Skill 命令的执行路径',
            nodes: [
              { title: 'CLI / SDK / MCP 或工具箱', text: '提交命令名和输入参数。' },
              { title: '插件服务', text: '找到已安装的命令，启动任务。' },
              { title: '隔离 Worker', text: '执行业务逻辑，按需调用浏览器动作。' },
              { title: '调用方', text: '收到列表、导出文件等结果。' },
            ],
          },
          links: [{ label: '插件宿主能力', path: 'docs/plugin-runtime.md' }],
        },
        {
          id: 'install',
          title: '注册并验证本地插件',
          text: '注册生成的 Skill 目录，再查看 CLI 帮助。将示例替换为实际目录和注册名，在目标浏览器验证入参和结果。SDK 的 invokePlugin 与 MCP 的 plugin_invoke 使用同一个注册名。',
          command: registerReportPlugin,
          links: [
            { label: 'CLI 与 TypeScript SDK', page: 'reference/cli-sdk' },
            { label: 'MCP', page: 'reference/mcp' },
          ],
        },
        {
          id: 'distribute',
          title: '分发 Skill',
          text: '分发完整的 skills/<name> 目录，包含 SKILL.md、脚本和打包后的资源。标准 Skills 工具可以发现该目录。带 Mearl 插件的 Skill 用 setup plugin install 一次完成安装和命令注册。要一起分发 Skills、Providers、Profile 和集成，可以用 Preset 组合安装。',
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
      lead: 'Reuse community or private bb-browser site scripts in a Mearl-connected browser, including the page’s existing sign-in state.',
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
          text: 'Run this command if you need to download the community catalog or refresh your local copy.',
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
      lead: '在 Mearl 连接的浏览器里复用社区或私有 bb-browser 站点脚本，并使用该页面已有的登录态。',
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
          text: '需要下载社区适配器目录，或更新本地目录时，运行以下命令。',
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
};

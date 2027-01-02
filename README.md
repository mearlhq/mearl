<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://img.alicdn.com/imgextra/i1/O1CN01rvikM9zdiUC2R3ey_!!6000000001909-49-tps-1200-400.webp" />
  <img src="https://img.alicdn.com/imgextra/i4/O1CN01J5327WEZzqL2R3ey_!!6000000007207-49-tps-1200-400.webp" width="480" alt="" />
</picture>

<h1>Mearl</h1>

<p><strong>跨网页、桌面与手机，让 AI Agent 实景验证。</strong></p>

<p>
  <a href="https://mearlhq.github.io/mearl/">产品官网</a> ·
  <a href="https://mearlhq.github.io/mearl/installation.html">安装指南</a> ·
  <a href="https://github.com/mearlhq/mearl/releases">GitHub Releases</a> ·
  <a href="SECURITY.md">安全策略</a>
</p>

<p>
  <a href="https://www.npmjs.com/package/@mearl/client"><img src="https://img.shields.io/npm/v/@mearl/client?label=npm&color=2563eb" alt="npm version" /></a>
  <a href="https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm"><img src="https://img.shields.io/chrome-web-store/v/aoehhjnofngknnjefamjbplchbolghkm?label=Chrome%20Web%20Store&color=2563eb" alt="Chrome Web Store" /></a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/cdobjbmmjoldanaaiakhoploddppmcoe"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fcdobjbmmjoldanaaiakhoploddppmcoe&query=%24.version&prefix=v&label=Edge%20Web%20Store&color=2563eb" alt="Edge Web Store" /></a>
  <br />
  <a href="https://skillhub.cn/skills?keyword=mearl&sortBy=stars"><img src="https://img.shields.io/badge/WorkBuddy-Install%20Skills-2563eb" alt="Install Skills in WorkBuddy" /></a>
  <a href="https://clawhub.ai/u/f-loat"><img src="https://img.shields.io/badge/ClawHub-Install%20Skills-2563eb" alt="Install Skills on ClawHub" /></a>
  <a href="https://glama.ai/mcp/servers/mearlhq/mearl"><img src="https://glama.ai/mcp/servers/mearlhq/mearl/badges/score.svg" alt="Glama MCP Score" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mearlhq/mearl?color=64748b" alt="Apache-2.0 License" /></a>
</p>

<p>
  <b>简体中文</b> ·
  <a href="README.en.md">English</a>
</p>

</div>

直接复用你日常已登录的 Chrome / Edge，无需另下浏览器；一套 CLI / Skill / MCP 即可覆盖网页操作、网络抓包与实时 Mock，并按需扩展到桌面原生 App 与手机真机。

支持 **Claude Code、Codex、Antigravity、WorkBuddy** 等任意 Agent；默认全本地通信（本机 IPC + Native Messaging），数据不经第三方中转，随时可暂停由人工接管。

https://github.com/user-attachments/assets/c3f60657-70c8-45f6-b05e-ade62020d583

## 可以做什么

- **操作网页**：基于元素编号快照（`@e1`、`@e2`）点击、填表、上传下载文件与截图，支持静默后台交互、人工接管与 Chrome WebMCP 工具。
- **调试与实时 Mock**：用检查点只抓本次复现的新增请求与控制台报错，原地 Mock 接口响应以验证空态和异常分支。
- **免开页无感直调接口**：无需打开或切换标签页、不抢焦点，直接复用浏览器 Cookie 发送 HTTP 请求或重放已捕获请求，毫秒级响应。
- **移动端与端内模拟**：一键切换视口、触摸、User-Agent 与时区，或通过 [App Profile](packages/app-profiles/README.md) 在桌面端模拟 App WebView 与 JSBridge（[开发 Profile](skills/mearl-profile-creator/SKILL.md)）。
- **控制桌面 App 与手机**：按需安装官方 Provider，免扩展操作 macOS / Windows / Linux 原生应用，以及 Android / iOS 真机与模拟器。
- **低上下文复用流程**：优先将抓到的接口与重复流程沉淀为免开页、可带工具箱界面的 [Skill](skills/README.md)（支持 CLI、`mearl run`、TS SDK 与可选 MCP），也兼容 OpenCLI 与 bb-browser 现成站点适配器。

## 开始使用

### 1. 接入你的 Agent

Claude Code / Codex / Antigravity 等（需 Node.js ≥ 20.18.0）：

```bash
npx @mearl/setup
```

- **MCP 客户端**：运行 `npx @mearl/setup --mcp` 并重启客户端，见 [MCP 文档](packages/mcp-server/README.md)。
- **WorkBuddy**：在技能市场（[SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars)）搜索 `mearl` 安装，直接让 Agent 帮你完成配置，无需手动敲命令。

更多接入方式见 [安装指南](https://mearlhq.github.io/mearl/installation.html)。

### 2. 选择连接目标（扩展可选）

- **复用已登录浏览器**：安装 [Chrome 扩展](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm)（Chrome ≥ 120）或 [Edge 扩展](https://microsoftedge.microsoft.com/addons/detail/cdobjbmmjoldanaaiakhoploddppmcoe)。
- **免扩展接入**：直接通过 CDP 或官方 Provider 连接独立浏览器、桌面原生 App 与手机，见 [支持的目标与 Provider](#支持的目标与-provider)。

### 3. 验证连接并试一句

```bash
mearl check
mearl browser_list
```

在已接入 Mearl 的 Agent 中直接提问（连接多个目标时附上 `browserId`）：

- 「用 Mearl 打开当前后台页面，点击提交按钮，只抓这次新增的报错请求。」
- 「把列表接口临时 Mock 成空数组，刷新页面截一张空态图。」
- 「用 Mearl 在连接的手机上打开设置页并截一张图。」

## CLI 与 SDK

在终端用 `mearl run` 组合多步操作（多目标时加 `--browser <browserId>`）：

```bash
mearl run <<'JS'
const tab = await mearl.tabOpen({ url: 'https://example.com', reuse: 'prefer' });
console.log(await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' }));
JS
```

也可以复用浏览器登录态直接发 HTTP 请求，无需打开标签页（以给本仓库点 Star / 取消为例）：

```bash
# 点 Star
mearl send_request --payload '{"url":"https://github.com/mearlhq/mearl/star","method":"POST","headers":{"GitHub-Verified-Fetch":"true","X-Requested-With":"XMLHttpRequest"}}'
```

```bash
# 取消 Star
mearl send_request --payload '{"url":"https://github.com/mearlhq/mearl/unstar","method":"POST","headers":{"GitHub-Verified-Fetch":"true","X-Requested-With":"XMLHttpRequest"}}'
```

在项目中使用 TypeScript SDK：

```bash
npm install @mearl/client
```

```typescript
import * as mearl from '@mearl/client';

const tab = await mearl.tabOpen({ url: 'https://example.com' });
const page = await mearl.pageSnapshot({ tabId: tab.tabId });
console.log(page.snapshot);
```

用 `mearl guide` 查看工作流、`mearl <action> --help` 查看参数；完整动作、控制会话与脚本示例见 [CLI / SDK 文档](packages/client/README.md)。

## 工具箱与能力扩展

除核心 `mearl` 能力外，仓库还提供多款即装即用的 [Skills 与扩展工具箱](skills/README.md)（支持在 WorkBuddy [SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars) 直接安装）：

- **[AI 油猴 (`agent-monkey`)](skills/agent-monkey/SKILL.md)**：兼容 Tampermonkey 的用户脚本管理器，支持让 Agent 编写、调试页面脚本，并在工具箱中统一管理。
- **[设计走查 (`design-overlay`)](skills/design-overlay/SKILL.md)**：提供网页标尺、栅格、测距与吸管取色，并支持叠加设计稿做视口像素差异对比。
- **[沉浸式翻译 (`immersive-translate`)](skills/immersive-translate/SKILL.md)**：调用本机模型或浏览器翻译网页，边浏览边看双语对照。
- **[Web 终端 (`web-terminal`)](skills/web-terminal/SKILL.md)**：读取浏览器内嵌终端、发送控制键并获取脚本退出码。
- **扩展内置工具**：无需另装插件，直接支持大整数不失真的 JSON 自动美化与 Diff、URL 格式化和请求规则。
- **更多工具箱 Skill**：[格式转换](skills/format-converter/SKILL.md)（时间戳、Base64/URL/JWT、颜色、进制与哈希）、[记事本](skills/notes-memory/SKILL.md)（跨会话图文记忆）、[标签管理](skills/browser-tab-manager/SKILL.md)、[图片压缩](skills/tinypng-compress/SKILL.md)。

按需扩展 Mearl 能力：

| 扩展方式 | 用途 | 文档 |
| --- | --- | --- |
| Skill | 按需单装的功能扩展：为 Agent 提供操作指引，并可附带 CLI 命令和工具箱页面 | [Skills](skills/README.md) · [开发 Skill](skills/mearl-skill-creator/SKILL.md) |
| Provider | 按需单装的目标驱动：连接桌面 App、手机或其他浏览器平台，声明支持的动作与生命周期 | [Provider](packages/provider/README.md) · [开发 Provider](skills/mearl-provider-creator/SKILL.md) |
| Preset | 团队/企业的一键环境配置：整体托管底座能力与默认设置，并可按需勾选推荐的 Skills 与 Providers | [Preset](packages/preset/README.md) · [安装流程](docs/preset-installation.md) |

## 与常见工具的对比

以下按核心定位速览（完整对比见 [产品官网](https://mearlhq.github.io/mearl/#comparison)）：

| 能力维度 | Mearl | Playwright MCP | agent-browser | OpenCLI |
| --- | --- | --- | --- | --- |
| 复用已登录浏览器 | 扩展直连日常配置，或直连 CDP | 配套扩展或 `--cdp-endpoint` | `--cdp` / `--auto-connect` | 扩展复用当前 Chrome |
| Agent 接入 | CLI、Skill、`mearl run`、TS SDK、可选 MCP | MCP 为主 | 轻量 Rust CLI，可选 MCP | CLI、Skill 与预置站点适配器 |
| 网络调试与 Mock | 检查点抓包、实时响应 Mock、免标签页带 Cookie 发请求 | 日志抓包，Mock 需写路由脚本 | 轻量网络追踪 | 偏站点数据抓取与命令执行 |
| 桌面与手机真机 | 原生桌面 App + Android/iOS 真机、WebView 与实时投屏 | 浏览器 / Electron + 视口模拟 | 浏览器 + 视口 / iOS 模拟器 | 浏览器与 Electron |
| 人工接管与复用 | 会话暂停交接；可封装 Skill 与工具箱 | 偏生成 Playwright 测试代码 | 命令行脚本组合 | 站点适配器生态 |

## 支持的目标与 Provider

所有目标复用同一套 Mearl 命令，扩展之外的方式均不依赖浏览器扩展：

| 目标 | 接入方式 | 安装 / 入口 |
| --- | --- | --- |
| Chrome / Edge（复用登录态） | 浏览器扩展 | [Chrome 应用商店](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm) · [Edge 扩展商店](https://microsoftedge.microsoft.com/addons/detail/cdobjbmmjoldanaaiakhoploddppmcoe) |
| Chrome / Electron 渲染页 | CDP | 开启远程调试端口直接连接 |
| macOS / Windows / Linux 原生 App | [Desktop App Provider](https://github.com/mearlhq/provider-desktop) | `npx @mearl/setup provider install @mearl/provider-desktop` |
| Android / iOS 真机、模拟器、WebView 与投屏 | [Mobile Provider](https://github.com/mearlhq/provider-mobile) | `npx @mearl/setup provider install @mearl/provider-mobile`（USB / Wi-Fi，免 APK、Android 支持零 `adb` 无线） |
| Firefox（WebDriver BiDi） | [Firefox Provider](https://github.com/mearlhq/provider-firefox) | `npx @mearl/setup provider install @mearl/provider-firefox` |
| Ego Lite 浏览器与 Agent Space | [EgoLite Provider](https://github.com/mearlhq/provider-ego) | `npx @mearl/setup provider install @mearl/provider-ego` |
| 其他本地或远端浏览器 / 设备 | [外部 Provider](packages/provider/README.md) | 按统一协议接入 |

安装 Provider 后可运行 `mearl <providerId> --help` 查看准备步骤与参数。更多连接方式见 [CLI / SDK 文档](packages/client/README.md)。

## 源码开发

源码构建要求 **Node.js ≥ 22.23.4** 和 **pnpm 10.34.5**：

```bash
pnpm install --frozen-lockfile
pnpm build
```

扩展产物位于 `packages/extension/dist_chrome`，可作为已解压扩展加载；开发官网运行 `pnpm dev:website`，本地全局软链运行 `pnpm dev:link`。更多规范见 [开发规范](AGENTS.md) · [发布流程](docs/releases.md)。

<details>
<summary>仓库目录一览</summary>

| 目录 | 职责 |
| --- | --- |
| `packages/extension` | 浏览器扩展与交互界面 |
| `packages/client` · `packages/mcp-server` | CLI、SDK 与 MCP 接入 |
| `packages/native-host` · `packages/cloud` | 本机和远端连接 |
| `packages/browser-core` · `packages/app-profiles` | 浏览器动作、共享协议与环境模拟 |
| `packages/preset` · `packages/provider` | Preset、资源清单与 Provider 协议 |
| `packages/agent-runtime` · `packages/daemon-core` | 模型、任务和进程运行时 |
| `packages/setup` | 安装器 |
| `plugins/qoder` · `plugins/tracking` | 可选的 Qoder 集成与埋点解析 |
| `website` | 产品官网和安装指南 |
| `skills` | 可独立安装的 Skills、脚本与工具箱资源 |

</details>

## 许可证

[Apache-2.0](LICENSE)。第三方依赖和资源保留各自的许可证声明。

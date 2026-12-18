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
  <a href="https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm">Chrome 应用商店</a> ·
  <a href="https://github.com/mearlhq/mearl/releases">GitHub Releases</a> ·
  <a href="SECURITY.md">安全策略</a>
</p>

<p>
  <a href="https://www.npmjs.com/package/@mearl/client"><img src="https://img.shields.io/npm/v/@mearl/client?label=npm&color=2563eb" alt="npm version" /></a>
  <a href="https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm"><img src="https://img.shields.io/chrome-web-store/v/aoehhjnofngknnjefamjbplchbolghkm?label=Chrome%20Web%20Store&color=2563eb" alt="Chrome Web Store" /></a>
  <a href="skills/README.md#在-workbuddy-中安装"><img src="https://img.shields.io/badge/WorkBuddy-Install%20Skills-2563eb" alt="Install Skills in WorkBuddy" /></a>
  <a href="https://glama.ai/mcp/servers/mearlhq/mearl"><img src="https://glama.ai/mcp/servers/mearlhq/mearl/badges/score.svg" alt="Glama MCP Score" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mearlhq/mearl?color=64748b" alt="Apache-2.0 License" /></a>
</p>

<p>
  <b>简体中文</b> ·
  <a href="README.en.md">English</a>
</p>

</div>

从你日常已登录的 Chrome 起步——运行 `npx @mearl/setup` 即可通过 CLI、Skill 或可选 MCP 接入，无需额外下载浏览器。Agent 可直接复用现有标签页与登录态，操作页面、查看网络请求与控制台日志、原地 Mock 接口以验证空态和异常分支，或免开标签页直接带 Cookie 发送 HTTP 请求；重复的检查流程还能沉淀为 Skill 或工具箱。需要跨端实景验证时，按需安装官方 Provider，即可用同一套命令延伸到 macOS / Windows / Linux 桌面原生 App 与 iOS / Android 真机。

https://github.com/user-attachments/assets/c3f60657-70c8-45f6-b05e-ade62020d583

## 可以做什么

- **操作网页**。基于 `@eN` 交互快照点击、填表、上传下载文件与截图，动作自带主文档变化反馈；支持静默后台交互、人机接管，以及站点开放的 Chrome WebMCP 工具。
- **调试和验证网页**。用检查点只抓本次复现的新增请求、响应与控制台报错，并用实时 Mock 原地验证空状态或异常分支。
- **发送带登录态的请求**。无需打开或切换标签页，直接复用浏览器 Cookie 调用已知 HTTP 接口，或重放已捕获的请求。
- **模拟移动设备**。一键切换视口、设备外壳、触摸输入、User-Agent 和时区，或用 App Profile 在桌面端模拟 App WebView 与 JSBridge。
- **控制桌面 App 与手机**。按需安装官方 Provider，免扩展操作 macOS / Windows / Linux 原生 App，或通过 USB / Wi-Fi 无线连接 Android（免辅助 APK、支持零 `adb` Wi-Fi 直连）与 iOS 真机/模拟器，覆盖网页、WebView、原生界面与实时交互投屏。
- **低上下文接入与流程复用**。默认支持 CLI、Skill 与 `mearl run` 批量脚本，也提供 TypeScript SDK 与可选 MCP Server；重复任务可封装为带命令或工具箱界面的 Skill。

## 与常见工具的对比

以下对比基于各工具的核心定位与公开能力（完整对比与选型说明见 [产品官网](https://mearlhq.github.io/mearl/#comparison)）：

| 能力维度 | Mearl | Playwright MCP | agent-browser | OpenCLI |
| --- | --- | --- | --- | --- |
| 复用已登录浏览器 | Chrome 扩展直连当前配置，或直连 CDP | 配套扩展或 `--cdp-endpoint` | `--cdp` / `--auto-connect` 接现有浏览器 | Browser Bridge 扩展复用当前 Chrome |
| Agent 接入方式 | CLI、Skill、`mearl run` 脚本、TS SDK、MCP 可选 | MCP 为主，CLI / SDK 需单独集成 | 轻量 Rust CLI 与 `@eN` 快照，可选 MCP | CLI、Skill 与 170+ 预置站点适配器 |
| 网络诊断与实时 Mock | DevTools 面板、检查点抓包、实时响应 Mock | 可看日志与请求，Mock 需写路由脚本 | 轻量网络追踪，偏页面交互执行 | 偏站点数据抓取与命令化执行，非调试面板 |
| 免标签页带 Cookie 请求 | `send_request` 复用浏览器 Cookie 直发 HTTP | 需在测试脚本中构造请求上下文 | 以页面会话操作为主 | 站点适配器可封装接口，无通用抓包重放 |
| 桌面应用控制 | macOS / Windows / Linux 原生控件树（支持 macOS 后台按键） | 仅浏览器与 Electron 渲染页 | 仅浏览器 | 浏览器与 Electron 桌面应用 |
| 手机真机、模拟器与 WebView | Android / iOS 真机（USB / Wi-Fi，免 APK、Android 零 `adb` 无线）网页、WebView、原生界面、实时投屏与 App Profile | 视口模拟为主，Android WebView 实验性 | 视口模拟与 iOS Simulator Safari | 以桌面端浏览器为主 |
| 人工接管与流程沉淀 | 控制会话暂停交接；可封装 Skill、CLI 与工具箱 | 侧重生成 Playwright 测试代码 | 命令行脚本组合 | YAML / TypeScript 站点适配器生态 |

按场景选择：跨浏览器 E2E 测试套件适合 Playwright MCP；极致轻量 Rust CLI 与无头浏览适合 agent-browser；现成热门站点命令适配器适合 OpenCLI（Chrome 性能火焰图与内存堆分析可选 Chrome DevTools MCP，Python 自主网页循环可选 Browser Use）。使用 Ego Lite 等 AI 浏览器时并非互斥，可通过 `@mearl/provider-ego` 直接接入 Mearl。需要一套工作流同时覆盖已登录 Chrome、实时 Mock、原生桌面 App 与手机真机/模拟器时，Mearl 会更契合。

## 开始使用

### 1. 安装本机组件并配置 Agent

使用 Node.js 20.18.0 或更高版本运行安装器，按提示选择 CLI / Skill 等 Agent 接入方式：

```bash
npx @mearl/setup
```

使用 MCP 客户端时，运行 `npx @mearl/setup --mcp`，然后重启客户端。[安装指南](https://mearlhq.github.io/mearl/installation.html) · [MCP 文档](packages/mcp-server/README.md) · [Glama MCP](https://glama.ai/mcp/servers/mearlhq/mearl)

### 2. 选择接入目标（扩展可选）

- **复用日常 Chrome 登录态**：在目标 Chrome 配置中安装 [Mearl 扩展](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm)（需要 Chrome 120 或更高版本）。
- **免扩展接入**：如果不使用 Chrome 扩展，可直接通过下方的 CDP 或官方 Provider 接入独立浏览器、桌面原生 App 与手机。

### 3. 确认连接并运行首个任务

保持目标浏览器或 Provider 就绪，确认列表中出现目标实例：

```bash
mearl check
mearl browser_list
```

在已接入 Mearl 的 Agent 中试一句。连接多个浏览器时，附上目标 `browserId`。

> 用 Mearl 打开 <https://example.com>，告诉我页面标题，并截一张图。

### 更多接入方式：浏览器、桌面与手机

以下方式均复用同一套 Mearl 命令，不依赖 Chrome 扩展：

- **CDP**。接入已开启远程调试的 Chrome 或 Electron 渲染页面。
- **[Desktop App Provider](https://github.com/mearlhq/provider-desktop)**。用 `npx @mearl/setup provider install @mearl/provider-desktop` 安装，启动或接入 macOS、Windows 和 Linux 原生 App，读取窗口结构并操作原生控件。
- **[Mobile Provider](https://github.com/mearlhq/provider-mobile)**。用 `npx @mearl/setup provider install @mearl/provider-mobile` 安装，支持 USB / Wi-Fi 无线调试 Android Chrome、iOS Safari 与 App WebView，控制 Android（免辅助 APK、支持零 `adb` Wi-Fi 直连）和 iOS 27+ 真机及模拟器原生界面，并提供实时交互投屏（含 Codex / Antigravity MCP App）。
- **[Firefox Provider](https://github.com/mearlhq/provider-firefox)**。用 `npx @mearl/setup provider install @mearl/provider-firefox` 安装，通过 WebDriver BiDi 接入 Firefox。
- **[EgoLite Provider](https://github.com/mearlhq/provider-ego)**。用 `npx @mearl/setup provider install @mearl/provider-ego` 安装，接入本机 Ego Lite 浏览器或管理其 Agent Space。
- **[外部 Provider](packages/provider/README.md)**。按同一协议接入其他本地或远端浏览器和设备。可用动作取决于所选 Provider。

安装外部 Provider 后，运行 `mearl <providerId> --help` 查看环境准备与接入参数。更多连接方式和权限说明见 [CLI / SDK 文档](packages/client/README.md)。

## CLI 与 SDK

连接就绪后，也可以在终端打开页面并打印快照：

```bash
mearl browser_list
mearl run <<'JS'
const tab = await mearl.tabOpen({
  url: 'https://example.com',
  reuse: 'prefer',
});
console.log(await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' }));
JS
```

连接多个浏览器时，使用 `mearl browser_list` 返回的 `browserId`，通过 `mearl run --browser <browserId>` 选择目标。用 `mearl guide` 查看工作流，`mearl guide --list` 查看专题，`mearl <action> --help` 查看参数。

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

更多动作、控制会话、脚本和插件示例见 [CLI / SDK 文档](packages/client/README.md)。

## 扩展 Mearl

| 扩展方式 | 用途 | 文档 |
| --- | --- | --- |
| Skill | 为 Agent 提供操作指引，并可附带 CLI 命令和工具箱页面 | [Skills](skills/README.md) · [开发 Skill](skills/mearl-skill-creator/SKILL.md) |
| Provider | 连接其他浏览器平台或设备，声明支持的动作与生命周期 | [Provider](packages/provider/README.md) · [开发 Provider](skills/mearl-provider-creator/SKILL.md) |
| Profile | 定义 App WebView 的 User-Agent、JSBridge 和容器行为，用于端模拟 | [App Profile](packages/app-profiles/README.md) |
| Preset | 整套安装 Profile、服务集成、Skills 和 Providers，并设置默认配置与权限需求 | [Preset](packages/preset/README.md) · [安装流程](docs/preset-installation.md) |

仓库提供网页终端、设计稿叠加、双语阅读、格式转换、笔记、标签页管理和图片压缩等 [可安装 Skills](skills/README.md)。

## 源码开发

源码构建要求 **Node.js ≥ 22.23.4** 和 **pnpm 10.34.5**。

```bash
pnpm install --frozen-lockfile
pnpm build
```

扩展输出位于 `packages/extension/dist_chrome`，可作为已解压扩展加载。开发官网使用 `pnpm dev:website`。

运行 `pnpm dev:link`（macOS/Linux，支持 `--dry-run` / `--skip-build`）可将本地构建的 CLI、Native Host 与 MCP 软链到全局 `npm prefix -g` 的 `bin` 目录；源码修改后重新构建即可，首次接入浏览器需另行加载扩展并运行 `mearl-native-host --init`。

提交钩子会检查并格式化暂存的源码。可运行 `pnpm lint` 和 `pnpm format:check` 手动检查。[开发规范](AGENTS.md) · [发布流程](docs/releases.md)

| 目录 | 职责 |
| --- | --- |
| `packages/extension` | 浏览器扩展与交互界面 |
| `packages/client` · `packages/mcp-server` | CLI、SDK 与 MCP 接入 |
| `packages/native-host` · `packages/cloud` | 本机和远端连接 |
| `packages/browser-core` · `packages/app-profiles` | 浏览器动作、共享协议与环境模拟 |
| `packages/preset` · `packages/provider` | Preset、资源清单与 Provider 合同 |
| `packages/agent-runtime` · `packages/daemon-core` | 模型、任务和进程运行时 |
| `packages/setup` | 安装器 |
| `plugins/qoder` · `plugins/tracking` | 可选的 Qoder 集成与埋点解析插件 |
| `website` | 产品官网和安装指南 |
| `skills` | 可独立安装的 Skills、脚本与工具箱资源 |

## 许可证

[Apache-2.0](LICENSE)。第三方依赖和资源保留各自的许可证声明。

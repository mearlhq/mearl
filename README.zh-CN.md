<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://img.alicdn.com/imgextra/i1/O1CN01rvikM9zdiUC2R3ey_!!6000000001909-49-tps-1200-400.webp" />
  <img src="https://img.alicdn.com/imgextra/i4/O1CN01J5327WEZzqL2R3ey_!!6000000007207-49-tps-1200-400.webp" width="480" alt="" />
</picture>

<h1>Mearl</h1>

<p><strong>让 AI Agent 实景验证真实网页——按域授权、检查点抓包与原地接口 Mock。</strong></p>

<p>
  <a href="https://mearlhq.github.io/mearl/zh.html">产品官网</a> ·
  <a href="https://mearlhq.github.io/mearl/zh/installation.html">安装指南</a> ·
  <a href="https://github.com/mearlhq/mearl/releases">GitHub Releases</a> ·
  <a href="SECURITY.zh-CN.md">安全策略</a>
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
  <a href="README.md">English</a> ·
  <b>简体中文</b>
</p>

</div>

直接复用你日常已登录的 Chrome / Edge，无需另下浏览器；商店版不静态索取全站 `<all_urls>` 权限，通过 Chrome Native Messaging 全本地直连并**按域弹窗授权**。一套 CLI、Skill 与可选 MCP 覆盖网页实景操作、检查点增量抓包、原地接口 Mock 与免开页带 Cookie 请求，并按需扩展到桌面原生 App 与手机真机。

支持 **Claude Code、Codex、Cursor、Antigravity、WorkBuddy** 等任意 Agent；默认全本地直连，数据不经第三方中转，随时可暂停由人工接管。

https://github.com/user-attachments/assets/c3f60657-70c8-45f6-b05e-ade62020d583

## 核心能力

- **按域授权的实景网页操作**：基于紧凑元素快照（`@e1`、`@e2`）点击、填表、上传下载与截图；商店版采用 `optional_host_permissions` 按域申请权限，支持静默后台交互与随时人工接管。
- **检查点抓包与原地 Mock**：用检查点只抓本次复现的新增请求与控制台报错，原地 Mock HTTP/SSE 响应以验证空态和异常分支，无需改动后端代码。
- **免开页带 Cookie 直调接口**：无需打开或切换标签页、不抢焦点，直接复用浏览器登录态发送 HTTP 请求或重放已捕获请求。
- **可复用 Skill、工具箱与多端 Provider**：将常用流程沉淀为带扩展内工具箱的 [Skill](skills/README.zh-CN.md)（并兼容 [OpenCLI](https://mearlhq.github.io/mearl/zh/opencli.html) 网页适配器），或按需安装官方 Provider 操作原生桌面应用、Firefox 与 Android/iOS 真机。

想了解与其他浏览器自动化工具的差异？查看[方案对比](https://mearlhq.github.io/mearl/zh.html#comparison)。

## 开始使用

### 1. 接入你的 Agent

Claude Code / Codex / Cursor / Antigravity 等（需 Node.js ≥ 20.18.0）：

```bash
npx @mearl/setup
```

- **MCP 客户端**：运行 `npx @mearl/setup --mcp` 并重启客户端，见 [MCP 文档](packages/mcp-server/README.zh-CN.md)。
- **WorkBuddy**：在技能市场（[SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars)）搜索 `mearl` 安装，直接让 Agent 帮你完成配置，无需手动敲命令。

更多接入方式见 [安装指南](https://mearlhq.github.io/mearl/zh/installation.html)。

### 2. 选择连接目标（扩展可选）

- **复用已登录浏览器**：安装 [Chrome 扩展](https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm)（Chrome ≥ 120）或 [Edge 扩展](https://microsoftedge.microsoft.com/addons/detail/cdobjbmmjoldanaaiakhoploddppmcoe)。
- **免扩展接入**：直接通过 CDP 或官方 Provider 连接独立浏览器、桌面原生 App 与手机，见 [支持的目标与 Provider](#支持的目标与-provider)。

### 3. 验证连接并试一句

```bash
mearl check
mearl browser_list
```

在已接入 Mearl 的 Agent 中直接提问：

- 「用 Mearl 打开当前后台页面，点击提交按钮，只抓这次新增的报错请求。」
- 「把列表接口临时 Mock 成空数组，刷新页面截一张空态图。」
- 「不打开标签页，直接复用我的 Chrome 登录态请求 `/api/me` 接口。」

## CLI 与 SDK

在终端用 `mearl run` 组合页面操作、抓包或免开页带 Cookie 请求：

```bash
mearl run <<'JS'
const tab = await mearl.tabOpen({ url: 'https://example.com', reuse: 'prefer' });
console.log(await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' }));
const me = await mearl.sendRequest({ url: 'https://example.com/api/me', method: 'GET' });
console.log(me.status, me.body);
JS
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

用 `mearl guide` 查看工作流、`mearl <action> --help` 查看参数；完整动作、控制会话与脚本示例见 [CLI / SDK 文档](packages/client/README.zh-CN.md)。

## 扩展能力

除了核心 `mearl` 能力，还可按需安装 [官方与社区 Skills](skills/README.zh-CN.md)（如设计走查、AI 油猴、OpenCLI 网页适配器、Web 终端等，也支持在 WorkBuddy [SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars) 安装）：

```bash
npx @mearl/setup plugin install design-overlay
```

| 扩展方式 | 用途 | 文档 |
| --- | --- | --- |
| Skill | 按需单装的功能扩展：为 Agent 提供操作指引，并可附带 CLI 命令和工具箱页面 | [Skills](skills/README.zh-CN.md) · [开发 Skill](skills/mearl-skill-creator/SKILL.md) |
| Provider | 按需单装的目标驱动：连接桌面 App、手机或其他浏览器平台，声明支持的动作与生命周期 | [Provider](packages/provider/README.zh-CN.md) · [开发 Provider](skills/mearl-provider-creator/SKILL.md) |
| Preset | 团队/企业的一键环境配置：整体托管底座能力与默认设置，并可按需勾选推荐的 Skills 与 Providers | [Preset](packages/preset/README.zh-CN.md) · [安装流程](docs/preset-installation.zh-CN.md) |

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
| 其他本地或远端浏览器 / 设备 | [外部 Provider](packages/provider/README.zh-CN.md) | 按统一协议接入 |

安装 Provider 后可运行 `mearl <providerId> --help` 查看准备步骤与参数。更多连接方式见 [CLI / SDK 文档](packages/client/README.zh-CN.md)。

## 源码开发

源码构建要求 **Node.js ≥ 22.23.4** 和 **pnpm 10.34.5**：

```bash
pnpm install --frozen-lockfile
pnpm build
```

扩展产物位于 `packages/extension/dist_chrome`，可作为已解压扩展加载；开发官网运行 `pnpm dev:website`，本地全局软链运行 `pnpm dev:link`。更多规范见 [开发规范](AGENTS.md) · [发布流程](docs/releases.zh-CN.md)。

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

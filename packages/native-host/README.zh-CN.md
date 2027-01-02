# @mearl/native-host

[English](README.md) | [简体中文](README.zh-CN.md)

Mearl 的本机宿主进程，提供 CLI、SDK、MCP、Cloud Connector 与 Provider 使用的本机 IPC（macOS/Linux 为 Unix socket，Windows 为命名管道）。浏览器扩展通过 Native Messaging 拉起本进程；独立 CDP 宿主管理本机或托管浏览器连接与目标发现。

## 进程内页面运行时

调用方可通过 `@mearl/native-host/page-runtime` 的 `createPageRuntime({ protocol: 'cdp', transport, targetId, tabId, url, assertControl })` 在已授权的 CDP 页面上复用与桌面宿主一致的页面执行器、App Profile、JSBridge、采集及清理逻辑：

- 调用方负责建立浏览器连接、选择已授权目标并在 `assertControl` 失败时抛错；同一连接上的多个页面共用同一个 `CdpTransport` 对象（需隔离并发请求 ID）。
- Runtime 为目标创建专用扁平 CDP session，拒绝同进程对同一目标重复创建；`invoke(action, data, { signal })` 支持本地取消（已发往浏览器的命令可能仍生效）。
- 权限撤销时调用 `suspend()` 取消页面动作与宿主 Bridge 请求，恢复后自动重新校验租约；`dispose()` 清理模拟、必要时重载页面并 detach session（撤权后仅做本地清理）。

构建后可运行 `node scripts/verify-page-runtime.mjs [Chrome可执行文件]` 验证进程内入口与桌面 IPC。

### 从 external-page-host 迁移

`@mearl/native-host/external-page-host` 已移除，升级前请更新调用方：

- 改从 `@mearl/native-host/page-runtime` 导入 `createPageRuntime`、`CdpTransport`、`CdpPageRuntimeOptions` 与 `CDP_PAGE_CAPTURE_ACTIONS`，并传入 `protocol: 'cdp'`。
- 移除自行执行的 `Target.attachToTarget` 及 `sessionId` 参数，由 Runtime 为已授权 `targetId` 建立专用 session；同一浏览器连接复用一个 transport，将连接关闭移至连接所有者生命周期中，使用 `subscribe` 返回的退订函数移除监听。
- 释放页面 Runtime 时调用 `dispose()`，失去控制权时调用 `suspend()`。

## 安装与注册

| 接入方式 | 所需安装 |
| --- | --- |
| 进程内 CDP | `npm install @mearl/native-host`，将已授权的 CDP 连接传给 `createPageRuntime`。 |
| 桌面宿主 IPC | CLI、MCP 与 SDK 通过本机 Unix socket / Windows 命名管道访问宿主，可直接接入 CDP 端点。 |
| Chrome 扩展 | 通过 `@mearl/setup` 本机安装/更新、MCP 配置向导或下方 `--init` 注册 Native Messaging。 |

仅执行 `npm install` / 升级本包不会修改扩展注册。注册 Native Messaging Host manifest：

```bash
# 同时注册 Skills 与 MCP 两种集成模式（默认，两者共用同一二进制与 socket）
mearl-native-host --init

# 仅注册某一种模式或指定开发版扩展 ID
mearl-native-host --init --mode skills
mearl-native-host --init --mode mcp
mearl-native-host --init --extension-id <your-extension-id>
```

代码调用入口：

```typescript
import { installNativeHost } from '@mearl/native-host';
await installNativeHost(); // 默认注册两种模式

// 运行时入口（被浏览器拉起或手动启动）
import '@mearl/native-host/runtime';
```

## CLI 选项

```bash
mearl-native-host [options]

  --init [--mode <skills|mcp|both>] [--extension-id <id>]   注册 host manifest
  --daemon                                                   独立 CDP daemon
  --cdp-port <port>                                          指定 CDP 端口
  --cdp-user-data-dir <dir>                                  指定 Chrome Profile
  --cdp-endpoint-file <path>                                 从文件读取私有远端 CDP WebSocket URL 或 JSON 配置（url/headers/handshakeTimeoutMs）
  --skip-browser-registration                                不把 Provider 私有 CDP 运行时注册为独立浏览器
  --browser-id <id>                                          指定浏览器注册 ID
  --browser-name <name>                                      指定浏览器显示名称
  --version, -v                                             查看版本
  --help, -h                                               查看帮助
```

daemon 参数只对当前进程生效。内置 CDP Provider 默认读取 Chrome 默认 Profile 的 `DevToolsActivePort`（必要时探测 9222 端口）；开启 `chrome://inspect/#remote-debugging` 授权模式导致 HTTP 发现接口返回 404 时，会直连 `/devtools/browser` WebSocket 并等待 Chrome 授权提示。Electron 通过 `providerOptions.port` 指定调试端口（详见 `mearl guide browsers`）。

使用 `--cdp-endpoint-file` 接入远端或云端 CDP 时，文件内容既可以是单行 `ws://` / `wss://` URL，也可以是带握手头与超时配置的 JSON（建议将权限设为 `0600`）：

```json
{
  "url": "wss://browser.example.test/devtools/browser/session-id",
  "headers": { "Authorization": "Bearer <token>" },
  "handshakeTimeoutMs": 15000
}
```

## 架构

```
Chrome Extension
  ↓ (Native Messaging)
@mearl/native-host  ← CDP →  Chrome
  ↓ (Unix Socket / Named Pipe)
@mearl/client  /  @mearl/cloud-connector
```

- macOS 扩展连接优先通过父进程 Bundle ID 识别 EgoLite、Chrome 与 Edge，不随页面 UA 或模拟配置变化。
- `browser_manage launch` 为每个托管 Chrome 启动带独立 CDP 配置的 native-host 子进程；外部 Provider 也可使用私有远端 CDP 模式复用通用页面动作。

## 侧边栏 Agent Chat

扩展侧边栏通过 Native Messaging 调用 native-host，按用户选择启动持久的 Codex app-server 或已安装 Agent 能力进程（支持流式消息、审批与中断，复用各自 CLI 登录态）。

- Codex 自动探测本机安装路径与 Codex App 内置运行时并选择最新兼容版本；可用环境变量 `MEARL_CODEX_PATH=/absolute/path/to/codex` 显式覆盖。
- 侧边栏安装页将缺失的 Codex / Qoder 组件安装到 `~/.mearl/agent-programs`。Qoder 本地适配器由 [`@mearl/plugin-qoder`](../../plugins/qoder/README.zh-CN.md) 提供，当前 Preset 声明的适配器优先。

## 插件宿主与能力包

本机宿主提供浏览器控制、设备模拟、默认埋点解析与插件执行适配。插件任务、模型、页面运行时、事务状态、检查点恢复与统一诊断的完整规范见 [插件运行时合同](../../docs/plugin-runtime.zh-CN.md)。Node 能力包的 hook、资源与回滚合同见 [Node 能力包](../../docs/node-capabilities.zh-CN.md)，Preset 安装协调见 [安装宿主](../../docs/preset-installation.zh-CN.md)。

## 构建与验证

```bash
pnpm build      # esbuild 打包到 dist/（内联 browser-core / daemon-core）
pnpm typecheck  # 仅类型检查
```

核心构建完成后，可在仓库根目录运行 `node scripts/verify-extension-agent-coordination.mjs` 在隔离临时目录中验证 Native Messaging 握手与浏览器配置隔离。

## License

Apache-2.0

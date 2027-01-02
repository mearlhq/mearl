# @mearl/client

[English](README.md) | [简体中文](README.zh-CN.md)

Mearl 的统一 CLI 与 TypeScript SDK。用于在终端或代码中控制本地和云端浏览器、桌面 App 与手机设备，查看网络请求与控制台日志，或调用已注册的 Skill 插件。安装、更新与环境初始化由 [`@mearl/setup`](../setup/README.zh-CN.md) 管理。

首次使用可运行内置指南：

- `mearl guide`：核心工作流
- `mearl guide --list`：查看专题（如 `run`、`environment`、`browsers`、`skills`）
- `mearl <action> --help`：查看具体动作的参数、返回值与示例

## 安装

```bash
npm install @mearl/client
# 或
pnpm add @mearl/client
```

## SDK 使用

提供类型安全的具名方法（`getRequests`、`sendRequest`、`tabOpen` 等）和通用底层入口 `invoke(action, payload, options?)`：

```typescript
import * as client from '@mearl/client';

// 具名方法（类型安全）
const requests = await client.getRequests({ tabId: 12345, count: 5 });
const result = await client.sendRequest({
  url: 'https://api.example.com',
  method: 'GET',
  withCookies: true,
});

// 底层通用方法
const data = await client.invoke('send_request', { url: '...' });

// browser_list 默认聚合本机和已配置的远端 connector，返回短 ID（b_…）
const browsers = await client.browserList();
await client.getLogs({ tabId: 12345 }, { browser: browsers.browsers[0].browserId });
```

普通集成请使用包根入口 `@mearl/client`。基础设施组件（如 `@mearl/cloud-connector`）使用 `@mearl/client/local` 直连所在机器的 Native Host，避免递归路由。

## CLI 使用

安装后提供 `mearl` 命令。`browser_list` 和 `browser_manage` 返回 `b_…` 格式的全局 `browserId`，直接传给 `--browser` 即可自动路由到对应本地或远端链路：

```bash
# 查看可用浏览器与连接状态
mearl check
mearl browser_list

# 获取最近请求 / 代理带 Cookie 请求
mearl get_requests --payload '{"tabId":12345,"count":5}'
mearl send_request --payload '{"url":"https://api.example.com","method":"GET"}'

# 截图并保存到本地（tabId 来自 tab_open 或 tab_list）
mearl page_screenshot --payload '{"tabId":12345}' --output ./screenshot.png

# 录制 Chrome 标签页（本机 Chrome 153+）
mearl page_record --payload '{"operation":"start","tabId":12345}'
mearl page_record --browser '<browserId>' --payload '{"operation":"stop","recordingId":"<recordingId>"}' --output ./repro.mp4

# 从文件读取大体积参数
mearl set_mock --payload-file ./mock-data.json

# 启动隔离的 headless Chrome
mearl browser_manage --payload '{"operation":"launch","name":"browser-a","url":"https://example.com"}'
mearl browser_manage --payload '{"operation":"release"}'
```

输入不存在或拼写有误的 action 时，CLI 会直接给出最多三个相近命令及调用示例，不连接浏览器也不自动执行。

### 常用选项与路由覆盖

| 选项 | 说明 |
| --- | --- |
| `--payload <json>` | 直接传入 JSON 参数 |
| `--payload-file <path>` | 从文件读取 JSON 参数 |
| `--timeout <seconds>` | 请求超时时间 |
| `--compact` | 强制 stdout 紧凑 JSON 输出（管道/重定向时默认紧凑，交互终端默认美化） |
| `--output <path>` | 将结果写入文件（如截图、录屏、下载产物） |
| `--browser <id\|名称>` | 指定目标浏览器 |
| `--session <id\|new>` | 绑定或新建控制会话 |

限定宿主或排障时可使用以下路由覆盖参数（默认帮助隐藏，详见 `mearl check --help`）：

| 选项 | 说明 |
| --- | --- |
| `--connector <id\|名称>` | 限制到指定远端机器 |
| `--local` | 仅使用当前机器 |
| `--server <url>` | 覆盖自动读取的 cloud-server 地址 |

### 检查与自动更新

- `mearl check` 检查连接与浏览器状态；`mearl check --updates` 额外查询各组件与已登记 Provider 的最新版本；加 `--json` 输出机器可读结果。
- 全局安装的 `mearl` CLI 默认按本地日历日每天首次使用时在后台检查更新，发现落后组件时自动调用 `@mearl/setup update --yes --skip-skill`（结果记录在 `~/.mearl/cli-auto-update-state.json`，不修改项目依赖、临时 `npx` 副本或浏览器扩展）。可在 `~/.mearl/config.json` 调整间隔或关闭：

```json
{ "cliAutoUpdate": { "intervalDays": 7 } }
```

```json
{ "cliAutoUpdate": false }
```

### Agent 脚本

`mearl run` 从 stdin 或 `--file <path>` 读取 JavaScript，预注入 `mearl` SDK，支持顶层 `await`、条件、循环与数据处理，无需在任务目录安装依赖：

```bash
mearl run --session new <<'JS'
const tab = await mearl.tabOpen({ url: 'https://example.com', reuse: 'prefer' });
console.log({ tabId: tab.tabId, session: mearl.session });
console.log(await mearl.pageSnapshot({ tabId: tab.tabId, mode: 'viewport' }));
JS

mearl run --session '<sessionId>' --file /absolute/path/next-step.mjs
```

- 方法名与 SDK 一致（小驼峰），通用调用使用 `mearl.invoke(action, payload, options?)`，插件调用使用 `mearl.invokePlugin(name, { command, input }, options?)`。
- 脚本文档与结构探索：`await mearl.help()` / `await mearl.help('pageClick')` / `await mearl.help({ plugin: 'notes', command: 'search' })` 与 CLI `--help` 共用定义；`mearl.structure(value, options?)`（SDK 同样导出）提取有界字段与类型结构。
- `--browser` / `--session` / `--connector` / `--local` 由内部调用继承，`--session new` 建立会话后后续调用自动复用。每轮脚本运行在独立 Node.js 进程，拥有宿主 Node 权限（非安全沙箱），请使用 `await import(...)` 加载模块并 await 所有 SDK 调用。
- 默认超时 60 秒（`--timeout <seconds>`），源码上限 1 MiB，stdout+stderr 上限 256 KiB。超时或取消后会终止进程组，并通过 `pendingActions` / `mayHaveLateEffects` 提示先核验现场。
- SDK 宿主可从 `@mearl/client/script` 导入 `executeScript(code, options)` 复用同一执行器。完整指引见 [`guides/scripting.md`](guides/scripting.md)（`mearl guide run`）。

### 控制会话与文件

使用 `--session new` 或 `session_manage` 创建形如 `s_…` 的控制会话，将页面归属、人工交接（`handoff` / `resume`）和收尾（`end`）统一管理：

```bash
mearl tab_open --session new --payload '{"url":"https://example.com"}'
mearl page_snapshot --session '<sessionId>' --payload '{"tabId":12345}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"handoff","reason":"请完成扫码"}'
mearl page_download --session '<sessionId>' --payload '{"tabId":12345,"trigger":{"selector":"#export"}}' --output /absolute/path/report.csv
mearl page_upload --session '<sessionId>' --payload '{"tabId":12345,"selector":"input[type=file]","files":[{"filePath":"/absolute/path/report.csv"}]}'
mearl session_manage --session '<sessionId>' --payload '{"operation":"end","keepTabIds":[12345]}'
```

- 会话保存在常驻控制宿主内存中，新 CLI 进程自动路由，宿主退出后失效。建立会话后须在任务结束或退出前调用 `end` 收尾（先移出 Mearl 管理标签组，再关闭会话新建页并保留复用页，可用 `keepTabIds` 或 `closeCreatedTabs: false` 保留）；会话拥有的标签页在外部全部关闭时会自动标记为 `released`。
- 扩展连接下，仅控制会话内新建的后台页默认归入折叠的 `Mearl` 标签组，前台或交接页面进入展开的 `Mearl · 待操作` 组；无会话的 `tab_open` 默认不自动建组（显式传 `group` 除外）。
- `page_download` 返回浏览器产物并支持 `--output` 或 SDK `saveArtifact` 分块导出；`page_upload.files` 支持调用方绝对路径 `{ filePath }` 或 `{ artifactId }`（单文件上限 256 MiB，扩展模式无需开启「允许访问文件网址」）。详细规则见 [`guides/api-browser-setup.md`](guides/api-browser-setup.md)。

### 外部浏览器 Provider

外部 Provider（如桌面 App、手机设备、Firefox、Ego Lite）与扩展、CDP 浏览器一起出现在 `browser_list` 中，通过全局 `browserId` 路由。安装、更新与卸载由 [`@mearl/setup`](../setup/README.zh-CN.md#skill-与-provider) 管理：

```bash
npx @mearl/setup provider install @example/mearl-provider-device
mearl example-device --help
mearl browser_manage --payload '{"operation":"launch","provider":"example-device","providerOptions":{}}'
```

- 远端宿主上的 Provider 可搭配 `--connector <id-or-name>` 查询帮助、拉取动态表单并接入。
- `pairing` 实例会返回 `pairing.url` 和可选配对码，待扫码后状态变为 `connected` 即可按常规 `browserId` 操作。协议详情见 [`@mearl/provider`](../provider/README.zh-CN.md)。

## Skill 插件

通过 [`@mearl/setup`](../setup/README.zh-CN.md#skill-与-provider) 安装或注册带脚本入口的 Skill 后，即可通过 CLI、SDK 或 MCP 统一调用：

```bash
npx @mearl/setup plugin install mearlhq/mearl --skill browser-tab-manager --yes
mearl tabs summary
mearl tabs --help
mearl tabs --version
```

```typescript
import { invokePlugin } from '@mearl/client';

const result = await invokePlugin(
  'tabs',
  { command: 'summary', input: {} },
  { browser: 'work' },
);
```

- **入口与注册**：目录默认读取 `scripts/main.mjs` 或 `scripts/main.py`（均导出 `register(app)`；Python 要求 `python3 >= 3.9`，可用 `MEARL_PYTHON` 指定路径）。通过 `app.command(signature, handler, options | description?, examples?, schema?)` 注册公开命令（支持声明式参数 schema 与 `--help` 自动渲染），`app.toolboxCommand(...)` 注册仅供工具箱页面调用的内部命令，`context.request()` / `context.withTab()` 封装带单次域权限重试与防漂移校验的站点请求和标签页操作，`app.invoke(...)` 复用当前浏览器上下文或调用其他插件，`app.progress(...)` 报告进度（CLI 传 `--verbose` 输出到 stderr）。本地 CLI 调试可用 `mearl plugin run <目录或入口>` 免注册试跑。
- **依赖准备**：JavaScript 入口可导出 `setup({ runCommand })` 在注册前准备自身依赖；首次使用时的依赖检查由 Skill 自行处理。
- **参数约定**：CLI 支持位置参数、`--name=value` / `--name value` 字符串业务选项（标准 `--kebab-case` 自动映射为驼峰 `input` 字段），或包含 `{ command, input }` 的 `--payload`（复杂类型及与宿主选项同名的业务字段通过 `--payload` 传入）。调用失败返回非零退出码与 stderr JSON `{ "error": { "code", "message" } }`。
- **执行位置与工具箱**：Node 插件在运行 CLI/SDK/MCP 的宿主执行。可选导出 `toolbox` 元数据，注册后页面资源会内联封装为不可变页面包并运行在扩展 Popup 的 sandbox iframe 中（通过 `window.mearl.ready()`、`window.mearl.invoke()` 与 `window.mearl.mountComponent()` 通信，可选 `page.runtime: 'preact'` 和 `page.components` 宿主覆盖组件，支持 `drawer` / `workspace` / `inline` Agent 面板布局和 `--mearl-*` 主题变量）。右键工具箱中的工具可单独禁用或启用对应 Skill（重命名 `SKILL.md`）。
- **`toolbox.icon` 支持的格式**：支持内置图标名（最多 40 字符）、SVG 源码（使用 `currentColor` 时按单色遮罩随主题变色，否则原图渲染）、HTTP(S) 图片地址（无凭据、无 referrer）或 Data URL，最长 32768 字符，不支持相对文件路径。
- **持久任务、页面运行时、模型、状态与恢复**：SDK 导出 `PluginTaskClient`、`PluginPageClient`、`PluginModelClient`、`PluginStateClient` 与共享传输 `PluginHostConnection`。后台服务按注册目录隔离并自动启动（排查启动问题可设置 `MEARL_DEBUG=1` 输出到 `.host/service.log`）。接口定义、限额与错误码详见[插件运行时规范](../../docs/plugin-runtime.zh-CN.md)。
- **Preset Skill 目录**：`mearl guide skills` 会展示已选 Preset 的 `defaults.skillCatalog`（可配 `defaults.skillCatalogSource` 或单条目 `source`）；安装宿主通过 `client/plugin` 的 `replaceOfficialPluginCatalog` 维护受管理插件目录。

## 支持的操作

| 分类 | Actions |
| --- | --- |
| API 调试 | `tab_checkpoint` `get_requests` `get_logs` `get_events` |
| Mock & 规则 | `set_mock` `get_mocks` `set_rule` `get_rules` |
| 网络请求 | `send_request` `request_permission` |
| 标签页 | `tab_open` `tab_list` `tab_close` |
| 页面感知 | `page_snapshot` `page_inspect` `page_screenshot` `page_frames` `page_record` |
| 页面操作 | `page_click` `page_drag` `page_type` `page_hover` `page_scroll` `page_press` `page_wait` `page_navigate` `page_upload` `page_download` `page_eval` `page_call_tool` |
| 页面运行时 | `page_runtime`（内部文档适配，插件使用 `app.page`） |
| 组合调用 | `run_actions` |
| 环境与 Cookie | `get_capabilities` `set_device_emulation` `set_app_profile` `set_timezone` `get_cookie` `set_cookie` |
| 浏览器 | `browser_list` `browser_manage` |
| 控制会话 | `session_list` `session_manage` |

**关键行为说明：**

- **动作观察与诊断**：页面交互动作默认等待异步稳定并返回 `{ action, observation }`，失败分 `precondition` 与 `dispatch-uncertain` 阶段并保留 `action.attempt` 供核验。传 `observe: false` 裸执行，`observe: { network: false }` 跳过网络静默等待，`diagnostics: true` 附带新增错误日志与请求。`page_eval` 默认裸执行。
- **快照与检查**：`page_snapshot` 支持 `full` / `viewport` / `interactive` / `dom`、`rootSelector` / `rootRef` 与 `query`，返回的 `@eN` 可直接用于后续动作。`page_inspect` 支持 CSS、`@ref` 与 DevTools 选中元素 `$0` 做布局、遮挡与溢出诊断。
- **后台与免打扰**：扩展与纯 CDP 会话在后台页面自动启用焦点模拟，`page_click` / `page_press` 默认 `auto` 在隐藏页回退到 DOM 派发，普通任务无需抢占前台。
- **请求与 Cookie**：`get_requests` 指定 `fields` 时默认省略正文（需全文时传 `includeBody: true`）。`send_request` 自动携带目标 URL 的普通 Cookie 及第一方 CHIPS Cookie（CDP 使用临时页面，无需 `tabId`），`withCookies: false` 关闭自动携带和回写。
- **浏览器发现与释放**：本机无已连接扩展时，`browser_list` 会尝试通过内置 CDP Provider 发现已开启远程调试的默认 Chrome。`browser_manage release` 清理临时控制状态并保留接入，`detach` 断开接入并保留浏览器；访问地址通过 `mearl check --browser <id|名称>` 按需读取。

详细场景与边界说明见 `mearl guide` 或 [`guides/`](guides/core.md)。

## 架构

```
@mearl/client (CLI / SDK)
  ├─ 本机 → @mearl/native-host → Chrome Extension / CDP
  ├─ 本机 → @mearl/provider runtime → External Provider
  └─ WebSocket → @mearl/cloud-server → @mearl/cloud-connector
                                      ├─ @mearl/native-host → Chrome Extension / CDP
                                      └─ @mearl/provider runtime → External Provider
```

## 构建

```bash
pnpm build      # tsc 编译到 dist/，并赋予 cli.js 执行权限
pnpm dev        # tsc --watch
pnpm typecheck  # 仅类型检查
```

## License

Apache-2.0

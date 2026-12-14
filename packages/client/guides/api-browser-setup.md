# Mearl API 场景：浏览器初始化与管理

需要管理控制会话、选择远端 connector、在同一 connector 下选择浏览器，或列出、启动、关闭、释放普通及 Provider 托管浏览器实例时读取本文件。设备、时区和 Cookie 操作见 [页面测试环境准备](./api-page-environment.md)。

## 浏览器实例

`browser_list` 返回 `browsers` 和 `defaultBrowserId`，部分来源发现失败时还会返回 `warnings`。使用 `browserId` 选择实例，`name` 是实例名，`source` 标识本机或远端来源。

- `type` 为 `regular` 或 `managed`。
- `status` 为 `connected`、`pairing`、`running_disconnected` 或 `stopped`；只有 `connected` 可作为页面操作目标。
- Provider 实例还会返回 `provider`、`ownership`、`persistence`、`operations`、`references`、`details` 和可选的 `pairing`。用 `operations` 判断当前可执行的生命周期操作。

`browser_manage` 的 `launch` 默认启动本地独立 Chrome。Provider 使用以下通用结构。外部 Provider 的参数可通过 `mearl <providerId>` 查询。

```bash
mearl browser_manage --payload '{"operation":"launch","provider":"<providerId>","providerOptions":{}}'
```

本机与远端 connector 同时存在时，用 `--local`、`--connector <id|name>`，或用 `--browser <browserId>` 同时指定宿主和 Cookie/UA 的来源浏览器。启动或接入返回 `b_…` 格式的 `browserId`，可直接用于页面操作和断开接入。建立控制会话后，后续页面操作由 `--session` 固定目标。

`browser_manage close` 关闭托管实例；`deleteProfile: true` 表示同时删除 Provider 持久化数据。是否支持关闭、删除、启动、同步 Cookie、detach 或访问入口，以实例的 `operations` 和 Provider 命令帮助为准。

`browser_manage` 的 `release` 通过 `--browser <id|名称>` 选择浏览器，只在用户明确要求结束调试、退出接管或清理环境时调用。它会释放 debugger/CDP 控制，清理依赖当前调试连接的 Mock、设备/时区模拟与持续采集，保留浏览器、标签页和原有接入。存在活动控制会话时拒绝浏览器级释放。会话任务的收尾见[控制会话](#control-sessions)。外部 Provider 的收尾方式见 `mearl <providerId>`。

浏览器访问入口不会出现在 `browser_list` 中。只有用户明确需要时才运行 `mearl check --browser <id|名称>`，并把返回的 `browserAccess.url` 按敏感信息处理，不写入日志或转发给无关方。

<a id="electron-cdp"></a>

## 接入已有 Chrome 或 Electron

CDP Provider 可接入已启用远程调试的 Chrome 或 Electron，并使用已有页面和登录态。Chrome 可在 `chrome://inspect/#remote-debugging` 开启调试，有授权提示时在浏览器中允许连接。

本机没有已连接的扩展或已接入的 CDP 实例时，`browser_list` 会通过 CDP Provider 发现默认 Chrome。脚本直接执行 `tab_list` 等浏览器命令时，如果没有可用目标，也会尝试发现。默认接入读取 Chrome 默认 Profile 的 `DevToolsActivePort`，并在需要时探测本机 9222 端口。可以用下列命令显式接入。

```bash
mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{}}'
```

连接 Electron 时，传入已启用的渲染页面调试端口。若需为应用启用调试，可在启动时传入 `--remote-debugging-port=9223`。参见 [Electron 调试开关](https://www.electronjs.org/docs/latest/api/command-line-switches#--remote-debugging-portport)。

```bash
mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"name":"Electron App","port":9223}}'
```

接入远端或云端 CDP WebSocket 时，将连接信息写入本机私密文件（权限 `0600`），通过 `endpointFile` 传入。文件内容支持纯 `ws://` / `wss://` URL，或包含鉴权握手头和超时的 JSON（`{"url":"wss://...","headers":{"Authorization":"Bearer ..."},"handshakeTimeoutMs":15000}`）：

```bash
mearl browser_manage --local --payload '{"operation":"attach","provider":"cdp","providerOptions":{"name":"Remote CDP","endpointFile":"/path/to/cdp-endpoint.json","headless":true}}'
```

使用响应里的 `browserId`，也可在 `browser_list` 中查找：

```bash
mearl check --browser '<browserId>'
mearl tab_list --browser '<browserId>'
mearl page_snapshot --browser '<browserId>' --payload '{"tabId":12345,"mode":"viewport"}'
```

`tabId` 使用 `tab_list` 返回的真实值。Electron 的操作范围是渲染页面。结束接管时运行 `mearl browser_manage --browser '<browserId>' --payload '{"operation":"detach"}'`，浏览器和标签页继续运行。

<a id="control-sessions"></a>

## 控制会话与人工交接

Chrome 扩展和纯 CDP 的控制会话在后台 HTTP(S) 页面首次点击、输入、按键、悬停、拖拽或滚动前尝试启用后台焦点模拟，不切换标签页或窗口。免打扰开关的两种状态都适用。只读操作、显式 DOM 派发和 JavaScript 原生对话框应答沿用各自的执行方式。交给用户、释放控制或页面控制连接断开时关闭模拟，`preserveEnvironment` 不保留此临时状态。交还后，下次交互按需再次启用。

扩展免打扰默认开启。显式传 `tab_open active:true` 时，开启免打扰会为 HTTP(S) 页面启用后台焦点模拟，新页在首次导航前生效。扩展关闭免打扰时，以及在纯 CDP 下显式使用 `active:true` 时，会真实激活标签并尝试恢复最小化窗口。扩展结果的 `activation.mode` 区分 `background` / `foreground`。模拟后的 `document.visibilityState` 可为 `visible`，实际前台以标签和窗口状态为准。需要显式激活已有页面时，对同 URL 使用 `reuse:"require", active:true`。未带会话时通过 `browser_manage release` 清理。外部 Provider 沿用各自的激活能力。

用 `session_list` 列出当前会话。用 `session_manage` 的 `new` 和 `--browser` 显式创建空会话，或在首次 `tab_open` / `page_snapshot` / `page_screenshot` 传 `--session new`，后续命令传 `--session <sessionId>`，使用响应的完整 `session.sessionId`。会话绑定浏览器与传输，页面操作同时指定 `tabId`；仅支持视觉感知的 Provider 可从截图建立会话。

扩展控制会话内新建的页面会自动归入 Mearl 标签组管理（无会话的普通 `tab_open` 不自动建组；复用用户的普通页面保留原分组，`tab_open.group` 可显式指定分组）；纯 CDP 和外部 Provider 沿用各自的页面组织方式。常规响应的 `session` 仅含 ID、浏览器、传输、状态与代次；页面清单用 `tab_list` 查询。

会话自动记录新建与复用页面，串行执行同页面操作，并阻止其他会话或无会话调用占用其页面。不同任务使用独立会话。会话共享 Cookie 与存储，账号或资源冲突时使用独立浏览器。支持任务会话的 Provider 可在 `session_manage new` 绑定原生任务，交接和收尾通过同一会话的 ID 执行。

`session_manage` 的 `operation:"handoff"` 将控制权交给用户，用 `--session` 或 `sessionId` 指定会话，`reason` 说明需要用户处理的事项。用户在 Mearl Popup 浏览器管理页接管和交还；无扩展 UI 的环境，在用户明确确认交还后调用 `operation:"resume"`。

- `CONTROL_SESSION_PAUSED`：停止派发动作，交还后重新快照或截图，根据当前状态继续，不重放未完成批次；已派发的操作可能仍然生效。
- `CONTROL_SESSION_NOT_FOUND`：会话不存在或已失效，在原浏览器以普通调用执行 `tab_list`，获取当前 `tabId` 并检查操作结果，再按任务需要建立新会话，避免重复写操作。

建立控制会话后，无论任务完成还是中途退出，都必须调用 `session_manage --session <sessionId> --payload '{"operation":"end"}'` 收尾。`end` 会释放控制归属、将相关页面移出 Mearl 管理标签组、关闭会话新建的标签页并清理临时文件；复用的用户页面始终保留。若会话拥有的全部标签页在外部被关闭，会话会自动转为 `released`。payload 支持以下选项：

| 参数 | 行为 |
| --- | --- |
| `keepTabIds` | 保留指定结果页 |
| `closeCreatedTabs:false` | 保留全部标签页 |
| `preserveEnvironment:false` | 清理会话页面的 Mock 与模拟环境，保留页默认保留环境 |
| `keepArtifactIds` | 保留指定浏览器文件产物，其他会话临时文件清理 |

会话释放保留 Provider 实例。未提供 `tab_close` 的 Provider 默认保留页面并释放会话。关闭、退出接管和同步 Cookie 使用原有实例操作，存在活动控制会话时先释放所属会话。

<a id="cloud-connectors"></a>

## 目标宿主与高级路由参数

默认不传宿主、连接或传输覆盖参数。`browser_list` 会同时查询当前机器和全部远端 connector。`source` 包含远端机器的 `connectorId` 和 `connectorName`，全局 `browserId` 可跨 CLI 调用并自动选择本地或远端传输。需要指定目标时优先传这个全局 ID。实例名称跨来源唯一时也可由客户端解析。建立控制会话后，后续 action 通常只需传 `--session <sessionId>` 和页面参数。会话解析报告跨宿主歧义或需要显式限定宿主时，用 `--browser` 限定查找范围并校验结果。

| 参数 | 作用 | 使用时机 |
| --- | --- | --- |
| `--local` | 只使用当前机器 | 限定本机清单、检查，或在本机执行 `browser_manage` |
| `--connector <id\|name>` | 只使用一台远端 connector | 限定远端清单、检查或启动宿主；名称或 ID 片段必须唯一 |
| `--server <url>` | 覆盖当前调用使用的 cloud-server URL | 自动配置不可用或临时排障时 |

`--local` 不能与 `--connector` 同时使用。全局远端 `browserId` 已包含 connector，普通页面 action 不重复传 `--connector`。`--server` 的解析顺序见 `mearl check --help`，连接排障见[环境安装与连接排查](./troubleshooting.md#cloud-agent)。高级诊断命令 `mearl connector_list` 只用于查看没有可列出浏览器的 connector，普通浏览器操作无需先调用它。

<a id="browser-providers"></a>

## 可选浏览器 Provider

Provider 的参数、配置和生命周期随独立包演进，Skill 只保留能力与安装入口。安装后必须读取 Provider 自带的当前帮助，不从本文件推断字段。

常用可选 Provider 的任务、命令和 npm 安装入口见 [Mearl 主 Skill](https://github.com/mearlhq/mearl/blob/main/skills/mearl/SKILL.md#on-demand-browser-providers)。本机清单的 `providers` 会列出已注册的外部 Provider，即使还没有连接实例。

只询问能力或配置时不创建实例。执行任务前先运行 `mearl browser_list`：已有符合目标且 `status: "connected"` 的实例时直接复用；需要创建、配对、接入或收尾时，遵循对应 Provider 命令帮助。实例返回的全局 `browserId` 用于选择目标，无会话时后续统一页面 action 继续使用该 ID。

Provider 帮助要求先查询设备或其他候选项时，用 `browser_list --local` 和 JSON 参数查询动态表单：

```bash
mearl browser_list --local --payload '{"provider":"<providerId>","launchForm":{"values":{}}}'
```

按 Provider 帮助填写 `values`，选择表单模式时传 `variant`。若 `discovery.launchForm.blocked` 为真，先按 `message` 处理。接入时用 `browser_manage --local`，把 `discovery.provider` 和 `discovery.openOperation` 分别传给 `provider` 和 `operation`。先用选中的字段构造 `providerOptions`，再写入 `discovery.launchForm.values` 中的固定参数。

控制远端宿主时，在帮助、查询和接入中沿用同一个 Connector ID 或名称。Provider 装在 Connector 所在机器上即可。Agent、Cloud Server 和 Connector 均需使用支持远端 Provider 查询的 Mearl 版本。

```bash
mearl desktop --help --connector '<id-or-name>'
mearl browser_list --connector '<id-or-name>' --payload '{"provider":"desktop","launchForm":{"variant":"attach","values":{}}}'
mearl browser_manage --connector '<id-or-name>' --payload '{"operation":"attach","provider":"desktop","providerOptions":{"appId":"<发现的 appId>"}}'
```

SDK 用 `browserList({ provider }, { connector })` 获取 `providerDefinition` 中的帮助和输入定义。MCP 的 `browser_manage`（`operation: "list"`）接收 `{provider, connector}`，加上 `launchForm` 即可查询动态候选，再用同一个 `connector` 发起接入。本机查询在 SDK 中传 `{local: true}`，MCP 在指定 Provider 且省略 Connector 时查询本机。

用户只要求移动视口、移动 UA、触摸事件或机型样式时使用设备模拟，无需创建外部 Provider 实例。通过 connector 接入远端浏览器属于控制链路，平台实例由对应 Provider 管理。

已有 Ego 任务的接入、只读候选查询及页面目标映射见[与其他浏览器工具协作](./browser-tool-cooperation.md)。该流程仅查询明确选择的本机 Provider，不广播查询全部来源。

# 与其他浏览器工具协作

Mearl 单独使用时沿用主 Skill 的页面操作流程。任务已有 Ego、agent-browser 等工具时保留其任务归属，按需使用 Mearl 的环境和调试能力。安装状态不代表当前页面已经连通或获准执行。

## EgoLite

使用 `{{setup}} provider install @mearl/provider-ego` 安装并注册独立 Ego Provider。在支持 Provider 任务会话的宿主上，`browser_list` 会发现正在运行的 EgoLite 实例。

- 用完整 `browserId` 执行 `session_manage` 的 `new`，并保存返回的 `sessionId`。可选的 `providerOptions.name` 用于新 Space，数字 `providerOptions.spaceId` 用于关联已有 Agent Space。
- 扩展已连接、开启 Agent 服务且能匹配同一个物理页面时，Mearl 优先由扩展执行页面操作。Provider 负责 Space 生命周期和标签页范围。页面通道在会话建立时确定，见 `session.task.pageTransport`。
- 后续操作传 `--session <sessionId>` 和当前会话返回的页面 `tabId`。以 `get_capabilities` 核对当前通道能力。
- 交接、恢复和完成使用 `session_manage` 的 `handoff`、`resume`、`end`。仅在用户明确交还后恢复。已有页面会保留，用 `keepTabIds` 留下本次会话新建的结果页。
- 旧版宿主可沿用 `browser_manage` 的 `launch`，然后使用返回的完整任务 `browserId`。这种任务的 `session_manage` 同样按该 `browserId` 路由。

## agent-browser 等其他工具

需要让 agent-browser 或 Playwright 接入已有 Chrome 配置时，先运行 `{{cli}} browser_list --local`。扩展连接的 `details.cdpExport: true` 表示配套扩展和本机服务支持开启地址，返回的 `browserId` 标识具体浏览器配置。此功能需要 Chrome 125 或更高版本及扩展的 Agent 服务。开启地址时，浏览器会按需请求「全部域名」授权。

```bash
{{cli}} browser_manage --browser '<browserId>' --payload '{"operation":"export_cdp"}'
agent-browser connect '<返回的 webSocketUrl>'
```

Playwright 可将返回的 `httpUrl` 或 `webSocketUrl` 传给 `chromium.connectOverCDP()`，再用默认上下文访问已有普通标签页。地址仅供可信的本机客户端使用，同时支持一个连接。使用 `browser_manage` 的 `revoke_cdp` 操作撤销地址并断开当前连接。

扩展的「Agent 集成 → CDP」也可以开启、复制和撤销地址。工具可用 `{{cli}} check --local --browser '<browserId>' --json` 查询已开启的地址，读取 `browsers[0].browserAccess.url`，其 `kind` 为 `extension-cdp`。查询不会开启地址。agent-browser 使用 `connect <url>`，Playwright 使用 `connectOverCDP(url)`；Chrome 自带的调试自动发现适用于 Chrome 自身开启的调试服务。

第三方工具的 tab ID 和元素引用由对应工具管理。交接给 Mearl 前，先确认两个工具指向同一个物理标签页，再使用 Mearl 返回的 `tabId`。

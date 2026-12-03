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

在 Chrome 144 或更高版本的 `chrome://inspect/#remote-debugging` 开启远程调试后，可用 `agent-browser --auto-connect` 接入当前 Chrome，并在 Chrome 中批准连接。Playwright 使用 `chromium.connectOverCDP()` 接入 Chrome 提供的调试地址。Mearl 对已开放调试的 Chrome 和 Electron 的接入方式见[浏览器管理](./api-browser-setup.md#electron-cdp)。

第三方工具的 tab ID 和元素引用由对应工具管理。交接给 Mearl 前，先确认两个工具指向同一个物理标签页，再使用 Mearl 返回的 `tabId`。

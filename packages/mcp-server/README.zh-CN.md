# Mearl MCP Server

[English](README.md) | [简体中文](README.zh-CN.md)

让支持 MCP 的客户端使用 Mearl 连接的浏览器，复用已打开的标签页和登录态，查看网页请求和日志；安装官方 Provider 后，也可操作已接入的桌面 App 与手机。

<a id="安装"></a>

## 配置客户端

首次使用 Mearl 时，先按[安装指南](https://mearlhq.github.io/mearl/installation.html#agent)准备本机组件并接入浏览器，然后运行 MCP 配置向导。

```bash
npx @mearl/setup --mcp
```

选择你的 MCP 客户端，完成后重启客户端。支持 VSCode Copilot、Claude Code、Cursor、Antigravity、Qoder、Codex、OpenCode、Pi 和 DeepSeek Harness。

配置向导会显式准备 Chrome 扩展的 Native Messaging 接入。MCP 服务仍通过桌面宿主 IPC 访问浏览器，也可使用已接入的桌面 CDP 浏览器。仅安装 npm 运行包时，扩展注册保持原状。

## 确认连接

保持目标浏览器运行，请 Agent 用 Mearl 列出浏览器及连接状态。目标浏览器应显示为 `connected`。连接异常时，运行 `mearl check` 检查本机连接。

<a id="使用"></a>

## 运行第一个任务

在 MCP 客户端发送这段提示词。如果有多个已连接的浏览器，可附上目标 `browserId`。

> 请用 Mearl 打开 <https://example.com>，告诉我网页标题，并截一张图。

Agent 应返回标题「Example Domain」和一张页面截图。

## 参考

- <a id="浏览器交互工作流"></a>先读快照找到控件，再根据动作结果决定下一步。[自动化操作网页](https://mearlhq.github.io/mearl/browser-automation.html#observe)
- <a id="代码组合调用"></a>要在一次调用里循环读取页面或筛选结果，可用 `browser_run_code`。[Agent 脚本指南](https://github.com/mearlhq/mearl/blob/main/packages/client/guides/scripting.md)
- <a id="故障排查"></a><a id="卸载"></a><a id="本地开发"></a>[工具与配置参考](https://github.com/mearlhq/mearl/blob/main/packages/mcp-server/REFERENCE.md)涵盖工具参数、Skill 插件、客户端配置、排查和卸载。
- 可在 [Glama MCP 页面](https://glama.ai/mcp/servers/mearlhq/mearl)查看工具列表、评分，并通过 [MCP Inspector](https://glama.ai/mcp/inspector) 在线检查服务。

<a id="license"></a>[Apache-2.0](../../LICENSE)

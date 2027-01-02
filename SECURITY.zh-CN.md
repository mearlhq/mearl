# 安全策略

[English](SECURITY.md) | [简体中文](SECURITY.zh-CN.md)

## 受支持的版本

当前仅对最新的稳定发布线提供安全修复。请先升级到最新版本再验证问题。

| 版本 | 是否提供安全更新 |
| --- | --- |
| 最新稳定发布线（见 [GitHub Releases](https://github.com/mearlhq/mearl/releases/latest)） | 是 |
| 更早的历史版本 | 否 |

## 报告安全漏洞

**请勿通过公开的 GitHub Issue、Pull Request 或讨论区披露尚未修复的安全漏洞。**

请通过 [GitHub Security Advisories](https://github.com/mearlhq/mearl/security/advisories/new) 提交私密报告。报告中请尽量包含：

- 受影响的组件与版本（如 Chrome 扩展、`@mearl/native-host`、`@mearl/client`、`@mearl/mcp-server` 或独立 Provider）；
- 最小可复现步骤、触发条件或概念验证（PoC）；
- 潜在影响范围（例如越权读取站点 Cookie、绕过按域授权、本机 IPC 越权调用等）；
- 如有修复思路，也欢迎一并附上。

维护者会在收到报告后尽快确认并评估影响范围，与报告者同步修复与披露进度。修复发布后，我们会在相应的 Release Notes 或 Security Advisory 中说明细节并致谢（除非报告者希望保持匿名）。

## 架构与权限边界

Mearl 用于让 AI Agent 操作你日常使用的浏览器、桌面应用与手机，因此明确以下信任与权限边界：

- **本机优先的通信边界**：CLI、TypeScript SDK、MCP Server 与 Skills 默认通过本机 IPC 与 Native Host 通信，再经 Chrome Native Messaging、本机 CDP 或已安装的外部 Provider 操作目标环境。页面内容、网络响应、控制台日志与浏览器 Cookie 默认仅在本机流转，不会上传至外部服务器。云端桥接（`@mearl/cloud-connector`）或调用第三方服务的独立 Skill（如图片压缩）均需显式配置或启用。
- **浏览器扩展权限**：Chrome 扩展声明了 `debugger`、`cookies`、`nativeMessaging`、`declarativeNetRequest`、`scripting`、`userScripts` 及剪贴板等权限，用于实现页面交互、网络抓包、实时响应 Mock 与复用登录态。访问站点受按域授权与可选 `<all_urls>` 权限约束；涉及登录、资金或关键提交时，可使用控制会话暂停并交由人工接管确认。
- **外部 Provider 权限**：桌面 App、手机、Firefox 等外部 Provider 不随核心默认启用，需用户显式安装并授予对应系统权限（如 macOS 辅助功能与屏幕录制、Android USB/无线调试、iOS Web 检查器）。
- **Skill 与工具箱隔离**：Skill 的可执行命令运行在隔离的工作环境中；扩展工具箱页面运行在受限的 `sandbox` 页面内，受扩展 CSP 约束，不能直接访问宿主存储，仅通过宿主显式提供的能力接口通信。

## 安全使用建议

- 仅从可信来源安装第三方 Skill、Provider 或 Preset，安装前检查其声明的权限与脚本内容。
- 使用直连 CDP 或 Firefox BiDi 时，避免将调试端口暴露到非本机网络接口。
- 面向包含敏感数据或高风险写入的站点执行自动化任务时，配合按域授权与控制会话人工确认机制。

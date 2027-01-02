# 发布

[English](releases.md) | [简体中文](releases.zh-CN.md)

主仓库为 `mearlhq/mearl`，发布源码统一合入 `main`。在 GitHub Actions 打开 **Publish → Run workflow**，选择 `main` 和 `beta`、`stable` 或 `patch` 通道。

## 发布说明

触发工作流前，按对应通道的对比基线审阅候选提交差异，准备本次发布的简体中文（`notes_zh`）和英文（`notes_en`）说明。工作流会自动把两份正文分别写入同一条 GitHub Release 的 `## 简体中文` 与 `## English` 章节并附上版本比较链接（首次发布链接到对应标签源码），因此正文**禁止**包含 `#`/`##` 标题、重复语言标题、Emoji 或手动比较链接，仅使用纯 `###` 三级标题。

### 通道基线与篇幅

| 通道 | 对比基线（与工作流比较链接一致） | 编写要求 |
| --- | --- | --- |
| `stable`（`X.Y.0`） | 上一个已发布的 `stable` 标签 | 累计汇总本周期所有正式变更，可选 1–2 句开篇概述与 `### 亮点`；合并去重 beta 迭代，**不写**仅在同周期 beta 内引入并修复的回归。 |
| `patch`（`X.Y.Z`） | 同 `X.Y` 线上一个已发布的 `stable` 标签 | 精炼直白（通常 1–5 条），不写开篇概述与 `### 亮点`，直述故障现象、修复结果及必要的升级注意。 |
| `beta`（`X.Y.Z-beta.N`） | 上一个 `X.Y.Z-beta.(N-1)` 标签（`beta.0` 对比上一 `stable`） | 仅写增量改动，不写开篇概述与 `### 亮点`；如有已知限制或重点验证项，可附加 `### 预览说明`。 |

### 固定章节顺序

所有通道统一按以下顺序组织，**无内容的章节直接省略**（不要写「无破坏性变更」等占位语）：

1. `### 升级须知`（适用时**必须置顶**）：涵盖破坏性变更（以 `**破坏性变更**：` 开头）、废弃声明（以 `**废弃**：` 开头）、CLI/SDK/MCP/Preset/Provider/Skill 契约变化、扩展 Manifest 权限变化、Node/系统版本要求提升，以及配置/数据迁移或删除事项。每条须写明**变更内容、受影响范围与具体迁移方式或文档链接**。
2. `### 亮点`（仅 `stable` 可选）：1–3 项核心能力，每项 2–3 句说明带来的价值与使用方式；已在 `### 亮点` 中介绍的内容**不要**在 `### 新增` 或 `### 改进` 中重复列出。
3. `### 新增`：用户可感知的新功能、命令、API 或能力。
4. `### 改进`：非破坏性的体验优化、行为增强与可感知的性能或稳定性提升。
5. `### 修复`：用户可感知的缺陷修复，写明触发场景与异常现象（如「修复 `<场景>` 下 `<异常现象>`」）。
6. `### 预览说明`（仅 `beta` 可选）：预览版已知限制或建议重点验证的流程。

### 收录与排除规则

- **必须收录**：破坏性变更、公开导出增删改、CLI 命令/参数/退出码/输出格式变更、MCP/Preset/Provider/Skill 契约变更、扩展权限或运行时版本要求变更、配置/数据迁移或删除、用户可见的新功能/交互变化/缺陷修复，以及修复安全漏洞、用户可见缺陷或改变运行时要求的依赖升级。
- **应当排除**：无行为变化的内部重构、纯源码测试/CI/脚手架与仓库内部指引（如 `AGENTS.md`）调整、常规依赖或格式更新、不影响实际可用性或布局的细微文案/标点/间距微调、未说明具体改进的空泛描述（如「优化体验」「全面升级」），以及用 commit 哈希、PR 编号或内部文件名替代说明的条目。

### 写作与双语规范

- **组件前缀与单条聚焦**：章节涉及多个端或模块时，以加粗标准名称开头（`Popup`、`DevTools`、`工具箱`、`扩展`、`CLI`、`SDK`、`MCP`、`Native Host`、`Preset`、`Provider`、`Skills`、`安装器`、`Cloud`）。每条只写一项改动，不把多个无关改动用分号塞进同一条。
- **简明具体**：`新增` / `改进` / `修复` 下的条目控制在 1–2 句（约 ≤50 个汉字），精确命令、参数、包名、配置键与公开导出使用反引号。不强制要求截图或媒体附件。
- **双语等价**：`notes_zh` 与 `notes_en` 保持相同的章节顺序、技术范围、升级警告与代码标识，同时各自符合自然语言表达，不做生硬直译。

### 提交与核对

在 Publish 工作流的 `notes_zh` 和 `notes_en` 输入中分别填写两种语言的 Markdown 正文。提交多行说明时，可用 `gh workflow run publish.yml --ref main --json`，通过标准输入传入包含 `channel`、`notes_zh` 和 `notes_en` 的 JSON。发布后核对标签与候选提交、两种语言的正文和比较链接。后续勘误直接编辑 GitHub Release 正文，不重打标签。

<details>
<summary>模板示例（<code>notes_zh</code>）</summary>

```markdown
一句话概述本次正式版的核心主题（仅 `stable` 可选，1–2 句）。

### 升级须知

- **破坏性变更**：移除 `@mearl/native-host/external-page-host` 公开入口。直接导入旧路径的调用方升级前需改为 `@mearl/native-host/page-runtime`，详见迁移文档。

### 亮点

- **Popup 格式化器**：新增内联结构化 JSON Diff，支持按 `D` 钉住基准或一键对比上一份结果，自动展开嵌套 JSON 与 URL Query 参数，并可在独立标签页继续查看。

### 新增

- **Popup**：支持拖拽调整顶栏工具顺序。

### 改进

- **工具箱**：插件权限授权改为直接在 Popup 内弹窗确认。
- **工具箱**：未连接 Native Host 时自动隐藏工具箱目录并跳过拉取。

### 修复

- **DevTools**：修复埋点解析异常导致抓包中断的问题。
```

</details>

## Beta

Beta 是迭代制品。Action 查询所有公开包的 npm 版本，在源码目标版本下选择已发布最大 beta 编号加一（首次从 beta.0 开始），再导出所选源码提交，在独立构建目录同步 npm 包、扩展 Manifest、MCP 元数据及 Skills 目录的版本，再构建、检查、测试和打包。直接从现有提交发布，版本文件只写入导出的构建目录，无需单独的版本提交。

源码由 commit 和预发布标签定位，制品由自动选择的 beta 版本定位。标签中的源码版本字段可保留日常迭代版本。GitHub 预发布包含双语说明、扩展 ZIP 和许可证。工具箱目录 `toolbox.json` 随官网部署。npm 使用 `beta` 标签。

扩展、CLI 检查与稳定版 setup 从官网 `/mearl/config.json` 读取默认更新配置。npm 与 GitHub Release 发布成功后自动部署官网，不等待商店审核提交。普通构建直接读取已部署的 GitHub Pages 配置；stable 和 patch 发布流程传入刚发布的版本，beta 发布保留现有默认更新配置。无法解析时终止部署，保留已上线配置。beta setup 直接下载与自身版本一致的扩展 ZIP。ZIP 下载仍使用不可变的 Release 地址，Release 不附带更新配置。

发布流程代码变更时自动运行仅验证流程：执行完整构建、Node 20.18.0 运行检查、类型检查、测试与打包，保存 Actions artifact；npm 发布与 GitHub 标签、预发布写入只在手动运行时执行。

同一个工作流运行通过 Actions cache 保存版本记录。构建、制品验证与发布分属独立 job：构建完成后保存不可覆盖的 artifact，发布前验证与发布 job 分别下载并校验该制品。发布失败时选择 **Re-run failed jobs**（CLI 为 `gh run rerun <run-id> --failed`），只重试失败阶段，沿用原版本和原字节，不重新构建打包。不要重跑已成功的构建 job 来替换制品；artifact 缺失或过期时停止，核对部分发布状态后开启新运行。构建重试时若版本缓存丢失也会停止。新运行会重新查询已发布记录。当前源码目标版本已正式发布时，beta 自动进入下一个未发布的 patch 版本。

发布使用 npm 受信的 `publish.yml` OIDC 身份。从干净的原源码目录逐个发布已校验 tarball，保留 pnpm 的分支、工作区和远端状态检查。重跑先核对所有已有 npm 版本的完整性摘要；相同产物可跳过，冲突版本会停止。GitHub 标签固定原提交，已有下载附件也须与本次产物一致，不覆盖其他提交或不同附件。

## 独立 Provider

独立 Provider 遵循 Mearl 的[交付约定](../AGENTS.md#agent-delivery)，从各自仓库的 `main` 验证和交付。已发布用户需要新制品才能获得的改动，验收通过后继续发版。仅涉及源码测试、维护文档或 CI 的改动随下次相关发版交付。发布前核对远端候选提交、该提交的 CI、包版本及标签，并验证受影响平台上的实际安装包。

Provider 在自己的 `package.json` 选择未使用的版本。正式大版本和小版本单独提交 `chore: v<version>`，补丁和 Beta 在对应改动提交中更新版本。准备双语发行说明，显式触发各仓库的发布工作流。正式版使用 npm `latest`，Beta 使用 `beta`。发布后核对 GitHub 标签与候选提交、npm 版本及 dist-tag，并确认两处安装包一致。发布失败时核对已有状态并只重试失败的 job，复用已验收制品。

GitHub 上的 Provider 通过 [mearlhq/.github](https://github.com/mearlhq/.github/tree/main/.github/workflows) 复用检查、打包及发布流程。各仓库的 `AGENTS.md` 记录该 Provider 的平台验收和发布入口，仓库内的 `publish.yml` 保留对应 npm 包的受信发布身份。

## 正式版

新的主版本或次版本（`X.Y.0`）在 `main` 手动选择 `stable`。先运行 `pnpm bump <version>` 并审核版本文件，再单独提交 `chore: v<version>`，提交标题中的版本号与根目录 `package.json` 的版本一致。工作流使用这次提交中的正式版本。npm 使用 `latest` 标签。

### PageRuntime 与 Ego 的发布顺序

Mearl 3.3.0 移除了公开入口 `@mearl/native-host/external-page-host`。直接使用旧路径的调用方需要在升级前按 [Native Host 迁移说明](../packages/native-host/README.zh-CN.md#从-external-page-host-迁移) 更新导入和页面授权。确认 npm 已提供包含 `page-runtime` 导出的正式制品后，再更新 Ego Provider 的 `@mearl/native-host` 开发依赖与锁文件，验证干净构建和隔离 Space 的交接后发布 Ego。

### 自动补丁版

在 `main` 手动选择 `patch`。工作流核对公开 npm 包版本和 Git 标签，在最新正式版本线上选择已占用的最大正式版本加一个 patch。候选版本须与源码的主版本和次版本一致，且补丁号至少达到源码版本。例如，源码和最新正式版均为 3.0.0 时选择 3.0.1。若要开启新的主版本或次版本，请使用 `stable` 通道。

直接从现有提交发布，版本号只写入导出的构建目录，无需单独的版本提交。Git 标签指向参与构建的原始提交。npm 使用 `latest` 标签。失败重试沿用原工作流保留的版本和制品。若商店已有同版本的手动上传，先在开发者后台核对该版本的状态和来源。

### 商店提审

`beta` 通道的扩展制品关闭 Analytics。要为 `stable` 和 `patch` 通道启用 Analytics，在仓库的 Actions 设置中添加变量 `VITE_MEARL_ANALYTICS_ID` 和 secret `VITE_MEARL_ANALYTICS_SECRET`。两项均为空时关闭上报。构建会将两项值写入公开的扩展 JavaScript，发布前应让商店隐私披露与实际采集行为一致。

npm 发布和 GitHub Release 完成后，**Submit Chrome Web Store review** 与 **Submit Edge Add-ons review** 用同一份已校验的扩展 ZIP 并行提审（Edge 提审前在临时副本中移除 `manifest.json` 的 `key` 字段）。审核通过后商店自动上架。从 `main` 手动触发的 `stable` 和 `patch` 均执行这一步。

如果 Chrome 商店审核中的版本明确早于本次发布，工作流会撤回旧版本，再上传并提交新版本审核。若同版本已在审核，重跑会沿用现有审核。若有更新的版本在审核，或已有版本审核通过等待上架，工作流会停止并提示检查开发者后台。

在 GitHub 的 `chrome-webstore` Environment 中限定部署分支为 `main`，将发布者 ID 配为变量 `CHROME_WEBSTORE_PUBLISHER_ID`，将获授权的 [Chrome Web Store 服务账号](https://developer.chrome.com/docs/webstore/service-accounts) JSON 配为 secret `CHROME_WEBSTORE_SERVICE_ACCOUNT_JSON`。在 `edge-addons` Environment 中限定部署分支为 `main`，将扩展 Product ID 和 Publish API v1.1 Client ID 配为变量 `EDGE_ADDONS_PRODUCT_ID`、`EDGE_ADDONS_CLIENT_ID`，将 API Key 配为 secret `EDGE_ADDONS_API_KEY`（Microsoft Partner Center 的 API Key 有效期为 72 天，到期前需在后台轮换并更新 secret）。提审失败后先到对应开发者后台确认上传和审核状态。重跑失败的 job 会沿用原制品。

GitHub 扩展附件的下载权限由仓库可见性决定。开发验证可加载本地 `packages/extension/dist_chrome`；发行验证使用同版预发布 ZIP 解压后的目录。

### SkillHub

在 [SkillHub API Keys](https://skillhub.cn/dashboard/keys) 用已实名认证的发布账号创建个人 API Key，并将其保存为仓库 Actions secret `SKILLHUB_TOKEN`。首次同步或补发时，在 GitHub Actions 打开 **Publish Skills to SkillHub → Run workflow**，选择 `main` 并填写已发布的正式标签，例如 `v3.1.0`。

`stable` 和 `patch` 完成 npm 与 GitHub Release 发布后，自动提交该标签下 `skills/<name>/SKILL.md` 对应的全部 Skill。工作流保留各 Skill 的资源，在临时副本中加入 SkillHub 字段并统一为发行版本。提交后在 SkillHub「我的 Skill」查看审核状态。失败可重跑该 job，或手动用同一标签补发。平台确认同账号的同版本已在审核或已通过时，工作流会跳过该项。

### ClawHub

通过 `clawhub login`（或在 [ClawHub](https://clawhub.ai) 账号设置中）获取发布账号的 API Token（本地登录后可用 `clawhub token` 查看），保存为仓库 Actions secret `CLAWHUB_TOKEN`；如需发布到指定组织或发布者 handle，可将 Actions 变量 `CLAWHUB_OWNER` 设为对应 handle。首次同步或补发时，在 GitHub Actions 打开 **Publish Skills to ClawHub → Run workflow**，选择 `main` 并填写已发布的正式标签，例如 `v3.11.1`。

`stable` 和 `patch` 完成 npm 与 GitHub Release 发布后，自动将标签下 `skills/<name>/SKILL.md` 对应的全部 Skill 提交到 ClawHub（slug 沿用 `mearl` 与 `mearl-<name>`，并附上仓库、标签、提交 SHA 与路径来源信息）。若目标版本已发布，工作流会自动跳过该项。

## 自动化验收与跨平台验证

- **PR 与分支 CI（`.github/workflows/ci.yml`）**：Linux 侧覆盖构建、Lint、类型检查、Node 20.18 运行时兼容、Native Messaging 协调校验、单元测试，以及真实 Chrome 上的 `verify-page-runtime`、`verify-ui`（含明暗主题与视口截图产物）、`verify-browser-e2e`（Extension 与 CDP 双通道交互对拍、SDK、MCP stdio、Cloud 回环）和 `verify-website`；Windows 侧覆盖运行时 CLI 与批处理命令校验；合入 `main` 时另跑 Linux 候选 tarball 安装与旧版升级。
- **官网部署门禁（`.github/workflows/website.yml`）**：部署 GitHub Pages 前在真实 Chrome 上运行 `verify-website.mjs`，校验路由、`/en/` 重定向、JSON 配置接口与响应式布局。
- **每日定时跨平台验证（`.github/workflows/nightly-verify.yml`）**：每天定时在 Linux、macOS 与 Windows 上执行候选包安装、旧版升级、真实 Chrome 握手与端到端交互验证。
- **发布前制品门禁（`.github/workflows/publish.yml`）**：发布流程验证与正式发布（`beta`、`patch`、`stable`）均会在发布 npm 之前，用本次打包的真实 tarball 与扩展 ZIP 在 Linux（`verify-native-host-installation.mjs --tarballs --version`）和 Windows（`SMOKE_MODE=candidate smoke-windows.mjs`）完成真 Chrome 安装、握手、交互与清理验证。

构建后可在 macOS 或 Linux 本地直接复跑：

```bash
pnpm verify:e2e -- --artifacts /tmp/mearl-e2e
pnpm verify:ui -- --artifacts /tmp/mearl-ui
pnpm verify:install -- [--chrome <Chrome 路径>] [--tarballs <npm 制品目录>] [--version <版本号>]
```

## Windows 发行包回查

除发布前门禁与每日候选验证外，仍可通过 `gh workflow run windows-smoke.yml --ref main -f version=<已发布的完整-beta-版本>` 对已发布的官方 npm beta 与 GitHub Release 扩展 ZIP 做独立回查，核验纯装包未写入注册、`mearl-native-host --init` 显式注册、Skills 与 MCP 握手、CLI 命名管道页面交互和注册清理，并保存 `windows-runtime-smoke` 证据附件。

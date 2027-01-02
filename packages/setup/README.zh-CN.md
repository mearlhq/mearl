# @mearl/setup

[English](README.md) | [简体中文](README.zh-CN.md)

Mearl 环境的一次性安装、更新、卸载与配置工具。无需先全局安装 setup，要求 **Node.js ≥ 20.18.0**（Windows PowerShell 请使用 `npx.cmd @mearl/setup`）。

```bash
npx @mearl/setup [install] [--local] [--cloud] [--cloud-mode <id>] [--mcp]
npx @mearl/setup update [--local] [--cloud] [--cloud-mode <id>] [--mcp]
npx @mearl/setup uninstall [--local] [--cloud] [--cloud-mode <id>] [--mcp] [--full]
npx @mearl/setup extension [--full] [--force]
npx @mearl/setup extension --extract
npx @mearl/setup preset apply [来源] [--replace-skill <名称>]
npx @mearl/setup preset <update|status|uninstall>
npx @mearl/setup profile install <来源> [--browser <标识或名称>]
npx @mearl/setup plugin [name] <path>
npx @mearl/setup plugin install <skills add 参数...>
npx @mearl/setup plugin uninstall <name>
npx @mearl/setup provider <install|update|uninstall> <package|id> [--skip-skill]
```

## 接入方式

| 接入方式 | 说明 |
| --- | --- |
| Node 进程内 CDP | 安装 `@mearl/native-host` 并将已授权的 CDP 连接传给 `createPageRuntime`，不写扩展注册。 |
| 桌面宿主 IPC | CLI、MCP 与 SDK 通过本机 Unix socket / Windows 命名管道访问宿主，可直连 CDP 或托管浏览器（用 `mearl check --local` 检查）。 |
| Chrome 扩展 | 本机安装/更新会注册 Skills 模式并刷新已有 MCP 注册；MCP 配置向导或 `mearl-native-host --init` 也可显式注册。 |

进程内接口与手工注册选项见 [Native Host](../native-host/README.zh-CN.md)。

## 环境安装、更新与卸载

- **默认与环境组合**：直接运行 `npx @mearl/setup` 等同于 `install --local`。`update` 与 `uninstall` 未指定环境时，自动检测 `PATH` 中已安装的 `mearl-native-host`、`mearl-cloud-server` 与 `mearl-mcp-server`。`--local`、`--cloud`、`--mcp` 可组合；可选云协议通过 Preset 安装后用 `--cloud-mode <id>` 选用（Qoder 配对见 [`@mearl/plugin-qoder`](../../plugins/qoder/README.zh-CN.md)）。
- **版本与镜像源**：`npx @mearl/setup` 使用稳定通道（测试预发行版请指定 `@beta`）。稳定版在 Preset 声明的运行时范围内解析版本（缺省 `latest`），可用 `--target-version <ver>` 或 `--target-line <major.minor.x>` 指定范围内的版本。`@mearl/*` 优先使用用户配置的 `@mearl:registry`（缺省公开 npm），可用 `MEARL_SETUP_REGISTRY` 显式覆盖。
- **包管理器与共享依赖**：已有环境沿用原包管理器与全局前缀。`local` 与 `cloud` 共用一份 `@mearl/client` 和全局 Mearl Skill。`uninstall` 也识别 `npm link` / `dev:link` 开发软链并保留仓库源码。`--mcp` 的客户端配置由 `@mearl/mcp-server` 负责。
- **独立的 Mearl Skill**：如果只有这项安装失败，`install` 仍会完成环境安装，并提示如何补装 Skill。`--skip-skill` 可跳过独立 Skill，不影响 Preset 托管资源。
- **交互、无 TTY 与退出码**：
  - 交互终端保留确认与选择提示；无交互终端下 `install` 自动采用默认项，无需传 `--yes`。
  - 无交互终端执行 `uninstall` 或 `extension`（不含 `--extract`）时必须显式传 `--yes` / `--non-interactive`，否则不做任何改动直接退出。
  - 退出码 `0` 表示操作完成，`1` 表示执行失败，`2` 表示参数或交互模式不适用，`3` 表示 Preset 仍有待完成项。安装和更新按本机组件判断就绪，独立 Skill 安装警告或浏览器同步警告可与 `0` 同时出现。用 `preset status` 查看 `browsers` 中各扩展的状态，处理提示后用 `preset apply` 重试同步。
- **完整卸载（`uninstall --full`）**：除卸载全部环境外，还会逐项卸载所有已注册的 Skill 命令与 Provider；全部成功后停止本地服务并**永久删除整个 `~/.mearl`**（包含本地 Preset、配置、笔记、扩展解压文件与缓存）。单项失败或仍有进程占用时会保留 `~/.mearl`。

## 浏览器扩展

默认的 `install` / `update` 不安装或替换浏览器扩展。首次使用建议先运行 `npx @mearl/setup`，再从商店或离线包加载扩展（见 [安装步骤](../../README.zh-CN.md#开始使用)）。

- **由 setup 管理扩展**：运行 `npx @mearl/setup extension`（加 `--full` 同时安装本机 CLI、Native Host 与 Skill）。会从对应 Release 下载 `mearl-chrome-v*.zip` 并原子解压到 `~/.mearl/chrome-extension`。首次加载或迁移通过浏览器级 CDP（`chrome://inspect/#remote-debugging`）完成；后续更新在确认扩展仍来自 setup 目录后直接替换文件并通过 Native Host reload。商店版、企业策略版或其他目录的扩展默认保持不变，显式传 `--force` 才会接管。
- **手动解压导入**：运行 `npx @mearl/setup extension --extract` 下载并解压到 `~/.mearl/extension-downloads/`，打印路径供 Chrome「加载已解压的扩展程序」选择（无需开启 CDP）。
- **扩展内更新提示**：setup 管理的扩展发现远端新版本后，在 DevTools 面板提示并由用户点击「立即更新」触发校验、原子替换与 reload；Chrome 商店版被动监听 `runtime.onUpdateAvailable` 并由用户点击 reload。
- **跟随扩展自动更新本机环境**：扩展与 Native Host 建联时若进入更高的 `major.minor` 版本线，旧 Host 会在保持连接的同时调用对应版本线的 `@mearl/setup` 更新 `@mearl/native-host` 与 `@mearl/client`，然后退出由扩展重连启动新版本（不降级，不改动 cloud / MCP / 独立 Skill）。

## Preset 与端模拟（App Profile）

- **Preset 管理**：`preset apply [来源]` 接受 URL 或本地文件路径（省略时使用已保存快照重试），准备资源、激活本机选择并同步至已连接扩展；`preset update` 重新拉取当前来源并保留用户覆盖；`preset status` 输出 JSON 诊断；`preset uninstall` 清理 Preset 管理的 Profile、集成与托管插件注册（保留用户独立安装的资源与浏览器权限）。
- **来源与冲突替换**：主动执行 setup 时优先级为「显式 `--preset` → 本机已选 → 已连接浏览器的 HTTPS preset → 发行默认 `MEARL_SETUP_DEFAULT_PRESET`」。重试遇到来源或同名插件冲突时，可显式重复传入 `--replace-skill <名称>` 授权本次替换（不持久化到后续普通更新）。完整流程见 [Preset 安装指南](../../docs/preset-installation.zh-CN.md)。
- **安装独立 Profile**：

```bash
npx @mearl/setup profile install https://example.com/profiles/bundle.json
```

来源支持公开 GitHub `owner/repo[@ref]` 或 `bundle.json` HTTPS 地址，保留当前 Preset；多扩展连接时用 `--browser` 指定目标。也可在扩展快捷设置「客户端 → 新增端模拟」中直接安装。

## Skill 与 Provider

### Skill

> `plugin` 子命令用于安装 Skill 并将其注册为本机 CLI 命令与工具箱入口，命令名保持向后兼容。

```bash
# 从默认官方仓库安装 Skill 并自动注册为 CLI / SDK / MCP 命令与工具箱入口
npx @mearl/setup plugin install browser-tab-manager
mearl tabs summary

# 从第三方仓库安装指定 Skill
npx @mearl/setup plugin install owner/repo --skill my-skill

# 注册本地已有 Skill 目录或入口文件（默认读取 scripts/main.mjs 或 scripts/main.py）
npx @mearl/setup plugin /absolute/path/to/browser-tab-manager
npx @mearl/setup plugin custom ./skills/custom/entry.mjs

# 卸载 Skill 与其注册（位于 ~/.agents/skills/ 的全局 Skill 会先经 skills 工具卸载；手工路径只解除注册并保留源码）
npx @mearl/setup plugin uninstall tabs
```

- 注册名优先级为：显式 `name` → 入口 `name` 元数据 → 目录名。Python 入口要求 `python3 >= 3.9`（可用 `MEARL_PYTHON` 指定，setup 不执行 `pip install`）；JS 入口可导出 `setup({ runCommand })` 在注册前准备依赖，详见 [客户端插件接口](../client/README.zh-CN.md#skill-插件) 与 [插件运行时规范](../../docs/plugin-runtime.zh-CN.md)。
- 两种注册入口均会检查并补齐缺失或版本落后的 `@mearl/client` 与 `@mearl/native-host`，幂等初始化 Skills 模式。可用 `MEARL_SKILLS_PATH` 指定自定义 Skills CLI。

### Provider

```bash
npx @mearl/setup provider install @example/mearl-provider-device
npx @mearl/setup provider update example-device
npx @mearl/setup provider uninstall example-device
```

- setup 通过当前 npm 包管理器管理全局 Provider 包，并读取 `package.json#mearl.provider` 校验登记入口与参数（安装后运行 `mearl <providerId> --help` 查看该版本说明）。若 Provider 声明了配套 `skill`，会在安装、更新和卸载时同步对应全局 Skill（冲突时保留用户已有 Skill，安装/更新可加 `--skip-skill` 跳过）。
- 手动执行 `npx @mearl/setup update` 时也会批量更新已独立登记的 Provider（跳过开发链接与 Preset 锁定项），更新会停止相应 Provider 进程。

## 常用示例

```bash
# 默认安装本地浏览器环境（等价于 install --local）
npx @mearl/setup

# 安装云端 Agent 环境，或同时安装本地与云端
npx @mearl/setup --cloud
npx @mearl/setup --local --cloud

# 自动更新 PATH 中检测到的全部 Mearl 环境
npx @mearl/setup update

# 安装完整本地环境（client、Native Host、Skill 与扩展）
npx @mearl/setup extension --full

# 无交互卸载 / 完整卸载并删除 ~/.mearl
npx @mearl/setup uninstall --yes
npx @mearl/setup uninstall --full --yes
```

原有 Mearl 各运行包的独立 npm/npx 安装方式保持可用；setup 是统一的便利入口。

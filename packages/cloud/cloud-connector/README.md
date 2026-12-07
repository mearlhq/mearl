# @mearl/cloud-connector

[简体中文](README.md) | [English](README.en.md)

本地连接器，用于把云端 Agent 的操作转发到本地 native-host。内置传输为 WebSocket；其他协议由已安装的集成提供。Qoder 的凭据、配对和 SSE 实现在可选的 [`@mearl/plugin-qoder`](../../plugin-qoder/README.md) 中。

## 安装

```bash
npm install -g @mearl/cloud-connector
# 或
pnpm add -g @mearl/cloud-connector
```

## 内置管理模式

连接器同时支持两种生命周期管理方式，二者通过同一份共享注册表互通（见[运行时文件](#运行时文件)），不会对同一个 `server-url` 重复建连：

1. **从浏览器扩展连接** —— 在扩展面板粘贴地址或连接命令，然后点击连接。带 `--autostart` 的命令会显示为末尾带 `#autostart` 的地址，并由 Native Host 申请自启。普通地址由 Native Host 直接启动。
2. **自管理（守护进程）** —— 在终端用 `start` / `stop` 等子命令把连接器作为后台守护进程管理，拥有独立日志文件，便于在无插件面板的场景（如远程机器、排查问题）下使用。

## 使用

```bash
mearl-cloud-connector <server-url> [options]            # 前台运行
mearl-cloud-connector --server-url-file <path> [options] # 从文件读取地址并在前台运行
mearl-cloud-connector <command> [server-url|pid] [options]  # 管理后台守护进程
```

**参数：**

- `server-url` —— `ws://` / `wss://`，或已安装能力声明的 URI。核心不解释插件 URI 的配对参数。

**子命令：**

- `start <server-url>` —— 后台启动守护进程（幂等：已有存活连接器则复用）
- `stop <server-url|pid>` —— 按端点或 `list` / `status` 展示的 PID 停止后台连接器；
  PID 必须与当前连接器注册记录匹配，实例已被替换时不会停止新实例
- `stop --all` —— 停止所有后台连接器
- `restart <server-url>` —— 重启指定连接器
- `status [server-url]` —— 查看连接器健康状态、最近心跳及重试信息；省略
  `server-url` 时汇总全部
- `list` —— 列出所有正在运行的连接器
- `logs <server-url>` —— 打印某连接器日志末尾

**选项：**

- `--foreground` / `-f` —— 前台运行（不守护化）
- `--server-url-file <path>` —— 从文件读取一行 `ws://` 或 `wss://` 地址。单独使用此选项会以前台方式启动。也可以和 `start --autostart`、`stop`、`restart`、`status` 或 `logs` 一起使用。
- `--autostart` —— 与 `start` 一起使用，申请通过 Linux systemd 用户服务在重启后恢复连接。自启不可用时会提示原因，并继续在本次开机期间后台运行。
- `#autostart` —— 可加在 WebSocket 地址末尾，例如 `wss://cloud.example.com/ws?token=xxx#autostart`。终端和扩展都接受这种写法，连接前会剥离标记。
- `--heartbeat <seconds>` —— 心跳间隔（默认 30 秒）
- `--reconnect <ms>` —— 重连间隔（默认 5000 毫秒）
- `--max-reconnect <n>` —— 最大重连次数，-1 表示无限（默认 -1）
- `--connector-id <id>` —— 覆盖本机稳定的 connector ID
- `--name <name>` —— 设置便于识别的 connector 名称（默认主机名）
- `--fail-fast` —— 首次连接失败即退出（供 native-host 探测启动结果）

**示例：**

```bash
# 后台启动一个自管理连接器，拥有独立日志文件（推荐）
mearl-cloud-connector start "wss://cloud.example.com/ws?token=xxx" --name work-mac

# 可选协议示例；须先安装 @mearl/plugin-qoder，按其 README 生成地址
mearl-cloud-connector start "qoder://pair/pairing-code-1234?created=1786723200000"

# 前台运行，仅用于排障或交给 systemd / PM2 等外部进程管理器
mearl-cloud-connector "ws://localhost:8080/ws?token=xxx"

# 查看状态 / 列表 / 日志
mearl-cloud-connector status
mearl-cloud-connector list
mearl-cloud-connector logs "wss://cloud.example.com/ws?token=xxx"

# 停止
mearl-cloud-connector stop "wss://cloud.example.com/ws?token=xxx"
mearl-cloud-connector stop 12345
mearl-cloud-connector stop --all

# 自定义心跳和重连配置
mearl-cloud-connector start "ws://localhost:8080/ws?token=xxx" --heartbeat 60 --max-reconnect 10
```

`status` 将连接器标记为 `starting`、`healthy`、`reconnecting`、`degraded`、`failed`
或 `unknown`。其中 `healthy` 表示进程存活、传输已连接且 WebSocket 最近收到过有效心跳；
旧版本创建、尚未包含连接状态字段的运行记录显示为 `unknown`，重启该连接器后即可补齐。
输出中的 token 会被隐藏。

`start` 会在连接成功后返回，后台进程继续运行。可选配对协议请按对应插件指引提交输出的
`pair` 工具调用；如果配对工具调用已经结束、取消或过期，需要重新生成配对 URL，旧 URL
不能重复使用。

### Linux 重启后自动连接

无扩展的 Linux 浏览器主机装好 Chrome 和 Mearl Native Host 后，把 WebSocket 连接地址存入仅当前用户可读的文件，运行以下命令完成连接和自启。

```bash
npx --yes @mearl/cloud-connector start --autostart --server-url-file "$HOME/.config/mearl/cloud-connector.url"
```

也可以在 `start <server-url>` 后加 `--autostart`。部署环境可以提前设置 `MEARL_CONNECTOR_AUTOSTART=1`，让原有的 WebSocket `start` 命令自动登记。前台命令和一次性配对地址仍沿用各自的启动方式。

连接器把当前版本安装到 `~/.mearl/connector-autostart/`，并在用户服务中写明 Node.js 与 Native Host 所需的路径。连接成功后才启用自启；启动时直接使用用户目录里的运行时。Node.js、Native Host 和 Chrome 的安装位置需要跨重启保留。已有健康连接器可直接登记，下一次启动时由 systemd 接管。

用相同地址执行 `npx --yes @mearl/cloud-connector stop --server-url-file <path>` 可以断开连接并取消其自动恢复。扩展面板中的断开操作也会取消对应的自启。`stop --all` 同时取消所有已登记连接。地址、token 或启动参数变化时，先停止原连接，再执行 `start --autostart`。

无人登录时能否启动取决于平台是否在开机时启动该用户的 systemd 实例，并挂载用户目录。受管镜像重置系统盘时，平台需要让该开机入口在重置后继续生效。用实际维护重启验证，在打开远程桌面之前从控制端启动一个浏览器。

#### 手动配置用户服务

将前台连接器交给操作系统的用户服务管理。把 Node.js、连接器、连接文件和用户服务都放在重启后保留的用户目录中，并使用运行浏览器的同一账号。使用 cloud-server 提供的可重复连接的 WebSocket 地址。如果地址或 token 更新，替换文件中的一行内容，再重启用户服务。一次性配对地址按对应集成的流程重新配对。

1. 例如用 `npm install --global --prefix "$HOME/.local" @mearl/cloud-connector` 把连接器安装到用户目录。运行 `export PATH="$HOME/.local/bin:$PATH"`，再用 `mearl-cloud-connector --help` 确认支持 `--server-url-file`。
2. 在用户目录中创建连接文件，再用编辑器保存 cloud-server 给出的完整 WebSocket 地址。每个文件只写一行地址。

   ```bash
   umask 077
   mkdir -p "$HOME/.config/mearl" "$HOME/.config/systemd/user"
   touch "$HOME/.config/mearl/cloud-connector.url"
   chmod 600 "$HOME/.config/mearl/cloud-connector.url"
   ```

3. 将下面的配置保存为 `~/.config/systemd/user/mearl-cloud-connector.service`。`%h` 指当前用户的 home。按实际安装位置填写 Node.js 和连接器入口的绝对路径，示例假定 Node.js 位于 `~/.local/bin/node`。如果相关工具也安装在用户目录，把二进制所在目录加到 `PATH`。

   ```ini
   [Unit]
   Description=Mearl Cloud Connector

   [Service]
   Type=simple
   Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
   ExecStart=%h/.local/bin/node %h/.local/bin/mearl-cloud-connector --server-url-file %h/.config/mearl/cloud-connector.url
   UMask=0077
   Restart=on-failure
   RestartSec=5s

   [Install]
   WantedBy=default.target
   ```

4. 如果同一地址已有手动启动的连接器，用 `mearl-cloud-connector list` 找到 PID，然后用 `mearl-cloud-connector stop <pid>` 停止该实例，再启用用户服务。

   ```bash
   systemctl --user daemon-reload
   systemctl --user enable --now mearl-cloud-connector.service
   mearl-cloud-connector status
   journalctl --user -u mearl-cloud-connector.service -n 30
   ```

通常用户服务会在登录后启动。需要在登录前恢复时，由平台管理员配置受支持的开机任务，或为该账号启用并持久保留 systemd linger，并确保用户目录在启动时已经挂载。可以用 `loginctl show-user "$(id -un)" -p Linger` 检查 linger。若平台每次重置系统盘，重启后应再次确认该设置仍然生效。禁用自启并停止连接器可运行 `systemctl --user disable --now mearl-cloud-connector.service`。

如果平台没有 systemd 用户服务，也可以让平台提供的登录自启功能运行相同的前台命令。例如，在支持 XDG Autostart 的桌面上，可用 `~/.config/autostart/` 下的 `.desktop` 文件启动，将 `ExecStart` 中的 `%h` 换成实际的 home 路径，并把命令写入 `Exec`。

连接器会在网络恢复后继续重试。连接器状态变为 `healthy` 后，在控制端运行 `mearl browser_list`，确认看到预期的浏览器。图形浏览器还需要桌面会话及已授权的扩展或 CDP 链路，按平台支持的方式在登录后启动。系统盘会被重置时，也要确认浏览器配置和本机 Mearl 环境能在重启后继续使用。

### 编程方式

```typescript
import { CloudConnector } from '@mearl/cloud-connector';

const connector = new CloudConnector({
  serverUrl: 'wss://cloud.example.com/ws?token=xxx',
  connectorName: 'work-mac',
  heartbeatInterval: 30,
  reconnectInterval: 5000,
  maxReconnectAttempts: -1,
  onConnected: url => console.log('connected to', url),
});

connector.connect();

// 优雅关闭
process.on('SIGINT', () => {
  connector.disconnect();
  process.exit(0);
});
```

## 运行时文件

连接器首次运行时会生成稳定的 connector ID，并保存到
`~/.mearl/cloud-connector-identity.json`。名称默认取主机名，可通过 `--name` 或
`MEARL_CONNECTOR_NAME` 设置；ID 可通过 `--connector-id` 或
`MEARL_CONNECTOR_ID` 设置。相同 ID 的新连接会替换旧连接，适合进程重启和网络重连。

每个连接器实例在 `~/.mearl/connectors/` 下按 `server-url` 哈希生成一对文件：

- `<hash>.json` —— 连接记录（含身份、进程、连接状态、最近心跳和重试信息）。daemon
  manager 在拉起子进程后立即写入 `starting` 占位，连接器进程随后持续更新自己的状态；
  删除记录时会核对 PID，避免退出中的旧进程删除新实例记录。读取方会清理已失效的记录。Linux
  还会校验相应的开机记录和进程身份，以识别重启后被复用的 PID。
- `<hash>.log` —— 守护进程日志（`logs` 子命令读取，或 `tail -f` 跟踪）；超过 5MB 会在下次启动时滚动为 `<hash>.log.1`。

native-host 与守护进程 CLI 都通过这套共享路径（由 [`@mearl/daemon-core`](../../daemon-core/README.md) 派生）读取注册表，因此一方启动的连接器另一方也能发现、复用或停止。

> 前台运行（含 native-host 托管）时日志输出到 stdout/stderr，不写独立日志文件；只有守护进程模式才落盘到 `<hash>.log`。

可选协议的认证与配对方式见对应集成文档；核心不读取其凭据。

## 前置条件

1. **安装并初始化本地 Mearl 环境**

   ```bash
   npx @mearl/setup
   ```

   setup 会同步安装 `@mearl/native-host` 与 `@mearl/client`，并完成 Native Messaging 初始化。

   使用本项目的 monorepo 构建产物时，仍需手动初始化：

   ```bash
   mearl-native-host --init
   ```

2. **确保 Chrome 浏览器正在运行**，且：
   - 已安装 Mearl 浏览器插件，或
   - 已在 `chrome://inspect/#remote-debugging` 启用远程调试（Chrome 145+）

## 架构

```
云端 Agent
  ↓
@mearl/client
  ↓
@mearl/cloud-server
  ↓ (WebSocket)
@mearl/cloud-connector (本进程)
  ↓ (Unix Socket)
@mearl/native-host
  ↓
Chrome Extension / CDP
```

已安装的连接协议使用同一生命周期和状态回调；具体拓扑由插件说明。

## 注意事项

- 连接器需要保持运行才能转发云端请求。被 native-host 托管时，连接器以 `detached` 方式启动，会**在插件重载/更新后继续存活**；自管理时由 `start`/`stop` 子命令掌控生命周期。
- 前台模式若想交给外部进程管理器（systemd / PM2）托管，加 `--foreground` 让其在前台运行并由管理器负责守护重启。
- 支持断线自动重连（可在配置中调整）；瞬时断连期间连接记录会保留，仅在进程退出时清除。
- 云端响应超过单条消息上限时会返回结构化错误并保持连接。截图过大时可指定元素范围，
  或使用 `format: "jpeg"` 和较低的 `quality` 重试。

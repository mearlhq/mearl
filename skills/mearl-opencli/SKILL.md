---
name: mearl-opencli
description: 使用 Mearl 的浏览器扩展或直连 CDP 加载、查询、更新和执行 OpenCLI 格式的网页/接口站点适配器（PUBLIC/COOKIE/HEADER/INTERCEPT/UI）。适用于用户要求运行 opencli 站点命令或复用 OpenCLI 社区/私有网页适配器；普通网页操作继续使用 Mearl，桌面或 Electron 应用请使用 Mearl desktop Provider 或 CDP。
install:
  description: 安装并注册 OpenCLI 站点适配器兼容插件
  command: npx @mearl/setup plugin "$SKILL_DIR"
version: "3.16.0"
---

# Mearl OpenCLI 适配器

通过 `mearl opencli site ...` 在 Mearl 上运行 OpenCLI（`jackwener/opencli`）格式的网页与接口站点适配器，无需安装 OpenCLI CLI、Chrome 扩展或后台 daemon。浏览器会话、标签页复用与按域授权统一走 Mearl。

## CLI 命令

```bash
mearl opencli list
mearl opencli search hackernews
mearl opencli info hackernews top
mearl opencli hackernews top --limit 5
mearl opencli update
mearl opencli probe https://api.example.com/v1/items
mearl opencli keepalive list
mearl opencli keepalive add https://example.com/api/me --interval 30 --name Example
mearl opencli keepalive ping
mearl opencli keepalive pause Example
mearl opencli keepalive resume Example
mearl opencli keepalive remove Example
```

也兼容 `mearl opencli site hackernews/top --limit 5` 写法。与宿主选项同名的适配器参数或复杂入参，可通过 `--payload` 传入：

```bash
mearl opencli --payload '{"command":"site","input":{"tokens":["hackernews/top"],"args":{"limit":5}}}'
```

- `site update` 固定从官方 `jackwener/opencli` 克隆或快进更新到 `~/.mearl/opencli/opencli`，有本地修改或 origin 不符时停止。
- 扫描顺序（同名由后者覆盖）：`~/.mearl/opencli/opencli/clis` → `~/.mearl/opencli/opencli/src/clis` → `~/.opencli/clis` → `~/.mearl/opencli/clis`。
- 仅支持网页与接口类策略（`PUBLIC` / `COOKIE` / `HEADER` / `INTERCEPT` / `UI`）；`LOCAL` / `DESKTOP` / `DAEMON`、OpenCLI 内部媒体下载模块（`@jackwener/opencli/download/*`，视频/音频下载请改用 Mearl 社区 `video-downloader` Skill）与复杂 Playwright 选择器语法糖（如 `xpath=`、`>>`、`:has-text`）会明确报错退出。
- `probe <url>` 仅作开发期只读 GET 诊断（先从本机 Node 发起无 Cookie GET，再走浏览器 `COOKIE` 请求），辅助确定适配策略，不作为运行时自动降级兜底。
- 运行 TypeScript（`.ts`）适配器需要 **Node.js ≥ 22.13.0**（使用 Node 内置类型剥离，零第三方依赖）；`.js`/`.mjs` 适配器兼容 Node.js ≥ 20.18.0。转译结果按内容哈希缓存在 `~/.mearl/opencli/.cache/`，可随时删除清理。

## 安全与信任边界

- OpenCLI 适配器是在**本机 Node.js 进程**中执行的 JavaScript/TypeScript 代码，具备当前宿主的本地运行权限，不同于仅在页面主世界运行的 `mearl-bbrowser` 脚本。
- `site list` 与 `site search` 仅做静态扫描；**`site info` 与 `site run` 都会在本机 Node 进程加载执行适配器模块顶层代码**，请勿对未审核文件调用 `site info` 或 `site run`。
- 仅从受信任的官方仓库或你审核过的本地 `clis` 目录运行适配器。
- CLI 来源允许显式传入本地文件路径调试；非 CLI 来源（如 MCP `plugin_invoke`）禁止传入任意本地文件路径，仅允许调用已纳入扫描目录的适配器。
- 缺少目标域名权限时由 Mearl 扩展按域弹窗授权并复核标签页 origin 防漂移。

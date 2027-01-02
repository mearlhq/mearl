# 探索 Mearl Skills

[English](README.md) | [简体中文](README.zh-CN.md)

点击卡片标题查看用法。安装内置 `mearl` 主 Skill 运行 `npx @mearl/setup`；安装其他独立官方 Skill 运行 `npx @mearl/setup plugin install <Skill ID>`。

- [Mearl（主 Skill）](mearl/SKILL.md)

  引导 Agent 通过 CLI、CDP 与 Provider 操作网页、调试请求和日志、实时 Mock，以及控制桌面原生应用与手机。

  `mearl`

## 开发与调试

- [设计走查](design-overlay/SKILL.md)

  提供网页标尺、栅格、测距与取色，并支持叠加设计稿做视口像素差异对比。

  `design-overlay`

- [AI 油猴](agent-monkey/SKILL.md)

  兼容 Tampermonkey 的用户脚本管理器，支持 Agent 创建调试与工具箱管理。

  `agent-monkey`

- [Web 终端](web-terminal/SKILL.md)

  用 `mearl terminal` 读取浏览器里的终端、发送控制键，并在支持的终端获取脚本退出码。

  `web-terminal`

- [Host 管理](host-manager/SKILL.md)

  分组管理本机 `/etc/hosts` 与 macOS `/etc/resolver`，支持远程订阅、一键切换与 DNS 缓存刷新。

  `host-manager`

## 效率与工具箱

- [沉浸式翻译](immersive-translate/SKILL.md)

  通过本机模型或浏览器翻译网页，边浏览边看双语对照。

  `immersive-translate`

- [标签管理](browser-tab-manager/SKILL.md)

  汇总并分组标签页，清理 Mearl 控制的标签页。

  `browser-tab-manager`

- [格式转换](format-converter/SKILL.md)

  本地自动识别并转换时间戳、常见编解码（Base64 / URL / JWT）、颜色、进制与哈希。

  `format-converter`

- [记事本](notes-memory/SKILL.md)

  记笔记、添加图片附件，让 Agent 在不同会话间复用记忆。

  `notes-memory`

- [图片压缩](tinypng-compress/SKILL.md)

  在工具箱粘贴或拖入 PNG、JPEG 或 WebP 图片，通过 TinyPNG 压缩后下载。

  `tinypng-compress`

## 生态适配器

按需接入外部社区的现成站点脚本，直接复用 Mearl 登录态与按域授权。

- [OpenCLI 适配器](mearl-opencli/SKILL.md)

  通过 Mearl 运行 OpenCLI 格式的网页/接口站点适配器（1,200+ 社区命令），内置工具箱试用与后台登录态保活。

  `mearl-opencli`

- [bb-browser 适配器](mearl-bbrowser/SKILL.md)

  通过 Mearl 扩展或 CDP 运行 bb-browser 站点适配器，支持社区库浏览、按域授权与工具箱一键试用。

  `mearl-bbrowser`

## 社区 Skills

由社区维护的独立扩展 Skill，安装方式与官方 Skill 一致，也可直接在 Mearl 工具箱的「安装工具 → 社区」中一键安装。

- [视频下载](https://github.com/F-loat/mearl-skills/blob/main/skills/video-downloader/SKILL.md)

  通过本地 `yt-dlp`、`ffmpeg` 与当前标签页播放流直取，下载 Bilibili、抖音、Instagram、YouTube 等视频与音频，支持工具箱一键安装依赖。

  `video-downloader`

## 安装 Skills

### 在 WorkBuddy 中安装

在 WorkBuddy 的技能市场（[SkillHub](https://skillhub.cn/skills?keyword=mearl&sortBy=stars)）搜索 `mearl` 即可直接安装 Mearl 主 Skill 与各独立 Skill。安装完成后，直接让 Agent 帮你完成 Mearl 配置即可开始使用，无需手动执行命令。

### 通过 ClawHub 安装

在 [ClawHub](https://clawhub.ai) 中搜索 `mearl`，或直接通过 CLI 安装主 Skill（独立 Skill 的 slug 为 `mearl-<Skill ID>`）：

```bash
npx clawhub install mearl
```

### 通过 CLI 安装

安装核心 `mearl` 主 Skill 与本机组件：

```bash
npx @mearl/setup
```

用 Mearl setup 安装其他独立官方 Skill 并注册插件，例如安装设计走查：

```bash
npx @mearl/setup plugin install design-overlay
```

从第三方仓库安装时显式指定仓库与 Skill 名：

```bash
npx @mearl/setup plugin install <owner/repo> --skill <skill-id>
```

工具箱和 Node 插件需要兼容的 Mearl 本地组件。图片压缩会把图片上传到 TinyPNG。安装来源可指定发行标签，以固定 Skill 版本。

## 安装后如何使用

不同 Skill 根据自身形态提供以下一种或多种入口（具体参数和示例点击上方卡片查看对应 `SKILL.md`）：

- **Agent 对话触发**：直接向已安装对应 Skill 的 Agent 描述需求（例如「用 Mearl 打开页面并抓包」或「整理当前浏览器标签页」），Agent 会自动按 `SKILL.md` 指引调用命令。
- **终端 CLI 直接调用**：带插件命令的 Skill 注册后会挂载为 `mearl` 子命令，可用 `--help` 查看全部动作，例如：

```bash
mearl terminal --help
mearl convert --help
mearl notes --help
```

- **Chrome 扩展工具箱**：带可视化界面的 Skill（如格式转换、记事本、图片压缩、设计走查）安装后会自动出现在 Mearl 扩展弹窗的「工具箱」中，点开即可通过表单操作。

## 查找其他 Skills

列出仓库中可安装的 Skills：

```bash
npx skills add mearlhq/mearl --list
```

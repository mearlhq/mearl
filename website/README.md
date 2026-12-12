# 产品官网

[简体中文](README.md) | [English](README.en.md)

官网包含产品概览，以及安装、首个 Agent 任务、浏览器连接、网页自动化、网页调试、带登录态的请求、设备与 App 模拟、桌面与手机、EgoLite、Skill 插件和 bb-browser 适配器的独立指南。默认使用简体中文。语言切换链接指向对应的英文页面，英文首页为 `en.html`，其余英文页面位于 `en/`。两种语言默认跟随浏览器配色，也支持手动切换。

标准扩展首次安装时会打开 `packages/preset/installation-site.json` 中 URL 下的 `installed.html`，默认为 `https://mearlhq.github.io/mearl/`。欢迎页包含工具栏、DevTools 和 Agent 配置说明。

```sh
pnpm dev:website
pnpm build:website
```

静态产物为 `website/dist/`。Astro 使用配置站点 URL 的路径作为 base。默认 `installation.json` 为 `{"schemaVersion":1}`；没有引导配置时，欢迎页显示本地说明。

官网插图、图标和分享图由 TPS 托管。`dev` 和 `build` 会按 [assets.json](assets.json) 下载缺失或校验不符的图片，校验 SHA-256 后缓存到 `public/` 和 `src/assets/`。发布后，访客从官网加载图片。安装 Skill 时无需下载这些文件。

替换图片时，先上传原图，确认公网地址返回的格式和内容符合预期，再更新清单中的 URL 和 SHA-256。更新设备插图时，同步修改仓库根目录两份 README 中的深浅色图片地址。

普通构建直接读取 GitHub Pages 的 `config.json`，获取离线 ZIP 版本和下载地址，无需 GitHub API 或 CLI 认证。stable 和 patch 发布流程通过 `MEARL_EXTENSION_RELEASE_VERSION` 传入刚发布的版本，刷新 Pages 配置。预览无法获取配置时仍提供 Chrome 应用商店入口；完整构建会失败，避免发布空的更新配置。

参考页面在构建时直接编译 `src/lib/reference-docs.mjs` 列出的仓库 Markdown。更新站内内容时，直接修改中英文原稿。编译会将已纳入站点的文档链接指向对应页面，其余仓库相对链接指向 GitHub 源文件。

内容先交代读者能得到什么，再归纳支撑结论的能力或关键选择，最后展开示例和参考细节。中英文介绍页和指南都遵循这个顺序。

产品定位为「面向 Agent 的浏览器工作环境」。首页围绕执行任务、观察请求与日志、模拟条件验证、沉淀 Skill 展示完整流程；示意案例应明确标注，避免与真实运行记录混淆。安装叙事遵循 setup → 选择浏览器接入方式 → 验证任务，扩展是接入日常浏览器的可选方案。具体能力按连接方式与 Provider 的支持范围说明。

## 部署配置

构建网站时，`MEARL_INSTALLATION_CONFIG` 接收安装目录的 JSON 内容。可以从本地文件读取：

```sh
MEARL_INSTALLATION_CONFIG="$(cat /path/to/installation.json)" pnpm build:website
```

安装目录示例：

```json
{
  "schemaVersion": 1,
  "guide": {
    "url": "https://guide.example.test/installed.html"
  }
}
```

引导 URL 必须使用与公网官网不同的 HTTPS origin。探测到可访问时，公网官网在导航栏下方显示横幅，用户可点击进入自定义官网。「关闭」在当前标签页会话内隐藏横幅，「不再提示」会记住此浏览器中的选择。

将 Pages 的部署来源设为 GitHub Actions。`Deploy installation website` 工作流在 `main` 收到涉及官网代码、构建依赖、站内参考文档或部署配置的推送时自动运行。其他推送跳过官网工作流。更新仓库密钥后也可以手动运行。

工作流读取可选仓库密钥 `MEARL_INSTALLATION_CONFIG`，在构建时校验，再将配置后的产物上传至 GitHub Pages。未设置密钥时使用默认配置。部署配置会在发布的 `installation.json` 中公开，不得包含凭据或机密数据。

## 环境检测

官网通过跨域 `HEAD` 探测引导地址。请求使用 `no-cors` 模式，跟随重定向，省略凭据，禁用缓存并携带新的查询值。浏览器返回不透明响应时，官网将其视为网络可达。HTTP 状态和响应内容对官网不可见。连接失败、五秒内未收到最终响应或无法静默探测时，横幅保持隐藏。

公网官网在已取得 Local Network Access 授权时自动检测引导地址。未获授权时，支持权限策略的浏览器在禁用本地网络权限的 iframe 内检测，兼容经代理访问的 HTTPS 引导。其他支持地址空间限制的浏览器仅自动探测公共 IP 空间。离开页面时取消探测。

网站是安装入口。已安装的能力包必须在网站关闭或离线时继续运行。网页到扩展的安装桥是独立集成步骤。

## 定制扩展欢迎页

构建团队扩展时，通过一个 HTTPS 官网目录 URL 指定欢迎页，支持子路径。

```sh
MEARL_WEBSITE_URL=https://team.example.com/mearl/ pnpm --filter @mearl/extension... build
```

本地可在 `packages/extension/.env.local` 中设置 `MEARL_WEBSITE_URL`；该文件不提交。发布工作流读取同名 GitHub 仓库变量。进程环境变量优先于本地配置。

首次安装时，扩展向该目录下的 `installed.html` 发送不带凭据的 `no-cors HEAD` 请求，跟随重定向。五秒内完成请求时打开团队欢迎页，否则打开公网欢迎页。探测不依赖团队官网的 Manifest 主机权限，不读取响应内容或 HTTP 状态；不透明响应也表示网络可达。

团队欢迎页打开后，如果浏览器与可连接的本机服务均未选择 Preset，扩展从该欢迎页同目录下的 `public-installation.json` 选择第一项。读取目录需要团队官网的 Chrome 站点权限。权限不足时，扩展在安装弹窗中请求读取目录或启用所选能力所需的权限。现有权限齐全时，直接安装浏览器组件。用户也可以在团队官网手动选择 Preset，或运行 setup 命令。

团队构建在 Manifest 中声明配置官网的 HTTPS 站点权限。Chrome 已授予该权限时，首次自动安装和从该欢迎页手动启用都直接读取该站的能力目录。手动启用仍需在弹窗确认，所选能力的其他站点权限按需申请。

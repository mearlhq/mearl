# @mearl/app-profiles

[English](README.md) | [简体中文](README.zh-CN.md)

App Profile 用于在浏览器中模拟指定移动端 App 的 WebView 环境——包括 User-Agent、版本号、JSBridge 桥对象、可调设置、scheme 路由和容器行为。`@mearl/app-profiles` 负责校验、编译 Profile 并应用设置覆盖。

## 快速开始

最快的方式是使用 [App Profile Creator](../../skills/mearl-profile-creator/SKILL.md) Skill，把客户端 UA 样本、桥方法文档或已有配置交给 Agent 生成并验证：

```bash
npx skills add https://github.com/mearlhq/mearl --skill mearl-profile-creator --global
```

如果你希望手工编写或接入自有构建流程，按下面三步即可完成一个最小可用的 Profile：**定义 Profile JSON → 生成 `bundle.json` 清单 → 安装并打开新标签页验收**。

## 最小示例

新建 `profiles/webview.json`，至少声明名称、版本与各平台的 `uaTemplate`（`{v}` 会替换为 `defaultAppVersion`）：

```json
{
  "name": "example-reader/webview",
  "label": "Example Reader WebView",
  "appName": "example-reader",
  "defaultAppVersion": "1.0.0",
  "uaTemplate": {
    "ios": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 ExampleReader/{v}",
    "android": "Mozilla/5.0 (Linux; Android 17; {deviceModel}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/152.0.0.0 Mobile Safari/537.36 ExampleReader/{v}"
  },
  "uaTokens": [],
  "globals": {},
  "bridges": [],
  "activeEvents": [],
  "actions": {
    "open": [],
    "close": [],
    "title": [],
    "systemInfo": [],
    "protocol": [],
    "noop": []
  },
  "schemes": []
}
```

在包根目录生成 `bundle.json`，记录每个资源文件的 `sha256` 与 `byteLength`，并在 `contributions.appProfiles` 中登记 Profile 路径：

```json
{
  "schemaVersion": 1,
  "id": "example-reader",
  "version": "1.0.0",
  "requires": { "mearlApi": "^1" },
  "resources": {
    "profiles/webview.json": {
      "sha256": "<profiles/webview.json 的 sha256>",
      "byteLength": 742
    }
  },
  "contributions": {
    "appProfiles": ["profiles/webview.json"]
  }
}
```

需要模拟自定义 JSBridge 回调或页面容器交互时，可在 `contributions.pageRuntimes` 中关联页面运行时脚本，并在 Profile 中通过 `pageRuntime` 绑定。完整清单字段与运行时写法见[端模拟开发参考](../../skills/mearl-profile-creator/references/app-profile.md)、[资源清单](../../docs/browser-bundles.zh-CN.md)和[能力包模型](../../docs/capability-model.zh-CN.md)。

## 安装与验证

支持从公开 GitHub 仓库（`owner/repo[@ref]`）或完整 HTTPS `bundle.json` 地址独立安装到目标浏览器：

```bash
# 1. 安装 Profile 到带 Mearl 扩展的浏览器（按提示在扩展中确认来源授权）
npx @mearl/setup profile install 'https://example.com/example-reader/bundle.json' --browser '<browser-id>'

# 2. 在能力目录中确认 Profile 已注册并查看其元信息
mearl get_capabilities --browser '<browser-id>' --payload '{"app":"example-reader/webview"}'

# 3. 打开新标签页，在首屏导航前启用 Profile 进行验收
mearl tab_open --browser '<browser-id>' --payload '{"url":"https://example.com","reuse":"never","appProfile":"example-reader/webview","os":"android"}'
```

在受控页面确认首屏请求的 `User-Agent`、`navigator.userAgent` 与预期 JSBridge 行为是否生效；验证完毕后可用 `set_app_profile`（传 `enabled: false`）清除模拟状态。

## Agent 能力发现与 usage 声明

Agent 通过 `mearl get_capabilities`、SDK `getCapabilities()` 或 MCP `browser_manage`（`operation: "capabilities"`）查询当前目标浏览器的能力目录：

- 默认返回支持的动作、设备预设和已安装 App 摘要；传 `{ "app": "package/app" }` 可按需展开桥方法、可调设置和默认版本。
- 目录状态为 `partial` 或 `unsupported` 时不能据此断言 App 未安装，`available=false` 的条目不可启用。
- 方法按声明分组：`responses` 为固定回包，`noop` 为成功空实现，`behaviors` 为模拟行为；这些仅代表页面可见模拟，不证明真实原生登录或支付可用。

每个 Profile 可在定义中声明可选的 `usage` 字段，帮助 Agent 了解模拟边界和配套文档（浏览器包与 Node/Skill 插件共用同一格式）：

```json
{
  "usage": {
    "description": "WebView 与桥接行为模拟",
    "limitations": ["真实设备授权需要对应的宿主能力"],
    "skills": ["example-skill"],
    "documentation": [{ "title": "使用说明", "url": "https://example.com/docs" }]
  }
}
```

`usage` 最大 4 KiB：`description` 最多 512 字符，`limitations` / `skills` / `documentation` 各最多 8 项，文档链接仅接受无凭据的 HTTPS URL。查询只读取已安装元数据，不执行插件刷新、不打开文档、不安装 Skill，也不暴露桥接脚本或固定回包内容。

## 宿主编译 API

宿主集成方可直接调用 `@mearl/app-profiles` 校验并编译已安装的 Profile 定义：

```ts
import { resolveAppProfileDefinition, type AppProfile } from '@mearl/app-profiles';

export function compileInstalledApp(definition: AppProfile) {
  return resolveAppProfileDefinition(definition, { os: 'android' });
}
```

- `resolveAppProfile` / `resolveAppProfileDefinition` 接收已校验的动态定义，保留桥、设置与 `pageRuntime` 描述，不执行能力代码；定义与选项会复制并绑定 `revision`，插件升级不直接改写活动文档。
- `resolveAppProfileUpdate`、`rebuildAppProfileConfig` 与 `updateAppProfileSetting` 维护显式选项、设备外观和方法覆盖的优先级（宿主传入 Preset 默认值，用户已有选择优先）。
- 同一份资源清单中的多个 Profile 可共用 `settingsGroup`，以便在设备外壳的底部手势条配置页里切换；每个环境仍可通过各自的 Profile ID 独立选用。

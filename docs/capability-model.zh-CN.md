# 3.x 能力包模型

[English](capability-model.md) | [简体中文](capability-model.zh-CN.md)

能力包（Capability Package）是面向 Preset 作者的内部构建单元，包含可安装的实现、功能声明和默认配置。Preset 负责选择能力包、启用环境和默认覆盖，用户覆盖单独保存。面向终端用户，核心扩展概念收敛为 **Preset**（整体托管底座能力与默认设置）、**Skill**（按需单装的功能扩展）与 **Provider**（按需单装的目标驱动）；通用能力包不提供脱离 Preset 的独立 CLI 安装流程，跨团队组合通过 Preset `extends` 实现。`setup profile install` 是端模拟（App Profile）的受限单包特例，底层存储（`BrowserBundleStore` / `PresetInstallationStore`）继续保留独立资源隔离，以保护独立端模拟配置与底层 SDK 调用方。具体规则以源码中的协议定义、清单校验逻辑和纯计算模块为准。

```mermaid
flowchart LR
  B[包清单与资源] --> P[准备并校验确切资源图]
  C[Preset 与用户覆盖] --> P
  P --> S[安装快照与资源对象]
  S --> D[按快照生成能力目录]
  D --> E[扩展沙箱与受控页面]
  D --> N[Node 宿主]
```

## 声明与配置

包清单使用 `schemaVersion: 1`、确切 `id/version`、可选 `requires.mearlApi`、`resources`、可选 `defaults` 和可选 `contributions`。每个资源声明真实 SHA-256 与字节数；清单引用的资源必须位于包内。`appProfiles` 可省略，纯解析器或 Agent 包不需要空数组。

`defaults` 是该包的模块配置对象，例如 `{ "gateway": "https://api.example.com", "timeout": 30 }`。两端采用同一条合并链：

```text
bundle.defaults
  → preset.defaults.capabilities[packageId]
  → userOverrides.capabilities[packageId]
```

对象递归合并，数组、标量和 null 替换。只持久化用户实际指定的覆盖；更新包默认值和 Preset 默认值时，未覆盖的选项随之更新。`configure({})` 清除全部用户覆盖，包括能力配置。没有单独的 `nodeConfig` 通道。

## 贡献

| 字段 | 说明 |
| --- | --- |
| `appProfiles` | 端模拟 JSON 配置资源路径列表 |
| `pageRuntimes` | 受控页面安装器；导出 `install(config)` |
| `browserRuntimes.extension` | 扩展后台工厂；声明入口与 hook 到处理器的绑定 |
| `nodeRuntimes[host]` | 对应 Node 宿主的工厂与 hook 绑定 |
| `extension` | 功能声明 JSON 的资源路径 |
| `requestUi` | 现有请求详情、链接、登录和保存位置的声明 |
| `browserViews` | 请求导入、用例、抓包启动器和控制器的视图资源 |
| `browserControls` | 网络控制选项资源 |
| `headerWidgets` | Popup 与 DevTools 顶栏状态徽章及下拉弹层视图资源 |

`extension` 资源示例：

```json
{
  "schemaVersion": 1,
  "operations": {
    "identity.panel": { "hook": "identity.panel", "setting": "accountsEnabled" }
  },
  "logins": {
    "accounts": { "url": "https://accounts.example.com/login", "title": { "en": "Accounts" } }
  }
}
```

每个 operation 必须绑定同包的浏览器运行时；同名 operation 或 login 的多个提供者导致冲突，不能由加载顺序决定归属。Preset 的 `defaults.extension` 仅用于配置，不能声明或重定向 `operations/logins`。

## 运行位置

包的贡献决定它支持的位置：浏览器运行时、页面运行时、端模拟配置和界面贡献支持 `browser`，Node 运行时支持 `node`；仅包含通用数据的包可用于两端。

Preset 的 `packages[id].targets` 可选，用于启用支持位置的子集。省略时从包推导；显式请求不支持的位置会被拒绝。安装快照的 `packageTargets` 保存本次解析结果，离线恢复无需重新读取来源。资源校验再次核对所选端与实际贡献。每个位置的包依赖必须能在该位置满足。

浏览器独立准备会读取未指定 targets 的包清单以发现位置，不下载已确认仅用于 Node 的资源。Node-only 包的资源失败不会影响一个明确只选择 browser 的包图；整套安装仍校验全部所选资源。

## 能力目录与调用

`browserCapabilityRegistry` 负责来源、安装、授权协调及状态；`browserCapabilityCatalog` 从同一份已校验快照派生配置、App 目录、视图和运行时索引。目录按快照对象复用，各部分按需解析，单独的视图错误不会由请求详情读取代为触发。目录不持久化第二份可独立修改的声明。

一次配置驱动的操作固定同一份快照，服务默认值与处理器选择均从该快照读取；用户开关、域名授权与 Chrome 权限仍在相应执行边界检查。

`NativeCapabilityHooks` 集中定义核心 Node hook 的输入、结果和工厂类型。调用方通过 hook 名获取类型。使用扩展动态定义的接口时，需显式调用 `requireCustom`。通过浏览器消息传递的数据会在运行时校验结构。

通用资源选择使用 `CapabilitySelection/CapabilitySnapshot/CapabilityActivation`，由 Browser 与 Node 共用；实际执行器按各自运行环境实现。Node 更新先验证全部目标资源，再复用代码和有效配置均未变化的模块，最后原子切换绑定表。旧调用保留已接受处理器。

## 对象存储与引用

浏览器使用新的 `mearl-capabilities-v3` IndexedDB：

| Store | 内容 |
| --- | --- |
| `bundles` | 包身份、清单、来源、revision 与总资源大小；不保存资源字节 |
| `objects` | `{ sha256, bytes }`，全部资源按摘要唯一保存 |
| `resourcePins` | 活动文档或控制器对确切代码的引用 |
| `preset` | 活动资源图、安装关联及并发令牌 |

读取元数据与资源在同一事务快照中进行，取出后再次校验大小和摘要。更新和卸载的事务按最终包引用与活动引用回收对象；只有最后一个引用释放后才删除代码。配额按唯一对象字节计算，包、页面与后台模块不重复计费。

并发修改仍使用 revision 比较；准备失败保留原选择。两端激活分别确认，Skills 和 Provider 的外部安装可部分完成并显式恢复，不能伪装成一个跨进程原子事务。

## 安装格式与共享偏好

浏览器使用当前清单与对象存储格式保存已接受资源；Preset 配置按 `bundle.defaults → preset.defaults.capabilities → userOverrides.capabilities` 合并。安装器与 Node 宿主使用相同的 `MEARL_CAPABILITY_DIR`。


视图的普通偏好设置按包和 slot 划分命名空间。编辑器通过 `shared` 共享的设置仅限于 `editor.highlight`（session）以及 `json.viewMode`、`json.shortcuts` 和 `code.shortcuts`（local）。宿主校验 slot、作用域和已声明名称，视图不能选择任意宿主存储键。

## v2 能力包与 Preset 协议

`@mearl/preset/capabilities` 提供 v2 能力包协议（`schemaVersion: 2`），将宿主扩展底座与上层 Preset 装配清单解耦：

- **包内共享原语**：能力包统一声明 `runtimes`（`browser` / `node` / `page`）、`settings`（布尔或枚举设置项，保留系统设置保护）、`auth`（登录入口，其他贡献通过 `authRef` 引用）与 `operations`（宿主命名 RPC，绑定同包浏览器运行时），并可在包级 `permissions.origins` 声明自身域名需求。
- **运行与界面贡献**：`controllers` 声明无头 Offscreen 控制器；`ui.views`（DOM 槽位）与 `ui.headerWidgets`（原生顶栏外壳 + 显式 `capabilities: ["pageOverlay"]`）共享 `SandboxViewSpec` 契约，其中 `shared` 偏好仅限白名单槽位；`ui.controls` 声明 `tab`/`global` 原生控件并对 `networkRoutes` 保持全局独占资源锁；`ui.request` 提供 `apiLink`、`fieldDecorators`（同字段冲突拒绝）、多包可共存的 `detailSections`/`actions` 与 `caseSaver`。视图、顶栏弹层与控制器声明的 `permissions` 必须被同包 `permissions.origins` 覆盖。
- **纯数据资产**：`appProfiles`、`toolCatalogs`、`rulePresets`、`queryPresets` 直接归属能力包。
- **Preset v2 装配清单**：`PresetManifest`（`schemaVersion: 2`）将不可被用户覆盖的 `management` 与 `description` 置于顶层，将 `packages`、`skills`、`providers` 拆分为独立组件类型，使用 `bindings.appProfiles` 处理短 App ID 映射与冲突裁决，并将 `defaults` 严格划分为与用户 `overrides` 同构的 `{ host, packages }` 两桶。
- **统一快照与双路径发布**：`PresetSnapshotV2` 使用显式 `scope: "all" | "browser"` 区分全量图与浏览器投影，聚合 Preset 与全部所选包的 `resolvedOrigins`；站点目录 `installation-v2.json`（`schemaVersion: 2`）声明部署信任上限 `allowedOrigins`，通过 `verifyPresetOriginsWithinAllowed` 校验子集关系。本地存储（`PresetInstallationStore.applyV2`、`BrowserBundleStore.activatePresetV2`）支持检测存量 v1 安装记录并通过 `migrateV1OverridesToV2` 自动迁移扁平用户覆盖。

## 验证

重点回归包括：包/Preset/用户三级配置、用户覆盖清除与停用后恢复；功能声明的归属与冲突；自动位置推导、依赖和离线图；对象去重、损坏隔离、并发冲突及最后引用回收；Node 无关更新的处理器身份、失败回滚和活动会话。

请按根目录的 [AGENTS.md](../AGENTS.md) 进行构建和检查。浏览器和 Node 共用的协议定义必须在没有 Node 全局变量的环境下通过检查。更多宿主细节见 [浏览器能力](browser-services.zh-CN.md)、[安装协调](preset-installation.zh-CN.md) 和 [Node 能力](node-capabilities.zh-CN.md)。

# Mearl 界面设计规范（DESIGN.md）

适用于 Mearl 扩展（工具栏 Popup、Sidepanel、DevTools 面板、Options 设置页、独立扩展页与对话框）以及 Skill 工具箱沙箱页面。**凡改动 UI、新增弹窗/提示/表单或调整样式，动手前必须先读本文件。**

## 1. 强制复用清单（禁止重造轮子）

**优先直接复用已有组件；新增组件或改变用户交互路径前先确认。**

| 能力 | 扩展 UI（`packages/extension`） | 沙箱工具页（`skills/*/assets/toolbox`） | 禁止做法 |
| --- | --- | --- | --- |
| 弹窗 / 对话框 | 必须使用 `Modal`、`ModalHeader`、`ModalContent`、`ModalFooter`（`src/pages/panel/components/modal/Modal.tsx`）；含 `topLayer` 统一保持直角无外框 + `shadow-2xl`，底栏高度不得高于顶栏（底栏按钮用 `size="sm"`，不额外叠加垂直 padding） | 使用页面内 `<dialog>` 或简洁卡片，并同步通知宿主 `page-modal` | 禁止手写 `fixed`/`absolute` 遮罩 `div`、手写 `×` 字符关闭按钮、给 `Modal` 外壳加圆角/外框、无入场/退场动画弹窗 |
| Toast 提示 | 必须使用 `showToast`（`src/pages/panel/utils/toast.ts`） | 必须使用 `window.mearl.invoke('host.toast', ...)` | 禁止在组件内自建浮动提示条 |
| 图标 | 统一使用 `lucide-react`（常规 `h-4 w-4`，标题栏/工具栏 `h-3.5 w-3.5`，紧凑 `h-3 w-3`） | 优先单色内联 SVG（`currentColor`），仅品牌图使用显式颜色 | 禁止混用 Unicode 符号（如 `×`、`✓`）充当操作图标 |
| 操作按钮 | 设置页与弹窗统一使用 `Button`（`src/pages/options/components/Button.tsx`，支持 `primary` / `secondary` / `danger` 与 `loading`） | 沿用相邻工具页的按钮高度（28–32 px）和圆角（4–6 px） | 禁止同一表单内按钮高度、字号不齐；禁止用 `className` 覆盖 `Button` 的背景或边框色（`clsx` 不会合并冲突的 Tailwind 类） |
| 复制按钮 | 统一使用 `CopyButton`（`src/pages/panel/components/CopyButton.tsx`） | 沿用单色图标按钮与 toast 反馈 | 禁止在组件内重复实现剪贴板状态与定时器 |

### 扩展内通用按钮样式

- **主操作按钮**：`bg-blue-600 text-white hover:bg-blue-700`（带 `disabled:opacity-50` 与提交中 `LoaderCircle`）。
- **次操作按钮**：`border border-border bg-bg-primary text-text-secondary hover:bg-bg-hover hover:text-text-primary`。
- **标题栏图标按钮**：`rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary`。

## 2. 真实可用的语义 Token（严禁编造类名）

### 扩展 Tailwind Token（定义于 `packages/extension/src/global.css`）

- **背景**：`bg-bg-primary`、`bg-bg-secondary`、`bg-bg-list`、`bg-bg-hover`、`bg-bg-selected`、`bg-toolbar`
- **文字**：`text-text-primary`、`text-text-secondary`、`text-accent-blue`
- **边框**：`border-border`、`border-toolbar-border`
- **状态/告警**：`bg-warning-bg` / `border-warning-border` / `text-warning-text` / `text-warning-btn`，以及标准 Tailwind 状态色（`emerald-600/400`、`amber-600/400`、`red-500`、`blue-600`）
- **字号**：`text-3xs`（9px）、`text-2xs`（10px）、`text-xxs`（11px）、`text-xs`（12px）、`text-sm`（14px），全部基于 `rem` 随根字号缩放

> 严禁凭记忆编造未在 `global.css` 中声明的类名（如 `bg-action-primary`、`text-action-primary-text` 等）；不确定时先查 `packages/extension/src/global.css`。

### 沙箱工具页 CSS 变量

- 独立 Skill 工具页使用打包的 HTML/CSS/JS 与宿主注入的 `--mearl-*` 变量（表面、文字、边框、主色、状态色），同时兼容浅色与深色主题，不硬编码黑白灰底色。

## 3. 选同类界面作参照

| 要决定的事 | 现有参照 |
| --- | --- |
| 设置卡片的密度和对齐 | 设置页的「Agent 服务」及相邻卡片。比较外边缘、水平内边距、标题和说明的位置。 |
| 设置表单的控件尺寸 | 「外部服务」使用的[默认按钮](packages/extension/src/pages/options/components/Button.tsx)。同行的输入框和提交按钮沿用它的字号和高度，随设置字号一起伸缩。 |
| 对话框的边界和操作区 | 嵌入式对话框使用现有 [Modal](packages/extension/src/pages/panel/components/modal/Modal.tsx)：列表/编辑器/设置等撑满型面板用 `size="fullscreen"`（Popup 与宽屏均保持 `90% × 90%` 留白，不铺满全屏）；表单/配置/确认类弹窗用 `size="default"`（限宽 `max-w-xl` 且高度自适应，上限 `90vh`）。独立全页同样居中定宽卡片，正文可滚动，底部操作区保持可见。 |
| 颜色、边框和暗色主题 | [全局语义变量](packages/extension/src/global.css)。沿用同一用途的背景、文字、边框和选中态。 |

局部改动优先参考同一宿主里解决相似任务的界面。相邻卡片沿用相同的边线和视觉节奏，高度随内容调整；双列/多列信息卡（如组件选择、偏好开关）使用 `flex-col gap-1` 顶部对齐，禁止使用 `justify-between` 导致同行折行时单行描述被顶到底部；可勾选卡片的未选中复选框使用 `bg-bg-primary` 与清晰边框（悬停时高亮边框），避免用 `bg-bg-secondary` 显得像禁用态。宽版可以横向排列信息和操作，窄版优先保留输入空间。改变字号或语言后，标题和动作仍应清楚可辨。

## 4. 操作、状态与键盘体验

- **按用户意图组织操作**：同一目标用同一个提交动作，更新期间保持按钮宽度并显示 `loading`，结果通过通用 toast 反馈。扩展页内点击按钮本身已是前景用户手势，申请 Chrome 站点权限时直接触发 `chrome.permissions.request`，不额外插入中间确认弹窗（仅外部网页发起时保留来源确认）。
- **状态稳定不跳高**：进入配置页前先预拉预览数据，初始 loading 保持稳定最小高度（如 `min-h-64`）；提交或授权期间保留当前视图并在主按钮上显示 `loading`，不卸载正文与底栏。区分加载中、未配置、失败、部分就绪与已就绪；可恢复失败提供明确重试，并保留用户已填输入。主流程不暴露协议细节、request ID 或原始堆栈。
- **键盘路径完整**：焦点清晰可见，`Enter` 提交表单，`Esc` 关闭弹窗，关闭对话框后焦点返回触发控件。

## 5. Skill 工具箱页面规范

- 实现新工具页前先查看同类已有工具页，对齐信息密度、字号、控件尺寸与交互状态。
- 工具箱页面服务于人，CLI 命令服务于 Agent。复用底层业务能力，草稿、选中态、预览等纯 UI 状态默认留在浏览器内存；仅在有明确重开需求时才持久化。沙箱页通过 `window.mearl.invoke` 使用宿主能力，不直接操作浏览器存储。
- Node 侧持久化（`~/.mearl/plugins/<name>/`）仅用于明确业务数据（记录、配置、后台任务、本地依赖），须采用原子写入并明确清理策略。
- 继承宿主根字号，常规正文 `0.75rem`、区块标题 `0.875rem`、控件高度 28–32 px、圆角 4–6 px、间距 8–12 px。
- 同时适配 Popup 与独立标签页实际 iframe 宽高（计入宿主标题栏）：短表单在 Popup 单屏内完成，外边距 12 px、间距 8–12 px、不重复渲染宿主标题、内容区内部可滚动且主操作始终可见；独立页可适当放宽并设置合理最大宽度。
- 提供清晰 placeholder、可见焦点/选中态、拖拽/粘贴反馈、进行中进度、出错保留输入与明确成功态。

## 6. 实际界面审阅

1. 动手前找到最相近的现有参照，明确这次要改善的点。
2. 改完后在实际宿主中查看渲染效果，同时检查 **Popup 与独立标签页两种尺寸** 及 **浅色与深色两种主题**（DOM 单测不能代替视觉验收）；脚本切主题截屏时须等 CSS 颜色过渡完成，避免截到过渡中间帧。
3. 核对弹窗动画、按钮底色与对比度、文字截断/溢出、边距对齐与主要交互路径，发现偏差先自行修正。
4. 仅当人工反馈沉淀出可复用的长期规则且本文件尚未覆盖时，再补充到对应小节。

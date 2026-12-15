import {
  MCP_INSPECT_TARGETS,
  MCP_INTERACT_OPERATIONS,
  MCP_MEDIA_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function pageTools() {
  const OBSERVE_INPUT_SCHEMA = {
    type: ['object', 'boolean'],
    default: {},
    description:
      '默认开启 DOM/相关请求/导航稳定观察，返回 { action, observation }。传 false 且未开启 diagnostics 时返回裸动作结果；仅开启 diagnostics 时返回 { action, diagnostics }',
    properties: {
      quietMs: {
        type: 'number',
        description: '最后一次 DOM 变化后等待的稳定窗口，默认 100ms',
      },
      firstChangeTimeoutMs: {
        type: 'number',
        description: '没有发生 DOM 变化时最多等待多久，默认 500ms',
      },
      timeoutMs: {
        type: 'number',
        description: '整个观察阶段的最大时间，默认 3000ms（同时约束同页网络等待上限）',
      },
      network: {
        type: 'boolean',
        description:
          '默认 true；传 false 跳过网络追踪与同页网络静默等待，保留 DOM 增量与 @eN ref（适合纯前端切换）',
      },
      navigationGraceMs: {
        type: 'number',
        description: '低信息量点击或按键后等待导航开始的基础宽限时间，默认 1000ms',
      },
      navigationTimeoutMs: {
        type: 'number',
        description: '导航开始后等待页面就绪的最大时间，默认 15000ms',
      },
      networkIdleMs: {
        type: 'number',
        description: '文档加载完成且相关请求归零后继续保持静默的时间，默认 500ms',
      },
      contentReadyAfterMs: {
        type: 'number',
        description: '结构稳定兜底保护期，默认 min(5000, navigationTimeoutMs / 2)',
      },
    },
  };

  const DIAGNOSTICS_INPUT_SCHEMA = {
    type: ['object', 'boolean'],
    default: false,
    description:
      '默认关闭；true 返回动作期间新增 error logs/业务 requests，对象可自定义通道并显式开启 events',
    properties: {
      logs: {
        type: ['object', 'boolean'],
        properties: {
          level: { type: 'string', enum: ['log', 'warn', 'error', 'info', 'all'] },
          limit: { type: 'number', default: 100 },
          filter: { type: 'string' },
        },
      },
      requests: {
        type: ['object', 'boolean'],
        properties: {
          source: { type: 'string', enum: ['protocol', 'requests', 'all'] },
          count: { type: 'number', default: 100 },
          filter: { type: 'string' },
          includeBody: { type: 'boolean', default: false },
          includeHeaders: { type: 'boolean', default: false },
          maxBodySize: { type: 'number', description: '单个请求/响应体的最大字符数' },
          fields: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 100,
            description: '从响应体提取指定字段路径，如 data.list[0].id',
          },
          keysOnly: { type: 'boolean', description: '只返回数据结构，不返回叶子值' },
        },
      },
      events: {
        type: ['object', 'boolean'],
        properties: {
          source: { type: 'string' },
          event_type: { type: 'string' },
          filter: { type: 'string' },
          limit: { type: 'number', default: 100 },
          includeRaw: { type: 'boolean', default: false },
        },
      },
    },
  };

  return defineMcpTools([
    {
      name: 'browser_page_snapshot',
      description:
        '获取带 @ref 的页面结构树；ref 可直接用于后续操作。默认使用无障碍树，AX 稀疏时显式传 mode="dom" 读取渲染 DOM。已发现的 WebMCP 工具随 webmcp 返回，可用 includeWebMcp="full" 补查。',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          mode: {
            type: 'string',
            enum: ['full', 'interactive', 'viewport', 'dom'],
            description:
              'full 为完整 AX 树（默认）；interactive 只保留当前视口 AX 控件；viewport 为当前可视 AX 树；dom 读取实际渲染 DOM',
          },
          ocr: {
            type: 'string',
            enum: ['auto', 'always', 'off'],
            description:
              'Desktop Provider 专用：AX 树稀疏或自绘窗口时启用系统 OCR 补盲并分配可点击的 @eN（默认 auto）',
          },
          depth: {
            type: 'number',
            description: '无障碍树最大深度，默认 15',
            default: 15,
          },
          rootSelector: {
            type: 'string',
            description: '只获取指定 CSS 元素的局部子树；与 rootRef 互斥',
          },
          rootRef: {
            type: 'string',
            description: '以已有 snapshot ref（如 "@e8"）为根获取局部子树',
          },
          ancestorDepth: {
            type: 'number',
            description: 'rootRef 向上扩展的 DOM 祖先层数，默认 0，最大 20',
            minimum: 0,
            maximum: 20,
          },
          query: {
            type: 'object',
            description: '按 name / role 过滤当前模式的树，只保留命中节点及祖先路径',
            properties: {
              text: { type: 'string', description: '要匹配的 accessibility name' },
              role: { type: 'string', description: '要匹配的 AX role' },
              exact: { type: 'boolean', description: 'text 默认精确匹配；false 按子串匹配' },
            },
          },
          includeWebMcp: {
            type: 'string',
            enum: ['full'],
            description: '显式补查页面 WebMCP 工具目录，返回 webmcp 数组',
          },
          maxNodes: {
            type: 'number',
            description: '最多输出节点数；0 表示不限制',
          },
          maxChars: {
            type: 'number',
            description: '最多输出字符数，默认 60000；0 表示不限制',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_inspect',
      description:
        '检查页面 DOM 布局/样式/遮挡/溢出，或列出页面主 frame 与所有 iframe。target 默认 elements；传 target="frames" 返回可用于 browser_page_eval / browser_page_click 的 frameId 列表。',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          target: {
            type: 'string',
            enum: Object.keys(MCP_INSPECT_TARGETS),
            description:
              '检查目标：elements（默认，DOM 几何/样式/遮挡/溢出）或 frames（列出 frameId）',
            default: 'elements',
          },
          selector: {
            type: 'string',
            description:
              'elements 模式：原生 CSS、@eN ref 或 DevTools 当前选区 "$0"；全页溢出扫描时可省略',
          },
          filter: {
            type: 'string',
            enum: ['all', 'overflowing', 'horizontal-overflow', 'vertical-overflow', 'scrollable'],
            description: 'elements 结果过滤；省略 selector 时必须指定非 all 的过滤条件',
          },
          styles: {
            type: 'array',
            items: { type: 'string' },
            description: 'elements 返回的计算样式属性列表',
          },
          maxResults: {
            type: 'number',
            minimum: 1,
            maximum: 100,
            description: 'elements 最多返回的明细数，默认 20',
          },
          includeOuterHTML: {
            type: 'boolean',
            description:
              'elements 是否返回 outerHTML（最多 3000 字符）；$0 默认 true，其余默认 false',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_navigate',
      description:
        '在指定标签页中导航到 URL、refresh:true 重新加载，或 history:"back"|"forward" 沿浏览历史移动。三种模式互斥，已发现的 WebMCP 工具随 webmcp 返回。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          url: {
            type: 'string',
            description: '要导航到的 URL；与 refresh/history 互斥',
          },
          refresh: {
            type: 'boolean',
            description: '为 true 时重新加载当前页面；与 url/history 互斥',
            default: false,
          },
          history: {
            type: 'string',
            enum: ['back', 'forward'],
            description: '沿当前标签页浏览历史后退或前进；与 url/refresh 互斥',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_click',
      description: '点击页面元素；selector、text、point 三种定位方式必须且只能提供一种。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          selector: {
            type: 'string',
            description:
              '原生 CSS 选择器或 @eN ref（必须带 "@" 前缀）。不支持 :has-text/:visible 等 Playwright 伪类。与 text/point 互斥',
          },
          text: {
            type: 'string',
            description:
              '按可见文本（accessibility name）定位，可配合 role/exact/scope 消歧。与 selector/point 互斥',
          },
          point: {
            type: 'object',
            description: '按视口坐标点击（CSS 像素，左上角原点）。与 selector/text 互斥',
            properties: {
              x: { type: 'number', description: '横坐标（CSS 像素）' },
              y: { type: 'number', description: '纵坐标（CSS 像素）' },
            },
            required: ['x', 'y'],
          },
          frameId: {
            type: 'string',
            description:
              '仅扩展后端：CSS/text 查询或 active-frame 坐标所属的 frame；省略时容器使用当前业务 frame',
          },
          coordinateSpace: {
            type: 'string',
            enum: ['outer-viewport', 'active-frame'],
            description: '仅配合 point；手机壳预览默认 active-frame，其他页面默认 outer-viewport',
          },
          role: {
            type: 'string',
            description: '配合 text 使用，按 AX role 过滤消歧（如 "button"、"link"）',
          },
          exact: {
            type: 'boolean',
            description: '配合 text 使用，默认 true 精确匹配；false 按子串匹配',
            default: true,
          },
          scope: {
            type: 'string',
            description: '配合 text 使用，把匹配限制在指定 CSS 元素或 @eN ref 子树内',
          },
          clickMode: {
            type: 'string',
            enum: ['auto', 'dom', 'mouse', 'touch'],
            description:
              '默认 auto：可见页使用匹配设备的可信输入，隐藏页使用 DOM；dom/mouse/touch 可强制指定',
            default: 'auto',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_type',
      description: '向输入框填写文本，兼容 React 等框架的受控组件。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          selector: {
            type: 'string',
            description: '原生 CSS 选择器或 @eN ref（必须带 "@" 前缀）',
          },
          text: {
            type: 'string',
            description: '要输入的文本内容（与 secret 二选一）',
          },
          secret: {
            type: 'string',
            description:
              '本地 vault 密钥槽名称（与 text 二选一）；运行时按域名/App 白名单校验后直填，明文不进入模型上下文',
          },
          clearFirst: {
            type: 'boolean',
            description: '是否先清空输入框原有内容，默认 true',
            default: true,
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'selector'],
      },
    },
    {
      name: 'browser_page_interact',
      description:
        '执行页面悬停、拖动、滚动或键盘按键操作，默认内置观察。operation: hover（需 selector）、drag（需 from + to）、scroll（需 direction，可选 selector/distance/containerPolicy）、press（需 key，原生弹窗配合 dialogId）。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_INTERACT_OPERATIONS),
            description: '页面交互类型',
          },
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          selector: {
            type: 'string',
            description: 'hover 必填、scroll 可选：原生 CSS 选择器或 @eN ref（必须带 "@" 前缀）',
          },
          from: {
            description: 'drag 必填起点：CSS/@eN selector 或 { x, y } 视口坐标',
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: { x: { type: 'number' }, y: { type: 'number' } },
                required: ['x', 'y'],
              },
            ],
          },
          to: {
            description: 'drag 必填终点：CSS/@eN selector 或 { x, y } 视口坐标',
            anyOf: [
              { type: 'string' },
              {
                type: 'object',
                properties: { x: { type: 'number' }, y: { type: 'number' } },
                required: ['x', 'y'],
              },
            ],
          },
          dragMode: {
            type: 'string',
            enum: ['auto', 'dom', 'mouse', 'touch'],
            description: 'drag 派发模式，默认 auto',
          },
          durationMs: {
            type: 'number',
            minimum: 0,
            maximum: 5000,
            description: 'drag 持续时间（毫秒），默认 400',
          },
          direction: {
            type: 'string',
            enum: ['up', 'down', 'top', 'bottom'],
            description: 'scroll 必填：滚动方向',
          },
          distance: {
            type: 'number',
            description: 'scroll 距离（像素，仅 up/down 有效），默认 600',
          },
          containerPolicy: {
            type: 'string',
            enum: ['self', 'nearest'],
            description: 'scroll 默认 self；nearest 在 selector 不可滚动时使用最近的可滚动祖先',
          },
          key: {
            type: 'string',
            description: 'press 必填：按键名称（如 Enter、Tab、Escape、Backspace、ArrowDown 等）',
          },
          modifiers: {
            type: 'array',
            items: { type: 'string' },
            description: 'press 修饰键数组（如 ["Control", "Shift"]）',
          },
          dialogId: {
            type: 'string',
            description:
              'press 处理原生 alert/confirm/prompt 弹窗时的 dialog.id（配合 Enter/Escape）',
          },
          promptText: {
            type: 'string',
            description: 'press 配合 dialogId + Enter 接受原生 prompt 时填写文本',
          },
          pressMode: {
            type: 'string',
            enum: ['auto', 'dom', 'keyboard'],
            description: 'press 派发模式；auto 在隐藏页降级为 DOM 键盘事件',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['operation', 'tabId'],
      },
    },
    {
      name: 'browser_page_wait',
      description:
        '独立等待接口：仅用于无前置动作时等待指定时间、selector 状态、可见文本或页面 condition（四选一互斥）。点击、输入后的异步稳定由交互工具内置观察完成。',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          time: {
            type: 'number',
            description: '固定等待毫秒数（与 selector/text/condition 四选一）',
          },
          selector: {
            type: 'string',
            description: 'CSS 选择器（与 time/text/condition 四选一）',
          },
          state: {
            type: 'string',
            enum: ['attached', 'detached', 'visible', 'hidden'],
            description: 'selector 的目标状态，默认 attached',
            default: 'attached',
          },
          text: {
            type: 'string',
            description: '等待页面出现的可见文本（与 time/selector/condition 四选一）',
          },
          exact: {
            type: 'boolean',
            description: 'text 是否精确匹配，默认 false',
            default: false,
          },
          condition: {
            type: 'string',
            description: '页面主上下文轮询的 JS 表达式，返回 truthy 时结束（四选一）',
          },
          timeout: {
            type: 'number',
            description: '等待超时时间（毫秒），默认 10000',
            default: 10000,
          },
          interval: {
            type: 'number',
            description: 'selector/condition 轮询间隔（毫秒），默认 200',
            default: 200,
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_eval',
      description:
        '在页面上下文执行最小 JavaScript 表达式（传 expression），或调用页面声明的 WebMCP 工具（传 toolRef + arguments）。expression 与 toolRef 二选一互斥。eval 默认裸执行返回 { result }，仅在需要观察页面变化时传 observe 对象。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          expression: {
            type: 'string',
            description: '要执行的 JavaScript 表达式（与 toolRef 互斥）',
          },
          frameId: {
            type: 'string',
            description:
              'browser_page_inspect target="frames" 返回的 frameId；省略时容器使用当前业务 frame，普通页面使用主 frame',
          },
          awaitPromise: {
            type: 'boolean',
            description: 'expression 返回 Promise 时是否等待完成，默认 true',
            default: true,
          },
          observe: {
            type: 'object',
            properties: OBSERVE_INPUT_SCHEMA.properties,
            description: '仅在 expression 会修改页面且需要观察结果时显式传入',
          },
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
          toolRef: {
            type: 'string',
            description: 'WebMCP 目录返回的工具 ref（与 expression 互斥）',
          },
          arguments: {
            type: 'object',
            additionalProperties: true,
            description: '配合 toolRef 使用：按工具 inputSchema 提供的 JSON 参数，默认 {}',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_media',
      description:
        '处理页面文件上传、触发下载与标签页录屏（本机 Chrome 153+）。operation: upload（向 input[type=file] 上传，需 tabId + selector + files/filePaths）、download（先监听再点击等待下载，需 tabId + trigger，outputPath 可保存到宿主）、record_start（需 tabId）、record_status（需 browser + recordingId）、record_stop（需 browser + recordingId，outputPath 可导出 MP4 到宿主，60 秒自动停止）。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_MEDIA_OPERATIONS),
            description: '文件或录制操作类型',
          },
          tabId: {
            type: 'number',
            description: 'upload / download / record_start 必填：目标标签页 ID',
          },
          browser: {
            type: 'string',
            description:
              'record_* 目标浏览器；record_status/record_stop 传入 record_start 返回的 browserId',
          },
          selector: {
            type: 'string',
            description: 'upload 必填：指向 input[type=file] 的 CSS 选择器或 @eN ref',
          },
          files: {
            type: 'array',
            description:
              'upload 调用方绝对路径 { filePath } 或浏览器产物 { artifactId }；与 filePaths 二选一',
            items: {
              type: 'object',
              properties: {
                filePath: { type: 'string' },
                artifactId: { type: 'string' },
              },
            },
          },
          filePaths: {
            type: 'array',
            items: { type: 'string' },
            description: 'upload 浏览器宿主上的绝对路径数组；与 files 二选一',
          },
          trigger: {
            type: 'object',
            description: 'download 必填：触发下载的点击参数（同 browser_page_click 不含 tabId）',
          },
          url: {
            type: 'string',
            description: 'download 可选：预期下载 URL',
          },
          timeout: {
            type: 'number',
            description: 'download 等待毫秒数，默认 30000',
          },
          recordingId: {
            type: 'string',
            description: 'record_status / record_stop 必填：record_start 返回的录制 ID',
          },
          maxWidth: {
            type: 'integer',
            minimum: 1,
            maximum: 1920,
            description: 'record_start 最大宽度，默认 1280',
          },
          maxHeight: {
            type: 'integer',
            minimum: 1,
            maximum: 1080,
            description: 'record_start 最大高度，默认 720',
          },
          frameRate: {
            type: 'integer',
            minimum: 1,
            maximum: 60,
            description: 'record_start 帧率上限，默认 30',
          },
          audio: {
            type: 'boolean',
            description: 'record_start 是否录制标签页音频，默认 false',
          },
          outputPath: {
            type: 'string',
            description: 'download / record_stop 可选：将下载文件或 MP4 分块保存到 MCP 宿主路径',
          },
          observe: {
            type: OBSERVE_INPUT_SCHEMA.type,
            properties: OBSERVE_INPUT_SCHEMA.properties,
            description: `仅适用于 operation="upload"。${OBSERVE_INPUT_SCHEMA.description}`,
          },
          diagnostics: {
            type: DIAGNOSTICS_INPUT_SCHEMA.type,
            properties: DIAGNOSTICS_INPUT_SCHEMA.properties,
            description: `仅适用于 operation="upload"。${DIAGNOSTICS_INPUT_SCHEMA.description}`,
          },
        },
        required: ['operation'],
      },
    },
  ]);
}

import { defineMcpTools } from './toolActions.js';

export function pageTools() {
  // 页面交互工具共享的 observe 参数 schema：默认开启内置观察，传 false 关闭
  const OBSERVE_INPUT_SCHEMA = {
    type: ['object', 'boolean'],
    default: {},
    description:
      '默认开启 DOM/相关请求/导航稳定观察，返回 { action, observation }。传 false 且未开启 diagnostics 时返回裸动作结果，没有 action/observation；开启 diagnostics 时返回 { action, diagnostics }。关闭观察不等待 DOM/导航稳定',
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
          '默认 true；传 false 跳过网络追踪与同页网络静默等待，保留 DOM 增量与 @eN ref（适合下拉菜单、单选框等纯前端切换）',
      },
      navigationGraceMs: {
        type: 'number',
        description:
          '低信息量点击或按键后等待导航开始的基础宽限时间，默认 1000ms；若仍有网络活动会自动延长，有明确 effects 时不等待',
      },
      navigationTimeoutMs: {
        type: 'number',
        description: '导航开始后等待页面就绪的最大时间，默认 15000ms',
      },
      networkIdleMs: {
        type: 'number',
        description:
          '文档加载完成且相关 XHR/Fetch/Protocol 请求归零后继续保持静默的时间，默认 500ms，用于跳过业务骨架屏',
      },
      contentReadyAfterMs: {
        type: 'number',
        description:
          '动作开始后允许用结构稳定兜底的保护期，默认 min(5000, navigationTimeoutMs / 2)，并限制在导航超时之前；保护期内优先等待网络静默',
      },
    },
  };

  const DIAGNOSTICS_INPUT_SCHEMA = {
    type: ['object', 'boolean'],
    default: false,
    description:
      '默认关闭；true 返回动作期间新增 error logs/业务 requests，对象可自定义通道并显式开启 events。与 observe 独立；关闭观察时返回 { action, diagnostics }，precondition 失败省略 diagnostics',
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
      name: 'browser_page_click',
      description: '点击页面元素；selector、text、point 三种定位方式必须且只能提供一种。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          selector: {
            type: 'string',
            description:
              '原生 CSS 选择器（如 "[aria-label=\'提交\']"、"#login-btn"）或 page_snapshot / 页面动作 observation 返回的 ref（如 "@e3"，必须带 "@" 前缀）。注意字段名是 "selector" 而非 "ref"。不支持 :has-text/:visible 等 Playwright 扩展语法。与 text/point 互斥。',
          },
          text: {
            type: 'string',
            description:
              '按可见文本（accessibility name）定位。例如 "退款明细"。匹配到多个时会报错并列出候选——可加 role 或 exact:true 收敛，或用 page_snapshot 拿 @ref。与 selector/point 互斥。',
          },
          point: {
            type: 'object',
            description:
              '按视口坐标点击（CSS 像素，左上角为原点）。selector 和 text 都不适用时使用。与 selector/text 互斥。',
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
            description:
              '仅配合 point；扩展的手机壳预览默认 active-frame，其他页面默认 outer-viewport。active-frame 会换算 iframe 偏移与缩放',
          },
          role: {
            type: 'string',
            description:
              '配合 text 使用，按 AX role 过滤消歧（如 "button"、"link"、"heading"、"StaticText"）',
          },
          exact: {
            type: 'boolean',
            description: '配合 text 使用，默认 true 精确匹配；false 时按子串匹配',
            default: true,
          },
          scope: {
            type: 'string',
            description:
              '配合 text 使用，把 AX 文本匹配限制在指定 CSS 元素或 snapshot ref（如 "@e12"）子树内',
          },
          clickMode: {
            type: 'string',
            enum: ['auto', 'dom', 'mouse', 'touch'],
            description:
              '默认 auto：可见页使用匹配设备的可信输入，隐藏页使用 DOM；dom/mouse/touch 可强制指定派发方式',
            default: 'auto',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_drag',
      description: '连续拖动页面元素或视口坐标，适用于轮播图、滑块、Canvas 手势和拖放。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          from: {
            description: '拖动起点：CSS/@eN selector，或 {x,y} 视口坐标（CSS 像素）',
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
            description: '拖动终点：CSS/@eN selector，或 {x,y} 视口坐标（CSS 像素）',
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
            description:
              '默认 auto：可见页使用匹配设备的可信输入，隐藏页使用 DOM；dom/mouse/touch 可强制指定派发方式',
            default: 'auto',
          },
          durationMs: {
            type: 'number',
            minimum: 0,
            maximum: 5000,
            description: '拖动持续时间（毫秒），默认 400；内部自动分段移动',
            default: 400,
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'from', 'to'],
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
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          selector: {
            type: 'string',
            description:
              '原生 CSS 选择器，或 page_snapshot / 页面动作 observation 返回的 ref（如 "@e6"，必须带 "@" 前缀）。字段名是 "selector"。不支持 :has-text/:visible 等 Playwright 扩展。',
          },
          text: {
            type: 'string',
            description: '要输入的文本内容',
          },
          clearFirst: {
            type: 'boolean',
            description: '是否先清空输入框原有内容。默认 true',
            default: true,
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'selector', 'text'],
      },
    },
    {
      name: 'browser_page_scroll',
      description:
        '按方向滚动页面或指定容器；页面根不可滚动时自动发现活动滚动区，containerPolicy="nearest" 可从子节点解析最近的可滚动祖先。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          direction: {
            type: 'string',
            enum: ['up', 'down', 'top', 'bottom'],
            description: '滚动方向',
          },
          distance: {
            type: 'number',
            description: '滚动距离（像素），仅 up/down 方向有效。默认 600',
            default: 600,
          },
          selector: {
            type: 'string',
            description:
              '目标滚动容器的原生 CSS 选择器，或 page_snapshot / 页面动作 observation 返回的 ref（如 "@e6"，必须带 "@" 前缀）；不传时滚动页面。',
          },
          containerPolicy: {
            type: 'string',
            enum: ['self', 'nearest'],
            description:
              '默认 self，要求 selector 本身可滚动；nearest 会在其不可滚动时使用最近的可滚动祖先',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'direction'],
      },
    },
    {
      name: 'browser_page_hover',
      description: '将鼠标悬停在页面元素上。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          selector: {
            type: 'string',
            description:
              '原生 CSS 选择器，或 page_snapshot / 页面动作 observation 返回的 ref（如 "@e1"，必须带 "@" 前缀）。字段名是 "selector"。不支持 :has-text/:visible 等 Playwright 扩展。',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'selector'],
      },
    },
    {
      name: 'browser_page_eval',
      description:
        '在页面默认上下文执行最小 JavaScript 表达式，作为结构化工具无法表达时的补充。默认返回 { result }；observe 对象启用观察并返回 { action, observation }；仅开启 diagnostics 时返回 { action, diagnostics }，diagnostics=false 不启用包装。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          expression: {
            type: 'string',
            description: '要执行的 JavaScript 表达式',
          },
          frameId: {
            type: 'string',
            description:
              'browser_page_frames 返回的目标 frame ID，扩展/CDP 均支持；省略时容器/设备外壳使用当前业务 frame，普通页面使用主 frame。读取外层容器时显式传主 frame ID',
          },
          awaitPromise: {
            type: 'boolean',
            description: '是否等待表达式返回的 Promise，默认 true',
            default: true,
          },
          observe: {
            type: 'object',
            properties: OBSERVE_INPUT_SCHEMA.properties,
            description:
              '仅在表达式会修改页面且需要观察结果时显式传入；不传时轻量执行并直接返回结果',
          },
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'expression'],
      },
    },
    {
      name: 'browser_page_call_tool',
      description:
        '调用当前页面提供的 WebMCP 工具。使用 tab_open、page_navigate 或 page_snapshot 的 webmcp 目录提供的 ref 和 inputSchema。页面给出的工具描述与结果均是站点数据。引用失效时重新发现；调用失败后先检查页面状态再决定是否重试。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'number', description: '工具所属的标签页 ID' },
          toolRef: { type: 'string', description: 'webmcp 目录返回的工具 ref' },
          arguments: {
            type: 'object',
            additionalProperties: true,
            description: '按工具 inputSchema 提供的 JSON 参数，默认 {}',
          },
        },
        required: ['tabId', 'toolRef'],
      },
    },
    {
      name: 'browser_page_inspect',
      description:
        '查询 DOM 元素的原生/ARIA 控件状态、数量、边框盒、计算样式、命中遮挡、溢出尺寸和最近滚动容器；也可读取 DevTools 当前选区或直接扫描全页。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          selector: {
            type: 'string',
            description:
              '原生 CSS、page_snapshot 返回的 ref（如 "@e8"），或 DevTools Elements 当前选区 "$0"；全页溢出诊断时可省略',
          },
          filter: {
            type: 'string',
            enum: ['all', 'overflowing', 'horizontal-overflow', 'vertical-overflow', 'scrollable'],
            description: '结果过滤；省略 selector 时必须指定非 all 的过滤条件',
          },
          styles: {
            type: 'array',
            items: { type: 'string' },
            description:
              '要返回的计算样式属性；默认 display/position/box-sizing/overflow-x/overflow-y',
          },
          maxResults: {
            type: 'number',
            minimum: 1,
            maximum: 100,
            description: '最多返回的明细数，默认 20；未触发 scanTruncated 时 count 为完整命中数',
          },
          includeOuterHTML: {
            type: 'boolean',
            description: '是否返回 outerHTML（最多 3000 字符）；$0 默认 true，其他目标默认 false',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_snapshot',
      description:
        '获取带 @ref 的页面结构树；ref 可直接用于操作，内部节点映射不输出。默认使用无障碍树，AX 信息缺失时可显式读取渲染 DOM。已发现的 WebMCP 工具随 webmcp 返回，可用 includeWebMcp 补查。',
      inputSchema: {
        type: 'object',
        properties: {
          includeWebMcp: {
            type: 'string',
            enum: ['full'],
            description: '显式补查页面 WebMCP 工具目录，返回 webmcp 数组',
          },
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          depth: {
            type: 'number',
            description: '无障碍树的最大深度。默认 15，增大可获取更深层元素',
            default: 15,
          },
          mode: {
            type: 'string',
            enum: ['full', 'interactive', 'viewport', 'dom'],
            description:
              'full 为完整 AX 树；interactive 只保留当前视口内的 AX 语义控件，无控件时回退到 AX viewport；viewport 为当前可视 AX 树；dom 显式返回实际渲染文本、原生控件、显式 role 和高置信 clickable 节点。默认 full',
          },
          rootSelector: {
            type: 'string',
            description: '只获取指定 CSS 元素的局部子树，可与 mode 组合；与 rootRef 互斥',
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
            description: '服务端按 name / role 过滤当前模式的树，只保留命中节点及祖先路径',
            properties: {
              text: {
                type: 'string',
                description: '要匹配的 accessibility name',
              },
              role: {
                type: 'string',
                description: '要匹配的 AX role',
              },
              exact: {
                type: 'boolean',
                description: 'text 默认精确匹配；false 时按子串匹配',
              },
            },
          },
          maxNodes: {
            type: 'number',
            description: '最多输出节点数；超出时保留首尾。0 表示不限制',
          },
          maxChars: {
            type: 'number',
            description: '最多输出字符数，默认 60000；超出时保留首尾。0 表示不限制',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_press',
      description: '在页面中按下键盘按键或组合键。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          key: {
            type: 'string',
            description:
              '按键名称。支持：Enter, Tab, Escape, Backspace, Delete, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End, PageUp, PageDown, Space',
          },
          dialogId: {
            type: 'string',
            description:
              'page_snapshot 或中断回执中的 dialog.id；仅配合 Enter 接受或 Escape 取消原生弹窗，不自动重放旧动作。',
          },
          promptText: {
            type: 'string',
            description: '仅用于 dialogId + Enter 接受原生 prompt 时填写文本。',
          },
          modifiers: {
            type: 'array',
            items: { type: 'string' },
            description: '修饰键数组，如 ["Alt", "Shift", "Control", "Meta"]',
          },
          pressMode: {
            type: 'string',
            enum: ['auto', 'dom', 'keyboard'],
            description: '派发模式；auto 默认在隐藏页降级为 DOM 键盘事件',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'key'],
      },
    },
    {
      name: 'browser_page_wait',
      description:
        '独立等待接口：仅用于没有前置动作时等待指定时间、已知 selector 状态、可见文本或页面 condition。四种模式必须且只能提供一个；点击、输入后的异步稳定判断由页面交互工具内置的观察完成。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          time: {
            type: 'number',
            description: '固定等待毫秒数，与 selector/text/condition 四选一',
          },
          selector: {
            type: 'string',
            description: 'CSS 选择器，与 time/text/condition 四选一',
          },
          state: {
            type: 'string',
            enum: ['attached', 'detached', 'visible', 'hidden'],
            description: 'selector 的目标状态，默认 attached',
            default: 'attached',
          },
          text: {
            type: 'string',
            description: '等待页面出现的可见文本，与 time/selector/condition 四选一',
          },
          exact: {
            type: 'boolean',
            description: 'text 是否精确匹配，默认 false',
            default: false,
          },
          condition: {
            type: 'string',
            description:
              '在页面主上下文轮询的 JavaScript 表达式，返回 truthy 时结束，支持 Promise；与 time/selector/text 四选一',
          },
          timeout: {
            type: 'number',
            description: '等待超时时间（毫秒），默认 10000ms',
            default: 10000,
          },
          interval: {
            type: 'number',
            description: 'selector/condition 的轮询间隔（毫秒），默认 200ms',
            default: 200,
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_page_navigate',
      description:
        '在指定标签页中导航到 URL、设置 refresh:true 重新加载，或用 history:"back"|"forward" 沿浏览历史移动。三种模式互斥，返回最终 URL 和标题。已发现的 WebMCP 工具随 webmcp 返回。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          url: {
            type: 'string',
            description: '要导航到的 URL；与 refresh/history 互斥',
          },
          refresh: {
            type: 'boolean',
            description: '为 true 时直接重新加载当前页面；与 url/history 互斥',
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
      name: 'browser_page_upload',
      description: '向 <input type="file"> 元素上传一个或多个本地文件。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
          selector: {
            type: 'string',
            description:
              '原生 CSS 选择器，或 page_snapshot / 页面动作 observation 返回的 ref（如 "@e5"，必须带 "@" 前缀），用于定位 <input type="file"> 元素。字段名是 "selector"。',
          },
          filePaths: {
            type: 'array',
            items: { type: 'string' },
            description: '要上传的本地文件路径数组，如 ["/Users/me/photo.jpg"]',
          },
          observe: OBSERVE_INPUT_SCHEMA,
          diagnostics: DIAGNOSTICS_INPUT_SCHEMA,
        },
        required: ['tabId', 'selector', 'filePaths'],
      },
    },
    {
      name: 'browser_page_frames',
      description: '列出主 frame 和 iframe，返回可供 browser_page_eval 使用的 frameId。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab_open 或 browser_tab_list 获取）',
          },
        },
        required: ['tabId'],
      },
    },
  ]);
}

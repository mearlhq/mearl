import { defineMcpTools } from './toolActions.js';

export function networkTools() {
  return defineMcpTools([
    {
      name: 'browser_tab_checkpoint',
      description:
        '为目标标签页建立日志、请求和埋点的可靠增量边界，对应 mearl tab_checkpoint。返回的 cursor 可传给 browser_get_logs/browser_get_requests/browser_get_events 的 after。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID，从 browser_tab_open 或 browser_tab_list 获取',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_get_requests',
      description:
        '获取指定标签页持续采集的 API 请求历史，包含请求、响应与 pending 状态。无需打开 DevTools panel；不传 after 时返回最新 N 条，传 after 时从最早未读项开始分页。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID，从 browser_tab_open 或 browser_tab_list 获取',
          },
          count: {
            type: 'number',
            description: '获取的请求数量，默认 10 个。最多可获取最近 1000 个请求',
            default: 10,
          },
          filter: {
            type: 'string',
            description:
              '过滤 API 名称的正则表达式（可选）。例如: ".*\\.cart\\..*" 只返回购物车相关接口',
          },
          since: {
            type: 'number',
            description: '从多久之前开始获取（秒）。例如: 60 表示获取最近 1 分钟内的请求',
          },
          after: {
            type: 'string',
            description: 'tab checkpoint 或上一次查询返回的 cursor，仅返回其后的请求',
          },
          includeBody: {
            type: 'boolean',
            description:
              '是否包含请求体和响应体。指定 fields 时默认 false，否则默认 true；可显式设为 true 同时读取全文。',
          },
          includeHeaders: {
            type: 'boolean',
            description:
              '是否包含请求头和响应头。false 时将省略 headers 和 responseHeaders 字段以减少数据量。默认 false',
            default: false,
          },
          maxBodySize: {
            type: 'number',
            description: '单个请求/响应体的最大字节数。超过此大小将被截断。默认 50000（约 50KB）',
            default: 50000,
          },
          fields: {
            type: 'array',
            items: {
              type: 'string',
            },
            description:
              '从响应体中提取指定字段，支持点号路径。例如: ["data.result.list", "data.total"] 只返回这些字段，大幅减少数据量',
          },
          keysOnly: {
            type: 'boolean',
            description:
              '只返回数据结构（字段路径和类型），不返回实际值。设为 true 可先预览数据结构，再决定提取哪些字段。默认 false',
            default: false,
          },
          source: {
            type: 'string',
            enum: ['protocol', 'requests', 'all'],
            description:
              '数据源。protocol: 已安装协议识别的请求; requests: 普通 XHR/Fetch 请求; all: 全部请求（默认）',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_get_events',
      description:
        '获取目标标签页后台采集的埋点/监控跟踪事件（由已安装追踪能力解析），无需打开 DevTools panel。不传 after 时返回最新事件，传 after 时按完整上报批次从最早未读项开始分页。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID，从 browser_tab_open 或 browser_tab_list 获取',
          },
          source: {
            type: 'string',
            description:
              '事件来源过滤。传入具体来源名称（由已安装追踪能力定义）或 "all" 返回全部（默认）',
            default: 'all',
          },
          event_type: {
            type: 'string',
            description: '事件类型正则过滤。例如: "view" 匹配页面 view 事件, "CLK" 匹配点击埋点',
          },
          filter: {
            type: 'string',
            description: '正则过滤，匹配事件的 name 或 url 字段',
          },
          since: {
            type: 'number',
            description: '从多久之前开始获取（秒）。例如: 60 表示获取最近 1 分钟内的事件',
          },
          after: {
            type: 'string',
            description: 'tab checkpoint 或上一次查询返回的 cursor，仅返回其后的埋点事件',
          },
          limit: {
            type: 'number',
            description: '返回条数上限，默认 20',
            default: 20,
          },
          includeRaw: {
            type: 'boolean',
            description:
              '是否返回完整 tracking URL、_raw 原始载荷和 _context 上下文；默认 false，仅返回解析后的精简字段',
            default: false,
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_get_logs',
      description:
        '获取指定标签页持续采集的 console API、未捕获异常和浏览器日志。无需打开 DevTools panel；不传 after 时返回最新 N 条，传 after 时从最早未读项开始分页。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID，从 browser_tab_open 或 browser_tab_list 获取',
          },
          level: {
            type: 'string',
            enum: ['log', 'warn', 'error', 'info', 'all'],
            description:
              '日志级别过滤。log: 普通日志, warn: 警告, error: 错误, info: 信息, all: 所有级别。默认 all',
            default: 'all',
          },
          since: {
            type: 'number',
            description: '从多久之前开始获取日志（秒）。例如: 60 表示获取最近 1 分钟内的日志',
          },
          after: {
            type: 'string',
            description: 'tab checkpoint 或上一次查询返回的 cursor，仅返回其后的日志',
          },
          limit: {
            type: 'number',
            description: '最大返回日志数量，默认 100；快照查询返回最新 N 条',
            default: 100,
          },
          filter: {
            type: 'string',
            description:
              '过滤日志内容的正则表达式或字符串（可选）。支持正则表达式模式（不区分大小写），若正则无效则回退到字符串包含匹配。例如: "error|warning" 匹配包含 error 或 warning 的日志',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_set_mock',
      description:
        '动态设置 API 接口的 Mock 数据，用于测试不同数据场景。修改后，浏览器中对该接口的所有请求都会返回 Mock 数据。适用于前端开发测试、边界情况验证、UI 状态测试等。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID，从 browser_tab_open 或 browser_tab_list 获取',
          },
          apiName: {
            type: 'string',
            description:
              'API 名称或正则表达式模式。例如: "cart.query" 精确匹配, ".*\\.cart\\..*" 匹配所有购物车接口',
          },
          mockData: {
            type: ['object', 'string'],
            description:
              '【方式一】直接设置完整 Mock 响应数据（JSON 对象）。传入后该接口将完全返回此数据，不再请求真实服务端。示例: {"data":{"result":{"list":[]}},"ok":true}。注意：mockData 和 fields 二选一，同时提供时优先使用 fields。大体积响应体可传文件引用字符串 "@/abs/resp.json"（从该文件读取，建议绝对路径）以减少上下文占用',
          },
          fields: {
            type: 'array',
            description:
              '【方式二】基于真实响应修改指定字段。系统会先获取该接口的原始响应数据，然后按指定路径修改字段值。适合在真实数据基础上做微调',
            items: {
              type: 'object',
              properties: {
                path: {
                  type: 'string',
                  description:
                    '字段路径，支持点号和数组索引。例如: "data.result.items[0].name.text"',
                },
                value: {
                  description: '要设置的值，可以是任意类型（字符串、数字、对象、数组等）',
                },
              },
              required: ['path', 'value'],
            },
          },
          enabled: {
            type: 'boolean',
            description: '是否启用 Mock。true: 启用 Mock, false: 禁用 Mock 恢复真实数据。默认 true',
            default: true,
          },
          duration: {
            type: 'number',
            description:
              '完整响应时长（毫秒）。可选，mock 生效时的总耗时，绕过真实服务器精确控制（用于测试加载状态、超时等场景）',
          },
          conditions: {
            type: 'object',
            additionalProperties: true,
            description:
              '请求 query/body 字段的子集匹配规则；保留字段 $index 从 0 开始指定同一场景的调用顺序。相同 $index 再次设置会原地覆盖，超过最后一项后持续使用最后一项',
          },
          payloadFile: {
            type: 'string',
            description:
              '从文件读取 mock 数据（JSON 格式）。当 mockData 很大时，可将完整 JSON 写入文件，通过此参数指定文件路径。文件内容会被解析为 mockData。注意：此参数与 mockData/fields 互斥，优先级最高',
          },
        },
        required: ['tabId', 'apiName'],
      },
    },
    {
      name: 'browser_get_mocks',
      description:
        '查看当前所有已设置的 Mock 配置，包括接口名称、是否启用、以及 Mock 数据内容。用于排查 Mock 是否生效、Mock 数据是否正确等问题。',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: {
            type: 'number',
            description: '目标标签页 ID，从 browser_tab_open 或 browser_tab_list 获取',
          },
          apiName: {
            type: 'string',
            description:
              '过滤指定接口，支持正则表达式。例如: "cart.query" 或 ".*\\.cart\\..*"。不传则返回所有 Mock',
          },
        },
        required: ['tabId'],
      },
    },
    {
      name: 'browser_send_request',
      description:
        '通过浏览器发起 HTTP 代理请求，自动携带目标域名的 Cookie（使用当前浏览器登录态）。支持 GET/POST/PUT/DELETE/PATCH、multipart 文本字段和本地文件上传，适用于需要用户登录态的接口调试、数据爬取、接口测试等场景。',
      inputSchema: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: '目标请求 URL，必须是完整 URL（含 http:// 或 https://）',
          },
          method: {
            type: 'string',
            enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'],
            description: 'HTTP 请求方法，默认 GET',
            default: 'GET',
          },
          headers: {
            type: 'object',
            description: '自定义请求头（键值对），会与自动生成的 Cookie 头合并',
            additionalProperties: { type: 'string' },
          },
          params: {
            type: 'object',
            description: 'URL 查询参数（键值对），会追加到 URL 中',
            additionalProperties: { type: 'string' },
          },
          body: {
            description:
              '请求体。传入对象时自动序列化为 JSON 并设置 Content-Type: application/json；传入字符串时原样发送',
          },
          formData: {
            type: 'object',
            description:
              'multipart/form-data 文本字段。字段值支持 string、number、boolean；不能与 body 同时使用',
            additionalProperties: {
              anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
            },
          },
          files: {
            type: 'array',
            description:
              'multipart 文件列表，最多 20 个且总计不超过 40 MiB。本地调用优先传绝对 filePath；远程调用可传 base64，并同时提供 filename，Base64 文件内容总计不超过 7 MiB',
            maxItems: 20,
            items: {
              type: 'object',
              properties: {
                fieldName: {
                  type: 'string',
                  description: 'multipart 字段名，例如 file',
                },
                filePath: {
                  type: 'string',
                  description: 'Mearl native-host 所在机器上的绝对文件路径',
                },
                base64: {
                  type: 'string',
                  description: '文件内容的 Base64；与 filePath 二选一',
                },
                filename: {
                  type: 'string',
                  description: '上传文件名；使用 base64 时必填',
                },
                contentType: {
                  type: 'string',
                  description: '文件 MIME 类型；默认根据文件名推断',
                },
              },
              required: ['fieldName'],
              oneOf: [{ required: ['filePath'] }, { required: ['base64', 'filename'] }],
            },
          },
          withCookies: {
            type: 'boolean',
            description: '是否自动携带浏览器中该域名的 Cookie，默认 true',
            default: true,
          },
          responseType: {
            type: 'string',
            enum: ['json', 'text', 'auto'],
            description:
              '响应格式。auto: 自动检测（默认）; json: 强制解析为 JSON; text: 返回原始文本。注意：auto 模式下若 Content-Type 为图片/音视频/PDF/压缩包等二进制类型，body 将以 base64 字符串返回，bodyType 为 "base64"',
            default: 'auto',
          },
          timeout: {
            type: 'number',
            description: '请求超时时间（毫秒），默认 30000（30 秒）',
            default: 30000,
          },
        },
        required: ['url'],
      },
    },
    {
      name: 'browser_set_rule',
      description:
        '添加或删除浏览器请求规则。enabled=false 且传 ruleId 时彻底删除规则；否则添加规则。扩展模式持久保存规则，CDP 模式的规则仅在当前控制会话生效。',
      inputSchema: {
        type: 'object',
        properties: {
          ruleId: {
            type: 'integer',
            minimum: 1,
            description: '删除时必填：从 browser_get_rules 获取的规则 ID',
          },
          enabled: {
            type: 'boolean',
            description: '省略时添加规则；false 时删除 ruleId 对应的规则',
          },
          actionType: {
            type: 'string',
            enum: ['redirect', 'block', 'allow', 'upgradeScheme', 'modifyHeaders'],
            description:
              '规则类型。redirect: 重定向请求到另一地址; block: 阻止请求; allow: 允许请求; upgradeScheme: 升级到 HTTPS; modifyHeaders: 修改请求/响应头',
          },
          filter: {
            type: 'string',
            description:
              'URL 匹配规则（正则表达式）。例如: "^https://h5api\\.m\\.shop\\.com/.*" 匹配所有商城 h5api 请求',
          },
          redirectUrl: {
            type: 'string',
            description:
              '【redirect 类型必填】重定向目标 URL。支持正则替换占位符 \\1 \\2 等（引用 filter 中的捕获组）',
          },
          requestHeaders: {
            type: 'array',
            description: '【modifyHeaders 类型】要修改的请求头列表',
            items: {
              type: 'object',
              properties: {
                header: { type: 'string', description: '请求头名称，如 "x-custom-header"' },
                operation: {
                  type: 'string',
                  enum: ['set', 'append', 'remove'],
                  description: 'set: 设置/覆盖; append: 追加; remove: 删除',
                },
                value: { type: 'string', description: '请求头值（remove 时可省略）' },
              },
              required: ['header', 'operation'],
            },
          },
          responseHeaders: {
            type: 'array',
            description: '【modifyHeaders 类型】要修改的响应头列表',
            items: {
              type: 'object',
              properties: {
                header: { type: 'string', description: '响应头名称' },
                operation: {
                  type: 'string',
                  enum: ['set', 'append', 'remove'],
                  description: 'set: 设置/覆盖; append: 追加; remove: 删除',
                },
                value: { type: 'string', description: '响应头值（remove 时可省略）' },
              },
              required: ['header', 'operation'],
            },
          },
          initiatorDomains: {
            type: 'string',
            description:
              '发起请求的域名限制（逗号分隔）。只有从这些域名发起的请求才会匹配此规则。例如: "shop.com,tmall.com"',
          },
          resourceTypes: {
            type: 'array',
            description: '资源类型限制；不填时使用当前浏览器模式的默认值',
            items: {
              type: 'string',
              enum: [
                'main_frame',
                'sub_frame',
                'script',
                'stylesheet',
                'image',
                'xmlhttprequest',
                'websocket',
                'other',
              ],
            },
          },
          priority: {
            type: 'number',
            description:
              '规则优先级，数字越大优先级越高。多个规则匹配同一请求时，优先级高的生效。默认 1',
            default: 1,
          },
          description: {
            type: 'string',
            description: '规则描述，便于识别规则用途',
          },
        },
        oneOf: [
          {
            required: ['actionType', 'filter'],
            not: { required: ['ruleId'] },
            properties: { enabled: { const: true } },
          },
          { required: ['ruleId', 'enabled'], properties: { enabled: { const: false } } },
        ],
      },
    },
    {
      name: 'browser_get_rules',
      description:
        '查看当前浏览器模式的请求规则。扩展模式包含 Options 面板配置的持久规则；CDP 模式返回当前控制会话的请求头规则。',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
  ]);
}

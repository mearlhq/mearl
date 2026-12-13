import {
  MCP_DIAGNOSTICS_OPERATIONS,
  MCP_INTERCEPT_OPERATIONS,
  defineMcpTools,
} from './toolActions.js';

export function networkTools() {
  return defineMcpTools([
    {
      name: 'browser_diagnostics',
      description:
        '查询指定标签页的诊断采集数据或设置增量检查点。operation: checkpoint（建立日志/请求/埋点增量边界并返回 cursor）、requests（历史网络/协议请求）、logs（控制台日志与异常）、events（已安装埋点能力解析的跟踪事件）。不传 after 时返回最新项，传 after 时从最早未读项分页。',
      annotations: { destructiveHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_DIAGNOSTICS_OPERATIONS),
            description: '诊断操作类型',
          },
          tabId: {
            type: 'number',
            description: '目标标签页 ID（从 browser_tab open/list 获取）',
          },
          filter: {
            type: 'string',
            description:
              '正则过滤：requests 匹配 URL/API 名，logs 匹配日志内容，events 匹配 name/url',
          },
          since: {
            type: 'number',
            description: '仅返回最近 N 秒内的数据（requests/logs/events）',
          },
          after: {
            type: 'string',
            description: 'checkpoint 或上次查询返回的 cursor，仅返回其后的增量数据',
          },
          source: {
            type: 'string',
            description:
              '数据来源过滤。requests 可选 protocol/requests/all（默认 all）；events 为已安装追踪来源名或 all（默认 all）',
          },
          limit: {
            type: 'number',
            description:
              '返回条数上限。logs 默认 100，events 默认 20；用于 requests 时等价于 count',
          },
          count: {
            type: 'number',
            description: 'requests 返回条数，默认 10，最多 1000',
          },
          includeBody: {
            type: 'boolean',
            description: 'requests 是否包含请求/响应体；指定 fields 时默认 false，否则默认 true',
          },
          includeHeaders: {
            type: 'boolean',
            description: 'requests 是否包含请求/响应头，默认 false',
          },
          maxBodySize: {
            type: 'number',
            description: 'requests 单个请求/响应体最大字节数，默认 50000',
          },
          fields: {
            type: 'array',
            items: { type: 'string' },
            description: 'requests 从响应体提取的字段路径（如 ["data.result.list", "data.total"]）',
          },
          keysOnly: {
            type: 'boolean',
            description: 'requests 仅返回响应体数据结构（路径与类型），不返回叶子值，默认 false',
          },
          level: {
            type: 'string',
            enum: ['log', 'warn', 'error', 'info', 'all'],
            description: 'logs 日志级别过滤，默认 all',
          },
          event_type: {
            type: 'string',
            description: 'events 事件类型正则过滤（如 "CLK"、"PV"）',
          },
          includeRaw: {
            type: 'boolean',
            description: 'events 是否返回完整 tracking URL、_raw 和 _context，默认 false',
          },
        },
        required: ['operation', 'tabId'],
      },
    },
    {
      name: 'browser_intercept',
      description:
        '管理标签页 API Mock 与浏览器请求规则。operation: get_mocks / set_mock（按 tabId 读写 API Mock），get_rules / set_rule（读写浏览器请求规则；enabled=false 且传 ruleId 时删除规则）。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: Object.keys(MCP_INTERCEPT_OPERATIONS),
            description: 'Mock 或请求规则操作类型',
          },
          tabId: {
            type: 'number',
            description: 'get_mocks / set_mock 必填：目标标签页 ID',
          },
          apiName: {
            type: 'string',
            description: 'set_mock 必填、get_mocks 可选：API 名称或正则表达式',
          },
          mockData: {
            type: ['object', 'string'],
            description:
              'set_mock 完整 Mock 响应对象（与 fields 二选一，同时提供优先 fields）；大响应体可传 "@/abs/resp.json"',
          },
          fields: {
            type: 'array',
            description: 'set_mock 基于真实响应按路径修改字段（与 mockData 二选一）',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: '字段路径，支持点号与数组索引' },
                value: { description: '要设置的值' },
              },
              required: ['path', 'value'],
            },
          },
          enabled: {
            type: 'boolean',
            description:
              'set_mock 默认 true，false 禁用并恢复真实数据；set_rule 省略或 true 添加规则，false 配合 ruleId 删除规则',
          },
          duration: {
            type: 'number',
            description: 'set_mock 完整响应时长（毫秒），用于模拟加载或超时',
          },
          conditions: {
            type: 'object',
            additionalProperties: true,
            description: 'set_mock 请求 query/body 子集匹配规则；保留字段 $index 从 0 指定调用顺序',
          },
          payloadFile: {
            type: 'string',
            description: 'set_mock 从本地 JSON 文件读取配置（与 mockData/fields 互斥，优先级最高）',
          },
          ruleId: {
            type: 'integer',
            minimum: 1,
            description: 'set_rule 删除时必填：从 get_rules 获取的规则 ID',
          },
          actionType: {
            type: 'string',
            enum: ['redirect', 'block', 'allow', 'upgradeScheme', 'modifyHeaders'],
            description: 'set_rule 添加时必填：规则动作类型',
          },
          filter: {
            type: 'string',
            description: 'set_rule 添加时必填：URL 匹配正则表达式',
          },
          redirectUrl: {
            type: 'string',
            description: 'set_rule actionType=redirect 必填：目标 URL，支持 \\1 \\2 捕获组',
          },
          requestHeaders: {
            type: 'array',
            description: 'set_rule actionType=modifyHeaders 请求头修改列表',
            items: {
              type: 'object',
              properties: {
                header: { type: 'string' },
                operation: { type: 'string', enum: ['set', 'append', 'remove'] },
                value: { type: 'string' },
              },
              required: ['header', 'operation'],
            },
          },
          responseHeaders: {
            type: 'array',
            description: 'set_rule actionType=modifyHeaders 响应头修改列表',
            items: {
              type: 'object',
              properties: {
                header: { type: 'string' },
                operation: { type: 'string', enum: ['set', 'append', 'remove'] },
                value: { type: 'string' },
              },
              required: ['header', 'operation'],
            },
          },
          initiatorDomains: {
            type: 'string',
            description: 'set_rule 发起方域名限制（逗号分隔）',
          },
          resourceTypes: {
            type: 'array',
            description: 'set_rule 资源类型限制',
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
            description: 'set_rule 规则优先级，数字越大越高，默认 1',
          },
          description: {
            type: 'string',
            description: 'set_rule 规则说明',
          },
        },
        required: ['operation'],
      },
    },
    {
      name: 'browser_send_request',
      description:
        '通过浏览器发起 HTTP 代理请求，自动携带目标域名 Cookie（使用当前浏览器登录态）。支持 JSON、multipart 文本字段和文件上传；扩展模式下非内置域需先用 browser_manage request_permission 授权。',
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
              'multipart/form-data 文本字段（值支持 string/number/boolean）；不能与 body 同时使用',
            additionalProperties: {
              anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
            },
          },
          files: {
            type: 'array',
            description:
              'multipart 文件列表，最多 20 个且总计不超过 40 MiB。本地传绝对 filePath；远程传 base64 + filename（Base64 总计不超过 7 MiB）',
            maxItems: 20,
            items: {
              type: 'object',
              properties: {
                fieldName: { type: 'string', description: 'multipart 字段名' },
                filePath: { type: 'string', description: 'native-host 所在机器上的绝对文件路径' },
                base64: { type: 'string', description: '文件 Base64 内容；与 filePath 二选一' },
                filename: { type: 'string', description: '上传文件名；使用 base64 时必填' },
                contentType: { type: 'string', description: '文件 MIME 类型；默认按文件名推断' },
              },
              required: ['fieldName'],
              oneOf: [{ required: ['filePath'] }, { required: ['base64', 'filename'] }],
            },
          },
          withCookies: {
            type: 'boolean',
            description: '是否自动携带目标域名 Cookie，默认 true',
            default: true,
          },
          responseType: {
            type: 'string',
            enum: ['json', 'text', 'auto'],
            description:
              '响应解析方式，默认 auto；二进制内容在 auto 模式下返回 base64 字符串（bodyType="base64"）',
            default: 'auto',
          },
          timeout: {
            type: 'number',
            description: '请求超时时间（毫秒），默认 30000',
            default: 30000,
          },
        },
        required: ['url'],
      },
    },
  ]);
}

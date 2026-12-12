import {
  PLUGIN_INVOKE_TOOL_NAME,
  RUN_CODE_TOOL_NAME,
  type McpToolName,
  type AssertNever,
  defineMcpTools,
} from './toolActions.js';
import { networkTools } from './networkTools.js';
import { browserTools } from './browserTools.js';
import { pageTools } from './pageTools.js';
import { environmentTools } from './environmentTools.js';

export function createTools() {
  const tools = defineMcpTools([
    {
      name: 'session_manage',
      description:
        '创建、交接、恢复或结束控制会话。new 用 browser 选择浏览器；其余操作用 sessionId 或 session。建立会话后必须在结束或退出前调用 end 收尾。外部 Provider 用 browser 指定任务。仅在用户明确交还后 resume。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: ['new', 'handoff', 'resume', 'end'] },
          browser: { type: 'string' },
          sessionId: { type: 'string' },
          providerOptions: { type: 'object', description: 'new 时传入所选 Provider 的任务参数' },
          reason: { type: 'string' },
          closeCreatedTabs: {
            type: 'boolean',
            description:
              'end 默认关闭会话新建的标签页，传 false 保留全部。复用的用户页面始终保留。',
          },
          keepTabIds: {
            type: 'array',
            items: { type: 'integer', minimum: 0 },
            uniqueItems: true,
            description: 'end 时保留这些结果页。',
          },
          preserveEnvironment: { type: 'boolean' },
          keepArtifactIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['operation'],
      },
    },
    {
      name: 'session_list',
      description: '列出控制会话，可使用 browser 筛选',
      inputSchema: { type: 'object', properties: { browser: { type: 'string' } } },
    },
    {
      name: 'browser_page_download',
      description: '先监听再点击并等待下载，outputPath 可将文件分块保存到 MCP 宿主',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'number' },
          trigger: { type: 'object' },
          url: { type: 'string' },
          timeout: { type: 'number' },
          outputPath: { type: 'string' },
        },
        required: ['tabId', 'trigger'],
      },
    },
    {
      name: 'browser_page_record',
      description:
        '录制本机 Chrome 153+ 的标签页。start 指定 tabId，status 和 stop 使用返回的 browserId 和 recordingId。status 查询录制、封装、就绪或中断状态。60 秒后自动停止。stop 可用 outputPath 将 MP4 保存到 MCP 宿主。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: ['start', 'status', 'stop'] },
          browser: {
            type: 'string',
            description: '目标浏览器。status 和 stop 时传入 start 返回的 browserId',
          },
          tabId: { type: 'integer', minimum: 0 },
          recordingId: { type: 'string' },
          maxWidth: { type: 'integer', minimum: 1, maximum: 1920 },
          maxHeight: { type: 'integer', minimum: 1, maximum: 1080 },
          frameRate: { type: 'integer', minimum: 1, maximum: 60 },
          audio: { type: 'boolean' },
          outputPath: { type: 'string' },
        },
        required: ['operation'],
      },
    },

    {
      name: PLUGIN_INVOKE_TOOL_NAME,
      description:
        '调用当前 MCP Server 宿主上的 Mearl Skill 插件，对应 CLI 的 mearl <plugin>。已登记在能力目录中的缺失插件可按需安装。插件名、子命令、认证方式和 input 契约以对应 Skill 为准；Node 插件使用当前宿主环境，浏览器操作使用当前选择或显式指定的 Browser ID。',
      inputSchema: {
        type: 'object',
        properties: {
          plugin: {
            type: 'string',
            description: '已注册的插件名，或当前能力目录中可按需安装的插件名',
          },
          command: {
            type: 'string',
            description: '插件注册的子命令名',
          },
          input: {
            type: 'object',
            description: '传给插件 handler 的业务参数，省略时为空对象',
            additionalProperties: true,
          },
          browser: {
            type: 'string',
            description: '可选目标浏览器 ID 或名称；省略时继承 browser_select_browser 选择的目标',
          },
          timeoutSec: {
            type: 'number',
            description: '可选的浏览器底层调用超时秒数',
          },
        },
        required: ['plugin', 'command'],
      },
    },
    ...networkTools(),
    ...browserTools(),
    ...pageTools(),
    ...environmentTools(),
    {
      name: 'browser_run_actions',
      description:
        '批量顺序执行多个无需中间判断的原子操作，适合 hover→click 等必须紧密连续的序列。步骤内的页面动作不带内置观察；遇到第一个失败步骤立即停止，且不能嵌套 run_actions。需要条件、循环或处理返回数据时可用 browser_run_code；需要模型理解页面时使用逐步页面工具。不要用本工具固化「点击→等待→截图」循环。',
      inputSchema: {
        type: 'object',
        properties: {
          actions: {
            type: 'array',
            description: '要依次执行的 action 列表',
            items: {
              type: 'object',
              properties: {
                action: {
                  type: 'string',
                  description:
                    'action 名称（不带 browser_ 前缀），如 page_hover、page_click；仅组合无需中间判断的步骤',
                },
                data: {
                  type: 'object',
                  description: '该 action 的参数（与单独调用时相同）',
                },
              },
              required: ['action'],
            },
          },
          tabId: {
            type: 'number',
            description: '所有步骤共享的目标标签页 ID。步骤自身指定的 tabId 优先级更高',
          },
        },
        required: ['tabId', 'actions'],
      },
    },
    {
      name: RUN_CODE_TOOL_NAME,
      description:
        '在 MCP server 宿主的独立 Node.js 进程执行 JavaScript，预注入 mearl SDK，支持顶层 await、条件、循环和数据处理。浏览器调用用 mearl.pageClick({tabId,selector}) 等现有 SDK 方法或 mearl.invoke(action,payload,options?)；Skill 命令用 mearl.invokePlugin(name,{command,input},options?)。用 console.log(await mearl.help("pageClick")) 查共享命令帮助，help({plugin,command?}) 查插件帮助，mearl.structure(value) 查看有界结果结构。使用 console.log 输出必要结果，await 所有 SDK 调用。JS 变量每次重建；session 和 tabId 可跨调用复用。DOM 代码使用 mearl.pageEval。脚本拥有宿主 Node 权限，超时或取消不能撤销已派发操作。',
      inputSchema: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description: 'JavaScript 源码，最大 1 MiB；使用 await import() 加载模块',
          },
          browser: { type: 'string', description: '目标浏览器 ID 或唯一名称' },
          session: {
            type: 'string',
            description: '首次调用 tab_open/page_snapshot 等传 new；后续复用 sessionId',
          },
          timeoutSec: {
            type: 'number',
            exclusiveMinimum: 0,
            maximum: 2147483,
            description: '整个脚本的执行时限，默认 60 秒',
          },
        },
        required: ['code'],
      },
    },
    {
      name: 'browser_list',
      description:
        '列出浏览器的 ID、连接状态和默认目标。只有 status=connected 的浏览器可用于后续操作。传 provider 查询 Provider 帮助和参数，再传 launchForm 查询可接入目标。指定 connector 查询该远端宿主，省略时 Provider 查询走本机。' +
        '若 discovery.launchForm.blocked 为真，先按表单的 message 处理。接入时调用 browser_manage 并沿用 connector，本机接入则传 local: true。' +
        '把 discovery.provider 和 discovery.openOperation 分别作为 provider 和 operation。先用选中的字段构造 providerOptions，再写入 launchForm.values 中的固定参数。',
      inputSchema: {
        type: 'object',
        properties: {
          connector: {
            type: 'string',
            minLength: 1,
            description: '查询的远端 Connector ID 或名称。',
          },
          provider: {
            type: 'string',
            minLength: 1,
            description: '选定宿主已安装的 Provider ID。',
          },
          launchForm: {
            type: 'object',
            properties: {
              variant: { type: 'string', description: 'Provider 声明的表单模式。' },
              values: {
                type: 'object',
                additionalProperties: true,
                description: 'Provider 表单的当前选择。首次查询传空对象。',
              },
            },
            required: ['values'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'browser_select_browser',
      description:
        '选择后续所有浏览器操作的默认目标浏览器（有多个浏览器连接时）。传入 browser_list 返回且 status=connected 的 browserId 或名称即可锁定；传空字符串则清除锁定，回到自动模式（操作最近聚焦的浏览器）。',
      inputSchema: {
        type: 'object',
        properties: {
          browser: {
            type: 'string',
            description: '目标浏览器的 browserId / 名称；空字符串表示清除锁定、恢复自动选择',
          },
        },
        required: ['browser'],
      },
    },
    {
      name: 'browser_request_permission',
      description:
        '申请访问指定域名的权限。调用后浏览器会弹出确认窗口让用户授权（90 秒超时），返回 granted 表示是否已获得授权。扩展模式下发送非内置域的 HTTP 请求（browser_send_request）前需先获得用户授权。',
      inputSchema: {
        type: 'object',
        properties: {
          domain: {
            type: 'string',
            description: '需要授权的域名，如 example.com',
          },
        },
        required: ['domain'],
      },
    },
  ]);

  type _MissingMcpTools = AssertNever<Exclude<McpToolName, (typeof tools)[number]['name']>>;
  return tools;
}

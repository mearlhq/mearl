import {
  MCP_SESSION_OPERATIONS,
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
        '列出、创建、交接、恢复或结束控制会话。list 可用 browser 筛选；new 用 browser 选择浏览器；handoff/resume/end 用 sessionId 或 session。建立会话后必须在结束或退出前调用 end 收尾。外部 Provider 用 browser 指定任务。仅在用户明确交还后 resume。',
      inputSchema: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: Object.keys(MCP_SESSION_OPERATIONS) },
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
            description: '可选目标浏览器 ID 或名称；省略时继承当前默认浏览器',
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
        '批量顺序执行多个无需中间判断的原子操作，适合 hover→click 等必须紧密连续的序列。步骤内的页面动作不带内置观察；遇到第一个失败步骤立即停止，且不能嵌套 run_actions。需要条件、循环或处理返回数据时可用 browser_run_code；需要模型理解页面时使用逐步页面工具。',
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
                    '底层 action 名称（不带 browser_ 前缀），如 page_hover、page_click；仅组合无需中间判断的步骤',
                },
                data: {
                  type: 'object',
                  description: '该 action 的参数',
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
  ]);

  type _MissingMcpTools = AssertNever<Exclude<McpToolName, (typeof tools)[number]['name']>>;
  return tools;
}

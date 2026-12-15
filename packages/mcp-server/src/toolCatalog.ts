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
        'List, create, hand off, resume or end control sessions. list can filter by browser; new uses browser to pick the browser; handoff/resume/end take sessionId or session. After creating a session you must call end before finishing or exiting. For external Providers, use browser to specify the task. Resume only after the user explicitly hands control back.',
      inputSchema: {
        type: 'object',
        properties: {
          operation: { type: 'string', enum: Object.keys(MCP_SESSION_OPERATIONS) },
          browser: { type: 'string' },
          sessionId: { type: 'string' },
          providerOptions: {
            type: 'object',
            description: 'Task parameters for the selected Provider when using new',
          },
          reason: { type: 'string' },
          closeCreatedTabs: {
            type: 'boolean',
            description:
              'end closes tabs created by the session by default; pass false to keep all. Reused user pages are always kept.',
          },
          keepTabIds: {
            type: 'array',
            items: { type: 'integer', minimum: 0 },
            uniqueItems: true,
            description: 'Result pages to keep on end.',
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
        'Invoke a Mearl Skill plugin on the current MCP Server host; equivalent to the CLI `mearl <plugin>`. Missing plugins listed in the capability catalog can be installed on demand. The plugin name, subcommands, auth and input contract follow the corresponding Skill; Node plugins use the host environment, and browser operations use the currently selected or explicitly specified Browser ID.',
      inputSchema: {
        type: 'object',
        properties: {
          plugin: {
            type: 'string',
            description:
              'Registered plugin name, or a plugin in the capability catalog that can be installed on demand',
          },
          command: {
            type: 'string',
            description: 'Subcommand name registered by the plugin',
          },
          input: {
            type: 'object',
            description: 'Business arguments for the plugin handler; empty object if omitted',
            additionalProperties: true,
          },
          browser: {
            type: 'string',
            description: 'Optional target browser ID or name; defaults to the current browser',
          },
          timeoutSec: {
            type: 'number',
            description: 'Optional timeout in seconds for the underlying browser call',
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
        'Run several atomic operations in order without intermediate judgment, suited to tight sequences such as hover→click. Page actions inside steps have no built-in observation; execution stops at the first failed step, and run_actions cannot be nested. Use browser_run_code for conditions, loops or processing returned data; use step-by-step page tools when the model needs to understand the page.',
      inputSchema: {
        type: 'object',
        properties: {
          actions: {
            type: 'array',
            description: 'Actions to run in order',
            items: {
              type: 'object',
              properties: {
                action: {
                  type: 'string',
                  description:
                    'Underlying action name without the browser_ prefix, e.g. page_hover, page_click; combine only steps that need no intermediate judgment',
                },
                data: {
                  type: 'object',
                  description: 'Arguments for this action',
                },
              },
              required: ['action'],
            },
          },
          tabId: {
            type: 'number',
            description:
              'Target tab ID shared by all steps. A tabId set on a step takes precedence',
          },
        },
        required: ['tabId', 'actions'],
      },
    },
    {
      name: RUN_CODE_TOOL_NAME,
      description:
        'Run JavaScript in a separate Node.js process on the MCP server host with the mearl SDK preinjected; supports top-level await, conditions, loops and data processing. For browser calls use existing SDK methods such as mearl.pageClick({tabId,selector}) or mearl.invoke(action,payload,options?); for Skill commands use mearl.invokePlugin(name,{command,input},options?). Use console.log(await mearl.help("pageClick")) for shared command help, help({plugin,command?}) for plugin help, and mearl.structure(value) to inspect a bounded result structure. Print needed results with console.log and await every SDK call. JS variables are rebuilt on each call; session and tabId can be reused across calls. Use mearl.pageEval for DOM code. The script has host Node permissions; a timeout or cancel cannot undo operations already dispatched.',
      inputSchema: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description: 'JavaScript source, up to 1 MiB; load modules with await import()',
          },
          browser: { type: 'string', description: 'Target browser ID or unique name' },
          session: {
            type: 'string',
            description:
              'Pass new on the first tab_open/page_snapshot call; reuse sessionId afterwards',
          },
          timeoutSec: {
            type: 'number',
            exclusiveMinimum: 0,
            maximum: 2147483,
            description: 'Execution time limit for the whole script; default 60 seconds',
          },
        },
        required: ['code'],
      },
    },
  ]);

  type _MissingMcpTools = AssertNever<Exclude<McpToolName, (typeof tools)[number]['name']>>;
  return tools;
}

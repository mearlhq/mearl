import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import * as client from '@mearl/client';
import { executeScript } from '@mearl/client/script';
import { invokePluginTool } from './pluginTools.js';
import { readFileSync, existsSync } from 'fs';
import { RESPONSE_SIZE_MAX } from './constants.js';
import {
  MCP_BROWSER_MANAGE_OPERATIONS,
  MCP_TOOL_ACTIONS,
  PLUGIN_INVOKE_TOOL_NAME,
  RUN_CODE_TOOL_NAME,
  type McpBrowserToolName,
} from './toolActions.js';
import { createTools } from './toolCatalog.js';
import { formatResponseWithSizeCheck } from './formatResponse.js';

export function registerToolHandlers(
  server: Server,
  logError: (message: string, error: unknown) => void,
) {
  const tools = createTools();

  // 处理工具列表请求
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: tools.map((tool: Tool): Tool =>
        tool.name === PLUGIN_INVOKE_TOOL_NAME || tool.name === RUN_CODE_TOOL_NAME
          ? tool
          : {
              ...tool,
              inputSchema: {
                ...tool.inputSchema,
                ...(tool.name === 'browser_page_upload'
                  ? {
                      required: (tool.inputSchema.required ?? []).filter(
                        field => field !== 'filePaths',
                      ),
                    }
                  : {}),
                properties: {
                  ...tool.inputSchema.properties,
                  ...(tool.name === 'browser_page_upload'
                    ? {
                        files: {
                          type: 'array',
                          items: {
                            type: 'object',
                            properties: {
                              filePath: { type: 'string' },
                              artifactId: { type: 'string' },
                            },
                          },
                        },
                      }
                    : {}),
                  ...(!['browser_list', 'browser_manage', 'session_list'].includes(tool.name)
                    ? {
                        session: {
                          type: 'string',
                          description:
                            '首次 tab_open/page_snapshot 传 new；后续复用返回的 session.sessionId',
                        },
                      }
                    : {}),
                },
              },
            },
      ),
    };
  });

  // 处理工具调用请求
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { arguments: args } = request.params;
    const name =
      request.params.name === 'browser_capture_checkpoint'
        ? 'browser_tab_checkpoint'
        : request.params.name;

    try {
      if (name === RUN_CODE_TOOL_NAME) {
        const input = (args ?? {}) as Record<string, any>;
        const result = await executeScript(input.code, {
          ...(input.browser ? { browser: input.browser } : {}),
          ...(input.session ? { session: input.session } : {}),
          ...(input.timeoutSec !== undefined ? { executionTimeoutSec: input.timeoutSec } : {}),
          signal: extra?.signal,
          source: 'mcp',
        });
        const tooLarge = Buffer.byteLength(JSON.stringify(result)) >= RESPONSE_SIZE_MAX;
        return {
          content: formatResponseWithSizeCheck(result, name, input),
          ...(result.success && !tooLarge ? {} : { isError: true }),
        };
      }
      if (name !== PLUGIN_INVOKE_TOOL_NAME && !(name in MCP_TOOL_ACTIONS)) {
        throw new Error(`Unknown tool: ${name}`);
      }
      let result: any;
      if (name === PLUGIN_INVOKE_TOOL_NAME) {
        result = await invokePluginTool(args, client.invokePlugin);
      } else {
        const { session, outputPath, ...payload } = (args ?? {}) as Record<string, any>;
        if (name === 'browser_manage' && !MCP_BROWSER_MANAGE_OPERATIONS.includes(payload.operation))
          throw new Error('Unsupported MCP browser_manage operation');
        if (name === 'browser_page_record' && outputPath && payload.operation !== 'stop')
          throw new Error('outputPath requires operation "stop"');
        if (name === 'browser_set_mock' && payload.payloadFile) {
          if (!existsSync(payload.payloadFile))
            throw new Error(`Payload file not found: ${payload.payloadFile}`);
          const fileData = JSON.parse(readFileSync(payload.payloadFile, 'utf-8'));
          for (const field of [
            'tabId',
            'apiName',
            'mockData',
            'fields',
            'enabled',
            'duration',
            'conditions',
          ]) {
            if (fileData[field] !== undefined) payload[field] = fileData[field];
          }
          delete payload.payloadFile;
        }
        const acceptsBrowser = [
          'browser_get_capabilities',
          'browser_page_record',
          'browser_manage',
          'session_list',
          'session_manage',
        ].includes(name);
        const browser = acceptsBrowser ? payload.browser : undefined;
        if (acceptsBrowser) delete payload.browser;
        const selectsHost = name === 'browser_list' || name === 'browser_manage';
        const connector = selectsHost ? payload.connector : undefined;
        if (selectsHost) delete payload.connector;
        const local =
          (name === 'browser_list' && payload.provider !== undefined && connector === undefined) ||
          (name === 'browser_manage' && payload.local === true);
        if (
          connector !== undefined &&
          (typeof connector !== 'string' || !connector.trim() || local)
        )
          throw new Error('Use either a nonempty connector or local: true');
        if (name === 'browser_manage') delete payload.local;
        result = await client.invoke(MCP_TOOL_ACTIONS[name as McpBrowserToolName], payload, {
          ...(session ? { session } : {}),
          ...(browser ? { browser } : {}),
          ...(connector ? { connector } : {}),
          ...(local ? { local: true } : {}),
        });
        if ((name === 'browser_page_download' || name === 'browser_page_record') && outputPath) {
          const artifact = name === 'browser_page_download' ? result.download : result.recording;
          await client.saveArtifact(artifact, outputPath, session ? { session } : {});
          result = { ...result, outputPath };
        }
        if (name === 'browser_page_screenshot') {
          return {
            content: [
              {
                type: 'image' as const,
                data: result.data,
                mimeType: result.meta?.format === 'jpeg' ? 'image/jpeg' : 'image/png',
              },
              {
                type: 'text' as const,
                text: JSON.stringify({
                  meta: result.meta,
                  ...(result.session ? { session: result.session } : {}),
                }),
              },
            ],
          };
        }
        if (name === 'browser_run_actions') {
          const screenshots = (result.results ?? []).filter(
            (step: any) => step.success && step.action === 'page_screenshot' && step.data?.data,
          );
          if (screenshots.length) {
            return {
              content: [
                ...screenshots.map((step: any) => ({
                  type: 'image' as const,
                  data: step.data.data,
                  mimeType: step.data.meta?.format === 'jpeg' ? 'image/jpeg' : 'image/png',
                })),
                ...formatResponseWithSizeCheck(
                  {
                    ...result,
                    results: result.results.map((step: any) =>
                      step.action === 'page_screenshot' && step.success
                        ? { ...step, data: { meta: step.data?.meta } }
                        : step,
                    ),
                  },
                  name,
                  args,
                ),
              ],
              ...(result.failedStep !== undefined ? { isError: true } : {}),
            };
          }
        }
      }

      // 使用智能格式化返回结果
      return {
        content: formatResponseWithSizeCheck(result, name, args),
        ...(result?.action?.success === false || result?.failedStep !== undefined
          ? { isError: true }
          : {}),
      };
    } catch (error) {
      logError(`Error executing tool ${name}:`, error);

      return {
        content: [
          {
            type: 'text',
            text: `Error: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      };
    }
  });
}

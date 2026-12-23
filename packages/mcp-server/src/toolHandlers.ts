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
  MCP_BROWSER_LIFECYCLE_OPERATIONS,
  MCP_DIAGNOSTICS_OPERATIONS,
  MCP_DIRECT_TOOL_ACTIONS,
  MCP_ENVIRONMENT_OPERATIONS,
  MCP_INTERACT_OPERATIONS,
  MCP_INTERCEPT_OPERATIONS,
  MCP_SESSION_OPERATIONS,
  MCP_TAB_OPERATIONS,
  PLUGIN_INVOKE_TOOL_NAME,
  RUN_CODE_TOOL_NAME,
  isMcpCompoundToolName,
  isMcpDirectToolName,
  type McpCompoundToolName,
} from './toolActions.js';
import { createTools } from './toolCatalog.js';
import { formatResponseWithSizeCheck } from './formatResponse.js';

interface ResolvedInvocation {
  action: client.BrowserAction;
  payload: Record<string, any>;
  options: {
    session?: string;
    browser?: string;
    connector?: string;
    local?: boolean;
  };
  outputPath?: string;
}

const LIFECYCLE_OPERATIONS = new Set<string>(MCP_BROWSER_LIFECYCLE_OPERATIONS);

function lookupOperation<T extends Record<string, client.BrowserAction>>(
  table: T,
  operation: unknown,
): T[keyof T] | undefined {
  if (typeof operation !== 'string') return undefined;
  return Object.prototype.hasOwnProperty.call(table, operation)
    ? table[operation as keyof T]
    : undefined;
}

function validateHostRouting(connector: unknown, local: boolean): string | undefined {
  if (connector !== undefined && (typeof connector !== 'string' || !connector.trim() || local)) {
    throw new Error('Use either a nonempty connector or local: true');
  }
  return typeof connector === 'string' ? connector : undefined;
}

function expandMockPayloadFile(payload: Record<string, any>): void {
  if (!payload.payloadFile) return;
  if (!existsSync(payload.payloadFile)) {
    throw new Error(`Payload file not found: ${payload.payloadFile}`);
  }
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

function resolveCompoundToolInvocation(
  name: McpCompoundToolName,
  rawArgs: Record<string, any>,
): ResolvedInvocation {
  const { session, ...rest } = rawArgs;
  const sessionOption = session ? { session } : {};

  switch (name) {
    case 'browser_manage': {
      const operation = rest.operation;
      if (operation === 'list') {
        const explicitLocal = rest.local === true;
        const connector = validateHostRouting(rest.connector, explicitLocal);
        const local = (rest.provider !== undefined && connector === undefined) || explicitLocal;
        const payload: Record<string, any> = {};
        if (rest.provider !== undefined) payload.provider = rest.provider;
        if (rest.launchForm !== undefined) payload.launchForm = rest.launchForm;
        return {
          action: 'browser_list',
          payload,
          options: {
            ...(connector ? { connector } : {}),
            ...(local ? { local: true } : {}),
          },
        };
      }
      if (operation === 'select') {
        if (typeof rest.browser !== 'string') {
          throw new Error('browser_manage select requires a browser string (use "" to clear)');
        }
        return {
          action: 'browser_manage',
          payload: { operation: 'select', browser: rest.browser },
          options: {},
        };
      }
      if (operation === 'capabilities') {
        const { browser, app } = rest;
        return {
          action: 'get_capabilities',
          payload: app !== undefined ? { app } : {},
          options: {
            ...(browser ? { browser } : {}),
            ...sessionOption,
          },
        };
      }
      if (operation === 'request_permission') {
        const { browser, domain } = rest;
        if (typeof domain !== 'string' || !domain.trim()) {
          throw new Error('browser_manage request_permission requires a nonempty domain');
        }
        return {
          action: 'request_permission',
          payload: { domain },
          options: {
            ...(browser ? { browser } : {}),
            ...sessionOption,
          },
        };
      }
      if (typeof operation === 'string' && LIFECYCLE_OPERATIONS.has(operation)) {
        const local = rest.local === true;
        const connector = validateHostRouting(rest.connector, local);
        const { browser, connector: _connector, local: _local, ...payload } = rest;
        return {
          action: 'browser_manage',
          payload,
          options: {
            ...(browser ? { browser } : {}),
            ...(connector ? { connector } : {}),
            ...(local ? { local: true } : {}),
          },
        };
      }
      throw new Error(`Unsupported browser_manage operation: ${String(operation)}`);
    }

    case 'session_manage': {
      const { browser, ...payload } = rest;
      const action = lookupOperation(MCP_SESSION_OPERATIONS, payload.operation);
      if (!action) {
        throw new Error(`Unsupported session_manage operation: ${String(payload.operation)}`);
      }
      if (action === 'session_list') {
        return {
          action,
          payload: {},
          options: browser ? { browser } : {},
        };
      }
      return {
        action,
        payload,
        options: {
          ...(browser ? { browser } : {}),
          ...sessionOption,
        },
      };
    }

    case 'browser_tab': {
      const { operation, ...payload } = rest;
      const action = lookupOperation(MCP_TAB_OPERATIONS, operation);
      if (!action) throw new Error(`Unsupported browser_tab operation: ${String(operation)}`);
      return { action, payload, options: sessionOption };
    }

    case 'browser_diagnostics': {
      const { operation, ...payload } = rest;
      const action = lookupOperation(MCP_DIAGNOSTICS_OPERATIONS, operation);
      if (!action) {
        throw new Error(`Unsupported browser_diagnostics operation: ${String(operation)}`);
      }
      if (action === 'get_requests') {
        if (payload.count === undefined && payload.limit !== undefined) {
          payload.count = payload.limit;
        }
        delete payload.limit;
      }
      return { action, payload, options: sessionOption };
    }

    case 'browser_intercept': {
      const { operation, ...payload } = rest;
      const action = lookupOperation(MCP_INTERCEPT_OPERATIONS, operation);
      if (!action) throw new Error(`Unsupported browser_intercept operation: ${String(operation)}`);
      if (action === 'set_mock') expandMockPayloadFile(payload);
      return { action, payload, options: sessionOption };
    }

    case 'browser_environment': {
      const { operation, ...payload } = rest;
      const action = lookupOperation(MCP_ENVIRONMENT_OPERATIONS, operation);
      if (!action) {
        throw new Error(`Unsupported browser_environment operation: ${String(operation)}`);
      }
      return { action, payload, options: sessionOption };
    }

    case 'browser_page_inspect': {
      const { target = 'elements', ...payload } = rest;
      if (target === 'frames') {
        return { action: 'page_frames', payload: { tabId: payload.tabId }, options: sessionOption };
      }
      if (target === 'elements') {
        return { action: 'page_inspect', payload, options: sessionOption };
      }
      throw new Error(`Unsupported browser_page_inspect target: ${String(target)}`);
    }

    case 'browser_page_interact': {
      const { operation, ...payload } = rest;
      const action = lookupOperation(MCP_INTERACT_OPERATIONS, operation);
      if (!action) {
        throw new Error(`Unsupported browser_page_interact operation: ${String(operation)}`);
      }
      return { action, payload, options: sessionOption };
    }

    case 'browser_page_eval': {
      const hasExpression = rest.expression !== undefined;
      const hasToolRef = rest.toolRef !== undefined;
      if (hasExpression === hasToolRef) {
        throw new Error(
          'browser_page_eval requires either expression or toolRef (mutually exclusive)',
        );
      }
      if (hasToolRef) {
        return {
          action: 'page_call_tool',
          payload: {
            tabId: rest.tabId,
            toolRef: rest.toolRef,
            ...(rest.arguments !== undefined ? { arguments: rest.arguments } : {}),
          },
          options: sessionOption,
        };
      }
      if (rest.arguments !== undefined) {
        throw new Error('arguments is only supported with toolRef');
      }
      return { action: 'page_eval', payload: rest, options: sessionOption };
    }

    case 'browser_page_media': {
      const { operation, browser, outputPath, ...payload } = rest;
      const mediaOptions = {
        ...(browser ? { browser } : {}),
        ...sessionOption,
      };
      if (operation === 'upload') {
        if (outputPath)
          throw new Error('outputPath is only supported for download and record_stop');
        return { action: 'page_upload', payload, options: mediaOptions };
      }
      if (operation === 'download') {
        const { observe: _observe, diagnostics: _diagnostics, ...downloadPayload } = payload;
        return {
          action: 'page_download',
          payload: downloadPayload,
          options: mediaOptions,
          outputPath,
        };
      }
      if (
        operation === 'record_start' ||
        operation === 'record_status' ||
        operation === 'record_stop'
      ) {
        const recordOp = operation.slice('record_'.length);
        if (outputPath && recordOp !== 'stop') {
          throw new Error('outputPath requires operation "record_stop"');
        }
        const { observe: _observe, diagnostics: _diagnostics, ...recordPayload } = payload;
        return {
          action: 'page_record',
          payload: { ...recordPayload, operation: recordOp },
          options: mediaOptions,
          outputPath,
        };
      }
      throw new Error(`Unsupported browser_page_media operation: ${String(operation)}`);
    }

    default: {
      const _exhaustive: never = name;
      throw new Error(`Unknown tool: ${String(_exhaustive)}`);
    }
  }
}

export function registerToolHandlers(
  server: Server,
  logError: (message: string, error: unknown) => void,
) {
  const tools = createTools();

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: tools.map((tool: Tool): Tool =>
        tool.name === PLUGIN_INVOKE_TOOL_NAME || tool.name === RUN_CODE_TOOL_NAME
          ? tool
          : {
              ...tool,
              inputSchema: {
                ...tool.inputSchema,
                properties: {
                  ...tool.inputSchema.properties,
                  session: {
                    type: 'string',
                    description:
                      'Pass new on the first browser_tab open / browser_page_snapshot; reuse the returned session.sessionId afterwards',
                  },
                },
              },
            },
      ),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args } = request.params;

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

      if (name === PLUGIN_INVOKE_TOOL_NAME) {
        const result = await invokePluginTool(args, client.invokePlugin);
        return {
          content: formatResponseWithSizeCheck(result, name, args),
        };
      }

      let resolved: ResolvedInvocation;
      const rawArgs = (args ?? {}) as Record<string, any>;
      if (isMcpDirectToolName(name)) {
        const { session, ...payload } = rawArgs;
        resolved = {
          action: MCP_DIRECT_TOOL_ACTIONS[name],
          payload,
          options: session ? { session } : {},
        };
      } else if (isMcpCompoundToolName(name)) {
        resolved = resolveCompoundToolInvocation(name, rawArgs);
      } else {
        throw new Error(`Unknown tool: ${name}`);
      }

      let result: any = await client.invoke(resolved.action, resolved.payload, resolved.options);

      if (
        (resolved.action === 'page_download' || resolved.action === 'page_record') &&
        resolved.outputPath
      ) {
        const artifact = resolved.action === 'page_download' ? result.download : result.recording;
        await client.saveArtifact(artifact, resolved.outputPath, {
          ...(resolved.options.browser ? { browser: resolved.options.browser } : {}),
          ...(resolved.options.session ? { session: resolved.options.session } : {}),
        });
        result = { ...result, outputPath: resolved.outputPath };
      }

      if (resolved.action === 'page_screenshot') {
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

      if (resolved.action === 'run_actions') {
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
                resolved.action,
                resolved.payload,
              ),
            ],
            ...(result.failedStep !== undefined ? { isError: true } : {}),
          };
        }
      }

      return {
        content: formatResponseWithSizeCheck(result, resolved.action, resolved.payload),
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

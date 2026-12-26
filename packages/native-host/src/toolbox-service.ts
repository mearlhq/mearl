import { homedir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import {
  findPluginRegistration,
  getPluginPermissions,
  invokeRegisteredToolboxPlugin,
  PluginTaskClient,
  pluginDirectory,
  listPluginNames,
  readPluginPageBundleChunk,
  refreshRegisteredPlugin,
  getSkillEnabled,
  setPluginGrantedPermissions,
  setSkillEnabled,
  type PluginExecutionContext,
} from '@mearl/client/plugin';
import { uninstallPlugin } from '@mearl/setup/plugin';
import { runCommand } from '@mearl/daemon-core';
import type {
  ToolboxResultRequest,
  ToolboxTaskRequest,
  ToolboxServiceResponse,
  ToolboxPluginActionResult,
  ToolboxPageChunkResult,
  ToolboxPluginTool,
  ToolboxToolInvokeResult,
  ToolboxToolOpenResult,
  ToolboxToolsListResult,
  ToolboxSkillUpdate,
  PluginTaskStartResult,
} from '@mearl/browser-core';
import { pluginPageResults } from './plugin-page-results.js';
import {
  BUILTIN_BROWSER_MANAGER_COMMANDS,
  BUILTIN_BROWSER_MANAGER_PLUGIN,
  BUILTIN_BROWSER_MANAGER_TOOL_ID,
  getBuiltinBrowserManagerTool,
  openBuiltinBrowserManagerTool,
  readBuiltinBrowserManagerChunk,
} from './builtin-browser-manager-toolbox.js';

const PLUGIN_TOOL_PREFIX = 'plugin:';
// The response envelope and length prefix share the native messaging limit.
const INLINE_TOOL_RESULT_BYTES = 512 * 1024 - 256;
const taskQueries = new Map<string, PluginTaskClient>();

function globalSkillUpdate(entry: string): ToolboxSkillUpdate | undefined {
  const directory = dirname(dirname(resolve(entry)));
  const name = basename(directory);
  if (directory !== resolve(homedir(), '.agents', 'skills', name)) return undefined;
  return { name, scope: 'global' };
}

export interface ToolboxServiceDependencies {
  taskClient?: (plugin: string, context?: PluginExecutionContext) => PluginTaskClient;
  findRegistration?: typeof findPluginRegistration;
  invokePlugin?: typeof invokeRegisteredToolboxPlugin;
  invokeBuiltinBrowserManager?: (
    command: string,
    input: Record<string, unknown>,
  ) => Promise<unknown>;
  includeBuiltinTools?: boolean;
  listPlugins?: typeof listPluginNames;
  readPageChunk?: typeof readPluginPageBundleChunk;
  refreshRegistration?: typeof refreshRegisteredPlugin;
  uninstallPlugin?: typeof uninstallPlugin;
}

export interface ToolboxAgentRuntime {
  toolId: string;
  skill: string;
}

function pluginNameFromToolId(id: unknown): string {
  if (typeof id !== 'string' || !id.startsWith(PLUGIN_TOOL_PREFIX)) {
    throw new Error('Tool id is invalid');
  }
  const plugin = id.slice(PLUGIN_TOOL_PREFIX.length);
  if (!/^[a-z][a-z0-9_-]*$/.test(plugin)) throw new Error('Tool id is invalid');
  return plugin;
}

function serializeJson(value: unknown, label: string): string {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new Error(`${label} must be JSON serializable`);
  }
  if (serialized === undefined) throw new Error(`${label} must be JSON serializable`);
  return serialized;
}

function jsonValue(value: unknown, label: string, maximumBytes: number): unknown {
  const serialized = serializeJson(value, label);
  if (Buffer.byteLength(serialized, 'utf8') > maximumBytes) {
    throw new Error(`${label} is too large`);
  }
  return JSON.parse(serialized);
}

function invocation(
  id: unknown,
  command: unknown,
  input: unknown,
  dependencies: ToolboxServiceDependencies,
) {
  const plugin = pluginNameFromToolId(id);
  if (typeof command !== 'string' || !/^[a-z][a-z0-9-]*$/.test(command)) {
    throw new Error('Tool command is invalid');
  }
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) {
    throw new Error('Tool input must be an object');
  }
  const find = dependencies.findRegistration ?? findPluginRegistration;
  const page = find(plugin)?.toolbox?.page;
  if (!page || !page.commands.includes(command)) {
    throw new Error(`Tool command is not allowed: ${command}`);
  }
  return {
    command,
    input: jsonValue(input ?? {}, 'Tool input', 256 * 1024) as Record<string, unknown>,
    invoke: dependencies.invokePlugin ?? invokeRegisteredToolboxPlugin,
    plugin,
  };
}

export async function listToolboxPluginTools(
  dependencies: ToolboxServiceDependencies = {},
): Promise<ToolboxToolsListResult> {
  const list = dependencies.listPlugins ?? listPluginNames;
  const find = dependencies.findRegistration ?? findPluginRegistration;
  const refresh = dependencies.refreshRegistration ?? refreshRegisteredPlugin;
  const registrations = await Promise.all(
    list().map(async plugin => {
      try {
        const registration =
          dependencies.findRegistration && !dependencies.refreshRegistration
            ? find(plugin)
            : await refresh(plugin);
        return { plugin, registration };
      } catch {
        // An incomplete local update keeps the last valid snapshot; the specific error is reported when the tool is opened.
        try {
          return { plugin, registration: find(plugin) };
        } catch {
          return { plugin, registration: undefined };
        }
      }
    }),
  );
  const candidates = registrations.flatMap<{ entry: string; tool: ToolboxPluginTool }>(
    ({ plugin, registration }) => {
      try {
        const contribution = registration?.toolbox;
        if (!registration || !contribution) return [];
        const skillUpdate = globalSkillUpdate(registration.entry);
        const skillEnabled =
          basename(dirname(registration.entry)) === 'scripts'
            ? getSkillEnabled(dirname(dirname(resolve(registration.entry))))
            : undefined;
        return [
          {
            entry: registration.entry,
            tool: {
              id: `${PLUGIN_TOOL_PREFIX}${plugin}`,
              plugin,
              title: contribution.title,
              ...(contribution.displayMode ? { displayMode: contribution.displayMode } : {}),
              ...(contribution.urlHandlers ? { urlHandlers: contribution.urlHandlers } : {}),
              ...(contribution.description ? { description: contribution.description } : {}),
              ...(contribution.icon ? { icon: contribution.icon } : {}),
              ...(contribution.locales ? { locales: contribution.locales } : {}),
              order: contribution.order ?? 100,
              ...(skillUpdate ? { skillUpdate } : {}),
              ...(skillEnabled !== undefined ? { skillEnabled } : {}),
            },
          },
        ];
      } catch {
        return [];
      }
    },
  );
  const includeBuiltin = dependencies.includeBuiltinTools ?? dependencies.listPlugins === undefined;
  const builtinBrowserManager = includeBuiltin ? getBuiltinBrowserManagerTool() : null;
  const filteredCandidates = builtinBrowserManager
    ? [
        {
          entry: `builtin:${BUILTIN_BROWSER_MANAGER_PLUGIN}`,
          tool: builtinBrowserManager,
        },
        ...candidates.filter(candidate => candidate.tool.id !== BUILTIN_BROWSER_MANAGER_TOOL_ID),
      ]
    : candidates;
  filteredCandidates.sort(
    (left, right) =>
      left.tool.order - right.tool.order ||
      left.tool.title.localeCompare(right.tool.title) ||
      left.tool.plugin.localeCompare(right.tool.plugin),
  );
  const seenEntries = new Set<string>();
  const seenIds = new Set<string>();
  const tools = filteredCandidates.flatMap(({ entry, tool }) => {
    if (seenEntries.has(entry) || seenIds.has(tool.id)) return [];
    seenEntries.add(entry);
    seenIds.add(tool.id);
    return [tool];
  });
  return { tools };
}

export async function uninstallToolboxPlugin(
  id: unknown,
  dependencies: ToolboxServiceDependencies = {},
): Promise<ToolboxPluginActionResult> {
  if (id === BUILTIN_BROWSER_MANAGER_TOOL_ID) {
    throw new Error('Built-in tool cannot be uninstalled');
  }
  const plugin = pluginNameFromToolId(id);
  const registration = (dependencies.findRegistration ?? findPluginRegistration)(plugin);
  // Already-unregistered tools still succeed so the browser can clear cached pages, menus and stale rows.
  if (!registration) return { plugin, removed: false };
  if (!registration.toolbox) throw new Error(`Tool is not registered: ${id}`);
  const result = await (dependencies.uninstallPlugin ?? uninstallPlugin)(
    plugin,
    (command, args, options) =>
      runCommand(command, args, {
        ...options,
        tee: false,
        capture: true,
      }),
  );
  return { plugin, removed: result.removed };
}

export function setToolboxSkillEnabled(
  id: unknown,
  enabled: unknown,
  dependencies: ToolboxServiceDependencies = {},
): { enabled: boolean } {
  if (typeof enabled !== 'boolean') throw new Error('Skill enabled must be a boolean');
  const plugin = pluginNameFromToolId(id);
  const registration = (dependencies.findRegistration ?? findPluginRegistration)(plugin);
  if (!registration?.toolbox) throw new Error(`Tool is not registered: ${id}`);
  if (basename(dirname(registration.entry)) !== 'scripts') {
    throw new Error('Skill directory for the tool not found');
  }
  setSkillEnabled(dirname(dirname(resolve(registration.entry))), enabled);
  return { enabled };
}

export function handleToolboxToolPermissions(
  id: unknown,
  granted?: unknown,
): ToolboxServiceResponse<'toolbox_tool_permissions'> {
  if (id === BUILTIN_BROWSER_MANAGER_TOOL_ID) {
    return { requested: [], granted: [] };
  }
  const plugin = pluginNameFromToolId(id);
  if (granted === undefined) return getPluginPermissions(plugin);
  return setPluginGrantedPermissions(plugin, granted);
}

export async function openToolboxPluginTool(
  id: unknown,
  _context: PluginExecutionContext,
  dependencies: ToolboxServiceDependencies = {},
): Promise<ToolboxToolOpenResult> {
  if (id === BUILTIN_BROWSER_MANAGER_TOOL_ID) {
    return openBuiltinBrowserManagerTool();
  }
  const plugin = pluginNameFromToolId(id);
  const find = dependencies.findRegistration ?? findPluginRegistration;
  const registration =
    dependencies.findRegistration && !dependencies.refreshRegistration
      ? find(plugin)
      : await (dependencies.refreshRegistration ?? refreshRegisteredPlugin)(plugin, true);
  const contribution = registration?.toolbox;
  const bundle = registration?.pageBundle;
  if (!contribution || !bundle) throw new Error(`Tool is not registered: ${id}`);
  const { agent } = contribution;
  const skillUpdate = globalSkillUpdate(registration.entry);
  const permissions = contribution.permissions?.length ? getPluginPermissions(plugin) : undefined;
  return {
    title: contribution.title,
    ...(contribution.displayMode ? { displayMode: contribution.displayMode } : {}),
    ...(contribution.icon ? { icon: contribution.icon } : {}),
    ...(contribution.locales ? { locales: contribution.locales } : {}),
    ...(agent
      ? {
          agent: {
            enabled: true,
            layout: agent.layout ?? 'drawer',
            ...(agent.pageElementActions !== undefined
              ? { pageElementActions: agent.pageElementActions }
              : {}),
          },
        }
      : {}),
    ...(skillUpdate ? { skillUpdate } : {}),
    ...(permissions ? { permissions } : {}),
    page: {
      type: 'sandbox',
      ...(contribution.page.runtime ? { runtime: contribution.page.runtime } : {}),
      ...(contribution.page.components?.length ? { components: contribution.page.components } : {}),
      hash: bundle.hash,
      size: bundle.size,
      chunks: bundle.chunks,
    },
  };
}

export function resolveToolboxPluginAgent(
  id: unknown,
  dependencies: ToolboxServiceDependencies = {},
): ToolboxAgentRuntime {
  const plugin = pluginNameFromToolId(id);
  const find = dependencies.findRegistration ?? findPluginRegistration;
  const contribution = find(plugin)?.toolbox;
  const agent = contribution?.agent;
  if (!contribution || !agent) throw new Error(`Tool Agent is not registered: ${String(id)}`);
  return {
    toolId: id as string,
    skill: agent.skill,
  };
}

export function readToolboxPluginPageChunk(
  id: unknown,
  hash: unknown,
  index: unknown,
  dependencies: ToolboxServiceDependencies = {},
): ToolboxPageChunkResult {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) {
    throw new Error('Tool page hash is invalid');
  }
  if (!Number.isInteger(index)) throw new Error('Tool page chunk index is invalid');
  if (id === BUILTIN_BROWSER_MANAGER_TOOL_ID) {
    return readBuiltinBrowserManagerChunk(hash, index as number);
  }
  const plugin = pluginNameFromToolId(id);
  return (dependencies.readPageChunk ?? readPluginPageBundleChunk)(plugin, hash, index as number);
}

export async function invokeToolboxPluginTool(
  id: unknown,
  command: unknown,
  input: unknown,
  context: PluginExecutionContext,
  dependencies: ToolboxServiceDependencies = {},
): Promise<ToolboxToolInvokeResult> {
  if (id === BUILTIN_BROWSER_MANAGER_TOOL_ID) {
    if (typeof command !== 'string' || !BUILTIN_BROWSER_MANAGER_COMMANDS.has(command)) {
      throw new Error(`Tool command is not allowed: ${String(command)}`);
    }
    if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) {
      throw new Error('Tool input must be an object');
    }
    if (!dependencies.invokeBuiltinBrowserManager) {
      throw new Error('Browser manager toolbox handler is unavailable');
    }
    const normalizedInput = jsonValue(input ?? {}, 'Tool input', 256 * 1024) as Record<
      string,
      unknown
    >;
    const result = await dependencies.invokeBuiltinBrowserManager(command, normalizedInput);
    const serialized = serializeJson(result, 'Tool result');
    if (Buffer.byteLength(serialized) <= INLINE_TOOL_RESULT_BYTES)
      return { result: JSON.parse(serialized) };
    return {
      resource: pluginPageResults.store(
        `command:${BUILTIN_BROWSER_MANAGER_PLUGIN}`,
        Buffer.from(serialized),
      ),
    };
  }
  const prepared = invocation(id, command, input, dependencies);
  const result = await prepared.invoke(
    prepared.plugin,
    { command: prepared.command, input: prepared.input },
    context,
  );
  const serialized = serializeJson(result, 'Tool result');
  if (Buffer.byteLength(serialized) <= INLINE_TOOL_RESULT_BYTES)
    return { result: JSON.parse(serialized) };
  return {
    resource: pluginPageResults.store(`command:${prepared.plugin}`, Buffer.from(serialized)),
  };
}

export function readToolboxPluginResult(
  id: unknown,
  request: ToolboxResultRequest,
): ToolboxServiceResponse<'toolbox_tool_result'> {
  const plugin = pluginNameFromToolId(id);
  if (request.operation !== 'result_chunk' && request.operation !== 'result_release')
    throw new Error('Invalid toolbox reply operation');
  return pluginPageResults.read(`command:${plugin}`, request.operation, request);
}

function taskClient(
  plugin: string,
  context: PluginExecutionContext | undefined,
  dependencies: ToolboxServiceDependencies,
): PluginTaskClient {
  if (dependencies.taskClient) return dependencies.taskClient(plugin, context);
  const options = {
    plugin,
    access: 'toolbox' as const,
    source: 'toolbox' as const,
    scopeId: String(process.pid),
    invoke:
      context?.invoke ??
      (async () => {
        throw new Error('Query connections cannot invoke browser actions');
      }),
  };
  if (context) return new PluginTaskClient(options);
  const key = `${pluginDirectory()}:${plugin}`;
  let client = taskQueries.get(key);
  if (!client) {
    client = new PluginTaskClient(options);
    taskQueries.set(key, client);
  }
  return client;
}

async function startToolboxTask(
  id: unknown,
  command: unknown,
  input: unknown,
  context: PluginExecutionContext,
  dependencies: ToolboxServiceDependencies = {},
  options: { executionTimeoutMs?: number; idempotencyKey?: string } = {},
): Promise<PluginTaskStartResult> {
  const prepared = invocation(id, command, input, dependencies);
  const client = taskClient(prepared.plugin, context, dependencies);
  try {
    const started = await client.start(
      prepared.plugin,
      { command: prepared.command, input: prepared.input },
      options,
    );
    const observe = async () => {
      let cursor = 0;
      while (true) {
        const page = await client.events(started.taskId, cursor, 25000);
        cursor = page.nextCursor;
        if (!['queued', 'running', 'cancelling'].includes(page.task.state)) return;
      }
    };
    void observe()
      .finally(() => client.disconnect())
      .catch(() => {});
    return started;
  } catch (error) {
    client.disconnect();
    throw error;
  }
}

export async function handleToolboxTask(
  data: ToolboxTaskRequest,
  context: PluginExecutionContext,
  dependencies: ToolboxServiceDependencies = {},
): Promise<ToolboxServiceResponse<'toolbox_task'>> {
  const query = () => taskClient(pluginNameFromToolId(data.id), undefined, dependencies);
  const operation = data?.operation;
  switch (operation) {
    case 'start':
      return startToolboxTask(data.id, data.command, data.input, context, dependencies, {
        executionTimeoutMs: data.executionTimeoutMs,
        idempotencyKey: data.idempotencyKey,
      });
    case 'get':
      return query().get(data.taskId);
    case 'list':
      return query().list(data.activeOnly !== false, {
        cursor: data.cursor,
        limit: data.limit,
      });
    case 'cancel':
      return query().cancel(data.taskId);
    case 'events':
      return query().events(data.taskId, data.cursor ?? 0, data.waitMs ?? 0);
    case 'result':
      return query().resultChunk(data.taskId, data.index);
    case 'diagnose': {
      const { id: _id, operation: _operation, ...options } = data;
      if (
        Object.keys(options).some(
          key =>
            !['taskId', 'instanceId', 'includeErrorMessages', 'includeLocalPaths'].includes(key),
        )
      )
        throw new Error('Invalid diagnostic options');
      return query().diagnose(options);
    }
    default: {
      const unhandledOperation: never = operation;
      throw new Error(`Invalid toolbox task operation: ${String(unhandledOperation)}`);
    }
  }
}

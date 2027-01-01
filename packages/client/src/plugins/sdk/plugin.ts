import {
  formatCommandSchemaHelp,
  normalizePluginCommandSchema,
  validateAndCoerceCommandInput,
  type PluginCommandArgSchema,
  type PluginCommandArgType,
  type PluginCommandOptions,
  type PluginCommandSchema,
} from './pluginCommandSchema.js';
export type {
  PluginCommandArgSchema,
  PluginCommandArgType,
  PluginCommandOptions,
  PluginCommandSchema,
} from './pluginCommandSchema.js';
import { normalizePluginState, pluginStateSignature } from './pluginStateDefinition.js';
import type { CommandRunner } from '@mearl/daemon-core';
import {
  normalizePluginTaskRecovery,
  pluginRecoverySignature,
} from './pluginRecoveryDefinition.js';
import type {
  PluginTaskRecoveryDeclaration,
  PluginTaskCheckpoint,
  PluginCheckpointMigrationInput,
} from '@mearl/browser-core';
import type { PluginStateDeclaration } from '@mearl/browser-core';
import type { PluginModelRequest, PluginModelResult } from '@mearl/browser-core';
import { normalizePluginPageRuntime } from './pluginPageDefinition.js';
import type { PluginPageRuntime } from '@mearl/browser-core';
import { loadPluginAppProfiles } from './pluginAppProfiles.js';
import type {
  AppProfileContribution,
  BackgroundJobManageResult,
  PluginScheduleOperation,
} from '@mearl/browser-core';
export type {
  AppProfileContribution,
  AppProfileDefinition,
  ToolboxUrlHandler,
} from '@mearl/browser-core';
export { invokePageEvalWithArgs } from '../../pageEvalArguments.js';
import { readInstalledSkillMetadata } from '../skillManifest.js';
import { dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import { COMMAND_MAP } from '../../commands.js';
import { findOfficialPlugin } from '../officialPluginCatalog.js';
import {
  normalizePluginDependencies,
  type PluginDependenciesDeclaration,
} from './pluginDependencyDefinition.js';
import {
  ensureOfficialPluginRegistered,
  ensurePluginDependencyRegistered,
  type OfficialPluginInstaller,
  type PluginDependencyInstaller,
} from '../officialPluginInstaller.js';
import {
  findPluginRegistration,
  pluginRegistrationNeedsRefresh,
  registerPlugin,
  pluginDirectory,
  normalizePluginToolboxContribution,
  PluginError,
  type PluginToolboxContribution,
  type PluginRegistration,
} from '../pluginRegistry.js';
import { pluginFileVersion } from '../pluginSource.js';
import { describePythonPlugin, runPythonPluginCommand } from '../runtime/pythonPlugin.js';
import {
  createPluginInvocationIdentity,
  type PluginCommandContext,
  type PluginInvocationIdentity,
  type PluginInvocationSource,
} from '../runtime/pluginExecution.js';
import { createSiteHelpers } from '../runtime/pluginSiteHelpers.js';
import type { UnifiedInvokeOptions } from '../../unified.js';

export type {
  PluginCommandContext,
  PluginExecutionHost,
  PluginInvocationIdentity,
  PluginInvocationSource,
  PluginSiteRequestOptions,
  PluginSiteRequestResult,
  PluginSiteTabHandle,
  PluginSiteTabOptions,
  PluginSiteTabTarget,
} from '../runtime/pluginExecution.js';
export {
  executeRegisteredPlugin,
  type PluginExecutorOptions,
  type PluginExecutorDependencies,
} from '../runtime/pluginExecutor.js';
export { PluginTaskClient } from '../clients/pluginTasks.js';
export { cleanupPluginRuntime } from '../runtime/pluginRuntimeCleanup.js';
export { PluginPageClient } from '../clients/pluginPages.js';

export {
  assertPluginName,
  clearPluginGrantedPermissions,
  findPluginDirectoryEntry,
  findPluginEntry,
  findPluginRegistration,
  getPluginPermissions,
  hasPluginPermission,
  pluginRegistrationNeedsRefresh,
  listPluginNames,
  pluginDirectory,
  registerPlugin,
  resolvePluginEntry,
  setPluginGrantedPermissions,
  unregisterPlugin,
  PluginError,
  readPluginPageBundleChunk,
  type PluginRegistration,
  type PluginRegistrationOptions,
  type PluginToolboxAgentConfig,
  type PluginPageBundleRegistration,
  type PluginToolboxContribution,
  type PluginToolboxLocale,
  type PluginToolboxSandboxPage,
} from '../pluginRegistry.js';

export {
  findOfficialPlugin,
  listOfficialPluginNames,
  OFFICIAL_PLUGIN_MANAGER,
  OFFICIAL_PLUGINS,
  readOfficialPluginCatalog,
  replaceOfficialPluginCatalog,
  uninstallOfficialPluginCatalog,
  validateOfficialPluginCatalog,
  type PluginCatalogSelection,
  type PluginCatalog,
  type OfficialPluginDefinition,
  type OfficialPluginName,
} from '../officialPluginCatalog.js';
export {
  DEPENDENCY_PLUGIN_MANAGER,
  normalizePluginDependencies,
  type PluginDependenciesDeclaration,
  type PluginDependencyDeclaration,
} from './pluginDependencyDefinition.js';
export type { PluginDependencyInstaller } from '../officialPluginInstaller.js';

export type PluginOptions = UnifiedInvokeOptions;

export interface StructuredPluginProgress {
  message: string;
  data?: Record<string, unknown>;
}

export type PluginProgress = string | StructuredPluginProgress;

export interface PluginInvocation {
  command: string;
  input: Record<string, any>;
}

export interface PluginInvokeOptions extends UnifiedInvokeOptions {
  onProgress?: (progress: PluginProgress) => void;
  signal?: AbortSignal;
  /** Audit label supplied by the entry point, never an authorization decision. */
  source?: PluginInvocationSource;
}

export interface PluginExecutionContext {
  runModel?(
    plugin: string,
    request: PluginModelRequest,
    options: Pick<PluginInvokeOptions, 'signal' | 'onProgress'>,
  ): Promise<PluginModelResult>;
  ensurePlugin?: OfficialPluginInstaller;
  ensureDependency?: PluginDependencyInstaller;
  source?: PluginInvocationSource;
  parentInvocation?: PluginInvocationIdentity;
  invocation?: PluginInvocationIdentity;
  resolveRegistration?: (name: string) => PluginRegistration | undefined;
  invoke(
    action: string,
    payload?: Record<string, any>,
    options?: UnifiedInvokeOptions,
    onProgress?: PluginInvokeOptions['onProgress'],
  ): Promise<any>;
}

export interface PluginApp {
  readonly options: Readonly<PluginOptions>;
  /** Examples omit the `mearl <plugin>` prefix, which help adds when displayed. */
  command(signature: string, handler: PluginHandler, options?: PluginCommandOptions): void;
  command(
    signature: string,
    handler: PluginHandler,
    description?: string,
    examples?: string[],
    schema?: PluginCommandSchema,
  ): void;
  /** Registers a page-only command, also declared in toolbox.page.commands. */
  state(collection: string, operation: string, input?: Record<string, unknown>): Promise<any>;
  model(
    request: PluginModelRequest,
    options?: Pick<PluginInvokeOptions, 'onProgress'>,
  ): Promise<PluginModelResult>;
  runtimeCommand(signature: string, handler: PluginHandler, options?: PluginCommandOptions): void;
  runtimeCommand(
    signature: string,
    handler: PluginHandler,
    description?: string,
    examples?: string[],
    schema?: PluginCommandSchema,
  ): void;
  recoveryCommand(command: string, handler: PluginHandler): void;
  checkpointMigration(
    command: string,
    handler: (
      input: PluginCheckpointMigrationInput,
      context: PluginCommandContext,
    ) => unknown | Promise<unknown>,
  ): void;
  checkpoint(data: unknown, expectedSequence: number): Promise<PluginTaskCheckpoint>;
  page(operation: string, input?: Record<string, unknown>): Promise<any>;
  schedules(
    operation: PluginScheduleOperation,
    input?: Record<string, unknown>,
  ): Promise<BackgroundJobManageResult>;
  toolboxCommand(signature: string, handler: PluginHandler, options?: PluginCommandOptions): void;
  toolboxCommand(
    signature: string,
    handler: PluginHandler,
    description?: string,
    examples?: string[],
    schema?: PluginCommandSchema,
  ): void;
  invoke(
    action: string,
    payload?: Record<string, any>,
    options?: UnifiedInvokeOptions,
  ): Promise<any>;
  progress(progress: PluginProgress): void;
}

export type PluginHandler = (
  input: Record<string, any>,
  context: PluginCommandContext,
) => unknown | Promise<unknown>;

interface RegisteredCommand {
  command: Command;
  signature: string;
  handler: PluginHandler;
  examples: string[];
  schema?: PluginCommandSchema;
  toolboxOnly: boolean;
  runtimeOnly: boolean;
}

interface PluginExecutionState {
  stack: string[];
}

function readPluginVersion(entry: string): string | undefined {
  try {
    return readInstalledSkillMetadata(resolve(dirname(entry), '..'))?.version;
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPluginInvocation(value: unknown): value is PluginInvocation {
  return isObject(value) && typeof value.command === 'string' && isObject(value.input);
}

function normalizePluginProgress(progress: PluginProgress): PluginProgress {
  if (typeof progress === 'string') {
    if (!progress) throw new Error('app.progress requires a non-empty message');
    return progress;
  }
  if (!isObject(progress) || typeof progress.message !== 'string' || !progress.message) {
    throw new Error('app.progress requires a non-empty message');
  }
  if (progress.data !== undefined && !isObject(progress.data)) {
    throw new Error('app.progress data must be an object');
  }
  let data: Record<string, unknown> | undefined;
  if (progress.data) {
    try {
      const serialized = JSON.stringify(progress.data);
      const parsed = serialized === undefined ? undefined : JSON.parse(serialized);
      if (!isObject(parsed)) throw new Error('invalid object');
      data = Object.freeze(parsed);
    } catch {
      throw new Error('app.progress data must be a JSON-serializable object');
    }
  }
  return Object.freeze({
    message: progress.message,
    ...(data ? { data } : {}),
  });
}

function missingPluginEntryMessage(entry: string, pluginName?: string): string {
  const name = pluginName ?? '<name>';
  return [
    'Plugin entry is no longer valid',
    '',
    `Plugin: ${name}`,
    `Entry: ${entry}`,
    '',
    `Uninstall command: npx @mearl/setup plugin uninstall ${name}`,
  ].join('\n');
}

const registrationRefreshes = new Map<string, Promise<PluginRegistration | undefined>>();

/** The tool list checks only the entry; page resources are checked when the tool is opened. */
export async function refreshRegisteredPlugin(
  name: string,
  includePage = false,
): Promise<PluginRegistration | undefined> {
  const key = `${pluginDirectory()}/${name}`;
  const pending = registrationRefreshes.get(key);
  if (pending) {
    await pending;
    return refreshRegisteredPlugin(name, includePage);
  }
  const registration = findPluginRegistration(name);
  if (!registration) return undefined;
  const entryChanged = pluginRegistrationNeedsRefresh(registration);
  if (!entryChanged && (!includePage || !pluginRegistrationNeedsRefresh(registration, true))) {
    return registration;
  }
  const refresh = (async () => {
    const entryVersion = pluginFileVersion(registration.entry);
    const loaded = entryChanged
      ? await loadPlugin(
          registration.entry,
          {
            options: {},
            invoke: async () => {
              throw new Error('Browser actions are not allowed during registration');
            },
            progress: () => {
              throw new Error('Progress cannot be reported during registration');
            },
          },
          name,
        )
      : registration;
    // Another process may uninstall or rebind a same-name plugin during async loading.
    const current = findPluginRegistration(name);
    if (JSON.stringify(current) !== JSON.stringify(registration)) return current;
    if (pluginFileVersion(registration.entry) !== entryVersion) {
      throw new PluginError(
        'PLUGIN_SOURCE_CHANGED',
        `Plugin update in progress; reopen the tool: ${name}`,
      );
    }
    registerPlugin(name, registration.entry, loaded.description, {
      hasPublicCommands:
        'commandHelp' in loaded ? Boolean(loaded.commandHelp(name)) : loaded.hasPublicCommands,
      toolbox: loaded.toolbox,
      appProfiles: loaded.appProfiles,
      profileSources: 'profileSources' in loaded ? loaded.profileSources : loaded.source?.profiles,
      ...(registration.managedBy ? { managedBy: registration.managedBy } : {}),
    });
    return findPluginRegistration(name);
  })();
  registrationRefreshes.set(key, refresh);
  try {
    return await refresh;
  } finally {
    registrationRefreshes.delete(key);
  }
}

/** Registration and execution share the same host capability boundary; browser calls are available only while a handler runs. */
export async function loadPlugin(
  entry: string,
  context: Pick<PluginApp, 'options' | 'progress'> & {
    invoke: PluginExecutionContext['invoke'];
    source?: PluginInvocationSource;
    parentInvocation?: PluginInvocationIdentity;
    invocation?: PluginInvocationIdentity;
    signal?: AbortSignal;
    runModel?: PluginExecutionContext['runModel'];
    onInvocation?: (identity: PluginInvocationIdentity | undefined) => void;
  },
  pluginName?: string,
) {
  let entryVersion: string;
  try {
    entryVersion = pluginFileVersion(entry);
  } catch {
    throw new PluginError('PLUGIN_ENTRY_MISSING', missingPluginEntryMessage(entry, pluginName));
  }
  const commands = new Map<string, RegisteredCommand>();
  const recoveries = new Map<string, PluginHandler>();
  const migrations = new Map<string, PluginHandler>();
  let executing = false;
  let checkpointDeclaration: string | undefined;
  let invocationGeneration = 0;
  let registering = true;
  let name: string | undefined;
  let description: string | undefined;
  let defaultCommand: string | undefined;
  let toolbox: PluginToolboxContribution | undefined;
  let pageRuntime: PluginPageRuntime | undefined;
  let stateStorage: PluginStateDeclaration | undefined;
  let taskRecovery: PluginTaskRecoveryDeclaration | undefined;
  let appProfiles: AppProfileContribution | undefined;
  let profileSources: Record<string, string> | undefined;
  let dependencies: PluginDependenciesDeclaration | undefined;
  let setup: ((context: { runCommand: CommandRunner }) => unknown | Promise<unknown>) | undefined;
  const registerCommand = (
    signature: string,
    handler: PluginHandler,
    descriptionOrOptions: string | PluginCommandOptions = '',
    examplesArg: string[] = [],
    schemaArg?: PluginCommandSchema,
    toolboxOnly = false,
    runtimeOnly = false,
  ) => {
    if (!registering) throw new Error('Commands can only be declared during entry registration');
    let description = '';
    let examples = examplesArg;
    let rawSchema: unknown = schemaArg;
    if (typeof descriptionOrOptions === 'string') {
      description = descriptionOrOptions;
    } else if (isObject(descriptionOrOptions)) {
      if (
        descriptionOrOptions.description !== undefined &&
        typeof descriptionOrOptions.description !== 'string'
      ) {
        throw new Error(`Invalid command description: ${signature}`);
      }
      description = descriptionOrOptions.description ?? '';
      examples = descriptionOrOptions.examples ?? [];
      rawSchema =
        descriptionOrOptions.args !== undefined || descriptionOrOptions.allowUnknown !== undefined
          ? {
              ...(descriptionOrOptions.args !== undefined
                ? { args: descriptionOrOptions.args }
                : {}),
              ...(descriptionOrOptions.allowUnknown !== undefined
                ? { allowUnknown: descriptionOrOptions.allowUnknown }
                : {}),
            }
          : undefined;
    } else {
      throw new Error(`Invalid command options: ${signature}`);
    }
    const schema = normalizePluginCommandSchema(rawSchema);
    const [name, ...args] = signature.trim().split(/\s+/);
    if (
      !/^[a-z][a-z0-9-]*$/.test(name) ||
      commands.has(name) ||
      typeof handler !== 'function' ||
      !Array.isArray(examples) ||
      examples.some((example: unknown) => typeof example !== 'string' || !example.trim())
    ) {
      throw new Error(`Invalid or duplicate command: ${signature}`);
    }
    const command = new Command(name).description(description);
    for (const argument of args) {
      if (!/^(?:<[a-zA-Z][\w-]*(?:\.\.\.)?>|\[[a-zA-Z][\w-]*(?:\.\.\.)?\])$/.test(argument)) {
        throw new Error(`Invalid positional argument: ${argument}`);
      }
      command.argument(argument);
    }
    const names = command.registeredArguments.map(argument => argument.name());
    if (new Set(names).size !== names.length)
      throw new Error(`Duplicate argument name: ${signature}`);
    commands.set(name, {
      command,
      signature,
      handler,
      examples: [...examples],
      ...(schema ? { schema } : {}),
      toolboxOnly,
      runtimeOnly,
    });
  };
  const app: PluginApp = Object.freeze({
    options: Object.freeze({ ...context.options }),
    command: (
      signature: string,
      handler: PluginHandler,
      descriptionOrOptions: string | PluginCommandOptions = '',
      examples: string[] = [],
      schema?: PluginCommandSchema,
    ) => registerCommand(signature, handler, descriptionOrOptions, examples, schema),
    runtimeCommand: (
      signature: string,
      handler: PluginHandler,
      descriptionOrOptions: string | PluginCommandOptions = '',
      examples: string[] = [],
      schema?: PluginCommandSchema,
    ) => registerCommand(signature, handler, descriptionOrOptions, examples, schema, false, true),
    recoveryCommand(command: string, handler: PluginHandler) {
      if (
        !registering ||
        !/^[a-z][a-z0-9-]*$/.test(command) ||
        typeof handler !== 'function' ||
        recoveries.has(command)
      )
        throw new Error('Invalid or duplicate recovery command');
      recoveries.set(command, handler);
    },
    checkpointMigration(
      command: string,
      handler: (
        input: PluginCheckpointMigrationInput,
        context: PluginCommandContext,
      ) => unknown | Promise<unknown>,
    ) {
      if (
        !registering ||
        !/^[a-z][a-z0-9-]*$/.test(command) ||
        typeof handler !== 'function' ||
        migrations.has(command)
      )
        throw new Error('Invalid or duplicate checkpoint migration');
      migrations.set(command, (input, commandContext) =>
        handler(input as PluginCheckpointMigrationInput, commandContext),
      );
    },
    checkpoint(data: unknown, expectedSequence: number) {
      if (!executing || !context.invocation?.taskId)
        throw new PluginError('PLUGIN_TASK_REQUIRED', 'Checkpoints require a managed task');
      context.signal?.throwIfAborted();
      return context.invoke('plugin_task_checkpoint', {
        plugin: pluginName ?? name,
        data,
        expectedSequence,
        expectedDeclaration: checkpointDeclaration,
      });
    },
    state(collection: string, operation: string, input: Record<string, unknown> = {}) {
      if (!executing) throw new Error('app.state is only available during command execution');
      context.signal?.throwIfAborted();
      if (!stateStorage || !Object.hasOwn(stateStorage.collections, collection))
        throw new PluginError(
          'PLUGIN_STATE_NOT_DECLARED',
          'Plugin state collection is not declared',
        );
      return context.invoke('plugin_state', {
        ...input,
        plugin: pluginName ?? name,
        collection,
        operation,
        expectedDeclaration: pluginStateSignature(stateStorage.collections[collection]),
      });
    },
    model(request: PluginModelRequest, options: Pick<PluginInvokeOptions, 'onProgress'> = {}) {
      if (!executing) throw new Error('app.model is only available during command execution');
      context.signal?.throwIfAborted();
      const generation = invocationGeneration;
      const observing = () =>
        executing && generation === invocationGeneration && !context.signal?.aborted;
      if (context.runModel)
        return context.runModel(pluginName ?? name!, request, {
          signal: context.signal,
          onProgress: progress => {
            if (!observing()) return;
            context.progress(progress);
            options.onProgress?.(progress);
          },
        });
      const payload = {
        plugin: pluginName ?? name,
        operation: 'run',
        request,
      };
      return (
        options.onProgress
          ? context.invoke('plugin_model', payload, {}, progress => {
              if (observing()) options.onProgress?.(progress);
            })
          : context.invoke('plugin_model', payload)
      ) as Promise<PluginModelResult>;
    },
    page(operation: string, input: Record<string, unknown> = {}) {
      if (!executing) throw new Error('app.page is only available during command execution');
      context.signal?.throwIfAborted();
      return context.invoke('plugin_page', { ...input, plugin: pluginName ?? name, operation });
    },
    schedules(operation: PluginScheduleOperation, input: Record<string, unknown> = {}) {
      if (!executing) throw new Error('app.schedules is only available during command execution');
      context.signal?.throwIfAborted();
      const { owner: _ignoredOwner, ...rest } = input;
      return context.invoke('plugin_schedules', {
        ...rest,
        plugin: pluginName ?? name,
        operation,
      }) as Promise<BackgroundJobManageResult>;
    },
    toolboxCommand: (
      signature: string,
      handler: PluginHandler,
      descriptionOrOptions: string | PluginCommandOptions = '',
      examples: string[] = [],
      schema?: PluginCommandSchema,
    ) => registerCommand(signature, handler, descriptionOrOptions, examples, schema, true),
    invoke(action: string, payload: Record<string, unknown> = {}, options = {}) {
      if (!executing) throw new Error('app.invoke can only be called while a command is running');
      context.signal?.throwIfAborted();
      const effectivePayload =
        action === 'plugin_read_cookies' || action === 'plugin_schedules'
          ? { ...payload, plugin: pluginName ?? name }
          : payload;
      return context.invoke(action, effectivePayload, options);
    },
    progress(progress: PluginProgress) {
      if (!executing) throw new Error('app.progress can only be called while a command is running');
      context.progress(normalizePluginProgress(progress));
    },
  });
  try {
    if (extname(entry).toLowerCase() === '.py') {
      const descriptor = await describePythonPlugin(entry, app.options);
      name = descriptor.name;
      description = descriptor.description;
      toolbox = normalizePluginToolboxContribution(descriptor.toolbox, { pluginEntry: entry });
      pageRuntime = normalizePluginPageRuntime(descriptor.pageRuntime);
      stateStorage = normalizePluginState(descriptor.stateStorage);
      taskRecovery = normalizePluginTaskRecovery(descriptor.taskRecovery);
      dependencies = normalizePluginDependencies(descriptor.dependencies);
      ({ appProfiles, profileSources } = loadPluginAppProfiles(entry, descriptor.appProfiles));
      for (const command of descriptor.commands) {
        const commandName = command.signature.trim().split(/\s+/)[0];
        if (command.migrationOnly) {
          app.checkpointMigration(commandName, (input, commandContext) =>
            runPythonPluginCommand(
              entry,
              commandName,
              input,
              app,
              commandContext,
              'migration',
              descriptor,
            ),
          );
          continue;
        }
        if (command.recoveryOnly) {
          app.recoveryCommand(commandName, (input, commandContext) =>
            runPythonPluginCommand(
              entry,
              commandName,
              input,
              app,
              commandContext,
              true,
              descriptor,
            ),
          );
          continue;
        }
        const register = command.runtimeOnly
          ? app.runtimeCommand
          : command.toolboxOnly
            ? app.toolboxCommand
            : app.command;
        register(
          command.signature,
          (input, commandContext) =>
            runPythonPluginCommand(
              entry,
              commandName,
              input,
              app,
              commandContext,
              false,
              descriptor,
              command.runtimeOnly,
            ),
          command.description,
          command.examples ?? [],
          command.schema,
        );
      }
    } else {
      const moduleUrl = pathToFileURL(entry);
      moduleUrl.searchParams.set('mearl-version', entryVersion);
      const module = await import(moduleUrl.href);
      if (module.name !== undefined && typeof module.name !== 'string')
        throw new Error('Entry name export must be a string');
      name = module.name;
      if (module.description !== undefined && typeof module.description !== 'string')
        throw new Error('Entry description export must be a string');
      description = module.description;
      if (module.setup !== undefined && typeof module.setup !== 'function')
        throw new Error('Entry setup export must be a function');
      setup = module.setup;
      if (module.defaultCommand !== undefined && typeof module.defaultCommand !== 'string')
        throw new Error('Entry defaultCommand export must be a string');
      defaultCommand = module.defaultCommand;
      toolbox = normalizePluginToolboxContribution(module.toolbox, { pluginEntry: entry });
      pageRuntime = normalizePluginPageRuntime(module.pageRuntime);
      stateStorage = normalizePluginState(module.stateStorage);
      taskRecovery = normalizePluginTaskRecovery(module.taskRecovery);
      dependencies = normalizePluginDependencies(module.dependencies);
      ({ appProfiles, profileSources } = loadPluginAppProfiles(entry, module.appProfiles));
      if (module.default !== undefined && typeof module.default !== 'function')
        throw new Error('Entry must default-export a register(app) function');
      if (typeof module.default === 'function') await module.default(app);
      else if (!appProfiles) throw new Error('Entry must default-export a register(app) function');
    }
    if (commands.size === 0 && !appProfiles) throw new Error('Entry registered no commands');
    if (
      defaultCommand !== undefined &&
      (!commands.has(defaultCommand) ||
        commands.get(defaultCommand)?.toolboxOnly ||
        commands.get(defaultCommand)?.runtimeOnly)
    )
      throw new Error('defaultCommand must point to a public command');
    for (const command of Object.keys(taskRecovery?.commands ?? {})) {
      if (
        !commands.has(command) ||
        commands.get(command)?.runtimeOnly ||
        commands.get(command)?.toolboxOnly ||
        !recoveries.has(command)
      )
        throw new Error(`Recovery requires a command and recoveryCommand: ${command}`);
    }
    for (const command of recoveries.keys())
      if (!Object.hasOwn(taskRecovery?.commands ?? {}, command))
        throw new Error(`Undeclared recovery command: ${command}`);
    for (const [command, definition] of Object.entries(taskRecovery?.commands ?? {})) {
      if (Boolean(definition.migrateFrom?.length) !== migrations.has(command))
        throw new Error(
          `Checkpoint migrations require a declaration and checkpointMigration: ${command}`,
        );
    }
    for (const command of migrations.keys())
      if (!Object.hasOwn(taskRecovery?.commands ?? {}, command))
        throw new Error(`Undeclared checkpoint migration: ${command}`);
    const runtimeCommands = new Set(
      Object.values(pageRuntime?.events ?? {}).map(event => event.command),
    );
    if (pageRuntime?.initialize) runtimeCommands.add(pageRuntime.initialize);
    for (const [name, command] of commands) {
      if (command.runtimeOnly && !runtimeCommands.has(name))
        throw new Error(`runtimeCommand is not declared in pageRuntime.events: ${name}`);
    }
    for (const name of runtimeCommands)
      if (!commands.has(name) || commands.get(name)?.toolboxOnly)
        throw new Error(`Invalid page runtime command: ${name}`);
    const toolboxCommands = toolbox?.page.commands ?? [];
    for (const [name, command] of commands) {
      if (command.toolboxOnly && !toolboxCommands.includes(name)) {
        throw new Error(`toolboxCommand is not declared in toolbox.page.commands: ${name}`);
      }
    }
    for (const command of toolboxCommands) {
      if (!commands.has(command)) throw new Error(`toolbox command is not registered: ${command}`);
    }
  } catch (error) {
    throw new PluginError(
      'PLUGIN_LOAD_FAILED',
      `${entry}: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    registering = false;
  }

  const find = (name: string, toolboxPage: boolean | 'runtime' = false): RegisteredCommand => {
    const command = commands.get(name);
    if (!command) throw new PluginError('PLUGIN_COMMAND_NOT_FOUND', `Unknown subcommand: ${name}`);
    if (toolboxPage === 'runtime') {
      if (
        !(
          pageRuntime?.initialize === name ||
          Object.values(pageRuntime?.events ?? {}).some(event => event.command === name)
        ) ||
        command.toolboxOnly
      )
        throw new PluginError('PLUGIN_COMMAND_NOT_ALLOWED', 'Page runtime command is not declared');
    } else if (command.runtimeOnly) {
      throw new PluginError(
        'PLUGIN_COMMAND_RUNTIME_ONLY',
        `Command is only callable by the page runtime: ${name}`,
      );
    } else if (toolboxPage) {
      if (!toolbox?.page.commands.includes(name)) {
        throw new PluginError(
          'PLUGIN_COMMAND_NOT_ALLOWED',
          `Tool pages may not call command: ${name}`,
        );
      }
    } else if (command.toolboxOnly) {
      throw new PluginError(
        'PLUGIN_COMMAND_TOOLBOX_ONLY',
        `Command is only callable by tool pages: ${name}`,
      );
    }
    return command;
  };

  const publicCommands = () =>
    [...commands.values()].filter(command => !command.toolboxOnly && !command.runtimeOnly);

  const run = async (
    positionals: string[],
    payload?: unknown,
    namedInput: Record<string, unknown> = {},
    toolboxPage: boolean | 'runtime' | 'recovery' | 'migration' = false,
  ): Promise<unknown> => {
    if (payload !== undefined && positionals.length > 0) {
      throw new PluginError(
        'PLUGIN_INVALID_INPUT',
        'Positional arguments and --payload cannot be combined',
      );
    }
    if (payload !== undefined && Object.keys(namedInput).length > 0) {
      throw new PluginError(
        'PLUGIN_INVALID_INPUT',
        'Plugin options and --payload cannot be combined',
      );
    }
    const defaultPayload =
      defaultCommand &&
      toolboxPage === false &&
      isObject(payload) &&
      !Object.hasOwn(payload, 'command');
    if (payload !== undefined && !defaultPayload && !isPluginInvocation(payload)) {
      throw new PluginError(
        'PLUGIN_INVALID_INPUT',
        '--payload must be {"command":"...","input":{...}}',
      );
    }
    const envelope = (defaultPayload ? { command: defaultCommand, input: payload } : payload) as
      { command: string; input: Record<string, any> } | undefined;
    const positionalOffset =
      defaultCommand && !commands.has(positionals[0]) && toolboxPage === false ? 0 : 1;
    const commandName =
      envelope?.command ?? (positionalOffset === 0 ? defaultCommand! : (positionals[0] ?? ''));
    const hidden = toolboxPage === 'recovery' || toolboxPage === 'migration';
    const selected = find(commandName, hidden ? false : toolboxPage);
    const command = selected.command;
    const handler =
      toolboxPage === 'recovery'
        ? recoveries.get(commandName)
        : toolboxPage === 'migration'
          ? migrations.get(commandName)
          : selected.handler;
    if (!handler || (toolboxPage === 'recovery' && !context.invocation?.recovery))
      throw new PluginError(
        'PLUGIN_TASK_RECOVERY_UNAVAILABLE',
        'Recovery handler requires a managed recovery attempt',
      );
    if (
      toolboxPage === 'recovery' &&
      context.invocation?.recovery?.declarationHash !==
        pluginRecoverySignature(taskRecovery!.commands[commandName])
    )
      throw new PluginError(
        'PLUGIN_RECOVERY_DECLARATION_CHANGED',
        'Recovery declaration differs from the admitted format',
      );
    const positionalInput = envelope
      ? { ...envelope.input }
      : Object.fromEntries(
          command.registeredArguments
            .map((argument, index) => [
              argument.name(),
              argument.variadic
                ? positionals.slice(index + positionalOffset)
                : positionals[index + positionalOffset],
            ])
            .filter(([, value]) => value !== undefined),
        );
    for (const name of Object.keys(namedInput)) {
      if (Object.hasOwn(positionalInput, name)) {
        throw new PluginError('PLUGIN_INVALID_INPUT', `Duplicate argument: ${name}`);
      }
    }
    const rawInput = { ...positionalInput, ...namedInput };
    if (
      !envelope &&
      !command.registeredArguments.some(argument => argument.variadic) &&
      positionals.length - positionalOffset > command.registeredArguments.length
    ) {
      throw new PluginError('PLUGIN_INVALID_INPUT', 'Too many positional arguments');
    }
    for (const argument of hidden ? [] : command.registeredArguments) {
      const value = Object.hasOwn(rawInput, argument.name())
        ? rawInput[argument.name()]
        : undefined;
      if (
        argument.required &&
        (value === undefined ||
          value === null ||
          value === '' ||
          (Array.isArray(value) && value.length === 0))
      ) {
        throw new PluginError(
          'PLUGIN_INVALID_INPUT',
          `Missing required argument: ${argument.name()}`,
        );
      }
      if (argument.variadic && value !== undefined && !Array.isArray(value)) {
        throw new PluginError('PLUGIN_INVALID_INPUT', `${argument.name()} must be an array`);
      }
    }
    const input = hidden
      ? rawInput
      : validateAndCoerceCommandInput(
          rawInput,
          command.registeredArguments.map(argument => argument.name()),
          selected.schema,
        );
    if (executing)
      throw new PluginError('PLUGIN_BUSY', 'The same command instance cannot run concurrently');
    const signal = context.signal ?? new AbortController().signal;
    signal.throwIfAborted();
    const identity =
      context.invocation ??
      createPluginInvocationIdentity(
        pluginName ?? name ?? 'unregistered',
        context.source ?? 'sdk',
        context.parentInvocation,
      );
    const generation = ++invocationGeneration;
    const assertActive = () => {
      if (!executing || generation !== invocationGeneration)
        throw new PluginError('PLUGIN_INVOCATION_ENDED', 'Command invocation has ended');
      signal.throwIfAborted();
    };
    const siteHelpers = createSiteHelpers({
      source: identity.source,
      defaultOptions: app.options,
      assertActive,
      invoke: (action, payload, options) => app.invoke(action, payload, options),
    });
    const commandContext = Object.freeze<PluginCommandContext>({
      identity,
      signal,
      ...(identity.recovery ? { recovery: structuredClone(identity.recovery) } : {}),
      checkpoint: (data, expectedSequence) => {
        assertActive();
        return app.checkpoint(data, expectedSequence);
      },
      ...(identity.page
        ? {
            page: Object.freeze({
              send: (message: unknown, options: { timeoutSec?: number } = {}) => {
                assertActive();
                return app.page('send', {
                  instanceId: identity.page!.instanceId,
                  message,
                  ...(options.timeoutSec !== undefined ? { timeoutSec: options.timeoutSec } : {}),
                });
              },
              get: () => {
                assertActive();
                return app.page('get', { instanceId: identity.page!.instanceId });
              },
            }),
          }
        : {}),
      invoke: (action, payload, options) => {
        assertActive();
        return app.invoke(action, payload, options);
      },
      state: (collection, operation, input) => {
        assertActive();
        return app.state(collection, operation, {
          ...(identity.page ? { instanceId: identity.page.instanceId } : {}),
          ...input,
        });
      },
      model: (request, options) => {
        assertActive();
        return app.model(request, options);
      },
      schedules: (operation, input) => {
        assertActive();
        return app.schedules(operation, input);
      },
      progress: progress => {
        assertActive();
        app.progress(progress);
      },
      request: siteHelpers.request,
      withTab: siteHelpers.withTab,
    });
    checkpointDeclaration =
      taskRecovery && Object.hasOwn(taskRecovery.commands, commandName)
        ? pluginRecoverySignature(taskRecovery.commands[commandName])
        : undefined;
    executing = true;
    context.onInvocation?.(identity);
    try {
      return await handler(input, commandContext);
    } finally {
      executing = false;
      checkpointDeclaration = undefined;
      context.onInvocation?.(undefined);
    }
  };

  return {
    name,
    setup,
    description,
    defaultCommand,
    toolbox,
    pageRuntime,
    stateStorage,
    taskRecovery,
    dependencies,
    appProfiles,
    profileSources,
    version: readPluginVersion(entry),
    commandHelp(namespace: string): string {
      return publicCommands()
        .map(
          ({ command, signature }) =>
            `  ${namespace} ${command.name() === defaultCommand ? signature.slice(defaultCommand.length).trim() : signature}  ${command.description()}`,
        )
        .join('\n');
    },
    help(namespace: string, name?: string): string {
      const selected = name
        ? [find(defaultCommand && !commands.has(name) ? defaultCommand : name)]
        : publicCommands();
      if (!selected.length) {
        const location = toolbox
          ? `Open "${toolbox.title}" in Mearl ${toolbox.displayMode === 'popup' ? 'Popup' : 'Toolbox'}.`
          : 'This plugin has no public CLI commands.';
        return `${namespace} has no CLI commands.\n${location}`;
      }
      const examples = selected.flatMap(({ examples }) => examples);
      const usageLines = selected.flatMap(({ command, signature, schema }) => {
        const line = `  ${namespace} ${command.name() === defaultCommand ? signature.slice(defaultCommand.length).trim() : signature}  ${command.description()}`;
        const optionLines = formatCommandSchemaHelp(
          command.registeredArguments.map(argument => argument.name()),
          schema,
        );
        return [line, ...optionLines];
      });
      return [
        'Usage:',
        ...usageLines,
        ...(examples.length
          ? ['', 'Examples:', ...examples.map(example => `  ${namespace} ${example}`)]
          : []),
      ].join('\n');
    },
    run(
      positionals: string[],
      payload?: unknown,
      namedInput: Record<string, unknown> = {},
    ): Promise<unknown> {
      return run(positionals, payload, namedInput);
    },
    runRuntime(invocation: PluginInvocation): Promise<unknown> {
      return run([], invocation, {}, 'runtime');
    },
    runRecovery(invocation: PluginInvocation): Promise<unknown> {
      return run([], invocation, {}, 'recovery');
    },
    runMigration(invocation: PluginInvocation): Promise<unknown> {
      return run([], invocation, {}, 'migration');
    },
    runToolbox(invocation: PluginInvocation): Promise<unknown> {
      return run([], invocation, {}, true);
    },
  };
}

async function loadRegisteredPluginWithState(
  name: string,
  context: PluginExecutionContext,
  options: PluginInvokeOptions = {},
  state: PluginExecutionState = { stack: [] },
) {
  if (state.stack.includes(name)) {
    throw new PluginError(
      'PLUGIN_INVOCATION_CYCLE',
      `Plugin call cycle: ${[...state.stack, name].join(' -> ')}`,
    );
  }
  let registration = context.resolveRegistration
    ? context.resolveRegistration(name)
    : findPluginRegistration(name);
  if (!registration && findOfficialPlugin(name)) {
    await (context.ensurePlugin ?? ensureOfficialPluginRegistered)(
      name,
      options.onProgress ? message => options.onProgress?.(message) : undefined,
    );
    registration = findPluginRegistration(name);
  }
  if (!registration) {
    throw new PluginError('PLUGIN_NOT_REGISTERED', `Plugin not registered: ${name}`);
  }
  const { onProgress, signal, source, ...invokeOptions } = options;
  const childState = { stack: [...state.stack, name] };
  let activeInvocation: PluginInvocationIdentity | undefined;
  const dependencyRef: { current?: PluginDependenciesDeclaration } = {};
  const loaded = await loadPlugin(
    registration.entry,
    {
      options: invokeOptions,
      source: source ?? context.source,
      parentInvocation: context.parentInvocation,
      invocation: context.invocation,
      signal,
      runModel: context.runModel,
      onInvocation: identity => {
        activeInvocation = identity;
      },
      progress: onProgress ?? (() => undefined),
      async invoke(action, payload, overrides, progress) {
        const nestedOptions = {
          ...invokeOptions,
          ...overrides,
        };
        if (COMMAND_MAP.has(action) || action === 'connector_list') {
          const result = await context.invoke(action, payload, nestedOptions);
          if (result?.action?.success === false) {
            throw new Error(result.action.error || `${action} failed`);
          }
          return result;
        }
        const pluginInvocation = isPluginInvocation(payload);
        const pluginDependencies = dependencyRef.current;
        const dependency =
          pluginDependencies && Object.hasOwn(pluginDependencies, action)
            ? pluginDependencies[action]
            : undefined;
        if (
          findPluginRegistration(action) ||
          dependency ||
          findOfficialPlugin(action) ||
          pluginInvocation
        ) {
          if (!pluginInvocation) {
            throw new PluginError(
              'PLUGIN_INVALID_INPUT',
              `Calling plugin ${action} requires {"command":"...","input":{...}}`,
            );
          }
          const ensureActionPlugin = async () => {
            if (findPluginRegistration(action)) return;
            if (dependency) {
              await (context.ensureDependency ?? ensurePluginDependencyRegistered)(
                action,
                dependency,
                onProgress ? message => onProgress(message) : undefined,
              );
              return;
            }
            if (findOfficialPlugin(action)) {
              await (context.ensurePlugin ?? ensureOfficialPluginRegistered)(
                action,
                onProgress ? message => onProgress(message) : undefined,
              );
            }
          };
          if (activeInvocation?.taskId) {
            await ensureActionPlugin();
            return context.invoke(
              'plugin_invoke_child',
              { plugin: action, invocation: payload },
              nestedOptions,
            );
          }
          await ensureActionPlugin();
          return invokeRegisteredPluginWithState(
            action,
            payload,
            { ...context, invocation: undefined, parentInvocation: activeInvocation },
            {
              ...nestedOptions,
              ...(onProgress ? { onProgress } : {}),
              ...(signal ? { signal } : {}),
              ...(source ? { source } : {}),
            },
            childState,
          );
        }
        const result = await (progress
          ? context.invoke(action, payload, nestedOptions, progress)
          : context.invoke(action, payload, nestedOptions));
        if (result?.action?.success === false) {
          throw new Error(result.action.error || `${action} failed`);
        }
        return result;
      },
    },
    name,
  );
  dependencyRef.current = loaded.dependencies;
  return loaded;
}

export function loadRegisteredPlugin(
  name: string,
  context: PluginExecutionContext,
  options: PluginInvokeOptions = {},
) {
  return loadRegisteredPluginWithState(name, context, options);
}

async function invokeRegisteredPluginWithState(
  name: string,
  invocation: PluginInvocation,
  context: PluginExecutionContext,
  options: PluginInvokeOptions = {},
  state: PluginExecutionState = { stack: [] },
): Promise<unknown> {
  const plugin = await loadRegisteredPluginWithState(name, context, options, state);
  return plugin.run([], invocation);
}

export function invokeRegisteredPlugin(
  name: string,
  invocation: PluginInvocation,
  context: PluginExecutionContext,
  options: PluginInvokeOptions = {},
): Promise<unknown> {
  return invokeRegisteredPluginWithState(name, invocation, context, options);
}

/** Entry point for the native toolbox service; nested plugin calls retain public-command access. */
export async function invokeRegisteredToolboxPlugin(
  name: string,
  invocation: PluginInvocation,
  context: PluginExecutionContext,
  options: PluginInvokeOptions = {},
): Promise<unknown> {
  const plugin = await loadRegisteredPluginWithState(name, context, options);
  return plugin.runToolbox(invocation);
}

export async function invokeRegisteredRuntimePlugin(
  name: string,
  invocation: PluginInvocation,
  context: PluginExecutionContext,
  options: PluginInvokeOptions = {},
): Promise<unknown> {
  const plugin = await loadRegisteredPluginWithState(name, context, options);
  return plugin.runRuntime(invocation);
}

export async function invokeRegisteredRecoveryPlugin(
  name: string,
  invocation: PluginInvocation,
  context: PluginExecutionContext,
  options: PluginInvokeOptions = {},
): Promise<unknown> {
  const plugin = await loadRegisteredPluginWithState(name, context, options);
  return plugin.runRecovery(invocation);
}

export { PluginStateClient } from '../clients/pluginState.js';
export { PluginModelClient } from '../clients/pluginModels.js';
export type * from '@mearl/browser-core';

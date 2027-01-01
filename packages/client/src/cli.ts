import { readHelpCapabilities, formatCapabilityHelp } from './capabilityHelp.js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { Command, CommanderError, Option } from 'commander';
import {
  browserProviderOpenOperations,
  declaresProviderTaskSessions,
  type BrowserProviderDefinition,
  type BrowserProviderInputSchema,
} from '@mearl/browser-core';
import { listInstalledProviders, resolveProviderCliEntry } from '@mearl/provider/host';
import { resolveActionTimeoutSec } from './actionTimeouts.js';
import { runUnifiedCheck, parseCheckTimeout, type UnifiedCheckOptions } from './check.js';
import {
  commandInput,
  findCommandSuggestions,
  formatCommandSuggestions,
  type SuggestableCommand,
} from './commandSuggestions.js';
import { COMMANDS, COMMAND_MAP } from './commands.js';
import { formatCommandHelp } from './commandHelp.js';
import { CLIENT_VERSION } from './socket.js';
import { UnifiedClient } from './unified.js';
import { findOfficialPlugin, listOfficialPluginNames } from './plugins/officialPluginCatalog.js';
import {
  assertPluginName,
  findPluginEntry,
  findPluginRegistration,
  isValidPluginName,
  listPluginNames,
  PluginError,
  resolvePluginEntry,
} from './plugins/pluginRegistry.js';
import type {
  PluginExecutionContext,
  PluginInvokeOptions,
  PluginProgress,
} from './plugins/sdk/plugin.js';
import { resolveServer } from './unifiedConfig.js';
import type { InstalledProviderManifest } from '@mearl/provider';

const TOP_LEVEL_COMMAND_NAME_WIDTH = 22;

const CATEGORIES: { title: string; names: string[] }[] = [
  {
    title: 'API debugging',
    names: ['tab_checkpoint', 'get_requests', 'get_logs', 'get_events'],
  },
  { title: 'Mock & rules', names: ['set_mock', 'get_mocks', 'set_rule', 'get_rules'] },
  {
    title: 'Network requests',
    names: ['send_request', 'request_permission'],
  },
  { title: 'Tabs', names: ['tab_open', 'tab_list', 'tab_group', 'tab_close'] },
  {
    title: 'Page perception',
    names: ['page_snapshot', 'page_inspect', 'page_screenshot', 'page_record', 'page_frames'],
  },
  {
    title: 'Page actions',
    names: [
      'page_click',
      'page_drag',
      'page_type',
      'page_hover',
      'page_scroll',
      'page_press',
      'page_wait',
      'page_navigate',
      'page_upload',
      'page_download',
      'page_eval',
      'page_call_tool',
    ],
  },
  { title: 'Batch calls', names: ['run_actions'] },
  {
    title: 'Environment & cookies',
    names: ['set_device_emulation', 'set_app_profile', 'set_timezone', 'get_cookie', 'set_cookie'],
  },
  {
    title: 'Browsers',
    names: ['browser_list', 'browser_manage'],
  },
  {
    title: 'Control sessions',
    names: ['session_list', 'session_manage'],
  },
];

const BUILTIN_COMMANDS: readonly SuggestableCommand[] = [
  {
    name: 'guide',
    description: 'Read the local guide that ships with this CLI, on demand',
    examples: ['guide', 'guide environment'],
  },
  {
    name: 'run',
    description: 'Run a Node.js script with the mearl SDK preloaded',
    examples: ['run --file task.mjs'],
  },
  {
    name: 'check',
    description: 'Check the given browser; checks all connected browsers if none is given',
    examples: ['check'],
  },
];

const AUTO_INSTALL_PLUGIN_COMMANDS: readonly SuggestableCommand[] = listOfficialPluginNames().map(
  name => ({
    name,
    description: findOfficialPlugin(name)!.description,
    examples: [name],
  }),
);
const SUGGESTABLE_COMMANDS: readonly SuggestableCommand[] = [
  ...COMMANDS,
  ...BUILTIN_COMMANDS,
  ...AUTO_INSTALL_PLUGIN_COMMANDS,
];
const ADVANCED_BUILTIN_COMMANDS = new Set(['connector_list']);

export interface MearlCliOptions {
  commandName?: string;
  clientVersion?: string;
}

export interface ParsedArgs {
  session?: string;
  action: string;
  browser?: string;
  compact: boolean;
  connector?: string;
  json: boolean;
  local: boolean;
  updates: boolean;
  outputPath?: string;
  payload: Record<string, any>;
  serverUrl?: string;
  serverUrlSource?: string;
  timeoutSec: number;
  timeoutOption?: string;
  pluginArgs?: string[];
  pluginInput?: Record<string, unknown>;
  help?: boolean;
  version?: boolean;
  verbose?: boolean;
  hasPayload?: boolean;
}

interface ClientCliOptions {
  session?: string;
  all?: boolean;
  help?: boolean;
  browser?: string;
  compact?: boolean;
  connector?: string;
  json?: boolean;
  local?: boolean;
  updates?: boolean;
  output?: string;
  payload?: string;
  payloadFile?: string;
  server?: string;
  timeout?: string;
  verbose?: boolean;
  version?: boolean;
}

const PLUGIN_HOST_VALUE_OPTIONS = new Set([
  '--browser',
  '--connector',
  '--output',
  '--payload',
  '--payload-file',
  '--server',
  '--session',
  '--timeout',
]);

const PLUGIN_HOST_OPTIONS = new Set([
  ...PLUGIN_HOST_VALUE_OPTIONS,
  '--all',
  '--compact',
  '--help',
  '--json',
  '--local',
  '--updates',
  '--verbose',
  '--version',
]);

interface PluginInputOption {
  flagName: string;
  inputKey: string;
}

function normalizePluginOptionName(name: string): string {
  return name.replace(/-([a-zA-Z0-9_])/g, (_, char: string) => char.toUpperCase());
}

const PLUGIN_HOST_OPTION_KEYS = new Set(
  [...PLUGIN_HOST_OPTIONS].map(option => normalizePluginOptionName(option.slice(2))),
);

function findPluginInputOptions(args: string[]): PluginInputOption[] {
  const seenByKey = new Map<string, string>();
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument === '--') break;
    if (!argument.startsWith('--')) continue;
    const equals = argument.indexOf('=');
    const option = equals === -1 ? argument : argument.slice(0, equals);
    if (PLUGIN_HOST_OPTIONS.has(option)) {
      if (equals === -1 && PLUGIN_HOST_VALUE_OPTIONS.has(option)) index += 1;
      continue;
    }
    const flagName = option.slice(2);
    if (!/^[a-zA-Z][a-zA-Z0-9_]*(?:-[a-zA-Z0-9_]+)*$/.test(flagName)) {
      throw new Error(`Invalid plugin option: ${option}`);
    }
    const inputKey = normalizePluginOptionName(flagName);
    if (PLUGIN_HOST_OPTION_KEYS.has(inputKey)) {
      throw new Error(`Invalid plugin option: ${option}`);
    }
    const existingFlag = seenByKey.get(inputKey);
    if (existingFlag !== undefined && existingFlag !== flagName) {
      throw new Error(`Duplicate plugin option: --${existingFlag} and ${option}`);
    }
    seenByKey.set(inputKey, flagName);
  }
  return [...seenByKey.entries()].map(([inputKey, flagName]) => ({ flagName, inputKey }));
}

function printUsage(commandName: string, version: string): void {
  const lines = [
    `${commandName} v${version}`,
    '',
    'Usage:',
    `  ${commandName} <action> [options]`,
    `  ${commandName} <action> --help`,
    `  ${commandName} check [options]`,
    `  ${commandName} run [--file <path>] [options]`,
    `  ${commandName} guide [topic]`,
    '',
    'Common options:',
    '  --payload <json>      pass JSON parameters inline',
    '  --payload-file <path> read the whole JSON payload from a file',
    '  --timeout <seconds>   timeout (default derived from the action)',
    '  --compact             force compact JSON (compact when piped, pretty in a terminal)',
    '  --output <path>       save output or screenshot',
    '  --session <new|id>    create or reuse a control session; --browser is usually unnecessary once you have an ID',
    '  --browser <id|name>   browser returned by browser_list',
    '',
    'Other options:',
    '  -h, --help            show help',
    '  -v, --version         show version',
    '',
    'Built-in commands:',
    `  ${'guide'.padEnd(TOP_LEVEL_COMMAND_NAME_WIDTH)}read the core workflow or a single topic; --list shows topics`,
    `  ${'run'.padEnd(TOP_LEVEL_COMMAND_NAME_WIDTH)}run a Node.js script with browser APIs and Skill commands`,
    `  ${'check'.padEnd(TOP_LEVEL_COMMAND_NAME_WIDTH)}Check the given browser; checks all connected browsers if none is given`,
  ];

  for (const category of CATEGORIES) {
    lines.push('', `  ${category.title}`);
    for (const name of category.names) {
      const command = COMMAND_MAP.get(name);
      if (command) lines.push(`    ${name.padEnd(26)}${command.summary ?? command.description}`);
    }
  }
  try {
    const plugins = listPluginNames();
    if (plugins.length) {
      const entries = plugins.flatMap(name => {
        try {
          const registration = findPluginRegistration(name);
          if (registration?.hasPublicCommands === false) return [];
          const description = registration?.description;
          return description
            ? `  ${name.padEnd(TOP_LEVEL_COMMAND_NAME_WIDTH)}${description}`
            : `  ${name}`;
        } catch {
          return `  ${name}`;
        }
      });
      if (entries.length) lines.push('', 'Registered plugins:', ...entries);
    }
  } catch (error) {
    lines.push('', error instanceof Error ? error.message : String(error));
  }
  const providers = listInstalledProviders();
  if (providers.length) {
    lines.push(
      '',
      'Registered providers:',
      ...providers.map(
        provider =>
          `  ${provider.providerId.padEnd(TOP_LEVEL_COMMAND_NAME_WIDTH)}${provider.name} v${provider.version} (${provider.packageName})`,
      ),
    );
  }
  console.error(lines.join('\n'));
}

function providerSchemaLine(
  name: string,
  schema: BrowserProviderInputSchema,
  required: boolean,
  indent = 2,
): string {
  const detail = [
    required ? 'required' : 'optional',
    schema.type,
    schema.type === 'string' && schema.secret ? 'secret' : undefined,
    schema.title,
    schema.description,
    schema.default === undefined ? undefined : `default ${JSON.stringify(schema.default)}`,
  ].filter(Boolean);
  return `${' '.repeat(indent)}${name.padEnd(Math.max(1, 24 - indent))}${detail.join(' · ')}`;
}

function providerSchemaLines(
  name: string,
  schema: BrowserProviderInputSchema,
  required: boolean,
  indent = 2,
): string[] {
  const lines = [providerSchemaLine(name, schema, required, indent)];
  if (schema.type === 'object') {
    const childRequired = new Set(schema.required ?? []);
    for (const [childName, childSchema] of Object.entries(schema.properties)) {
      lines.push(
        ...providerSchemaLines(childName, childSchema, childRequired.has(childName), indent + 2),
      );
    }
  } else if (schema.type === 'array' && schema.items.type === 'object') {
    const childRequired = new Set(schema.items.required ?? []);
    for (const [childName, childSchema] of Object.entries(schema.items.properties)) {
      lines.push(
        ...providerSchemaLines(childName, childSchema, childRequired.has(childName), indent + 2),
      );
    }
  }
  return lines;
}

function printProviderHelp(
  commandName: string,
  provider: {
    providerId: string;
    name: string;
    version?: string;
    browserType: BrowserProviderDefinition['browserType'];
  },
  extensionHelp?: string,
  remote = false,
): void {
  const browserType = provider.browserType;
  const route = remote ? " --connector '<connector>'" : '';
  const taskSessions = declaresProviderTaskSessions(browserType.inputSchema);
  const lines = [
    `${provider.providerId} — ${provider.name}${provider.version ? ` v${provider.version}` : ''}`,
    '',
    ...(remote
      ? [
          "For the examples below, replace --local with --connector '<connector>' to target the same host.",
          '',
        ]
      : []),
    ...(browserType.help ?? []).map(line => String(line)),
  ];
  if (browserType.help?.length) lines.push('');
  if (browserType.dynamicLaunchForm) {
    const discoveryRoute = remote ? route : ' --local';
    lines.push(
      'Query launch or attach candidates:',
      `  ${commandName} browser_list${discoveryRoute} --payload '{"provider":"${provider.providerId}","launchForm":{"values":{}}}'`,
    );
  }
  if (taskSessions) {
    lines.push(
      'Create a task session:',
      `  Pick this Provider's full browserId from ${commandName} browser_list${route}.`,
      `  ${commandName} session_manage --browser '<browserId>' --payload '{"operation":"new"}'`,
      '  If required task parameters exist, set them in the providerOptions object of the payload.',
      `  ${commandName} tab_list --session '<returned session.sessionId>'`,
    );
  }
  if (!taskSessions || browserType.openOperations) {
    lines.push(
      'Launch or attach:',
      ...browserProviderOpenOperations(browserType).map(
        operation =>
          `  ${commandName} browser_manage${route} --payload '{"operation":"${operation}","provider":"${provider.providerId}","providerOptions":{}}'`,
      ),
    );
  }
  lines.push(
    '',
    taskSessions ? 'Task parameters (providerOptions):' : 'Launch parameters (providerOptions):',
  );
  const required = new Set(browserType.inputSchema.required ?? []);
  const isUserParameter = (name: string) => !taskSessions || name !== 'taskSession';
  const properties = Object.entries(browserType.inputSchema.properties).filter(([name]) =>
    isUserParameter(name),
  );
  if (properties.length === 0) lines.push('  (none)');
  else {
    for (const [name, schema] of properties) {
      lines.push(...providerSchemaLines(name, schema, required.has(name)));
    }
  }
  if (browserType.inputSchema.oneOf?.length) {
    lines.push('', 'Alternative modes:');
    browserType.inputSchema.oneOf.forEach((schema, index) => {
      const mode = schema.title || `Mode ${index + 1}`;
      const requiredFields =
        schema.required?.filter(isUserParameter).join(', ') || 'no required fields';
      lines.push(`  ${mode} (required: ${requiredFields})`);
    });
  }
  lines.push(
    '',
    'Discovery and checks:',
    `  ${commandName} browser_list${route}`,
    `  ${commandName} check --browser <browserId>`,
  );
  if (!remote)
    lines.push(
      '',
      'Manage:',
      `  npx @mearl/setup provider update ${provider.providerId}`,
      `  npx @mearl/setup provider uninstall ${provider.providerId}`,
    );
  if (browserType.configuration) {
    lines.push('', 'Provider configuration (set in the Mearl browser manager):');
    const configurationRequired = new Set(browserType.configuration.inputSchema.required ?? []);
    for (const [name, schema] of Object.entries(browserType.configuration.inputSchema.properties)) {
      lines.push(...providerSchemaLines(name, schema, configurationRequired.has(name)));
    }
  }
  if (browserType.documentationUrl) {
    lines.push('', `Documentation: ${browserType.documentationUrl}`);
  }
  if (extensionHelp) {
    lines.push(
      '',
      'Extension commands:',
      extensionHelp,
      '',
      `Run ${commandName} ${provider.providerId} <command> --help for command parameters.`,
    );
  }
  console.error(lines.join('\n'));
}

function providerCliEntry(provider: InstalledProviderManifest | undefined): string | undefined {
  if (provider?.cliEntryPath === undefined) return undefined;
  const name = provider.providerId;
  assertPluginName(name);
  const registered = findPluginRegistration(name);
  if (registered) {
    const path = relative(provider.packageRoot, registered.entry);
    const isPackageEntry =
      path && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
    // A removed entry from the same package can be replaced by its new CLI contribution.
    if (!isPackageEntry || existsSync(registered.entry)) return undefined;
  }
  return resolveProviderCliEntry(provider);
}

async function loadCliPlugin(
  name: string,
  context: PluginExecutionContext,
  options?: PluginInvokeOptions,
  entry?: string,
) {
  const { loadRegisteredPlugin } = await import('./plugins/sdk/plugin.js');
  return loadRegisteredPlugin(
    name,
    {
      ...context,
      ...(entry && {
        resolveRegistration: plugin =>
          plugin === name ? { entry } : findPluginRegistration(plugin),
      }),
    },
    options,
  );
}

async function sameNamePluginHelp(
  commandName: string,
  provider: InstalledProviderManifest,
): Promise<string | undefined> {
  try {
    const name = provider.providerId;
    const entry = providerCliEntry(provider);
    if (!entry && !findPluginEntry(name)) return undefined;
    const plugin = await loadCliPlugin(
      name,
      {
        async invoke() {
          throw new Error('Host capabilities cannot be called while generating plugin help');
        },
      },
      undefined,
      entry,
    );
    return plugin.commandHelp(`${commandName} ${name}`);
  } catch (error) {
    return `  (extension command help unavailable: ${error instanceof Error ? error.message : String(error)})`;
  }
}

function installedProvider(name: string | undefined): InstalledProviderManifest | undefined {
  if (!name) return undefined;
  return listInstalledProviders().find(provider => provider.providerId === name);
}

async function showRemoteProviderHelp(args: string[], commandName: string): Promise<number> {
  let client: UnifiedClient | undefined;
  try {
    const { action, connector, local, browser, session, serverUrl, timeoutSec } = parseClientArgs(
      args.filter(arg => arg !== '--help' && arg !== '-h'),
    );
    if (!connector?.trim()) throw new Error('--connector requires an ID or name');
    client = new UnifiedClient({ serverUrl });
    const result = await client.invoke(
      'browser_list',
      { provider: action },
      {
        connector,
        local,
        browser,
        session,
        timeoutSec,
      },
    );
    const { provider, browserType } = result.providerDefinition as BrowserProviderDefinition;
    printProviderHelp(
      commandName,
      { ...provider, providerId: provider.id, browserType },
      undefined,
      true,
    );
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    client?.disconnect();
  }
}

function printCheckHelp(commandName: string): void {
  console.error(
    [
      'check',
      '  Check the given browser; checks all connected browsers if none is given',
      '',
      'Usage:',
      `  ${commandName} check [options]`,
      '',
      'Options:',
      '  --browser <id|name>   check only this browser',
      '  --connector <id|name> restrict to one remote connector',
      '  --local               check this machine only; cannot be combined with --connector',
      '  --server <url>        override the cloud-server WebSocket URL',
      '  --timeout <seconds>   per-check timeout, default 5 seconds',
      '  --json                output machine-readable JSON',
      '  --updates            look up released versions of installed components',
      '  -h, --help            show help',
      '',
      'Checks the local and remote control paths; exits with code 1 if errors are found.',
      'Server URL precedence: --server > MEARL_SERVER_URL > ~/.mearl/cloud-server.json.',
    ].join('\n'),
  );
}

function printAdvancedCommandHelp(commandName: string, action: string): void {
  if (action !== 'connector_list') return;
  console.error(
    [
      'connector_list',
      '  List connectors under cloud-server (advanced diagnostics)',
      '',
      'Usage:',
      `  ${commandName} connector_list [--server <url>] [--timeout <seconds>]`,
      'The result contains count and connectors; each entry has ID, name, optional version, connection time and last heartbeat.',
    ].join('\n'),
  );
}

function printInternalCommandHelp(commandName: string, action: string): void {
  console.error(
    [
      action,
      action === '__extension_reload'
        ? '  Reload the Mearl extension in the target browser.'
        : '  Internal action passthrough; support and parameters are decided by the target host.',
      '',
      'Usage:',
      `  ${commandName} ${action} [--payload '<JSON>'] [--browser <id|name>] [--local] [--timeout <seconds>]`,
      '',
      '--local uses only local connections; with multiple browsers, pick the target with --browser.',
      'This help does not connect to a browser or run the action. Internal actions are not a stable public API.',
    ].join('\n'),
  );
}

const BUILTIN_COMMAND_PREFIXES = new Set(
  SUGGESTABLE_COMMANDS.filter(command => command.name.includes('_')).map(
    command => command.name.split('_')[0]!,
  ),
);
const BUILTIN_MISTAKE_MIN_SCORE = 0.75;

function isLikelyBuiltInCommandMistake(
  args: string[],
  suggestions: ReturnType<typeof findCommandSuggestions>,
): boolean {
  if (suggestions.length === 0) return false;
  const candidate = args[0] ?? '';
  if (
    BUILTIN_COMMAND_PREFIXES.has(candidate) &&
    suggestions[0]!.score >= BUILTIN_MISTAKE_MIN_SCORE
  ) {
    return true;
  }
  if (candidate.includes('_') || candidate.includes('-')) {
    const headSuggestions = findCommandSuggestions([candidate], SUGGESTABLE_COMMANDS, 1);
    return (headSuggestions[0]?.score ?? 0) >= BUILTIN_MISTAKE_MIN_SCORE;
  }
  return false;
}

function printUnknownCommand(commandName: string, args: string[]): void {
  const input = commandInput(args) || args[0] || '';
  const suggestions = findCommandSuggestions(args, SUGGESTABLE_COMMANDS);
  const candidate = args[0] ?? '';
  const errorCode =
    isValidPluginName(candidate) && !isLikelyBuiltInCommandMistake(args, suggestions)
      ? 'PLUGIN_NOT_REGISTERED'
      : 'UNKNOWN_COMMAND';
  const lines = [`${errorCode}: Unsupported command: ${input}`];
  if (suggestions.length > 0) {
    lines.push('', 'Did you mean:', ...formatCommandSuggestions(commandName, suggestions));
  } else {
    lines.push(`Run ${commandName} --help to see all available commands`);
  }
  console.error(lines.join('\n'));
}

function parsePositiveTimeout(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error('--timeout must be a number greater than 0');
  }
  return parsed;
}

function parsePayload(payloadRaw?: string, payloadFile?: string): Record<string, any> {
  if (payloadRaw !== undefined && payloadFile !== undefined) {
    throw new Error('--payload and --payload-file cannot be used together');
  }
  let parsed: unknown = {};
  if (payloadRaw !== undefined) {
    try {
      parsed = JSON.parse(payloadRaw);
    } catch (error) {
      throw new Error('Invalid JSON payload', { cause: error });
    }
  } else if (payloadFile !== undefined) {
    try {
      parsed = JSON.parse(readFileSync(resolve(payloadFile), 'utf8'));
    } catch (error) {
      throw new Error(`Cannot read or parse payload file: ${payloadFile}`, { cause: error });
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Invalid JSON payload: expected a JSON object');
  }
  return parsed as Record<string, any>;
}

function validateBuiltinPayload(action: string, payload: Record<string, any>): void {
  if (action === 'page_runtime') return;
  const command = COMMAND_MAP.get(action);
  if (!command) return;
  const allowed = new Set((command.params ?? []).map(param => param.name));
  const unknownKeys = Object.keys(payload).filter(key => !allowed.has(key));
  if (unknownKeys.length === 0) return;
  if (allowed.size === 0) {
    throw new Error(`${action} does not accept payload parameters: ${unknownKeys.join(', ')}`);
  }
  throw new Error(
    `Unknown parameter(s) for ${action}: ${unknownKeys.join(', ')}. Valid parameters: ${[...allowed].join(', ')}`,
  );
}

function normalizeScreenshotOutput(
  action: string,
  payload: Record<string, any>,
  explicitOutput?: string,
): { payload: Record<string, any>; outputPath?: string } {
  if (action !== 'page_screenshot' || !Object.hasOwn(payload, 'output')) {
    return { payload, ...(explicitOutput ? { outputPath: explicitOutput } : {}) };
  }

  const payloadOutput = payload.output;
  if (typeof payloadOutput !== 'string' || payloadOutput.trim() === '') {
    throw new Error('page_screenshot payload.output must be a non-empty path');
  }
  if (explicitOutput !== undefined) {
    throw new Error('page_screenshot payload.output cannot be used together with --output');
  }

  const { output: _output, ...normalizedPayload } = payload;
  return { payload: normalizedPayload, outputPath: payloadOutput };
}

function actionInvocationFailed(action: string, result: any): boolean {
  if (result?.action?.success === false) return true;
  if (action !== 'run_actions') return false;
  if (Number.isInteger(result?.failedStep)) return true;
  return Array.isArray(result?.results)
    ? result.results.some((step: any) => step?.success === false)
    : false;
}

export function parseClientArgs(args: string[], plugin = false): ParsedArgs {
  const pluginInputOptions = plugin ? findPluginInputOptions(args) : [];
  const program = new Command()
    .name('mearl')
    .helpOption(false)
    .allowExcessArguments(false)
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} })
    .argument('<action>')
    .option('--payload <json>')
    .option('--payload-file <path>')
    .option('--timeout <seconds>')
    .option('--compact')
    .option('--json')
    .option('--output <path>')
    .option('--browser <id-or-name>')
    .option('--session <new-or-id>')
    .option('--connector <id-or-name>')
    .option('--local')
    .option('--updates')
    .option('--server <url>');
  if (plugin)
    program
      .argument('[pluginArgs...]')
      .option('--all')
      .option('-h, --help')
      .option('-v, --version')
      .option('--verbose');
  for (const { flagName } of pluginInputOptions) {
    const option = new Option(`--${flagName} [value]`);
    option.negate = false;
    program.addOption(option);
  }
  try {
    program.parse(['node', 'mearl', ...args]);
  } catch (error) {
    if (error instanceof CommanderError) {
      throw new Error(error.message.replace(/^error:\s*/i, ''), { cause: error });
    }
    throw error;
  }

  const action = program.processedArgs[0] as string;
  const options = program.opts<ClientCliOptions & Record<string, unknown>>();
  if (plugin && options.payloadFile !== undefined) {
    throw new Error(
      'Plugins take command and input via --payload; body files can be referenced by input fields',
    );
  }
  const pluginInput = {
    ...Object.fromEntries(
      pluginInputOptions
        .filter(({ inputKey }) => Object.hasOwn(options, inputKey))
        .map(({ inputKey }) => [inputKey, options[inputKey]]),
    ),
    ...(plugin && options.all === true ? { all: true } : {}),
  };
  if (plugin && options.payload !== undefined && Object.keys(pluginInput).length > 0) {
    throw new Error('Plugin options cannot be used together with --payload');
  }
  const json = options.json === true;
  if (json && action !== 'check' && !plugin) throw new Error('--json only applies to check');
  if (options.updates && action !== 'check') throw new Error('--updates only applies to check');
  const parsedPayload = parsePayload(options.payload, options.payloadFile);
  const { payload, outputPath } = normalizeScreenshotOutput(action, parsedPayload, options.output);
  if (!plugin) validateBuiltinPayload(action, payload);
  const fallbackTimeout = resolveActionTimeoutSec(action, payload, 60);
  const local = options.local === true;
  const connector = options.connector;
  if (local && connector) throw new Error('--local cannot be used together with --connector');
  return {
    action,
    payload,
    timeoutSec: parsePositiveTimeout(options.timeout, fallbackTimeout),
    ...(options.timeout !== undefined ? { timeoutOption: options.timeout } : {}),
    compact: options.compact === true || process.stdout.isTTY !== true,
    json,
    local,
    updates: options.updates === true,
    ...(outputPath ? { outputPath } : {}),
    ...(options.browser ? { browser: options.browser } : {}),
    ...(options.session ? { session: options.session } : {}),
    ...(connector ? { connector } : {}),
    ...resolveServer(options.server),
    ...(plugin
      ? {
          pluginArgs: program.processedArgs[1] as string[],
          ...(Object.keys(pluginInput).length > 0 ? { pluginInput } : {}),
          help: options.help === true,
          version: options.version === true,
          verbose: options.verbose === true,
          hasPayload: options.payload !== undefined,
        }
      : {}),
  };
}

async function runPluginCli(
  args: string[],
  commandName: string,
  entry?: string,
  displayNamespace?: string,
): Promise<number> {
  let parsed: ParsedArgs;
  try {
    parsed = parseClientArgs(args, true);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  let client: UnifiedClient | undefined;
  try {
    const invokeOptions = {
      ...(parsed.timeoutOption ? { timeoutSec: parsed.timeoutSec } : {}),
      ...(parsed.browser ? { browser: parsed.browser } : {}),
      ...(parsed.session ? { session: parsed.session } : {}),
      ...(parsed.connector ? { connector: parsed.connector } : {}),
      ...(parsed.local ? { local: true } : {}),
    };
    const plugin = await loadCliPlugin(
      parsed.action,
      {
        async invoke(action, payload, options) {
          client ??= new UnifiedClient({
            ...(parsed.serverUrl ? { serverUrl: parsed.serverUrl } : {}),
          });
          return client.invoke(action, payload, options);
        },
      },
      {
        ...invokeOptions,
        source: 'cli',
        ...(parsed.verbose
          ? {
              onProgress(progress: PluginProgress) {
                const message = typeof progress === 'string' ? progress : progress.message;
                process.stderr.write(message.endsWith('\n') ? message : `${message}\n`);
              },
            }
          : {}),
      },
      entry,
    );
    if (parsed.version) {
      console.log(plugin.version ?? 'unknown');
      return 0;
    }
    if (
      parsed.help ||
      (!plugin.defaultCommand &&
        !parsed.pluginArgs?.length &&
        !parsed.hasPayload &&
        !Object.keys(parsed.pluginInput ?? {}).length)
    ) {
      console.error(
        plugin.help(displayNamespace ?? `${commandName} ${parsed.action}`, parsed.pluginArgs?.[0]),
      );
      return 0;
    }
    const result = await plugin.run(
      parsed.pluginArgs ?? [],
      parsed.hasPayload ? parsed.payload : undefined,
      parsed.pluginInput,
    );
    if (result !== undefined) {
      if (parsed.outputPath) writeOutput('', result, parsed.outputPath);
      else if (typeof result === 'string')
        process.stdout.write(result.endsWith('\n') ? result : `${result}\n`);
      else
        process.stdout.write(`${JSON.stringify(result, null, parsed.compact ? undefined : 2)}\n`);
    }
    return result &&
      typeof result === 'object' &&
      !Array.isArray(result) &&
      'success' in result &&
      result.success === false
      ? 1
      : 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return error instanceof PluginError ? 2 : 1;
  } finally {
    client?.disconnect();
  }
}

function screenshotData(action: string, result: any): string | null {
  if (typeof result === 'string' && result.startsWith('data:image')) {
    return result.split(',')[1] ?? null;
  }
  if (action === 'page_screenshot' && typeof result?.data === 'string') return result.data;
  return null;
}

function writeOutput(action: string, result: any, outputPath: string): void {
  const image = screenshotData(action, result);
  if (image) {
    writeFileSync(outputPath, Buffer.from(image, 'base64'));
    const vp = result?.meta?.viewport;
    if (vp && typeof vp.width === 'number' && typeof vp.height === 'number') {
      const dims =
        typeof result?.meta?.width === 'number' && typeof result?.meta?.height === 'number'
          ? `${result.meta.width}x${result.meta.height}px, `
          : '';
      const dpr = typeof vp.devicePixelRatio === 'number' ? ` @${vp.devicePixelRatio}x` : '';
      console.error(
        `✓ Output saved to: ${outputPath} (${dims}viewport ${vp.width}x${vp.height}${dpr})`,
      );
      return;
    }
  } else {
    writeFileSync(
      outputPath,
      typeof result === 'string' ? result : `${JSON.stringify(result, null, 2)}\n`,
      'utf8',
    );
  }
  console.error(`✓ Output saved to: ${outputPath}`);
}

function printLocalPluginHelp(commandName: string): void {
  console.error(
    [
      'Run a local Mearl Skill plugin directly from a directory or entry file without registering it (CLI debugging only).',
      '',
      'Usage:',
      `  ${commandName} plugin run <skill-dir-or-entry> [command] [args...]`,
      `  ${commandName} plugin run <skill-dir-or-entry> --help`,
    ].join('\n'),
  );
}

async function runLocalPluginCli(args: string[], commandName: string): Promise<number> {
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    printLocalPluginHelp(commandName);
    return 0;
  }
  if (args[0] !== 'run') {
    console.error(`Unknown plugin subcommand: ${args[0]}`);
    printLocalPluginHelp(commandName);
    return 2;
  }
  const rest = args.slice(1);
  if (rest.length === 0 || rest[0] === '--help' || rest[0] === '-h') {
    printLocalPluginHelp(commandName);
    return rest.length === 0 ? 2 : 0;
  }
  const target = rest[0]!;
  let resolvedEntry: string;
  try {
    resolvedEntry = resolvePluginEntry(target);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  return runPluginCli(
    ['local-plugin', ...rest.slice(1)],
    commandName,
    resolvedEntry,
    `${commandName} plugin run ${target}`,
  );
}

export async function runMearlCli(args: string[], options: MearlCliOptions = {}): Promise<number> {
  const commandName = options.commandName ?? 'mearl';
  const clientVersion = options.clientVersion ?? CLIENT_VERSION;
  if (args[0] === 'guide') {
    const { runGuideCli } = await import('./guide.js');
    return runGuideCli(args.slice(1), commandName, clientVersion);
  }
  if (args[0] === 'run') {
    const { runScriptCli } = await import('./scriptCli.js');
    return runScriptCli(args.slice(1), commandName);
  }
  if (args[0] === 'plugin') {
    return runLocalPluginCli(args.slice(1), commandName);
  }
  if (args[0] === 'capture_checkpoint') args = ['tab_checkpoint', ...args.slice(1)];

  const provider = installedProvider(args[0]);
  if (
    provider &&
    (args.length === 1 || args.slice(1).every(arg => arg === '--help' || arg === '-h'))
  ) {
    const extensionHelp = await sameNamePluginHelp(commandName, provider);
    printProviderHelp(commandName, provider, extensionHelp);
    return 0;
  }

  if (
    args[0] &&
    !args[0].startsWith('-') &&
    !args[0].startsWith('__') &&
    args[0] !== 'check' &&
    !ADVANCED_BUILTIN_COMMANDS.has(args[0]) &&
    !COMMAND_MAP.has(args[0])
  ) {
    try {
      const entry = providerCliEntry(provider);
      if (entry || findPluginEntry(args[0]) || findOfficialPlugin(args[0])) {
        return await runPluginCli(args, commandName, entry);
      }
      if (
        args.some(arg => arg === '--connector' || arg.startsWith('--connector=')) &&
        args.some(arg => arg === '--help' || arg === '-h')
      )
        return await showRemoteProviderHelp(args, commandName);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      return 2;
    }
  }

  if (args[0] === '--version' || args[0] === '-v') {
    console.log(clientVersion);
    return 0;
  }
  if (args.length === 0) {
    printUsage(commandName, clientVersion);
    return 1;
  }
  if (args.includes('--help') || args.includes('-h')) {
    const command = COMMAND_MAP.get(args[0]!);
    if (command) {
      console.error(formatCommandHelp(commandName, command));
      if (command.name === 'set_app_profile' || command.name === 'tab_open')
        console.error(formatCapabilityHelp(await readHelpCapabilities(args), true));
    } else if (args[0] === 'check') printCheckHelp(commandName);
    else if (ADVANCED_BUILTIN_COMMANDS.has(args[0]!)) {
      printAdvancedCommandHelp(commandName, args[0]!);
    } else if (args[0]?.startsWith('__')) {
      printInternalCommandHelp(commandName, args[0]);
    } else if (args[0]?.startsWith('-')) {
      printUsage(commandName, clientVersion);
      console.error(formatCapabilityHelp(await readHelpCapabilities(args)));
    } else {
      printUnknownCommand(commandName, args);
      return 2;
    }
    return 0;
  }

  if (args[0] !== 'check' && args[0] !== 'connector_list' && !COMMAND_MAP.has(args[0]!)) {
    if (!args[0]!.startsWith('__')) {
      printUnknownCommand(commandName, args);
      return 2;
    }
  }

  let parsed: ParsedArgs;
  try {
    parsed = parseClientArgs(args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (parsed.action === 'check') {
    const timeoutSec = parseCheckTimeout(parsed.timeoutOption);
    if (timeoutSec === null) {
      console.error('--timeout must be a positive integer number of seconds');
      return 2;
    }
    const checkOptions: UnifiedCheckOptions = {
      clientVersion,
      timeoutSec,
      ...(parsed.serverUrl ? { serverUrl: parsed.serverUrl } : {}),
      ...(parsed.serverUrlSource ? { serverUrlSource: parsed.serverUrlSource } : {}),
      ...(parsed.browser ? { browser: parsed.browser } : {}),
      ...(parsed.session ? { session: parsed.session } : {}),
      ...(parsed.connector ? { connector: parsed.connector } : {}),
      ...(parsed.local ? { local: true } : {}),
      ...(parsed.updates ? { checkUpdates: true } : {}),
    };
    if (parsed.json) {
      const result = await runUnifiedCheck({ ...checkOptions, json: true });
      return result.ok ? 0 : 1;
    }
    return (await runUnifiedCheck(checkOptions)) ? 0 : 1;
  }

  const client = new UnifiedClient({
    ...(parsed.serverUrl ? { serverUrl: parsed.serverUrl } : {}),
    requestTimeoutSec: parsed.timeoutSec,
  });
  try {
    if (parsed.action === 'page_record' && parsed.outputPath && parsed.payload.operation !== 'stop')
      throw new Error('page_record --output requires operation "stop"');
    const result = await client.invoke(parsed.action, parsed.payload, {
      timeoutSec: parsed.timeoutSec,
      ...(parsed.browser ? { browser: parsed.browser } : {}),
      ...(parsed.session ? { session: parsed.session } : {}),
      ...(parsed.connector ? { connector: parsed.connector } : {}),
      ...(parsed.local ? { local: true } : {}),
    });
    if (
      parsed.outputPath &&
      (parsed.action === 'page_download' || parsed.action === 'page_record')
    ) {
      const artifact = parsed.action === 'page_download' ? result.download : result.recording;
      await client.saveArtifact(artifact, resolve(parsed.outputPath), {
        ...(parsed.session ? { session: parsed.session } : {}),
      });
      process.stdout.write(
        JSON.stringify({ ...result, outputPath: resolve(parsed.outputPath) }) + '\n',
      );
      if (!parsed.session && parsed.action === 'page_download')
        await client.invoke(
          '__artifact_remove',
          { artifactId: result.download.artifactId },
          { browser: result.download.browserId },
        );
    } else if (parsed.outputPath) {
      writeOutput(parsed.action, result, parsed.outputPath);
      if (parsed.action === 'page_screenshot' && result?.session) {
        const { data: _image, ...metadata } = result;
        process.stdout.write(
          JSON.stringify({ ...metadata, outputPath: resolve(parsed.outputPath) }) + '\n',
        );
      }
    } else {
      process.stdout.write(
        `${parsed.compact ? JSON.stringify(result) : JSON.stringify(result, null, 2)}\n`,
      );
    }
    return actionInvocationFailed(parsed.action, result) ? 1 : 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    if (/connection timeout/i.test(message)) {
      console.error('Connection not ready; run mearl check to locate the control path fault.');
    } else if (
      /(?:request|command) timeout|timed out/i.test(message) ||
      (parsed.action === 'page_screenshot' && /due to timeout/i.test(message))
    ) {
      if (parsed.action === 'page_screenshot') {
        if (
          parsed.payload.captureMode !== 'visible' &&
          !message.includes('captureMode') &&
          (!message.startsWith('CDP command timeout: ') ||
            message.startsWith('CDP command timeout: Page.captureScreenshot'))
        ) {
          console.error(
            'If the target page is in the background and uses a pure CDP connection, retry with "captureMode":"visible". This may activate the target tab.',
          );
        }
      } else {
        console.error(
          'A timeout does not mean the action did not run. After a click, submit or write, read the current state to confirm the result; for read-only queries, narrow the scope or retry with a larger --timeout (seconds).',
        );
      }
    }
    return 1;
  } finally {
    client.disconnect();
  }
}

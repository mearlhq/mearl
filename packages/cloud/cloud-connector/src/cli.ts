import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { hashKey, stopAllConnectorAutostart, stopConnectorAutostart } from '@mearl/daemon-core';
import { parseConnectorLaunchUrl } from '@mearl/cloud-types';
import type { CloudConnectorOptions } from './index.js';
import { isConnectorEndpoint, isWebSocketEndpoint, parseConnectorEndpoint } from './endpoint.js';
import { autostartLogs, hasAutostart, restartAutostart, startAutostart } from './autostart.js';
import {
  findRunningConnector,
  startDaemon,
  stopDaemon,
  stopDaemonByPid,
  restartDaemon,
  statusDaemon,
  listDaemons,
  stopAllDaemons,
  printLogs,
  runForeground,
} from './daemon.js';

declare const __CLOUD_CONNECTOR_VERSION__: string;

const CLOUD_CONNECTOR_VERSION: string =
  typeof __CLOUD_CONNECTOR_VERSION__ !== 'undefined' ? __CLOUD_CONNECTOR_VERSION__ : 'unknown';

const SUBCOMMANDS = ['start', 'stop', 'restart', 'status', 'list', 'logs'] as const;
type Subcommand = (typeof SUBCOMMANDS)[number];

const CONNECTION_OPTION_NAMES = new Set([
  'foreground',
  'heartbeat',
  'reconnect',
  'maxReconnect',
  'connectorId',
  'name',
  'failFast',
]);

interface ConnectorCliOptions {
  all?: boolean;
  autostart?: boolean;
  connectorId?: string;
  expectedServerUrlKey?: string;
  failFast?: boolean;
  foreground?: boolean;
  heartbeat?: number;
  help?: boolean;
  maxReconnect?: number;
  name?: string;
  reconnect?: number;
  serverUrlFile?: string;
  version?: boolean;
}

export interface ParsedCloudConnectorArgs {
  command: Subcommand | null;
  autostart?: boolean;
  daemonArgs: string[];
  foreground: boolean;
  help: boolean;
  options?: CloudConnectorOptions;
  serverUrl?: string;
  serverUrlFile?: string;
  stopAll: boolean;
  stopPid?: number;
  version: boolean;
}

function showHelp(): void {
  console.error(`mearl-cloud-connector v${CLOUD_CONNECTOR_VERSION}

Usage:
  mearl-cloud-connector <server-url> [options]
  mearl-cloud-connector --server-url-file <path> [options]
  mearl-cloud-connector <command> [server-url|pid] [options]

Commands:
  start <server-url>         Start a background connector
  stop <server-url|pid>      Stop one registered background connector
  stop --all                 Stop every background connector
  restart <server-url>       Restart a background connector
  status [server-url]        Show one connector's status, or list all
  list                       List every running connector
  logs <server-url>          Print a connector's log

Options:
  --foreground, -f           Run directly instead of daemonizing
  --server-url-file <path>   Read a WebSocket URL from a file
  --autostart               Request reboot recovery through a Linux systemd user service
  --heartbeat <seconds>      Heartbeat interval (default: 30)
  --reconnect <ms>           Reconnect interval in ms (default: 5000)
  --max-reconnect <n>        Max reconnect attempts, -1 for unlimited
  --connector-id <id>        Override this machine's stable connector id
  --name <name>              Human-readable connector name
  --fail-fast                Exit if the first connection fails
  --version, -v              Show version
  --help, -h                 Show this help message
`);
}

function integerOption(label: string, minimum: number) {
  return (value: string): number => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < minimum) {
      throw new InvalidArgumentError(`${label} must be an integer of at least ${minimum}`);
    }
    return parsed;
  };
}

function optionUsed(program: Command, name: string): boolean {
  return program.getOptionValueSource(name) === 'cli';
}

function parseConnectorPid(value: string): number | undefined {
  if (!/^[1-9]\d*$/.test(value)) return undefined;
  const pid = Number(value);
  return Number.isSafeInteger(pid) ? pid : undefined;
}

function assertAllowedOptions(program: Command, command: Subcommand | null): void {
  const allowed =
    command === null
      ? new Set([...CONNECTION_OPTION_NAMES, 'serverUrlFile', 'expectedServerUrlKey'])
      : command === 'start'
        ? new Set([...CONNECTION_OPTION_NAMES, 'autostart', 'serverUrlFile'])
        : command === 'restart'
          ? new Set([...CONNECTION_OPTION_NAMES, 'serverUrlFile'])
          : command === 'stop'
            ? new Set(['all', 'serverUrlFile'])
            : command === 'list'
              ? new Set<string>()
              : new Set(['serverUrlFile']);
  for (const option of program.options) {
    const name = option.attributeName();
    if (optionUsed(program, name) && !allowed.has(name) && name !== 'help' && name !== 'version') {
      throw new Error(
        `${option.long ?? option.flags} is not available for ${command ?? 'foreground'}`,
      );
    }
  }
  if (command === 'restart' && optionUsed(program, 'foreground')) {
    throw new Error('--foreground is only available for start or a bare server-url');
  }
}

function readWebSocketUrlFile(path: string): string {
  const value = readFileSync(path, 'utf8').trim();
  const endpoint = parseConnectorEndpoint(value);
  if (/\s/.test(value) || !endpoint || !isWebSocketEndpoint(endpoint)) {
    throw new Error('--server-url-file must contain a single ws:// or wss:// URL');
  }
  return endpoint.serverUrl;
}

function connectorOptions(serverUrl: string, options: ConnectorCliOptions): CloudConnectorOptions {
  return {
    serverUrl,
    ...(options.heartbeat !== undefined ? { heartbeatInterval: options.heartbeat } : {}),
    ...(options.reconnect !== undefined ? { reconnectInterval: options.reconnect } : {}),
    ...(options.maxReconnect !== undefined ? { maxReconnectAttempts: options.maxReconnect } : {}),
    ...(options.connectorId !== undefined ? { connectorId: options.connectorId } : {}),
    ...(options.name !== undefined ? { connectorName: options.name } : {}),
    ...(options.failFast ? { failFast: true } : {}),
  };
}

function daemonArgs(program: Command, options: ConnectorCliOptions): string[] {
  const args: string[] = [];
  const add = (name: keyof ConnectorCliOptions, flag: string): void => {
    const value = options[name];
    if (optionUsed(program, String(name)) && value !== undefined) args.push(flag, String(value));
  };
  add('heartbeat', '--heartbeat');
  add('reconnect', '--reconnect');
  add('maxReconnect', '--max-reconnect');
  add('connectorId', '--connector-id');
  add('name', '--name');
  if (options.failFast) args.push('--fail-fast');
  return args;
}

export function parseCloudConnectorArgs(argv: string[]): ParsedCloudConnectorArgs {
  const program = new Command()
    .name('mearl-cloud-connector')
    .helpOption(false)
    .allowExcessArguments(false)
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} })
    .argument('[command-or-url]')
    .argument('[server-url]')
    .option('-f, --foreground')
    .option('--heartbeat <seconds>', 'heartbeat interval', integerOption('heartbeat', 1))
    .option('--reconnect <ms>', 'reconnect interval', integerOption('reconnect', 1))
    .option('--max-reconnect <n>', 'reconnect attempt limit', integerOption('max-reconnect', -1))
    .option('--connector-id <id>')
    .option('--name <name>')
    .option('--server-url-file <path>')
    .addOption(new Option('--expected-server-url-key <key>').hideHelp())
    .option('--autostart')
    .option('--fail-fast')
    .option('--all')
    .option('-v, --version')
    .option('-h, --help');

  try {
    program.parse(['node', 'mearl-cloud-connector', ...argv]);
  } catch (error) {
    if (error instanceof CommanderError) {
      throw new Error(error.message.replace(/^error:\s*/i, ''), { cause: error });
    }
    throw error;
  }

  const cliOptions = program.opts<ConnectorCliOptions>();
  if (cliOptions.help || cliOptions.version) {
    return {
      command: null,
      daemonArgs: [],
      foreground: false,
      help: cliOptions.help === true,
      stopAll: false,
      version: cliOptions.version === true,
    };
  }

  const first = program.processedArgs[0] as string | undefined;
  const second = program.processedArgs[1] as string | undefined;
  const firstUrl = first === undefined ? undefined : parseConnectorLaunchUrl(first);
  const bareEndpoint = firstUrl !== undefined && isConnectorEndpoint(firstUrl.serverUrl);
  if (first && !bareEndpoint && !(SUBCOMMANDS as readonly string[]).includes(first)) {
    throw new Error(`Unknown command: ${first}`);
  }
  const command = bareEndpoint
    ? firstUrl.autostart
      ? 'start'
      : null
    : first === undefined
      ? null
      : (first as Subcommand);
  const target = bareEndpoint ? first : second;
  assertAllowedOptions(program, command);
  if (cliOptions.serverUrlFile !== undefined && target !== undefined) {
    throw new Error('--server-url-file cannot be combined with a positional server-url');
  }
  const stopPid = command === 'stop' && target ? parseConnectorPid(target) : undefined;
  const launchUrl = target === undefined ? undefined : parseConnectorLaunchUrl(target);
  const serverUrl =
    cliOptions.serverUrlFile !== undefined
      ? readWebSocketUrlFile(cliOptions.serverUrlFile)
      : launchUrl && isConnectorEndpoint(launchUrl.serverUrl)
        ? launchUrl.serverUrl
        : undefined;
  if (
    cliOptions.expectedServerUrlKey !== undefined &&
    (!cliOptions.serverUrlFile ||
      !serverUrl ||
      hashKey(serverUrl) !== cliOptions.expectedServerUrlKey)
  ) {
    throw new Error('The WebSocket URL file changed before the connector started.');
  }
  if (target !== undefined && !serverUrl && stopPid === undefined) {
    throw new Error(
      command === 'stop'
        ? 'stop target must be a connector server-url, or a positive pid'
        : 'server-url must be a valid connector URL',
    );
  }
  if (command === null && !serverUrl) throw new Error('a command or server-url is required');
  if ((command === 'start' || command === 'restart' || command === 'logs') && !serverUrl) {
    throw new Error(`\`${command}\` requires a server-url`);
  }
  if (command === 'stop' && !serverUrl && stopPid === undefined && !cliOptions.all) {
    throw new Error('`stop` requires a server-url, pid, or --all');
  }
  if (command === 'stop' && (serverUrl || stopPid !== undefined) && cliOptions.all) {
    throw new Error('`stop` accepts either a server-url, pid, or --all, not both');
  }
  const foreground = command === null || cliOptions.foreground === true;
  const endpoint = parseConnectorEndpoint(serverUrl);
  const autostart =
    cliOptions.autostart ||
    (command === 'start' &&
      endpoint &&
      isWebSocketEndpoint(endpoint) &&
      (launchUrl?.autostart || (!foreground && process.env.MEARL_CONNECTOR_AUTOSTART === '1')));
  if (autostart && foreground) throw new Error('--autostart cannot run in the foreground');
  if (command === 'start' && cliOptions.serverUrlFile && !autostart) {
    throw new Error('start --server-url-file requires --autostart');
  }
  return {
    command,
    ...(autostart ? { autostart: true } : {}),
    daemonArgs: daemonArgs(program, cliOptions),
    foreground,
    help: false,
    ...(serverUrl ? { serverUrl } : {}),
    ...(cliOptions.serverUrlFile ? { serverUrlFile: resolve(cliOptions.serverUrlFile) } : {}),
    ...(foreground && serverUrl ? { options: connectorOptions(serverUrl, cliOptions) } : {}),
    stopAll: command === 'stop' && cliOptions.all === true,
    ...(stopPid === undefined ? {} : { stopPid }),
    version: false,
  };
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  process.stdout.on('error', () => {});
  process.stderr.on('error', () => {});

  if (argv.length === 0) {
    showHelp();
    return 1;
  }
  let parsed: ParsedCloudConnectorArgs;
  try {
    parsed = parseCloudConnectorArgs(argv);
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    showHelp();
    return 2;
  }
  if (parsed.help) {
    showHelp();
    return 0;
  }
  if (parsed.version) {
    console.log(CLOUD_CONNECTOR_VERSION);
    return 0;
  }
  if (parsed.foreground) {
    console.log('[CloudConnector] Starting...');
    runForeground(parsed.options!);
    return 0;
  }
  switch (parsed.command) {
    case 'start':
      if (
        (parsed.autostart || hasAutostart(parsed.serverUrl!)) &&
        startAutostart(parsed.serverUrl!, parsed.daemonArgs, CLOUD_CONNECTOR_VERSION)
      ) {
        break;
      }
      await startDaemon(parsed.serverUrl!, parsed.daemonArgs, parsed.serverUrlFile);
      break;
    case 'stop':
      if (parsed.stopAll) {
        const disabled = stopAllConnectorAutostart();
        if (disabled > 0)
          console.log(`[CloudConnector] Autostart disabled for ${disabled} connection(s)`);
        await stopAllDaemons();
      } else if (parsed.stopPid !== undefined) {
        const record = findRunningConnector(parsed.stopPid);
        const stopped = record && stopConnectorAutostart(record.serverUrl, parsed.stopPid);
        if (stopped) console.log('[CloudConnector] Autostart disabled');
        else await stopDaemonByPid(parsed.stopPid);
      } else {
        const stopped = stopConnectorAutostart(parsed.serverUrl!);
        if (stopped) console.log('[CloudConnector] Autostart disabled');
        if (!stopped) await stopDaemon(parsed.serverUrl!);
      }
      break;
    case 'restart':
      if (hasAutostart(parsed.serverUrl!) && parsed.daemonArgs.length > 0) {
        throw new Error(
          'Stop the autostart connection and run start --autostart to change its options.',
        );
      }
      if (!(await restartAutostart(parsed.serverUrl!))) {
        await restartDaemon(parsed.serverUrl!, parsed.daemonArgs, parsed.serverUrlFile);
      }
      break;
    case 'status':
      statusDaemon(parsed.serverUrl);
      break;
    case 'list':
      listDaemons();
      break;
    case 'logs':
      if (!autostartLogs(parsed.serverUrl!)) printLogs(parsed.serverUrl!);
      break;
  }
  return Number(process.exitCode ?? 0);
}

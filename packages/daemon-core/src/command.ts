import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isProcessGroupAlive, isProcessOwnerAlive, processIdentity } from './process.js';

export interface CommandProcessOwner {
  pid: number;
  processIdentity?: string;
  group?: number;
}
export interface CommandLifecycle {
  started(owner: CommandProcessOwner): void;
  finished(owner: CommandProcessOwner): void;
}
const ownedCommands = new AsyncLocalStorage<CommandLifecycle>();
/** Accepted installation commands retain process ownership until their complete process group exits. */
export function withOwnedCommands<T>(
  lifecycle: CommandLifecycle,
  operation: () => Promise<T>,
): Promise<T> {
  const parent = ownedCommands.getStore();
  return ownedCommands.run(
    parent
      ? {
          started(owner) {
            parent.started(owner);
            lifecycle.started(owner);
          },
          finished(owner) {
            try {
              lifecycle.finished(owner);
            } finally {
              parent.finished(owner);
            }
          },
        }
      : lifecycle,
    operation,
  );
}

export function isCommandProcessAlive(owner: CommandProcessOwner): boolean {
  if (!owner.group || process.platform === 'win32') return isProcessOwnerAlive(owner);
  const identity = processIdentity(owner.pid);
  if (identity && owner.processIdentity && identity !== owner.processIdentity) return false;
  return isProcessGroupAlive(owner.group);
}

async function stopCommandProcess(owner: CommandProcessOwner): Promise<void> {
  if (process.platform === 'win32') {
    if (!isCommandProcessAlive(owner)) return;
    await new Promise<void>((resolve, reject) => {
      const killer = spawn('taskkill', ['/pid', String(owner.pid), '/t', '/f'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.once('error', reject);
      killer.once('close', () => resolve());
    });
  } else {
    const signal = (value: NodeJS.Signals) => {
      try {
        process.kill(-(owner.group ?? owner.pid), value);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
      }
    };
    signal('SIGTERM');
    const grace = Date.now() + 250;
    while (isCommandProcessAlive(owner) && Date.now() < grace)
      await new Promise(resolve => setTimeout(resolve, 20));
    if (isCommandProcessAlive(owner)) signal('SIGKILL');
  }
  const deadline = Date.now() + 2000;
  while (isCommandProcessAlive(owner) && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 20));
  if (isCommandProcessAlive(owner)) throw new Error('Command process is still stopping');
}

export interface SpawnCommand {
  command: string;
  args: string[];
  windowsVerbatimArguments?: true;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunCommandOptions {
  capture?: boolean;
  /** Shows and captures output while inheriting stdin to preserve installer interaction. */
  tee?: boolean;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export type CommandRunner = (
  command: string,
  args: string[],
  options?: RunCommandOptions,
) => Promise<CommandResult>;

const MAX_CAPTURE_LENGTH = 1_000_000;

export function isExecutable(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  try {
    fs.accessSync(filePath, platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function executableNames(
  name: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  return platform === 'win32' ? [`${name}.cmd`, `${name}.exe`, name] : [name];
}

export interface VersionManagerExecutableCandidateOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  readdirSync?: typeof fs.readdirSync;
}

export function versionManagerExecutableCandidates(
  home: string,
  names: string[],
  options: VersionManagerExecutableCandidateOptions = {},
): string[] {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const readdirSync = options.readdirSync ?? fs.readdirSync;
  const fnmDefaultRoot = env.XDG_DATA_HOME
    ? path.join(env.XDG_DATA_HOME, 'fnm')
    : platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'fnm')
      : platform === 'win32' && env.APPDATA
        ? path.join(env.APPDATA, 'fnm')
        : path.join(home, '.local', 'share', 'fnm');
  const roots = [
    path.join(env.NVM_DIR || path.join(home, '.nvm'), 'versions', 'node'),
    path.join(env.FNM_DIR || fnmDefaultRoot, 'node-versions'),
    path.join(home, '.fnm', 'node-versions'),
  ].filter((root, index, all) => all.indexOf(root) === index);
  return roots.flatMap(root => {
    try {
      return readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .sort((left, right) => right.name.localeCompare(left.name, undefined, { numeric: true }))
        .flatMap(entry =>
          names.flatMap(name => [
            path.join(root, entry.name, 'bin', name),
            path.join(root, entry.name, 'installation', 'bin', name),
          ]),
        );
    } catch {
      return [];
    }
  });
}

export function resolveSpawnCommand(
  executable: string,
  args: string[],
  platform: NodeJS.Platform = process.platform,
  commandInterpreter: string | undefined = process.env.ComSpec,
): SpawnCommand {
  if (platform === 'win32' && /\.(?:cmd|bat)$/i.test(executable)) {
    // cmd /s removes the outer pair of quotes. Escape the remaining command
    // for cmd and preserve quoting when arguments reach the batch script.
    const metacharacters = /([()\][%!^`"<>&|;, \t*?])/g;
    const escape = (value: string) => value.replace(metacharacters, '^$1');
    const shim = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(executable);
    const escapedArgs = args.map(arg => {
      const quoted = `"${arg.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"').replace(/\\+$/, '$&$&')}"`;
      return shim ? escape(escape(quoted)) : escape(quoted);
    });
    const command = [escape(path.win32.normalize(executable)), ...escapedArgs].join(' ');
    return {
      command: commandInterpreter || 'cmd.exe',
      args: ['/d', '/s', '/c', `"${command}"`],
      windowsVerbatimArguments: true,
    };
  }
  return { command: executable, args };
}

export function prependCommandPath(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  if (!path.isAbsolute(command)) return env;
  return prependPathDirectory(path.dirname(command), env);
}

export function prependNodePath(
  env: NodeJS.ProcessEnv = process.env,
  nodeExecutable: string = process.execPath,
): NodeJS.ProcessEnv {
  return prependPathDirectory(path.dirname(nodeExecutable), env);
}

export function prependPathDirectory(
  directory: string,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  const inherited = env[pathKey] || '';
  const entries = inherited.split(path.delimiter).filter(Boolean);
  if (entries[0] === directory) return env;
  const remaining = entries.filter(entry => entry !== directory);
  return { ...env, [pathKey]: [directory, ...remaining].join(path.delimiter) };
}

/** npm exec's package selector belongs to its invocation, not nested package runners. */
export function npmExecEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => key.toLowerCase() !== 'npm_config_package'),
  );
}

export function findExecutable(
  name: string,
  options: {
    env?: NodeJS.ProcessEnv;
    existsSync?: (filePath: string) => boolean;
    platform?: NodeJS.Platform;
    extraDirectories?: string[];
  } = {},
): string | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const delimiter = platform === 'win32' ? ';' : ':';
  const existsSync = options.existsSync ?? (candidate => isExecutable(candidate, platform));
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  const directories = [
    ...(options.extraDirectories ?? []),
    ...(env[pathKey] ?? '').split(delimiter).filter(Boolean),
  ];
  for (const directory of directories) {
    const joinPath =
      platform === 'win32' && (/^[a-zA-Z]:/.test(directory) || directory.includes('\\'))
        ? path.win32.join
        : path.join;
    for (const executableName of executableNames(name, platform)) {
      const candidate = joinPath(directory, executableName);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Resolve the JavaScript entry point invoked by an npm/pnpm/yarn `.cmd` shim on Windows.
 * Spawning `node.exe <entry>` directly preserves the Node process PID and avoids `cmd.exe` quoting issues.
 */
export function resolveNodeCliEntryFromCmdShim(
  cmdPath: string,
  options: {
    readFileSync?: (filePath: string, encoding: BufferEncoding) => string;
    existsSync?: (filePath: string) => boolean;
  } = {},
): string | null {
  const readFile = options.readFileSync ?? ((file, encoding) => fs.readFileSync(file, encoding));
  const exists = options.existsSync ?? (candidate => fs.existsSync(candidate));
  let content: string;
  try {
    content = readFile(cmdPath, 'utf8');
  } catch {
    return null;
  }
  const baseDir = path.win32.dirname(cmdPath);
  const pattern = /(?:%dp0%|%~dp0)[\\/]([^"\r\n]+?\.(?:mjs|cjs|js))/gi;
  for (const match of content.matchAll(pattern)) {
    const relativeTarget = match[1]?.trim();
    if (!relativeTarget) continue;
    const resolved = path.win32.resolve(baseDir, relativeTarget);
    if (exists(resolved)) return resolved;
  }
  return null;
}

/**
 * Resolve a CLI command name into a spawnable command+args pair.
 * On Windows, npm/pnpm global binaries are `.cmd` shims that fail under `spawn(name)` without a shell
 * and would report `cmd.exe`'s PID rather than Node's PID if wrapped in `cmd /c`.
 */
export function resolveExecutableSpawn(
  name: string,
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    nodeExecutable?: string;
    extraDirectories?: string[];
    existsSync?: (filePath: string) => boolean;
    readFileSync?: (filePath: string, encoding: BufferEncoding) => string;
    commandInterpreter?: string;
  } = {},
): SpawnCommand {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32') return { command: name, args };

  const env = options.env ?? process.env;
  const nodeExecutable = options.nodeExecutable ?? process.execPath;
  const extraDirectories = [
    ...(options.extraDirectories ?? []),
    ...(env.APPDATA ? [path.win32.join(env.APPDATA, 'npm')] : []),
    path.win32.dirname(nodeExecutable),
  ];
  const resolved = findExecutable(name, {
    env,
    platform: 'win32',
    extraDirectories,
    existsSync: options.existsSync,
  });
  if (!resolved) return { command: name, args };

  if (/\.(?:cmd|bat)$/i.test(resolved)) {
    const jsEntry = resolveNodeCliEntryFromCmdShim(resolved, {
      readFileSync: options.readFileSync,
      existsSync: options.existsSync,
    });
    if (jsEntry) return { command: nodeExecutable, args: [jsEntry, ...args] };
    return resolveSpawnCommand(resolved, args, 'win32', options.commandInterpreter);
  }
  return { command: resolved, args };
}

export const runCommand: CommandRunner = (command, args, options: RunCommandOptions = {}) =>
  new Promise((resolve, reject) => {
    const capture = options.capture === true || options.tee === true;
    const lifecycle = ownedCommands.getStore();
    const launch = resolveSpawnCommand(command, args);
    const child = spawn(launch.command, launch.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: capture ? [options.tee ? 'inherit' : 'ignore', 'pipe', 'pipe'] : 'inherit',
      windowsHide: true,
      windowsVerbatimArguments: launch.windowsVerbatimArguments,
      ...(lifecycle && process.platform !== 'win32' ? { detached: true } : {}),
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let finalizing = false;
    let timedOut: Error | undefined;
    const owner =
      lifecycle && child.pid
        ? {
            pid: child.pid,
            processIdentity: processIdentity(child.pid),
            ...(process.platform !== 'win32' ? { group: child.pid } : {}),
          }
        : undefined;
    const append = (current: string, chunk: string): string =>
      options.tee
        ? (current + chunk).slice(-MAX_CAPTURE_LENGTH)
        : current.length >= MAX_CAPTURE_LENGTH
          ? current
          : (current + chunk).slice(0, MAX_CAPTURE_LENGTH);
    const finish = (error?: Error, code = 1): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve({ code, stdout, stderr });
    };
    const finishOwned = async (error?: Error, code = 1) => {
      if (finalizing || settled) return;
      finalizing = true;
      if (timer) clearTimeout(timer);
      try {
        if (owner && isCommandProcessAlive(owner)) await stopCommandProcess(owner);
        if (owner) lifecycle!.finished(owner);
        finish(error ?? timedOut, code);
      } catch (failure) {
        finish(failure instanceof Error ? failure : new Error(String(failure)));
      }
    };
    const timer =
      options.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = new Error(`Command timed out after ${options.timeoutMs}ms`);
            if (lifecycle) void finishOwned(timedOut);
            else {
              child.kill('SIGTERM');
              finish(timedOut);
            }
          }, options.timeoutMs);

    if (capture) {
      child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        stdout = append(stdout, chunk);
        if (options.tee) process.stdout.write(chunk);
      });
      child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = append(stderr, chunk);
        if (options.tee) process.stderr.write(chunk);
      });
    }
    child.once('error', error => (lifecycle ? void finishOwned(error) : finish(error)));
    child.once('close', code =>
      lifecycle ? void finishOwned(undefined, code ?? 1) : finish(undefined, code ?? 1),
    );
    if (lifecycle && owner) {
      try {
        lifecycle.started(owner);
      } catch (error) {
        void finishOwned(error instanceof Error ? error : new Error(String(error)));
      }
    }
  });

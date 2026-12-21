import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  defaultPackageManagerExecutable,
  executableNames,
  findExecutable,
  isExecutable,
  prependCommandPath,
  resolvePackageManagerInstallation,
  type CommandRunner,
  type GlobalPackageManager,
  type PackageManagerDetectionOptions,
  type PackageManagerInstallation,
} from '@mearl/daemon-core';

export { resolvePackageManagerInstallation };
export type { GlobalPackageManager, PackageManagerInstallation };

export type PackageOperation = 'install' | 'update' | 'uninstall';

export interface GlobalPackageCommand {
  manager: GlobalPackageManager;
  command: string;
  args: string[];
}

export interface DetectedGlobalPackage extends PackageManagerInstallation {
  packageName: string;
  packageRoot: string;
  executable: string;
}

export interface PackageDetectionOptions extends PackageManagerDetectionOptions {
  /** Include npm global links when selecting packages for explicit removal. */
  includeLinked?: boolean;
  readFileSync?: (filePath: string, encoding: BufferEncoding) => string;
  realpathSync?: (filePath: string) => string;
}

export function buildGlobalPackageCommand(
  installation: PackageManagerInstallation,
  operation: PackageOperation,
  packages: string[],
  targetSelector = 'latest',
): GlobalPackageCommand {
  const targets =
    operation === 'uninstall'
      ? packages
      : packages.map(packageName => `${packageName}@${targetSelector}`);
  let args: string[];
  switch (installation.manager) {
    case 'npm':
      args =
        operation === 'uninstall' ? ['uninstall', '-g', ...targets] : ['install', '-g', ...targets];
      break;
    case 'pnpm':
      args = operation === 'uninstall' ? ['remove', '-g', ...targets] : ['add', '-g', ...targets];
      break;
    case 'yarn':
      args =
        operation === 'uninstall'
          ? ['global', 'remove', ...targets]
          : ['global', 'add', ...targets];
      break;
    case 'bun':
      args = operation === 'uninstall' ? ['remove', '-g', ...targets] : ['add', '-g', ...targets];
      break;
    case 'volta':
      args = operation === 'uninstall' ? ['uninstall', ...targets] : ['install', ...targets];
      break;
  }
  return { manager: installation.manager, command: installation.command, args };
}

export function resolveInvokingPackageManager(
  options: {
    env?: NodeJS.ProcessEnv;
    existsSync?: (filePath: string) => boolean;
    platform?: NodeJS.Platform;
    processExecPath?: string;
  } = {},
): PackageManagerInstallation {
  const env = options.env ?? process.env;
  const existsSync = options.existsSync ?? fs.existsSync;
  const platform = options.platform ?? process.platform;
  const processExecPath = options.processExecPath ?? process.execPath;
  const userAgent = (env.npm_config_user_agent ?? '').toLowerCase();
  const manager: GlobalPackageManager = userAgent.startsWith('pnpm/')
    ? 'pnpm'
    : userAgent.startsWith('yarn/')
      ? 'yarn'
      : userAgent.startsWith('bun/')
        ? 'bun'
        : 'npm';
  const sibling = executableNames(manager, platform)
    .map(name => path.join(path.dirname(processExecPath), name))
    .find(existsSync);
  return { manager, command: sibling ?? defaultPackageManagerExecutable(manager, platform) };
}

function readPackageName(
  packageRoot: string,
  readFileSync: (filePath: string, encoding: BufferEncoding) => string,
): string | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
      name?: unknown;
    };
    return typeof parsed.name === 'string' ? parsed.name : null;
  } catch {
    return null;
  }
}

function findPackageRoot(
  entryPath: string,
  packageName: string,
  readFileSync: (filePath: string, encoding: BufferEncoding) => string,
): string | null {
  let current = path.dirname(entryPath);
  for (let depth = 0; depth < 12; depth += 1) {
    if (readPackageName(current, readFileSync) === packageName) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function packageRootFromWrapper(
  executable: string,
  packageName: string,
  readFileSync: (filePath: string, encoding: BufferEncoding) => string,
): string | null {
  try {
    const content = readFileSync(executable, 'utf8').slice(0, 32_000).replaceAll('\\', '/');
    const escapedName = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const packageSuffix = `node_modules/${escapedName}`;
    const wrapperDirectory = path.dirname(executable);
    const candidates: string[] = [];

    // npm and pnpm wrappers resolve their entry point relative to the bin
    // directory. Preserve the complete relative prefix because pnpm places
    // packages below global/<version>/.pnpm rather than bin/node_modules.
    const relativePattern = new RegExp(
      `(?:\\$basedir|%~?dp0%?)/([^"'\\r\\n]*?${packageSuffix})(?=/|["'\\s])`,
      'gi',
    );
    for (const match of content.matchAll(relativePattern)) {
      candidates.push(path.resolve(wrapperDirectory, match[1].replaceAll('/', path.sep)));
    }

    // Some package managers emit an absolute package entry in the wrapper.
    const absolutePattern = new RegExp(
      `((?:[A-Za-z]:)?/[^"'\\r\\n:]*?${packageSuffix})(?=/|["'\\s:])`,
      'gi',
    );
    for (const match of content.matchAll(absolutePattern)) {
      candidates.push(path.resolve(match[1].replaceAll('/', path.sep)));
    }

    for (const candidate of new Set(candidates)) {
      if (readPackageName(candidate, readFileSync) === packageName) return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export function detectCliPackage(
  packageName: string,
  binNames: string[],
  options: PackageDetectionOptions = {},
): Pick<DetectedGlobalPackage, 'packageName' | 'packageRoot' | 'executable'> | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const existsSync = options.existsSync ?? (candidate => isExecutable(candidate, platform));
  const readFileSync = options.readFileSync ?? fs.readFileSync;
  const realpathSync = options.realpathSync ?? fs.realpathSync;
  const processExecPath = options.processExecPath ?? process.execPath;
  const extraDirectories = [path.dirname(processExecPath)];

  for (const binName of binNames) {
    const executable = findExecutable(binName, {
      env,
      existsSync,
      platform,
      extraDirectories,
    });
    if (!executable) continue;

    let packageRoot: string | null = null;
    try {
      packageRoot = findPackageRoot(realpathSync(executable), packageName, readFileSync);
    } catch {
      // Windows package-manager wrappers are regular files rather than symlinks.
    }
    packageRoot ??= packageRootFromWrapper(executable, packageName, readFileSync);
    if (!packageRoot) continue;

    return { packageName, packageRoot, executable };
  }
  return null;
}

export function detectGlobalPackage(
  packageName: string,
  binNames: string[],
  options: PackageDetectionOptions = {},
): DetectedGlobalPackage | null {
  for (const binName of binNames) {
    const cli = detectCliPackage(packageName, [binName], options);
    if (!cli) continue;
    let installation = resolvePackageManagerInstallation(cli.packageRoot, packageName, options);
    if (!installation && options.includeLinked) {
      const linkedRoot = path.resolve(
        path.dirname(cli.executable),
        '../lib/node_modules',
        packageName,
      );
      try {
        // A global package link must resolve to the package owning this CLI;
        // an arbitrary executable symlink does not establish npm ownership.
        if ((options.realpathSync ?? fs.realpathSync)(linkedRoot) === cli.packageRoot) {
          installation = resolvePackageManagerInstallation(linkedRoot, packageName, options);
        }
      } catch {
        // The global package registration may be absent or a stale symlink.
      }
    }
    if (!installation) continue;
    return {
      ...cli,
      ...installation,
      binDirectory: path.dirname(cli.executable),
    };
  }
  return null;
}

function lastNonEmptyLine(output: string): string | null {
  const lines = output
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return lines.at(-1) ?? null;
}

export async function resolveGlobalBinDirectory(
  installation: PackageManagerInstallation,
  runner: CommandRunner,
  options: { env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform } = {},
): Promise<string | null> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const pathApi = platform === 'win32' ? path.win32 : path.posix;
  if (installation.manager === 'volta') {
    const home = env.VOLTA_HOME?.trim() || pathApi.join(os.homedir(), '.volta');
    return pathApi.join(home, 'bin');
  }
  let args: string[];
  switch (installation.manager) {
    case 'npm':
      args = ['prefix', '-g'];
      break;
    case 'pnpm':
      args = ['bin', '-g'];
      break;
    case 'yarn':
      args = ['global', 'bin'];
      break;
    case 'bun':
      args = ['pm', 'bin', '-g'];
      break;
  }
  try {
    const result = await runner(installation.command, args, {
      capture: true,
      env: prependCommandPath(installation.command, env),
    });
    if (result.code !== 0) return null;
    const output = lastNonEmptyLine(result.stdout ?? '');
    if (!output) return null;
    if (installation.manager === 'npm') {
      return platform === 'win32' ? output : pathApi.join(output, 'bin');
    }
    return output;
  } catch {
    return null;
  }
}

function normalizePathEntry(directory: string, platform: NodeJS.Platform): string {
  const normalized =
    platform === 'win32' ? path.win32.resolve(directory) : path.posix.resolve(directory);
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function isDirectoryOnPath(
  directory: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const delimiter = platform === 'win32' ? ';' : ':';
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  const target = normalizePathEntry(directory, platform);
  return (env[pathKey] ?? '')
    .split(delimiter)
    .map(entry => (platform === 'win32' ? entry.trim().replace(/^"+|"+$/g, '') : entry))
    .filter(Boolean)
    .some(entry => normalizePathEntry(entry, platform) === target);
}

export function formatMissingPathGuidance(
  directory: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    return `Add "${directory}" to your user PATH and open a new terminal.`;
  }
  return `Add "${directory}" to your PATH (for example: export PATH="${directory}:$PATH") and reload your shell.`;
}

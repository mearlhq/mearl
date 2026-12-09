import path from 'node:path';
import { executableNames, findExecutable, isExecutable } from './command.js';

export type GlobalPackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun' | 'volta';

export interface PackageManagerInstallation {
  manager: GlobalPackageManager;
  command: string;
  /** Directory containing globally installed package executables. */
  binDirectory?: string;
}

export interface PackageManagerDetectionOptions {
  env?: NodeJS.ProcessEnv;
  existsSync?: (filePath: string) => boolean;
  platform?: NodeJS.Platform;
  processExecPath?: string;
}

function normalizePath(filePath: string): string {
  return filePath.replaceAll('\\', '/').replace(/\/+$/, '');
}

function firstExisting(
  candidates: string[],
  existsSync: (filePath: string) => boolean,
): string | undefined {
  return candidates.find(candidate => existsSync(candidate));
}

export function defaultPackageManagerExecutable(
  name: GlobalPackageManager,
  platform: NodeJS.Platform,
): string {
  if (platform !== 'win32') return name;
  if (name === 'bun' || name === 'volta') return `${name}.exe`;
  return `${name}.cmd`;
}

export function resolvePackageManagerInstallation(
  packageRoot: string,
  packageName: string,
  options: PackageManagerDetectionOptions = {},
): PackageManagerInstallation | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const existsSync = options.existsSync ?? (candidate => isExecutable(candidate, platform));
  const processExecPath = options.processExecPath ?? process.execPath;
  const normalizedRoot = normalizePath(path.resolve(packageRoot));
  const lowerRoot = normalizedRoot.toLowerCase();
  const lowerPackageName = packageName.toLowerCase();

  const pnpmGlobalRoot = /\/global\/\d+\/(?:\.pnpm\/.*\/)?node_modules\//.exec(lowerRoot);
  if (pnpmGlobalRoot && lowerRoot.endsWith(`/node_modules/${lowerPackageName}`)) {
    const pnpmHome = normalizedRoot.slice(0, pnpmGlobalRoot.index);
    const command =
      firstExisting(
        [
          ...executableNames('pnpm', platform).map(name => path.join(pnpmHome, name)),
          ...executableNames('pnpm', platform).map(name =>
            path.join(path.dirname(processExecPath), name),
          ),
        ],
        existsSync,
      ) ?? defaultPackageManagerExecutable('pnpm', platform);
    return { manager: 'pnpm', command, binDirectory: pnpmHome };
  }

  const bunMarker = `/.bun/install/global/node_modules/${lowerPackageName}`;
  if (lowerRoot.endsWith(bunMarker)) {
    const bunHome = normalizedRoot.slice(0, lowerRoot.indexOf('/.bun/'));
    const command =
      firstExisting(
        executableNames('bun', platform).map(name => path.join(bunHome, '.bun', 'bin', name)),
        existsSync,
      ) ?? defaultPackageManagerExecutable('bun', platform);
    return {
      manager: 'bun',
      command,
      binDirectory: path.join(bunHome, '.bun', 'bin'),
    };
  }

  if (
    (lowerRoot.includes('/.config/yarn/global/node_modules/') ||
      lowerRoot.includes('/.yarn/global/node_modules/') ||
      lowerRoot.includes('/yarn/global/node_modules/') ||
      lowerRoot.includes('/yarn/data/global/node_modules/')) &&
    lowerRoot.endsWith(`/node_modules/${lowerPackageName}`)
  ) {
    const layout = [
      { marker: '/.config/yarn/global/', binSegments: ['.yarn', 'bin'] },
      { marker: '/.yarn/global/', binSegments: ['.yarn', 'bin'] },
      { marker: '/yarn/data/global/', binSegments: ['yarn', 'bin'] },
      { marker: '/yarn/global/', binSegments: ['yarn', 'bin'] },
    ].find(candidate => lowerRoot.includes(candidate.marker))!;
    const prefix = normalizedRoot.slice(0, lowerRoot.indexOf(layout.marker));
    const binDirectory = path.join(prefix, ...layout.binSegments);
    const command =
      firstExisting(
        [
          ...executableNames('yarn', platform).map(name => path.join(binDirectory, name)),
          ...executableNames('yarn', platform).map(name =>
            path.join(path.dirname(processExecPath), name),
          ),
        ],
        existsSync,
      ) ??
      findExecutable('yarn', { env, existsSync, platform }) ??
      defaultPackageManagerExecutable('yarn', platform);
    return { manager: 'yarn', command, binDirectory };
  }

  if (
    lowerRoot.includes('/.volta/tools/image/packages/') &&
    lowerRoot.endsWith(`/lib/node_modules/${lowerPackageName}`)
  ) {
    const voltaHome = normalizedRoot.slice(0, lowerRoot.indexOf('/.volta/'));
    const command =
      firstExisting(
        executableNames('volta', platform).map(name => path.join(voltaHome, '.volta', 'bin', name)),
        existsSync,
      ) ?? defaultPackageManagerExecutable('volta', platform);
    return {
      manager: 'volta',
      command,
      binDirectory: path.join(voltaHome, '.volta', 'bin'),
    };
  }

  const npmMarker = `/lib/node_modules/${lowerPackageName}`;
  if (lowerRoot.endsWith(npmMarker)) {
    const prefix = normalizedRoot.slice(0, lowerRoot.length - npmMarker.length);
    const command =
      firstExisting(
        [
          ...executableNames('npm', platform).map(name => path.join(prefix, 'bin', name)),
          ...executableNames('npm', platform).map(name =>
            path.join(path.dirname(processExecPath), name),
          ),
        ],
        existsSync,
      ) ?? defaultPackageManagerExecutable('npm', platform);
    return { manager: 'npm', command, binDirectory: path.join(prefix, 'bin') };
  }

  if (platform === 'win32' && env.APPDATA) {
    const npmRoot = normalizePath(path.join(env.APPDATA, 'npm', 'node_modules', packageName));
    if (lowerRoot === npmRoot.toLowerCase()) {
      const binDirectory = path.join(env.APPDATA, 'npm');
      const command =
        firstExisting(
          [
            ...executableNames('npm', platform).map(name => path.join(binDirectory, name)),
            ...executableNames('npm', platform).map(name =>
              path.join(path.dirname(processExecPath), name),
            ),
          ],
          existsSync,
        ) ?? defaultPackageManagerExecutable('npm', platform);
      return { manager: 'npm', command, binDirectory };
    }
  }

  return null;
}

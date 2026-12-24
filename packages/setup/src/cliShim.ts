import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MANAGED_CLI_SHIM_MARKER = '# Managed by @mearl/setup';

export interface CliShimOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  platform?: NodeJS.Platform;
}

export interface SyncCliShimOptions extends CliShimOptions {
  packageRoot: string;
  executable?: string;
  nodeExecutable?: string;
}

export type SyncCliShimResult =
  | { status: 'written'; path: string; entryPath: string }
  | {
      status: 'skipped';
      reason:
        'unsupported-platform' | 'already-at-shim-path' | 'missing-entry' | 'unmanaged-existing';
    };

export type RemoveCliShimResult =
  | { status: 'removed'; path: string }
  | { status: 'skipped'; reason: 'unsupported-platform' | 'not-found' | 'unmanaged-existing' };

function resolveHomeDir(options: CliShimOptions): string {
  return options.homeDir ?? options.env?.HOME ?? os.homedir();
}

export function userBinDirectory(options: CliShimOptions = {}): string | null {
  const platform = options.platform ?? process.platform;
  if (platform === 'win32') return null;
  const home = resolveHomeDir(options);
  return home ? path.posix.join(home, '.local', 'bin') : null;
}

export function cliShimPath(options: CliShimOptions = {}): string | null {
  const binDir = userBinDirectory(options);
  return binDir ? path.posix.join(binDir, 'mearl') : null;
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function resolveClientEntryPath(packageRoot: string): string | null {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'),
    ) as { bin?: unknown };
    let relativeBin: string | undefined;
    if (typeof manifest.bin === 'string') {
      relativeBin = manifest.bin;
    } else if (manifest.bin && typeof manifest.bin === 'object') {
      const mearlBin = (manifest.bin as Record<string, unknown>).mearl;
      if (typeof mearlBin === 'string') relativeBin = mearlBin;
    }
    if (!relativeBin) return null;
    const resolvedRoot = path.resolve(packageRoot);
    const entryPath = path.resolve(resolvedRoot, relativeBin);
    const rel = path.relative(resolvedRoot, entryPath);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const stat = fs.statSync(entryPath);
    return stat.isFile() ? entryPath : null;
  } catch {
    return null;
  }
}

function isManagedShimFile(filePath: string): 'missing' | 'managed' | 'unmanaged' {
  const stat = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat) return 'missing';
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16_384) return 'unmanaged';
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return content.includes(MANAGED_CLI_SHIM_MARKER) ? 'managed' : 'unmanaged';
  } catch {
    return 'unmanaged';
  }
}

function renderCliShim(nodeExecutable: string, entryPath: string): string {
  return [
    '#!/bin/sh',
    `${MANAGED_CLI_SHIM_MARKER} (do not edit)`,
    `MEARL_NODE=${shellSingleQuote(nodeExecutable)}`,
    `MEARL_ENTRY=${shellSingleQuote(entryPath)}`,
    'if [ ! -f "$MEARL_ENTRY" ]; then',
    '  echo "mearl: CLI entry not found at $MEARL_ENTRY. Reinstall with @mearl/setup." >&2',
    '  exit 127',
    'fi',
    'if [ -x "$MEARL_NODE" ]; then',
    '  exec "$MEARL_NODE" "$MEARL_ENTRY" "$@"',
    'fi',
    'exec node "$MEARL_ENTRY" "$@"',
    '',
  ].join('\n');
}

/**
 * Maintains a stable `~/.local/bin/mearl` wrapper on POSIX hosts so `mearl`
 * remains invocable across nvm version switches and non-interactive shells.
 */
export function syncCliShim(options: SyncCliShimOptions): SyncCliShimResult {
  const shimPath = cliShimPath(options);
  if (!shimPath) return { status: 'skipped', reason: 'unsupported-platform' };

  if (options.executable && path.resolve(options.executable) === path.resolve(shimPath)) {
    // Only skip if the existing file is unmanaged; a managed shim should still be refreshed.
    if (isManagedShimFile(shimPath) === 'unmanaged') {
      return { status: 'skipped', reason: 'already-at-shim-path' };
    }
  }

  const entryPath = resolveClientEntryPath(options.packageRoot);
  if (!entryPath) return { status: 'skipped', reason: 'missing-entry' };

  const existing = isManagedShimFile(shimPath);
  if (existing === 'unmanaged') {
    return { status: 'skipped', reason: 'unmanaged-existing' };
  }

  const nodeExecutable = options.nodeExecutable ?? process.execPath;
  fs.mkdirSync(path.dirname(shimPath), { recursive: true });
  fs.writeFileSync(shimPath, renderCliShim(nodeExecutable, entryPath), { mode: 0o755 });
  fs.chmodSync(shimPath, 0o755);
  return { status: 'written', path: shimPath, entryPath };
}

export function removeCliShim(options: CliShimOptions = {}): RemoveCliShimResult {
  const shimPath = cliShimPath(options);
  if (!shimPath) return { status: 'skipped', reason: 'unsupported-platform' };

  const existing = isManagedShimFile(shimPath);
  if (existing === 'missing') return { status: 'skipped', reason: 'not-found' };
  if (existing === 'unmanaged') return { status: 'skipped', reason: 'unmanaged-existing' };

  fs.rmSync(shimPath, { force: true });
  return { status: 'removed', path: shimPath };
}

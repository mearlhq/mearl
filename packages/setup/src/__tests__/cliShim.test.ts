import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MANAGED_CLI_SHIM_MARKER, cliShimPath, removeCliShim, syncCliShim } from '../cliShim.js';
import { detectCliPackage } from '../packageManager.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createFakeClientPackage(root: string): { packageRoot: string; entryPath: string } {
  const packageRoot = join(root, 'lib', 'node_modules', '@mearl', 'client');
  const distDir = join(packageRoot, 'dist');
  const entryPath = join(distDir, 'cli.js');
  mkdirSync(distDir, { recursive: true });
  writeFileSync(
    join(packageRoot, 'package.json'),
    JSON.stringify({ name: '@mearl/client', bin: { mearl: './dist/cli.js' } }),
  );
  writeFileSync(
    entryPath,
    'console.log(JSON.stringify({ argv: process.argv.slice(2), execPath: process.execPath }));\n',
  );
  return { packageRoot, entryPath };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('cliShim', () => {
  it('writes an executable managed shim, runs with pinned node, and cleans up on removal', () => {
    if (process.platform === 'win32') return;

    const homeDir = createTempDir('mearl-shim-home-');
    const prefixDir = createTempDir('mearl-shim prefix-');
    const { packageRoot, entryPath } = createFakeClientPackage(prefixDir);

    const synced = syncCliShim({
      packageRoot,
      homeDir,
      nodeExecutable: process.execPath,
      platform: 'linux',
    });
    expect(synced).toEqual({
      status: 'written',
      path: join(homeDir, '.local', 'bin', 'mearl'),
      entryPath,
    });

    const shim = cliShimPath({ homeDir, platform: 'linux' })!;
    expect(readFileSync(shim, 'utf8')).toContain(MANAGED_CLI_SHIM_MARKER);

    const output = execFileSync(shim, ['--version', 'hello world'], {
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin' },
    });
    expect(JSON.parse(output)).toEqual({
      argv: ['--version', 'hello world'],
      execPath: process.execPath,
    });

    // detectCliPackage resolves the real packageRoot even when only ~/.local/bin is on PATH.
    const detected = detectCliPackage('@mearl/client', ['mearl'], {
      env: { PATH: join(homeDir, '.local', 'bin') },
      platform: 'linux',
      processExecPath: '/nonexistent/bin/node',
    });
    expect(detected).toEqual({
      packageName: '@mearl/client',
      packageRoot,
      executable: shim,
    });

    expect(removeCliShim({ homeDir, platform: 'linux' })).toEqual({
      status: 'removed',
      path: shim,
    });
    expect(removeCliShim({ homeDir, platform: 'linux' })).toEqual({
      status: 'skipped',
      reason: 'not-found',
    });
  });

  it('falls back to PATH node when pinned node no longer exists and reports missing entry cleanly', () => {
    if (process.platform === 'win32') return;

    const homeDir = createTempDir('mearl-shim-fallback-');
    const prefixDir = createTempDir('mearl-shim-pkg-');
    const { packageRoot, entryPath } = createFakeClientPackage(prefixDir);

    const synced = syncCliShim({
      packageRoot,
      homeDir,
      nodeExecutable: '/nonexistent/old-node/bin/node',
      platform: 'linux',
    });
    expect(synced.status).toBe('written');
    const shim = (synced as Extract<typeof synced, { status: 'written' }>).path;

    const nodeDir = join(process.execPath, '..');
    const output = execFileSync(shim, ['check'], {
      encoding: 'utf8',
      env: { PATH: `${nodeDir}:/usr/bin:/bin` },
    });
    expect(JSON.parse(output).argv).toEqual(['check']);

    rmSync(entryPath);
    let failed: { status?: number; stderr?: string } | undefined;
    try {
      execFileSync(shim, ['check'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      failed = error as { status?: number; stderr?: string };
    }
    expect(failed?.status).toBe(127);
    expect(failed?.stderr).toContain('CLI entry not found');
  });

  it('never overwrites or removes unmanaged files or symlinks', () => {
    if (process.platform === 'win32') return;

    const homeDir = createTempDir('mearl-shim-unmanaged-');
    const prefixDir = createTempDir('mearl-shim-pkg2-');
    const { packageRoot } = createFakeClientPackage(prefixDir);
    const binDir = join(homeDir, '.local', 'bin');
    const shim = join(binDir, 'mearl');
    mkdirSync(binDir, { recursive: true });

    writeFileSync(shim, '#!/bin/sh\necho custom\n', { mode: 0o755 });
    expect(syncCliShim({ packageRoot, homeDir, platform: 'linux' })).toEqual({
      status: 'skipped',
      reason: 'unmanaged-existing',
    });
    expect(removeCliShim({ homeDir, platform: 'linux' })).toEqual({
      status: 'skipped',
      reason: 'unmanaged-existing',
    });
    expect(readFileSync(shim, 'utf8')).toContain('echo custom');

    rmSync(shim);
    symlinkSync('/bin/sh', shim);
    expect(syncCliShim({ packageRoot, homeDir, platform: 'linux' })).toEqual({
      status: 'skipped',
      reason: 'unmanaged-existing',
    });
    expect(removeCliShim({ homeDir, platform: 'linux' })).toEqual({
      status: 'skipped',
      reason: 'unmanaged-existing',
    });
  });

  it('skips on win32', () => {
    expect(
      syncCliShim({
        packageRoot: 'C:\\tools\\@mearl\\client',
        homeDir: 'C:\\Users\\alice',
        platform: 'win32',
      }),
    ).toEqual({ status: 'skipped', reason: 'unsupported-platform' });
    expect(removeCliShim({ homeDir: 'C:\\Users\\alice', platform: 'win32' })).toEqual({
      status: 'skipped',
      reason: 'unsupported-platform',
    });
  });
});

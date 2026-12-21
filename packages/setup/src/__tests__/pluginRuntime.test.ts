import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  detectCliPackage,
  detectGlobalPackage,
  resolveInvokingPackageManager,
} from '../packageManager.js';
import { ensurePluginRuntime, PLUGIN_RUNTIME_VERSION } from '../pluginRuntime.js';
import { OFFICIAL_NPM_REGISTRY } from '../npmRegistry.js';
import type { CommandRunner } from '@mearl/daemon-core';
import { readNativeHostRegistration } from '@mearl/client/native-host';

vi.mock('../packageManager.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../packageManager.js')>()),
  detectCliPackage: vi.fn(),
  detectGlobalPackage: vi.fn(),
  resolveInvokingPackageManager: vi.fn(),
}));
vi.mock('@mearl/client/native-host', async importOriginal => ({
  ...(await importOriginal<typeof import('@mearl/client/native-host')>()),
  readNativeHostRegistration: vi.fn(),
}));
let directory: string;
const installed = new Map<string, NonNullable<ReturnType<typeof detectCliPackage>>>();

function putPackage(name: string, version = PLUGIN_RUNTIME_VERSION, supportsPlugins = true) {
  const packageName = `@mearl/${name}`;
  const packageRoot = join(directory, name);
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(
    join(packageRoot, 'package.json'),
    JSON.stringify({
      name: packageName,
      version,
      ...(supportsPlugins ? { exports: { './plugin': { import: './plugin.js' } } } : {}),
    }),
  );
  writeFileSync(join(packageRoot, 'plugin.js'), '');
  installed.set(packageName, {
    packageName,
    packageRoot,
    executable: join(directory, name === 'client' ? 'mearl' : 'mearl-native-host'),
  });
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'mearl-plugin-runtime-'));
  installed.clear();
  vi.mocked(detectCliPackage).mockImplementation(name => installed.get(name) ?? null);
  vi.mocked(detectGlobalPackage).mockReturnValue(null);
  vi.mocked(resolveInvokingPackageManager).mockReturnValue({ manager: 'npm', command: 'npm' });
  vi.mocked(readNativeHostRegistration).mockReset().mockReturnValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  putPackage('client');
  putPackage('native-host');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

it('keeps current and newer development links and initializes their skills host', async () => {
  const runner = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '' });
  await ensurePluginRuntime(runner);
  putPackage('client', '999.0.0');
  putPackage('native-host', '999.0.0-beta.1');
  await ensurePluginRuntime(runner);
  expect(runner.mock.calls).toEqual([
    [join(directory, 'mearl-native-host'), ['--init', '--mode', 'skills'], expect.any(Object)],
    [join(directory, 'mearl-native-host'), ['--init', '--mode', 'skills'], expect.any(Object)],
  ]);
});

it('updates only an old native host with its package manager, verifies it, then initializes skills mode', async () => {
  putPackage('native-host', '1.0.0');
  vi.mocked(detectGlobalPackage).mockReturnValue({
    ...installed.get('@mearl/native-host')!,
    manager: 'pnpm',
    command: '/tools/pnpm',
  });
  const runner = vi.fn(async () => {
    putPackage('native-host');
    return { code: 0, stdout: '', stderr: '' };
  });
  await ensurePluginRuntime(runner);
  expect(runner.mock.calls).toEqual([
    [
      '/tools/pnpm',
      ['add', '-g', `@mearl/native-host@${PLUGIN_RUNTIME_VERSION}`],
      expect.any(Object),
    ],
    [join(directory, 'mearl-native-host'), ['--init', '--mode', 'skills'], expect.any(Object)],
  ]);
});

it('refreshes both registrations owned by an older host reached through a global wrapper', async () => {
  putPackage('native-host', '1.0.0');
  const previous = installed.get('@mearl/native-host')!;
  const oldEntry = join(previous.packageRoot, 'dist', 'index.js');
  mkdirSync(join(previous.packageRoot, 'dist'));
  writeFileSync(oldEntry, '');
  const linkedRoot = join(directory, 'native-host-link');
  symlinkSync(previous.packageRoot, linkedRoot, 'junction');
  installed.set('@mearl/native-host', { ...previous, packageRoot: linkedRoot });
  vi.mocked(readNativeHostRegistration).mockImplementation(mode => ({
    hostPath: oldEntry,
    extensionId: mode === 'skills' ? 'a'.repeat(32) : 'b'.repeat(32),
  }));
  const runner = vi.fn<CommandRunner>(async (_command, args) => {
    if (args[0] === 'install') {
      rmSync(linkedRoot, { recursive: true });
      rmSync(previous.packageRoot, { recursive: true });
      putPackage('native-host');
    }
    return { code: 0, stdout: '', stderr: '' };
  });
  await ensurePluginRuntime(runner);
  expect(runner.mock.calls.map(([, args]) => args)).toEqual([
    ['install', '-g', `@mearl/native-host@${PLUGIN_RUNTIME_VERSION}`],
    ['--init', '--mode', 'skills', '--extension-id', 'a'.repeat(32)],
    ['--init', '--mode', 'mcp', '--extension-id', 'b'.repeat(32)],
  ]);
});

it('installs missing components at the setup version and does not resolve latest remotely', async () => {
  installed.clear();
  const runner = vi.fn<CommandRunner>(async (_command, args) => {
    if (args[0] === 'install')
      putPackage(args[2].startsWith('@mearl/client@') ? 'client' : 'native-host');
    return { code: 0, stdout: '', stderr: '' };
  });
  await ensurePluginRuntime(runner);
  expect(runner.mock.calls.map(([, args]) => args)).toEqual([
    ['install', '-g', `@mearl/client@${PLUGIN_RUNTIME_VERSION}`],
    ['install', '-g', `@mearl/native-host@${PLUGIN_RUNTIME_VERSION}`],
    ['--init', '--mode', 'skills'],
  ]);
  for (const [, , options] of runner.mock.calls.slice(0, 2)) {
    expect(options?.env?.npm_config_registry).toBe(OFFICIAL_NPM_REGISTRY);
  }
});

it('repairs a current client without the plugin export', async () => {
  putPackage('client', PLUGIN_RUNTIME_VERSION, false);
  const runner = vi.fn(async () => {
    putPackage('client');
    return { code: 0, stdout: '', stderr: '' };
  });
  await ensurePluginRuntime(runner);
  expect(runner.mock.calls.map(([, args]) => args)).toEqual([
    ['install', '-g', `@mearl/client@${PLUGIN_RUNTIME_VERSION}`],
    ['--init', '--mode', 'skills'],
  ]);
});

it('does not downgrade a newer incompatible client', async () => {
  putPackage('client', '999.0.0', false);
  const runner = vi.fn();
  await expect(ensurePluginRuntime(runner)).rejects.toThrow('missing the plugin entry');
  expect(runner).not.toHaveBeenCalled();
});

it('reports failed updates and a stale PATH after a successful installer exit', async () => {
  putPackage('client', '1.0.0');
  await expect(ensurePluginRuntime(vi.fn().mockResolvedValue({ code: 3 }))).rejects.toThrow(
    'failed to install',
  );
  await expect(ensurePluginRuntime(vi.fn().mockResolvedValue({ code: 0 }))).rejects.toThrow('PATH');
});

it('reports a native-host initialization failure', async () => {
  putPackage('native-host', '1.0.0');
  const runner = vi.fn(async (_command: string, args: string[]) => {
    putPackage('native-host');
    return { code: args[0] === '--init' ? 1 : 0, stdout: '', stderr: '' };
  });
  await expect(ensurePluginRuntime(runner)).rejects.toThrow('failed to initialize');
});

it('falls back to the package manager global bin directory when it is not on PATH', async () => {
  installed.clear();
  const localBin = join(directory, 'local-bin');
  vi.mocked(detectCliPackage).mockImplementation((name, _bins, options) => {
    if (!options?.env?.PATH?.includes(localBin)) return null;
    return installed.get(name) ?? null;
  });
  vi.mocked(resolveInvokingPackageManager).mockReturnValue({ manager: 'pnpm', command: 'pnpm' });
  const runner = vi.fn<CommandRunner>(async (_command, args) => {
    if (args[0] === 'add') {
      putPackage(args[2].startsWith('@mearl/client@') ? 'client' : 'native-host');
      return { code: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'bin' && args[1] === '-g') {
      return { code: 0, stdout: `${localBin}\n`, stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  });

  await ensurePluginRuntime(runner);
  expect(console.error).toHaveBeenCalledWith(
    expect.stringContaining(`Note: ${localBin} is not in your PATH.`),
  );
  expect(runner).toHaveBeenCalledWith(
    join(directory, 'mearl-native-host'),
    ['--init', '--mode', 'skills'],
    expect.any(Object),
  );
});

it('includes the missing global bin directory in the error when runtime stays unavailable', async () => {
  installed.clear();
  const localBin = join(directory, 'missing-bin');
  vi.mocked(resolveInvokingPackageManager).mockReturnValue({ manager: 'pnpm', command: 'pnpm' });
  const runner = vi.fn<CommandRunner>(async (_command, args) => {
    if (args[0] === 'bin' && args[1] === '-g') {
      return { code: 0, stdout: `${localBin}\n`, stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  });

  await expect(ensurePluginRuntime(runner)).rejects.toThrow(
    `global binaries are in "${localBin}", which is not in your PATH`,
  );
});

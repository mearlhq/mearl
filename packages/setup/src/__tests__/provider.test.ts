import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isAlive, type CommandRunner } from '@mearl/daemon-core';
import { MEARL_PROVIDER_PROTOCOL_VERSION } from '@mearl/provider';
import * as providerHost from '@mearl/provider/host';
import {
  installProviderPackage,
  parseProviderPackageSpec,
  uninstallProviderPackage,
  updateInstalledProviderPackages,
  updateProviderPackage,
} from '../provider.js';
import { OFFICIAL_NPM_REGISTRY } from '../npmRegistry.js';

const manifest = {
  providerId: 'example-device',
  name: 'Example Device Provider',
  version: '0.2.0',
  protocolVersion: 1,
  browserType: { name: 'Real device', parameters: [] },
  packageName: '@example/mearl-provider-device',
  packageRoot: '/global/node_modules/@example/mearl-provider-device',
  entryPath: '/global/node_modules/@example/mearl-provider-device/dist/runtime.js',
};

describe('Provider package setup', () => {
  it('stops an installed package before replacing its files and keeps failures before the package command', async () => {
    const runCommand = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '' });
    const stopProvider = vi.fn(async () => {
      throw new Error('provider is busy');
    });
    await expect(
      installProviderPackage(manifest.packageName, {
        listProviders: () => [manifest],
        stopProvider,
        runCommand,
        resolveInvokingManager: () => ({ manager: 'npm', command: '/tools/npm' }),
      }),
    ).rejects.toThrow('provider is busy');
    expect(stopProvider).toHaveBeenCalledExactlyOnceWith(manifest.providerId);
    expect(runCommand).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    ['@mearl/provider-example', OFFICIAL_NPM_REGISTRY],
    ['@third-party/provider', 'https://private.example/'],
  ])('selects the download source for %s', async (packageName, registry) => {
    vi.stubEnv('npm_config_registry', 'https://private.example/');
    const runCommand = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '' });
    await installProviderPackage(packageName, {
      existsSync: () => true,
      registerPackage: () => ({ ...manifest, packageName }),
      resolveInvokingManager: () => ({ manager: 'npm', command: '/tools/npm' }),
      resolvePackageRoot: async () => manifest.packageRoot,
      runCommand,
    });
    expect(runCommand).toHaveBeenCalledWith(
      '/tools/npm',
      ['install', '-g', `${packageName}@latest`],
      expect.objectContaining({ env: expect.objectContaining({ npm_config_registry: registry }) }),
    );
  });

  it('parses scoped package versions without confusing the scope separator', () => {
    expect(parseProviderPackageSpec('@example/mearl-provider-device@next')).toEqual({
      packageName: '@example/mearl-provider-device',
      target: 'next',
    });
    expect(parseProviderPackageSpec('mearl-provider-device')).toEqual({
      packageName: 'mearl-provider-device',
      target: 'latest',
    });
    expect(() => parseProviderPackageSpec('../local-provider')).toThrow('npm package name');
  });

  it('installs globally, resolves the package root, and registers package metadata', async () => {
    vi.stubEnv('npm_config_registry', 'https://registry.example.com/');
    const runCommand = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '' });
    const registerPackage = vi.fn(() => manifest);

    await expect(
      installProviderPackage('@example/mearl-provider-device@next', {
        existsSync: () => true,
        registerPackage,
        resolveInvokingManager: () => ({ manager: 'npm', command: '/tools/npm' }),
        resolvePackageRoot: async () => manifest.packageRoot,
        runCommand,
      }),
    ).resolves.toEqual({ manifest, manager: 'npm' });

    expect(runCommand).toHaveBeenCalledWith(
      '/tools/npm',
      ['install', '-g', '@example/mearl-provider-device@next'],
      expect.objectContaining({
        env: expect.objectContaining({ npm_config_registry: 'https://registry.example.com/' }),
        tee: true,
      }),
    );
    expect(registerPackage).toHaveBeenCalledExactlyOnceWith(manifest.packageRoot);
  });

  it('updates the registered package with its original package manager', async () => {
    vi.stubEnv('npm_config_registry', 'https://registry.example.com/');
    const runCommand = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '' });
    const stopProvider = vi.fn();
    const registerPackage = vi.fn(() => ({ ...manifest, version: '0.3.0' }));

    await updateProviderPackage('example-device', {
      listProviders: () => [manifest],
      registerPackage,
      resolvePackageManager: () => ({ manager: 'pnpm', command: '/tools/pnpm' }),
      runCommand,
      stopProvider,
    });

    expect(stopProvider).toHaveBeenCalledExactlyOnceWith('example-device');
    expect(runCommand).toHaveBeenCalledWith(
      '/tools/pnpm',
      ['add', '-g', '@example/mearl-provider-device@latest'],
      expect.objectContaining({
        env: expect.objectContaining({ npm_config_registry: 'https://registry.example.com/' }),
        tee: true,
      }),
    );
    expect(registerPackage).toHaveBeenCalledExactlyOnceWith(manifest.packageRoot);
  });

  it('reuses each published registry and installs only newer global Provider versions', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mearl-provider-update-'));
    try {
      const providers = [
        'device',
        'current',
        'offline',
        'workspace',
        'incompatible',
        'interrupted',
      ].map(id => {
        const packageName = `@example/provider-${id}`;
        const packageRoot = join(
          id === 'workspace' ? join(directory, 'development') : directory,
          'lib',
          'node_modules',
          packageName,
        );
        const protocolVersion =
          id === 'device' ? MEARL_PROVIDER_PROTOCOL_VERSION - 1 : MEARL_PROVIDER_PROTOCOL_VERSION;
        mkdirSync(packageRoot, { recursive: true });
        writeFileSync(join(packageRoot, 'runtime.js'), '');
        writeFileSync(
          join(packageRoot, 'package.json'),
          JSON.stringify({
            name: packageName,
            version: id === 'interrupted' ? '0.3.0' : manifest.version,
            publishConfig: { registry: 'https://packages.example.com/' },
            mearl: {
              provider: {
                providerId: id,
                protocolVersion,
                entry: 'runtime.js',
              },
            },
          }),
        );
        const registeredRoot = join(directory, 'lib', 'node_modules', packageName);
        if (registeredRoot !== packageRoot) {
          mkdirSync(dirname(registeredRoot), { recursive: true });
          symlinkSync(packageRoot, registeredRoot, 'junction');
        }
        return {
          ...manifest,
          providerId: id,
          protocolVersion,
          browserType: {
            name: 'Example Device',
            inputSchema: { type: 'object' as const, properties: {} },
          },
          packageName,
          packageRoot: registeredRoot,
          entryPath: join(registeredRoot, 'runtime.js'),
        };
      });
      const resolvePackageManager = () => ({ manager: 'npm' as const, command: '/tools/npm' });
      const runCommand = vi.fn<CommandRunner>(async (_command, args, options) => {
        expect(options?.env?.npm_config_prefix).toBe(realpathSync(directory));
        if (args[0] === 'config') return { code: 0, stdout: OFFICIAL_NPM_REGISTRY, stderr: '' };
        expect(options?.env?.npm_config_registry).toBe('https://packages.example.com/');
        if (args[0] === 'view') {
          if (args[1]?.includes('offline')) return { code: 1, stdout: '', stderr: 'offline' };
          const latest = args[1]?.includes('current') ? '0.1.5' : '0.3.0';
          const provider = providers.find(item => args[1] === `${item.packageName}@latest`)!;
          return {
            code: 0,
            stdout: JSON.stringify({
              version: latest,
              'mearl.provider.providerId': provider.providerId,
              'mearl.provider.protocolVersion':
                provider.providerId === 'incompatible'
                  ? MEARL_PROVIDER_PROTOCOL_VERSION + 1
                  : MEARL_PROVIDER_PROTOCOL_VERSION,
            }),
            stderr: '',
          };
        }
        expect(args).toEqual(['install', '-g', '@example/provider-device@0.3.0']);
        expect(options?.capture).toBe(true);
        expect(options?.tee).toBeFalsy();
        return { code: 0, stdout: 'changed 6 packages in 2s', stderr: '' };
      });
      const install = providers[0]!;
      const mirrorLookup = vi.fn<CommandRunner>().mockResolvedValue({
        code: 0,
        stdout: JSON.stringify({
          version: '0.2.1',
          'mearl.provider.providerId': install.providerId,
          'mearl.provider.protocolVersion': MEARL_PROVIDER_PROTOCOL_VERSION,
        }),
        stderr: '',
      });
      await expect(
        providerHost.checkProviderPackageUpdate(install, {
          env: { NPM_CONFIG_REGISTRY: 'https://mirror.example.com/' },
          installation: { manager: 'npm', command: '/tools/npm' },
          runCommand: mirrorLookup,
        }),
      ).resolves.toEqual({ installed: '0.2.0', latest: '0.2.1', status: 'available' });
      expect(mirrorLookup).toHaveBeenCalledWith(
        '/tools/npm',
        expect.any(Array),
        expect.objectContaining({
          env: expect.objectContaining({ npm_config_registry: 'https://mirror.example.com/' }),
        }),
      );
      const metadata = {
        version: '0.2.1',
        mearl: {
          provider: {
            providerId: install.providerId,
            protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
          },
        },
      };
      for (const [manager, command] of [
        ['pnpm', ['view']],
        ['yarn', ['info']],
        ['bun', ['pm', 'view']],
      ] as const) {
        const globalConfig = join(directory, 'pnpm-global-rc');
        const scopedRegistry = 'https://pnpm-scope.example.com/';
        const lookup = vi.fn<CommandRunner>(async (_command, args) => ({
          code: 0,
          stdout:
            args[0] === 'config'
              ? ((
                  {
                    globalconfig: globalConfig,
                    registry: 'https://pnpm.example.com/',
                    '@example:registry': scopedRegistry,
                  } as Record<string, string>
                )[args[2]!] ?? '')
              : JSON.stringify(manager === 'yarn' ? { type: 'inspect', data: metadata } : metadata),
          stderr: '',
        }));
        await expect(
          providerHost.checkProviderPackageUpdate(install, {
            env: manager === 'pnpm' ? {} : { NPM_CONFIG_REGISTRY: 'https://mirror.example.com/' },
            installation: { manager, command: `/tools/${manager}` },
            runCommand: lookup,
          }),
        ).resolves.toEqual({ installed: '0.2.0', latest: '0.2.1', status: 'available' });
        const query = lookup.mock.calls.at(-1)!;
        expect(query[0]).toBe(`/tools/${manager}`);
        expect(query[1].slice(0, command.length)).toEqual(command);
        if (manager === 'yarn') expect(query[1]).toEqual(['info', install.packageName, '--json']);
        if (manager === 'pnpm') {
          expect(query[2]?.env).toMatchObject({
            npm_config_globalconfig: globalConfig,
            npm_config_registry: 'https://pnpm.example.com/',
            'npm_config_@example:registry': scopedRegistry,
          });
        }
      }
      const stopProvider = vi.fn();
      const registerPackage = vi.fn((packageRoot: string) => ({
        ...providers.find(provider => provider.packageRoot === packageRoot)!,
        version: '0.3.0',
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
      }));
      const writeLine = vi.fn();
      await expect(
        updateInstalledProviderPackages({
          env: { PATH: process.env.PATH, MEARL_CAPABILITY_DIR: join(directory, 'preset') },
          listProviders: () => providers,
          resolvePackageManager,
          resolvePackageRoot: async (_installation, packageName) =>
            providers.find(provider => provider.packageName === packageName)!.packageRoot,
          runCommand,
          stopProvider,
          registerPackage,
          writeLine,
        }),
      ).resolves.toBe(true);
      expect(stopProvider).toHaveBeenCalledExactlyOnceWith('device');
      expect(registerPackage).toHaveBeenCalledTimes(2);
      expect(registerPackage).toHaveBeenCalledWith(install.packageRoot);
      expect(registerPackage).toHaveBeenCalledWith(providers.at(-1)!.packageRoot);
      expect(runCommand.mock.calls.filter(([, args]) => args[0] === 'install')).toHaveLength(1);
      expect(writeLine).toHaveBeenCalledWith(expect.stringContaining('device — 0.2.0 → 0.3.0'));
      expect(writeLine).toHaveBeenCalledWith(
        expect.stringContaining('interrupted — refreshed registration for 0.3.0'),
      );
      expect(writeLine).toHaveBeenCalledWith(
        expect.stringContaining('offline — skipped (latest version unavailable)'),
      );
      expect(writeLine).toHaveBeenCalledWith(
        expect.stringContaining('workspace — skipped (linked package)'),
      );
      expect(writeLine).not.toHaveBeenCalledWith(expect.stringContaining('changed 6 packages'));
      expect(writeLine).toHaveBeenCalledWith(
        expect.stringContaining(
          'incompatible — skipped (release 0.3.0 does not declare the matching Provider ID and protocol)',
        ),
      );
      writeLine.mockClear();
      registerPackage.mockClear();
      await expect(
        updateInstalledProviderPackages({
          env: { PATH: process.env.PATH, MEARL_CAPABILITY_DIR: join(directory, 'preset') },
          listProviders: () => [install],
          resolvePackageManager,
          resolvePackageRoot: async () => install.packageRoot,
          runCommand: (command, args, options) =>
            args[0] === 'install'
              ? Promise.resolve({ code: 1, stdout: 'install failed', stderr: 'permission denied' })
              : runCommand(command, args, options),
          stopProvider,
          registerPackage,
          writeLine,
        }),
      ).resolves.toBe(false);
      expect(writeLine).toHaveBeenCalledWith('install failed');
      expect(writeLine).toHaveBeenCalledWith('permission denied');
      expect(registerPackage).not.toHaveBeenCalled();
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it('serializes package writes while a standalone Provider update is stopping', async () => {
    const runCommand = vi
      .fn<CommandRunner>()
      .mockResolvedValue({ code: 0, stdout: '', stderr: '' });
    let entered!: () => void;
    let resume!: () => void;
    const stopping = new Promise<void>(resolve => {
      entered = resolve;
    });
    const paused = new Promise<void>(resolve => {
      resume = resolve;
    });
    const update = updateProviderPackage(manifest.providerId, {
      listProviders: () => [manifest],
      resolvePackageManager: () => ({ manager: 'npm', command: '/tools/npm' }),
      stopProvider: async () => {
        entered();
        await paused;
      },
      runCommand,
      registerPackage: () => manifest,
    });
    try {
      await Promise.race([stopping, update]);
      await expect(
        uninstallProviderPackage(manifest.providerId, {
          listProviders: () => [manifest],
          runCommand,
        }),
      ).rejects.toThrow('PRESET_INSTALL_BUSY');
      expect(runCommand).not.toHaveBeenCalled();
    } finally {
      resume();
      await update;
    }
  });

  it.each(['installed', 'linked', 'missing'])(
    'uninstalls an %s npm Provider from its registered prefix after switching environments',
    async layout => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'mearl-provider-remove-')));
      try {
        const prefix = join(directory, 'original');
        const packageRoot = join(
          prefix,
          process.platform === 'win32' ? '' : 'lib',
          'node_modules',
          manifest.packageName,
        );
        mkdirSync(dirname(packageRoot), { recursive: true });
        if (layout === 'installed') mkdirSync(packageRoot);
        if (layout === 'linked') {
          const target = join(
            directory,
            'development',
            process.platform === 'win32' ? '' : 'lib',
            'node_modules',
            manifest.packageName,
          );
          mkdirSync(target, { recursive: true });
          symlinkSync(target, packageRoot, 'junction');
        }
        const other = join(directory, 'other');
        const env = { npm_config_prefix: other, NPM_CONFIG_PREFIX: other };
        const runCommand = vi
          .fn<CommandRunner>()
          .mockResolvedValue({ code: 0, stdout: '', stderr: '' });
        const removeProviderSkill = vi.fn();
        await uninstallProviderPackage(manifest.providerId, {
          env,
          listProviders: () => [{ ...manifest, packageRoot }],
          runCommand,
          stopProvider: vi.fn(),
          unregisterProvider: vi.fn(),
          removeProviderSkill,
        });
        expect(runCommand).toHaveBeenCalledWith(
          expect.any(String),
          ['uninstall', '-g', manifest.packageName],
          expect.objectContaining({
            env: expect.objectContaining({ npm_config_prefix: prefix, NPM_CONFIG_PREFIX: prefix }),
          }),
        );
        expect(removeProviderSkill.mock.calls[0][1].env.npm_config_prefix).toBe(other);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it('uses the registered Windows npm prefix independently of APPDATA and the current prefix', () => {
    const env = { APPDATA: 'C:/Users/demo/AppData/Roaming', npm_config_prefix: 'C:/tools/other' };
    const prefixFor = (packageRoot: string, packageName = manifest.packageName) =>
      providerHost.providerNpmPrefix({ ...manifest, packageName, packageRoot }, env, 'win32');
    expect(prefixFor('D:/tools/node-a/node_modules/@example/mearl-provider-device')).toBe(
      'D:\\tools\\node-a',
    );
    expect(prefixFor('C:/custom/lib/node_modules/device', 'device')).toBe('C:\\custom\\lib');
    expect(prefixFor('C:/custom/node_modules/@example/other')).toBeUndefined();
  });

  it('removes registration only after the package manager succeeds', async () => {
    const unregisterProvider = vi.fn();
    const failedRunner = vi.fn().mockResolvedValue({ code: 1, stdout: '', stderr: 'failed' });
    const dependencies = {
      listProviders: () => [manifest],
      resolvePackageManager: () => ({ manager: 'npm' as const, command: '/tools/npm' }),
      runCommand: failedRunner,
      stopProvider: vi.fn(),
      unregisterProvider,
    };

    await expect(uninstallProviderPackage('example-device', dependencies)).rejects.toThrow(
      '@example/mearl-provider-device uninstall failed',
    );
    expect(unregisterProvider).not.toHaveBeenCalled();

    failedRunner.mockResolvedValueOnce({ code: 0, stdout: '', stderr: '' });
    await expect(uninstallProviderPackage('example-device', dependencies)).resolves.toEqual({
      manifest,
      manager: 'npm',
    });
    expect(unregisterProvider).toHaveBeenCalledExactlyOnceWith('example-device');
  });

  it('waits for Provider shutdown before removing package code and preserves registration on stop failure', async () => {
    const runCommand = vi.fn().mockResolvedValue({ code: 0 });
    const unregisterProvider = vi.fn();
    let stopped = false;
    const deps = {
      listProviders: () => [manifest],
      resolvePackageManager: () => ({ manager: 'npm' as const, command: '/tools/npm' }),
      runCommand,
      unregisterProvider,
      stopProvider: vi.fn(async () => {
        await Promise.resolve();
        stopped = true;
      }),
    };
    runCommand.mockImplementation(async () => {
      expect(stopped).toBe(true);
      return { code: 0 };
    });
    await uninstallProviderPackage('example-device', deps);
    deps.stopProvider.mockRejectedValueOnce(new Error('stop failed'));
    runCommand.mockClear();
    unregisterProvider.mockClear();
    await expect(uninstallProviderPackage('example-device', deps)).rejects.toThrow('stop failed');
    expect(runCommand).not.toHaveBeenCalled();
    expect(unregisterProvider).not.toHaveBeenCalled();
  });

  it('waits for the original process after its live record has disappeared', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 150)'], {
      stdio: 'ignore',
    });
    const exited = new Promise(resolve => child.once('exit', resolve));
    vi.spyOn(providerHost, 'readProviderStart').mockReturnValue(null);
    vi.spyOn(providerHost, 'readLiveProvider')
      .mockReturnValueOnce({ pid: child.pid } as never)
      .mockReturnValue(null);
    vi.spyOn(providerHost, 'stopProvider').mockReturnValue(true);
    const runCommand = vi.fn(async () => {
      expect(isAlive(child.pid)).toBe(false);
      return { code: 0, stdout: '', stderr: '' };
    });
    try {
      await uninstallProviderPackage('example-device', {
        listProviders: () => [manifest],
        resolvePackageManager: () => ({ manager: 'npm', command: '/tools/npm' }),
        runCommand,
        unregisterProvider: vi.fn(),
      });
      expect(runCommand).toHaveBeenCalledOnce();
    } finally {
      child.kill();
      await exited;
    }
  });

  it('retains package code and registration while a Provider is starting', async () => {
    vi.spyOn(providerHost, 'readProviderStart').mockReturnValue({ pid: process.pid } as never);
    const runCommand = vi.fn();
    const unregisterProvider = vi.fn();
    await expect(
      uninstallProviderPackage('example-device', {
        listProviders: () => [manifest],
        resolvePackageManager: () => ({ manager: 'npm', command: '/tools/npm' }),
        runCommand,
        unregisterProvider,
      }),
    ).rejects.toThrow('still starting');
    expect(runCommand).not.toHaveBeenCalled();
    expect(unregisterProvider).not.toHaveBeenCalled();
  });

  it('synchronizes and removes companion Skills across Provider install, update, and uninstall', async () => {
    const skill = {
      name: 'example-router',
      path: '/global/node_modules/@example/mearl-provider-device/skills/example-router',
    };
    const manifestWithSkill = { ...manifest, skill };
    const runCommand = vi.fn().mockResolvedValue({ code: 0, stdout: '', stderr: '' });
    const syncProviderSkill = vi
      .fn()
      .mockResolvedValueOnce({ status: 'installed', name: skill.name })
      .mockResolvedValueOnce({ status: 'updated', name: skill.name });
    const removeProviderSkill = vi.fn().mockResolvedValue({
      status: 'removed',
      name: skill.name,
    });

    await expect(
      installProviderPackage('@example/mearl-provider-device', {
        existsSync: () => true,
        registerPackage: () => manifestWithSkill,
        resolveInvokingManager: () => ({ manager: 'npm', command: '/tools/npm' }),
        resolvePackageRoot: async () => manifest.packageRoot,
        runCommand,
        skipSkill: true,
        syncProviderSkill,
      }),
    ).resolves.toEqual({
      manifest: manifestWithSkill,
      manager: 'npm',
      skill: { status: 'installed', name: skill.name },
    });
    expect(syncProviderSkill).toHaveBeenCalledWith(
      {
        providerId: manifest.providerId,
        packageName: manifest.packageName,
        nextSkill: skill,
        previousSkill: undefined,
      },
      expect.objectContaining({ skipSkill: true }),
    );

    const updatedManifest = { ...manifestWithSkill, version: '0.3.0' };
    await expect(
      updateProviderPackage('example-device', {
        listProviders: () => [manifestWithSkill],
        registerPackage: () => updatedManifest,
        resolvePackageManager: () => ({ manager: 'npm', command: '/tools/npm' }),
        runCommand,
        stopProvider: vi.fn(),
        syncProviderSkill,
      }),
    ).resolves.toEqual({
      manifest: updatedManifest,
      manager: 'npm',
      skill: { status: 'updated', name: skill.name },
    });
    expect(syncProviderSkill).toHaveBeenLastCalledWith(
      {
        providerId: manifest.providerId,
        packageName: manifest.packageName,
        nextSkill: skill,
        previousSkill: skill,
      },
      expect.objectContaining({ skipSkill: undefined }),
    );

    await expect(
      uninstallProviderPackage('example-device', {
        listProviders: () => [updatedManifest],
        resolvePackageManager: () => ({ manager: 'npm', command: '/tools/npm' }),
        runCommand,
        stopProvider: vi.fn(),
        unregisterProvider: vi.fn(),
        removeProviderSkill,
      }),
    ).resolves.toEqual({
      manifest: updatedManifest,
      manager: 'npm',
      skill: { status: 'removed', name: skill.name },
    });
    expect(removeProviderSkill).toHaveBeenCalledWith(
      updatedManifest,
      expect.objectContaining({ runCommand }),
    );
  });
});

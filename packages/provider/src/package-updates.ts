import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, win32 } from 'node:path';
import {
  findExecutable,
  npmExecEnvironment,
  prependCommandPath,
  prependNodePath,
  resolvePackageManagerInstallation,
  runCommand,
  type CommandRunner,
  type PackageManagerInstallation,
} from '@mearl/daemon-core';
import { gt, valid } from 'semver';
import { MEARL_PROVIDER_PROTOCOL_VERSION } from './protocol.js';
import type { InstalledProviderManifest } from './types.js';

const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const NPM_REGISTRY = 'https://registry.npmjs.org';

export interface ProviderPackageUpdate {
  installed: string;
  latest?: string;
  status: 'current' | 'available' | 'unavailable';
}

function readInstalledPackage(manifest: InstalledProviderManifest) {
  try {
    if (!PACKAGE_NAME.test(manifest.packageName) || !isAbsolute(manifest.packageRoot)) return;
    const file = join(manifest.packageRoot, 'package.json');
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) return;
    const data = JSON.parse(readFileSync(file, 'utf8')) as {
      name?: unknown;
      version?: unknown;
      mearl?: { provider?: { providerId?: unknown } };
      publishConfig?: { registry?: unknown };
    };
    if (
      data.name !== manifest.packageName ||
      data.mearl?.provider?.providerId !== manifest.providerId ||
      typeof data.version !== 'string' ||
      !valid(data.version)
    )
      return;
    return { version: data.version, publishRegistry: data.publishConfig?.registry };
  } catch {
    // Stale or damaged installations cannot supply trusted package metadata.
  }
}

export function installedProviderPackageVersion(
  manifest: InstalledProviderManifest,
): string | undefined {
  return readInstalledPackage(manifest)?.version;
}

export function providerNpmPrefix(
  manifest: InstalledProviderManifest,
  _env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  // npm operates on the registered entry, even if it is a link or has already disappeared.
  const path = platform === 'win32' ? win32 : posix;
  const root = path.normalize(manifest.packageRoot);
  if (!path.isAbsolute(root) || !PACKAGE_NAME.test(manifest.packageName)) return;
  const parts = manifest.packageName.split('/');
  const modules = parts.length === 2 ? path.dirname(path.dirname(root)) : path.dirname(root);
  const parent = path.dirname(modules);
  if (platform === 'win32') {
    const expected = path.join(parent, 'node_modules', ...parts);
    return root.toLowerCase() === expected.toLowerCase() ? parent : undefined;
  }
  const prefix = path.dirname(parent);
  if (root !== path.join(prefix, 'lib', 'node_modules', ...parts)) return;
  try {
    return realpathSync(prefix);
  } catch {
    return prefix;
  }
}

export function providerPackageCommandDirectory(
  manifest: InstalledProviderManifest,
  installation: PackageManagerInstallation,
): string | undefined {
  if (installation.manager !== 'yarn' && installation.manager !== 'bun') return;
  const modules = manifest.packageName.startsWith('@')
    ? dirname(dirname(manifest.packageRoot))
    : dirname(manifest.packageRoot);
  return dirname(modules);
}

/** A package may publish to a private registry even when the user has no scoped npmrc entry. */
export async function providerPackageRegistryEnvironment(
  manifest: InstalledProviderManifest,
  env: NodeJS.ProcessEnv,
  defaultRegistry?: string,
  installation?: PackageManagerInstallation,
  runner: CommandRunner = runCommand,
): Promise<NodeJS.ProcessEnv> {
  return registryEnvironment(
    manifest.packageName,
    env,
    defaultRegistry,
    readInstalledPackage(manifest)?.publishRegistry,
    installation,
    runner,
    installation && providerPackageCommandDirectory(manifest, installation),
  );
}

async function registryEnvironment(
  packageName: string,
  env: NodeJS.ProcessEnv,
  defaultRegistry: string | undefined,
  publishRegistry: unknown,
  installation: PackageManagerInstallation | undefined,
  runner: CommandRunner,
  cwd: string | undefined,
): Promise<NodeJS.ProcessEnv> {
  const readConfig = async (key: string) => {
    if (!installation) return;
    try {
      const result = await runner(
        installation.command,
        ['config', 'get', key, ...(installation.manager === 'yarn' ? [] : ['--global'])],
        { capture: true, cwd, env: prependCommandPath(installation.command, env), timeoutMs: 2500 },
      );
      if (result.code === 0) return result.stdout.trim();
    } catch {
      // The package manager may not expose optional settings.
    }
  };
  const scope = packageName.split('/')[0]!;
  const registryKey = scope.startsWith('@') ? `${scope}:registry` : undefined;
  const override =
    (scope === '@mearl' ? env.MEARL_SETUP_PUBLIC_REGISTRY : undefined) ?? env.MEARL_SETUP_REGISTRY;
  const inherited = env.npm_config_registry ?? env.NPM_CONFIG_REGISTRY;
  const inheritedOverride = inherited?.replace(/\/$/, '') === NPM_REGISTRY ? undefined : inherited;
  let pnpmRegistry: string | undefined;
  let pnpmScopedRegistry: string | undefined;
  // Older pnpm delegates view to npm, which does not read pnpm's native registry settings.
  if (installation?.manager === 'pnpm') {
    const [globalConfig, configuredRegistry, configuredScope] = await Promise.all([
      readConfig('globalconfig'),
      readConfig('registry'),
      registryKey && !override ? readConfig(registryKey) : undefined,
    ]);
    if (globalConfig && isAbsolute(globalConfig))
      env = {
        ...env,
        npm_config_globalconfig: globalConfig,
        NPM_CONFIG_GLOBALCONFIG: globalConfig,
      };
    if (
      configuredRegistry &&
      /^https?:\/\//i.test(configuredRegistry) &&
      configuredRegistry.replace(/\/$/, '') !== NPM_REGISTRY
    )
      pnpmRegistry = configuredRegistry;
    if (configuredScope && /^https?:\/\//i.test(configuredScope))
      pnpmScopedRegistry = configuredScope;
  }
  let registry = override ?? defaultRegistry ?? inheritedOverride ?? pnpmRegistry;
  if (!registry && typeof publishRegistry === 'string' && installation?.manager !== 'bun') {
    try {
      const url = new URL(publishRegistry);
      if (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.href !== `${NPM_REGISTRY}/`
      ) {
        registry = url.href;
      }
    } catch {
      // The package's publish registry is optional. npm still has its ordinary configuration.
    }
  }
  if (
    registry &&
    !override &&
    !defaultRegistry &&
    !inheritedOverride &&
    installation &&
    installation.manager !== 'pnpm'
  ) {
    const configured = (await readConfig('registry'))?.replace(/\/$/, '');
    if (
      configured &&
      /^https?:\/\//i.test(configured) &&
      configured !== NPM_REGISTRY &&
      configured !== 'https://registry.yarnpkg.com'
    )
      return env;
  }
  const scopedRegistry = override ?? pnpmScopedRegistry;
  return {
    ...env,
    ...(registry && {
      npm_config_registry: registry,
      NPM_CONFIG_REGISTRY: registry,
      BUN_CONFIG_REGISTRY: registry,
    }),
    ...(registryKey && scopedRegistry ? { [`npm_config_${registryKey}`]: scopedRegistry } : {}),
  };
}

export async function checkProviderPackageUpdate(
  manifest: InstalledProviderManifest,
  options: {
    env?: NodeJS.ProcessEnv;
    registry?: string;
    runCommand?: CommandRunner;
    installation?: PackageManagerInstallation;
  } = {},
): Promise<ProviderPackageUpdate> {
  const metadata = readInstalledPackage(manifest);
  const installed = metadata?.version ?? manifest.version;
  const unavailable = { installed, status: 'unavailable' as const };
  if (!metadata) return unavailable;
  try {
    const env = prependNodePath(npmExecEnvironment(options.env ?? process.env));
    const installation =
      options.installation ??
      resolvePackageManagerInstallation(realpathSync(manifest.packageRoot), manifest.packageName, {
        env,
      });
    const npm = installation ? undefined : findExecutable('npm', { env });
    const manager = installation ?? (npm && { manager: 'npm' as const, command: npm });
    if (!manager || manager.manager === 'volta') return unavailable;
    const prefix = manager.manager === 'npm' ? providerNpmPrefix(manifest, env) : undefined;
    const scopedEnv = prefix
      ? { ...env, npm_config_prefix: prefix, NPM_CONFIG_PREFIX: prefix }
      : env;
    const cwd = providerPackageCommandDirectory(manifest, manager);
    const runner = options.runCommand ?? runCommand;
    const queryEnv = await registryEnvironment(
      manifest.packageName,
      scopedEnv,
      options.registry,
      metadata.publishRegistry,
      manager,
      runner,
      cwd,
    );
    const spec = `${manifest.packageName}@latest`;
    const fields = ['version', 'mearl.provider.providerId', 'mearl.provider.protocolVersion'];
    const args =
      manager.manager === 'yarn'
        ? ['info', manifest.packageName, '--json']
        : manager.manager === 'bun'
          ? ['pm', 'view', spec, '--json']
          : ['view', spec, ...fields, '--global', '--json', '--fetch-retries=0'];
    const result = await runner(manager.command, args, {
      capture: true,
      cwd,
      env: prependCommandPath(manager.command, queryEnv),
      timeoutMs: 5000,
    });
    if (result.code === 0) {
      const output =
        manager.manager === 'yarn'
          ? result.stdout
              .trim()
              .split(/\r?\n/)
              .find(line => line.startsWith('{"type":"inspect"'))
          : result.stdout;
      if (!output) return unavailable;
      const payload = JSON.parse(output);
      const release =
        manager.manager === 'yarn' ? payload?.data : Array.isArray(payload) ? payload[0] : payload;
      const latest: unknown = release?.version;
      if (typeof latest !== 'string' || !valid(latest)) return unavailable;
      if (!gt(latest, installed)) return { installed, latest, status: 'current' };
      const id = release['mearl.provider.providerId'] ?? release.mearl?.provider?.providerId;
      const protocol =
        release['mearl.provider.protocolVersion'] ?? release.mearl?.provider?.protocolVersion;
      if (id !== manifest.providerId || protocol !== MEARL_PROVIDER_PROTOCOL_VERSION)
        return { ...unavailable, latest };
      return { installed, latest, status: 'available' };
    }
  } catch {
    // A package lookup failure must not fail the browser diagnostics.
  }
  return unavailable;
}

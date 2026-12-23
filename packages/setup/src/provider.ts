import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  checkProviderPackageUpdate,
  installedProviderPackageVersion,
  listInstalledProviders,
  validateInstalledProviderManifest,
  providerPackageRegistryEnvironment,
  providerNpmPrefix,
  providerPackageCommandDirectory,
  registerProviderPackage,
  stopProvider,
  readLiveProvider,
  readProviderStart,
  uninstallProvider,
  type InstalledProviderManifest,
} from '@mearl/provider/host';
import {
  buildGlobalPackageCommand,
  resolveInvokingPackageManager,
  resolvePackageManagerInstallation,
  type PackageManagerInstallation,
} from './packageManager.js';
import { packageRegistryEnvironment } from './npmRegistry.js';
import {
  isProcessOwnerAlive,
  keyedConfigFile,
  processIdentity,
  prependCommandPath,
  runCommand,
  withOwnedCommands,
  type CommandRunner,
} from '@mearl/daemon-core';
import { PresetInstallationStore } from './presetStore.js';
import { resolveEnabledPresetComponents } from '@mearl/preset';
import { claimPresetInstallation } from './presetInstallationLease.js';
import {
  removeProviderCompanionSkill,
  syncProviderCompanionSkill,
  type ProviderSkillSyncResult,
} from './providerSkill.js';
import type { SetupSkillPolicy } from './skills.js';

interface ProviderPackageSpec {
  packageName: string;
  target: string;
}

export interface ProviderSetupDependencies {
  env?: NodeJS.ProcessEnv;
  registry?: string;
  existsSync?: (filePath: string) => boolean;
  listProviders?: typeof listInstalledProviders;
  registerPackage?: typeof registerProviderPackage;
  resolveInvokingManager?: (env: NodeJS.ProcessEnv) => PackageManagerInstallation;
  resolvePackageManager?: typeof resolvePackageManagerInstallation;
  resolvePackageRoot?: (
    installation: PackageManagerInstallation,
    packageName: string,
    runner: CommandRunner,
    env: NodeJS.ProcessEnv,
    cwd?: string,
  ) => Promise<string>;
  runCommand?: CommandRunner;
  skillPolicy?: SetupSkillPolicy;
  skipSkill?: boolean;
  syncProviderSkill?: typeof syncProviderCompanionSkill;
  removeProviderSkill?: typeof removeProviderCompanionSkill;
  stopProvider?: (providerId: string) => void | boolean | Promise<void | boolean>;
  unregisterProvider?: typeof uninstallProvider;
}

export interface ProviderSetupResult {
  manifest: InstalledProviderManifest;
  manager: PackageManagerInstallation['manager'];
  skill?: ProviderSkillSyncResult;
}

/** A registry record alone does not prove that the package still exists. */
export function inspectProviderPackage(manifest: InstalledProviderManifest): boolean {
  if (validateInstalledProviderManifest(manifest)) return false;
  try {
    const file = join(manifest.packageRoot, 'package.json');
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) return false;
    const metadata = JSON.parse(readFileSync(file, 'utf8'));
    const provider = metadata.mearl?.provider;
    return (
      metadata.name === manifest.packageName &&
      metadata.version === manifest.version &&
      provider?.providerId === manifest.providerId &&
      provider.protocolVersion === manifest.protocolVersion &&
      typeof provider.entry === 'string' &&
      resolve(manifest.packageRoot, provider.entry) === manifest.entryPath
    );
  } catch {
    return false;
  }
}

async function stopProviderBeforePackageChange(providerId: string): Promise<void> {
  if (readProviderStart(providerId)) throw new Error(`Provider ${providerId} is still starting`);
  const live = readLiveProvider(providerId);
  if (!live) return;
  const owner = { pid: live.pid, processIdentity: processIdentity(live.pid) };
  stopProvider(providerId);
  const deadline = Date.now() + 5000;
  while (isProcessOwnerAlive(owner)) {
    if (Date.now() >= deadline) throw new Error(`Provider ${providerId} did not finish stopping`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  if (readLiveProvider(providerId) || readProviderStart(providerId))
    throw new Error(`Provider ${providerId} restarted during shutdown`);
}

export function parseProviderPackageSpec(value: string): ProviderPackageSpec {
  const input = value.trim();
  const nameMatch = input.match(
    /^(@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*|[a-z0-9][a-z0-9._-]*)(?:@(.+))?$/i,
  );
  if (!nameMatch || !nameMatch[1] || /\s/.test(nameMatch[2] ?? '')) {
    throw new Error(`Provider install requires an npm package name, received: ${value}`);
  }
  return { packageName: nameMatch[1], target: nameMatch[2] || 'latest' };
}

function providerManager(
  env: NodeJS.ProcessEnv,
  dependencies: ProviderSetupDependencies,
  resolvedManager?: PackageManagerInstallation,
): PackageManagerInstallation {
  return (
    resolvedManager ??
    (
      dependencies.resolveInvokingManager ??
      (childEnv => resolveInvokingPackageManager({ env: childEnv }))
    )(env)
  );
}

function outputPath(output: string): string | null {
  const lines = output
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return lines.at(-1) ?? null;
}

async function resolveGlobalProviderPackageRoot(
  installation: PackageManagerInstallation,
  packageName: string,
  runner: CommandRunner,
  env: NodeJS.ProcessEnv,
  cwd?: string,
): Promise<string> {
  let args: string[];
  let toNodeModules: (value: string) => string;
  switch (installation.manager) {
    case 'npm':
    case 'pnpm':
      args = ['root', '-g'];
      toNodeModules = value => value;
      break;
    case 'yarn':
      args = ['global', 'dir'];
      toNodeModules = value => join(value, 'node_modules');
      break;
    case 'bun':
      args = ['pm', 'bin', '-g'];
      toNodeModules = value => resolve(value, '..', 'install', 'global', 'node_modules');
      break;
    case 'volta':
      throw new Error('Volta cannot manage a Provider package without a binary; use npm or pnpm');
  }
  const result = await runner(installation.command, args, {
    capture: true,
    cwd,
    env: prependCommandPath(installation.command, env),
  });
  const root = outputPath(result.stdout);
  if (result.code !== 0 || !root) {
    throw new Error(`${installation.manager} global package root lookup failed`);
  }
  return join(toNodeModules(root), ...packageName.split('/'));
}

function findRegisteredProvider(
  selector: string,
  listProviders: typeof listInstalledProviders,
): InstalledProviderManifest {
  const providers = listProviders();
  const matches = providers.filter(
    provider => provider.providerId === selector || provider.packageName === selector,
  );
  if (matches.length === 0) throw new Error(`Provider is not registered: ${selector}`);
  if (matches.length > 1) throw new Error(`Provider selector is ambiguous: ${selector}`);
  return matches[0]!;
}

function readLockedProvider(
  selected: InstalledProviderManifest,
  listProviders: typeof listInstalledProviders,
): InstalledProviderManifest {
  const current = listProviders().find(
    provider =>
      provider.providerId === selected.providerId && provider.packageName === selected.packageName,
  );
  if (!current) throw new Error(`Provider registration changed: ${selected.providerId}`);
  return current;
}

async function runPackageCommand(
  installation: PackageManagerInstallation,
  operation: 'install' | 'update' | 'uninstall',
  packageName: string,
  target: string,
  runner: CommandRunner,
  env: NodeJS.ProcessEnv,
  cwd?: string,
  writeLine?: (line: string) => void,
): Promise<void> {
  const command = buildGlobalPackageCommand(installation, operation, [packageName], target);
  const result = await runner(command.command, command.args, {
    cwd,
    env: prependCommandPath(command.command, env),
    ...(writeLine ? { capture: true } : { tee: true }),
  });
  if (result.code !== 0) {
    if (writeLine) {
      for (const detail of new Set([result.stdout.trim(), result.stderr.trim()])) {
        if (detail) writeLine(detail);
      }
    }
    throw new Error(`${packageName} ${operation} failed (exit ${result.code})`);
  }
}

async function withProviderPackageWrite<T>(packageName: string, write: () => Promise<T>) {
  const path = keyedConfigFile('providers/package-writes', packageName);
  const lease = claimPresetInstallation(path);
  try {
    return await withOwnedCommands(lease.lifecycle, write);
  } finally {
    lease.release();
  }
}

export async function installProviderPackage(
  packageSpec: string,
  dependencies: ProviderSetupDependencies = {},
): Promise<ProviderSetupResult> {
  const { packageName, target } = parseProviderPackageSpec(packageSpec);
  return withProviderPackageWrite(packageName, () =>
    installProviderPackageLocked(packageName, target, dependencies),
  );
}

async function installProviderPackageLocked(
  packageName: string,
  target: string,
  dependencies: ProviderSetupDependencies,
): Promise<ProviderSetupResult> {
  const env = dependencies.env ?? process.env;
  const runner = dependencies.runCommand ?? runCommand;
  const installation = providerManager(env, dependencies);
  const previous = (dependencies.listProviders ?? listInstalledProviders)().filter(
    provider => provider.packageName === packageName,
  );
  for (const provider of previous)
    await (dependencies.stopProvider ?? stopProviderBeforePackageChange)(provider.providerId);
  await runPackageCommand(
    installation,
    'install',
    packageName,
    target,
    runner,
    packageRegistryEnvironment(packageName, env, dependencies.registry),
  );
  const packageRoot = await (dependencies.resolvePackageRoot ?? resolveGlobalProviderPackageRoot)(
    installation,
    packageName,
    runner,
    env,
  );
  if (!(dependencies.existsSync ?? existsSync)(join(packageRoot, 'package.json'))) {
    throw new Error(
      `${packageName} was installed but its package root was not found: ${packageRoot}`,
    );
  }
  const manifest = (dependencies.registerPackage ?? registerProviderPackage)(packageRoot);
  const previousManifest =
    previous.find(entry => entry.providerId === manifest.providerId) ?? previous[0];
  const skill = await (dependencies.syncProviderSkill ?? syncProviderCompanionSkill)(
    {
      providerId: manifest.providerId,
      packageName: manifest.packageName,
      nextSkill: manifest.skill,
      previousSkill: previousManifest?.skill,
    },
    {
      env,
      runCommand: runner,
      skillPolicy: dependencies.skillPolicy,
      skipSkill: dependencies.skipSkill,
    },
  );
  return { manifest, manager: installation.manager, ...(skill ? { skill } : {}) };
}

export async function updateProviderPackage(
  selector: string,
  dependencies: ProviderSetupDependencies = {},
): Promise<ProviderSetupResult> {
  const listProviders = dependencies.listProviders ?? listInstalledProviders;
  const selected = findRegisteredProvider(selector, listProviders);
  return withProviderPackageWrite(selected.packageName, async () => {
    const current = readLockedProvider(selected, listProviders);
    const env = dependencies.env ?? process.env;
    const detectedManager =
      (dependencies.resolvePackageManager ?? resolvePackageManagerInstallation)(
        current.packageRoot,
        current.packageName,
        { env },
      ) ?? undefined;
    const installation = providerManager(env, dependencies, detectedManager);
    return updateRegisteredProvider(current, installation, 'latest', dependencies);
  });
}

function registeredPackageEnvironment(
  manifest: InstalledProviderManifest,
  installation: PackageManagerInstallation,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const prefix = installation.manager === 'npm' ? providerNpmPrefix(manifest, env) : undefined;
  return prefix ? { ...env, npm_config_prefix: prefix, NPM_CONFIG_PREFIX: prefix } : env;
}

async function updateRegisteredProvider(
  current: InstalledProviderManifest,
  installation: PackageManagerInstallation,
  target: string,
  dependencies: ProviderSetupDependencies & { writeLine?: (line: string) => void },
  assertCurrent?: () => void,
): Promise<ProviderSetupResult> {
  const originalEnv = dependencies.env ?? process.env;
  const env = registeredPackageEnvironment(current, installation, originalEnv);
  const runner = dependencies.runCommand ?? runCommand;
  const registryEnv = await providerPackageRegistryEnvironment(
    current,
    env,
    dependencies.registry,
    installation,
    runner,
  );
  await (dependencies.stopProvider ?? stopProviderBeforePackageChange)(current.providerId);
  assertCurrent?.();
  await runPackageCommand(
    installation,
    'update',
    current.packageName,
    target,
    runner,
    registryEnv,
    providerPackageCommandDirectory(current, installation),
    dependencies.writeLine,
  );
  const manifest = (dependencies.registerPackage ?? registerProviderPackage)(current.packageRoot);
  const skill = await (dependencies.syncProviderSkill ?? syncProviderCompanionSkill)(
    {
      providerId: manifest.providerId,
      packageName: manifest.packageName,
      nextSkill: manifest.skill,
      previousSkill: current.skill,
    },
    {
      env: originalEnv,
      runCommand: runner,
      skillPolicy: dependencies.skillPolicy,
      skipSkill: dependencies.skipSkill,
    },
  );
  return { manifest, manager: installation.manager, ...(skill ? { skill } : {}) };
}

/** Preset components retain their own version policy. Bulk setup updates standalone global packages. */
export async function updateInstalledProviderPackages(
  dependencies: ProviderSetupDependencies & { writeLine: (line: string) => void },
): Promise<boolean> {
  const { writeLine } = dependencies;
  const env = dependencies.env ?? process.env;
  const runner = dependencies.runCommand ?? runCommand;
  const listProviders = dependencies.listProviders ?? listInstalledProviders;
  const providers = listProviders();
  if (!providers.length) return true;

  const { preset, receipt } = await new PresetInstallationStore({
    directory: env.MEARL_CAPABILITY_DIR,
  }).current({ verifyResources: false });
  const presetIds = new Set<string>();
  const presetPackageNames = new Set<string>();
  for (const [id, entry] of resolveEnabledPresetComponents(
    'providers',
    preset?.providers ?? {},
    receipt?.overrides,
  )) {
    presetIds.add(id);
    try {
      if (entry.source)
        presetPackageNames.add(
          parseProviderPackageSpec(entry.source.replace(/^npm:/, '')).packageName,
        );
    } catch {
      // Invalid package sources remain under the preset's own validation by Provider ID.
    }
  }
  const candidates = providers.filter(
    provider =>
      !presetIds.has(provider.providerId) && !presetPackageNames.has(provider.packageName),
  );
  const results = await Promise.all(
    candidates.map(async provider => {
      if (!installedProviderPackageVersion(provider)) return { provider };
      let realRoot: string;
      let linked: boolean;
      try {
        linked = lstatSync(provider.packageRoot).isSymbolicLink();
        realRoot = realpathSync(provider.packageRoot);
      } catch {
        return { provider };
      }
      const installation = (
        dependencies.resolvePackageManager ?? resolvePackageManagerInstallation
      )(realRoot, provider.packageName, { env });
      if (installation?.manager === 'volta')
        return { provider, realRoot, skipped: 'managed by Volta' };
      if (!installation || (installation.manager === 'npm' && linked))
        return {
          provider,
          realRoot,
          skipped: linked ? 'linked package' : 'no matching global install',
        };
      const update = await checkProviderPackageUpdate(provider, {
        env,
        registry: dependencies.registry,
        runCommand: runner,
        installation,
      });
      return { provider, realRoot, installation, update };
    }),
  );

  let ok = true;
  let showHeader = true;
  for (const { provider, realRoot, installation, update, skipped } of results) {
    const report = (marker: '✓' | '-' | '!', message: string) => {
      if (showHeader) writeLine('Providers');
      showHeader = false;
      writeLine(`  ${marker} ${provider.providerId} — ${message}`);
    };
    const reportSkill = (skill?: ProviderSkillSyncResult) => {
      if (skill?.status === 'warning' && skill.message)
        report('!', `Skill${skill.name ? ` ${skill.name}` : ''}: ${skill.message}`);
    };
    if (!realRoot) {
      report('!', 'skipped (package metadata unavailable)');
      continue;
    }
    if (!installation || !update) {
      report('-', `skipped (${skipped})`);
      continue;
    }
    const target = update.status === 'available' ? update.latest : undefined;
    const unavailable =
      update.status === 'unavailable'
        ? update.latest
          ? `release ${update.latest} does not declare the matching Provider ID and protocol`
          : 'latest version unavailable'
        : undefined;
    if (update.installed === provider.version && !target) {
      if (unavailable) report('!', `skipped (${unavailable})`);
      continue;
    }
    try {
      const packageEnv = registeredPackageEnvironment(provider, installation, env);
      const globalRoot = await (
        dependencies.resolvePackageRoot ?? resolveGlobalProviderPackageRoot
      )(
        installation,
        provider.packageName,
        runner,
        packageEnv,
        providerPackageCommandDirectory(provider, installation),
      );
      if (realpathSync(globalRoot) !== realRoot) {
        report('-', 'skipped (registered path differs from global install)');
        continue;
      }
      await withProviderPackageWrite(provider.packageName, async () => {
        const readCurrent = () => {
          const current = listProviders().find(entry => entry.providerId === provider.providerId);
          if (
            !current ||
            current.version !== provider.version ||
            current.packageRoot !== provider.packageRoot ||
            current.packageName !== provider.packageName ||
            realpathSync(current.packageRoot) !== realRoot ||
            installedProviderPackageVersion(current) !== update.installed
          )
            throw new Error('registration changed during the update check');
          return current;
        };
        const current = readCurrent();
        if (!target) {
          const refreshed = (dependencies.registerPackage ?? registerProviderPackage)(
            current.packageRoot,
          );
          const skill = await (dependencies.syncProviderSkill ?? syncProviderCompanionSkill)(
            {
              providerId: refreshed.providerId,
              packageName: refreshed.packageName,
              nextSkill: refreshed.skill,
              previousSkill: current.skill,
            },
            {
              env,
              runCommand: runner,
              skillPolicy: dependencies.skillPolicy,
              skipSkill: dependencies.skipSkill,
            },
          );
          report('✓', `refreshed registration for ${update.installed}`);
          reportSkill(skill);
          if (unavailable) report('!', unavailable);
          return;
        }
        const result = await updateRegisteredProvider(
          current,
          installation,
          target,
          dependencies,
          readCurrent,
        );
        if (
          result.manifest.providerId !== provider.providerId ||
          result.manifest.version !== target
        )
          throw new Error(`expected ${provider.packageName}@${target}`);
        report('✓', `${update.installed} → ${result.manifest.version}`);
        reportSkill(result.skill);
      });
    } catch (error) {
      ok = false;
      report('!', error instanceof Error ? error.message : String(error));
    }
  }
  return ok;
}

export async function uninstallProviderPackage(
  selector: string,
  dependencies: ProviderSetupDependencies = {},
): Promise<ProviderSetupResult> {
  const listProviders = dependencies.listProviders ?? listInstalledProviders;
  const selected = findRegisteredProvider(selector, listProviders);
  return withProviderPackageWrite(selected.packageName, () =>
    uninstallProviderPackageLocked(readLockedProvider(selected, listProviders), dependencies),
  );
}

async function uninstallProviderPackageLocked(
  manifest: InstalledProviderManifest,
  dependencies: ProviderSetupDependencies,
): Promise<ProviderSetupResult> {
  const env = dependencies.env ?? process.env;
  const runner = dependencies.runCommand ?? runCommand;
  const installation =
    (dependencies.resolvePackageManager ?? resolvePackageManagerInstallation)(
      manifest.packageRoot,
      manifest.packageName,
      { env },
    ) ?? providerManager(env, dependencies);
  await (dependencies.stopProvider ?? stopProviderBeforePackageChange)(manifest.providerId);
  await runPackageCommand(
    installation,
    'uninstall',
    manifest.packageName,
    'latest',
    runner,
    registeredPackageEnvironment(manifest, installation, env),
    providerPackageCommandDirectory(manifest, installation),
  );
  (dependencies.unregisterProvider ?? uninstallProvider)(manifest.providerId);
  const skill = await (dependencies.removeProviderSkill ?? removeProviderCompanionSkill)(manifest, {
    env,
    runCommand: runner,
    skillPolicy: dependencies.skillPolicy,
  });
  return { manifest, manager: installation.manager, ...(skill ? { skill } : {}) };
}

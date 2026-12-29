import { SETUP_VERSION } from './setupVersion.js';
import fs from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { listPluginNames } from '@mearl/client/plugin';
import type { readNativeHostRegistration } from '@mearl/client/native-host';
import { listInstalledProviders } from '@mearl/provider/host';
import {
  MEARL_SKILL_SOURCE,
  runGlobalMearlSkillOperation,
  SKILLS_CLI_PACKAGE,
  type SetupSkillPolicy,
} from './skills.js';
import {
  buildGlobalPackageCommand,
  detectGlobalPackage,
  formatMissingPathGuidance,
  isDirectoryOnPath,
  resolveGlobalBinDirectory,
  resolveInvokingPackageManager,
  resolvePackageManagerInstallation,
  type DetectedGlobalPackage,
  type GlobalPackageCommand,
  type PackageManagerInstallation,
  type PackageOperation,
  type PackageDetectionOptions,
} from './packageManager.js';
import {
  MEARL_PROFILES,
  detectMearlProfiles,
  type DetectedMearlProfiles,
  type MearlProfile,
} from './profiles.js';
import {
  nativeHostRegistrationCommands,
  ownedNativeHostExtensionIds,
  uninstallNativeHostArtifacts,
  type NativeHostExtensionIds,
} from './nativeHost.js';
import {
  executableNames,
  prependCommandPath,
  prependPathDirectory,
  runCommand,
  withOwnedCommands,
  type CommandResult,
  type CommandRunner,
} from '@mearl/daemon-core';
import {
  readInstallationManagement,
  setupManagementCommand,
  setupRuntimeCompatible,
  type SetupManagement,
} from '@mearl/daemon-core/installation';
import { claimPresetInstallation } from './presetInstallationLease.js';
import { isMearlReleaseLine, isMearlReleaseVersion, mearlPackageSelector } from './version.js';
import { installManagedPlugins, uninstallManagedPlugins } from './managedPlugins.js';
import { uninstallPlugin } from './plugin.js';
import { uninstallProviderPackage, updateInstalledProviderPackages } from './provider.js';
import { packageRegistryEnvironment } from './npmRegistry.js';
import {
  cleanupUninstalledRuntime,
  restartOutdatedExtensionNativeHosts,
} from './runtimeCleanup.js';
import { prepareSetupPreset } from './setupPreset.js';
import { prepareBrowserSetupPreset } from './browserPreset.js';
import { removeCliShim, syncCliShim } from './cliShim.js';
import type { PresetInstallStatus, StagedPresetInstallation } from './preset.js';

export type MearlLifecycleOperation = 'install' | 'update' | 'uninstall';
const LEGACY_CLOUD_CLIENT = '@mearl/cloud-client';
const UNIFIED_CLIENT = '@mearl/client';
const PROFILE_ORDER: MearlProfile[] = ['local', 'cloud', 'mcp'];
const CLIENT_PROFILES: MearlProfile[] = ['local', 'cloud'];

function autoUpdateClientInstallation(env: NodeJS.ProcessEnv): PackageManagerInstallation | null {
  const root = env.MEARL_AUTO_UPDATE_CLIENT_ROOT;
  if (!root) return null;
  try {
    const packageRoot = fs.realpathSync(root);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'),
    ) as {
      name?: unknown;
    };
    if (manifest.name !== UNIFIED_CLIENT) return null;
    return resolvePackageManagerInstallation(packageRoot, UNIFIED_CLIENT, { env });
  } catch {
    return null;
  }
}

function autoUpdateProfiles(env: NodeJS.ProcessEnv): MearlProfile[] | undefined {
  const value = env.MEARL_AUTO_UPDATE_PROFILES;
  if (value === undefined) return undefined;
  const requested = value.split(',');
  if (
    requested.length === 0 ||
    new Set(requested).size !== requested.length ||
    requested.some(profile => !PROFILE_ORDER.includes(profile as MearlProfile))
  ) {
    throw new Error('Invalid automatic update profiles');
  }
  return PROFILE_ORDER.filter(profile => requested.includes(profile));
}

export interface MearlLifecycleOptions {
  presetSource?: string;
  /** Distribution default used only when neither local nor browser selection exists. */
  defaultPresetSource?: string;
  defaultPresetSetup?: SetupManagement;
  skillPolicy?: SetupSkillPolicy;
  registry?: string;
  operation: MearlLifecycleOperation;
  cloudMode?: string;
  /** Remove all plugins and Providers, and delete local data when no environment remains. */
  full?: boolean;
  /** @deprecated Use profiles when selecting one or more composable environments. */
  profile?: MearlProfile;
  profiles?: MearlProfile[];
  yes?: boolean;
  targetLine?: string;
  targetVersion?: string;
  skipSkill?: boolean;
  extraExtensionIds?: readonly string[];
  env?: NodeJS.ProcessEnv;
}

export interface MearlLifecycleDependencies {
  readManagement?: typeof readInstallationManagement;
  claimLifecycle?: () => ReturnType<typeof claimPresetInstallation>;
  prepareBrowserPreset?: typeof prepareBrowserSetupPreset;
  preparePreset?: typeof prepareSetupPreset;
  onPresetStatus?: (status: PresetInstallStatus) => void;
  /** Prepare the selected manager after packages are usable and before Skill operations. */
  prepareSkills?: () => Promise<void>;
  cleanupRuntime?: typeof cleanupUninstalledRuntime;
  restartNativeHosts?: typeof restartOutdatedExtensionNativeHosts;
  cleanupNativeHost?: typeof uninstallNativeHostArtifacts;
  readNativeHostRegistration?: typeof readNativeHostRegistration;
  confirm?: (message: string) => Promise<boolean>;
  detectPackage?: typeof detectGlobalPackage;
  detectProfiles?: (
    env: NodeJS.ProcessEnv,
    options?: Pick<PackageDetectionOptions, 'includeLinked'>,
  ) => DetectedMearlProfiles;
  existsSync?: (filePath: string) => boolean;
  installManagedPlugins?: typeof installManagedPlugins;
  listPlugins?: typeof listPluginNames;
  listProviders?: typeof listInstalledProviders;
  resolveInvokingManager?: (env: NodeJS.ProcessEnv) => PackageManagerInstallation;
  runCommand?: CommandRunner;
  runSkillOperation?: typeof runGlobalMearlSkillOperation;
  uninstallManagedPlugins?: typeof uninstallManagedPlugins;
  uninstallPlugin?: typeof uninstallPlugin;
  uninstallProvider?: typeof uninstallProviderPackage;
  updateProviders?: typeof updateInstalledProviderPackages;
  syncCliShim?: typeof syncCliShim;
  removeCliShim?: typeof removeCliShim;
  writeLine?: (line: string) => void;
}

async function confirmInTerminal(message: string): Promise<boolean> {
  if (!input.isTTY || !output.isTTY) return false;
  const readline = createInterface({ input, output });
  try {
    const answer = (await readline.question(`${message} [y/N] `)).trim().toLowerCase();
    return answer === 'y' || answer === 'yes';
  } finally {
    readline.close();
  }
}

function siblingExecutable(
  anchor: string,
  name: string,
  existsSync: (filePath: string) => boolean,
): string | null {
  for (const executableName of executableNames(name)) {
    const candidate = path.join(path.dirname(anchor), executableName);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function runLifecycleCommand(
  runner: CommandRunner,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  label: string,
  writeLine: (line: string) => void,
  capture = false,
): Promise<CommandResult | null> {
  try {
    const result = await runner(command, args, {
      capture,
      env: prependCommandPath(command, env),
    });
    if (capture && result.code !== 0) {
      for (const detail of new Set([result.stdout.trim(), result.stderr.trim()])) {
        if (detail) writeLine(detail);
      }
    }
    return result;
  } catch (error) {
    writeLine(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

async function runPackageOperation(
  installation: PackageManagerInstallation,
  operation: PackageOperation,
  packages: string[],
  targetLine: string | undefined,
  runner: CommandRunner,
  env: NodeJS.ProcessEnv,
  label: string,
  writeLine: (line: string) => void,
  registry?: string,
): Promise<{ command: GlobalPackageCommand; ok: boolean }> {
  const command = buildGlobalPackageCommand(installation, operation, packages, targetLine);
  const result = await runLifecycleCommand(
    runner,
    command.command,
    command.args,
    operation === 'uninstall'
      ? env
      : packages.reduce(
          (childEnv, name) => packageRegistryEnvironment(name, childEnv, registry),
          env,
        ),
    label,
    writeLine,
    true,
  );
  if (!result) return { command, ok: false };
  if (result.code !== 0) {
    writeLine(`${label}: failed (exit ${result.code}).`);
    return { command, ok: false };
  }
  return { command, ok: true };
}

function installedVersion(pkg: DetectedGlobalPackage | null | undefined): string | undefined {
  if (!pkg) return;
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(pkg.packageRoot, 'package.json'), 'utf8'),
    );
    if (manifest.name === pkg.packageName && isMearlReleaseVersion(manifest.version))
      return manifest.version;
  } catch {
    // Version reporting is optional for package managers without a readable manifest.
  }
}

async function runHook(
  profile: MearlProfile,
  operation: MearlLifecycleOperation,
  detected: DetectedGlobalPackage,
  runner: CommandRunner,
  existsSync: (filePath: string) => boolean,
  env: NodeJS.ProcessEnv,
  writeLine: (line: string) => void,
  yes: boolean,
  cloudMode?: MearlLifecycleOptions['cloudMode'],
  localExtensionIds: NativeHostExtensionIds = {},
  extraExtensionIds: readonly string[] = [],
): Promise<boolean> {
  let executable: string | null;
  let args: string[];
  let hookEnv = env;
  const label = { local: 'Browser connection', cloud: 'Cloud server', mcp: 'MCP configuration' }[
    profile
  ];

  if (profile === 'local' && operation !== 'uninstall') {
    for (const { mode, args } of nativeHostRegistrationCommands(
      localExtensionIds,
      extraExtensionIds,
    )) {
      const result = await runLifecycleCommand(
        runner,
        detected.executable,
        args,
        env,
        'Chrome extension registration',
        writeLine,
        true,
      );
      if (!result) return false;
      if (result.code !== 0) {
        writeLine(`Chrome extension registration (${mode}) failed (exit ${result.code}).`);
        return false;
      }
    }
    return true;
  } else if (profile === 'mcp' && operation === 'uninstall') {
    executable = siblingExecutable(detected.executable, 'mearl-mcp-uninstall', existsSync);
    args = ['--managed-by-setup', ...(yes ? ['--yes'] : [])];
  } else if (profile === 'mcp' && operation === 'install') {
    executable = siblingExecutable(detected.executable, 'mearl-mcp-configure', existsSync);
    args = [
      '--global-install',
      ...(yes ? ['--yes'] : []),
      ...extraExtensionIds.flatMap(id => ['--extra-extension-id', id]),
    ];
  } else if (profile === 'mcp' && operation === 'update') {
    executable = siblingExecutable(detected.executable, 'mearl-mcp-configure', existsSync);
    args = [
      '--skip-mcp',
      '--global-install',
      ...extraExtensionIds.flatMap(id => ['--extra-extension-id', id]),
    ];
  } else if (profile === 'cloud') {
    executable = siblingExecutable(detected.executable, 'mearl-cloud-server', existsSync);
    if (!executable) {
      writeLine(`${label}: command not found.`);
      return false;
    }

    const requestedMode = operation === 'uninstall' ? 'websocket' : cloudMode;
    const commandEnv = requestedMode ? { ...env, MEARL_CLOUD_MODE: requestedMode } : env;
    hookEnv = commandEnv;
    if (operation === 'uninstall') {
      args = ['stop'];
    } else {
      const status = await runLifecycleCommand(
        runner,
        executable,
        ['status'],
        commandEnv,
        'Cloud server status',
        writeLine,
        true,
      );
      if (!status) return false;
      if (status.code !== 0) {
        writeLine(`Cloud server status check failed (exit ${status.code}).`);
        return false;
      }

      const running = /\[CloudServer\]\s+Status:\s+running\b/.test(status.stdout);
      const pluginMode =
        Boolean(cloudMode && cloudMode !== 'websocket') ||
        /\[CloudServer\]\s+Mode:\s+(?!websocket\b)\S+/.test(status.stdout);
      if (operation === 'update' && !running && !pluginMode) {
        writeLine('The cloud server is stopped. Run "mearl-cloud-server start" when you need it.');
        return true;
      }
      args = [running && !pluginMode ? 'restart' : 'start'];
    }
  } else {
    return true;
  }

  if (!executable) {
    writeLine(`${label}: command not found.`);
    return false;
  }
  const result = await runLifecycleCommand(runner, executable, args, hookEnv, label, writeLine);
  if (!result) return false;
  if (result.code !== 0) {
    writeLine(`${label}: configuration failed (exit ${result.code}).`);
    return false;
  }
  return true;
}

function selectedProfiles(
  operation: MearlLifecycleOperation,
  requested: MearlProfile[] | undefined,
  detected: DetectedMearlProfiles,
): MearlProfile[] {
  if (requested?.length) {
    const requestedSet = new Set(requested);
    return PROFILE_ORDER.filter(profile => requestedSet.has(profile));
  }
  if (operation === 'install') return ['local'];
  return PROFILE_ORDER.filter(profile => detected.has(profile));
}

export async function runMearlLifecycle(
  options: MearlLifecycleOptions,
  dependencies: MearlLifecycleDependencies = {},
): Promise<boolean> {
  if (options.targetLine !== undefined && !isMearlReleaseLine(options.targetLine)) {
    throw new Error('targetLine must be a valid Mearl release line such as 2.3.x');
  }
  if (options.targetVersion !== undefined && !isMearlReleaseVersion(options.targetVersion)) {
    throw new Error('targetVersion must be a valid Mearl version such as 3.3.2');
  }
  if (options.targetLine && options.targetVersion) {
    throw new Error('targetLine and targetVersion cannot be combined');
  }
  const explicitTarget = options.targetVersion ?? options.targetLine;
  if (options.operation === 'uninstall' && explicitTarget) {
    throw new Error('Runtime version selection is not available for uninstall');
  }
  // A distribution can supply the default before the native host can discover a browser preset.
  const defaultSetup =
    options.operation !== 'uninstall' &&
    options.defaultPresetSource &&
    !options.presetSource &&
    (!explicitTarget || Number(explicitTarget.split('.')[0]) >= 3)
      ? options.defaultPresetSetup
      : undefined;
  const writeLine = dependencies.writeLine ?? (line => console.error(line));
  let lease: ReturnType<typeof claimPresetInstallation> | undefined;
  try {
    lease = (
      dependencies.claimLifecycle ??
      (() =>
        claimPresetInstallation(path.join(homedir(), '.agents', '.mearl-setup-lifecycle.json')))
    )();
    const uninstallAll =
      options.operation === 'uninstall' &&
      options.full &&
      !options.profile &&
      !options.profiles?.length;
    // Full removal can delete an incomplete preset without using it to select packages.
    const readManagement = () =>
      uninstallAll
        ? { revision: undefined, setup: undefined }
        : (dependencies.readManagement ?? readInstallationManagement)({
            directory: (options.env ?? process.env).MEARL_CAPABILITY_DIR,
          });
    let acceptedRevision = (await readManagement()).revision;
    let selector = mearlPackageSelector(SETUP_VERSION, explicitTarget);
    const assertManagement = async (expected = acceptedRevision) => {
      const { setup, revision } = await readManagement();
      if (revision !== expected)
        throw new Error('PRESET_SELECTION_CHANGED: The selected preset changed during setup.');
      const effectiveSetup = setup ?? (revision === undefined ? defaultSetup : undefined);
      if (
        effectiveSetup &&
        options.operation !== 'uninstall' &&
        !setupRuntimeCompatible(effectiveSetup, SETUP_VERSION, explicitTarget)
      ) {
        throw new Error(
          `SETUP_RUNTIME_CONFLICT: The selected preset requires ${effectiveSetup.runtime}. Use ${setupManagementCommand(effectiveSetup)} ${options.operation}.`,
        );
      }
      selector = mearlPackageSelector(SETUP_VERSION, explicitTarget, effectiveSetup?.runtime);
      acceptedRevision = expected;
    };
    await assertManagement();
    const runner = dependencies.runCommand ?? runCommand;
    return await withOwnedCommands(lease.lifecycle, () =>
      executeLifecycle(
        options,
        {
          ...dependencies,
          runCommand: async (...args) => {
            await assertManagement();
            return runner(...args);
          },
        },
        assertManagement,
        () => selector,
      ),
    );
  } catch (error) {
    writeLine(`Setup: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  } finally {
    lease?.release();
  }
}

async function executeLifecycle(
  options: MearlLifecycleOptions,
  dependencies: MearlLifecycleDependencies,
  assertManagement: (revision?: string) => Promise<void>,
  packageSelector: () => string,
): Promise<boolean> {
  const env = packageRegistryEnvironment(
    SKILLS_CLI_PACKAGE,
    options.env ?? process.env,
    options.registry,
  );
  const writeLine = dependencies.writeLine ?? (line => console.error(line));
  const existsSync = dependencies.existsSync ?? fs.existsSync;
  const runner = dependencies.runCommand ?? runCommand;
  const cleanupNativeHost = dependencies.cleanupNativeHost ?? uninstallNativeHostArtifacts;
  const detectPackage = dependencies.detectPackage ?? detectGlobalPackage;
  const detectProfiles =
    dependencies.detectProfiles ??
    ((childEnv, detectionOptions) => detectMearlProfiles({ env: childEnv, ...detectionOptions }));
  const resolveInvokingManager =
    dependencies.resolveInvokingManager ??
    (childEnv => resolveInvokingPackageManager({ env: childEnv }));
  const runSkill = dependencies.runSkillOperation ?? runGlobalMearlSkillOperation;
  const confirm = dependencies.confirm ?? confirmInTerminal;
  const detectionEnv =
    options.operation === 'update' && env.MEARL_AUTO_UPDATE_SEARCH_PATH !== undefined
      ? { ...env, PATH: env.MEARL_AUTO_UPDATE_SEARCH_PATH }
      : env;
  const detected =
    options.operation === 'uninstall'
      ? detectProfiles(detectionEnv, { includeLinked: true })
      : detectProfiles(detectionEnv);
  const packageDetectionOptions: PackageDetectionOptions = {
    env,
    ...(options.operation === 'uninstall' ? { includeLinked: true } : {}),
  };
  const requestedProfiles =
    options.profiles ??
    (options.profile ? [options.profile] : undefined) ??
    (options.operation === 'update' ? autoUpdateProfiles(env) : undefined);
  const autoUpdateClient =
    options.operation === 'update' ? autoUpdateClientInstallation(env) : null;
  const clientOnly = options.operation === 'update' && env.MEARL_AUTO_UPDATE_CLIENT_ONLY === '1';
  if (clientOnly && !autoUpdateClient) {
    writeLine('A valid global client installation is required for a client-only update.');
    return false;
  }
  const selected = clientOnly
    ? []
    : selectedProfiles(options.operation, requestedProfiles, detected);
  const lifecycleSelected =
    options.operation === 'uninstall'
      ? selected.filter(profile => detected.has(profile))
      : selected;
  const removeData =
    options.operation === 'uninstall' &&
    options.full &&
    PROFILE_ORDER.every(profile => !detected.has(profile) || lifecycleSelected.includes(profile));
  let fullPluginNames: string[] = [];
  let fullProviders: ReturnType<typeof listInstalledProviders> = [];

  if (options.operation === 'uninstall' && options.full) {
    try {
      fullPluginNames = (dependencies.listPlugins ?? listPluginNames)();
    } catch (error) {
      writeLine(
        `CLI plugins: unable to list registrations: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
    try {
      fullProviders = (dependencies.listProviders ?? listInstalledProviders)();
    } catch (error) {
      writeLine(
        `Providers: unable to list registrations: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }

  if (
    selected.length === 0 &&
    !autoUpdateClient &&
    !(options.operation === 'uninstall' && options.full)
  ) {
    writeLine('No installed Mearl environment was detected on the current PATH.');
    if (options.operation === 'uninstall') return true;
    writeLine('Run: npx @mearl/setup');
    return false;
  }

  if (options.operation === 'update') {
    const missing = selected.filter(profile => !detected.has(profile));
    if (missing.length > 0) {
      writeLine(`Not installed: ${missing.join(', ')}. Run the install command first.`);
      return false;
    }
  }

  if (options.operation === 'uninstall') {
    if (lifecycleSelected.length === 0 && !options.full) {
      writeLine(`Nothing to uninstall for ${selected.join(', ')}.`);
      return true;
    }
    if (options.full) {
      writeLine(
        `CLI plugins: ${fullPluginNames.length > 0 ? fullPluginNames.join(', ') : 'none detected'}.`,
      );
      writeLine(
        `Providers: ${
          fullProviders.length > 0
            ? fullProviders.map(provider => provider.providerId).join(', ')
            : 'none detected'
        }.`,
      );
    }
    if (
      !options.yes &&
      !(await confirm(
        options.full
          ? `Uninstall ${
              lifecycleSelected.length > 0
                ? `Mearl environments (${lifecycleSelected.join(', ')}) and `
                : ''
            }all CLI plugins and Providers?${
              removeData
                ? ' This permanently deletes ~/.mearl, including presets and user data.'
                : ''
            }`
          : `Uninstall Mearl environments: ${lifecycleSelected.join(', ')}?`,
      ))
    ) {
      writeLine('Uninstall cancelled.');
      return false;
    }
  }

  if (lifecycleSelected.length > 0) {
    const action = { install: 'Installing', update: 'Updating', uninstall: 'Uninstalling' }[
      options.operation
    ];
    const environments = lifecycleSelected.map(profile => MEARL_PROFILES[profile].label).join(', ');
    writeLine(`${action} Mearl (${environments})...`);
  }
  if (autoUpdateClient && lifecycleSelected.length === 0) {
    writeLine('Updating the Mearl CLI...');
  }

  const selectedUsesClient =
    autoUpdateClient !== null ||
    lifecycleSelected.some(profile => CLIENT_PROFILES.includes(profile));
  const detectedClientCandidate =
    selectedUsesClient && !autoUpdateClient
      ? detectPackage(UNIFIED_CLIENT, ['mearl'], packageDetectionOptions)
      : null;
  const detectedClient =
    detectedClientCandidate?.packageName === UNIFIED_CLIENT ? detectedClientCandidate : null;
  const explicitTarget = options.targetVersion ?? options.targetLine;
  const preparesPreset =
    options.operation !== 'uninstall' &&
    !dependencies.prepareSkills &&
    (!explicitTarget || Number(explicitTarget.split('.')[0]) >= 3);
  const selectsInitialPreset =
    preparesPreset && !env.MEARL_AUTO_UPDATE_CLIENT_ROOT && !env.MEARL_AUTO_UPDATE_PROFILES;
  let stagedPreset: StagedPresetInstallation | undefined;
  if (
    preparesPreset ||
    (options.operation !== 'uninstall' && options.presetSource && !dependencies.prepareSkills)
  ) {
    try {
      stagedPreset = await (dependencies.preparePreset ?? prepareSetupPreset)({
        source: options.presetSource,
        env,
      });
      if (stagedPreset) await assertManagement(stagedPreset.revision);
    } catch (error) {
      writeLine(`Preset preparation: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }
  let packagesOk = true;
  if (lifecycleSelected.includes('cloud')) {
    const legacyCloudClient = detectPackage(
      LEGACY_CLOUD_CLIENT,
      ['mearl-cloud'],
      packageDetectionOptions,
    );
    if (legacyCloudClient?.packageName === LEGACY_CLOUD_CLIENT) {
      const command = buildGlobalPackageCommand(legacyCloudClient, 'uninstall', [
        LEGACY_CLOUD_CLIENT,
      ]);
      const result = await runLifecycleCommand(
        runner,
        command.command,
        command.args,
        env,
        'Previous cloud client removal',
        writeLine,
        true,
      );
      if (!result || result.code !== 0) {
        if (result) writeLine(`Previous cloud client removal failed (exit ${result.code}).`);
        writeLine('Mearl setup incomplete. Review the messages above.');
        return false;
      }
    }
  }
  const remainingClientProfiles =
    selectedUsesClient && options.operation === 'uninstall'
      ? CLIENT_PROFILES.filter(
          profile => detected.has(profile) && !lifecycleSelected.includes(profile),
        )
      : [];

  const localExtensionIds =
    options.operation !== 'uninstall' && lifecycleSelected.includes('local')
      ? ownedNativeHostExtensionIds(
          detected.get('local')?.packageRoot,
          env,
          dependencies.readNativeHostRegistration,
        )
      : {};

  let clientInstallCommand: string | undefined;
  if (selectedUsesClient && options.operation !== 'uninstall') {
    const previous = options.operation === 'update' ? installedVersion(detectedClient) : undefined;
    const clientInstallation =
      autoUpdateClient ??
      detectedClient ??
      detected.get('local') ??
      detected.get('cloud') ??
      resolveInvokingManager(env);
    const sharedClient = await runPackageOperation(
      clientInstallation,
      options.operation,
      [UNIFIED_CLIENT],
      packageSelector(),
      runner,
      env,
      'Mearl CLI',
      writeLine,
      options.registry,
    );
    if (!sharedClient.ok) {
      writeLine('Mearl setup incomplete. Review the messages above.');
      return false;
    }
    if (previous) {
      const updated = detectPackage(UNIFIED_CLIENT, ['mearl'], {
        env: prependCommandPath(sharedClient.command.command, env),
      });
      const version = installedVersion(updated);
      if (version && version !== previous) writeLine(`Mearl CLI: ${previous} → ${version}.`);
    }
    clientInstallCommand = sharedClient.command.command;
  }

  let updatedLocalVersion: string | undefined;
  let resolvedClientBinDir: string | null = autoUpdateClient?.binDirectory ?? null;
  const warnedMissingPathDirs = new Set<string>();
  const warnMissingPathDirectory = (directory: string) => {
    if (warnedMissingPathDirs.has(directory) || isDirectoryOnPath(directory, env)) return;
    warnedMissingPathDirs.add(directory);
    writeLine(`Note: ${directory} is not in your PATH. ${formatMissingPathGuidance(directory)}`);
  };
  for (const profile of lifecycleSelected) {
    const config = MEARL_PROFILES[profile];
    const current = detected.get(profile);
    if (options.operation === 'uninstall' && !current) continue;
    const installation = current ?? resolveInvokingManager(env);

    if (options.operation === 'uninstall' && profile === 'local') {
      const keepsMcp = detected.has('mcp') && !selected.includes('mcp');
      let cleanupOk = false;
      try {
        cleanupOk = cleanupNativeHost({
          mode: keepsMcp ? 'skills' : 'both',
          silent: true,
        });
      } catch (error) {
        writeLine(`Native host: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!cleanupOk) {
        writeLine('Browser connection cleanup failed.');
        packagesOk = false;
        continue;
      }
    }

    if (
      options.operation === 'uninstall' &&
      !(await runHook(
        profile,
        options.operation,
        current!,
        runner,
        existsSync,
        env,
        writeLine,
        options.yes === true,
        options.cloudMode,
      ))
    ) {
      packagesOk = false;
      continue;
    }

    const packageOperation: PackageOperation = options.operation;
    const previous = packageOperation === 'update' ? installedVersion(current) : undefined;
    const packages = config.packages.filter(packageName => packageName !== UNIFIED_CLIENT);
    if (packages.length === 0) {
      continue;
    }
    const packageResult = await runPackageOperation(
      installation,
      packageOperation,
      packages,
      packageSelector(),
      runner,
      env,
      `Mearl ${config.label} packages`,
      writeLine,
      options.registry,
    );
    if (!packageResult.ok) {
      packagesOk = false;
      continue;
    }

    if (
      options.operation !== 'uninstall' &&
      (profile === 'local' || profile === 'cloud' || profile === 'mcp')
    ) {
      const searchEnv = prependCommandPath(packageResult.command.command, env);
      let refreshed =
        detectPackage(config.anchorPackage, config.anchorBins, {
          env: searchEnv,
        }) ?? current;
      let globalBinDir: string | null = null;
      if (!refreshed) {
        globalBinDir = await resolveGlobalBinDirectory(installation, runner, { env });
        if (globalBinDir) {
          resolvedClientBinDir ??= globalBinDir;
          refreshed =
            detectPackage(config.anchorPackage, config.anchorBins, {
              env: prependPathDirectory(globalBinDir, searchEnv),
            }) ?? undefined;
        }
      }
      if (refreshed && globalBinDir) {
        warnMissingPathDirectory(refreshed.binDirectory ?? globalBinDir);
      }
      const refreshedVersion = installedVersion(refreshed);
      if (profile === 'local') updatedLocalVersion = refreshedVersion;
      if (previous) {
        const label = { local: 'Native Host', cloud: 'Cloud server', mcp: 'MCP server' }[profile];
        if (refreshedVersion && refreshedVersion !== previous)
          writeLine(`${label}: ${previous} → ${refreshedVersion}.`);
      }
      if (!refreshed) {
        if (globalBinDir && !isDirectoryOnPath(globalBinDir, env)) {
          writeLine(
            `Could not find ${config.anchorBins[0]} after installation. ${installation.manager} global binaries are in "${globalBinDir}", which is not in your PATH. ${formatMissingPathGuidance(globalBinDir)}`,
          );
        } else {
          writeLine(
            `Could not find ${config.anchorBins[0]} after installation. Check your PATH and retry.`,
          );
        }
        packagesOk = false;
      } else if (
        !(await runHook(
          profile,
          options.operation,
          refreshed,
          runner,
          existsSync,
          env,
          writeLine,
          options.yes === true,
          options.cloudMode,
          localExtensionIds,
          options.extraExtensionIds,
        ))
      ) {
        packagesOk = false;
      }
    }
  }

  if (selectedUsesClient && options.operation !== 'uninstall' && clientInstallCommand) {
    const baseClientEnv = prependCommandPath(clientInstallCommand, env);
    const clientSearchEnv = resolvedClientBinDir
      ? prependPathDirectory(resolvedClientBinDir, baseClientEnv)
      : baseClientEnv;
    const syncedClient =
      detectPackage(UNIFIED_CLIENT, ['mearl'], { env: clientSearchEnv }) ?? detectedClient;
    if (syncedClient) {
      try {
        (dependencies.syncCliShim ?? syncCliShim)({
          packageRoot: syncedClient.packageRoot,
          executable: syncedClient.executable,
          env,
        });
      } catch {
        // Best-effort user bin shim; global package manager bin remains usable.
      }
    }
  }

  if (selectedUsesClient && options.operation === 'uninstall') {
    if (remainingClientProfiles.length > 0) {
      writeLine(`Packages (shared client): kept for ${remainingClientProfiles.join(', ')}.`);
    } else if (packagesOk) {
      let clientRemoved = true;
      if (detectedClient) {
        const sharedClient = await runPackageOperation(
          detectedClient,
          'uninstall',
          [UNIFIED_CLIENT],
          undefined,
          runner,
          env,
          'Mearl CLI',
          writeLine,
        );
        if (!sharedClient.ok) {
          packagesOk = false;
          clientRemoved = false;
        }
      }
      if (clientRemoved) {
        try {
          (dependencies.removeCliShim ?? removeCliShim)({ env });
        } catch {
          // Best-effort cleanup of managed user bin shim.
        }
      }
    }
  }

  let fullOk = true;
  if (options.operation === 'uninstall' && options.full) {
    const pendingPlugins = new Set(fullPluginNames);
    const removePlugin = dependencies.uninstallPlugin ?? uninstallPlugin;
    while (pendingPlugins.size > 0) {
      const name = pendingPlugins.values().next().value!;
      pendingPlugins.delete(name);
      try {
        const result = options.skillPolicy?.skillBackend
          ? await removePlugin(name, runner, {
              env,
              skillBackend: options.skillPolicy.skillBackend,
            })
          : await removePlugin(name, runner);
        for (const removedName of result.unregisteredNames) pendingPlugins.delete(removedName);
        if (result.removed) {
          writeLine(`CLI plugin ${name}: uninstalled.`);
        }
      } catch (error) {
        fullOk = false;
        writeLine(`CLI plugin ${name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const removeProvider = dependencies.uninstallProvider ?? uninstallProviderPackage;
    for (const provider of fullProviders) {
      try {
        if (options.skillPolicy?.skillBackend) {
          await removeProvider(provider.providerId, {
            env,
            skillPolicy: options.skillPolicy,
          });
        } else {
          await removeProvider(provider.providerId);
        }
        writeLine(`Provider ${provider.providerId}: uninstalled.`);
      } catch (error) {
        fullOk = false;
        writeLine(
          `Provider ${provider.providerId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  if (packagesOk && options.operation !== 'uninstall' && lifecycleSelected.includes('local')) {
    const skipHostPid = Number(env.MEARL_SETUP_SKIP_HOST_PID);
    try {
      const restarted = await (
        dependencies.restartNativeHosts ?? restartOutdatedExtensionNativeHosts
      )({
        targetVersion: updatedLocalVersion,
        ...(Number.isInteger(skipHostPid) && skipHostPid > 0 ? { skipPids: [skipHostPid] } : {}),
      });
      if (restarted.restarted > 0 || restarted.deferred > 0) {
        const parts: string[] = [];
        if (restarted.restarted > 0) parts.push(`restarted ${restarted.restarted}`);
        if (restarted.deferred > 0) parts.push(`deferred ${restarted.deferred} until idle`);
        writeLine(`Native Host: ${parts.join(', ')}.`);
      }
    } catch (error) {
      writeLine(`Native Host restart: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (
    packagesOk &&
    selectsInitialPreset &&
    !stagedPreset &&
    !options.presetSource &&
    lifecycleSelected.some(profile => profile === 'local' || profile === 'mcp')
  ) {
    try {
      stagedPreset = await (dependencies.prepareBrowserPreset ?? prepareBrowserSetupPreset)({
        env,
        writeLine,
      });
      if (stagedPreset) await assertManagement(stagedPreset.revision);
    } catch (error) {
      writeLine(`Browser preset: ${error instanceof Error ? error.message : String(error)}`);
      packagesOk = false;
    }
  }
  if (packagesOk && selectsInitialPreset && !stagedPreset && options.defaultPresetSource) {
    try {
      stagedPreset = await (dependencies.preparePreset ?? prepareSetupPreset)({
        fallbackSource: options.defaultPresetSource,
        env,
      });
      if (stagedPreset) await assertManagement(stagedPreset.revision);
    } catch (error) {
      writeLine(`Default preset: ${error instanceof Error ? error.message : String(error)}`);
      packagesOk = false;
    }
  }
  if (
    packagesOk &&
    options.operation !== 'uninstall' &&
    (stagedPreset || dependencies.prepareSkills)
  ) {
    try {
      if (stagedPreset) {
        writeLine(
          stagedPreset.id
            ? `Applying preset "${stagedPreset.id}"...`
            : 'Applying the Mearl preset...',
        );
        const status = await stagedPreset.activate();
        dependencies.onPresetStatus?.(status);
      } else await dependencies.prepareSkills!();
    } catch (error) {
      writeLine(
        `${stagedPreset ? 'Preset activation' : 'Skill preparation'}: ${error instanceof Error ? error.message : String(error)}`,
      );
      packagesOk = false;
    }
  }
  const selectedUsesSkill = lifecycleSelected.some(profile => MEARL_PROFILES[profile].usesSkill);
  const remainingSkillProfiles = (['local', 'cloud'] as const).filter(
    profile => detected.has(profile) && !lifecycleSelected.includes(profile),
  );
  let runStandaloneSkill = true;
  let presetManagedSkill = false;
  let skillOk = true;
  if (
    packagesOk &&
    selectedUsesSkill &&
    selectedUsesClient &&
    options.skipSkill !== true &&
    ((options.operation === 'uninstall' && remainingSkillProfiles.length === 0) ||
      (options.operation !== 'uninstall' && explicitTarget === undefined && !stagedPreset))
  ) {
    try {
      if (options.operation === 'uninstall') {
        const result = await (dependencies.uninstallManagedPlugins ?? uninstallManagedPlugins)({
          env,
          includeMearlSkill: true,
          runCommand: runner,
          writeLine,
          ...(options.skillPolicy ? { skillPolicy: options.skillPolicy } : {}),
        });
        if (result === 'uninstalled') runStandaloneSkill = false;
        else if (result === 'failed') {
          runStandaloneSkill = false;
          skillOk = false;
        }
      } else {
        const result = await (dependencies.installManagedPlugins ?? installManagedPlugins)({
          env,
          includeMearlSkill: true,
          mearlSkillOperation: options.operation,
          runCommand: runner,
          writeLine,
          ...(options.skillPolicy ? { skillPolicy: options.skillPolicy } : {}),
        });
        if (result === 'installed') runStandaloneSkill = false;
        else if (result === 'failed') {
          runStandaloneSkill = false;
          skillOk = false;
        }
      }
    } catch (error) {
      writeLine(
        `Managed plugin batch: ${error instanceof Error ? error.message : String(error)}; failed.`,
      );
      runStandaloneSkill = false;
      skillOk = false;
    }
  }

  if (packagesOk && skillOk && selectedUsesSkill && options.skipSkill !== true) {
    try {
      if (options.operation === 'uninstall') {
        if (remainingSkillProfiles.length > 0) {
          writeLine(`Skill: kept for ${remainingSkillProfiles.join(', ')}.`);
          writeLine(`Managed plugins: kept for ${remainingSkillProfiles.join(', ')}.`);
        } else if (runStandaloneSkill) {
          skillOk = await runSkill('uninstall', {
            env,
            yes: options.yes,
            writeLine,
            runCommand: runner,
            ...options.skillPolicy,
          });
        }
      } else if (runStandaloneSkill) {
        skillOk = await runSkill(options.operation, {
          env,
          yes: options.yes,
          writeLine,
          runCommand: runner,
          onPresetManagedSkill: () => {
            presetManagedSkill = true;
          },
          ...options.skillPolicy,
        });
      }
    } catch (error) {
      writeLine(`Skill: ${error instanceof Error ? error.message : String(error)}`);
      skillOk = false;
    }
  }

  let providersOk = true;
  if (
    packagesOk &&
    options.operation === 'update' &&
    !requestedProfiles &&
    !explicitTarget &&
    env.MEARL_AUTO_UPDATE_SEARCH_PATH === undefined &&
    env.MEARL_AUTO_UPDATE_PROFILES === undefined &&
    env.MEARL_AUTO_UPDATE_CLIENT_ROOT === undefined
  ) {
    try {
      providersOk = await (dependencies.updateProviders ?? updateInstalledProviderPackages)({
        env: options.env ?? process.env,
        registry: options.registry,
        skipSkill: options.skipSkill,
        ...(options.skillPolicy ? { skillPolicy: options.skillPolicy } : {}),
        listProviders: dependencies.listProviders,
        runCommand: runner,
        writeLine,
      });
    } catch (error) {
      writeLine(`Provider updates: ${error instanceof Error ? error.message : String(error)}`);
      providersOk = false;
    }
  }

  const missingSkill =
    options.operation === 'install' && runStandaloneSkill && !presetManagedSkill && !skillOk;
  if (packagesOk && (skillOk || missingSkill) && fullOk && providersOk) {
    // A command rejected because the preset changed must still stop setup.
    if (missingSkill) await assertManagement();
    if (removeData) {
      try {
        await (dependencies.cleanupRuntime ?? cleanupUninstalledRuntime)();
        writeLine('Mearl data directory removed (~/.mearl).');
      } catch (error) {
        writeLine(
          `Mearl data directory: ${error instanceof Error ? error.message : String(error)}`,
        );
        return false;
      }
    }
    if (!stagedPreset) {
      const operation = { install: 'installation', update: 'update', uninstall: 'uninstall' }[
        options.operation
      ];
      writeLine(`Mearl ${operation} complete.`);
    }
    if (missingSkill) {
      writeLine('Warning: The Mearl Skill is not installed.');
      if (
        env.MEARL_SKILLS_PATH ||
        options.skillPolicy?.skillBackend ||
        options.skillPolicy?.skillSource
      ) {
        writeLine('Rerun the same setup command to install the Skill.');
      } else {
        const source = SETUP_VERSION.includes('-beta.') ? MEARL_SKILL_SOURCE : 'mearlhq/mearl';
        writeLine(`To install it, run: npx skills add ${source} --skill mearl --global`);
      }
    }
    if (!stagedPreset && options.operation !== 'uninstall' && lifecycleSelected.includes('local')) {
      writeLine('Run "mearl check" to verify the browser connection.');
    }
    return true;
  }
  writeLine('Mearl setup incomplete. Review the messages above.');
  return false;
}

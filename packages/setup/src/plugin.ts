import {
  existsSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import {
  assertPluginName,
  DEPENDENCY_PLUGIN_MANAGER,
  findPluginDirectoryEntry,
  normalizePluginDependencies,
  skillManifestPath,
  readOfficialPluginCatalog,
  type PluginCatalogSelection,
  type PluginDependencyDeclaration,
  findPluginEntry,
  findPluginRegistration,
  listPluginNames,
  loadPlugin,
  OFFICIAL_PLUGIN_MANAGER,
  registerPlugin,
  resolvePluginEntry,
  unregisterPlugin,
} from '@mearl/client/plugin';
import { preserveSkillDisabled } from './skillSources.js';
import { claimPresetInstallation } from './presetInstallationLease.js';
import { ensurePluginRuntime } from './pluginRuntime.js';
import { packageRegistryEnvironment } from './npmRegistry.js';
import {
  captureSkillsCli,
  MEARL_SKILL_SOURCE,
  parseInstalledSkills,
  SKILLS_CLI_PACKAGE,
  stripAnsi,
  type InstalledSkill,
  type SetupSkillPolicy,
} from './skills.js';
import { runCommand, withOwnedCommands, type CommandRunner } from '@mearl/daemon-core';

const registrationContext = {
  options: {},
  invoke: async () => {
    throw new Error('Browser operations are not allowed during registration');
  },
  progress: () => {
    throw new Error('Progress cannot be reported during registration');
  },
};

export interface PluginSetupResult {
  entry: string;
  name: string;
}

function defaultPluginName(target: string, entry: string): string {
  const resolvedTarget = resolve(target);
  try {
    if (statSync(resolvedTarget).isDirectory()) return basename(resolvedTarget);
  } catch {
    // resolvePluginEntry provides the specific path error.
  }
  const entryDirectory = dirname(entry);
  return basename(entryDirectory) === 'scripts'
    ? basename(dirname(entryDirectory))
    : basename(entryDirectory);
}

export async function setupPlugin(
  target: string,
  requestedName?: string,
  runner: CommandRunner = runCommand,
): Promise<PluginSetupResult> {
  if (requestedName) assertPluginName(requestedName);
  const entry = resolvePluginEntry(target);
  const plugin = await loadPlugin(entry, registrationContext);
  const name = requestedName || plugin.name || defaultPluginName(target, entry);
  assertPluginName(name);
  await ensurePluginRuntime(runner);
  await plugin.setup?.({ runCommand: runner });
  return {
    entry: registerPlugin(name, entry, plugin.description, {
      hasPublicCommands: Boolean(plugin.commandHelp(name)),
      toolbox: plugin.toolbox,
      appProfiles: plugin.appProfiles,
      profileSources: plugin.profileSources,
    }),
    name,
  };
}

const isSetupManagedPlugin = (managedBy?: string): boolean =>
  managedBy === OFFICIAL_PLUGIN_MANAGER || managedBy === DEPENDENCY_PLUGIN_MANAGER;

export async function ensurePluginDependency(
  name: string,
  dependency: PluginDependencyDeclaration,
  runner: CommandRunner = runCommand,
): Promise<'existing' | 'installed'> {
  assertPluginName(name);
  const normalized = normalizePluginDependencies({ [name]: dependency })?.[name];
  if (!normalized) throw new Error(`Invalid dependency declaration for ${name}`);
  if (findPluginRegistration(name)) return 'existing';
  const lease = claimPresetInstallation();
  try {
    return await withOwnedCommands(lease.lifecycle, async () => {
      if (findPluginRegistration(name)) return 'existing' as const;
      const code = await installPlugins(
        [normalized.source, '--skill', normalized.skill, '--yes'],
        runner,
        {
          registrationManagedBy: DEPENDENCY_PLUGIN_MANAGER,
          usePresetManager: true,
          expectedPluginName: name,
          expectedDependency: normalized,
        },
      );
      if (code !== 0) throw new Error(`Plugin dependency ${name} failed to install (exit ${code})`);
      if (!findPluginRegistration(name)) {
        throw new Error(`Plugin dependency ${name} is still not registered after installation`);
      }
      return 'installed' as const;
    });
  } finally {
    lease.release();
  }
}

export async function ensureOfficialPlugin(
  name: string,
  runner: CommandRunner = runCommand,
): Promise<'existing' | 'installed'> {
  const accepted = readOfficialPluginCatalog();
  const definition = accepted?.plugins[name];
  if (!definition) throw new Error(`Unknown official plugin: ${name}`);
  const existing = findPluginRegistration(name);
  if (existing) {
    if (!accepted.selection || existing.managedBy !== OFFICIAL_PLUGIN_MANAGER) return 'existing';
    const cli = await captureSkillsCli({ runCommand: runner });
    if (
      !cli ||
      cli.selection?.path !== accepted.selection.path ||
      cli.selection.sha256 !== accepted.selection.sha256
    )
      throw new Error('PLUGIN_CATALOG_SELECTION_CHANGED');
    const declaration = cli.managedSkills[definition.skill];
    if (!declaration?.source || declaration.source !== definition.installArgs[0])
      throw new Error('PLUGIN_CATALOG_SKILL_UNDECLARED');
    const status = cli.inspectGlobal(declaration.source, definition.skill, declaration.version, {
      migrateFrom: declaration.migrateFrom,
    });
    if (status.state === 'ready') return 'existing';
    if (status.state === 'conflict') throw new Error(`${status.reason}: ${definition.skill}`);
  }
  const lease = claimPresetInstallation();
  try {
    return await withOwnedCommands(lease.lifecycle, async () => {
      const code = await installPlugins([...definition.installArgs], runner, {
        registrationManagedBy: OFFICIAL_PLUGIN_MANAGER,
        selection: accepted.selection,
        ...(accepted.selection
          ? { expectedSkill: definition.skill, expectedPluginName: name }
          : {}),
        confirm: () => {
          if (JSON.stringify(readOfficialPluginCatalog()) !== JSON.stringify(accepted))
            throw new Error('PLUGIN_CATALOG_SELECTION_CHANGED');
        },
      });
      if (code !== 0) throw new Error(`Official plugin ${name} failed to install (exit ${code})`);
      const registration = findPluginRegistration(name);
      if (!registration)
        throw new Error(`Official plugin ${name} is still not registered after installation`);
      return 'installed' as const;
    });
  } finally {
    lease.release();
  }
}

export interface PluginUninstallResult {
  entryMissing?: boolean;
  removed: boolean;
  skillName?: string;
  unregisteredNames: string[];
}

interface SkillLocation {
  directory: string;
  name: string;
  cwd?: string;
}

function globalSkill(entry: string): SkillLocation | undefined {
  const globalSkillsDirectory = join(homedir(), '.agents', 'skills');
  const relativeEntry = relative(globalSkillsDirectory, resolve(entry));
  if (
    !isAbsolute(relativeEntry) &&
    relativeEntry !== '..' &&
    !relativeEntry.startsWith(`..${sep}`)
  ) {
    const [name, ...entrySegments] = relativeEntry.split(sep);
    if (name && entrySegments.length > 0)
      return { directory: join(globalSkillsDirectory, name), name };
  }

  const sourceDirectory = dirname(dirname(resolve(entry)));
  if (basename(dirname(entry)) !== 'scripts') return undefined;
  try {
    const source = existsSync(sourceDirectory) ? realpathSync(sourceDirectory) : sourceDirectory;
    for (const name of readdirSync(globalSkillsDirectory)) {
      const directory = join(globalSkillsDirectory, name);
      let target: string;
      try {
        target = resolve(globalSkillsDirectory, readlinkSync(directory));
      } catch {
        continue;
      }
      if (target === sourceDirectory || (existsSync(target) && realpathSync(target) === source)) {
        return { directory, name };
      }
    }
  } catch {
    // When the global Skill directory is unreadable, keep the normal uninstall path for local plugins.
  }
  return undefined;
}

function projectSkill(entry: string, managedBy?: string): SkillLocation | undefined {
  if (!managedBy) return undefined;
  const absolute = resolve(entry);
  const marker = `${sep}.agents${sep}skills${sep}`;
  const markerIndex = absolute.lastIndexOf(marker);
  if (markerIndex <= 0) return undefined;
  const cwd = absolute.slice(0, markerIndex);
  if (resolve(cwd) === resolve(homedir())) return undefined;
  const [name, scripts, filename, ...remaining] = absolute
    .slice(markerIndex + marker.length)
    .split(sep);
  if (
    !name ||
    scripts !== 'scripts' ||
    !['main.mjs', 'main.py'].includes(filename) ||
    remaining.length > 0
  )
    return undefined;
  return { directory: join(cwd, '.agents', 'skills', name), name, cwd };
}

export async function uninstallPlugin(
  name: string,
  runner: CommandRunner = runCommand,
  options: {
    preserveRegistrationsOutsideManager?: string;
    env?: NodeJS.ProcessEnv;
    skillBackend?: SetupSkillPolicy['skillBackend'];
  } = {},
): Promise<PluginUninstallResult> {
  assertPluginName(name);
  const entry = findPluginEntry(name);
  if (!entry) return { removed: false, unregisteredNames: [] };

  const entryMissing = !existsSync(entry);
  const managedBy = findPluginRegistration(name)?.managedBy;
  const managedSkill = projectSkill(entry, managedBy) ?? globalSkill(entry);
  if (!managedSkill) {
    unregisterPlugin(name);
    return {
      ...(entryMissing ? { entryMissing: true } : {}),
      removed: true,
      unregisteredNames: [name],
    };
  }

  const { directory: skillDirectory, name: skillName } = managedSkill;
  const unregisteredNames = listPluginNames().filter(pluginName => {
    try {
      const candidate = findPluginEntry(pluginName);
      if (!candidate) return false;
      const candidateSkill = projectSkill(candidate, 'skills') ?? globalSkill(candidate);
      return candidateSkill?.directory === skillDirectory;
    } catch {
      return false;
    }
  });
  if (
    options.preserveRegistrationsOutsideManager &&
    unregisteredNames.some(
      pluginName =>
        findPluginRegistration(pluginName)?.managedBy !==
        options.preserveRegistrationsOutsideManager,
    )
  ) {
    unregisterPlugin(name);
    return { removed: true, unregisteredNames: [name] };
  }
  const cliOptions = { env: options.env, runCommand: runner };
  const entryCli = isSetupManagedPlugin(managedBy)
    ? undefined
    : await captureSkillsCli({
        ...cliOptions,
        selection: 'entry',
        ...(managedBy ? { skillBackend: options.skillBackend } : {}),
      });
  const cli =
    !managedBy || entryCli?.id === managedBy ? entryCli : await captureSkillsCli(cliOptions);
  if (!cli) throw new Error('skills or npx not found; the plugin registration is kept.');
  if (managedBy && !isSetupManagedPlugin(managedBy) && cli.id !== managedBy)
    throw new Error(
      `This plugin was installed by ${managedBy}; uninstall it with the matching setup entry or Preset. The plugin registration is kept.`,
    );
  let placeholderCreated = false;
  if (!existsSync(skillDirectory)) {
    mkdirSync(dirname(skillDirectory), { recursive: true, mode: 0o700 });
    try {
      mkdirSync(skillDirectory, { mode: 0o700 });
      placeholderCreated = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  let removed: Awaited<ReturnType<CommandRunner>>;
  try {
    removed = await cli.run(
      ['remove', skillName, ...(managedSkill.cwd ? [] : ['--global']), '--yes'],
      { tee: true, ...(managedSkill.cwd ? { cwd: managedSkill.cwd } : {}) },
    );
  } catch (error) {
    throw new Error(
      `skills remove ${skillName} failed: ${error instanceof Error ? error.message : String(error)}; the plugin registration is kept.`,
      { cause: error },
    );
  } finally {
    if (placeholderCreated) {
      try {
        rmdirSync(skillDirectory);
      } catch {
        /* skills removed, or new content appeared in the directory. */
      }
    }
  }
  if (removed.code !== 0) {
    throw new Error(
      `skills remove ${skillName} failed (exit ${removed.code}); the plugin registration is kept.`,
    );
  }

  if (
    /Failed to remove\s+[1-9]\d*\s+skills?/i.test(
      stripAnsi(`${removed.stdout}\n${removed.stderr}`),
    ) ||
    existsSync(skillDirectory)
  ) {
    throw new Error(
      `skills remove ${skillName} did not complete; the plugin registration is kept.`,
    );
  }

  for (const pluginName of unregisteredNames) unregisterPlugin(pluginName);
  return {
    ...(entryMissing ? { entryMissing: true } : {}),
    removed: true,
    skillName,
    unregisteredNames,
  };
}

/** The Skills Installed block lists successful paths; the count check prevents missed registrations when the output changes. */
export function parseInstalledPluginPaths(output: string, listed: InstalledSkill[] = []): string[] {
  const paths: string[] = [];
  let expected = 0;
  let inResult = false;
  for (const line of stripAnsi(output).split(/\r?\n/)) {
    const heading = line.match(/\bInstalled (\d+) skills?\b/);
    if (heading) {
      expected += Number(heading[1]);
      inResult = true;
      continue;
    }
    if (!inResult) continue;
    if (/[╰└├]/.test(line)) {
      inResult = false;
      continue;
    }
    const item = line.trim().match(/^[│|]?\s*✓\s+(.+?)\s*[│|]?$/);
    if (!item) continue;
    const value = item[1].trim().replaceAll('\\', '/');
    const copied = value.match(/^(.+?) \(copied\)$/);
    const matches = copied
      ? listed.filter(skill => skill.scope === 'global' && skill.name === copied[1])
      : [];
    if (copied && matches.length !== 1)
      throw new Error(
        'Cannot confirm the installed path of the copied Skill from the Skills JSON manifest.',
      );
    const installedPath = copied ? matches[0].path : value;
    const skillPath = resolve(
      installedPath.startsWith('~/') ? join(homedir(), installedPath.slice(2)) : installedPath,
    );
    if (dirname(skillPath) !== join(homedir(), '.agents', 'skills')) {
      throw new Error(
        `Unrecognized global skill install path: ${item[1]}. Register it with setup plugin [name] <path>.`,
      );
    }
    paths.push(skillPath);
  }
  if (paths.length !== expected)
    throw new Error(
      'Unrecognized Skills install result format; register it with setup plugin [name] <path>.',
    );
  return [...new Set(paths)];
}

const BARE_SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*$/i;

function parseInstallFlags(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    strict: false,
    allowPositionals: true,
    options: {
      agent: { type: 'string', short: 'a' },
      all: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      json: { type: 'boolean' },
      list: { type: 'boolean', short: 'l' },
      skill: { type: 'string', short: 's', multiple: true },
      yes: { type: 'boolean', short: 'y' },
    },
  });
  const query = Boolean(values.help || values.list);
  const hasSkill = Boolean(
    values.skill?.some(
      name => typeof name === 'string' && /^[^-]/.test(name.replace(/^=/, '').trim()),
    ),
  );
  return { values, positionals, query, hasSkill };
}

/**
 * Expand shorthand Skill names (or `--skill <name>` without a repository) against the
 * distribution's default Skill source while leaving explicit repositories, URLs and local paths intact.
 */
export function normalizePluginInstallArgs(
  args: string[],
  defaultSkillSource: string = MEARL_SKILL_SOURCE,
): string[] {
  if (args.length === 0) return args;
  const { positionals, query, hasSkill } = parseInstallFlags(args);
  if (query) return args;
  if (positionals.length === 0) {
    return hasSkill ? [defaultSkillSource, ...args] : args;
  }
  let leadingEnd = 0;
  while (leadingEnd < args.length && !args[leadingEnd].startsWith('-')) {
    leadingEnd += 1;
  }
  const leading = args.slice(0, leadingEnd);
  if (
    !hasSkill &&
    leading.length > 0 &&
    leading.every(token => BARE_SKILL_NAME_PATTERN.test(token) && !existsSync(token))
  ) {
    return [
      defaultSkillSource,
      ...leading.flatMap(skill => ['--skill', skill]),
      ...args.slice(leadingEnd),
    ];
  }
  return args;
}

export async function installPlugins(
  rawArgs: string[],
  runner: CommandRunner = runCommand,
  options: {
    registrationManagedBy?: string;
    env?: NodeJS.ProcessEnv;
    selection?: PluginCatalogSelection;
    expectedSkill?: string;
    expectedDependency?: PluginDependencyDeclaration;
    expectedPluginName?: string;
    confirm?: () => void | Promise<void>;
    skillBackend?: SetupSkillPolicy['skillBackend'];
    skillSource?: SetupSkillPolicy['skillSource'];
    usePresetManager?: boolean;
    registry?: string;
  } = {},
): Promise<number> {
  if (rawArgs.includes('--')) {
    throw new Error(
      'plugin install does not support the -- argument separator, so that the global install option takes effect.',
    );
  }
  const args = normalizePluginInstallArgs(rawArgs, options.skillSource ?? MEARL_SKILL_SOURCE);
  const cli = await captureSkillsCli({
    env: options.registry
      ? packageRegistryEnvironment(SKILLS_CLI_PACKAGE, options.env ?? process.env, options.registry)
      : options.env,
    runCommand: runner,
    skillBackend: options.skillBackend,
    selection:
      options.selection || options.expectedSkill || options.usePresetManager ? undefined : 'entry',
  });
  if (!cli) throw new Error('skills or npx not found; check your Node.js installation.');
  if (
    options.selection &&
    (cli.selection?.path !== options.selection.path ||
      cli.selection.sha256 !== options.selection.sha256)
  )
    throw new Error('PLUGIN_CATALOG_SELECTION_CHANGED');
  const declaration = options.expectedSkill ? cli.managedSkills[options.expectedSkill] : undefined;
  if (options.expectedSkill && (!declaration?.source || declaration.source !== args[0]))
    throw new Error('PLUGIN_CATALOG_SKILL_UNDECLARED');
  const expectedSkillName = options.expectedSkill ?? options.expectedDependency?.skill;
  const expectedSkillSource = options.expectedSkill
    ? declaration?.source
    : options.expectedDependency?.source;
  const expectedSkillVersion = options.expectedSkill
    ? declaration?.version
    : options.expectedDependency?.version;
  const verifySkill = (registered = false) => {
    if (!expectedSkillName || !expectedSkillSource) return;
    const status = cli.inspectGlobal(expectedSkillSource, expectedSkillName, expectedSkillVersion);
    if (status.state !== 'ready' && (registered || status.state !== 'registration'))
      throw new Error(`${status.reason}: ${expectedSkillName}`);
  };
  const assertSource = () => {
    if (!expectedSkillName || !expectedSkillSource) return;
    const status = cli.inspectGlobal(expectedSkillSource, expectedSkillName, expectedSkillVersion, {
      migrateFrom:
        options.expectedSkill && options.registrationManagedBy === OFFICIAL_PLUGIN_MANAGER
          ? declaration?.migrateFrom
          : undefined,
    });
    if (status.state === 'conflict') throw new Error(`${status.reason}: ${expectedSkillName}`);
  };
  assertSource();
  await options.confirm?.();
  assertSource();
  const { values, query, hasSkill } = parseInstallFlags(args);
  const installArgs = ['add', ...args, '--global'];
  // Automatic registration reads the Skills manager's text installation summary.
  if (hasSkill && !query && !values.json && !values.all && !values.yes) {
    installArgs.push('--yes');
  }
  const runInstall = () => cli.run(installArgs, { tee: true });
  const installed = await (expectedSkillName
    ? preserveSkillDisabled(join(homedir(), '.agents', 'skills', expectedSkillName), runInstall)
    : runInstall());
  if (installed.code !== 0) return installed.code;
  await options.confirm?.();
  const output = `${installed.stdout ?? ''}\n${installed.stderr ?? ''}`;
  let listed: InstalledSkill[] = [];
  if (/✓[^\n]*\(copied\)/.test(stripAnsi(output))) {
    const result = await cli.run(['list', '--global', '--json'], { capture: true });
    if (result.code !== 0)
      throw new Error('Cannot read the Skills JSON manifest; the plugin is not registered yet.');
    listed = parseInstalledSkills(result.stdout);
  }
  const paths = parseInstalledPluginPaths(output, listed);
  if (expectedSkillName) {
    if (paths.length !== 1 || paths[0] !== join(homedir(), '.agents', 'skills', expectedSkillName))
      throw new Error(
        options.expectedSkill
          ? 'PLUGIN_CATALOG_SKILL_RESULT_MISMATCH'
          : 'PLUGIN_DEPENDENCY_SKILL_RESULT_MISMATCH',
      );
    verifySkill();
  }
  if (paths.length === 0) {
    if (args.length === 0 || query || /\b(?:installation\s+)?cancel(?:led|ed)\b/i.test(output))
      return 0;
    throw new Error(
      'Skills installed successfully but the result is unrecognized; register it with setup plugin [name] <path>.',
    );
  }

  const plugins = new Map<
    string,
    {
      description?: string;
      entry: string;
      hasPublicCommands: boolean;
      toolbox?: Awaited<ReturnType<typeof loadPlugin>>['toolbox'];
      appProfiles?: Awaited<ReturnType<typeof loadPlugin>>['appProfiles'];
      profileSources?: Record<string, string>;
      setup?: Awaited<ReturnType<typeof loadPlugin>>['setup'];
    }
  >();
  for (const skillPath of paths) {
    if (!statSync(skillManifestPath(skillPath) ?? join(skillPath, 'SKILL.md')).isFile())
      throw new Error(`Install result is missing SKILL.md: ${skillPath}`);
    const entry = findPluginDirectoryEntry(skillPath);
    if (!entry) continue;
    const plugin = await loadPlugin(entry, registrationContext);
    const name = plugin.name || basename(skillPath);
    assertPluginName(name);
    if (options.expectedPluginName && name !== options.expectedPluginName)
      throw new Error(
        options.expectedSkill
          ? 'PLUGIN_CATALOG_ALIAS_MISMATCH'
          : 'PLUGIN_DEPENDENCY_ALIAS_MISMATCH',
      );
    if (plugins.has(name))
      throw new Error(
        `Multiple skills use the plugin name ${name}; adjust the entry's name metadata.`,
      );
    plugins.set(name, {
      entry,
      setup: plugin.setup,
      hasPublicCommands: Boolean(plugin.commandHelp(name)),
      description: plugin.description,
      ...(plugin.toolbox ? { toolbox: plugin.toolbox } : {}),
      appProfiles: plugin.appProfiles,
      profileSources: plugin.profileSources,
    });
  }
  if (plugins.size === 0) {
    console.error(
      'No plugin entry found at scripts/main.mjs or scripts/main.py; register a custom entry with setup plugin [name] <path>.',
    );
    return 0;
  }
  if (options.registry) await ensurePluginRuntime(runner, options.registry);
  else await ensurePluginRuntime(runner);
  for (const [
    name,
    { entry, description, toolbox, appProfiles, profileSources, hasPublicCommands, setup },
  ] of plugins) {
    await options.confirm?.();
    verifySkill();
    const hasUserRegistration = () => {
      const existing = findPluginRegistration(name);
      return (
        options.registrationManagedBy &&
        existing &&
        existing.managedBy !== options.registrationManagedBy
      );
    };
    if (hasUserRegistration()) {
      console.error(`Plugin ${name}: existing user registration kept.`);
      continue;
    }
    if (setup) {
      await setup({ runCommand: runner });
      await options.confirm?.();
      verifySkill();
      if (hasUserRegistration()) {
        console.error(`Plugin ${name}: existing user registration kept.`);
        continue;
      }
    }
    registerPlugin(name, entry, description, {
      hasPublicCommands,
      managedBy: options.registrationManagedBy ?? (cli.id === 'skills' ? undefined : cli.id),
      ...(toolbox ? { toolbox } : {}),
      appProfiles,
      profileSources,
    });
    console.error(
      `Plugin ${name} registered: ${entry}${hasPublicCommands ? `\nRun: mearl ${name} --help` : toolbox ? '\nOpen in Mearl toolbox.' : ''}`,
    );
  }
  verifySkill(true);
  return 0;
}

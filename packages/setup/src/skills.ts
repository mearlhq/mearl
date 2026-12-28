import path from 'node:path';
import { satisfies } from 'semver';
import { SETUP_NODE_RANGE, SETUP_VERSION } from './setupVersion.js';
import { homedir } from 'node:os';
import { NodeCapabilityRegistry } from '@mearl/daemon-core/capabilities';
import {
  inspectGlobalSkill,
  readTrackedSkillSources,
  type TrackedSkillSource,
} from './skillSources.js';
import type { PluginCatalogSelection } from '@mearl/client/plugin';
import type { ResolvedComponent } from '@mearl/preset';
import { resolveEnabledPresetComponents } from '@mearl/preset';
import { PresetInstallationStore } from './presetStore.js';
import { OFFICIAL_NPM_REGISTRY } from './npmRegistry.js';
import {
  findExecutable,
  isExecutable,
  npmExecEnvironment,
  prependCommandPath,
  prependNodePath,
  runCommand,
  type CommandRunner,
  type CommandResult,
  type RunCommandOptions,
} from '@mearl/daemon-core';

export const SKILLS_CLI_PACKAGE = 'skills';
export const MEARL_SKILL_SOURCE = SETUP_VERSION.includes('-beta.')
  ? `https://github.com/mearlhq/mearl/tree/v${SETUP_VERSION}`
  : 'https://github.com/mearlhq/mearl';
const COMMAND_TIMEOUT_MS = 120_000;
const ANSI_ESCAPE_PATTERN = new RegExp(String.raw`\u001B\[[0-?]*[ -/]*[@-~]`, 'g');

export interface ResolveSkillsOptions {
  env?: NodeJS.ProcessEnv;
  existsSync?: (filePath: string) => boolean;
  platform?: NodeJS.Platform;
  processExecPath?: string;
}

export interface SetupSkillBackend {
  id: string;
  cli: SkillsCli['run'];
  normalizeSource?: (source: string, sourceType?: string) => string;
  readSources?: typeof readTrackedSkillSources;
}

export interface SetupSkillPolicy {
  skillBackend?: (host: {
    env: Readonly<NodeJS.ProcessEnv>;
    runCommand: CommandRunner;
  }) => SetupSkillBackend;
  skillSource?: string;
}

export function stripAnsi(value: string): string {
  return value.replace(ANSI_ESCAPE_PATTERN, '');
}

const NODE_VERSION_FOOTER_PATTERN = /\bNode\.js v(\d+\.\d+\.\d+)\b/;

export function formatUnsupportedSkillNodeError(
  detail: string,
  runtimeNodeVersion: string = process.versions.node,
): string | undefined {
  const reportedVersion = detail.match(NODE_VERSION_FOOTER_PATTERN)?.[1];
  const candidate = reportedVersion ?? runtimeNodeVersion;
  if (!candidate || satisfies(candidate, SETUP_NODE_RANGE)) return undefined;
  return `Node.js v${candidate} is unsupported (requires ${SETUP_NODE_RANGE}). Upgrade Node.js and rerun "npx @mearl/setup".`;
}

export function resolveSkillsExecutable(options: ResolveSkillsOptions = {}): string | null {
  const candidate = (options.env ?? process.env).MEARL_SKILLS_PATH;
  const exists =
    options.existsSync ?? (file => isExecutable(file, options.platform ?? process.platform));
  return candidate && exists(candidate) ? candidate : null;
}

interface SkillsInvocation {
  command: string;
  argsPrefix: string[];
  env: NodeJS.ProcessEnv;
}

export function resolveSkillsInvocation(
  options: ResolveSkillsOptions = {},
): SkillsInvocation | null {
  const env = options.env ?? process.env;
  const executable = resolveSkillsExecutable(options);
  if (executable) {
    return {
      command: executable,
      argsPrefix: [],
      env: prependNodePath(prependCommandPath(executable, env)),
    };
  }

  const processExecPath = options.processExecPath ?? process.execPath;
  const npx = findExecutable('npx', {
    env,
    existsSync: options.existsSync,
    platform: options.platform,
    extraDirectories: [path.dirname(processExecPath)],
  });
  if (!npx) return null;
  return {
    command: npx,
    argsPrefix: ['-y', `--package=${SKILLS_CLI_PACKAGE}`, '--', 'skills'],
    env: npmExecEnvironment(
      prependNodePath(
        prependCommandPath(npx, {
          ...env,
          npm_config_registry:
            env.npm_config_registry ?? env.NPM_CONFIG_REGISTRY ?? OFFICIAL_NPM_REGISTRY,
        }),
        processExecPath,
      ),
    ),
  };
}

export interface SkillsCli {
  id: string;
  managedSkills: Readonly<Record<string, ResolvedComponent>>;
  selection?: PluginCatalogSelection;
  inspectGlobal: typeof inspectGlobalSkill;
  readGlobalSources: () => TrackedSkillSource[];
  run(
    args: string[],
    options?: Pick<RunCommandOptions, 'capture' | 'tee' | 'cwd' | 'timeoutMs'>,
  ): Promise<CommandResult>;
}

/** Only the selected manager module is needed; browser and Provider factories stay in their hosts. */
export async function captureSkillsCli(
  options: ResolveSkillsOptions &
    SetupSkillPolicy & {
      runCommand?: CommandRunner;
      selection?: 'entry' | 'mearl';
      onPresetManagedSkill?: () => void;
    } = {},
): Promise<SkillsCli | undefined> {
  const env = options.env ?? process.env;
  const runner = options.runCommand ?? runCommand;
  if (options.selection === 'entry') return entrySkillsCli(options, runner, env);
  const directory = env.MEARL_CAPABILITY_DIR || path.join(homedir(), '.mearl', 'capabilities');
  const current = await new PresetInstallationStore({ directory }).current({
    verifyResources: false,
  });
  const managedSkills = Object.fromEntries(
    resolveEnabledPresetComponents(
      'skills',
      current.preset?.skills ?? {},
      current.receipt?.overrides,
    ),
  );
  if (options.selection === 'mearl') {
    if (!managedSkills.mearl) return entrySkillsCli(options, runner, env);
    options.onPresetManagedSkill?.();
  }
  const registry = new NodeCapabilityRegistry(
    { env: Object.freeze({ ...env }), runCommand: runner },
    directory,
    { hooks: ['skills.manager'] },
  );
  await registry.refresh();
  if (
    current.activation?.revision !== registry.revision ||
    current.activation?.installationRevision !== registry.installationRevision
  )
    throw new Error('SKILL_MANAGER_CHANGED');
  const readSources: typeof readTrackedSkillSources = (scope, cwd) =>
    readTrackedSkillSources(scope, cwd, { env });
  const selection = current.rawHash
    ? { path: path.resolve(directory, 'active-node.json'), sha256: current.rawHash }
    : undefined;
  const managerFactory = registry.get<
    () =>
      | {
          id: string;
          cli?: SkillsCli['run'];
          normalizeSource?: (source: string, sourceType?: string) => string;
          readSources?: typeof readTrackedSkillSources;
        }
      | undefined
  >('skills.manager');
  const backend = managerFactory
    ? managerFactory()
    : options.skillBackend?.({ env, runCommand: runner });
  if (backend !== undefined) {
    if (backend?.readSources !== undefined && typeof backend.readSources !== 'function')
      throw new Error('Invalid Skill source reader');
    if (
      !backend ||
      typeof backend.id !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(backend.id) ||
      typeof backend.cli !== 'function'
    )
      throw new Error('The selected Skill manager requires a preset update for CLI operations');
    return {
      id: backend.id,
      managedSkills,
      selection,
      inspectGlobal: (source, name, version, inspection) =>
        inspectGlobalSkill(source, name, version, {
          migrateFrom: inspection?.migrateFrom,
          externalManager: true,
          normalizeSource: backend.normalizeSource,
          readSources: backend.readSources ?? readSources,
        }),
      readGlobalSources: () => (backend.readSources ?? readSources)('global'),
      run: async (args, settings) => {
        const result = await backend.cli!([...args], settings);
        if (
          !result ||
          !Number.isInteger(result.code) ||
          typeof result.stdout !== 'string' ||
          typeof result.stderr !== 'string'
        )
          throw new Error('Invalid Skill manager CLI result');
        return result;
      },
    };
  }
  const invocation = resolveSkillsInvocation(options);
  if (!invocation) return undefined;
  return {
    id: 'skills',
    managedSkills,
    selection,
    inspectGlobal: (source, name, version, inspection) =>
      inspectGlobalSkill(source, name, version, {
        migrateFrom: inspection?.migrateFrom,
        readSources,
      }),
    readGlobalSources: () => readSources('global'),
    run: (args, settings) =>
      runner(invocation.command, [...invocation.argsPrefix, ...args], {
        ...settings,
        env: invocation.env,
      }),
  };
}

function entrySkillsCli(
  options: ResolveSkillsOptions & SetupSkillPolicy,
  runner: CommandRunner,
  env: NodeJS.ProcessEnv,
): SkillsCli | undefined {
  const backend = options.skillBackend?.({ env, runCommand: runner });
  const readSources: typeof readTrackedSkillSources = (scope, cwd, settings) =>
    readTrackedSkillSources(scope, cwd, { ...settings, env });
  const invocation = backend ? undefined : resolveSkillsInvocation(options);
  if (!backend && !invocation) return;
  return {
    id: backend?.id ?? SKILLS_CLI_PACKAGE,
    managedSkills: {},
    inspectGlobal: (source, name, version, inspection) =>
      inspectGlobalSkill(source, name, version, {
        ...inspection,
        externalManager: backend !== undefined,
        normalizeSource: backend?.normalizeSource,
        readSources: backend?.readSources ?? readSources,
      }),
    readGlobalSources: () => (backend?.readSources ?? readSources)('global'),
    run: backend
      ? (args, settings) => backend.cli(args, settings)
      : (args, settings) =>
          runner(invocation!.command, [...invocation!.argsPrefix, ...args], {
            ...settings,
            env: invocation!.env,
          }),
  };
}

export interface InstalledSkill {
  name: string;
  path: string;
  scope: 'global' | 'project';
}

export function parseInstalledSkills(output: string): InstalledSkill[] {
  const value: unknown = JSON.parse(stripAnsi(output).trim());
  if (!Array.isArray(value)) throw new Error('Skills returned an invalid skill list');
  const installed: InstalledSkill[] = [];
  for (const item of value) {
    if (!item || typeof item.name !== 'string' || !['global', 'project'].includes(item.scope))
      throw new Error('Skills returned an invalid skill list');
    if (item.status === 'missing' && item.path === null) continue;
    if (typeof item.path !== 'string') throw new Error('Skills returned an invalid skill list');
    installed.push(item);
  }
  return installed;
}

export function parseGlobalMearlSkillPaths(output: string): string[] {
  const parsed = parseInstalledSkills(output);
  return [
    ...new Set(
      parsed.flatMap((skill: InstalledSkill) =>
        skill.name === 'mearl' &&
        skill.scope === 'global' &&
        typeof skill.path === 'string' &&
        skill.path.trim()
          ? [skill.path.trim()]
          : [],
      ),
    ),
  ];
}

export type MearlSkillOperation = 'install' | 'update' | 'uninstall';

export async function runGlobalMearlSkillOperation(
  operation: MearlSkillOperation,
  options: ResolveSkillsOptions &
    SetupSkillPolicy & {
      runCommand?: CommandRunner;
      yes?: boolean;
      writeLine?: (line: string) => void;
      onPresetManagedSkill?: () => void;
    } = {},
): Promise<boolean> {
  const runner = options.runCommand ?? runCommand;
  const writeLine = options.writeLine ?? (line => console.error(line));
  let cli: SkillsCli | undefined;
  try {
    cli = await captureSkillsCli({ ...options, runCommand: runner, selection: 'mearl' });
  } catch (error) {
    writeLine(`Skill: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
  if (!cli) {
    writeLine('Skill: skills and npx are both unavailable.');
    return false;
  }

  if (operation !== 'uninstall' && cli.managedSkills.mearl) {
    const owned = cli.managedSkills.mearl;
    let status: ReturnType<typeof inspectGlobalSkill>;
    try {
      status = cli.inspectGlobal(owned.source!, 'mearl', owned.version);
    } catch (error) {
      writeLine(`Skill: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
    if (status.state !== 'ready') {
      writeLine(`Skill: preset-managed Mearl requires preset apply/update (${status.reason}).`);
      return false;
    }
    return true;
  }
  const run = async (args: string[], capture: boolean) => {
    try {
      return await cli.run(args, {
        capture,
        timeoutMs: COMMAND_TIMEOUT_MS,
      });
    } catch (error) {
      writeLine(`Skill: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  const commandDetail = (result: CommandResult) =>
    stripAnsi(`${result.stdout}\n${result.stderr}`).trim();
  const listMearlPaths = async (): Promise<string[] | null> => {
    const listed = await run(['list', '--global', '--json'], true);
    if (!listed) return null;
    if (listed.code !== 0) {
      writeLine(`Skill: unable to list global skills (exit ${listed.code}).`);
      const detail = stripAnsi(listed.stderr || listed.stdout).trim();
      if (detail) writeLine(detail);
      return null;
    }
    try {
      return parseGlobalMearlSkillPaths(listed.stdout);
    } catch (error) {
      writeLine(`Skill: ${error instanceof Error ? error.message : String(error)}.`);
      return null;
    }
  };
  const installArgs = [
    'add',
    options.skillSource ?? MEARL_SKILL_SOURCE,
    '--skill',
    'mearl',
    '--global',
    '--yes',
  ];
  if (operation === 'install') {
    if (
      !satisfies(process.versions.node, SETUP_NODE_RANGE) &&
      !options.skillBackend &&
      !resolveSkillsExecutable(options)
    ) {
      writeLine(
        `Skill: Node.js ${process.version} is unsupported. Upgrade to Node.js ${SETUP_NODE_RANGE}.`,
      );
      return false;
    }
    writeLine('Installing the Mearl Skill...');
    const installed = await run(installArgs, options.yes === true);
    if (!installed) return false;
    if (installed.code !== 0) {
      const detail = commandDetail(installed);
      if (detail) writeLine(detail);
      writeLine(`Skill: install failed (exit ${installed.code}).`);
      return false;
    }
    const installedPaths = await listMearlPaths();
    if (!installedPaths || installedPaths.length === 0) {
      const detail = commandDetail(installed);
      if (detail) writeLine(detail);
      writeLine('Skill: installation finished without a tracked global mearl skill.');
      return false;
    }
    return true;
  }

  const paths = await listMearlPaths();
  if (!paths) return false;
  if (paths.length === 0) return true;

  writeLine(operation === 'update' ? 'Updating the Mearl Skill...' : 'Removing the Mearl Skill...');
  const args = operation === 'update' ? installArgs : ['remove', 'mearl', '--global', '--yes'];
  const result = await run(args, true);
  if (!result) return false;
  const detail = commandDetail(result);
  if (result.code !== 0) {
    if (detail) writeLine(detail);
    writeLine(`Skill: ${operation} failed (exit ${result.code}).`);
    return false;
  }
  if (
    /Failed to (?:update|remove)\s+[1-9]\d*\s+skills?/i.test(detail) ||
    (operation === 'update' && !/\bInstalled [1-9]\d* skills?\b/.test(detail))
  ) {
    if (detail) writeLine(detail);
    writeLine(`Skill: ${operation} failed.`);
    return false;
  }
  const remainingPaths = await listMearlPaths();
  if (
    !remainingPaths ||
    (operation === 'uninstall' ? remainingPaths.length !== 0 : remainingPaths.length === 0)
  ) {
    if (detail) writeLine(detail);
    writeLine(`Skill: ${operation} did not reach the expected installation state.`);
    return false;
  }
  return true;
}

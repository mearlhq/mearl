import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir, keyedConfigFile, runCommand, type CommandRunner } from '@mearl/daemon-core';
import type { InstalledProviderManifest, ProviderSkillMetadata } from '@mearl/provider/host';
import {
  captureSkillsCli,
  parseInstalledSkills,
  stripAnsi,
  type SetupSkillPolicy,
  type SkillsCli,
} from './skills.js';
import type { TrackedSkillSource } from './skillSources.js';

const PROVIDER_SKILL_RECEIPTS_SUBDIR = 'providers/skills';
const COMMAND_TIMEOUT_MS = 120_000;

export interface ProviderSkillReceipt {
  providerId: string;
  packageName: string;
  name: string;
  path: string;
  /** Canonical path resolved at install time so symlinked global stores match after replacement/removal. */
  realPath?: string;
}

export interface ProviderSkillSyncResult {
  status: 'installed' | 'updated' | 'removed' | 'skipped' | 'warning';
  name?: string;
  message?: string;
}

export interface ProviderSkillOperationOptions {
  env?: NodeJS.ProcessEnv;
  runCommand?: CommandRunner;
  skillPolicy?: SetupSkillPolicy;
  captureSkills?: typeof captureSkillsCli;
  skipSkill?: boolean;
}

function receiptFile(providerId: string): string {
  return keyedConfigFile(PROVIDER_SKILL_RECEIPTS_SUBDIR, providerId);
}

export function readProviderSkillReceipt(providerId: string): ProviderSkillReceipt | undefined {
  const file = receiptFile(providerId);
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) return undefined;
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ProviderSkillReceipt>;
    if (
      parsed &&
      typeof parsed.providerId === 'string' &&
      parsed.providerId === providerId &&
      typeof parsed.packageName === 'string' &&
      parsed.packageName.trim() &&
      typeof parsed.name === 'string' &&
      parsed.name.trim() &&
      typeof parsed.path === 'string' &&
      isAbsolute(parsed.path) &&
      (parsed.realPath === undefined ||
        (typeof parsed.realPath === 'string' && isAbsolute(parsed.realPath)))
    ) {
      return {
        providerId: parsed.providerId,
        packageName: parsed.packageName,
        name: parsed.name,
        path: parsed.path,
        ...(parsed.realPath ? { realPath: parsed.realPath } : {}),
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function writeProviderSkillReceipt(receipt: ProviderSkillReceipt): void {
  const file = receiptFile(receipt.providerId);
  ensureDir(dirname(file));
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export function deleteProviderSkillReceipt(providerId: string): void {
  rmSync(receiptFile(providerId), { force: true });
}

function tryRealpath(filePath: string): string | undefined {
  try {
    return realpathSync(filePath);
  } catch {
    return undefined;
  }
}

function normalizeLocalPath(value: string): string | undefined {
  let candidate = value;
  if (candidate.startsWith('file:')) {
    try {
      candidate = fileURLToPath(candidate);
    } catch {
      return undefined;
    }
  }
  return isAbsolute(candidate) ? resolve(candidate) : undefined;
}

function matchesLocalSkillPath(expectedPath: string, trackedSource: string): boolean {
  const expected = normalizeLocalPath(expectedPath);
  const actual = normalizeLocalPath(trackedSource);
  if (!expected || !actual) return false;
  if (expected === actual) return true;
  const expectedReal = tryRealpath(expected);
  const actualReal = tryRealpath(actual);
  return Boolean(expectedReal && actualReal && expectedReal === actualReal);
}

function matchesAnyOwnedPath(ownedPaths: readonly string[], trackedSource: string): boolean {
  return ownedPaths.some(path => matchesLocalSkillPath(path, trackedSource));
}

function readTrackedGlobalSource(cli: SkillsCli, name: string): TrackedSkillSource | undefined {
  return cli.readGlobalSources().find(source => source.name === name);
}

async function listGlobalSkills(cli: SkillsCli) {
  const result = await cli.run(['list', '--global', '--json'], {
    capture: true,
    timeoutMs: COMMAND_TIMEOUT_MS,
  });
  if (result.code !== 0) {
    const detail = stripAnsi(result.stderr || result.stdout).trim();
    throw new Error(detail || `unable to list global skills (exit ${result.code})`);
  }
  return parseInstalledSkills(result.stdout).filter(skill => skill.scope === 'global');
}

async function captureProviderSkillsCli(
  options: ProviderSkillOperationOptions,
): Promise<{ cli?: SkillsCli; warning?: string }> {
  try {
    const cli = await (options.captureSkills ?? captureSkillsCli)({
      ...options.skillPolicy,
      env: options.env,
      runCommand: options.runCommand ?? runCommand,
    });
    if (!cli) return { warning: 'skills and npx are both unavailable' };
    return { cli };
  } catch (error) {
    return { warning: error instanceof Error ? error.message : String(error) };
  }
}

async function removeOwnedGlobalSkill(
  cli: SkillsCli,
  target: { providerId: string; name: string; ownedPaths: readonly string[] },
): Promise<ProviderSkillSyncResult> {
  if (cli.managedSkills[target.name]) {
    deleteProviderSkillReceipt(target.providerId);
    return {
      status: 'warning',
      name: target.name,
      message: `Global Skill ${target.name} is managed by the active Preset; left untouched.`,
    };
  }
  const installed = await listGlobalSkills(cli);
  if (!installed.some(skill => skill.name === target.name)) {
    deleteProviderSkillReceipt(target.providerId);
    return { status: 'skipped', name: target.name };
  }
  const tracked = readTrackedGlobalSource(cli, target.name);
  if (tracked && !matchesAnyOwnedPath(target.ownedPaths, tracked.source)) {
    deleteProviderSkillReceipt(target.providerId);
    return {
      status: 'warning',
      name: target.name,
      message: `Global Skill ${target.name} is managed by another source; left untouched.`,
    };
  }
  const result = await cli.run(['remove', target.name, '--global', '--yes'], {
    capture: true,
    timeoutMs: COMMAND_TIMEOUT_MS,
  });
  const detail = stripAnsi(`${result.stdout}\n${result.stderr}`).trim();
  if (result.code !== 0 || /Failed to remove\s+[1-9]\d*\s+skills?/i.test(detail)) {
    return {
      status: 'warning',
      name: target.name,
      message: detail || `failed to remove Skill ${target.name} (exit ${result.code})`,
    };
  }
  deleteProviderSkillReceipt(target.providerId);
  return { status: 'removed', name: target.name };
}

export async function syncProviderCompanionSkill(
  params: {
    providerId: string;
    packageName: string;
    nextSkill?: ProviderSkillMetadata;
    previousSkill?: ProviderSkillMetadata;
  },
  options: ProviderSkillOperationOptions = {},
): Promise<ProviderSkillSyncResult | undefined> {
  if (options.skipSkill) return undefined;

  const { providerId, packageName, nextSkill, previousSkill } = params;
  const receipt = readProviderSkillReceipt(providerId);
  const obsolete = receipt && (!nextSkill || receipt.name !== nextSkill.name) ? receipt : undefined;
  if (!obsolete && !nextSkill) return undefined;

  const { cli, warning } = await captureProviderSkillsCli(options);
  if (!cli) {
    return { status: 'warning', name: nextSkill?.name ?? obsolete?.name, message: warning };
  }

  let removedResult: ProviderSkillSyncResult | undefined;
  if (obsolete) {
    const ownedPaths = [
      obsolete.path,
      ...(obsolete.realPath ? [obsolete.realPath] : []),
      ...(previousSkill?.name === obsolete.name ? [previousSkill.path] : []),
    ];
    try {
      removedResult = await removeOwnedGlobalSkill(cli, {
        providerId,
        name: obsolete.name,
        ownedPaths,
      });
    } catch (error) {
      removedResult = {
        status: 'warning',
        name: obsolete.name,
        message: error instanceof Error ? error.message : String(error),
      };
    }
    if (!nextSkill) return removedResult;
  }

  if (!nextSkill) return removedResult;

  if (cli.managedSkills[nextSkill.name]) {
    return {
      status: 'warning',
      name: nextSkill.name,
      message: `Global Skill ${nextSkill.name} is managed by the active Preset; left untouched.`,
    };
  }

  try {
    const installed = await listGlobalSkills(cli);
    const alreadyInstalled = installed.some(skill => skill.name === nextSkill.name);
    const ownedPaths = [
      nextSkill.path,
      ...(receipt?.name === nextSkill.name
        ? [receipt.path, ...(receipt.realPath ? [receipt.realPath] : [])]
        : []),
      ...(previousSkill?.name === nextSkill.name ? [previousSkill.path] : []),
    ];
    if (alreadyInstalled) {
      const tracked = readTrackedGlobalSource(cli, nextSkill.name);
      if (tracked) {
        if (!matchesAnyOwnedPath(ownedPaths, tracked.source)) {
          return {
            status: 'warning',
            name: nextSkill.name,
            message: `Global Skill ${nextSkill.name} already exists from another source; left untouched.`,
          };
        }
      } else if (receipt?.name !== nextSkill.name) {
        return {
          status: 'warning',
          name: nextSkill.name,
          message: `Global Skill ${nextSkill.name} already exists and is not managed by Provider ${providerId}; left untouched.`,
        };
      }
    }

    const addResult = await cli.run(
      ['add', nextSkill.path, '--skill', nextSkill.name, '--global', '--yes'],
      { capture: true, timeoutMs: COMMAND_TIMEOUT_MS },
    );
    const detail = stripAnsi(`${addResult.stdout}\n${addResult.stderr}`).trim();
    if (addResult.code !== 0 || /Failed to (?:install|update)\s+[1-9]\d*\s+skills?/i.test(detail)) {
      return {
        status: 'warning',
        name: nextSkill.name,
        message: detail || `failed to install Skill ${nextSkill.name} (exit ${addResult.code})`,
      };
    }

    const after = await listGlobalSkills(cli);
    if (!after.some(skill => skill.name === nextSkill.name)) {
      return {
        status: 'warning',
        name: nextSkill.name,
        message: `Skill ${nextSkill.name} installation finished without a global skill entry.`,
      };
    }

    const resolvedRealPath = tryRealpath(nextSkill.path);
    writeProviderSkillReceipt({
      providerId,
      packageName,
      name: nextSkill.name,
      path: nextSkill.path,
      ...(resolvedRealPath && resolvedRealPath !== resolve(nextSkill.path)
        ? { realPath: resolvedRealPath }
        : {}),
    });

    if (obsolete && removedResult?.status === 'warning' && removedResult.message) {
      return {
        status: 'warning',
        name: nextSkill.name,
        message: `Installed Skill ${nextSkill.name}, but previous Skill ${obsolete.name} was not removed: ${removedResult.message}`,
      };
    }
    return { status: alreadyInstalled ? 'updated' : 'installed', name: nextSkill.name };
  } catch (error) {
    return {
      status: 'warning',
      name: nextSkill.name,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function removeProviderCompanionSkill(
  manifest: Pick<InstalledProviderManifest, 'providerId' | 'skill'>,
  options: ProviderSkillOperationOptions = {},
): Promise<ProviderSkillSyncResult | undefined> {
  const receipt = readProviderSkillReceipt(manifest.providerId);
  const target = receipt
    ? {
        name: receipt.name,
        ownedPaths: [
          receipt.path,
          ...(receipt.realPath ? [receipt.realPath] : []),
          ...(manifest.skill?.name === receipt.name ? [manifest.skill.path] : []),
        ],
        fromReceipt: true,
      }
    : manifest.skill
      ? {
          name: manifest.skill.name,
          ownedPaths: [manifest.skill.path],
          fromReceipt: false,
        }
      : undefined;
  if (!target) return undefined;

  const { cli, warning } = await captureProviderSkillsCli(options);
  if (!cli) return { status: 'warning', name: target.name, message: warning };

  try {
    if (!target.fromReceipt) {
      const tracked = readTrackedGlobalSource(cli, target.name);
      if (!tracked || !matchesAnyOwnedPath(target.ownedPaths, tracked.source)) {
        return undefined;
      }
    }

    return await removeOwnedGlobalSkill(cli, {
      providerId: manifest.providerId,
      name: target.name,
      ownedPaths: target.ownedPaths,
    });
  } catch (error) {
    return {
      status: 'warning',
      name: target.name,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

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

interface OwnedSkill extends ProviderSkillMetadata {
  /** Canonical path resolved at install time so symlinked global stores match after replacement/removal. */
  realPath?: string;
}

export interface ProviderSkillReceipt extends OwnedSkill {
  providerId: string;
  packageName: string;
  pendingCleanup?: OwnedSkill[];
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

function readOwnedSkill(skill: Partial<OwnedSkill>): OwnedSkill | undefined {
  const { name, path, realPath } = skill;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    (realPath !== undefined && (typeof realPath !== 'string' || !isAbsolute(realPath)))
  )
    return undefined;
  return { name, path, ...(realPath ? { realPath } : {}) };
}

export function readProviderSkillReceipt(providerId: string): ProviderSkillReceipt | undefined {
  const file = receiptFile(providerId);
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) return undefined;
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<ProviderSkillReceipt>;
    const { packageName, pendingCleanup = [] } = parsed;
    const primary = readOwnedSkill(parsed);
    if (
      parsed.providerId !== providerId ||
      typeof packageName !== 'string' ||
      !packageName.trim() ||
      !Array.isArray(pendingCleanup) ||
      !primary
    )
      return undefined;
    const pending: OwnedSkill[] = [];
    for (const entry of pendingCleanup) {
      const skill = readOwnedSkill(entry);
      if (!skill) return undefined;
      pending.push(skill);
    }
    return {
      providerId,
      packageName,
      ...primary,
      ...(pending.length ? { pendingCleanup: pending } : {}),
    };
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
  target: { name: string; ownedPaths: readonly string[] },
): Promise<ProviderSkillSyncResult> {
  if (cli.managedSkills[target.name]) {
    return {
      status: 'warning',
      name: target.name,
      message: `Global Skill ${target.name} is managed by the active Preset; left untouched.`,
    };
  }
  const installed = await listGlobalSkills(cli);
  if (!installed.some(skill => skill.name === target.name)) {
    return { status: 'skipped', name: target.name };
  }
  const tracked = readTrackedGlobalSource(cli, target.name);
  if (tracked && !matchesAnyOwnedPath(target.ownedPaths, tracked.source)) {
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
    throw new Error(detail || `failed to remove Skill ${target.name} (exit ${result.code})`);
  }
  return { status: 'removed', name: target.name };
}

async function cleanupRecordedSkills(
  cli: SkillsCli,
  receipt: ProviderSkillReceipt,
  previousSkill?: ProviderSkillMetadata,
  keepName?: string,
) {
  const { providerId, packageName, pendingCleanup = [], ...primary } = receipt;
  const recorded = [primary, ...pendingCleanup];
  const current = recorded.find(skill => skill.name === keepName);
  const failed: OwnedSkill[] = [];
  let result: ProviderSkillSyncResult | undefined;
  for (const skill of recorded) {
    if (skill.name === keepName) continue;
    try {
      const removed = await removeOwnedGlobalSkill(cli, {
        name: skill.name,
        ownedPaths: [
          skill.path,
          ...(skill.realPath ? [skill.realPath] : []),
          ...(previousSkill?.name === skill.name ? [previousSkill.path] : []),
        ],
      });
      if (
        !result ||
        (removed.status === 'warning' && result.status !== 'warning') ||
        (removed.status === 'removed' && result.status === 'skipped')
      )
        result = removed;
    } catch (error) {
      // A failed command is retryable. A source change or Preset takeover ends ownership.
      failed.push(skill);
      result = {
        status: 'warning',
        name: skill.name,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
  const remaining = current ? [current, ...failed] : failed;
  if (remaining.length < recorded.length) {
    const [first, ...rest] = remaining;
    if (!first) deleteProviderSkillReceipt(providerId);
    else
      writeProviderSkillReceipt({
        providerId,
        packageName,
        ...first,
        ...(rest.length ? { pendingCleanup: rest } : {}),
      });
  }
  return { current, failed, result };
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
  const recorded = readProviderSkillReceipt(providerId);
  if (!recorded && !nextSkill) return undefined;

  const { cli, warning } = await captureProviderSkillsCli(options);
  if (!cli) {
    return { status: 'warning', name: nextSkill?.name ?? recorded?.name, message: warning };
  }

  try {
    const cleanup = recorded
      ? await cleanupRecordedSkills(cli, recorded, previousSkill, nextSkill?.name)
      : undefined;
    const removedResult = cleanup?.result;
    const receipt = cleanup?.current;
    if (!nextSkill) return removedResult;
    if (cli.managedSkills[nextSkill.name]) {
      return {
        status: 'warning',
        name: nextSkill.name,
        message: `Global Skill ${nextSkill.name} is managed by the active Preset; left untouched.`,
      };
    }

    const installed = await listGlobalSkills(cli);
    const alreadyInstalled = installed.some(skill => skill.name === nextSkill.name);
    const ownedPaths = [
      nextSkill.path,
      ...(receipt ? [receipt.path, ...(receipt.realPath ? [receipt.realPath] : [])] : []),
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
      } else if (!receipt) {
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
      ...(cleanup?.failed.length ? { pendingCleanup: cleanup.failed } : {}),
      ...(resolvedRealPath && resolvedRealPath !== resolve(nextSkill.path)
        ? { realPath: resolvedRealPath }
        : {}),
    });

    if (removedResult?.status === 'warning' && removedResult.message) {
      return {
        status: 'warning',
        name: nextSkill.name,
        message: `Installed Skill ${nextSkill.name}, but previous Skill ${removedResult.name} was not removed: ${removedResult.message}`,
      };
    }
    return { status: alreadyInstalled ? 'updated' : 'installed', name: nextSkill.name };
  } catch (error) {
    return {
      status: 'warning',
      name: nextSkill?.name ?? recorded?.name,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function removeProviderCompanionSkill(
  manifest: Pick<InstalledProviderManifest, 'providerId' | 'skill'>,
  options: ProviderSkillOperationOptions = {},
): Promise<ProviderSkillSyncResult | undefined> {
  const receipt = readProviderSkillReceipt(manifest.providerId);
  const target = receipt ?? manifest.skill;
  if (!target) return undefined;

  const { cli, warning } = await captureProviderSkillsCli(options);
  if (!cli) return { status: 'warning', name: target.name, message: warning };

  try {
    if (receipt) return (await cleanupRecordedSkills(cli, receipt, manifest.skill)).result;
    const tracked = readTrackedGlobalSource(cli, target.name);
    if (!tracked || !matchesLocalSkillPath(target.path, tracked.source)) return undefined;
    return await removeOwnedGlobalSkill(cli, { name: target.name, ownedPaths: [target.path] });
  } catch (error) {
    return {
      status: 'warning',
      name: target.name,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

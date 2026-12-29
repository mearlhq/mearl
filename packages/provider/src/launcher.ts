import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import semver from 'semver';
import { hashKey, isAlive, keyedDir, pruneOrphanLogs, rotateLogIfNeeded } from '@mearl/daemon-core';
import {
  INSTALLED_PROVIDERS_SUBDIR,
  LIVE_PROVIDERS_SUBDIR,
  PROVIDER_START_TOKEN_ENV,
  STARTING_PROVIDERS_SUBDIR,
  claimProviderStart,
  listInstalledProviders,
  listLiveProviders,
  readLiveProvider,
  readProviderStart,
  reapOrphanedLiveProvider,
  releaseProviderStart,
  transferProviderStart,
  validateInstalledProviderManifest,
} from './registry.js';
import type { InstalledProviderManifest } from './types.js';
import { assertProviderProtocolVersion } from './protocol.js';

export const PROVIDER_LOGS_SUBDIR = 'providers/logs';

function providerLogFile(providerId: string): string {
  const hash = hashKey(providerId);
  return join(keyedDir(PROVIDER_LOGS_SUBDIR), `${hash}.log`);
}

function hasCompatibleLiveProvider(providerId: string): boolean {
  const live = readLiveProvider(providerId);
  if (!live) return false;
  assertProviderProtocolVersion(live.providerProtocolVersion, providerId);
  return true;
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function spawnProvider(
  manifest: InstalledProviderManifest,
  logFile: string,
  startToken: string,
): Promise<number> {
  let output: number | undefined;
  try {
    if (process.env.MEARL_DEBUG === '1') {
      mkdirSync(keyedDir(PROVIDER_LOGS_SUBDIR), { recursive: true, mode: 0o700 });
      rotateLogIfNeeded(logFile);
      output = openSync(logFile, 'a', 0o600);
    }
    return await new Promise<number>((resolve, reject) => {
      const child = spawn(process.execPath, [manifest.entryPath], {
        cwd: manifest.packageRoot,
        env: {
          ...process.env,
          [PROVIDER_START_TOKEN_ENV]: startToken,
        },
        detached: true,
        stdio: ['ignore', output ?? 'ignore', output ?? 'ignore'],
        windowsHide: true,
      });
      child.once('error', reject);
      child.once('spawn', () => {
        child.removeAllListeners('error');
        child.on('error', () => {});
        child.unref();
        if (child.pid) resolve(child.pid);
        else reject(new Error('spawned process has no pid'));
      });
    });
  } finally {
    if (output !== undefined) closeSync(output);
  }
}

function checkProviderNodeEngine(manifest: InstalledProviderManifest): string | null {
  const pkgPath = join(manifest.packageRoot, 'package.json');
  if (!existsSync(pkgPath)) return null;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { engines?: { node?: unknown } };
    const range = typeof pkg.engines?.node === 'string' ? pkg.engines.node.trim() : '';
    if (!range) return null;
    if (!semver.satisfies(process.versions.node, range, { includePrerelease: true })) {
      return `requires Node.js ${range}, but host is running Node.js ${process.versions.node}`;
    }
  } catch {
    /* Ignore unreadable package.json; manifest validation handles package errors. */
  }
  return null;
}

/** Start explicitly installed on-demand providers before browser discovery. */
export async function ensureInstalledProvidersRunning(
  providerIds?: readonly string[],
): Promise<string[]> {
  const warnings: string[] = [];
  const selected = providerIds ? new Set(providerIds) : undefined;
  const installed = listInstalledProviders().filter(
    provider => !selected || selected.has(provider.providerId),
  );
  pruneOrphanLogs(keyedDir(PROVIDER_LOGS_SUBDIR), undefined, [
    keyedDir(INSTALLED_PROVIDERS_SUBDIR),
    keyedDir(LIVE_PROVIDERS_SUBDIR),
    keyedDir(STARTING_PROVIDERS_SUBDIR),
  ]);
  const starting = new Map<string, string | null>();
  const spawnedPids = new Map<string, number>();

  for (const manifest of installed) {
    const invalid = validateInstalledProviderManifest(manifest);
    if (invalid) {
      warnings.push(`provider ${manifest.providerId || '(unknown)'}: ${invalid}`);
      continue;
    }
    let startToken: string | undefined;
    try {
      if (hasCompatibleLiveProvider(manifest.providerId)) continue;
      const engineError = checkProviderNodeEngine(manifest);
      if (engineError) {
        warnings.push(`provider ${manifest.providerId}: ${engineError}`);
        continue;
      }
      reapOrphanedLiveProvider(manifest.providerId);
      startToken = randomUUID();
      if (!claimProviderStart(manifest.providerId, startToken)) {
        if (hasCompatibleLiveProvider(manifest.providerId)) continue;
        if (readProviderStart(manifest.providerId)) starting.set(manifest.providerId, null);
        else warnings.push(`provider ${manifest.providerId}: failed to acquire startup ownership`);
        continue;
      }
      if (hasCompatibleLiveProvider(manifest.providerId)) {
        releaseProviderStart(manifest.providerId, startToken);
        continue;
      }
      const logFile = providerLogFile(manifest.providerId);
      const childPid = await spawnProvider(manifest, logFile, startToken);
      transferProviderStart(manifest.providerId, startToken, childPid);
      starting.set(manifest.providerId, startToken);
      spawnedPids.set(manifest.providerId, childPid);
    } catch (error) {
      if (startToken) releaseProviderStart(manifest.providerId, startToken);
      warnings.push(
        `provider ${manifest.providerId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (starting.size === 0) return warnings;
  const startupTimeout = (providerId: string) =>
    installed
      .find(manifest => manifest.providerId === providerId)
      ?.browserType.controlSessionModes?.includes('external')
      ? 12_000
      : 2_000;
  const deadlines = new Map([...starting.keys()].map(id => [id, Date.now() + startupTimeout(id)]));
  const remaining = new Set(starting.keys());
  const waiting = new Set(starting.keys());
  const exited = new Set<string>();
  while (waiting.size > 0) {
    await delay(100);
    const current = new Set(listLiveProviders().map(record => record.providerId));
    for (const providerId of waiting) {
      if (current.has(providerId)) {
        waiting.delete(providerId);
        remaining.delete(providerId);
      } else {
        const pid = spawnedPids.get(providerId);
        if (pid !== undefined && !isAlive(pid)) {
          waiting.delete(providerId);
          exited.add(providerId);
        } else if (Date.now() >= deadlines.get(providerId)!) {
          waiting.delete(providerId);
        }
      }
    }
  }
  for (const [providerId, token] of starting) {
    if ((!remaining.has(providerId) || exited.has(providerId)) && token) {
      releaseProviderStart(providerId, token);
    }
    if (!remaining.has(providerId)) {
      try {
        hasCompatibleLiveProvider(providerId);
      } catch (error) {
        warnings.push(
          `provider ${providerId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
  for (const providerId of remaining) {
    const logFile = providerLogFile(providerId);
    if (exited.has(providerId)) {
      warnings.push(
        `provider ${providerId}: exited before becoming ready${process.env.MEARL_DEBUG === '1' && existsSync(logFile) ? `; see ${logFile}` : ' (set MEARL_DEBUG=1 for logs)'}`,
      );
      continue;
    }
    warnings.push(
      `provider ${providerId}: did not become ready within ${startupTimeout(providerId) / 1000}s${process.env.MEARL_DEBUG === '1' && existsSync(logFile) ? `; see ${logFile}` : ''}`,
    );
  }
  // A ready provider may still be publishing its first browser inventory.
  await delay(100);
  return warnings;
}

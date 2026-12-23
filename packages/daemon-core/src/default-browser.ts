import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ensureDir } from './registry.js';

export interface PersistedDefaultBrowser {
  browserId: string;
  updatedAt: number;
}

export interface BrowserPriorityCandidate {
  browserId: string;
  transport?: string;
  ownership?: string;
  provider?: unknown;
  startedAt?: string;
  lastFocusedAt?: number;
}

/** Path to the persisted default browser preference (~/.mearl/default-browser.json). */
export function defaultBrowserFile(): string {
  return join(homedir(), '.mearl', 'default-browser.json');
}

/** Read the persisted default browser selector, or undefined when none is configured. */
export function readDefaultBrowser(): string | undefined {
  const file = defaultBrowserFile();
  try {
    if (!existsSync(file)) return undefined;
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as Partial<PersistedDefaultBrowser>;
    const browserId = typeof parsed?.browserId === 'string' ? parsed.browserId.trim() : '';
    return browserId || undefined;
  } catch {
    return undefined;
  }
}

/** Persist the default browser selector atomically, or clear it when empty. */
export function writeDefaultBrowser(browserId: string | undefined): void {
  const normalized = typeof browserId === 'string' ? browserId.trim() : '';
  if (!normalized) {
    clearDefaultBrowser();
    return;
  }
  const file = defaultBrowserFile();
  ensureDir(dirname(file));
  const payload: PersistedDefaultBrowser = {
    browserId: normalized,
    updatedAt: Date.now(),
  };
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
    renameSync(tmp, file);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // ignore cleanup failures
    }
    throw error;
  }
}

/** Remove the persisted default browser preference. */
export function clearDefaultBrowser(): void {
  rmSync(defaultBrowserFile(), { force: true });
}

function browserPriorityTier(candidate: BrowserPriorityCandidate): number {
  if (
    candidate.transport === 'cdp' &&
    (candidate.ownership === 'attached' || candidate.lastFocusedAt === -1)
  ) {
    return 3;
  }
  if (candidate.transport === 'provider') {
    return 2;
  }
  if (candidate.provider || candidate.browserId.startsWith('managed:')) {
    return 1;
  }
  return 0;
}

function parseStartedAt(startedAt: string | undefined): number {
  if (!startedAt) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(startedAt);
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

/**
 * Stable browser order used when no default browser is explicitly configured.
 * Regular browsers rank ahead of managed, external Provider, and attached CDP
 * instances; within a tier, earliest-connected wins so window focus changes
 * never reshuffle the implicit default.
 */
export function compareBrowserPriority(
  a: BrowserPriorityCandidate,
  b: BrowserPriorityCandidate,
): number {
  const tierDiff = browserPriorityTier(a) - browserPriorityTier(b);
  if (tierDiff !== 0) return tierDiff;
  const aStart = parseStartedAt(a.startedAt);
  const bStart = parseStartedAt(b.startedAt);
  if (aStart !== bStart) return aStart < bStart ? -1 : 1;
  return a.browserId.localeCompare(b.browserId);
}

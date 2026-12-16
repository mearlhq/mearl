import {
  PENDING_DEFAULT_PRESET_KEY,
  type PendingDefaultPresetInstall,
  type PendingDefaultPresetStatus,
} from '../../shared/presetAutoUpdate';

export const PENDING_DEFAULT_PRESET_TTL_MS = 7 * 24 * 60 * 60_000;

const VALID_STATUSES = new Set<PendingDefaultPresetStatus>([
  'pending',
  'permission-required',
  'waiting-native',
  'failed',
]);

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

export function resolvePendingCatalogUrl(guide: string): URL | null {
  try {
    const guideUrl = new URL(guide);
    if (guideUrl.protocol !== 'https:' || guideUrl.username || guideUrl.password) return null;
    const catalog = new URL('public-installation.json', guideUrl);
    if (catalog.origin !== guideUrl.origin) return null;
    return catalog;
  } catch {
    return null;
  }
}

function isPendingDefaultPreset(value: unknown): value is PendingDefaultPresetInstall {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.guide === 'string' &&
    resolvePendingCatalogUrl(record.guide) !== null &&
    isOptionalString(record.presetId) &&
    isOptionalString(record.presetSource) &&
    isOptionalString(record.lastError) &&
    typeof record.createdAt === 'number' &&
    Number.isFinite(record.createdAt) &&
    typeof record.updatedAt === 'number' &&
    Number.isFinite(record.updatedAt) &&
    typeof record.attempts === 'number' &&
    Number.isInteger(record.attempts) &&
    record.attempts >= 0 &&
    typeof record.status === 'string' &&
    VALID_STATUSES.has(record.status as PendingDefaultPresetStatus)
  );
}

export function isPendingDefaultPresetExpired(
  record: PendingDefaultPresetInstall,
  now = Date.now(),
): boolean {
  return now - record.createdAt > PENDING_DEFAULT_PRESET_TTL_MS;
}

export async function readPendingDefaultPreset(): Promise<PendingDefaultPresetInstall | null> {
  try {
    const stored = await chrome.storage.local.get(PENDING_DEFAULT_PRESET_KEY);
    const value = stored[PENDING_DEFAULT_PRESET_KEY];
    return isPendingDefaultPreset(value) ? value : null;
  } catch {
    return null;
  }
}

export async function recordPendingDefaultPreset(
  guide: string,
  options: {
    now?: number;
    reset?: boolean;
    status?: PendingDefaultPresetStatus;
    lastError?: string;
  } = {},
): Promise<PendingDefaultPresetInstall | null> {
  if (!resolvePendingCatalogUrl(guide)) return null;
  const now = options.now ?? Date.now();
  const existing = await readPendingDefaultPreset();
  const sameGuide = existing?.guide === guide;
  const next: PendingDefaultPresetInstall = {
    guide,
    ...(sameGuide && existing?.presetId ? { presetId: existing.presetId } : {}),
    ...(sameGuide && existing?.presetSource ? { presetSource: existing.presetSource } : {}),
    createdAt: sameGuide && !options.reset ? existing.createdAt : now,
    updatedAt: now,
    attempts: sameGuide && !options.reset ? existing.attempts : 0,
    status: options.status ?? 'pending',
    ...(options.lastError ? { lastError: options.lastError } : {}),
  };
  try {
    await chrome.storage.local.set({ [PENDING_DEFAULT_PRESET_KEY]: next });
  } catch {
    // Persisting recovery state is best-effort and must not block installation.
  }
  return next;
}

export async function updatePendingDefaultPreset(
  patch: Partial<Omit<PendingDefaultPresetInstall, 'guide' | 'createdAt'>> & {
    incrementAttempts?: boolean;
  },
  now = Date.now(),
): Promise<PendingDefaultPresetInstall | null> {
  const existing = await readPendingDefaultPreset();
  if (!existing) return null;
  const { incrementAttempts, ...fields } = patch;
  const next: PendingDefaultPresetInstall = {
    ...existing,
    ...fields,
    attempts: incrementAttempts ? existing.attempts + 1 : (fields.attempts ?? existing.attempts),
    updatedAt: now,
  };
  try {
    await chrome.storage.local.set({ [PENDING_DEFAULT_PRESET_KEY]: next });
  } catch {
    // Persisting recovery state is best-effort and must not block installation.
  }
  return next;
}

export async function clearPendingDefaultPreset(): Promise<void> {
  try {
    await chrome.storage.local.remove(PENDING_DEFAULT_PRESET_KEY);
  } catch {
    // Clearing best-effort recovery state must not fail an active installation flow.
  }
}

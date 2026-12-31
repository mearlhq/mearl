import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { nativeCapabilities } from './native-capability-services.js';
import { NATIVE_HOST_VERSION } from './version.js';
import {
  MEARL_CONFIG_FILE,
  createMearlConfigIfMissing,
  readMearlConfig,
  writeMearlConfig,
  type MearlConfig,
} from './config.js';

const CLIENT_ID_PATTERN = /^\d+\.\d+$/;
const EVENT_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const PARAM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const RESERVED_PARAM_PREFIX = /^(?:ga_|google_|firebase_)/i;
const MAX_STRING_PARAM_LENGTH = 100;
const MAX_USER_PROPERTY_LENGTH = 36;
const MAX_EVENT_PARAMS = 25;
const PAGE_ORIGIN = 'https://mearl-cli.local';
const REQUEST_TIMEOUT_MS = 3_000;
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const SESSION_PERSIST_INTERVAL_MS = 60 * 1000;
const MAX_BATCH_EVENTS = 20;
const BATCH_FLUSH_DELAY_MS = 5_000;
const ANALYTICS_SESSION_FILE = path.join(path.dirname(MEARL_CONFIG_FILE), 'analytics-session.json');

export type AnalyticsParamValue = string | number | boolean;
export type AnalyticsParams = Record<string, AnalyticsParamValue>;

export function resolveBuildChannel(version: string): 'development' | 'beta' | 'production' {
  if (!version || version === 'unknown') return 'development';
  if (version.includes('-')) return 'beta';
  return 'production';
}

export function normalizeOsName(platform: string = process.platform): string {
  switch (platform) {
    case 'darwin':
      return 'macos';
    case 'win32':
      return 'windows';
    case 'linux':
      return 'linux';
    default:
      return platform || 'unknown';
  }
}

export function normalizeOsVersion(release: string = os.release()): string {
  const match = /^\d+(?:\.\d+)?/.exec(release.trim());
  return match ? match[0] : 'unknown';
}

export function normalizeArch(arch: string = process.arch): string {
  switch (arch) {
    case 'ia32':
    case 'x86-32':
      return 'x86';
    case 'x86-64':
      return 'x64';
    default:
      return arch || 'unknown';
  }
}

export function normalizeNodeMajor(version: string = process.versions.node): string {
  const match = /^\d+/.exec(version.trim());
  return match ? match[0] : 'unknown';
}

/** Normalize browser labels to a bounded, low-cardinality browser family. */
export function normalizeBrowserFamily(name: string | null | undefined): string | undefined {
  if (!name) return undefined;
  const lower = name.trim().toLowerCase();
  if (!lower) return undefined;
  if (lower.includes('egolite') || lower === 'ego') return 'EgoLite';
  if (lower.includes('edge')) return 'Edge';
  if (lower.includes('opera')) return 'Opera';
  if (lower.includes('chrome') || lower.includes('chromium')) return 'Chrome';
  if (lower === 'cdp') return 'CDP';
  return 'Browser';
}

const BUILD_CHANNEL = resolveBuildChannel(NATIVE_HOST_VERSION);
const ENVIRONMENT_PARAMS: Readonly<Record<string, string>> = Object.freeze({
  os_name: normalizeOsName(),
  os_version: normalizeOsVersion(),
  arch: normalizeArch(),
  node_major: normalizeNodeMajor(),
});

function isTruthyFlag(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

export function isAnalyticsDisabled(): boolean {
  if (
    isTruthyFlag(process.env.MEARL_ANALYTICS_DISABLED) ||
    isTruthyFlag(process.env.DO_NOT_TRACK)
  ) {
    return true;
  }
  return readMearlConfig().analyticsDisabled === true;
}

function writeConfig(config: MearlConfig): void {
  try {
    writeMearlConfig(config);
  } catch {
    // best-effort
  }
}

interface QueuedAnalyticsEvent {
  name: string;
  params: AnalyticsParams;
}

interface PendingAnalyticsBatch {
  endpoint: string;
  clientId: string;
  browserName?: string;
  events: QueuedAnalyticsEvent[];
}

let clientId: string | null = null;
let session: { id: number; lastActiveAt: number; persistedAt: number } | null = null;
let pendingBatch: PendingAnalyticsBatch | null = null;
let batchFlushTimer: ReturnType<typeof setTimeout> | null = null;
const inFlightRequests = new Set<Promise<void>>();

function createClientId(seed: string = randomUUID()): string {
  let first = 2166136261;
  let second = 2246822519;
  for (let index = 0; index < seed.length; index++) {
    const code = seed.charCodeAt(index);
    first = Math.imul(first ^ code, 16777619) >>> 0;
    second = Math.imul(second ^ code, 3266489917) >>> 0;
  }
  return `${first || 1}.${second || 1}`;
}

function persistInitialClientId(config: MearlConfig, candidate: string): string {
  const payload = { ...config, clientId: candidate };
  if (Object.keys(config).length === 0) {
    try {
      if (createMearlConfigIfMissing(payload)) return candidate;
      const existing = readMearlConfig();
      if (existing.clientId && CLIENT_ID_PATTERN.test(existing.clientId)) {
        return existing.clientId;
      }
      writeConfig({ ...existing, clientId: candidate });
      return candidate;
    } catch {
      // Fall through to best-effort atomic write.
    }
  }
  writeConfig(payload);
  return candidate;
}

export function getAnalyticsClientId(preferredClientId?: unknown): string {
  if (clientId) return clientId;
  const config = readMearlConfig();
  if (config.clientId && CLIENT_ID_PATTERN.test(config.clientId)) {
    clientId = config.clientId;
    return clientId;
  }
  const candidate =
    typeof preferredClientId === 'string' && CLIENT_ID_PATTERN.test(preferredClientId)
      ? preferredClientId
      : createClientId(config.clientId);
  clientId = persistInitialClientId(config, candidate);
  return clientId;
}

export function resetCachedAnalyticsClientId(): void {
  clientId = null;
  session = null;
}

function readPersistedSession(now: number): { id: number; lastActiveAt: number } | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(ANALYTICS_SESSION_FILE, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const { id, lastActiveAt } = parsed as { id?: unknown; lastActiveAt?: unknown };
    if (
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof lastActiveAt !== 'number' ||
      !Number.isFinite(lastActiveAt) ||
      now - lastActiveAt >= SESSION_TIMEOUT_MS
    ) {
      return null;
    }
    return { id, lastActiveAt };
  } catch {
    return null;
  }
}

function writePersistedSession(state: { id: number; lastActiveAt: number }): void {
  const dir = path.dirname(ANALYTICS_SESSION_FILE);
  const temporaryFile = `${ANALYTICS_SESSION_FILE}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(temporaryFile, `${JSON.stringify(state)}\n`, { mode: 0o600 });
    fs.renameSync(temporaryFile, ANALYTICS_SESSION_FILE);
  } catch {
    try {
      fs.unlinkSync(temporaryFile);
    } catch {
      // best-effort
    }
  }
}

function getSessionId(now = Date.now()): number {
  if (!session || now - session.lastActiveAt >= SESSION_TIMEOUT_MS) {
    const persisted = readPersistedSession(now);
    if (persisted) {
      session = { id: persisted.id, lastActiveAt: now, persistedAt: persisted.lastActiveAt };
      if (now - session.persistedAt >= SESSION_PERSIST_INTERVAL_MS) {
        session.persistedAt = now;
        writePersistedSession({ id: session.id, lastActiveAt: now });
      }
      return session.id;
    }
    const id = Math.floor(now / 1000);
    session = { id, lastActiveAt: now, persistedAt: now };
    writePersistedSession({ id, lastActiveAt: now });
    return id;
  }
  session.lastActiveAt = now;
  if (now - session.persistedAt >= SESSION_PERSIST_INTERVAL_MS) {
    session.persistedAt = now;
    writePersistedSession({ id: session.id, lastActiveAt: now });
  }
  return session.id;
}

function sanitizeParams(
  params: Record<string, unknown> | undefined,
  maxParams: number,
  reservedKeys: ReadonlySet<string>,
): AnalyticsParams {
  if (!params || typeof params !== 'object' || Array.isArray(params) || maxParams <= 0) return {};
  const sanitized: AnalyticsParams = {};
  let count = 0;
  for (const [key, value] of Object.entries(params)) {
    if (count >= maxParams) break;
    if (reservedKeys.has(key) || !PARAM_KEY_PATTERN.test(key) || RESERVED_PARAM_PREFIX.test(key)) {
      continue;
    }
    if (typeof value === 'string') {
      sanitized[key] = value.slice(0, MAX_STRING_PARAM_LENGTH);
      count++;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        sanitized[key] = value;
        count++;
      }
    } else if (typeof value === 'boolean') {
      sanitized[key] = value;
      count++;
    }
  }
  return sanitized;
}

function buildUserProperties(browserName?: string): Record<string, { value: string }> {
  const properties: Record<string, { value: string }> = {
    os_name: { value: ENVIRONMENT_PARAMS.os_name.slice(0, MAX_USER_PROPERTY_LENGTH) },
    os_version: { value: ENVIRONMENT_PARAMS.os_version.slice(0, MAX_USER_PROPERTY_LENGTH) },
    arch: { value: ENVIRONMENT_PARAMS.arch.slice(0, MAX_USER_PROPERTY_LENGTH) },
    node_major: { value: ENVIRONMENT_PARAMS.node_major.slice(0, MAX_USER_PROPERTY_LENGTH) },
    native_host_version: { value: NATIVE_HOST_VERSION.slice(0, MAX_USER_PROPERTY_LENGTH) },
  };
  if (browserName) {
    properties.browser_name = { value: browserName.slice(0, MAX_USER_PROPERTY_LENGTH) };
  }
  return properties;
}

export function classifyAnalyticsError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/timed?\s*out|timeout/i.test(message)) return 'timeout';
  if (/permission|not authorized|access denied|forbidden/i.test(message)) {
    return 'permission_denied';
  }
  if (/not found|no matching|does not exist/i.test(message)) return 'not_found';
  if (/not connected|disconnected|unavailable|connection (?:failed|closed)/i.test(message)) {
    return 'unavailable';
  }
  if (/invalid|required|must be|unsupported/i.test(message)) return 'invalid_request';
  return 'execution_error';
}

function clearBatchFlushTimer(): void {
  if (batchFlushTimer) {
    clearTimeout(batchFlushTimer);
    batchFlushTimer = null;
  }
}

function dispatchPendingBatch(): void {
  clearBatchFlushTimer();
  const batch = pendingBatch;
  pendingBatch = null;
  if (!batch || batch.events.length === 0) return;

  const payload = {
    client_id: batch.clientId,
    user_properties: buildUserProperties(batch.browserName),
    events: batch.events,
  };

  const signal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      : undefined;

  const request = Promise.resolve()
    .then(() =>
      fetch(batch.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
        ...(signal ? { signal } : {}),
      }),
    )
    .then(() => undefined)
    .catch(() => undefined);

  inFlightRequests.add(request);
  void request.finally(() => {
    inFlightRequests.delete(request);
  });
}

function scheduleBatchFlush(): void {
  if (batchFlushTimer) return;
  batchFlushTimer = setTimeout(() => {
    batchFlushTimer = null;
    dispatchPendingBatch();
  }, BATCH_FLUSH_DELAY_MS);
  batchFlushTimer.unref?.();
}

export function trackAction(action: string, params?: Record<string, unknown>): void {
  try {
    if (!EVENT_NAME_PATTERN.test(action) || action.startsWith('__')) return;
    if (isAnalyticsDisabled()) return;
    const endpoint =
      process.env.MEARL_ANALYTICS_ENDPOINT || nativeCapabilities.get('analytics.endpoint')?.();
    if (!endpoint) return;

    const fixedParams: AnalyticsParams = {
      action,
      page_title: action,
      page_location: `${PAGE_ORIGIN}/cli/${action}`,
      session_id: getSessionId(),
      engagement_time_msec: 1,
      mearl_version: NATIVE_HOST_VERSION,
      runtime: 'native_host',
      build_channel: BUILD_CHANNEL,
    };
    const fixedKeys = new Set(Object.keys(fixedParams));
    const sanitized = sanitizeParams(
      params,
      Math.max(0, MAX_EVENT_PARAMS - fixedKeys.size),
      fixedKeys,
    );
    const resolvedClientId = getAnalyticsClientId();
    const browserName =
      typeof sanitized.browser_name === 'string' && sanitized.browser_name
        ? sanitized.browser_name
        : undefined;
    const event: QueuedAnalyticsEvent = {
      name: 'agent_action',
      params: {
        ...sanitized,
        ...fixedParams,
      },
    };

    if (
      pendingBatch &&
      (pendingBatch.endpoint !== endpoint ||
        pendingBatch.clientId !== resolvedClientId ||
        pendingBatch.browserName !== browserName)
    ) {
      dispatchPendingBatch();
    }

    if (!pendingBatch) {
      pendingBatch = {
        endpoint,
        clientId: resolvedClientId,
        browserName,
        events: [],
      };
    }
    pendingBatch.events.push(event);

    if (pendingBatch.events.length >= MAX_BATCH_EVENTS) {
      dispatchPendingBatch();
    } else {
      scheduleBatchFlush();
    }
  } catch {
    // Analytics is best-effort and must never affect product behavior.
  }
}

/** Flush queued events and wait briefly for in-flight requests before exit; never blocks shutdown. */
export async function flushAnalytics(timeoutMs = 300): Promise<void> {
  dispatchPendingBatch();
  if (inFlightRequests.size === 0) return;
  const pending = Promise.allSettled([...inFlightRequests]).then(() => undefined);
  if (timeoutMs <= 0) {
    await pending;
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pending,
      new Promise<void>(resolve => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

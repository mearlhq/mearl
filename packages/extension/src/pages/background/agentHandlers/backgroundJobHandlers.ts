/**
 * Generic extension background scheduled jobs handler and MV3 alarm scheduler.
 *
 * Persists owner-scoped jobs in `chrome.storage.local` and schedules a single
 * dynamic `chrome.alarms` wake-up at `min(nextRunAt)`. v1 executes `kind: 'http'`
 * jobs natively in the extension Service Worker with double domain authorization
 * (`isAgentDomainAuthorized` + `chrome.permissions.contains`), loopback SSRF
 * protection for non-user owners, `redirect: 'manual'` (preventing cross-origin
 * cookie leaks), and bounded concurrency.
 */

import {
  BACKGROUND_JOB_LIMITS,
  type BackgroundHttpJobConfig,
  type BackgroundHttpJobInput,
  type BackgroundJob,
  type BackgroundJobManageParams,
  type BackgroundJobManageResult,
} from '@mearl/browser-core';
import { isAgentDomainAuthorized } from '../../../shared/proxyPermissions';

export const BACKGROUND_JOBS_STORAGE_KEY = 'mearl:background-jobs:v1';
export const BACKGROUND_JOBS_ALARM_NAME = 'mearl-background-jobs';

const FORBIDDEN_HEADER_RE =
  /^(cookie|host|origin|referer|content-length|connection|upgrade|te|trailer|transfer-encoding|proxy-.*|sec-.*)$/i;
const LOOPBACK_HOST_RE = /^(localhost|.*\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?)$/i;

interface StoredBackgroundJobs {
  jobs: BackgroundJob[];
}

export interface BackgroundJobRuntimeDeps {
  now: () => number;
  fetchImpl: typeof fetch;
  isDomainAuthorized: (hostname: string) => Promise<boolean>;
  hasOriginPermission: (origin: string) => Promise<boolean>;
}

const defaultDeps: BackgroundJobRuntimeDeps = {
  now: () => Date.now(),
  fetchImpl: (...args) => fetch(...args),
  isDomainAuthorized: hostname => isAgentDomainAuthorized(hostname),
  hasOriginPermission: async origin => {
    try {
      return await chrome.permissions.contains({ origins: [`${origin}/*`] });
    } catch {
      return false;
    }
  },
};

let storageChain: Promise<unknown> = Promise.resolve();
let activeTick: Promise<BackgroundJob[]> | null = null;
let schedulerInitialized = false;

function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = storageChain.then(fn, fn);
  storageChain = next.catch(() => {});
  return next;
}

function assertValidOwner(owner: unknown): string {
  if (typeof owner !== 'string' || !owner.trim()) {
    throw new Error('Background job owner is required');
  }
  const trimmed = owner.trim();
  if (
    trimmed === 'user' ||
    trimmed === 'agent' ||
    /^plugin:[a-z0-9][a-z0-9_-]{0,63}$/i.test(trimmed)
  ) {
    return trimmed;
  }
  throw new Error(`Invalid background job owner: ${trimmed}`);
}

function normalizeOptionalToken(value: unknown, field: string, maxLen = 128): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new Error(`${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLen) throw new Error(`${field} exceeds maximum length (${maxLen})`);
  return trimmed;
}

function validateMeta(meta: unknown): Record<string, unknown> | undefined {
  if (meta === undefined) return undefined;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new Error('Background job meta must be a plain object');
  }
  const serialized = JSON.stringify(meta);
  if (serialized.length > BACKGROUND_JOB_LIMITS.maxMetaBytes) {
    throw new Error(`Background job meta exceeds ${BACKGROUND_JOB_LIMITS.maxMetaBytes} bytes`);
  }
  return JSON.parse(serialized) as Record<string, unknown>;
}

function clampIntervalMinutes(
  value: unknown,
  fallback: number = BACKGROUND_JOB_LIMITS.defaultIntervalMinutes,
): number {
  if (value === undefined || value === null) return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid intervalMinutes: ${String(value)}`);
  }
  return Math.min(
    BACKGROUND_JOB_LIMITS.maxIntervalMinutes,
    Math.max(BACKGROUND_JOB_LIMITS.minIntervalMinutes, Math.round(num)),
  );
}

function clampTimeoutMs(
  value: unknown,
  fallback: number = BACKGROUND_JOB_LIMITS.defaultTimeoutMs,
): number {
  if (value === undefined || value === null) return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) throw new Error(`Invalid timeoutMs: ${String(value)}`);
  return Math.min(
    BACKGROUND_JOB_LIMITS.maxTimeoutMs,
    Math.max(BACKGROUND_JOB_LIMITS.minTimeoutMs, Math.round(num)),
  );
}

function clampMaxConsecutiveErrors(
  value: unknown,
  fallback: number = BACKGROUND_JOB_LIMITS.defaultMaxConsecutiveErrors,
): number {
  if (value === undefined || value === null) return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) throw new Error(`Invalid maxConsecutiveErrors: ${String(value)}`);
  return Math.min(BACKGROUND_JOB_LIMITS.maxConsecutiveErrorsCap, Math.max(1, Math.round(num)));
}

function normalizeHeaders(raw: unknown): Record<string, string> | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('HTTP headers must be a plain object');
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > BACKGROUND_JOB_LIMITS.maxHeaders) {
    throw new Error(`HTTP headers cannot exceed ${BACKGROUND_JOB_LIMITS.maxHeaders} entries`);
  }
  const result: Record<string, string> = {};
  for (const [key, value] of entries) {
    const headerName = key.trim();
    if (!headerName || !/^[!#$%&'*+\-.^_`|~0-9a-zA-Z]+$/.test(headerName)) {
      throw new Error(`Invalid HTTP header name: ${key}`);
    }
    if (FORBIDDEN_HEADER_RE.test(headerName)) {
      throw new Error(`Forbidden HTTP header in background job: ${headerName}`);
    }
    if (typeof value !== 'string' || value.length > 1024 || /[\r\n]/.test(value)) {
      throw new Error(`Invalid HTTP header value for ${headerName}`);
    }
    result[headerName] = value;
  }
  return Object.keys(result).length ? result : undefined;
}

function normalizeHttpConfig(
  input: BackgroundHttpJobInput,
  owner: string,
  previous?: BackgroundHttpJobConfig,
): { config: BackgroundHttpJobConfig; hostname: string } {
  const rawUrl = input.url ?? previous?.url;
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Background HTTP job requires url');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid background job URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Background job URL must use http or https: ${rawUrl}`);
  }
  if (owner !== 'user' && LOOPBACK_HOST_RE.test(parsed.hostname)) {
    throw new Error(
      `Loopback targets are not allowed for ${owner} background jobs: ${parsed.hostname}`,
    );
  }

  const method = input.method ?? previous?.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    throw new Error(`Unsupported background HTTP method: ${String(method)} (allowed: GET, HEAD)`);
  }

  const credentials = input.credentials ?? previous?.credentials ?? 'omit';
  if (credentials !== 'omit' && credentials !== 'include') {
    throw new Error(`Invalid credentials mode: ${String(credentials)}`);
  }

  const headers = input.headers !== undefined ? normalizeHeaders(input.headers) : previous?.headers;

  return {
    hostname: parsed.hostname,
    config: {
      url: parsed.toString(),
      origin: parsed.origin,
      method,
      credentials,
      ...(headers ? { headers } : {}),
      timeoutMs: clampTimeoutMs(input.timeoutMs, previous?.timeoutMs),
      pauseOnAuthError:
        input.pauseOnAuthError !== undefined
          ? Boolean(input.pauseOnAuthError)
          : (previous?.pauseOnAuthError ?? false),
      maxConsecutiveErrors: clampMaxConsecutiveErrors(
        input.maxConsecutiveErrors,
        previous?.maxConsecutiveErrors,
      ),
    },
  };
}

function createJobId(now: number): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `job_${now.toString(36)}_${random}`;
}

async function readJobs(): Promise<BackgroundJob[]> {
  const stored = (await chrome.storage.local.get(BACKGROUND_JOBS_STORAGE_KEY))[
    BACKGROUND_JOBS_STORAGE_KEY
  ] as StoredBackgroundJobs | undefined;
  return Array.isArray(stored?.jobs) ? stored.jobs : [];
}

async function writeJobs(jobs: BackgroundJob[]): Promise<void> {
  await chrome.storage.local.set({
    [BACKGROUND_JOBS_STORAGE_KEY]: { jobs } satisfies StoredBackgroundJobs,
  });
}

function filterVisibleJobs(jobs: BackgroundJob[], owner: string, tag?: string): BackgroundJob[] {
  return jobs.filter(job => {
    if (owner !== 'user' && job.owner !== owner) return false;
    if (tag && job.tag !== tag) return false;
    return true;
  });
}

export async function syncBackgroundJobAlarm(
  jobs: BackgroundJob[],
  now = Date.now(),
): Promise<void> {
  if (!chrome.alarms) return;
  let earliestNextRun: number | null = null;
  for (const job of jobs) {
    if (!job.enabled) continue;
    const candidate = job.state.nextRunAt ?? now + job.intervalMinutes * 60_000;
    if (earliestNextRun === null || candidate < earliestNextRun) {
      earliestNextRun = candidate;
    }
  }
  if (earliestNextRun === null) {
    await chrome.alarms.clear(BACKGROUND_JOBS_ALARM_NAME);
    return;
  }
  // Chrome MV3 enforces a >= 1 minute alarm floor; clamp so we never spin.
  const when = Math.max(now + 60_000, earliestNextRun);
  await chrome.alarms.create(BACKGROUND_JOBS_ALARM_NAME, { when });
}

export async function executeBackgroundJob(
  job: BackgroundJob,
  deps: BackgroundJobRuntimeDeps = defaultDeps,
): Promise<BackgroundJob> {
  const startedAt = deps.now();
  const nextRunAt = startedAt + job.intervalMinutes * 60_000;
  let hostname = '';
  try {
    hostname = new URL(job.http.url).hostname;
  } catch {
    return {
      ...job,
      enabled: false,
      updatedAt: startedAt,
      state: {
        ...job.state,
        status: 'error',
        pausedReason: 'consecutive_errors',
        lastRunAt: startedAt,
        nextRunAt: undefined,
        lastError: `Invalid URL: ${job.http.url}`,
        consecutiveErrors: job.state.consecutiveErrors + 1,
      },
    };
  }

  const [domainAuthorized, originPermitted] = await Promise.all([
    deps.isDomainAuthorized(hostname),
    deps.hasOriginPermission(job.http.origin),
  ]);
  if (!domainAuthorized || !originPermitted) {
    return {
      ...job,
      updatedAt: startedAt,
      state: {
        ...job.state,
        status: 'permission_missing',
        lastRunAt: startedAt,
        nextRunAt,
        lastError: `Missing browser domain permission for ${job.http.origin}`,
      },
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), job.http.timeoutMs);
  try {
    const response = await deps.fetchImpl(job.http.url, {
      method: job.http.method,
      credentials: job.http.credentials,
      ...(job.http.headers ? { headers: job.http.headers } : {}),
      cache: 'no-store',
      // Never follow redirects automatically so cookies/headers cannot leak cross-origin.
      redirect: 'manual',
      signal: controller.signal,
    });
    void response.body?.cancel?.().catch(() => {});

    const isRedirect =
      response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400);
    const httpStatus = response.status || (isRedirect ? 302 : 0);

    if (job.http.pauseOnAuthError && (httpStatus === 401 || httpStatus === 403 || isRedirect)) {
      return {
        ...job,
        enabled: false,
        updatedAt: startedAt,
        state: {
          status: 'auth_expired',
          pausedReason: 'auth_expired',
          lastRunAt: startedAt,
          nextRunAt: undefined,
          lastHttpStatus: httpStatus,
          lastError: isRedirect
            ? 'Redirected (session may have expired)'
            : `HTTP ${httpStatus} (session expired)`,
          consecutiveErrors: 0,
        },
      };
    }

    if ((httpStatus >= 200 && httpStatus < 300) || (isRedirect && !job.http.pauseOnAuthError)) {
      return {
        ...job,
        updatedAt: startedAt,
        state: {
          status: 'ok',
          lastRunAt: startedAt,
          nextRunAt,
          lastHttpStatus: httpStatus,
          consecutiveErrors: 0,
        },
      };
    }

    const consecutiveErrors = job.state.consecutiveErrors + 1;
    const autoPaused = consecutiveErrors >= job.http.maxConsecutiveErrors;
    return {
      ...job,
      enabled: autoPaused ? false : job.enabled,
      updatedAt: startedAt,
      state: {
        status: 'error',
        ...(autoPaused ? { pausedReason: 'consecutive_errors' as const } : {}),
        lastRunAt: startedAt,
        nextRunAt: autoPaused ? undefined : nextRunAt,
        lastHttpStatus: httpStatus || undefined,
        lastError: autoPaused
          ? `HTTP ${httpStatus} (auto-paused after ${consecutiveErrors} errors)`
          : `HTTP ${httpStatus}`,
        consecutiveErrors,
      },
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.name === 'AbortError'
          ? `Request timed out after ${job.http.timeoutMs}ms`
          : error.message
        : String(error);
    const consecutiveErrors = job.state.consecutiveErrors + 1;
    const autoPaused = consecutiveErrors >= job.http.maxConsecutiveErrors;
    return {
      ...job,
      enabled: autoPaused ? false : job.enabled,
      updatedAt: startedAt,
      state: {
        status: 'error',
        ...(autoPaused ? { pausedReason: 'consecutive_errors' as const } : {}),
        lastRunAt: startedAt,
        nextRunAt: autoPaused ? undefined : nextRunAt,
        lastError: autoPaused
          ? `${message} (auto-paused after ${consecutiveErrors} errors)`
          : message,
        consecutiveErrors,
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function runBatchWithConcurrency(
  targets: BackgroundJob[],
  deps: BackgroundJobRuntimeDeps,
  tickStartMs: number,
): Promise<Map<string, BackgroundJob>> {
  const results = new Map<string, BackgroundJob>();
  let cursor = 0;

  const worker = async () => {
    while (cursor < targets.length) {
      if (deps.now() - tickStartMs >= BACKGROUND_JOB_LIMITS.tickBudgetMs) {
        return;
      }
      const current = targets[cursor++];
      results.set(current.id, await executeBackgroundJob(current, deps));
    }
  };

  const workers = Array.from(
    { length: Math.min(BACKGROUND_JOB_LIMITS.maxTickConcurrency, targets.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}

export async function runDueBackgroundJobs(
  deps: BackgroundJobRuntimeDeps = defaultDeps,
  options?: { forcePermissionMissing?: boolean },
): Promise<BackgroundJob[]> {
  if (activeTick) return activeTick;
  activeTick = (async () => {
    const tickStart = deps.now();
    const jobs = await readJobs();
    const due: BackgroundJob[] = [];
    for (const job of jobs) {
      if (!job.enabled) continue;
      if (options?.forcePermissionMissing && job.state.status === 'permission_missing') {
        due.push(job);
        continue;
      }
      const nextRunAt = job.state.nextRunAt ?? 0;
      if (tickStart >= nextRunAt) {
        due.push(job);
      }
    }
    if (due.length === 0) {
      await syncBackgroundJobAlarm(jobs, deps.now());
      return [];
    }

    const executed = await runBatchWithConcurrency(due, deps, tickStart);
    return runSerialized(async () => {
      const latest = await readJobs();
      const updated = latest.map(job => {
        const result = executed.get(job.id);
        if (!result) return job;
        return {
          ...job,
          enabled: result.enabled ? job.enabled : false,
          updatedAt: result.updatedAt,
          state: result.state,
        };
      });
      await writeJobs(updated);
      await syncBackgroundJobAlarm(updated, deps.now());
      return updated.filter(job => executed.has(job.id));
    });
  })().finally(() => {
    activeTick = null;
  });
  return activeTick;
}

export async function handleBackgroundJobsManage(
  data: BackgroundJobManageParams,
  deps: BackgroundJobRuntimeDeps = defaultDeps,
): Promise<BackgroundJobManageResult> {
  if (!data || typeof data !== 'object' || typeof data.operation !== 'string') {
    throw new Error('__bg_jobs requires an operation (list, upsert, update, remove, run)');
  }
  const owner = assertValidOwner(data.owner);

  switch (data.operation) {
    case 'list': {
      const tag = normalizeOptionalToken(data.tag, 'tag');
      const jobs = await readJobs();
      return { operation: 'list', jobs: filterVisibleJobs(jobs, owner, tag) };
    }

    case 'upsert': {
      const kind = data.kind ?? 'http';
      if (kind !== 'http') {
        throw new Error(`Unsupported background job kind: ${String(kind)}`);
      }
      const key = normalizeOptionalToken(data.key, 'key', 256);
      const tag = normalizeOptionalToken(data.tag, 'tag', 64);
      const meta = validateMeta(data.meta);
      const intervalMinutes = clampIntervalMinutes(data.intervalMinutes);
      const enabled = data.enabled !== false;
      const explicitName = normalizeOptionalToken(data.name, 'name', 128);
      const { config: http, hostname } = normalizeHttpConfig(data.http, owner);

      return runSerialized(async () => {
        const now = deps.now();
        const jobs = await readJobs();
        const existingIndex = key
          ? jobs.findIndex(job => job.owner === owner && job.key === key)
          : -1;
        let saved: BackgroundJob;

        if (existingIndex >= 0) {
          const prev = jobs[existingIndex];
          const resetError =
            enabled && (prev.state.status === 'auth_expired' || prev.state.status === 'error');
          saved = {
            ...prev,
            ...(tag !== undefined ? { tag } : {}),
            name: explicitName || prev.name,
            intervalMinutes,
            enabled,
            http,
            ...(meta !== undefined ? { meta } : {}),
            updatedAt: now,
            state: resetError
              ? {
                  status: 'idle',
                  nextRunAt: now + intervalMinutes * 60_000,
                  consecutiveErrors: 0,
                }
              : {
                  ...prev.state,
                  ...(enabled ? { pausedReason: undefined } : { pausedReason: 'manual' }),
                  nextRunAt: enabled
                    ? (prev.state.nextRunAt ?? now + intervalMinutes * 60_000)
                    : undefined,
                },
          };
          jobs[existingIndex] = saved;
        } else {
          const ownerCount = jobs.filter(job => job.owner === owner).length;
          if (ownerCount >= BACKGROUND_JOB_LIMITS.maxRulesPerOwner) {
            throw new Error(
              `Per-owner background jobs limit (${BACKGROUND_JOB_LIMITS.maxRulesPerOwner}) reached`,
            );
          }
          if (jobs.length >= BACKGROUND_JOB_LIMITS.maxRulesGlobal) {
            throw new Error(
              `Global background jobs limit (${BACKGROUND_JOB_LIMITS.maxRulesGlobal}) reached`,
            );
          }
          saved = {
            id: createJobId(now),
            owner,
            ...(key ? { key } : {}),
            ...(tag ? { tag } : {}),
            name: explicitName || hostname,
            kind: 'http',
            intervalMinutes,
            enabled,
            http,
            ...(meta ? { meta } : {}),
            state: {
              status: 'idle',
              ...(enabled ? {} : { pausedReason: 'manual' as const }),
              nextRunAt: enabled ? now + intervalMinutes * 60_000 : undefined,
              consecutiveErrors: 0,
            },
            createdAt: now,
            updatedAt: now,
          };
          jobs.unshift(saved);
        }

        await writeJobs(jobs);
        await syncBackgroundJobAlarm(jobs, now);
        return {
          operation: 'upsert',
          job: saved,
          jobs: filterVisibleJobs(jobs, owner, tag),
        };
      });
    }

    case 'update': {
      if (typeof data.id !== 'string' || !data.id.trim()) {
        throw new Error('__bg_jobs update requires id');
      }
      return runSerialized(async () => {
        const now = deps.now();
        const jobs = await readJobs();
        const index = jobs.findIndex(
          job => job.id === data.id && (owner === 'user' || job.owner === owner),
        );
        if (index < 0) {
          throw new Error(`Background job not found: ${data.id}`);
        }
        const prev = jobs[index];
        const nextInterval =
          data.intervalMinutes !== undefined
            ? clampIntervalMinutes(data.intervalMinutes, prev.intervalMinutes)
            : prev.intervalMinutes;
        const nextEnabled = data.enabled !== undefined ? Boolean(data.enabled) : prev.enabled;
        const nextName = normalizeOptionalToken(data.name, 'name', 128) ?? prev.name;
        const nextTag =
          data.tag !== undefined ? normalizeOptionalToken(data.tag, 'tag', 64) : prev.tag;
        const nextMeta = data.meta !== undefined ? validateMeta(data.meta) : prev.meta;
        const nextHttp = data.http
          ? normalizeHttpConfig(
              { ...prev.http, ...data.http } as BackgroundHttpJobInput,
              prev.owner,
              prev.http,
            ).config
          : prev.http;

        const reEnabled = nextEnabled && !prev.enabled;
        const nextState = reEnabled
          ? {
              status:
                prev.state.status === 'auth_expired' || prev.state.status === 'error'
                  ? ('idle' as const)
                  : prev.state.status,
              lastRunAt: prev.state.lastRunAt,
              nextRunAt: now + nextInterval * 60_000,
              lastHttpStatus: prev.state.lastHttpStatus,
              consecutiveErrors: 0,
            }
          : {
              ...prev.state,
              ...(nextEnabled ? {} : { pausedReason: 'manual' as const, nextRunAt: undefined }),
            };

        const updatedJob: BackgroundJob = {
          ...prev,
          name: nextName,
          ...(nextTag ? { tag: nextTag } : { tag: undefined }),
          intervalMinutes: nextInterval,
          enabled: nextEnabled,
          http: nextHttp,
          ...(nextMeta ? { meta: nextMeta } : {}),
          updatedAt: now,
          state: nextState,
        };
        jobs[index] = updatedJob;
        await writeJobs(jobs);
        await syncBackgroundJobAlarm(jobs, now);
        return {
          operation: 'update',
          job: updatedJob,
          jobs: filterVisibleJobs(jobs, owner),
        };
      });
    }

    case 'remove': {
      const tag = normalizeOptionalToken(data.tag, 'tag', 64);
      const id = normalizeOptionalToken(data.id, 'id', 128);
      if (!id && !tag && owner === 'user') {
        throw new Error('__bg_jobs remove requires id or tag');
      }
      return runSerialized(async () => {
        const jobs = await readJobs();
        const next = jobs.filter(job => {
          const owned = owner === 'user' || job.owner === owner;
          if (!owned) return true;
          if (id) return job.id !== id;
          if (tag) return job.tag !== tag;
          // Non-user owner removing all of its own jobs (e.g. plugin uninstall cleanup).
          return false;
        });
        const removed = jobs.length - next.length;
        if (removed > 0) {
          await writeJobs(next);
          await syncBackgroundJobAlarm(next, deps.now());
        }
        return {
          operation: 'remove',
          removed,
          jobs: filterVisibleJobs(next, owner),
        };
      });
    }

    case 'run': {
      const tag = normalizeOptionalToken(data.tag, 'tag', 64);
      const id = normalizeOptionalToken(data.id, 'id', 128);
      const jobs = await readJobs();
      const visible = filterVisibleJobs(jobs, owner, tag);
      const targets = id
        ? visible.filter(job => job.id === id)
        : visible.filter(job => job.enabled);
      if (id && targets.length === 0) {
        throw new Error(`Background job not found: ${id}`);
      }
      const executed = await runBatchWithConcurrency(targets, deps, deps.now());
      return runSerialized(async () => {
        const latest = await readJobs();
        const updated = latest.map(job => {
          const result = executed.get(job.id);
          if (!result) return job;
          return {
            ...job,
            enabled: result.enabled ? job.enabled : false,
            updatedAt: result.updatedAt,
            state: result.state,
          };
        });
        if (executed.size > 0) {
          await writeJobs(updated);
          await syncBackgroundJobAlarm(updated, deps.now());
        }
        const ran = updated.filter(job => executed.has(job.id));
        return {
          operation: 'run',
          ran,
          ...(id ? { job: ran[0] } : {}),
          jobs: filterVisibleJobs(updated, owner, tag),
        };
      });
    }

    default:
      throw new Error(
        `Unsupported __bg_jobs operation: ${String((data as { operation?: unknown }).operation)}`,
      );
  }
}

export function initBackgroundJobScheduler(): void {
  if (schedulerInitialized) return;
  schedulerInitialized = true;

  chrome.alarms?.onAlarm?.addListener(alarm => {
    if (alarm.name === BACKGROUND_JOBS_ALARM_NAME) {
      void runDueBackgroundJobs().catch(error => {
        console.warn('[BackgroundJobs] Scheduled run failed:', error);
      });
    }
  });

  chrome.permissions?.onAdded?.addListener(() => {
    void runDueBackgroundJobs(defaultDeps, { forcePermissionMissing: true }).catch(() => {});
  });

  const reconcile = () => {
    void readJobs()
      .then(jobs => syncBackgroundJobAlarm(jobs))
      .catch(() => {});
  };
  chrome.runtime?.onStartup?.addListener(reconcile);
  chrome.runtime?.onInstalled?.addListener(reconcile);
  reconcile();
}

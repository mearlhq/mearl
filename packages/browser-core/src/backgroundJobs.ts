/**
 * Generic browser-extension background scheduled jobs protocol.
 *
 * Jobs are owned by a host-stamped owner (`plugin:<name>`, `agent`, or `user`),
 * persisted in extension storage, and executed by the MV3 `chrome.alarms`
 * scheduler. v1 executes `kind: 'http'` jobs natively inside the extension
 * Service Worker; the schema is a discriminated union so future job kinds can
 * extend it without breaking existing callers.
 */

export const BACKGROUND_JOB_LIMITS = {
  minIntervalMinutes: 5,
  maxIntervalMinutes: 1440,
  defaultIntervalMinutes: 30,
  defaultTimeoutMs: 10_000,
  maxTimeoutMs: 10_000,
  minTimeoutMs: 1_000,
  defaultMaxConsecutiveErrors: 5,
  maxConsecutiveErrorsCap: 20,
  maxRulesPerOwner: 20,
  maxRulesGlobal: 100,
  maxMetaBytes: 4096,
  maxHeaders: 8,
  maxTickConcurrency: 4,
  tickBudgetMs: 20_000,
} as const;

export const BACKGROUND_JOBS_UNSUPPORTED = 'BACKGROUND_JOBS_UNSUPPORTED';

export type BackgroundJobKind = 'http';

export type BackgroundJobStatus = 'idle' | 'ok' | 'auth_expired' | 'permission_missing' | 'error';

export type BackgroundJobPausedReason = 'manual' | 'auth_expired' | 'consecutive_errors';

export interface BackgroundHttpJobConfig {
  url: string;
  origin: string;
  method: 'GET' | 'HEAD';
  credentials: 'omit' | 'include';
  headers?: Record<string, string>;
  timeoutMs: number;
  pauseOnAuthError: boolean;
  maxConsecutiveErrors: number;
}

export interface BackgroundHttpJobInput {
  url: string;
  method?: 'GET' | 'HEAD';
  credentials?: 'omit' | 'include';
  headers?: Record<string, string>;
  timeoutMs?: number;
  pauseOnAuthError?: boolean;
  maxConsecutiveErrors?: number;
}

export interface BackgroundJobState {
  status: BackgroundJobStatus;
  pausedReason?: BackgroundJobPausedReason;
  lastRunAt?: number;
  nextRunAt?: number;
  lastHttpStatus?: number;
  lastError?: string;
  consecutiveErrors: number;
}

export interface BackgroundJob {
  id: string;
  /** Host-stamped owner identifier (e.g. `plugin:opencli`, `agent`, `user`). */
  owner: string;
  /** Optional per-owner idempotent key for upsert. */
  key?: string;
  /** Optional intra-owner grouping tag (e.g. `keepalive`, `monitor`). */
  tag?: string;
  name: string;
  kind: BackgroundJobKind;
  intervalMinutes: number;
  enabled: boolean;
  http: BackgroundHttpJobConfig;
  meta?: Record<string, unknown>;
  state: BackgroundJobState;
  createdAt: number;
  updatedAt: number;
}

export type BackgroundJobManageParams =
  | { operation: 'list'; owner: string; tag?: string }
  | {
      operation: 'upsert';
      owner: string;
      key?: string;
      tag?: string;
      name?: string;
      kind?: BackgroundJobKind;
      intervalMinutes?: number;
      enabled?: boolean;
      http: BackgroundHttpJobInput;
      meta?: Record<string, unknown>;
    }
  | {
      operation: 'update';
      owner: string;
      id: string;
      tag?: string;
      name?: string;
      intervalMinutes?: number;
      enabled?: boolean;
      http?: Partial<BackgroundHttpJobInput>;
      meta?: Record<string, unknown>;
    }
  | { operation: 'remove'; owner: string; id?: string; tag?: string }
  | { operation: 'run'; owner: string; id?: string; tag?: string };

export interface BackgroundJobManageResult {
  operation: BackgroundJobManageParams['operation'];
  jobs: BackgroundJob[];
  job?: BackgroundJob;
  removed?: number;
  ran?: BackgroundJob[];
}

export type PluginScheduleOperation = BackgroundJobManageParams['operation'];

export type PluginScheduleInput<O extends PluginScheduleOperation = PluginScheduleOperation> = Omit<
  Extract<BackgroundJobManageParams, { operation: O }>,
  'operation' | 'owner'
>;

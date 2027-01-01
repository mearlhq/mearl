import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_JOBS_ALARM_NAME,
  handleBackgroundJobsManage,
  runDueBackgroundJobs,
  type BackgroundJobRuntimeDeps,
} from '../backgroundJobHandlers';

describe('backgroundJobHandlers', () => {
  let storage: Record<string, unknown>;
  let alarms: Map<string, chrome.alarms.Alarm>;

  beforeEach(() => {
    storage = {};
    alarms = new Map();
    (globalThis as any).chrome = {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: storage[key] })),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(storage, patch);
          }),
        },
      },
      alarms: {
        get: vi.fn(async (name: string) => alarms.get(name)),
        create: vi.fn(async (name: string, info: chrome.alarms.AlarmCreateInfo) => {
          alarms.set(name, {
            name,
            scheduledTime: info.when ?? Date.now() + 60_000,
          });
        }),
        clear: vi.fn(async (name: string) => alarms.delete(name)),
      },
      permissions: {
        contains: vi.fn(async () => true),
      },
    };
  });

  function makeDeps(overrides: Partial<BackgroundJobRuntimeDeps> = {}): BackgroundJobRuntimeDeps {
    return {
      now: () => 1_700_000_000_000,
      fetchImpl: vi.fn(async () => new Response('ok', { status: 200 })) as unknown as typeof fetch,
      isDomainAuthorized: vi.fn(async () => true),
      hasOriginPermission: vi.fn(async () => true),
      ...overrides,
    };
  }

  it('isolates jobs by owner, deduplicates by key, and dynamically schedules alarms', async () => {
    const deps = makeDeps();
    const addedA = await handleBackgroundJobsManage(
      {
        operation: 'upsert',
        owner: 'plugin:opencli',
        key: 'https://example.com/api/me',
        tag: 'keepalive',
        name: 'Example',
        intervalMinutes: 15,
        http: { url: 'https://example.com/api/me', credentials: 'include', pauseOnAuthError: true },
      },
      deps,
    );
    expect(addedA.job?.owner).toBe('plugin:opencli');
    expect(addedA.job?.intervalMinutes).toBe(15);
    expect(alarms.get(BACKGROUND_JOBS_ALARM_NAME)?.scheduledTime).toBe(
      1_700_000_000_000 + 15 * 60_000,
    );

    // Upsert with same key updates in place.
    const updatedA = await handleBackgroundJobsManage(
      {
        operation: 'upsert',
        owner: 'plugin:opencli',
        key: 'https://example.com/api/me',
        tag: 'keepalive',
        intervalMinutes: 60,
        http: { url: 'https://example.com/api/me', credentials: 'include', pauseOnAuthError: true },
      },
      deps,
    );
    expect(updatedA.jobs).toHaveLength(1);
    expect(updatedA.job?.intervalMinutes).toBe(60);

    // Another plugin cannot see or delete plugin:opencli's jobs.
    const listB = await handleBackgroundJobsManage(
      { operation: 'list', owner: 'plugin:other' },
      deps,
    );
    expect(listB.jobs).toHaveLength(0);
    await expect(
      handleBackgroundJobsManage(
        { operation: 'update', owner: 'plugin:other', id: addedA.job!.id, enabled: false },
        deps,
      ),
    ).rejects.toThrow('Background job not found');

    const removed = await handleBackgroundJobsManage(
      { operation: 'remove', owner: 'plugin:opencli', id: addedA.job!.id },
      deps,
    );
    expect(removed.removed).toBe(1);
    expect(alarms.has(BACKGROUND_JOBS_ALARM_NAME)).toBe(false);
  });

  it('enforces double domain authorization and blocks loopback SSRF for plugins', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('ok', { status: 200 }),
    ) as unknown as typeof fetch;
    const deps = makeDeps({
      fetchImpl,
      isDomainAuthorized: vi.fn(async () => false),
      hasOriginPermission: vi.fn(async () => true),
    });

    await expect(
      handleBackgroundJobsManage(
        {
          operation: 'upsert',
          owner: 'plugin:opencli',
          http: { url: 'http://127.0.0.1:8080/admin' },
        },
        deps,
      ),
    ).rejects.toThrow('Loopback targets are not allowed');

    const added = await handleBackgroundJobsManage(
      {
        operation: 'upsert',
        owner: 'plugin:opencli',
        http: { url: 'https://example.com/api/me', credentials: 'include' },
      },
      deps,
    );
    const ran = await handleBackgroundJobsManage(
      { operation: 'run', owner: 'plugin:opencli', id: added.job!.id },
      deps,
    );
    expect(ran.job?.state.status).toBe('permission_missing');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('auto-pauses on 401/403 or manual redirect when pauseOnAuthError is true', async () => {
    const deps = makeDeps({
      fetchImpl: vi.fn(async () => ({
        type: 'opaqueredirect',
        status: 0,
        body: null,
      })) as unknown as typeof fetch,
    });
    const added = await handleBackgroundJobsManage(
      {
        operation: 'upsert',
        owner: 'plugin:opencli',
        http: {
          url: 'https://example.com/dashboard',
          credentials: 'include',
          pauseOnAuthError: true,
        },
      },
      deps,
    );
    const ran = await handleBackgroundJobsManage(
      { operation: 'run', owner: 'plugin:opencli', id: added.job!.id },
      deps,
    );
    expect(ran.job?.state.status).toBe('auth_expired');
    expect(ran.job?.state.pausedReason).toBe('auth_expired');
    expect(ran.job?.enabled).toBe(false);
    expect(alarms.has(BACKGROUND_JOBS_ALARM_NAME)).toBe(false);
  });

  it('runs due jobs on scheduled ticks and updates nextRunAt', async () => {
    let now = 1_700_000_000_000;
    const fetchImpl = vi.fn(
      async () => new Response('ok', { status: 200 }),
    ) as unknown as typeof fetch;
    const deps = makeDeps({ now: () => now, fetchImpl });

    await handleBackgroundJobsManage(
      {
        operation: 'upsert',
        owner: 'plugin:opencli',
        intervalMinutes: 30,
        http: { url: 'https://example.com/api/me', credentials: 'include' },
      },
      deps,
    );

    // Not due yet at t=0 (nextRunAt is t+30m).
    expect(await runDueBackgroundJobs(deps)).toHaveLength(0);

    // At t+30m, job runs and advances nextRunAt to t+60m.
    now += 30 * 60_000;
    const ran = await runDueBackgroundJobs(deps);
    expect(ran).toHaveLength(1);
    expect(ran[0].state.status).toBe('ok');
    expect(ran[0].state.nextRunAt).toBe(now + 30 * 60_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

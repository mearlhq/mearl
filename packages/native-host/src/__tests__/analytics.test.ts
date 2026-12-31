import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';

vi.mock('node:fs', () => ({
  default: {
    readFileSync: vi.fn(() => JSON.stringify({ clientId: '1234567890.1785123456' })),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
    linkSync: vi.fn(),
    renameSync: vi.fn(),
    unlinkSync: vi.fn(),
  },
}));

vi.mock('../version.js', () => ({
  NATIVE_HOST_VERSION: '2.0.0',
}));

import {
  classifyAnalyticsError,
  flushAnalytics,
  getAnalyticsClientId,
  normalizeArch,
  normalizeBrowserFamily,
  normalizeNodeMajor,
  normalizeOsName,
  normalizeOsVersion,
  resetCachedAnalyticsClientId,
  resolveBuildChannel,
  trackAction,
} from '../analytics.js';

describe('native-host analytics', () => {
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
  const expectedOsName = normalizeOsName(process.platform);
  const expectedOsVersion = normalizeOsVersion(os.release());
  const expectedArch = normalizeArch(process.arch);
  const expectedNodeMajor = normalizeNodeMajor(process.versions.node);

  beforeEach(() => {
    resetCachedAnalyticsClientId();
    fetchMock.mockClear();
    vi.mocked(fs.writeFileSync).mockReset();
    vi.mocked(fs.linkSync).mockReset();
    vi.mocked(fs.renameSync).mockReset();
    vi.mocked(fs.unlinkSync).mockReset();
    vi.mocked(fs.readFileSync).mockReturnValue(
      JSON.stringify({ clientId: '1234567890.1785123456' }),
    );
    vi.stubEnv('MEARL_ANALYTICS_ENDPOINT', 'https://metrics.example.com/collect');
    vi.stubEnv('MEARL_ANALYTICS_DISABLED', '');
    vi.stubEnv('DO_NOT_TRACK', '');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(async () => {
    await flushAnalytics(0);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('reports stable user_properties, fixed engagement time, batches events and reuses session', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-27T00:00:00.000Z'));
    try {
      trackAction('tab_list', {
        success: true,
        transport: 'extension',
        browser_name: 'Chrome',
        control_source: 'local',
        duration_ms: 25,
        extension_version: '2.0.0',
        mearl_version: 'overridden',
        page_location: 'https://override.example.com/custom',
        ga_reserved: 'dropped',
        google_reserved: 'dropped',
        firebase_reserved: 'dropped',
        ignored_object: { nested: true },
        ignored_nan: Number.NaN,
      });
      expect(fetchMock).not.toHaveBeenCalled();

      await flushAnalytics(100);

      const call = fetchMock.mock.calls[0];
      if (!call) throw new Error('Missing analytics request');
      const payload = JSON.parse(call[1]?.body as string);
      const sessionId = Math.floor(Date.now() / 1000);
      expect(payload).toEqual({
        client_id: '1234567890.1785123456',
        user_properties: {
          os_name: { value: expectedOsName },
          os_version: { value: expectedOsVersion },
          arch: { value: expectedArch },
          node_major: { value: expectedNodeMajor },
          native_host_version: { value: '2.0.0' },
          browser_name: { value: 'Chrome' },
        },
        events: [
          {
            name: 'agent_action',
            params: {
              action: 'tab_list',
              page_title: 'tab_list',
              page_location: 'https://mearl-cli.local/cli/tab_list',
              success: true,
              transport: 'extension',
              browser_name: 'Chrome',
              control_source: 'local',
              duration_ms: 25,
              extension_version: '2.0.0',
              session_id: sessionId,
              engagement_time_msec: 1,
              mearl_version: '2.0.0',
              runtime: 'native_host',
              build_channel: 'production',
            },
          },
        ],
      });
      expect(call[1]).toMatchObject({
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
      });

      vi.advanceTimersByTime(60_000);
      trackAction('tab_list', { duration_ms: 0 });
      trackAction('tab_list', { duration_ms: 0.2 });
      trackAction('page_wait', { duration_ms: 180_000 });
      vi.advanceTimersByTime(5_000);
      await Promise.resolve();
      const batched = JSON.parse(fetchMock.mock.calls[1]?.[1]?.body as string);
      expect(batched.events).toHaveLength(3);
      expect(batched.events[0].params.session_id).toBe(sessionId);
      expect(batched.events[0].params.engagement_time_msec).toBe(1);
      expect(batched.events[1].params.session_id).toBe(sessionId);
      expect(batched.events[1].params.engagement_time_msec).toBe(1);
      expect(batched.events[2].params.duration_ms).toBe(180_000);
      expect(batched.events[2].params.engagement_time_msec).toBe(1);
      expect(batched.events[2].params.page_location).toBe('https://mearl-cli.local/cli/page_wait');
      expect(batched.events[2].params.page_title).toBe('page_wait');

      vi.advanceTimersByTime(30 * 60 * 1000);
      trackAction('tab_list', { duration_ms: 10 });
      await flushAnalytics(100);
      const renewed = JSON.parse(fetchMock.mock.calls[2]?.[1]?.body as string);
      expect(renewed.events[0].params.session_id).toBe(sessionId + 65 + 30 * 60);
      expect(renewed.events[0].params.engagement_time_msec).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists session id across processes with throttled writes and falls back cleanly on fs errors', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-27T00:00:00.000Z'));
    try {
      const persistedId = Math.floor(Date.now() / 1000) - 120;
      const persistedLastActiveAt = Date.now() - 30_000;
      vi.mocked(fs.readFileSync).mockImplementation(filePath => {
        if (String(filePath).includes('analytics-session.json')) {
          return JSON.stringify({ id: persistedId, lastActiveAt: persistedLastActiveAt });
        }
        return JSON.stringify({ clientId: '1234567890.1785123456' });
      });

      trackAction('tab_list', { success: true });
      await flushAnalytics(100);
      const firstPayload = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
      expect(firstPayload.events[0].params.session_id).toBe(persistedId);
      // 30s since persistedLastActiveAt < 60s throttle interval -> no write yet.
      expect(fs.writeFileSync).not.toHaveBeenCalled();

      vi.advanceTimersByTime(60_000);
      trackAction('tab_list', { success: true });
      await flushAnalytics(100);
      expect(fs.writeFileSync).toHaveBeenCalledWith(
        expect.stringContaining('analytics-session.json.'),
        expect.stringContaining(`"id":${persistedId}`),
        expect.objectContaining({ mode: 0o600 }),
      );

      // FS failure falls back to in-memory session without throwing.
      resetCachedAnalyticsClientId();
      vi.mocked(fs.readFileSync).mockImplementation(filePath => {
        if (String(filePath).includes('analytics-session.json')) {
          throw new Error('EACCES');
        }
        return JSON.stringify({ clientId: '1234567890.1785123456' });
      });
      vi.mocked(fs.writeFileSync).mockImplementationOnce(() => {
        throw new Error('EROFS');
      });

      trackAction('tab_list', { success: true });
      await flushAnalytics(100);
      const fallbackPayload = JSON.parse(fetchMock.mock.calls[2]?.[1]?.body as string);
      expect(fallbackPayload.events[0].params.session_id).toBe(Math.floor(Date.now() / 1000));
    } finally {
      vi.useRealTimers();
    }
  });

  it('enforces the GA4 25-parameter ceiling dynamically per event', async () => {
    const manyParams: Record<string, string> = {};
    for (let index = 0; index < 30; index++) {
      manyParams[`custom_${index}`] = `value_${index}`;
    }
    trackAction('tab_list', manyParams);
    await flushAnalytics(100);
    const payload = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
    expect(Object.keys(payload.events[0].params).length).toBeLessThanOrEqual(25);
  });

  it('dispatches immediately when a batch reaches the 20-event limit and splits batches on browser change', async () => {
    for (let index = 0; index < 20; index++) {
      trackAction('send_request', { duration_ms: 5, browser_name: 'Chrome' });
    }
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const fullBatch = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
    expect(fullBatch.events).toHaveLength(20);
    expect(fullBatch.user_properties.browser_name).toEqual({ value: 'Chrome' });

    trackAction('tab_list', { browser_name: 'Chrome' });
    trackAction('tab_list', { browser_name: 'EgoLite' });
    await flushAnalytics(100);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      JSON.parse(fetchMock.mock.calls[1]?.[1]?.body as string).user_properties.browser_name,
    ).toEqual({
      value: 'Chrome',
    });
    expect(
      JSON.parse(fetchMock.mock.calls[2]?.[1]?.body as string).user_properties.browser_name,
    ).toEqual({
      value: 'EgoLite',
    });
  });

  it('normalizes environment metadata, browser families, and build channels', () => {
    expect(normalizeOsName('darwin')).toBe('macos');
    expect(normalizeOsName('win32')).toBe('windows');
    expect(normalizeOsName('linux')).toBe('linux');
    expect(normalizeOsVersion('24.3.0')).toBe('24.3');
    expect(normalizeOsVersion('6.8.0-45-generic')).toBe('6.8');
    expect(normalizeArch('ia32')).toBe('x86');
    expect(normalizeArch('x86-64')).toBe('x64');
    expect(normalizeArch('arm64')).toBe('arm64');
    expect(normalizeNodeMajor('22.23.4')).toBe('22');
    expect(normalizeBrowserFamily('Chrome Canary')).toBe('Chrome');
    expect(normalizeBrowserFamily('Edge Beta')).toBe('Edge');
    expect(normalizeBrowserFamily('EgoLite')).toBe('EgoLite');
    expect(normalizeBrowserFamily('My Secret Work Profile')).toBe('Browser');
    expect(resolveBuildChannel('unknown')).toBe('development');
    expect(resolveBuildChannel('3.9.0-beta.1')).toBe('beta');
    expect(resolveBuildChannel('3.9.0')).toBe('production');
  });

  it('enforces GA4 36-char user_properties limit and survives synchronous fetch throws when flushing', async () => {
    trackAction('tab_list', {
      browser_name: 'A'.repeat(60),
    });
    await flushAnalytics(100);
    const payload = JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string);
    expect(payload.user_properties.browser_name.value).toHaveLength(36);

    fetchMock.mockImplementationOnce(() => {
      throw new TypeError('Invalid URL');
    });
    expect(() => trackAction('tab_list', { success: true })).not.toThrow();
    await flushAnalytics(100);
  });

  it('skips private actions, invalid names, and opt-out configurations', async () => {
    trackAction('__extension_reload');
    trackAction('invalid action name');
    await flushAnalytics(100);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv('MEARL_ANALYTICS_DISABLED', '1');
    trackAction('tab_list');
    await flushAnalytics(100);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv('MEARL_ANALYTICS_DISABLED', '');
    vi.stubEnv('DO_NOT_TRACK', '1');
    trackAction('tab_list');
    await flushAnalytics(100);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv('DO_NOT_TRACK', '');
    vi.mocked(fs.readFileSync).mockReturnValue(
      JSON.stringify({ clientId: '1234567890.1785123456', analyticsDisabled: true }),
    );
    trackAction('tab_list');
    await flushAnalytics(100);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('waits briefly for in-flight analytics requests on flush', async () => {
    let resolveFetch!: () => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>(resolve => {
          resolveFetch = () => resolve(new Response(null, { status: 204 }));
        }),
    );

    trackAction('tab_list', { success: true });
    let flushed = false;
    const flushPromise = flushAnalytics(500).then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);
    resolveFetch();
    await flushPromise;
    expect(flushed).toBe(true);
  });

  it('groups errors without raw messages', () => {
    expect(classifyAnalyticsError(new Error('Request timed out after 1000ms'))).toBe('timeout');
    expect(classifyAnalyticsError(new Error('Cookie access not authorized'))).toBe(
      'permission_denied',
    );
    expect(classifyAnalyticsError(new Error('No matching tab found'))).toBe('not_found');
    expect(classifyAnalyticsError(new Error('Native host disconnected'))).toBe('unavailable');
    expect(classifyAnalyticsError(new Error('tabId is required'))).toBe('invalid_request');
    expect(classifyAnalyticsError(new Error('Script failed'))).toBe('execution_error');
  });

  it('does not send analytics without a configured endpoint or capability', async () => {
    vi.stubEnv('MEARL_ANALYTICS_ENDPOINT', '');
    trackAction('tab_list');
    await flushAnalytics(100);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('adopts a valid extension client id only when config.json has no clientId yet', () => {
    vi.mocked(fs.readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });

    expect(getAnalyticsClientId('777777.888888')).toBe('777777.888888');
    expect(fs.writeFileSync).toHaveBeenCalledWith(
      expect.stringContaining('config.json.'),
      expect.stringContaining('"clientId": "777777.888888"'),
      expect.objectContaining({ mode: 0o600 }),
    );
    expect(fs.linkSync).toHaveBeenCalledWith(
      expect.stringContaining('config.json.'),
      expect.stringContaining('config.json'),
    );

    resetCachedAnalyticsClientId();
    vi.mocked(fs.readFileSync).mockReturnValueOnce(
      JSON.stringify({ clientId: '1234567890.1785123456' }),
    );
    expect(getAnalyticsClientId('999999.111111')).toBe('1234567890.1785123456');

    resetCachedAnalyticsClientId();
    vi.mocked(fs.readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });
    expect(getAnalyticsClientId('not-a-valid-id')).toMatch(/^\d+\.\d+$/);
  });

  it('adopts the winning clientId or preserves existing keys when concurrent first-create hits EEXIST', () => {
    vi.mocked(fs.readFileSync)
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      })
      .mockReturnValueOnce(JSON.stringify({ clientId: '333333.444444' }));
    vi.mocked(fs.linkSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
    });

    expect(getAnalyticsClientId('777777.888888')).toBe('333333.444444');

    resetCachedAnalyticsClientId();
    vi.mocked(fs.readFileSync)
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      })
      .mockReturnValueOnce(JSON.stringify({ analyticsDisabled: false }));
    vi.mocked(fs.linkSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' });
    });

    expect(getAnalyticsClientId('777777.888888')).toBe('777777.888888');
    expect(fs.writeFileSync).toHaveBeenLastCalledWith(
      expect.stringContaining('config.json.'),
      expect.stringContaining('"analyticsDisabled": false'),
      expect.objectContaining({ mode: 0o600 }),
    );
  });
});

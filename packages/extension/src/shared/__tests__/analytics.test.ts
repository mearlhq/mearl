import { afterAll, afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  adoptAnalyticsClientId,
  applyNativeAnalyticsHandshake,
  clearCachedAnalyticsClientId,
  initAnalytics,
  markNativeAnalyticsIdentitySettled,
  normalizePlatformArch,
  normalizePlatformOs,
  readStoredAnalyticsClientId,
  sanitizeAnalyticsText,
  setAnalyticsDisabled,
  trackEvent,
} from '../analytics';

vi.hoisted(() => {
  vi.stubEnv('VITE_MEARL_ANALYTICS_ID', 'fixture-id');
  vi.stubEnv('VITE_MEARL_ANALYTICS_SECRET', 'fixture-secret');
});
afterAll(() => vi.unstubAllEnvs());

describe('analytics', () => {
  const localGet = chrome.storage.local.get as Mock;
  const localSet = chrome.storage.local.set as Mock;
  const getManifest = chrome.runtime.getManifest as Mock;
  const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
  const sessionGet = vi.fn();
  const sessionSet = vi.fn();
  const getPlatformInfo = vi.fn();
  const getUILanguage = vi.fn();
  const originalUserAgent = navigator.userAgent;

  function payloadAt(index: number) {
    const call = fetchMock.mock.calls[index];
    if (!call) throw new Error(`Missing fetch call at index ${index}`);
    return JSON.parse(call[1]?.body as string);
  }

  beforeEach(() => {
    clearCachedAnalyticsClientId();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-27T00:00:00.000Z'));
    (chrome.storage as any).session = {
      get: sessionGet,
      set: sessionSet,
      remove: vi.fn(),
    };
    (chrome.runtime as any).getPlatformInfo = getPlatformInfo;
    getPlatformInfo.mockImplementation(
      (callback?: (info: { os: string; arch: string }) => void) => {
        const info = { os: 'mac', arch: 'arm64' };
        callback?.(info);
        return Promise.resolve(info);
      },
    );
    (chrome.i18n as any).getUILanguage = getUILanguage;
    getUILanguage.mockReturnValue('zh-CN');
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36',
    });
    localGet.mockResolvedValue({
      ga_client_id: '1234567890.1785123456',
      ga_client_source: 'native',
    });
    localSet.mockResolvedValue(undefined);
    sessionGet.mockResolvedValue({
      ga_session: {
        id: '1785123456789',
        timestamp: Date.now(),
      },
    });
    sessionSet.mockResolvedValue(undefined);
    getManifest.mockReturnValue({ version: '2.0.0' });
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  afterEach(() => {
    delete (chrome.storage as any).session;
    delete (chrome.runtime as any).getPlatformInfo;
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: originalUserAgent,
    });
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('uses a valid shared identity, reports OS/browser environment and suppresses noisy sub-second engagement', async () => {
    await initAnalytics('panel');

    const pageViewPayload = payloadAt(0);
    expect(pageViewPayload.client_id).toBe('1234567890.1785123456');
    expect(localSet).not.toHaveBeenCalled();
    expect(pageViewPayload.user_properties).toEqual({
      extension_version: { value: '2.0.0' },
      os_name: { value: 'macos' },
      arch: { value: 'arm64' },
      browser_name: { value: 'Chrome' },
      browser_major: { value: '136' },
      locale: { value: 'zh-CN' },
    });
    expect(pageViewPayload.events[0]).toEqual({
      name: 'page_view',
      params: {
        session_id: 1785123456,
        engagement_time_msec: 1,
        mearl_version: '2.0.0',
        runtime: 'extension',
        build_channel: 'development',
        browser_name: 'Chrome',
        page_title: 'panel',
        page_location: 'https://mearl-extension.local/panel',
      },
    });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
    });

    vi.advanceTimersByTime(2_500);
    await trackEvent('import_mock', {
      result_count: 2,
      ga_reserved: 'dropped',
      google_reserved: 'dropped',
      firebase_reserved: 'dropped',
      ignored_nested: { a: 1 },
      ignored_nan: Number.NaN,
    });

    const actionPayload = payloadAt(1);
    expect(actionPayload.events[0]).toEqual({
      name: 'import_mock',
      params: {
        session_id: 1785123456,
        mearl_version: '2.0.0',
        runtime: 'extension',
        build_channel: 'development',
        browser_name: 'Chrome',
        engagement_time_msec: 2_500,
        result_count: 2,
        page_title: 'panel',
        page_location: 'https://mearl-extension.local/panel',
      },
    });

    // Brief (< 1s) visibility hides do not emit noisy page_engagement events.
    vi.advanceTimersByTime(400);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Resuming and staying visible >= 1s emits page_engagement when hidden.
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(1_500);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    expect(payloadAt(2).events[0]).toEqual({
      name: 'page_engagement',
      params: {
        session_id: 1785123456,
        mearl_version: '2.0.0',
        runtime: 'extension',
        build_channel: 'development',
        browser_name: 'Chrome',
        engagement_time_msec: 1_500,
        page_title: 'panel',
        page_location: 'https://mearl-extension.local/panel',
      },
    });
  });

  it('truncates idle page engagement at 60s and caps a single flush at 5 minutes', async () => {
    await initAnalytics('panel');

    // Leaving the page open without interaction for 10 minutes only counts 60s of active time.
    vi.advanceTimersByTime(10 * 60 * 1000);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(payloadAt(1).events[0].params.engagement_time_msec).toBe(60_000);

    // Sustained user activity over 7 minutes is capped at 5 minutes per flush.
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    for (let step = 0; step < 14; step++) {
      vi.advanceTimersByTime(30_000);
      window.dispatchEvent(new Event('pointerdown'));
    }
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(payloadAt(2).events[0].params.engagement_time_msec).toBe(5 * 60 * 1000);
  });

  it('enforces the GA4 25-parameter ceiling dynamically per event', async () => {
    const manyParams: Record<string, string> = {};
    for (let index = 0; index < 30; index++) {
      manyParams[`custom_${index}`] = `value_${index}`;
    }
    await trackEvent('import_mock', manyParams);
    expect(Object.keys(payloadAt(0).events[0].params).length).toBeLessThanOrEqual(25);
  });

  it('normalizes OS and architecture identifiers, clamps sub-ms engagement, and drops invalid event names', async () => {
    expect(normalizePlatformOs('mac')).toBe('macos');
    expect(normalizePlatformOs('win')).toBe('windows');
    expect(normalizePlatformOs('cros')).toBe('chromeos');
    expect(normalizePlatformArch('x86-64')).toBe('x64');
    expect(normalizePlatformArch('x86-32')).toBe('x86');
    expect(normalizePlatformArch('arm64')).toBe('arm64');

    await trackEvent('bad event name!', { count: 1 });
    expect(fetchMock).not.toHaveBeenCalled();

    await trackEvent('sub_ms_event', undefined, { engagementTime: 0.2 });
    expect(payloadAt(0).events[0].params.engagement_time_msec).toBe(1);
    expect(payloadAt(0).events[0].params.page_title).toBe('background');
    expect(payloadAt(0).events[0].params.page_location).toBe(
      'https://mearl-extension.local/background',
    );
  });

  it('redacts direct identifiers and secrets while preserving the error structure', () => {
    const sanitized = sanitizeAnalyticsText(
      'Error for foo@example.com at /Users/tuyan/app.ts ' +
        'https://example.com/api?token=abc&mode=test Bearer header.payload.signature',
      300,
    );

    expect(sanitized).toBe(
      'Error for [email] at /Users/[user]/app.ts ' +
        'https://example.com/api?token=[redacted]&mode=[redacted] Bearer [redacted]',
    );
  });

  it('keeps the extension id until the native host id replaces it', async () => {
    localGet.mockResolvedValue({ ga_client_id: 'legacy-uuid-client' });
    markNativeAnalyticsIdentitySettled();

    await trackEvent('import_mock', { result_count: 1 });

    const ownId = payloadAt(0).client_id as string;
    expect(ownId).toMatch(/^\d+\.\d+$/);
    expect(localSet).toHaveBeenCalledWith({
      ga_client_id: ownId,
      ga_client_source: 'extension',
    });

    expect(adoptAnalyticsClientId('not-a-client-id')).toBe(false);
    expect(adoptAnalyticsClientId('1234567890.1785123456')).toBe(true);
    await trackEvent('import_mock', { result_count: 2 });

    expect(payloadAt(1).client_id).toBe('1234567890.1785123456');
    expect(localSet).toHaveBeenLastCalledWith({
      ga_client_id: '1234567890.1785123456',
      ga_client_source: 'native',
    });
  });

  it('syncs native client id updates across pages even when source stays native', async () => {
    await trackEvent('import_mock', { result_count: 1 });
    expect(payloadAt(0).client_id).toBe('1234567890.1785123456');

    const listener = vi.mocked(chrome.storage.onChanged.addListener).mock.calls.at(-1)?.[0];
    expect(listener).toBeTypeOf('function');

    listener?.(
      {
        ga_client_id: { oldValue: '1234567890.1785123456', newValue: '111111.222222' },
        ga_client_source: { oldValue: 'native', newValue: 'extension' },
      },
      'local',
    );
    await trackEvent('import_mock', { result_count: 2 });
    expect(payloadAt(1).client_id).toBe('1234567890.1785123456');

    listener?.(
      {
        ga_client_id: { oldValue: '1234567890.1785123456', newValue: '9876543210.1785999999' },
      },
      'local',
    );
    await trackEvent('import_mock', { result_count: 3 });
    expect(payloadAt(2).client_id).toBe('9876543210.1785999999');
  });

  it('keeps adopted native id when racing with initial extension id write and ignores storage errors', async () => {
    localGet.mockResolvedValueOnce({});
    markNativeAnalyticsIdentitySettled();
    let finishInitialWrite!: () => void;
    localSet.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finishInitialWrite = resolve;
        }),
    );
    localSet.mockRejectedValueOnce(new Error('storage quota'));

    const pending = trackEvent('import_mock', { result_count: 1 });
    await vi.waitFor(() => expect(localSet).toHaveBeenCalledTimes(1));

    expect(adoptAnalyticsClientId('222222.333333')).toBe(true);
    finishInitialWrite();
    await pending;

    expect(payloadAt(0).client_id).toBe('222222.333333');
    expect(localSet).toHaveBeenLastCalledWith({
      ga_client_id: '222222.333333',
      ga_client_source: 'native',
    });
  });

  it('falls back to an in-memory session when chrome.storage.session is unavailable and never rejects on storage failure', async () => {
    sessionGet.mockRejectedValueOnce(new Error('storage unavailable'));

    await expect(trackEvent('import_mock', { result_count: 1 })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(payloadAt(0).events[0].params.session_id).toBe(Math.floor(Date.now() / 1000));
    expect(payloadAt(0).events[0].params.engagement_time_msec).toBe(1);

    clearCachedAnalyticsClientId();
    localGet.mockRejectedValueOnce(new Error('local storage unavailable'));
    await expect(trackEvent('import_mock', { result_count: 2 })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('respects synced analyticsDisabled state across storage and runtime updates', async () => {
    localGet.mockResolvedValueOnce({ ga_analytics_disabled: true });
    await trackEvent('import_mock', { result_count: 1 });
    expect(fetchMock).not.toHaveBeenCalled();

    setAnalyticsDisabled(false);
    expect(localSet).toHaveBeenCalledWith({ ga_analytics_disabled: false });
    await trackEvent('import_mock', { result_count: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const listener = vi.mocked(chrome.storage.onChanged.addListener).mock.calls.at(-1)?.[0];
    listener?.(
      {
        ga_analytics_disabled: { oldValue: false, newValue: true },
      },
      'local',
    );
    await trackEvent('import_mock', { result_count: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('waits briefly for native host identity before minting an extension client id', async () => {
    localGet.mockResolvedValue({});

    const pending = trackEvent('extension_install', undefined, { engagementTime: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();

    expect(adoptAnalyticsClientId('555555.666666')).toBe(true);
    await pending;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(payloadAt(0).client_id).toBe('555555.666666');
    expect(localSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ ga_client_source: 'extension' }),
    );
  });

  it('unblocks immediately when native identity settles as unavailable or disabled', async () => {
    localGet.mockResolvedValue({});

    const pendingInstall = trackEvent('extension_install', undefined, { engagementTime: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();

    markNativeAnalyticsIdentitySettled();
    await pendingInstall;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(payloadAt(0).client_id).toMatch(/^\d+\.\d+$/);

    clearCachedAnalyticsClientId();
    localGet.mockResolvedValue({});
    const pendingDisabled = trackEvent('extension_update', undefined, { engagementTime: 1 });
    await Promise.resolve();
    await Promise.resolve();
    setAnalyticsDisabled(true);
    await pendingDisabled;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads stored client id for ping without creating a new one', async () => {
    localGet.mockResolvedValueOnce({});
    await expect(readStoredAnalyticsClientId()).resolves.toBeUndefined();
    expect(localSet).not.toHaveBeenCalled();

    localGet.mockResolvedValueOnce({ ga_client_id: '444444.555555' });
    await expect(readStoredAnalyticsClientId()).resolves.toBe('444444.555555');
  });

  it('skips native identity wait when native source is already synced', async () => {
    await trackEvent('page_view');
    expect(sessionGet).not.toHaveBeenCalledWith('ga_native_identity_settled');
    expect(payloadAt(0).client_id).toBe('1234567890.1785123456');
  });

  it('waits on extension-sourced ids, falls back after 5s timeout, and commits local before session settlement', async () => {
    localGet.mockResolvedValue({
      ga_client_id: '111111.222222',
      ga_client_source: 'extension',
    });

    const pendingTimeout = trackEvent('extension_update', undefined, { engagementTime: 1 });
    await Promise.resolve();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    await pendingTimeout;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(payloadAt(0).client_id).toBe('111111.222222');

    clearCachedAnalyticsClientId();
    sessionSet.mockClear();
    let resolveLocalWrite!: () => void;
    localSet.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveLocalWrite = resolve;
        }),
    );

    applyNativeAnalyticsHandshake({
      disabled: false,
      clientId: '888888.999999',
    });
    expect(localSet).toHaveBeenLastCalledWith({
      ga_analytics_disabled: false,
      ga_client_id: '888888.999999',
      ga_client_source: 'native',
    });
    expect(sessionSet).not.toHaveBeenCalledWith({ ga_native_identity_settled: true });

    resolveLocalWrite();
    await Promise.resolve();
    await Promise.resolve();
    expect(sessionSet).toHaveBeenCalledWith({ ga_native_identity_settled: true });
  });
});

import { describe, expect, it, vi } from 'vitest';
import { createSiteHelpers } from '../pluginSiteHelpers.js';

describe('pluginSiteHelpers context.request', () => {
  function makeHost(invoke: ReturnType<typeof vi.fn>) {
    return createSiteHelpers({
      source: 'cli',
      defaultOptions: {},
      assertActive: () => {},
      invoke,
    });
  }

  it('forwards params, urlencoded form, formData, and csrfCookie cleanly', async () => {
    const invoke = vi.fn(async () => ({
      status: 200,
      body: { ok: true },
      url: 'https://intranet.example/api/save',
    }));
    const { request } = makeHost(invoke);

    const res = await request('https://intranet.example/api/save', {
      method: 'POST',
      params: { page: 2, empty: null },
      form: { status: 'approved', id: 42 },
      csrfCookie: { cookie: ['session_csrf', 'csrf'], header: 'X-CSRF-Token' },
      expectJson: true,
    });

    expect(res.body).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledWith(
      'send_request',
      expect.objectContaining({
        url: 'https://intranet.example/api/save',
        method: 'POST',
        responseType: 'auto',
        params: { page: '2' },
        body: 'status=approved&id=42',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        csrfCookie: { cookie: ['session_csrf', 'csrf'], header: 'X-CSRF-Token' },
      }),
      {},
    );
  });

  it('classifies 401, login redirect, and login HTML as AUTH_EXPIRED while keeping 403 and 502 distinct', async () => {
    const invoke = vi.fn();
    const { request } = makeHost(invoke);

    // 401 -> AUTH_EXPIRED
    invoke.mockResolvedValueOnce({ status: 401, body: 'unauthorized' });
    await expect(
      request('https://intranet.example/api/me', { expectJson: true }),
    ).rejects.toMatchObject({
      code: 'AUTH_EXPIRED',
      metadata: expect.objectContaining({ reason: 'http_401' }),
    });

    // Cross-origin SSO redirect -> AUTH_EXPIRED with redacted ticket
    invoke.mockResolvedValueOnce({
      status: 200,
      url: 'https://sso.example/login?ticket=SECRET123&next=/app',
      redirected: true,
      body: '<html><title>SSO Login</title></html>',
    });
    const redirectedRes = await request('https://intranet.example/api/me', {
      expectJson: true,
      throwOnError: false,
    });
    expect(redirectedRes.authExpired).toBe(true);
    expect(redirectedRes.authExpiredReason).toBe('login_redirect');
    expect(redirectedRes.loginUrl).toBe(
      'https://sso.example/login?ticket=%5BREDACTED%5D&next=%2Fapp',
    );

    // 403 RBAC error -> NOT authExpired
    invoke.mockResolvedValueOnce({ status: 403, body: { error: 'forbidden' } });
    const forbidden = await request('https://intranet.example/api/admin', {
      expectJson: true,
      throwOnError: false,
    });
    expect(forbidden.authExpired).toBeUndefined();
    expect(forbidden.status).toBe(403);

    // 502 HTML gateway error -> NOT authExpired
    invoke.mockResolvedValueOnce({
      status: 502,
      body: '<!doctype html><html><title>502 Bad Gateway</title></html>',
    });
    const gatewayErr = await request('https://intranet.example/api/items', {
      expectJson: true,
      throwOnError: false,
    });
    expect(gatewayErr.authExpired).toBeUndefined();
    expect(gatewayErr.status).toBe(502);
  });

  it('retries transient 503 only on safe methods when retry is enabled', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ status: 503, body: 'unavailable' })
      .mockResolvedValueOnce({ status: 200, body: { ok: true } });
    const { request } = makeHost(invoke);

    const res = await request('https://intranet.example/api/list', {
      expectJson: true,
      retry: { maxAttempts: 2, baseDelayMs: 1 },
    });
    expect(res.body).toEqual({ ok: true });
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});

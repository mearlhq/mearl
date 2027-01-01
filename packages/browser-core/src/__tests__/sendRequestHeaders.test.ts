import { describe, expect, it } from 'vitest';
import { redactSensitiveUrl, resolveCsrfHeader } from '../sendRequestHeaders.js';

describe('resolveCsrfHeader', () => {
  it('preserves default XSRF-TOKEN injection while skipping HttpOnly cookies', () => {
    expect(
      resolveCsrfHeader(
        [
          { name: 'XSRF-TOKEN', value: 'secret', httpOnly: true },
          { name: 'XSRF-TOKEN', value: 'readable', httpOnly: false, path: '/api' },
        ],
        undefined,
        {},
        'GET',
      ),
    ).toEqual({ name: 'X-XSRF-TOKEN', value: 'readable' });

    expect(
      resolveCsrfHeader(
        [{ name: 'XSRF-TOKEN', value: 'readable', httpOnly: false }],
        undefined,
        { 'x-xsrf-token': 'explicit' },
        'POST',
      ),
    ).toBeUndefined();
  });

  it('supports fallback cookie lists, non-safe method gating, and optional URL decoding', () => {
    const cookies = [
      { name: 'session_csrf', value: 'blocked', httpOnly: true },
      { name: 'csrf', value: 'abc%3D123%2B', httpOnly: false },
    ];
    // Skipped on GET by default.
    expect(
      resolveCsrfHeader(
        cookies,
        { cookie: ['session_csrf', 'csrf'], header: 'X-CSRF-Token', decode: true },
        {},
        'GET',
      ),
    ).toBeUndefined();
    // Injected on POST, skipping HttpOnly session_csrf and decoding csrf.
    expect(
      resolveCsrfHeader(
        cookies,
        { cookie: ['session_csrf', 'csrf'], header: 'X-CSRF-Token', decode: true },
        {},
        'POST',
      ),
    ).toEqual({ name: 'X-CSRF-Token', value: 'abc=123+' });
  });

  it('rejects forbidden or invalid target header names', () => {
    const cookies = [{ name: 'csrf', value: 'tok' }];
    expect(() =>
      resolveCsrfHeader(cookies, { cookie: 'csrf', header: 'Authorization' }, {}, 'POST'),
    ).toThrow('Forbidden csrfCookie header');
    expect(() =>
      resolveCsrfHeader(cookies, { cookie: 'csrf', header: 'X-Bad\r\nHeader' }, {}, 'POST'),
    ).toThrow('Invalid csrfCookie header');
  });
});

describe('redactSensitiveUrl', () => {
  it('redacts sensitive query parameters and embedded credentials', () => {
    expect(
      redactSensitiveUrl(
        'https://user:pass@sso.example.com/login?ticket=ST-123&next=/app&access_token=xyz',
      ),
    ).toBe(
      'https://sso.example.com/login?ticket=%5BREDACTED%5D&next=%2Fapp&access_token=%5BREDACTED%5D',
    );
  });
});

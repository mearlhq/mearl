import type { SendRequestCsrfCookie } from './browserActionProtocol.js';
import { findSendRequestHeaderName } from './sendRequestFiles.js';

export interface SendRequestSourceHeaders {
  referer?: string;
  origin?: string;
}

export interface CsrfCookieCandidate {
  name: string;
  value: string;
  httpOnly?: boolean;
  path?: string;
}

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const VALID_HEADER_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9a-zA-Z]+$/;
const FORBIDDEN_CSRF_HEADER_RE =
  /^(cookie|host|origin|referer|authorization|proxy-authorization|content-length|transfer-encoding|connection|upgrade|te|trailer|sec-.*|proxy-.*)$/i;
const SENSITIVE_QUERY_PARAM_RE =
  /(^|[_-])(token|ticket|access_token|refresh_token|id_token|auth|sig|signature|code|secret|key|password|passwd|session|st|lt)$/i;

function resolveHeader(
  headers: Record<string, string>,
  name: string,
  fallback: string,
): string | undefined {
  const key = findSendRequestHeaderName(headers, name);
  if (!key) return fallback;
  return headers[key] === '' ? undefined : headers[key];
}

export function getSendRequestSourceHeaders(
  targetUrl: URL,
  headers: Record<string, string> = {},
): SendRequestSourceHeaders {
  return {
    referer: resolveHeader(headers, 'Referer', `${targetUrl.origin}/mearl`),
    origin: resolveHeader(headers, 'Origin', targetUrl.origin),
  };
}

/**
 * Resolves a CSRF header from browser cookies inside the browser/CDP backend so
 * cookie values never leave the browser boundary. Filters out HttpOnly cookies,
 * rejects forbidden/sensitive target headers, and respects caller-supplied headers.
 */
export function resolveCsrfHeader(
  cookies: readonly CsrfCookieCandidate[] | undefined,
  csrfCookie: SendRequestCsrfCookie | undefined,
  requestHeaders: Record<string, string> = {},
  method = 'GET',
): { name: string; value: string } | undefined {
  if (!cookies?.length) return undefined;

  if (!csrfCookie) {
    if (findSendRequestHeaderName(requestHeaders, 'x-xsrf-token')) return undefined;
    const match = cookies
      .filter(cookie => cookie.name === 'XSRF-TOKEN' && cookie.httpOnly !== true && cookie.value)
      .sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))[0];
    return match ? { name: 'X-XSRF-TOKEN', value: match.value } : undefined;
  }

  const headerName = typeof csrfCookie.header === 'string' ? csrfCookie.header.trim() : '';
  if (!headerName || !VALID_HEADER_TOKEN_RE.test(headerName)) {
    throw new Error(`Invalid csrfCookie header name: ${String(csrfCookie.header)}`);
  }
  if (FORBIDDEN_CSRF_HEADER_RE.test(headerName)) {
    throw new Error(`Forbidden csrfCookie header name: ${headerName}`);
  }

  const rawNames = Array.isArray(csrfCookie.cookie) ? csrfCookie.cookie : [csrfCookie.cookie];
  const cookieNames = rawNames
    .map(name => (typeof name === 'string' ? name.trim() : ''))
    .filter(Boolean);
  if (cookieNames.length === 0) {
    throw new Error('csrfCookie.cookie must specify at least one non-empty cookie name');
  }

  const normalizedMethod = method.toUpperCase();
  if (Array.isArray(csrfCookie.methods) && csrfCookie.methods.length > 0) {
    const allowed = new Set(csrfCookie.methods.map(item => String(item).toUpperCase()));
    if (!allowed.has(normalizedMethod)) return undefined;
  } else if (SAFE_HTTP_METHODS.has(normalizedMethod)) {
    return undefined;
  }

  if (findSendRequestHeaderName(requestHeaders, headerName)) return undefined;

  for (const cookieName of cookieNames) {
    const match = cookies
      .filter(cookie => cookie.name === cookieName && cookie.httpOnly !== true && cookie.value)
      .sort((a, b) => (b.path?.length ?? 0) - (a.path?.length ?? 0))[0];
    if (!match) continue;
    let value = match.value;
    if (csrfCookie.decode) {
      try {
        value = decodeURIComponent(value);
      } catch {
        // Keep raw value when cookie contains literal '%' sequences.
      }
    }
    return { name: headerName, value };
  }
  return undefined;
}

/** Strips sensitive query parameter values and embedded credentials from URLs before surfacing them in errors or login hints. */
export function redactSensitiveUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = '';
    parsed.password = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_PARAM_RE.test(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

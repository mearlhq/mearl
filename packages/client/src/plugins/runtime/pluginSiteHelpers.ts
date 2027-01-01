import { invokePageEvalWithArgs } from '../../pageEvalArguments.js';
import type { UnifiedInvokeOptions } from '../../unified.js';
import {
  redactSensitiveUrl,
  type PluginInvocationSource,
  type SendRequestCsrfCookie,
  type SendRequestFormValue,
} from '@mearl/browser-core';

export type AuthExpiredReason = 'http_401' | 'login_redirect' | 'html_login_page';

export interface PluginSiteRequestRetryOptions {
  /** Maximum attempts including the initial try (clamped to 1..3, default 2 when retry=true). */
  maxAttempts?: number;
  /** Base delay in ms before the first retry (default 200). */
  baseDelayMs?: number;
}

export interface PluginSiteRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** Query string parameters appended to the URL (null/undefined values omitted). */
  params?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  /** application/x-www-form-urlencoded payload (mutually exclusive with body/formData/files). */
  form?: Record<string, SendRequestFormValue>;
  /** multipart/form-data fields forwarded to send_request. */
  formData?: Record<string, SendRequestFormValue>;
  /** Copy a non-HttpOnly cookie into a target header inside the browser backend. */
  csrfCookie?: SendRequestCsrfCookie;
  withCookies?: boolean;
  responseType?: 'text' | 'json' | 'base64' | 'auto';
  expectJson?: boolean;
  throwOnError?: boolean;
  /** Opt-in retry for safe HTTP methods (GET/HEAD/OPTIONS) on network errors or 429/502/503/504. */
  retry?: boolean | PluginSiteRequestRetryOptions;
  tabId?: number;
  files?: unknown;
  browser?: string;
  session?: string;
  timeoutSec?: number;
}

export interface PluginSiteRequestResult {
  status: number;
  headers?: Record<string, string>;
  body: any;
  url?: string;
  redirected?: boolean;
  authExpired?: boolean;
  authExpiredReason?: AuthExpiredReason;
  loginUrl?: string;
  raw?: unknown;
}

export interface PluginSiteTabOptions {
  url?: string;
  domain?: string;
  tabId?: number;
  reuse?: 'prefer' | 'always' | 'never';
  closeOnExit?: boolean;
  browser?: string;
  session?: string;
}

export type PluginSiteTabTarget = string | PluginSiteTabOptions;

export interface PluginSiteTabHandle {
  readonly tabId: number;
  readonly url: string;
  readonly browserId?: string;
  readonly sessionId?: string;
  invoke(
    action: string,
    payload?: Record<string, any>,
    options?: UnifiedInvokeOptions,
  ): Promise<any>;
  eval<T = unknown>(expression: string, ...args: unknown[]): Promise<T>;
  request(url: string, options?: PluginSiteRequestOptions): Promise<PluginSiteRequestResult>;
}

export interface SiteHelperHost {
  readonly source: PluginInvocationSource;
  readonly defaultOptions: Readonly<UnifiedInvokeOptions>;
  assertActive(): void;
  invoke(
    action: string,
    payload?: Record<string, any>,
    options?: UnifiedInvokeOptions,
  ): Promise<any>;
}

const TARGET_CHANGED = 'Target tab closed or navigated to another origin after permission grant';

function guardOriginExpression(expression: string, origin: string, hasArgs: boolean): string {
  const check = `const { ancestorOrigins, origin: frameOrigin } = window.location;
    const topOrigin = ancestorOrigins?.[ancestorOrigins.length - 1] ?? frameOrigin;
    if (topOrigin !== ${JSON.stringify(origin)}) throw new Error(${JSON.stringify(TARGET_CHANGED)});`;
  if (hasArgs) {
    return `async (...args) => {
    ${check}
    const target = (${expression});
    return typeof target === 'function' ? target(...args) : target;
  }`;
  }
  return `(async () => {
    ${check}
    const target = (${expression});
    return typeof target === 'function' ? target() : target;
  })()`;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function httpOrigin(value: string | undefined): string | undefined {
  if (!value || !isHttpUrl(value)) return undefined;
  return new URL(value).origin;
}

const SAFE_RETRY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);
const LOGIN_ROUTE_RE =
  /(?:^|[/._-])(login|signin|sign-in|sso|oauth|cas|authorize|auth)(?:$|[/._?-])/i;
const GATEWAY_ERROR_HTML_RE =
  /\b(502|503|504)\b|bad gateway|service unavailable|gateway time-?out/i;
const LOGIN_HTML_MARKER_RE =
  /<input[^>]+type=["']?password|<title>[^<]*(login|sign\s*in|sso|认证|登录)|location\.(href|replace)\s*=/i;

function looksLikeHtml(text: string): boolean {
  const trimmed = text.trimStart().slice(0, 64).toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
}

function detectAuthExpired(params: {
  requestUrl: string;
  finalUrl?: string;
  redirected: boolean;
  status: number;
  body: unknown;
  expectJson: boolean;
}): { authExpired: boolean; authExpiredReason?: AuthExpiredReason; loginUrl?: string } {
  const { requestUrl, finalUrl, redirected, status, body, expectJson } = params;
  const safeFinalUrl = finalUrl ? redactSensitiveUrl(finalUrl) : undefined;

  if (status === 401) {
    return {
      authExpired: true,
      authExpiredReason: 'http_401',
      ...(redirected && safeFinalUrl ? { loginUrl: safeFinalUrl } : {}),
    };
  }

  if (redirected && finalUrl && finalUrl !== requestUrl) {
    try {
      const req = new URL(requestUrl);
      const res = new URL(finalUrl);
      const targetSig = `${res.hostname}${res.pathname}`;
      const sourceSig = `${req.hostname}${req.pathname}`;
      const crossOrigin = res.origin !== req.origin;
      const loginPath = LOGIN_ROUTE_RE.test(targetSig) && !LOGIN_ROUTE_RE.test(sourceSig);
      if (loginPath || (crossOrigin && expectJson)) {
        return {
          authExpired: true,
          authExpiredReason: 'login_redirect',
          loginUrl: safeFinalUrl,
        };
      }
    } catch {
      // Ignore malformed redirect URLs.
    }
  }

  if (expectJson && typeof body === 'string' && looksLikeHtml(body)) {
    const sample = body.slice(0, 2048);
    if (status < 500 && !GATEWAY_ERROR_HTML_RE.test(sample) && LOGIN_HTML_MARKER_RE.test(sample)) {
      return {
        authExpired: true,
        authExpiredReason: 'html_login_page',
        loginUrl: safeFinalUrl ?? redactSensitiveUrl(requestUrl),
      };
    }
  }

  return { authExpired: false };
}

function assertValidDomain(domain: string): URL {
  let expected: URL;
  try {
    expected = new URL(`https://${domain}`);
  } catch {
    throw new Error(`Invalid domain: ${domain}`);
  }
  if (
    expected.host !== domain ||
    expected.username ||
    expected.password ||
    expected.pathname !== '/' ||
    expected.search ||
    expected.hash
  ) {
    throw new Error(`Invalid domain: ${domain}`);
  }
  return expected;
}

function domainMatchesUrl(url: string, domain: string): boolean {
  const expected = assertValidDomain(domain);
  try {
    const actual = new URL(url);
    return (
      ['http:', 'https:'].includes(actual.protocol) &&
      actual.port === expected.port &&
      (actual.hostname === expected.hostname || actual.hostname.endsWith(`.${expected.hostname}`))
    );
  } catch {
    return false;
  }
}

function isRetryableDomainPermissionError(
  error: any,
  action: string,
  targetUrl: string | undefined,
): error is {
  code: 'DOMAIN_PERMISSION_REQUIRED';
  domain: string;
  requestDispatched: false;
  action: string;
} {
  if (action === 'run_actions') return false;
  if (
    error?.code !== 'DOMAIN_PERMISSION_REQUIRED' ||
    error?.requestDispatched !== false ||
    error?.action !== action ||
    typeof error?.domain !== 'string' ||
    !targetUrl ||
    !isHttpUrl(targetUrl)
  ) {
    return false;
  }
  return new URL(targetUrl).hostname === error.domain;
}

export function createSiteHelpers(host: SiteHelperHost) {
  const browserBound = host.source === 'toolbox';

  const invokeWithPermissionRetry = async (
    state: { browser?: string; session?: string; permissionGranted: boolean },
    action: string,
    payload: Record<string, any>,
    options: UnifiedInvokeOptions,
    meta: {
      permissionTargetUrl?: string;
      tabOrigin?: string;
      beforeSession?: boolean;
    } = {},
  ): Promise<any> => {
    host.assertActive();
    const buildRouting = (beforeSession = false, dropTimeout = false): UnifiedInvokeOptions => {
      const merged: UnifiedInvokeOptions = {
        ...host.defaultOptions,
        ...options,
        ...(state.browser ? { browser: state.browser } : {}),
        ...(state.session ? { session: beforeSession ? undefined : state.session } : {}),
      };
      if (dropTimeout) delete merged.timeoutSec;
      return merged;
    };

    const run = () => {
      const requestPayload =
        state.permissionGranted &&
        action === 'page_eval' &&
        typeof payload.expression === 'string' &&
        meta.tabOrigin
          ? {
              ...payload,
              awaitPromise: true,
              expression: guardOriginExpression(
                payload.expression,
                meta.tabOrigin,
                payload.args !== undefined,
              ),
            }
          : payload;
      return host.invoke(action, requestPayload, buildRouting(meta.beforeSession === true, false));
    };

    let result: any;
    try {
      result = await run();
    } catch (error) {
      if (
        browserBound ||
        !isRetryableDomainPermissionError(error, action, meta.permissionTargetUrl)
      ) {
        throw error;
      }
      const permissionRouting = buildRouting(state.session === 'new', true);
      const decision = await host.invoke(
        'request_permission',
        { domain: error.domain },
        permissionRouting,
      );
      if (decision?.granted !== true) {
        throw Object.assign(new Error(`Permission denied for ${error.domain}`), {
          code: 'DOMAIN_PERMISSION_REQUIRED',
          domain: error.domain,
        });
      }
      state.permissionGranted = true;
      if (payload.tabId !== undefined && meta.tabOrigin) {
        const listed = await host.invoke('tab_list', {}, permissionRouting);
        const tabs = Array.isArray(listed?.tabs) ? listed.tabs : [];
        const current = tabs.find((tab: any) => (tab.tabId ?? tab.id) === payload.tabId);
        if (!current?.url || httpOrigin(current.url) !== meta.tabOrigin) {
          throw new Error(TARGET_CHANGED);
        }
      }
      result = await run();
    }

    if (result?.session?.sessionId) {
      state.session = result.session.sessionId;
      state.browser = result.session.browserId ?? state.browser;
    }
    return result;
  };

  const executeRequest = async (
    state: { browser?: string; session?: string; permissionGranted: boolean },
    url: string,
    options: PluginSiteRequestOptions = {},
    tabOrigin?: string,
  ): Promise<PluginSiteRequestResult> => {
    host.assertActive();
    if (typeof url !== 'string' || !isHttpUrl(url)) {
      throw new Error('context.request requires a valid http(s) URL');
    }
    const expectJson = options.expectJson === true || options.responseType === 'json';
    const method = (options.method ?? 'GET').toUpperCase();
    const requestHeaders: Record<string, string> = options.headers ? { ...options.headers } : {};
    let requestBody = options.body;

    if (options.form !== undefined) {
      if (
        options.body !== undefined ||
        options.formData !== undefined ||
        options.files !== undefined
      ) {
        throw new Error('context.request form cannot be combined with body, formData, or files');
      }
      const encoded = new URLSearchParams();
      for (const [key, value] of Object.entries(options.form)) {
        encoded.set(key, String(value));
      }
      requestBody = encoded.toString();
      if (!Object.keys(requestHeaders).some(key => key.toLowerCase() === 'content-type')) {
        requestHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
      }
    }

    let queryParams: Record<string, string> | undefined;
    if (options.params) {
      queryParams = {};
      for (const [key, value] of Object.entries(options.params)) {
        if (value === undefined || value === null) continue;
        queryParams[key] = String(value);
      }
    }

    // Use 'auto' when expectJson is true without explicit responseType so both Extension and CDP
    // return HTML login pages as text for structured AUTH_EXPIRED classification.
    const sendResponseType = options.responseType ?? (expectJson ? 'auto' : 'text');
    const payload: Record<string, any> = {
      url,
      method,
      responseType: sendResponseType,
      ...(Object.keys(requestHeaders).length ? { headers: requestHeaders } : {}),
      ...(queryParams && Object.keys(queryParams).length ? { params: queryParams } : {}),
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      ...(options.formData !== undefined ? { formData: options.formData } : {}),
      ...(options.csrfCookie !== undefined ? { csrfCookie: options.csrfCookie } : {}),
      ...(options.withCookies !== undefined ? { withCookies: options.withCookies } : {}),
      ...(options.tabId !== undefined ? { tabId: options.tabId } : {}),
      ...(options.files !== undefined ? { files: options.files } : {}),
    };
    const routing: UnifiedInvokeOptions = {
      ...(options.browser ? { browser: options.browser } : {}),
      ...(options.session ? { session: options.session } : {}),
      ...(options.timeoutSec !== undefined ? { timeoutSec: options.timeoutSec } : {}),
    };

    const retryConfig =
      options.retry && SAFE_RETRY_METHODS.has(method)
        ? {
            maxAttempts: Math.min(
              3,
              Math.max(1, typeof options.retry === 'object' ? (options.retry.maxAttempts ?? 2) : 2),
            ),
            baseDelayMs:
              typeof options.retry === 'object' && options.retry.baseDelayMs !== undefined
                ? Math.max(0, options.retry.baseDelayMs)
                : 200,
          }
        : { maxAttempts: 1, baseDelayMs: 0 };

    let response: any;
    for (let attempt = 1; attempt <= retryConfig.maxAttempts; attempt++) {
      try {
        response = await invokeWithPermissionRetry(state, 'send_request', payload, routing, {
          permissionTargetUrl: url,
          tabOrigin,
        });
        const attemptStatus = typeof response?.status === 'number' ? response.status : 0;
        if (
          attempt < retryConfig.maxAttempts &&
          (attemptStatus === 0 || RETRYABLE_HTTP_STATUSES.has(attemptStatus))
        ) {
          await new Promise(resolve => setTimeout(resolve, retryConfig.baseDelayMs * attempt));
          continue;
        }
        break;
      } catch (error) {
        const errCode = (error as any)?.code;
        if (attempt >= retryConfig.maxAttempts || errCode === 'DOMAIN_PERMISSION_REQUIRED') {
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, retryConfig.baseDelayMs * attempt));
      }
    }

    const status = typeof response?.status === 'number' ? response.status : 0;
    const finalUrl = typeof response?.url === 'string' ? response.url : undefined;
    const redirected = response?.redirected === true;
    const safeRequestUrl = redactSensitiveUrl(url);
    const auth = detectAuthExpired({
      requestUrl: url,
      finalUrl,
      redirected,
      status,
      body: response?.body,
      expectJson,
    });

    if (auth.authExpired && options.throwOnError !== false) {
      const hint = auth.loginUrl ? ` (sign in at ${auth.loginUrl})` : '';
      throw Object.assign(new Error(`Authentication expired requesting ${safeRequestUrl}${hint}`), {
        code: 'AUTH_EXPIRED',
        metadata: {
          status,
          url: safeRequestUrl,
          ...(finalUrl ? { finalUrl: redactSensitiveUrl(finalUrl) } : {}),
          redirected,
          reason: auth.authExpiredReason,
          ...(auth.loginUrl ? { loginUrl: auth.loginUrl } : {}),
        },
      });
    }

    if (options.throwOnError !== false && status >= 400) {
      throw new Error(`HTTP ${status} requesting ${safeRequestUrl}`);
    }

    let body = response?.body;
    if (expectJson && typeof body === 'string') {
      if (looksLikeHtml(body)) {
        if (options.throwOnError !== false) {
          throw new Error(
            `Expected JSON from ${new URL(url).hostname}, but received HTML (HTTP ${status || 'unknown'})`,
          );
        }
      } else {
        try {
          body = JSON.parse(body);
        } catch (error) {
          if (options.throwOnError !== false) {
            throw new Error(
              `Invalid JSON response from ${new URL(url).hostname}: ${error instanceof Error ? error.message : String(error)}`,
              { cause: error },
            );
          }
        }
      }
    }

    return {
      status,
      ...(response?.headers ? { headers: response.headers } : {}),
      body,
      ...(finalUrl ? { url: redactSensitiveUrl(finalUrl) } : {}),
      ...(redirected ? { redirected: true } : {}),
      ...(auth.authExpired
        ? {
            authExpired: true,
            authExpiredReason: auth.authExpiredReason,
            ...(auth.loginUrl ? { loginUrl: auth.loginUrl } : {}),
          }
        : {}),
      raw: response,
    };
  };

  const request = (url: string, options: PluginSiteRequestOptions = {}) => {
    const state = {
      browser: options.browser ?? host.defaultOptions.browser,
      session: options.session ?? host.defaultOptions.session,
      permissionGranted: false,
    };
    return executeRequest(state, url, options);
  };

  const withTab = async <T>(
    target: PluginSiteTabTarget,
    fn: (tab: PluginSiteTabHandle) => T | Promise<T>,
  ): Promise<T> => {
    host.assertActive();
    if (typeof fn !== 'function') {
      throw new Error('context.withTab requires a callback function');
    }
    const opts: PluginSiteTabOptions =
      typeof target === 'string' ? { url: target } : (target ?? {});
    if (opts.domain !== undefined) assertValidDomain(opts.domain);
    const targetUrl = opts.url ?? (opts.domain ? `https://${opts.domain}/` : undefined);
    if (targetUrl && !isHttpUrl(targetUrl)) {
      throw new Error(`Invalid target URL: ${targetUrl}`);
    }
    const state = {
      browser: opts.browser ?? host.defaultOptions.browser,
      session: opts.session ?? host.defaultOptions.session,
      permissionGranted: false,
    };
    const beforeSession = state.session === 'new';
    let tabId = opts.tabId;
    let currentUrl = targetUrl ?? '';
    let createdNewTab = false;

    if (tabId !== undefined) {
      if (!Number.isSafeInteger(tabId) || tabId < 0) {
        throw new Error(`Invalid tabId: ${tabId}`);
      }
      const listed = await invokeWithPermissionRetry(state, 'tab_list', {}, {}, { beforeSession });
      const tabs = Array.isArray(listed?.tabs) ? listed.tabs : [];
      const matched = tabs.find((tab: any) => (tab.tabId ?? tab.id) === tabId);
      if (!matched) {
        throw new Error(`Tab not found: ${tabId}`);
      }
      currentUrl = matched.url ?? currentUrl;
      if (opts.domain && currentUrl && !domainMatchesUrl(currentUrl, opts.domain)) {
        throw new Error(`Tab ${tabId} does not match domain ${opts.domain}`);
      }
    } else if (targetUrl) {
      const reuse = opts.reuse ?? 'prefer';
      if (reuse !== 'never') {
        const listed = await invokeWithPermissionRetry(
          state,
          'tab_list',
          {},
          {},
          { beforeSession },
        );
        const tabs = Array.isArray(listed?.tabs) ? listed.tabs : [];
        const expectedHost = opts.domain ?? new URL(targetUrl).host;
        const reusable = tabs.find(
          (tab: any) => typeof tab?.url === 'string' && domainMatchesUrl(tab.url, expectedHost),
        );
        if (reusable) {
          tabId = reusable.tabId ?? reusable.id;
          currentUrl = reusable.url;
        }
      }
      if (tabId === undefined) {
        if (reuse === 'always') {
          throw new Error(`No existing tab found for ${opts.domain ?? targetUrl}`);
        }
        const opened = await invokeWithPermissionRetry(
          state,
          'tab_open',
          { url: targetUrl },
          {},
          { permissionTargetUrl: targetUrl },
        );
        tabId = opened?.tabId ?? opened?.tab?.tabId ?? opened?.tab?.id;
        currentUrl = opened?.url ?? opened?.tab?.url ?? targetUrl;
        createdNewTab = true;
      }
    } else {
      const listed = await invokeWithPermissionRetry(state, 'tab_list', {}, {}, { beforeSession });
      const tabs = Array.isArray(listed?.tabs) ? listed.tabs : [];
      const active = tabs.find((tab: any) => tab?.active) ?? tabs[0];
      if (!active) {
        throw new Error('No open browser tab available');
      }
      tabId = active.tabId ?? active.id;
      currentUrl = active.url ?? '';
    }

    if (typeof tabId !== 'number') {
      throw new Error('Failed to resolve target tabId');
    }

    const resolvedTabId = tabId;
    const handle: PluginSiteTabHandle = Object.freeze({
      get tabId() {
        return resolvedTabId;
      },
      get url() {
        return currentUrl;
      },
      get browserId() {
        return state.browser;
      },
      get sessionId() {
        return state.session;
      },
      async invoke(
        action: string,
        payload: Record<string, any> = {},
        options: UnifiedInvokeOptions = {},
      ) {
        const preActionOrigin = httpOrigin(currentUrl);
        const permissionTargetUrl =
          action === 'page_navigate' && typeof payload.url === 'string'
            ? payload.url
            : currentUrl || undefined;
        const result = await invokeWithPermissionRetry(
          state,
          action,
          { tabId: resolvedTabId, ...payload },
          options,
          { permissionTargetUrl, tabOrigin: preActionOrigin },
        );
        if (action === 'page_navigate' && typeof payload.url === 'string') {
          currentUrl = result?.url ?? payload.url;
        }
        return result;
      },
      async eval<R = unknown>(expression: string, ...args: unknown[]): Promise<R> {
        if (args.length > 0) {
          const result = await invokePageEvalWithArgs(
            payload => handle.invoke('page_eval', payload),
            { tabId: resolvedTabId, expression, args },
          );
          return (
            result && typeof result === 'object' && 'result' in result ? result.result : result
          ) as R;
        }
        const result = await handle.invoke('page_eval', { expression });
        return (
          result && typeof result === 'object' && 'result' in result ? result.result : result
        ) as R;
      },
      request(url: string, options: PluginSiteRequestOptions = {}) {
        return executeRequest(
          state,
          url,
          { tabId: resolvedTabId, ...options },
          httpOrigin(currentUrl),
        );
      },
    });

    try {
      return await fn(handle);
    } finally {
      if (opts.closeOnExit && createdNewTab) {
        try {
          await host.invoke(
            'tab_close',
            { tabId: resolvedTabId },
            {
              ...host.defaultOptions,
              ...(state.browser ? { browser: state.browser } : {}),
              ...(state.session ? { session: state.session } : {}),
            },
          );
        } catch {
          // Best-effort cleanup for tabs created by withTab.
        }
      }
    }
  };

  return { request, withTab };
}

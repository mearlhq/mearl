import { invokePageEvalWithArgs } from '../../pageEvalArguments.js';
import type { UnifiedInvokeOptions } from '../../unified.js';
import type { PluginInvocationSource } from '@mearl/browser-core';

export interface PluginSiteRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  responseType?: 'text' | 'json' | 'base64';
  expectJson?: boolean;
  throwOnError?: boolean;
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

function looksLikeHtml(text: string): boolean {
  const trimmed = text.trimStart().slice(0, 64).toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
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
    const payload: Record<string, any> = {
      url,
      method,
      responseType: options.responseType ?? (expectJson ? 'json' : 'text'),
      ...(options.headers ? { headers: options.headers } : {}),
      ...(options.body !== undefined ? { body: options.body } : {}),
      ...(options.tabId !== undefined ? { tabId: options.tabId } : {}),
      ...(options.files !== undefined ? { files: options.files } : {}),
    };
    const routing: UnifiedInvokeOptions = {
      ...(options.browser ? { browser: options.browser } : {}),
      ...(options.session ? { session: options.session } : {}),
      ...(options.timeoutSec !== undefined ? { timeoutSec: options.timeoutSec } : {}),
    };
    const response = await invokeWithPermissionRetry(state, 'send_request', payload, routing, {
      permissionTargetUrl: url,
      tabOrigin,
    });
    const status = typeof response?.status === 'number' ? response.status : 0;
    if (options.throwOnError !== false && status >= 400) {
      throw new Error(`HTTP ${status} requesting ${new URL(url).origin}${new URL(url).pathname}`);
    }
    let body = response?.body;
    if (expectJson && typeof body === 'string') {
      if (looksLikeHtml(body)) {
        throw new Error(
          `Expected JSON from ${new URL(url).hostname}, but received HTML (login or redirect may be required)`,
        );
      }
      try {
        body = JSON.parse(body);
      } catch (error) {
        throw new Error(
          `Invalid JSON response from ${new URL(url).hostname}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
    }
    return {
      status,
      ...(response?.headers ? { headers: response.headers } : {}),
      body,
      ...(typeof response?.url === 'string' ? { url: response.url } : {}),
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

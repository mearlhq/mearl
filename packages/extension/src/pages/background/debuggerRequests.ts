import { extractApiName } from './utils';
import type { GlobalTranslationTarget } from '../panel/utils/config';
import { translateJson } from '../panel/utils/translate';
import {
  prepareMockResponseHeaders,
  serializeMockResponse,
  type WebViewDocumentResponse,
} from '@mearl/browser-core';
import { getSimulationSitePattern, getSimulationSiteUrl } from '../../shared/permissionRequest';
import {
  hasSimulationSitePermission,
  showSimulationSitePermission,
} from './simulationSitePermission';
import { listBusinessWebViewSessions } from './backgroundRequestCollector';
import { notifyPanelAutoTranslated, tabStates } from './debuggerTabState';
import { selectResponseOverride } from './debuggerOverrides';
import { refreshAppProfileNavigation } from './debuggerAppProfile';
import { reloadTabInSession, navigateTabInSession } from './debuggerEmulation';

// 实时翻译目标语言，由 background/index.ts 通过 setGlobalTranslation 更新
let globalTranslation: GlobalTranslationTarget = 'none';

export function setGlobalTranslation(target: GlobalTranslationTarget) {
  globalTranslation = target;
}

// 处理暂停的请求
export async function handleRequestPaused(tabId: number, params: any, sessionId?: string) {
  const { requestId, request, responseStatusCode, responseHeaders } = params;
  const requestKey = sessionId ? `${sessionId}:${requestId}` : requestId;
  const originalHeaders = request.headers;
  const state = tabStates.get(tabId);
  if (
    state &&
    !sessionId &&
    params.resourceType === 'Document' &&
    params.frameId &&
    params.frameId === state.appProfileMainFrameId &&
    (state.rootWebViewNavigation || state.appProfileDocumentBootstrap)
  ) {
    const destination = getSimulationSiteUrl(request.url);
    const pattern = destination && getSimulationSitePattern(destination);
    if (
      destination &&
      pattern &&
      !(await hasSimulationSitePermission(pattern).catch(() => false))
    ) {
      const responseStage = responseStatusCode != null || params.responseErrorReason != null;
      if (!responseStage && request.method === 'GET') {
        if (request.urlFragment) destination.hash = request.urlFragment;
        try {
          await showSimulationSitePermission(tabId, destination, () =>
            chrome.debugger.sendCommand({ tabId }, 'Fetch.fulfillRequest', {
              requestId,
              responseCode: 204,
              responseHeaders: [{ name: 'Cache-Control', value: 'no-store' }],
            }),
          );
          return;
        } catch (error) {
          console.warn('[DeviceShell] Could not prepare the site permission page:', error);
        }
      }
      // Keep submissions and other non-GET navigations intact, without a synthetic device shell.
      await continueRequest({ tabId }, requestId, undefined, responseStage);
      state.requestStates.delete(requestKey);
      return;
    }
  }
  if (
    !sessionId &&
    !responseStatusCode &&
    !params.responseErrorReason &&
    params.resourceType === 'Document' &&
    request.method === 'GET' &&
    state?.appProfileDocumentBootstrap &&
    !state.appProfileDefinitionRefreshPending &&
    refreshAppProfileNavigation
  ) {
    let intercepted = false;
    const rootNavigation = state.rootWebViewNavigation;
    const isLocalRoot = rootNavigation?.isSameOriginRootNavigation(params);
    try {
      if ((params.frameId && state.appProfileMainFrameId === params.frameId) || isLocalRoot) {
        await refreshAppProfileNavigation(tabId, async () => {
          await chrome.debugger.sendCommand({ tabId }, 'Fetch.fulfillRequest', {
            requestId,
            responseCode: 204,
            responseHeaders: [{ name: 'Cache-Control', value: 'no-store' }],
          });
          intercepted = true;
          state.appProfileDefinitionRefreshPending = true;
        });
      }
    } catch (error) {
      console.warn('[AppProfile] Navigation continues with the active definition:', error);
    }
    if (intercepted) {
      const tab = await chrome.tabs.get(tabId);
      const destination = request.url + (request.urlFragment ?? '');
      const clearSource = isLocalRoot && rootNavigation?.preserveNavigationSource(params);
      try {
        if (tab.url !== destination) await navigateTabInSession(tabId, destination);
        if (tab.url?.split('#', 1)[0] === request.url) await reloadTabInSession(tabId);
      } catch (error) {
        if (clearSource) clearSource();
        throw error;
      }
      return;
    }
  }

  const requestTarget = { tabId, ...(sessionId && { sessionId }) };
  if (state?.rootWebViewNavigation) {
    try {
      const client = {
        sendCommand: (method: string, payload?: Record<string, unknown>) =>
          chrome.debugger.sendCommand(requestTarget, method, payload),
      };
      const overriddenResponse =
        responseStatusCode != null && state.requestStates.get(requestKey)?.selectedOverride;
      if (!overriddenResponse && (await state.rootWebViewNavigation.handle(params, client))) {
        state.requestStates.delete(requestKey);
        return;
      }
    } catch (error) {
      console.warn('[DeviceShell] Failed to prepare root navigation:', error);
    }
  }
  // Document continuations explicitly carry the same UA as the document-start profile.
  // Subresources (XHR/Fetch/etc.) rely on the tab's DNR User-Agent rule so Fetch.continueRequest
  // does not rewrite their request headers.
  const userAgent =
    !sessionId && params.resourceType === 'Document' ? state?.appProfileUserAgent : undefined;
  const resumeHeaders =
    responseStatusCode == null &&
    !params.responseErrorReason &&
    (userAgent || request.headers !== originalHeaders)
      ? [
          ...Object.entries(request.headers ?? {})
            .filter(([name]) => !userAgent || name.toLowerCase() !== 'user-agent')
            .map(([name, value]) => ({ name, value: String(value) })),
          ...(userAgent ? [{ name: 'User-Agent', value: userAgent }] : []),
        ]
      : undefined;
  const resume = () =>
    continueRequest(
      requestTarget,
      requestId,
      resumeHeaders,
      Boolean(sessionId && (responseStatusCode != null || params.responseErrorReason)),
    );
  if (
    !state ||
    params.responseErrorReason ||
    (sessionId &&
      (!state.modificationActive || !listBusinessWebViewSessions(tabId).includes(sessionId)))
  ) {
    state?.requestStates.delete(requestKey);
    await resume();
    return;
  }
  const fulfill = async (response: WebViewDocumentResponse & { requestId: string }) => {
    if (!sessionId && (await state.rootWebViewNavigation?.fulfillResponse(params, response)))
      return;
    await chrome.debugger.sendCommand(requestTarget, 'Fetch.fulfillRequest', response);
  };

  // 提取 API 名称，传入 postData 以支持代理请求
  let apiName: string | null;
  try {
    apiName = await extractApiName(request.url, request.postData);
  } catch (error) {
    console.warn('[Mearl] Request inspection failed; resuming paused request:', error);
    await resume();
    return;
  }
  // 对于非 mtop 请求（extractApiName 返回 null），回退到 URL pathname 查找覆盖配置（Requests 模式 mock）
  const overrideLookupKey =
    apiName ??
    (() => {
      try {
        return new URL(request.url).pathname;
      } catch {
        return null;
      }
    })();
  if (!overrideLookupKey) {
    await resume();
    return;
  }
  if (!responseStatusCode && request.method === 'OPTIONS') {
    await resume();
    return;
  }

  // 检查是否有该 API 的响应覆盖（数组中找第一个条件匹配的）
  let overrideList = state.responseOverrides.get(overrideLookupKey.toLowerCase());
  if (!overrideList && apiName === null) {
    for (const list of state.responseOverrides.values()) {
      const found = list.find(o => o.url === request.url);
      if (found) {
        overrideList = [found];
        break;
      }
    }
  }
  const override = !responseStatusCode
    ? overrideList
      ? selectResponseOverride(overrideList, request, state.responseOverrideCallCounts)
      : undefined
    : state.requestStates.get(requestKey)?.selectedOverride;

  // 请求阶段（还没有响应）
  if (!responseStatusCode) {
    // 记录请求开始时间，用于计算总耗时
    state.requestStates.set(requestKey, { startTime: Date.now(), selectedOverride: override });
    // 如果配置了 duration，在请求阶段 fulfill（精确控制总耗时，绕过真实服务器）
    // 缺少原始响应头时（如 agent set_mock）合成最小 content-type，保证仍能生效
    if (override && override.duration !== undefined) {
      if (override.duration > 0) {
        await new Promise(resolve => setTimeout(resolve, override.duration));
      }
      try {
        const rawBody = override.responseData;
        const { body: modifiedBody, isJsonp } = serializeMockResponse(request.url, rawBody);
        const base64Body = btoa(unescape(encodeURIComponent(modifiedBody)));
        const responseHeaders = override.responseHeaders ?? [
          {
            name: 'content-type',
            value: isJsonp
              ? 'application/javascript; charset=utf-8'
              : 'application/json; charset=utf-8',
          },
        ];
        await fulfill({
          requestId,
          responseCode: 200,
          responseHeaders: ensureCorsHeaders(
            prepareMockResponseHeaders(responseHeaders, isJsonp),
            request,
          ),
          body: base64Body,
        });
      } catch {
        await resume();
      }
      state.requestStates.delete(requestKey);
      return;
    }
    // 无 duration 配置，放行到服务器，响应阶段再处理 mock
    // SSE 请求的 mock 现在在 injected.ts 中处理，这里直接继续
    await resume();
    return;
  }

  // 普通请求的响应阶段拦截
  if (!override) {
    // 实时翻译：如果开启，获取响应体并翻译后再返回给页面
    const requestStartTime = state.requestStates.get(requestKey)?.startTime;
    state.requestStates.delete(requestKey);
    if (globalTranslation !== 'none') {
      try {
        const bodyResult = (await chrome.debugger.sendCommand(
          requestTarget,
          'Fetch.getResponseBody',
          {
            requestId,
          },
        )) as { body: string; base64Encoded: boolean };

        const bodyText = bodyResult.base64Encoded
          ? decodeURIComponent(escape(atob(bodyResult.body)))
          : bodyResult.body;

        let data: any;
        try {
          data = JSON.parse(bodyText);
        } catch {
          // 非 JSON，跳过翻译
          await resume();
          return;
        }

        const targetLang = globalTranslation as 'en' | 'zh-TW'; // 此处已被 globalTranslation !== 'none' 保护
        const result = await translateJson(data, targetLang);

        if (result.success && result.translatedData) {
          const modifiedBody = JSON.stringify(result.translatedData);
          const base64Body = btoa(unescape(encodeURIComponent(modifiedBody)));

          await fulfill({
            requestId,
            responseCode: responseStatusCode,
            responseHeaders: stripEncodingHeaders(responseHeaders),
            body: base64Body,
          });

          // 通知 panel 该 API 响应已被自动翻译，带上总耗时（网络 + 翻译）
          const totalDuration =
            requestStartTime !== undefined ? Date.now() - requestStartTime : undefined;
          notifyPanelAutoTranslated(tabId, overrideLookupKey, totalDuration);
          return;
        }
      } catch {
        // 翻译失败，继续返回原始响应
      }
    }
    await resume();
    return;
  }

  state.requestStates.delete(requestKey);
  // 修改响应（duration 已在请求阶段处理，这里是无 duration 的 mock）
  try {
    const rawBody = override.responseData;
    const { body: modifiedBody, isJsonp } = serializeMockResponse(request.url, rawBody);
    const base64Body = btoa(unescape(encodeURIComponent(modifiedBody)));

    await fulfill({
      requestId,
      responseCode: responseStatusCode,
      responseHeaders: prepareMockResponseHeaders(responseHeaders, isJsonp),
      body: base64Body,
    });
  } catch {
    await resume();
  }
}

/**
 * 移除 Content-Encoding 和 Content-Length 头
 * Fetch.fulfillRequest 的 body 是明文 JSON，原始的 gzip/br 等编码头会导致浏览器解压失败，内容变为空
 */
function stripEncodingHeaders(
  headers: Array<{ name: string; value: string }> | undefined,
): Array<{ name: string; value: string }> {
  if (!headers) return [];
  const STRIP = new Set(['content-encoding', 'content-length']);
  return headers.filter(h => !STRIP.has(h.name.toLowerCase()));
}

/**
 * 请求阶段 fulfill（duration mock）绕过了真实服务器，不会有真实的 CORS 响应头，
 * 跨域请求会被浏览器直接拦截。这里回填 Access-Control-Allow-Origin（回显请求方 Origin）
 * 及 Access-Control-Allow-Credentials，使跨域 mock 响应能被页面正常读取。
 */
function ensureCorsHeaders(
  headers: Array<{ name: string; value: string }>,
  request: { headers?: Record<string, string> },
): Array<{ name: string; value: string }> {
  const originEntry = Object.entries(request.headers ?? {}).find(
    ([name]) => name.toLowerCase() === 'origin',
  );
  const origin = originEntry?.[1];
  if (!origin) return headers;

  const result = headers.filter(
    h =>
      !['access-control-allow-origin', 'access-control-allow-credentials'].includes(
        h.name.toLowerCase(),
      ),
  );
  result.push({ name: 'Access-Control-Allow-Origin', value: origin });
  result.push({ name: 'Access-Control-Allow-Credentials', value: 'true' });
  return result;
}

// 继续请求
async function continueRequest(
  target: chrome.debugger.Debuggee,
  requestId: string,
  headers?: Array<{ name: string; value: string }>,
  response = false,
) {
  try {
    await chrome.debugger.sendCommand(
      target,
      response ? 'Fetch.continueResponse' : 'Fetch.continueRequest',
      {
        requestId,
        ...(headers && { headers }),
      },
    );
  } catch (error: any) {
    // 忽略常见的无害错误
    if (
      error?.message?.includes('Invalid InterceptionId') ||
      error?.message?.includes('No resource with given identifier found')
    ) {
      // 请求可能已完成或取消，这是正常的
      return;
    }
    console.warn('Failed to continue request:', error);
  }
}

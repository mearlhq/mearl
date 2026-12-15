/**
 * CDP mock interception handlers.
 */

import {
  prepareMockResponseHeaders,
  serializeMockResponse,
  setValueByPath,
  type GetMocksParams,
  type SetMockParams,
} from '@mearl/browser-core';
import type { PageSession } from './cdp-session.js';
import { registerActions } from './action-registry.js';
import { fulfillCdpDeviceShellDocument } from './device-shell.js';
import {
  ensureCorsHeaders,
  registerCdpFetchPauseHandler,
  type CdpFetchHeader,
  type CdpFetchPauseContext,
} from './fetch-interceptor.js';

// ─── State ────────────────────────────────────────────────────────────────────

interface MockEntry {
  apiName: string;
  responseData: any;
  /** Full response duration (ms): total time of the mock; bypasses the real server for precise control */
  duration?: number;
  /** Conditions: the mock applies only when request query / body fields match as a subset; always applies when empty */
  conditions?: Record<string, any>;
  enabled: boolean;
}

// One list per apiName, allowing multiple mocks with different conditions for the same API
let mockStores = new WeakMap<PageSession, Map<string, MockEntry[]>>();
function pageMocks(session: PageSession): Map<string, MockEntry[]> {
  let store = mockStores.get(session);
  if (!store) {
    store = new Map();
    mockStores.set(session, store);
  }
  return store;
}
export function clearCdpPageMocks(session: PageSession): void {
  mockStores.delete(session);
}

/** Used when releasing browser control: discards all mock state tied to the current CDP session. */
export function clearCdpMockState(): void {
  mockStores = new WeakMap();
}

// ─── Conditions matching (behavior matches the extension's shared/isSubset + matchesConditions) ──

function tryParseJson(value: string): any {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function isSubset(subset: any, superset: any): boolean {
  if (subset === superset) return true;
  if (subset == null || superset == null) return subset === superset;
  if (typeof subset !== 'object' || typeof superset !== 'object') {
    return String(subset) === String(superset);
  }
  if (Array.isArray(subset)) {
    return Array.isArray(superset) && JSON.stringify(subset) === JSON.stringify(superset);
  }
  return Object.entries(subset).every(([key, value]) => {
    if (!(key in superset)) return false;
    return isSubset(value, (superset as Record<string, any>)[key]);
  });
}

function matchesConditions(mock: MockEntry, request: { url?: string; postData?: string }): boolean {
  if (!mock.conditions || Object.keys(mock.conditions).length === 0) return true;

  const requestData: Record<string, any> = {};
  try {
    const url = new URL(request.url ?? '');
    url.searchParams.forEach((value, key) => {
      requestData[key] = tryParseJson(value);
    });
  } catch {
    /* ignore */
  }
  if (request.postData) {
    try {
      const json = JSON.parse(request.postData);
      if (typeof json === 'object' && json !== null) {
        Object.assign(requestData, json);
      }
    } catch {
      try {
        new URLSearchParams(request.postData).forEach((value, key) => {
          requestData[key] = tryParseJson(value);
        });
      } catch {
        /* ignore */
      }
    }
  }

  if (isSubset(mock.conditions, requestData)) return true;
  // Shorthand support: when conditions list inner data fields directly, also try matching requestData.data
  if (requestData.data && typeof requestData.data === 'object') {
    return isSubset(mock.conditions, requestData.data);
  }
  return false;
}

// Finds the mock matching this request (apiName substring match + conditions; first in insertion order)
function findMatchedMock(session: PageSession, url: string, postData?: string): MockEntry | null {
  for (const list of pageMocks(session).values()) {
    for (const mock of list) {
      if (
        mock.enabled &&
        (url.includes(`/${mock.apiName}/`) || url.includes(mock.apiName)) &&
        matchesConditions(mock, { url, postData })
      ) {
        return mock;
      }
    }
  }
  return null;
}

// Whether conditions are equivalent (both empty / same keys and values), used for dedup and reuse
function sameConditions(a?: Record<string, any>, b?: Record<string, any>): boolean {
  const aKeys = a ? Object.keys(a) : [];
  const bKeys = b ? Object.keys(b) : [];
  if (aKeys.length === 0 || bKeys.length === 0) return aKeys.length === 0 && bKeys.length === 0;
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(k => JSON.stringify(a![k]) === JSON.stringify(b![k]));
}

// ─── Interception setup ───────────────────────────────────────────────────────

async function handleMockRequest({
  session,
  params,
  isResponseStage,
}: CdpFetchPauseContext): Promise<boolean> {
  const url: string = params.request?.url ?? '';

  // A preflight request and the business request may use the exact same URL. Replacing OPTIONS would lose the server's CORS
  // response headers, causing the browser to block the real business request before it is sent.
  if (params.request?.method === 'OPTIONS') {
    return false;
  }

  const matchedMock = findMatchedMock(session, url, params.request?.postData);

  const fulfillMock = async (
    mock: MockEntry,
    responseCode: number,
    responseHeaders: CdpFetchHeader[],
  ) => {
    const { body: responseBody } = serializeMockResponse(url, mock.responseData);
    const base64Body = Buffer.from(responseBody, 'utf-8').toString('base64');
    if (
      await fulfillCdpDeviceShellDocument(session, params, {
        responseCode,
        responseHeaders,
        body: base64Body,
      })
    )
      return;
    await session.client.sendCommand('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode,
      responseHeaders,
      body: base64Body,
    });
  };

  if (!matchedMock) {
    return false;
  }

  try {
    if (!isResponseStage) {
      // Request stage: if duration is set, sleep then fulfill directly, bypassing the real server (total time == duration)
      if (matchedMock.duration !== undefined) {
        if (matchedMock.duration > 0) {
          await new Promise(r => setTimeout(r, matchedMock!.duration));
        }
        const { isJsonp } = serializeMockResponse(url, matchedMock.responseData);
        const responseHeaders = prepareMockResponseHeaders(
          [
            { name: 'content-type', value: 'application/json; charset=utf-8' },
            { name: 'x-mock-by', value: 'mearl-cdp' },
          ],
          isJsonp,
        );
        await fulfillMock(matchedMock, 200, ensureCorsHeaders(responseHeaders, params.request));
      } else {
        // No duration: hand back to the scheduler to continue to the server, then replace the content with the mock in the response stage
        return false;
      }
      return true;
    }
    if (matchedMock.duration !== undefined) return false;
    const { isJsonp } = serializeMockResponse(url, matchedMock.responseData);
    await fulfillMock(
      matchedMock,
      params.responseStatusCode ?? 200,
      ensureCorsHeaders(
        prepareMockResponseHeaders(params.responseHeaders, isJsonp),
        params.request,
      ),
    );
    return true;
  } catch {
    return false;
  }
}

async function ensureMockInterception(session: PageSession): Promise<void> {
  await registerCdpFetchPauseHandler(session, 'mock', 100, handleMockRequest);
}

// ─── Handlers ─────────────────────────────────────────────────────────────────

export async function cdpSetMock(session: PageSession, data: SetMockParams): Promise<any> {
  const { apiName, mockData, fields, enabled, duration, conditions } = data;
  const mockStore = pageMocks(session);

  if (!apiName || typeof apiName !== 'string' || apiName.trim() === '') {
    throw new Error('Invalid apiName');
  }

  // enabled defaults to on when omitted; only an explicit false disables it (clears all mocks of this API)
  if (enabled === false) {
    mockStore.delete(apiName);
    return { success: true, affectedCount: 1, message: `Mock disabled for ${apiName}` };
  }

  if (mockData === undefined && (!fields || fields.length === 0)) {
    throw new Error('Either mockData or fields must be provided');
  }

  if (fields && fields.length > 100) {
    throw new Error('Too many fields: maximum 100 fields allowed');
  }

  const normConditions = conditions && Object.keys(conditions).length > 0 ? conditions : undefined;
  let finalMockData = mockData;

  if (fields && fields.length > 0) {
    const conditionMatcher: MockEntry = {
      apiName,
      responseData: null,
      conditions: normConditions,
      enabled: true,
    };
    const baseRequest = [...session.buffers.requests].reverse().find(
      request =>
        request.method !== 'OPTIONS' &&
        request.responseBody !== null &&
        request.responseBody !== undefined &&
        (request.apiName?.includes(apiName) || request.url?.includes(apiName)) &&
        matchesConditions(conditionMatcher, {
          url: request.url,
          postData: typeof request.postData === 'string' ? request.postData : undefined,
        }),
    );

    finalMockData = baseRequest?.responseBody
      ? JSON.parse(JSON.stringify(baseRequest.responseBody))
      : {};

    for (const field of fields) {
      setValueByPath(finalMockData, field.path, field.value);
    }
  }

  const entry: MockEntry = {
    apiName,
    responseData: finalMockData,
    duration,
    conditions: normConditions,
    enabled: true,
  };

  // Dedup by conditions within the same API: replace on identical conditions, otherwise append (multiple mocks with different conditions)
  const list = mockStore.get(apiName) ?? [];
  const idx = list.findIndex(m => sameConditions(m.conditions, normConditions));
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.push(entry);
  }
  mockStore.set(apiName, list);

  await ensureMockInterception(session);

  return {
    success: true,
    affectedCount: 1,
    message: `Mock set for ${apiName}`,
  };
}

export function cdpGetMocks(session: PageSession, data: GetMocksParams): any {
  const mockStore = pageMocks(session);
  const matcher = data?.apiName ? new RegExp(data.apiName, 'i') : null;
  const mocks = [...mockStore.values()]
    .flat()
    .filter(m => !matcher || matcher.test(m.apiName))
    .map(m => ({
      apiName: m.apiName,
      responseData: m.responseData,
      duration: m.duration ?? 0,
      conditions: m.conditions,
      disabled: !m.enabled,
    }));
  return { mocks, count: mocks.length };
}

// ─── Registration ─────────────────────────────────────────────────────────────

registerActions([
  { name: 'set_mock', session: 'page', handler: cdpSetMock },
  { name: 'get_mocks', session: 'page', handler: async (s, d) => cdpGetMocks(s, d) },
]);

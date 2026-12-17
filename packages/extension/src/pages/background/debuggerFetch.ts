import {
  acquireDebuggerLease,
  isDebuggerSessionGoneError,
  type DebuggerLease,
} from './debuggerSessionManager';
import {
  listBusinessWebViewSessions,
  startRequestCollection,
  stopRequestCollection,
} from './backgroundRequestCollector';
import {
  notifyDebuggerStatusChanged,
  type TabState,
  tabStates,
  ensureTabState,
} from './debuggerTabState';

// 仅拦截文档导航（App 端模拟与设备壳导航使用，避免无谓暂停 XHR/Fetch 业务请求）
export function buildDocumentFetchPatterns() {
  return [
    { urlPattern: '*', requestStage: 'Request', resourceType: 'Document' },
    { urlPattern: '*', requestStage: 'Response', resourceType: 'Document' },
  ];
}

// 构建 Fetch 拦截规则列表
export function buildFetchPatterns(includeGeneric: boolean) {
  const protocolPatterns = [
    { urlPattern: '*', requestStage: 'Request', resourceType: 'XHR' },
    { urlPattern: '*', requestStage: 'Request', resourceType: 'Fetch' },
    { urlPattern: '*', requestStage: 'Response', resourceType: 'XHR' },
    { urlPattern: '*', requestStage: 'Response', resourceType: 'Fetch' },
  ];
  const documentPatterns = buildDocumentFetchPatterns();
  if (!includeGeneric) return [...protocolPatterns, ...documentPatterns];
  return [
    ...protocolPatterns,
    ...documentPatterns,
    ...['Script', 'Stylesheet'].flatMap(resourceType =>
      ['Request', 'Response'].map(requestStage => ({
        urlPattern: '*',
        resourceType,
        requestStage,
      })),
    ),
  ];
}

export function configureWebViewFetch(
  tabId: number,
  sessionId: string,
  state: TabState,
): Promise<unknown> {
  const target = { tabId, sessionId };
  if (state.modificationActive) {
    return chrome.debugger.sendCommand(target, 'Fetch.enable', {
      patterns: buildFetchPatterns(state.interceptGenericRequests),
    });
  }
  if (state.rootWebViewSessionId === sessionId) {
    return chrome.debugger.sendCommand(target, 'Fetch.enable', {
      patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Request' }],
    });
  }
  return chrome.debugger.sendCommand(target, 'Fetch.disable');
}

async function updateWebViewFetch(tabId: number, state: TabState): Promise<void> {
  await Promise.all(
    listBusinessWebViewSessions(tabId).map(async sessionId => {
      try {
        await configureWebViewFetch(tabId, sessionId, state);
      } catch (error) {
        if (
          listBusinessWebViewSessions(tabId).includes(sessionId) &&
          !/Session with given id not found/i.test(String(error)) &&
          !isDebuggerSessionGoneError(error)
        )
          throw error;
      }
    }),
  );
}

async function restoreAppProfileFetchPatterns(tabId: number, state: TabState): Promise<void> {
  if (!state.appProfilePageLease || state.modificationActive) return;
  await chrome.debugger
    .sendCommand({ tabId }, 'Fetch.enable', {
      patterns: buildDocumentFetchPatterns(),
    })
    .catch(() => {});
}

// 启用修改功能（Fetch 拦截 + 日志缓冲）
export async function enableModificationForTab(tabId: number) {
  const state = ensureTabState(tabId);
  if (state.modificationActive) return;

  await startRequestCollection(tabId, 'response-modification');
  let lease: DebuggerLease | undefined;
  try {
    const hadAppProfileFetch = Boolean(state.appProfilePageLease);
    const includeGeneric = state.interceptGenericRequests;
    lease = await acquireDebuggerLease(tabId, {
      consumer: 'response-modification',
      domains: ['Fetch', 'Runtime'],
      domainParams: {
        Fetch: { patterns: buildFetchPatterns(includeGeneric) },
      },
      onInvalidated: () => {
        state.modificationLease = undefined;
        state.appliedGenericFetchPatterns = undefined;
      },
    });
    const needsFetchUpdate =
      hadAppProfileFetch ||
      Boolean(state.appProfilePageLease) ||
      includeGeneric !== state.interceptGenericRequests;
    if (needsFetchUpdate) {
      await chrome.debugger.sendCommand({ tabId }, 'Fetch.enable', {
        patterns: buildFetchPatterns(state.interceptGenericRequests),
      });
    }
    state.appliedGenericFetchPatterns = state.interceptGenericRequests;
    state.modificationLease = lease;
    state.modificationActive = true;
    await updateWebViewFetch(tabId, state);
    notifyDebuggerStatusChanged(tabId, true);
  } catch (error) {
    state.modificationLease = undefined;
    state.modificationActive = false;
    state.appliedGenericFetchPatterns = undefined;
    await updateWebViewFetch(tabId, state).catch(() => {});
    await lease?.release();
    await restoreAppProfileFetchPatterns(tabId, state);
    await stopRequestCollection(tabId, 'response-modification');
    throw error;
  }
}

// 禁用修改功能
export async function disableModificationForTab(tabId: number) {
  const state = tabStates.get(tabId);
  if (!state || !state.modificationActive) {
    await stopRequestCollection(tabId, 'response-modification');
    return;
  }

  const lease = state.modificationLease;
  state.modificationLease = undefined;
  state.modificationActive = false;
  state.appliedGenericFetchPatterns = undefined;
  await updateWebViewFetch(tabId, state).catch(() => {});
  await lease?.release();
  await restoreAppProfileFetchPatterns(tabId, state);
  notifyDebuggerStatusChanged(tabId, false);
  await stopRequestCollection(tabId, 'response-modification');
}

// 更新 XHR/Fetch 全量拦截开关（在 Requests 子模式切换时调用）
export async function refreshFetchPatterns(tabId: number, includeGeneric: boolean) {
  const state = tabStates.get(tabId);
  if (!state) return;

  const previous = state.interceptGenericRequests;
  state.interceptGenericRequests = includeGeneric;

  // 仅在 modification 开启时原地更新 Fetch.enable 规则；
  // 不能先 Fetch.disable，否则 Chromium 会丢弃已在途请求的 Response 阶段拦截。
  if (!state.modificationActive) return;
  if (previous === includeGeneric && state.appliedGenericFetchPatterns === includeGeneric) return;

  state.appliedGenericFetchPatterns = undefined;
  try {
    const current = state.interceptGenericRequests;
    await chrome.debugger.sendCommand({ tabId }, 'Fetch.enable', {
      patterns: buildFetchPatterns(current),
    });
    await updateWebViewFetch(tabId, state);
    if (state.modificationActive && state.interceptGenericRequests === current) {
      state.appliedGenericFetchPatterns = current;
    }
  } catch {
    // debugger 可能已被其他方式断开，忽略错误
  }
}

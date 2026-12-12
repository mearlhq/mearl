import { inspectBrowserRequest } from './requestInspection';
import { getTranslationCache, translateJson } from '../panel/utils/translate';
import { fetchApiSchema } from './api/requestMetadata';
import {
  getTabFrameIds,
  sendTabMessageToFrameIdsSafe,
  sendTabMessageToFramesSafe,
} from './frameMessaging';
import { ensureFrameVisualRuntime } from './frameVisualRuntime';
import { isSpmOverlayEnabled, setSpmOverlayEnabled } from './spmOverlayState';
import { enqueueSpmOverlayToggle } from './spmOverlayToggleQueue';
import {
  clearActiveElementPickerSession,
  ensureElementPickerRuntime,
  ensureElementPickerRuntimeForFrames,
  ensureElementPickerMainRuntime,
  ensureElementPickerMainRuntimeForFrames,
  getActiveElementPickerSession,
  getElementPickerPreviewFrameIds,
  selectElementPickerStartupFrames,
  selectInitialElementPickerFrame,
  setActiveElementPickerSession,
} from './elementPickerRuntime';
import { resolveToolboxPageFrame } from './toolboxPageFrame';
import { setResourceRedirect, removeResourceRedirect } from './resourceRedirectRules';
import {
  enableModificationForTab,
  disableModificationForTab,
  refreshFetchPatterns,
  setResponseOverride,
  removeResponseOverride,
  updateOverrideConditions,
  getOverrides,
  getDebuggerStatus,
  setGlobalTranslation,
} from './debuggerManager';
import { notifyContentScriptUnreachable, resendProtocolRequest, sendTabMessageSafe } from './utils';
import { getAppProfileForTab } from './utils/appProfileRules';
import { notifyPanelOverrideChanged } from './overrideNotifier';
import { flushRequestCollection, getCollectorSnapshot } from './backgroundRequestCollector';
import { getDevicePreviewPanelPort } from './devicePreviewPanel';
import type { ElementPickerPage } from '../content-script/elementCommentTypes';
import { getDeviceShellForTab } from './deviceShellRules';
import {
  elementPickerStartGenerations,
  sourceTraceOwners,
  postToPanel,
  postToSourceTraceOwner,
  nextElementPickerStartGeneration,
  stopTabElementPicker,
} from './panelConnections';

export async function activatePanelDebuggerCapture(tabId: number, since: number): Promise<void> {
  postToPanel(tabId, { action: 'requestCaptureSourceChanged', source: 'debugger', since });
  await flushRequestCollection(tabId, { allowDecodeFailure: true });
  if (!getDebuggerStatus(tabId)) return;
  postToPanel(tabId, {
    action: 'collectorSnapshot',
    snapshot: getCollectorSnapshot(tabId),
  });
}

async function enablePanelModification(tabId: number): Promise<void> {
  const since = Date.now();
  await enableModificationForTab(tabId);
  await activatePanelDebuggerCapture(tabId, since);
}

async function setPanelResponseOverride(tabId: number, data: any): Promise<void> {
  const wasActive = getDebuggerStatus(tabId);
  const since = Date.now();
  await setResponseOverride(tabId, data);
  if (!wasActive) await activatePanelDebuggerCapture(tabId, since);
}

export function handlePanelMessage(
  message: any,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void,
  tabId: number,
  previewSuppressed: boolean,
) {
  if (message.action === 'enableModification') {
    enablePanelModification(tabId)
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.action === 'disableModification') {
    disableModificationForTab(tabId)
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.action === 'refreshFetchPatterns') {
    refreshFetchPatterns(tabId, Boolean(message.includeGeneric))
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.action === 'setResponseOverride') {
    setPanelResponseOverride(tabId, message.data)
      .then(() => {
        notifyPanelOverrideChanged(tabId);
        sendResponse({ success: true, id: message.data.id });
      })
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.action === 'removeResponseOverride') {
    removeResponseOverride(tabId, message.apiName, message.id);
    notifyPanelOverrideChanged(tabId);
    sendResponse({ success: true });
    return true;
  }

  if (message.action === 'updateOverrideConditions') {
    updateOverrideConditions(
      tabId,
      message.apiName,
      message.id,
      message.conditions,
      message.responseData,
    );
    notifyPanelOverrideChanged(tabId);
    sendResponse({ success: true });
    return true;
  }

  if (message.action === 'getOverrides') {
    const overrides = getOverrides(tabId);
    if (typeof message.url === 'string') {
      void inspectBrowserRequest({ url: message.url, body: message.requestBody })
        .then(metadata => {
          sendResponse({ overrides, apiName: metadata?.apiName ?? null });
        })
        .catch(error =>
          sendResponse({ error: error instanceof Error ? error.message : String(error) }),
        );
    } else sendResponse({ overrides });
    return true;
  }

  if (message.action === 'getDebuggerStatus') {
    const debuggerAttached = getDebuggerStatus(tabId);
    sendResponse({ debuggerAttached });
    return true;
  }

  if (message.action === 'setResourceRedirect') {
    setResourceRedirect(message.sourceUrl, message.redirectUrl)
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.action === 'removeResourceRedirect') {
    removeResourceRedirect(message.sourceUrl)
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.action === 'resendProtocolRequest') {
    resendProtocolRequest(tabId, message.data)
      .then(result => sendResponse(result))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.action === 'startElementPicker') {
    if (previewSuppressed) {
      sendResponse({ success: false, cancelled: true });
      return;
    }
    const previousTrace = sourceTraceOwners.get(tabId);
    const generation = nextElementPickerStartGeneration(tabId);
    const previewPort = message.traceMode
      ? getDevicePreviewPanelPort(tabId, sender.documentId)
      : undefined;
    if (previousTrace && (!message.traceMode || previousTrace.previewPort !== previewPort)) {
      postToSourceTraceOwner(tabId, previousTrace.previewPort, {
        source: 'mearl-content-script',
        type: 'ELEMENT_PICK_CANCELLED',
      });
    }
    if (message.traceMode) sourceTraceOwners.set(tabId, { generation, previewPort });
    clearActiveElementPickerSession(tabId);
    void (async () => {
      if (previousTrace) await sendTabMessageToFramesSafe(tabId, { action: 'stopElementPicker' });
      if (elementPickerStartGenerations.get(tabId) !== generation) {
        sendResponse({ success: false, cancelled: true });
        return;
      }
      type PickerPing = {
        success?: boolean;
        frameToken?: string;
        page?: ElementPickerPage;
      };
      const inPreview = (await getDeviceShellForTab(tabId))?.config.phoneFrame !== undefined;
      const previewRootFrameId = inPreview ? await resolveToolboxPageFrame(tabId) : undefined;
      if (inPreview && !previewRootFrameId) throw new Error('Business WebView is not ready');
      const candidateFrameIds = previewRootFrameId
        ? await getElementPickerPreviewFrameIds(tabId, previewRootFrameId)
        : await getTabFrameIds(tabId);
      const readyFrameIds = await ensureElementPickerRuntimeForFrames(
        tabId,
        candidateFrameIds.length > 0 ? candidateFrameIds : [0],
      );
      const pickerFrames = await sendTabMessageToFrameIdsSafe<PickerPing>(
        tabId,
        readyFrameIds,
        { action: 'pingElementPickerRuntime' },
        { notifyOnUnreachable: true },
      );
      if (elementPickerStartGenerations.get(tabId) !== generation) {
        sendResponse({ success: false, cancelled: true });
        return;
      }
      const pickerFrameIds = pickerFrames
        .filter(result => result.response.success === true)
        .map(result => result.frameId);
      if (pickerFrameIds.length === 0) {
        notifyContentScriptUnreachable(tabId);
        sendResponse({ success: false });
        return;
      }
      const topFramePage = pickerFrames.find(result => result.frameId === (previewRootFrameId ?? 0))
        ?.response.page;
      const tabPage = await chrome.tabs
        .get(tabId)
        .then(tab =>
          tab.url
            ? ({
                url: tab.url,
                title: tab.title ?? '',
              } satisfies ElementPickerPage)
            : undefined,
        )
        .catch(() => undefined);
      const session = {
        traceMode: !!message.traceMode,
        spmMode: !!message.spmMode,
        continuousSpmMode: !!message.continuousSpmMode,
        ...(typeof message.pickerSessionId === 'string'
          ? { pickerSessionId: message.pickerSessionId }
          : {}),
        commentMode: !!message.commentMode,
        ...(message.continuousCommentMode !== undefined
          ? { continuousCommentMode: !!message.continuousCommentMode }
          : {}),
        commentLabels: message.commentLabels,
        topPage: topFramePage ?? tabPage,
        previewRootFrameId,
      };
      if (elementPickerStartGenerations.get(tabId) !== generation) {
        sendResponse({ success: false, cancelled: true });
        return;
      }
      setActiveElementPickerSession(tabId, session);
      const appProfileActive = Boolean(await getAppProfileForTab(tabId));
      const startupFrameIds = previewRootFrameId
        ? pickerFrameIds
        : selectElementPickerStartupFrames(pickerFrameIds, !!message.traceMode, appProfileActive);
      const targetFrameIds = message.traceMode
        ? await ensureElementPickerMainRuntimeForFrames(tabId, startupFrameIds)
        : startupFrameIds;
      if (targetFrameIds.length === 0) {
        if (elementPickerStartGenerations.get(tabId) === generation) {
          clearActiveElementPickerSession(tabId);
          notifyContentScriptUnreachable(tabId);
          sendResponse({ success: false });
        } else {
          sendResponse({ success: false, cancelled: true });
        }
        return;
      }
      if (elementPickerStartGenerations.get(tabId) !== generation) {
        sendResponse({ success: false, cancelled: true });
        return;
      }
      const frameResponses = await sendTabMessageToFrameIdsSafe<{ success?: boolean }>(
        tabId,
        targetFrameIds,
        {
          action: 'startElementPicker',
          ...session,
        },
        { notifyOnUnreachable: true },
      );
      if (elementPickerStartGenerations.get(tabId) !== generation) {
        sendResponse({ success: false, cancelled: true });
        return;
      }
      const startedFrameIds = frameResponses
        .filter(result => result.response.success === true)
        .map(result => result.frameId);
      if (startedFrameIds.length === 0) {
        clearActiveElementPickerSession(tabId);
        sendResponse({ success: false });
        return;
      }
      const initialActiveFrameId = startedFrameIds.includes(previewRootFrameId ?? -1)
        ? previewRootFrameId
        : selectInitialElementPickerFrame(startedFrameIds, appProfileActive);
      const initialFrameToken = pickerFrames.find(result => result.frameId === initialActiveFrameId)
        ?.response.frameToken;
      if (initialFrameToken) {
        await sendTabMessageToFrameIdsSafe(tabId, startedFrameIds, {
          action: 'setElementPickerFrameActive',
          frameToken: initialFrameToken,
        });
      }
      sendResponse({ success: true, frameIds: startedFrameIds });
    })()
      .catch(error => {
        if (elementPickerStartGenerations.get(tabId) === generation)
          clearActiveElementPickerSession(tabId);
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        if (
          sourceTraceOwners.get(tabId)?.generation === generation &&
          !getActiveElementPickerSession(tabId)
        ) {
          sourceTraceOwners.delete(tabId);
        }
      });
    return true;
  }

  if (message.action === 'cancelElementPicker') {
    if (message.traceMode) {
      const owner = sourceTraceOwners.get(tabId);
      if (!owner || owner.previewPort !== getDevicePreviewPanelPort(tabId, sender.documentId)) {
        sendResponse({ success: true, frameIds: [] });
        return true;
      }
    }
    stopTabElementPicker(tabId).then(responses =>
      sendResponse({ success: true, frameIds: responses.map(result => result.frameId) }),
    );
    return true;
  }

  if (message.action === 'editElementComment') {
    sendTabMessageToFramesSafe(tabId, {
      action: 'editElementComment',
      commentId: message.commentId,
    }).then(responses =>
      sendResponse({ success: true, frameIds: responses.map(result => result.frameId) }),
    );
    return true;
  }

  if (message.action === 'removeElementCommentMarker') {
    sendTabMessageToFramesSafe(tabId, {
      action: 'removeElementCommentMarker',
      commentId: message.commentId,
    }).then(responses =>
      sendResponse({ success: true, frameIds: responses.map(result => result.frameId) }),
    );
    return true;
  }

  if (message.action === 'clearElementCommentMarkers') {
    sendTabMessageToFramesSafe(tabId, { action: 'clearElementCommentMarkers' }).then(responses =>
      sendResponse({ success: true, frameIds: responses.map(result => result.frameId) }),
    );
    return true;
  }

  if (message.action === 'traceHighlightField') {
    void (async () => {
      const frameId = typeof message.frameId === 'number' ? message.frameId : undefined;
      const isolatedFrames =
        frameId === undefined
          ? await ensureElementPickerRuntime(tabId)
          : await ensureElementPickerRuntimeForFrames(tabId, [frameId]);
      const mainReady =
        frameId === undefined
          ? await ensureElementPickerMainRuntime(tabId)
          : (await ensureElementPickerMainRuntimeForFrames(tabId, [frameId])).length > 0;
      if (isolatedFrames.length === 0 || !mainReady) {
        notifyContentScriptUnreachable(tabId);
        sendResponse({ count: 0 });
        return;
      }
      const response = await sendTabMessageSafe(
        tabId,
        { action: 'traceHighlightField', value: message.value },
        {
          notifyOnUnreachable: true,
          ...(frameId !== undefined ? { frameId } : {}),
        },
      );
      sendResponse(response ?? { count: 0 });
    })();
    return true;
  }

  if (message.action === 'traceHighlightClear') {
    sendTabMessageSafe(tabId, { action: 'traceHighlightClear' }).then(() =>
      sendResponse({ ok: true }),
    );
    return true;
  }

  if (message.action === 'highlightSpm') {
    if (previewSuppressed) {
      sendResponse({ found: 0 });
      return;
    }
    void ensureFrameVisualRuntime(tabId)
      .then(frameIds =>
        sendTabMessageToFrameIdsSafe<{ found?: number }>(
          tabId,
          frameIds,
          { action: 'highlightSpm', spm: message.spm },
          { notifyOnUnreachable: true },
        ),
      )
      .then(results =>
        sendResponse({
          found: results.reduce((total, result) => total + (result.response.found ?? 0), 0),
        }),
      );
    return true;
  }

  if (message.action === 'inspectSpm') {
    void ensureFrameVisualRuntime(tabId)
      .then(frameIds =>
        sendTabMessageToFrameIdsSafe<{ found?: number }>(
          tabId,
          frameIds,
          { action: 'inspectSpm', spm: message.spm },
          { notifyOnUnreachable: true },
        ),
      )
      .then(results => {
        const matched = results.find(result => (result.response.found ?? 0) > 0);
        sendResponse({ ok: true, ...(matched ? { frameId: matched.frameId } : {}) });
      });
    return true;
  }

  if (message.action === 'clearSpmHighlight') {
    sendTabMessageToFramesSafe(tabId, { action: 'clearSpmHighlight' }).then(() =>
      sendResponse({ success: true }),
    );
    return true;
  }

  if (message.action === 'getSpmOverlayState') {
    sendResponse({ enabled: isSpmOverlayEnabled(tabId) });
    return true;
  }

  if (message.action === 'toggleSpmOverlay') {
    if (previewSuppressed) {
      sendResponse({ success: false });
      return;
    }
    const enabled = Boolean(message.enabled);
    setSpmOverlayEnabled(tabId, enabled);
    void enqueueSpmOverlayToggle(tabId, async () => {
      if (!enabled) {
        const results = await sendTabMessageToFramesSafe(tabId, {
          action: 'toggleSpmOverlay',
          enabled: false,
        });
        return { success: results.length > 0 };
      }
      const frameIds = await ensureFrameVisualRuntime(tabId);
      const results = await sendTabMessageToFrameIdsSafe(
        tabId,
        frameIds,
        { action: 'toggleSpmOverlay', enabled: true },
        { notifyOnUnreachable: true },
      );
      return { success: results.length > 0 };
    }).then(sendResponse, () => sendResponse({ success: false }));
    return true;
  }

  if (message.action === 'setGlobalTranslation') {
    setGlobalTranslation(message.target);
    sendResponse({ success: true });
    return true;
  }

  if (message.action === 'getTranslationCache') {
    sendResponse({ success: true, cache: getTranslationCache() });
    return;
  }

  if (message.action === 'translateJson') {
    void translateJson(message.data, message.targetLang, progress => {
      chrome.runtime
        .sendMessage({
          action: 'translateProgress',
          requestId: message.requestId,
          progress,
        })
        .catch(() => {});
    })
      .then(result => sendResponse(result))
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  // Request metadata uses the accepted UI provider.
  if (message.action === 'getApiSchema') {
    fetchApiSchema(message.data)
      .then(result => sendResponse({ success: true, data: result }))
      .catch((error: Error) => sendResponse({ success: false, error: error.message }));
    return true;
  }
}

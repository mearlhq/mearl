import {
  getAppProfileVariants,
  selectAppProfileVariant,
  setAppProfileSetting,
  setAppProfileRuntimeResponses,
} from './appProfileSettings';
import {
  selectAppBridgeResponseOverride,
  enableAppProfileDocumentBootstrapForTab,
  prepareDeviceShellWebViewEnvironmentForTab,
} from './debuggerManager';
import { sendTabMessageSafe } from './utils';
import {
  handleSendProtocolRequest,
  handleSendProtocolStreamRequest,
} from './agentHandlers/httpHandlers';
import { getAppProfileForTab } from './utils/appProfileRules';
import { getAppProfileUserInfo } from './utils/appProfileUserInfo';
import { startAppAuthorization, finishAppAuthorization } from './appAuthorization';
import {
  recordBackgroundCapturedRequest,
  recordBackgroundProtocolStreamChunk,
  recordBackgroundProtocolStreamEnd,
  recordBackgroundProtocolStreamResponse,
  recordBackgroundProtocolStreamStart,
} from './backgroundRequestCollector';
import { captureAppSimulatorScreenshot } from './appSimulatorScreenshot';
import { getDeviceShellForTab } from './deviceShellRules';

export function handleAppBridgeMessage(
  message: any,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void,
): boolean {
  if (message.action === 'appBridgePrepareWebView') {
    const senderTabId = sender.tab?.id;
    if (senderTabId === undefined || sender.frameId !== 0) {
      sendResponse({ success: false, error: 'app profile is not active for this tab' });
      return true;
    }
    void Promise.all([getAppProfileForTab(senderTabId), getDeviceShellForTab(senderTabId)])
      .then(([config, deviceShell]) => {
        if (!config) throw new Error('app profile is not active for this tab');
        if (!deviceShell) throw new Error('device shell is not active for this tab');
        return enableAppProfileDocumentBootstrapForTab(senderTabId, config).then(() =>
          prepareDeviceShellWebViewEnvironmentForTab(senderTabId, deviceShell.emulation, config, {
            splitScreen: deviceShell.splitScreen,
          }),
        );
      })
      .then(() => sendResponse({ success: true }))
      .catch(error => sendResponse({ success: false, error: String(error) }));
    return true;
  }

  if (message.action === 'appBridgeScreenshot') {
    const senderTabId = sender.tab?.id;
    if (senderTabId === undefined || sender.frameId !== 0) {
      sendResponse({ success: false, error: 'app profile is not active for this tab' });
      return true;
    }
    void captureAppSimulatorScreenshot(senderTabId)
      .then(result => sendResponse({ success: true, ...result }))
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (
    message.action === 'appBridgeAuthCodeStart' ||
    message.action === 'appBridgeAuthCodeWait' ||
    message.action === 'appBridgeAuthCodeClose'
  ) {
    const senderTabId = sender.tab?.id;
    if (senderTabId === undefined) {
      sendResponse({ success: false, error: 'app profile is not active for this tab' });
      return true;
    }
    void (async () => {
      const operation =
        message.action === 'appBridgeAuthCodeStart'
          ? 'start'
          : message.action === 'appBridgeAuthCodeWait'
            ? 'wait'
            : 'close';
      const owner = { tabId: senderTabId, frameId: sender.frameId, documentId: sender.documentId };
      const progress =
        operation === 'close'
          ? undefined
          : (value: unknown) => {
              const phase = (value as { phase?: unknown } | null)?.phase;
              if (!['installing', 'connected', 'authorizing'].includes(String(phase))) return;
              void sendTabMessageSafe(
                senderTabId,
                { action: 'appBridgeAuthCodeProgress', requestId: message.requestId, phase },
                { frameId: sender.frameId, documentId: sender.documentId },
              );
            };
      let result;
      if (operation === 'start') {
        const config = await getAppProfileForTab(senderTabId);
        const authorization = config?.binding?.definition.authorization;
        if (!authorization || config!.actions.behaviors?.[authorization.method] !== 'authCode')
          throw new Error('Authorization is not enabled for this App profile');
        result = await startAppAuthorization(owner, authorization.hook, message.params, progress);
      } else
        result = await finishAppAuthorization(
          operation,
          owner,
          String(message.browserId ?? ''),
          message.params,
          progress,
        );
      sendResponse({
        success: true,
        ...(result as Record<string, unknown>),
        ...(operation === 'wait' ? { response: result } : {}),
      });
    })().catch(error =>
      sendResponse({
        success: false,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return true;
  }

  if (message.action === 'appBridgeProfileVariants') {
    const tabId = sender.tab?.id;
    if (tabId === undefined || sender.id !== chrome.runtime.id || sender.frameId !== 0) {
      sendResponse({ success: false });
      return true;
    }
    void (async () => {
      if (message.profile !== undefined || message.next !== undefined) {
        if (typeof message.profile !== 'string' || typeof message.next !== 'string') {
          throw new Error('Invalid app profile variant');
        }
        await selectAppProfileVariant(tabId, message.profile, message.next);
        return { success: true };
      }
      const profile = await getAppProfileForTab(tabId);
      const variants = profile ? await getAppProfileVariants(tabId, profile.profile) : [];
      return {
        success: true,
        profile: profile?.profile,
        variants,
        actions: profile?.actions,
        language: profile?.language,
        settings: profile?.settings,
      };
    })().then(sendResponse, () => sendResponse({ success: false }));
    return true;
  }

  if (message.action === 'appBridgeSetSetting') {
    const tabId = sender.tab?.id;
    if (
      tabId === undefined ||
      sender.frameId !== 0 ||
      typeof message.profile !== 'string' ||
      typeof message.settingId !== 'string'
    ) {
      sendResponse({ success: false, error: 'Invalid app profile setting update' });
      return true;
    }
    void setAppProfileSetting(tabId, message.profile, message.settingId, message.value)
      .then(sendResponse)
      .catch(error => sendResponse({ success: false, error: String(error) }));
    return true;
  }

  if (message.action === 'appBridgeUpdateResponses') {
    const tabId = sender.tab?.id;
    if (tabId === undefined || sender.frameId !== 0 || typeof message.profile !== 'string') {
      sendResponse({ success: false, error: 'Invalid App response update' });
      return true;
    }
    void setAppProfileRuntimeResponses(tabId, message.profile, message.responses)
      .then(sendResponse)
      .catch(error => sendResponse({ success: false, error: String(error) }));
    return true;
  }

  // App 容器模拟：页面内需要扩展权限的桥调用由 content-script 中转到后台。
  // 这些能力会使用用户 Cookie，只受理「当前确实处于容器模拟态」的 tab：
  // DNR 登记表是容器模拟的权威开关，未登记的页面（含普通页面里的第三方 iframe）一律拒绝。
  if (message.action === 'appBridgeProtocol') {
    const senderTabId = sender.tab?.id;
    if (senderTabId === undefined) {
      sendResponse({ success: false, error: 'app profile is not active for this tab' });
      return true;
    }
    const payload = message.payload || {};
    const startTime = Date.now();
    const api = typeof payload.api === 'string' && payload.api ? payload.api : 'unknown';
    let requestMetadata: { namespace?: string; environment?: string } | undefined;
    void getAppProfileForTab(senderTabId)
      .then(config => {
        if (!config) throw new Error('app profile is not active for this tab');
        return handleSendProtocolRequest(
          payload,
          config.hostCapabilities,
          prepared => {
            requestMetadata = prepared.metadata;
          },
          request => selectAppBridgeResponseOverride(senderTabId, api, request),
        );
      })
      .then(result => {
        recordBackgroundCapturedRequest(senderTabId, {
          namespace: requestMetadata?.namespace,
          environment: requestMetadata?.environment,
          api,
          requestData: result.requestData ?? payload.data,
          response: result.response,
          success: result.success,
          duration: Date.now() - startTime,
          timestampMs: startTime,
        });
        sendResponse(result);
      })
      .catch(err => {
        const error = String(err);
        recordBackgroundCapturedRequest(senderTabId, {
          namespace: requestMetadata?.namespace,
          environment: requestMetadata?.environment,
          api,
          requestData: payload.data,
          success: false,
          duration: Date.now() - startTime,
          timestampMs: startTime,
          error,
        });
        sendResponse({ success: false, error });
      });
    return true;
  }

  if (message.action === 'appBridgeUserInfo') {
    const senderTabId = sender.tab?.id;
    if (senderTabId === undefined) {
      sendResponse({ success: false, error: 'app profile is not active for this tab' });
      return true;
    }
    void getAppProfileForTab(senderTabId)
      .then(config => {
        if (config?.actions.behaviors?.user_info !== 'userInfo') {
          throw new Error('user_info is not enabled for this app profile');
        }
        return getAppProfileUserInfo(sender.url || sender.tab?.url || '', config.hostCapabilities);
      })
      .then(response => sendResponse({ success: true, response }))
      .catch(error => sendResponse({ success: false, error: String(error) }));
    return true;
  }

  if (message.action === 'appBridgeProtocolStream') {
    const senderTabId = sender.tab?.id;
    if (senderTabId === undefined) {
      sendResponse({ success: false, error: 'app profile is not active for this tab' });
      return true;
    }
    const streamPayload = message.payload || {};
    const frameId = sender.frameId;
    const sendStreamEvent = (eventType: 'onReceive' | 'onFinish' | 'onError', data: unknown) =>
      sendTabMessageSafe(
        senderTabId,
        {
          action: 'appBridgeProtocolStreamEvent',
          requestId: message.requestId,
          eventType,
          data,
        },
        { frameId, documentId: sender.documentId },
      );
    let streamEventQueue: Promise<unknown> = Promise.resolve();
    const enqueueStreamEvent = (eventType: 'onReceive' | 'onFinish' | 'onError', data: unknown) => {
      streamEventQueue = streamEventQueue.then(() => sendStreamEvent(eventType, data));
      return streamEventQueue;
    };
    const panelRequestId = `proxy-stream-${Date.now()}-${message.requestId}`;
    const streamStartTime = Date.now();
    let panelRequestStarted = false;
    let panelRequestMethod = ((streamPayload.method as string) || 'POST').toUpperCase();
    const recordStreamStart = (
      requestHeaders?: Array<{ name: string; value: string }>,
      method?: string,
      url?: string,
      metadata?: { namespace?: string; environment?: string },
    ) => {
      if (panelRequestStarted) return;
      panelRequestStarted = true;
      panelRequestMethod = method ?? panelRequestMethod;
      recordBackgroundProtocolStreamStart(senderTabId, {
        namespace: metadata?.namespace,
        environment: metadata?.environment,
        streamId: panelRequestId,
        api:
          typeof streamPayload.api === 'string' && streamPayload.api
            ? streamPayload.api
            : 'unknown',
        url,
        method: panelRequestMethod,
        requestHeaders: requestHeaders ?? [],
        requestData: streamPayload.data,
        timestampMs: streamStartTime,
      });
    };
    const recordStreamResponse = (response: {
      status: number;
      statusText: string;
      responseHeaders: Array<{ name: string; value: string }>;
    }) => {
      recordStreamStart();
      recordBackgroundProtocolStreamResponse(senderTabId, panelRequestId, response);
    };
    void (async () => {
      try {
        const config = await getAppProfileForTab(senderTabId);
        if (!config) throw new Error('app profile is not active for this tab');
        const result = await handleSendProtocolStreamRequest(
          streamPayload,
          data => {
            void enqueueStreamEvent('onReceive', data);
            recordBackgroundProtocolStreamChunk(senderTabId, panelRequestId, data);
          },
          metadata =>
            recordStreamStart(
              metadata.requestHeaders,
              metadata.method,
              metadata.url,
              metadata.metadata,
            ),
          recordStreamResponse,
          config.hostCapabilities,
        );
        await enqueueStreamEvent('onFinish', result.response);
        recordBackgroundProtocolStreamEnd(senderTabId, panelRequestId);
        sendResponse({ success: true });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        recordStreamStart();
        await enqueueStreamEvent('onError', {
          error: reason,
        });
        recordBackgroundProtocolStreamEnd(senderTabId, panelRequestId, { error: reason });
        sendResponse({ success: false, error: reason });
      }
    })();
    return true;
  }

  return false;
}

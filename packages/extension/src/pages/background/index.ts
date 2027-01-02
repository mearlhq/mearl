import { handleRequestInspection } from './requestInspection';
import { AGENT_ACCESS_PREFERENCE, readAgentAccess } from '../../shared/agentAccess';
import { BROWSER_DOCUMENT_PROBE } from '../../shared/browserCapabilityMessages';
import { cleanupBrowserEnhancements } from './browserEnhancements';
import { cleanupEnvironmentRevisions } from './environmentRevisions';
import { resolveBrowserDocumentSender } from './browserDocuments';
import { initializePresetAutoUpdate } from './presetAutoUpdate';
import { initBackgroundJobScheduler } from './agentHandlers/backgroundJobHandlers';
import { PRESET_MANAGEMENT_ACTION } from '../../shared/presetAutoUpdate';
import { createInstallationService } from './installationService';
import { createNativeInstallationClient } from './nativeInstallationClient';
import { CUSTOM_INSTALL_PAGE_URL, openInstallPage } from './installPage';
import { INSTALLATION_ACTION } from '../../shared/installation';
import { handleBrowserTracking } from './browserTracking';
import { initializeBrowserPureCapabilities } from './browserPureCapabilities';
import { handleBrowserUiService, initializeBrowserUiOperations } from './browserUiService';
import { handleExtensionServiceRequest } from './extensionServiceHandler';
import { createToolboxInstallQueue } from './toolboxInstallQueue';
import { initializeToolboxContextMenu } from './toolboxContextMenu';
import { initializeJsonPageFormatterRegistration } from './jsonPageFormatterRegistration';
import { mergeToolboxTools, readInstalledHostedTools } from '../../shared/hostedToolbox';
import { createToolboxUrlInterceptor } from './toolboxUrlIntercept';
import { TOOLBOX_INSTALL_QUEUE_PORT } from '../../shared/toolboxInstallQueue';
import {
  refreshAppProfileForNavigation,
  removeUnavailableBasicAppProfiles,
} from './appProfileLifecycle';
import { handleQuickDeviceToolbar } from './quickDeviceToolbar';
import { BROWSER_BUNDLE_ACTION, handleBrowserBundleRequest } from './browserBundleService';
import { initializePluginPageHost } from './pluginPageHost';
import {
  refreshExternalServiceDefaults,
  updateExternalServicePreferences,
} from './externalServices';
import {
  SERVICE_DEFAULTS_REFRESH_ACTION,
  EXTERNAL_SERVICE_UPDATE_ACTION,
  SERVICE_DEFAULTS_CACHE_KEY,
} from '../../shared/externalServices';
import {
  clearAccountAutoLoginTab,
  accountAutoLoginAvailability,
  startAccountAutoLogin,
} from './accountAutoLogin';
import { handleBrowserView } from './browserViewService';
import { handleHeaderWidgetBadge, initializeHeaderWidgetCookieWatch } from './headerWidgets';
import { handleBrowserController, initializeBrowserControllers } from './browserControllers';
import {
  BROWSER_CONTROLLER_HOST_TARGET,
  BROWSER_CONTROLLER_OFFSCREEN_TARGET,
  BROWSER_CONTROLLER_EVENT_TARGET,
} from '../../shared/browserCapabilityMessages';
import { handleBrowserRequestUi } from './browserRequestUiService';
import { initializeBrowserRequestLogins } from './browserRequestLogin';
import {
  BROWSER_REQUEST_UI_ACTION,
  BROWSER_REQUEST_UI_CHANGED,
} from '../../shared/browserRequestUi';
import {
  BROWSER_CAPABILITY_HOST_TARGET,
  BROWSER_CAPABILITY_OFFSCREEN_TARGET,
} from '../../shared/browserCapabilityMessages';
import {
  getExtensionServiceTimeout,
  isExtensionUiServiceAction,
  isCloudConnectorAction,
} from '@mearl/browser-core';
import { isExtensionUiSender } from './extensionMessageTrust';
import { SIMULATION_PERMISSION_ACTION } from '../../shared/permissionRequest';
import {
  clearSimulationSitePermission,
  resolveSimulationSitePermission,
} from './simulationSitePermission';
import { clearPageOverlayForTab, reconcilePageOverlays } from './pageOverlay';
import { cleanupClosedTabSessionRules } from './sessionDevRules';
import { sendTabMessageToFramesSafe } from './frameMessaging';
import { ensureFrameVisualRuntimeForFrames } from './frameVisualRuntime';
import {
  clearSpmOverlayState,
  isSpmOverlayEnabled,
  restoreSpmOverlayForFrame,
} from './spmOverlayState';
import { scanQrCodeFromImage, scanQrCodeFromElement } from './qrCodeHandler';
import {
  activateContentScriptsForOrigins,
  initializeContentScriptsForOrigins,
  reconcileContentScriptsForOrigins,
} from './contentScriptRegistrar';
import {
  clearActiveElementPickerSession,
  ensureElementPickerRuntimeForFrames,
  getActiveElementPickerSession,
  isCurrentElementPickerSessionMessage,
  shouldKeepElementPickerSessionActive,
  restoreElementPickerSessionForFrame,
} from './elementPickerRuntime';
import { CONTENT_SCRIPT_FRAME_READY } from '../../shared/contentScriptRuntimes';
import { resolveToolboxPageFrame } from './toolboxPageFrame';
import {
  buildDnrDisplayData,
  scheduleDnrNotify,
  recordDnrMatch,
  removeDnrRuleMatch,
  cleanupDnrTab,
  resetDnrTabOnNavigation,
} from './dnrTracker';
import { initRedirectRules, updateConfigRule } from './resourceRedirectRules';
import {
  getSettingsContextTabId,
  initEnvSwitchRules,
  cleanupNetworkControlForTab,
  setSettingsContextTabId,
} from './envSwitchRules';
import {
  getDebuggerStatus,
  handleAppProfileChildTargetEvent,
  forgetChildDeviceSession,
  handleRequestPaused,
  handleRootWebViewFrameEvent,
  cleanupTab,
  handleDebuggerDetach,
  setGlobalTranslation,
  initDebuggerDevtoolsPorts,
  setAppProfileNavigationRefresh,
  updateAppProfileMainFrame,
  restorePhoneFrameSafeAreaForTab,
  resetResponseOverrideCallCounts,
} from './debuggerManager';
import { cleanupTimeForTab } from './pageTimeOverride';
import { cleanupTabPageOverrides, disableTabPageOverride } from './tabPageOverrides';
import {
  cleanupClosedTabAppProfile,
  refreshAppProfileActionIconForTab,
} from './utils/appProfileRules';
import {
  refreshQuickDeviceFitToWindowForWindow,
  setQuickAppSimulation,
} from './quickDeviceEmulation';
import {
  applyQuickSimulationAutoRuleForTab,
  cleanupQuickSimulationAutoRuleTab,
} from './quickSimulationAutoRules';
import { runSerializedQuickSimulationUpdate } from './quickSimulationUpdateQueue';
import { handleDebuggerSessionEvent } from './debuggerSessionManager';
import { AgentBridge, disconnectedAgentBridgeStatus } from './agentBridge';
import { getExtensionInstallationInfo } from '../../shared/extensionInstallation';
import { requestNativeHostOnce } from './nativeHostRequest';
import {
  BROWSER_EXTENSION_UPDATE_VERSION_KEY,
  UPDATE_SETUP_EXTENSION_ACTION,
} from '../../shared/extensionUpdate';
import { initOverrideNotifier } from './overrideNotifier';
import { saveDevRules, disableDevRule, autoApplyDevRules } from './devRulesService';
import {
  cleanupCollector,
  forgetRequestCollectionWebView,
  setCollectorUpdateListener,
} from './backgroundRequestCollector';
import {
  DEVICE_PREVIEW_DEVTOOLS_VISIBILITY_ACTION,
  DEVICE_PREVIEW_PANEL_PAGE,
  DEVICE_PREVIEW_PANEL_STATE_ACTION,
} from '../../shared/devicePreviewPanel';
import {
  closeDevicePreviewPanel,
  connectDevicePreviewPanel,
  getDevicePreviewPanelToken,
  isDevicePreviewDevtoolsVisible,
  setDevicePreviewDevtoolsVisible,
  interruptDevicePreviewPanel,
  navigateDevicePreviewPanel,
  notifyDevicePreviewPanel,
  updateDevicePreviewPanel,
} from './devicePreviewPanel';
import { cleanupControlledTab } from './agentHandlers/controlledTabs';
import { groupAgentNavigationTarget } from './agentHandlers/agentTabGroups';
import { cleanupDedicatedWorkWindow } from './agentHandlers/agentWorkWindow';
import { markNativeAnalyticsIdentitySettled, trackEvent } from '../../shared/analytics';
import { clearPageRefsForNavigation, disposePageRefs } from './agentHandlers/pageRefs';
import {
  AGENT_SIDE_PANEL_STATE_CHANGED_ACTION,
  AGENT_SIDE_PANEL_PRESENCE_PORT,
  GET_AGENT_SIDE_PANEL_STATE_ACTION,
  OPEN_AGENT_SIDE_PANEL_FROM_PAGE_ACTION,
  isToggleAgentSidePanelCommand,
  toggleAgentSidePanel,
  writeAgentSidePanelState,
} from '../../shared/agentSidePanelState';
import {
  clearAgentChatComposerPageContext,
  removeAgentChatComposerDraft,
} from '../../shared/agentChatComposerDraftStorage';
import {
  detachAgentChatTab,
  getAgentChatTabBindings,
  installAgentChatTabBindingObservers,
  registerAgentChatTab,
} from './agentChatTabBindings';
import { deleteQuickDeviceSimulationState } from './quickDeviceSimulationState';
import { cleanupClosedTabDeviceShell, getDeviceShellForTab } from './deviceShellRules';
import { handleSimulationMessage } from './simulationMessages';
import { handleAppBridgeMessage } from './appBridgeMessages';
import { handleBrowserSettingsMessage } from './browserSettingsMessages';
import {
  devtoolsPorts,
  devtoolsPagePorts,
  elementPickerStartGenerations,
  sourceTraceOwners,
  postToPanel,
  postToSourceTraceOwner,
  nextElementPickerStartGeneration,
  stopTabElementPicker,
} from './panelConnections';
import { activatePanelDebuggerCapture, handlePanelMessage } from './panelMessages';

// ==================== Agent 初始化 ====================

// Agent Bridge 按需创建为单例；配置开启时 background 启动阶段会提前连接。
let agentBridge: AgentBridge | null = null;
let agentServiceEnabled = false;

const assertAgentServiceEnabled = () => {
  if (!agentServiceEnabled) throw new Error('Agent service is disabled');
};

/**
 * 初始化或重置 Agent Bridge。
 *
 * Bridge 是单例，与集成模式无关：它连接到任一已安装的 native-host，后者通过同一个
 * Unix socket 同时服务 MCP 与 Skills 客户端。集成模式仅是 UI 层「看哪份安装引导」的
 * 选择，不影响运行时连接。
 */
function ensureNativeBridge(reset = false): AgentBridge {
  if (!agentBridge) {
    try {
      agentBridge = new AgentBridge(
        devtoolsPorts,
        devtoolsPagePorts,
        () => agentServiceEnabled,
        (data, transport) => installationService.native(data, transport),
        {
          resolve: readAgentAccess,
          changed: enabled => {
            agentServiceEnabled = enabled;
          },
        },
        () => {
          toolboxContextMenu.refresh();
          void presetAutoUpdate.notifyNativeReady();
        },
      );
      console.log('[Background] Agent Bridge instance created');
    } catch (error) {
      console.warn('[Background] Agent Bridge creation failed:', error);
      throw error;
    }
  }

  if (reset) {
    agentBridge.reset();
  } else {
    agentBridge.start();
  }

  return agentBridge;
}

function ensureAgentBridge(reset = false): AgentBridge {
  assertAgentServiceEnabled();
  return ensureNativeBridge(reset);
}

// ==================== Agent 自动建联 ====================

// Management connects first; page access remains closed until the policy handshake.
const agentServiceReady = Promise.resolve()
  .then(async () => {
    if (await readAgentAccess()) ensureNativeBridge(false);
    else markNativeAnalyticsIdentitySettled();
  })
  .catch(error => {
    markNativeAnalyticsIdentitySettled();
    console.warn('[Background] Failed to read Agent service config:', error);
  });

installAgentChatTabBindingObservers(async removed => {
  await agentServiceReady;
  if (!agentServiceEnabled) return;
  try {
    const bridge = ensureAgentBridge(false);
    await bridge
      .requestNativeHost('agent_chat_interrupt', { sessionId: removed.sessionId }, 15_000)
      .catch(() => {});
    await bridge
      .requestNativeHost('agent_chat_close', { sessionId: removed.sessionId }, 15_000)
      .catch(() => {});
  } catch {
    return;
  }
});

// ==================== 菜单和初始化 ====================

initializeHeaderWidgetCookieWatch();
initializeBrowserRequestLogins();
initializeBrowserControllers();
initializeJsonPageFormatterRegistration();
// Chrome extension service workers require static imports for installation modules.
const installationService = createInstallationService({
  native: createNativeInstallationClient(() => ensureNativeBridge(false)),
});
const toolboxUrlInterceptor = createToolboxUrlInterceptor();
const toolboxContextMenu = initializeToolboxContextMenu(
  async () => {
    await agentServiceReady;
    const hostedTools = await readInstalledHostedTools();
    try {
      const localResult = await ensureNativeBridge(false).requestNativeHost('toolbox_tools_list');
      return {
        tools: mergeToolboxTools(localResult.tools, hostedTools, { nativeHostAvailable: true }),
      };
    } catch {
      return {
        tools: mergeToolboxTools([], hostedTools, { nativeHostAvailable: false }),
      };
    }
  },
  tools =>
    toolboxUrlInterceptor.updateTools(
      tools.filter(tool => (tool as { hasLocal?: boolean }).hasLocal !== false),
    ),
);
const presetAutoUpdate = initializePresetAutoUpdate(() => installationService.autoUpdate(), {
  hasPendingRecovery: reason => installationService.hasPendingDefaultRecovery(reason),
});
chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  if (message?.action !== INSTALLATION_ACTION) return;
  void installationService.external(message, sender).then(
    data => reply({ success: true, data }),
    error =>
      reply({ success: false, error: error instanceof Error ? error.message : String(error) }),
  );
  return true;
});
initializeBrowserPureCapabilities();
initializeBrowserUiOperations();
initBackgroundJobScheduler();
void removeUnavailableBasicAppProfiles().catch(error => {
  console.warn('[AppProfile] Failed to remove unavailable UA-only bindings:', error);
});

chrome.runtime.onUpdateAvailable.addListener(details => {
  chrome.storage.local.set({ [BROWSER_EXTENSION_UPDATE_VERSION_KEY]: details.version }, () => {
    if (chrome.runtime.lastError) {
      console.warn('[Background] Failed to persist the available extension update');
    }
  });
});

chrome.runtime.onInstalled.addListener(details => {
  if (details.reason === 'install') {
    void openInstallPage(details.reason)
      .then(guide => {
        if (guide) return installationService.installDefaultForGuide(guide);
        if (CUSTOM_INSTALL_PAGE_URL) {
          return installationService.recordDeferredDefaultInstall(
            CUSTOM_INSTALL_PAGE_URL,
            'Guide unavailable',
          );
        }
      })
      .catch(error =>
        console.warn('[PresetInstallation] Default installation unavailable:', error),
      );
    void trackEvent('extension_install', undefined, { engagementTime: 1 });
  } else if (details.reason === 'update') {
    chrome.storage.local.remove(BROWSER_EXTENSION_UPDATE_VERSION_KEY, () => {
      void chrome.runtime.lastError;
    });
    void presetAutoUpdate(true);
    void trackEvent(
      'extension_update',
      {
        previous_version: details.previousVersion ?? 'unknown',
      },
      { engagementTime: 1 },
    );
  }

  // Chrome 会为声明了 side_panel 的扩展提供原生开关，并会保留升级前注册的右键菜单项；这里清理不需要的菜单项，确保页面右键菜单仅保留二维码识别。
  for (const menuId of ['openSidePanel', 'enableQuickSimulation', 'disableQuickSimulation']) {
    chrome.contextMenus.remove(menuId, () => {
      void chrome.runtime.lastError;
    });
  }

  chrome.contextMenus.create(
    {
      id: 'scanQrCode',
      title: chrome.i18n.getMessage('scanQrCode'),
      contexts: ['image', 'page'],
    },
    () => {
      if (chrome.runtime.lastError) {
        console.log('[Background] Context menu already exists:', chrome.runtime.lastError.message);
      }
    },
  );
});

// 处理右键菜单点击
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'scanQrCode' && tab?.id) {
    if (info.srcUrl) {
      scanQrCodeFromImage(info.srcUrl, tab.id);
    } else {
      scanQrCodeFromElement(tab.id);
    }
  }
});

interface SidePanelStateInfo {
  windowId: number;
}

interface SidePanelStateEvent {
  addListener: (listener: (info: SidePanelStateInfo) => void) => void;
}

const sidePanelPresencePorts = new Map<number, Set<chrome.runtime.Port>>();
const sidePanelStateWrites = new Map<number, Promise<void>>();
const lastQueuedSidePanelStates = new Map<number, boolean>();
const openAgentSidePanelWindowIds = new Set<number>();

const broadcastAgentSidePanelState = async (windowId: number, open: boolean) => {
  if (!agentServiceEnabled) return;
  try {
    const tabs = await chrome.tabs.query({ windowId });
    await Promise.all(
      tabs.map(tab => {
        if (typeof tab.id !== 'number') return Promise.resolve();
        return chrome.tabs
          .sendMessage(tab.id, { action: AGENT_SIDE_PANEL_STATE_CHANGED_ACTION, open })
          .catch(() => {});
      }),
    );
  } catch {
    // 页面通知失败不影响侧边栏状态本身。
  }
};

const queueSidePanelStateWrite = (windowId: number, open: boolean) => {
  if (lastQueuedSidePanelStates.get(windowId) === open) return;
  lastQueuedSidePanelStates.set(windowId, open);

  const previous = sidePanelStateWrites.get(windowId) || Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() => writeAgentSidePanelState(windowId, open))
    .then(() => broadcastAgentSidePanelState(windowId, open))
    .catch(error => {
      if (lastQueuedSidePanelStates.get(windowId) === open) {
        lastQueuedSidePanelStates.delete(windowId);
      }
      console.warn('[Background] Failed to persist Agent Side Panel state:', error);
    })
    .finally(() => {
      if (sidePanelStateWrites.get(windowId) === next) sidePanelStateWrites.delete(windowId);
    });
  sidePanelStateWrites.set(windowId, next);
};

const sidePanelApi = chrome.sidePanel as typeof chrome.sidePanel & {
  onOpened?: SidePanelStateEvent;
  onClosed?: SidePanelStateEvent;
};
sidePanelApi.onOpened?.addListener(info => {
  openAgentSidePanelWindowIds.add(info.windowId);
  queueSidePanelStateWrite(info.windowId, true);
});
sidePanelApi.onClosed?.addListener(info => {
  openAgentSidePanelWindowIds.delete(info.windowId);
  queueSidePanelStateWrite(info.windowId, false);
});
const quickDeviceFitRefreshTimers = new Map<number, ReturnType<typeof setTimeout>>();
chrome.windows.onRemoved.addListener(windowId => {
  const fitRefreshTimer = quickDeviceFitRefreshTimers.get(windowId);
  if (fitRefreshTimer) clearTimeout(fitRefreshTimer);
  quickDeviceFitRefreshTimers.delete(windowId);
  sidePanelPresencePorts.delete(windowId);
  openAgentSidePanelWindowIds.delete(windowId);
  queueSidePanelStateWrite(windowId, false);
});

chrome.windows.onBoundsChanged?.addListener(window => {
  if (typeof window.id !== 'number') return;
  const windowId = window.id;
  const pending = quickDeviceFitRefreshTimers.get(windowId);
  if (pending) clearTimeout(pending);
  quickDeviceFitRefreshTimers.set(
    windowId,
    setTimeout(() => {
      quickDeviceFitRefreshTimers.delete(windowId);
      void refreshQuickDeviceFitToWindowForWindow(windowId).catch(error => {
        console.warn('[DeviceEmulation] Failed to refit devices after window resize:', error);
      });
    }, 150),
  );
});

const toggleAgentSidePanelForWindow = async (windowId: number): Promise<boolean> => {
  const open = openAgentSidePanelWindowIds.has(windowId);
  const nextOpen = !open;

  try {
    const operation = toggleAgentSidePanel(windowId, open);
    if (!operation) return open;
    if (open) {
      openAgentSidePanelWindowIds.delete(windowId);
    } else {
      openAgentSidePanelWindowIds.add(windowId);
    }
    await operation;
    queueSidePanelStateWrite(windowId, nextOpen);
    return nextOpen;
  } catch (error) {
    if (open) {
      openAgentSidePanelWindowIds.add(windowId);
    } else {
      openAgentSidePanelWindowIds.delete(windowId);
    }
    console.warn('[Background] Failed to toggle Agent Side Panel:', error);
    throw error;
  }
};

chrome.commands.onCommand.addListener((command, tab) => {
  const windowId = tab?.windowId;
  if (!isToggleAgentSidePanelCommand(command) || typeof windowId !== 'number') return;

  // Chrome 要求 sidePanel.open() 在快捷键事件的同步调用栈内执行，以保留用户手势。
  void toggleAgentSidePanelForWindow(windowId).catch(() => {});
});

setAppProfileNavigationRefresh(refreshAppProfileForNavigation);

// 面板按业务文档的跨文档导航分段。设备壳内的根 WebView 由 CDP 上报。
function notifyPanelDocumentCommit(tabId: number, url: string, timestampMs: number): void {
  if (sourceTraceOwners.has(tabId) || getActiveElementPickerSession(tabId)) {
    void stopTabElementPicker(tabId, true);
  }
  const message = { action: 'mainFrameCommitted', url, timestampMs };
  notifyDevicePreviewPanel(tabId, message);
  void navigateDevicePreviewPanel(tabId, timestampMs, url);
  postToPanel(tabId, message);
}

// 同文档路由和业务 WebView 切页刷新页面功能，不清空采集日志。
async function notifyPanelPageNavigation(details: {
  tabId: number;
  frameId: number;
}): Promise<void> {
  const { tabId, frameId } = details;
  if (!devtoolsPorts.has(tabId) && !getDevicePreviewPanelToken(tabId)) return;
  if (frameId !== 0) {
    const frame = await chrome.webNavigation.getFrame({ tabId, frameId });
    if (frame?.parentFrameId !== 0 || frameId !== (await resolveToolboxPageFrame(tabId))) return;
  }
  const message = { action: 'panelPageNavigated' };
  postToPanel(tabId, message);
  notifyDevicePreviewPanel(tabId, message);
}

chrome.webNavigation.onCommitted.addListener(details => {
  if (details.frameId === 0) {
    notifyPanelDocumentCommit(details.tabId, details.url, details.timeStamp);
  } else void notifyPanelPageNavigation(details).catch(() => {});
});

chrome.webNavigation.onHistoryStateUpdated.addListener(details => {
  void notifyPanelPageNavigation(details).catch(() => {});
});

chrome.webNavigation.onReferenceFragmentUpdated.addListener(details => {
  void notifyPanelPageNavigation(details).catch(() => {});
});

setCollectorUpdateListener((tabId, update) => {
  updateDevicePreviewPanel(tabId, update);
  postToPanel(tabId, { action: 'collectorUpdate', update });
});

// 初始化 Override Notifier（避免循环依赖）
initOverrideNotifier(devtoolsPorts);
// 初始化 debuggerManager 中的 panel 端口引用（用于翻译通知）
initDebuggerDevtoolsPorts(devtoolsPorts);
initializePluginPageHost((action, data) =>
  ensureNativeBridge(false).requestNativeHost(action, data, 120_000),
);

// 从 storage 中读取初始实时翻译设置
chrome.storage.sync.get(['globalTranslation'], result => {
  if (result.globalTranslation && result.globalTranslation !== 'none') {
    setGlobalTranslation(result.globalTranslation);
  }
});

chrome.permissions.onAdded.addListener(permissions => {
  const origins = (permissions.origins ?? []).filter(Boolean);
  if (origins.length === 0) return;
  void activateContentScriptsForOrigins(origins);
});

chrome.permissions.onRemoved.addListener(() => {
  chrome.permissions.getAll(permissions => {
    if (chrome.runtime.lastError) return;
    void reconcileContentScriptsForOrigins((permissions.origins ?? []).filter(Boolean));
  });
});

chrome.permissions.getAll(permissions => {
  if (chrome.runtime.lastError) return;
  const origins = (permissions.origins ?? []).filter(Boolean);
  void initializeContentScriptsForOrigins(origins);
});

// 初始化资源重定向规则（清理遗留规则）
initRedirectRules();

// 初始化全局 SSE 配置，并清理旧版全局环境规则。
void initEnvSwitchRules().catch(error =>
  console.warn('[Protocol] Failed to initialize environment rules:', error),
);

// 监听 storage 变化，实时更新
chrome.storage.onChanged.addListener((changes, area) => {
  if (
    (area === 'local' && changes[AGENT_ACCESS_PREFERENCE]) ||
    (area === 'sync' && changes.agentEnabled)
  ) {
    void (async () => {
      if (agentBridge || (await readAgentAccess()))
        await ensureNativeBridge(false).refreshAgentAccess();
    })().catch(error => console.warn('[Background] Agent access refresh failed:', error));
  }
  if (
    (area === 'sync' && Object.keys(changes).some(key => key.endsWith('Enabled'))) ||
    (area === 'session' && changes[SERVICE_DEFAULTS_CACHE_KEY])
  ) {
    void reconcilePageOverlays().catch(() => {});
  }
  if (area === 'sync') {
    if (changes.sseMonitoringEnabled !== undefined) {
      void updateConfigRule();
    }

    // 与 sessionStorage 内容相关的配置变化时，回写所有已打开 Panel 的 tab
    // （UA 通过 DNR + Server-Timing 传递，不走 sessionStorage）
    if (changes.language !== undefined || changes.sseMonitoringEnabled !== undefined) {
      for (const tabId of devtoolsPorts.keys()) {
        injectConfigToSessionStorage(tabId).catch(() => {});
      }
    }
  }
});

// ==================== 消息监听 ====================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === SIMULATION_PERMISSION_ACTION) {
    void resolveSimulationSitePermission(sender, message.decision, tabId =>
      setQuickAppSimulation({ tabId, profile: null, deferReload: true }),
    ).then(sendResponse, () => sendResponse({}));
    return true;
  }
  if (message.action === 'quickDeviceSafeAreaChanged') {
    const tabId = sender.tab?.id;
    if (tabId === undefined || sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    void runSerializedQuickSimulationUpdate(tabId, () =>
      restorePhoneFrameSafeAreaForTab(tabId),
    ).then(
      () => sendResponse({ success: true }),
      () => sendResponse({ success: false }),
    );
    return true;
  }
  if (message.action === 'quickDeviceToolbar') {
    const tabId = sender.tab?.id;
    if (tabId === undefined || sender.id !== chrome.runtime.id || sender.frameId !== 0) {
      sendResponse({ success: false });
      return;
    }
    void handleQuickDeviceToolbar(tabId, message.operation).then(
      state => sendResponse({ success: true, state }),
      () => sendResponse({ success: false }),
    );
    return true;
  }
  if (message.action === DEVICE_PREVIEW_PANEL_STATE_ACTION) {
    const tabId = sender.tab?.id;
    if (
      tabId === undefined ||
      sender.id !== chrome.runtime.id ||
      sender.frameId !== 0 ||
      (message.open !== undefined && typeof message.open !== 'boolean')
    ) {
      sendResponse({ success: false });
      return;
    }
    void getDeviceShellForTab(tabId)
      .then(shell => {
        const open = shell?.config.phoneFrame ? message.open : false;
        sendResponse({
          success: true,
          token: getDevicePreviewPanelToken(tabId, open, message.retryCapture === true),
          devtoolsVisible: isDevicePreviewDevtoolsVisible(tabId),
        });
      })
      .catch(() => sendResponse({ success: false }));
    return true;
  }
  if (message.target === BROWSER_DOCUMENT_PROBE) return;
  if (
    message.action === BROWSER_REQUEST_UI_CHANGED ||
    message.target === 'mearl-browser-pure-runtime' ||
    message.target === 'mearl-browser-pure-idle'
  )
    return;
  if (message.action === 'requestInspection') {
    void handleRequestInspection(message.data, sender).then(sendResponse);
    return true;
  }
  if (message.action === 'browserTracking') {
    void handleBrowserTracking(message.data, sender).then(sendResponse);
    return true;
  }
  if (message.action === 'headerWidgetBadge') {
    void handleHeaderWidgetBadge(message.data, sender).then(sendResponse);
    return true;
  }
  if (
    message.action === 'browserUiService' ||
    message.action === 'browserView' ||
    message.action === BROWSER_REQUEST_UI_ACTION
  ) {
    const handler =
      message.action === 'browserView'
        ? typeof message.data?.operation === 'string' &&
          message.data.operation.startsWith('controller')
          ? handleBrowserController
          : handleBrowserView
        : message.action === 'browserUiService'
          ? handleBrowserUiService
          : handleBrowserRequestUi;
    const needsOwner =
      message.action === 'browserView' ||
      message.data?.operation === 'loginOpen' ||
      message.data?.operation === 'loginClose';
    const result = needsOwner
      ? resolveBrowserDocumentSender(sender, message.documentToken).then(from =>
          handler(message.data, from),
        )
      : handler(message.data, sender);
    void result.then(sendResponse, error =>
      sendResponse({
        success: false,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return true;
  }

  if (
    message.target === BROWSER_CAPABILITY_HOST_TARGET ||
    message.target === BROWSER_CAPABILITY_OFFSCREEN_TARGET ||
    message.target === BROWSER_CONTROLLER_HOST_TARGET ||
    message.target === BROWSER_CONTROLLER_OFFSCREEN_TARGET ||
    message.target === BROWSER_CONTROLLER_EVENT_TARGET
  )
    return;
  if (message.action === 'mearlWebsiteInstallation') {
    void installationService.website(message, sender).then(
      data => sendResponse({ success: true, data }),
      error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return true;
  }
  if (message.action === INSTALLATION_ACTION) {
    void installationService.internal(message, sender).then(
      data => sendResponse({ success: true, data }),
      error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return true;
  }
  if (message.action === PRESET_MANAGEMENT_ACTION) {
    if (!isExtensionUiSender(sender, chrome.runtime.id)) return;
    const manage = async () => {
      switch (message.operation) {
        case 'status':
          return installationService.installedPresets();
        case 'pending-default':
          return installationService.pendingDefaultPreset();
        case 'dismiss-pending':
          await installationService.dismissPendingDefaultPreset();
          return { dismissed: true };
        case 'retry-pending':
          return installationService.retryPendingDefaultPreset(sender, message.inline === true);
        case 'install-available':
          return installationService.canInstallPresets();
        case 'update':
          if (typeof message.presetId !== 'string' || typeof message.source !== 'string')
            throw new Error('INVALID_INSTALLATION_REQUEST');
          return installationService.autoUpdate({ id: message.presetId, source: message.source });
        case 'install':
          return installationService.openPresetSelector(
            sender,
            message.inline === true,
            typeof message.presetId === 'string' ? message.presetId : undefined,
            message.source,
          );
        default:
          throw new Error('INVALID_INSTALLATION_REQUEST');
      }
    };
    void manage().then(
      data => sendResponse({ success: true, data }),
      error => sendResponse({ success: false, error: String(error) }),
    );
    return true;
  }
  if (message.action === BROWSER_BUNDLE_ACTION) {
    void handleBrowserBundleRequest(message.data, sender, { extensionId: chrome.runtime.id }).then(
      sendResponse,
    );
    return true;
  }
  if (
    message.action === SERVICE_DEFAULTS_REFRESH_ACTION ||
    message.action === EXTERNAL_SERVICE_UPDATE_ACTION
  ) {
    if (!isExtensionUiSender(sender, chrome.runtime.id)) {
      sendResponse({ success: false, error: 'Service settings require an extension UI' });
      return;
    }
    const operation =
      message.action === SERVICE_DEFAULTS_REFRESH_ACTION
        ? refreshExternalServiceDefaults()
        : updateExternalServicePreferences(message.patch ?? {});
    void operation.then(
      () => sendResponse({ success: true }),
      error => sendResponse({ success: false, error: String(error) }),
    );
    return true;
  }

  if (message.action === 'accountAutoLoginAvailable' || message.action === 'accountAutoLogin') {
    const tabId = sender.tab?.id;
    const pageUrl = sender.url ?? sender.tab?.url ?? '';
    if (typeof tabId !== 'number' || (sender.frameId !== undefined && sender.frameId !== 0)) {
      sendResponse({ success: false, available: false, reason: 'invalid-sender' });
      return true;
    }
    const action =
      message.action === 'accountAutoLoginAvailable'
        ? accountAutoLoginAvailability(tabId, pageUrl)
        : startAccountAutoLogin(tabId, pageUrl);
    void action.then(sendResponse).catch(() => sendResponse({ success: false, available: false }));
    return true;
  }

  if (message.action === 'getDnrIndicatorRules') {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') {
      sendResponse({ rules: [] });
      return true;
    }
    void buildDnrDisplayData(tabId)
      .then(rules => sendResponse({ rules }))
      .catch(() => sendResponse({ rules: [] }));
    return true;
  }

  if (message.action === UPDATE_SETUP_EXTENSION_ACTION) {
    void (async () => {
      try {
        const installation = await getExtensionInstallationInfo();
        if (!installation.setupManagedPath) {
          throw new Error('The running extension is not managed by Mearl setup');
        }
        const result = (await requestNativeHostOnce(
          'update_setup_extension',
          {
            currentVersion: installation.extensionVersion,
            setupManagedPath: installation.setupManagedPath,
          },
          3 * 60_000,
        )) as { updated?: boolean; version?: string };
        sendResponse({ success: true, ...result });
        if (result.updated) setTimeout(() => chrome.runtime.reload(), 500);
      } catch (error) {
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
    return true;
  }

  if (handleSimulationMessage(message, sender, sendResponse)) return true;

  if (message.action === 'getAgentChatTabBindings') {
    void getAgentChatTabBindings()
      .then(data => sendResponse({ success: true, data }))
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === 'registerAgentChatTab') {
    void registerAgentChatTab(
      message.data?.ownerTabId,
      message.data?.tabId,
      message.data?.sessionId,
    )
      .then(data => sendResponse({ success: true, data }))
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === 'detachAgentChatTab') {
    void detachAgentChatTab(message.data?.tabId)
      .then(data => sendResponse({ success: true, data }))
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === GET_AGENT_SIDE_PANEL_STATE_ACTION) {
    const windowId = sender.tab?.windowId;
    sendResponse({
      success: typeof windowId === 'number',
      open: typeof windowId === 'number' && openAgentSidePanelWindowIds.has(windowId),
    });
    return true;
  }

  if (message.action === OPEN_AGENT_SIDE_PANEL_FROM_PAGE_ACTION) {
    const windowId = sender.tab?.windowId;
    if (typeof windowId !== 'number') {
      sendResponse({ success: false, open: false, error: 'No browser window found' });
      return true;
    }

    if (openAgentSidePanelWindowIds.has(windowId)) {
      sendResponse({ success: true, open: true });
      return true;
    }

    // Chrome 要求 sidePanel.open() 在页面点击对应的消息调用栈内执行，以保留用户手势。
    void toggleAgentSidePanelForWindow(windowId)
      .then(() => sendResponse({ success: true, open: true }))
      .catch(error =>
        sendResponse({
          success: false,
          open: openAgentSidePanelWindowIds.has(windowId),
          error: String(error),
        }),
      );
    return true;
  }

  // 处理 getCurrentTab 请求（来自 content-script）
  if (message.action === 'getCurrentTab') {
    sendResponse({ tabId: sender.tab?.id });
    return true;
  }

  if (handleAppBridgeMessage(message, sender, sendResponse)) return true;

  if (handleBrowserSettingsMessage(message, sender, sendResponse)) return true;

  if (message.action === 'saveDevRules') {
    if (!isExtensionUiSender(sender, chrome.runtime.id)) {
      sendResponse({ success: false, error: 'Extension UI required' });
      return;
    }
    void saveDevRules(message.forms, message.enabled).then(sendResponse);
    return true;
  }

  // 从 tooltip 关闭（禁用）一条 dev 规则
  if (message.action === 'disableDnrRule') {
    const ruleId: number = message.ruleId;
    const senderTabId = sender.tab?.id;
    disableDevRule(ruleId)
      .then(() => {
        if (senderTabId !== undefined) {
          removeDnrRuleMatch(senderTabId, ruleId);
          scheduleDnrNotify(senderTabId);
        }
        sendResponse({ success: true });
      })
      .catch(err => sendResponse({ success: false, error: String(err) }));
    return true;
  }

  if (message.action === 'disableDnrOverride') {
    const senderTabId = sender.tab?.id;
    if (senderTabId === undefined) {
      sendResponse({ success: false, error: 'No browser tab found' });
      return true;
    }
    disableTabPageOverride(senderTabId, message.override)
      .then(() => {
        scheduleDnrNotify(senderTabId);
        sendResponse({ success: true });
      })
      .catch(err => sendResponse({ success: false, error: String(err) }));
    return true;
  }

  if (message.action === 'autoApplyDevRules') {
    const tabUrl: string = message.url || sender.tab?.url || '';
    if (tabUrl)
      void autoApplyDevRules(tabUrl).catch(error =>
        console.warn('[Background] autoApplyDevRules failed:', error),
      );
    return;
  }

  // 处理来自 content-script 的 SSE 和 Fetch 消息
  if (sender.tab && message.source === 'mearl-content-script') {
    const tabId = sender.tab.id;
    if (tabId) {
      if (message.type === 'ELEMENT_PICKER_FRAME_READY') {
        void restoreElementPickerSessionForFrame(tabId, sender.frameId ?? 0);
        return;
      }
      if (message.type === 'FRAME_VISUAL_RUNTIME_READY') {
        void restoreSpmOverlayForFrame(tabId, sender.frameId ?? 0);
        return;
      }
      if (message.type === CONTENT_SCRIPT_FRAME_READY) {
        const frameId = sender.frameId ?? 0;
        if (getActiveElementPickerSession(tabId))
          void ensureElementPickerRuntimeForFrames(tabId, [frameId]);
        if (isSpmOverlayEnabled(tabId)) void ensureFrameVisualRuntimeForFrames(tabId, [frameId]);
        return;
      }
      if (message.type === 'ELEMENT_PICKER_PAUSED') {
        if (!isCurrentElementPickerSessionMessage(tabId, message.pickerSessionId)) return;
        void sendTabMessageToFramesSafe(tabId, { action: 'pauseElementPicker' });
        return;
      }
      if (message.type === 'ELEMENT_PICKER_RESUMED') {
        if (!isCurrentElementPickerSessionMessage(tabId, message.pickerSessionId)) return;
        void sendTabMessageToFramesSafe(tabId, { action: 'resumeElementPicker' });
        return;
      }
      if (
        message.type === 'ELEMENT_PICKER_FRAME_ACTIVE' &&
        typeof message.frameToken === 'string'
      ) {
        if (!isCurrentElementPickerSessionMessage(tabId, message.pickerSessionId)) return;
        void sendTabMessageToFramesSafe(tabId, {
          action: 'setElementPickerFrameActive',
          frameToken: message.frameToken,
        });
        return;
      }
      if (
        message.type === 'ELEMENT_PICKED' ||
        message.type === 'ELEMENT_PICK_CANCELLED' ||
        message.type === 'TRACE_RESULT'
      ) {
        if (
          message.type !== 'TRACE_RESULT' &&
          !isCurrentElementPickerSessionMessage(tabId, message.pickerSessionId)
        ) {
          return;
        }
        const traceOwner = sourceTraceOwners.get(tabId);
        if (message.type === 'TRACE_RESULT' && !traceOwner) return;
        if (traceOwner && !getActiveElementPickerSession(tabId)) return;
        const keepSpmPickerActive = shouldKeepElementPickerSessionActive(tabId, message.type);
        if (!keepSpmPickerActive) {
          nextElementPickerStartGeneration(tabId);
          clearActiveElementPickerSession(tabId);
          void sendTabMessageToFramesSafe(tabId, { action: 'stopElementPicker' });
        }
        if (traceOwner) {
          postToSourceTraceOwner(tabId, traceOwner.previewPort, {
            ...message,
            type: message.type === 'TRACE_RESULT' ? 'TRACE_RESULT' : 'ELEMENT_PICK_CANCELLED',
            frameId: sender.frameId,
          });
          return;
        }
      }
      if (
        message.type === 'ELEMENT_COMMENT_CONFIRMED' &&
        getActiveElementPickerSession(tabId)?.commentMode &&
        getActiveElementPickerSession(tabId)?.continuousCommentMode === false
      ) {
        clearActiveElementPickerSession(tabId);
      }
      const notification = { ...message, frameId: sender.frameId };
      if (typeof message.type === 'string' && message.type.startsWith('SSE_')) {
        notifyDevicePreviewPanel(tabId, notification);
      }
      postToPanel(tabId, notification);
    }
    return;
  }

  // 处理来自 devtools panel 的消息
  const tabId = message.tabId;
  const fromDevicePreview =
    sender.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL(DEVICE_PREVIEW_PANEL_PAGE);
  const previewSuppressed = fromDevicePreview && isDevicePreviewDevtoolsVisible(tabId);
  if (isExtensionUiServiceAction(message.action)) {
    void handleExtensionServiceRequest(message, sender, {
      extensionId: chrome.runtime.id,
      ready: agentServiceReady,
      request: async (action, data, timeoutMs) => {
        if (action === 'toolbox_tools_list') return toolboxContextMenu.listTools();
        const agentBridgeRequired =
          action.startsWith('agent_chat_') || isCloudConnectorAction(action);
        const bridge = agentBridgeRequired ? ensureAgentBridge(false) : ensureNativeBridge(false);
        const result = await bridge.requestNativeHost(action, data, timeoutMs);
        if (
          action === 'toolbox_plugin_uninstall' ||
          action === 'agent_skills_install' ||
          action === 'agent_skills_update' ||
          action === 'agent_skills_uninstall'
        ) {
          toolboxContextMenu.refresh();
        }
        return result;
      },
    }).then(sendResponse);
    return true;
  }

  if (message.action === 'agentQueryResponse' && agentBridge) {
    agentBridge.resolveQuery(message.correlationId, message.data);
    return true;
  }

  // 处理 Agent Bridge 初始化请求（来自 panel）
  if (message.action === 'initAgentBridge') {
    void agentServiceReady.then(() => {
      try {
        ensureAgentBridge(false);
        sendResponse({ success: true });
      } catch (error) {
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
    return true;
  }

  // 处理 Agent Bridge 重置请求（来自 panel）
  if (message.action === 'resetAgentBridge') {
    void agentServiceReady.then(() => {
      try {
        ensureNativeBridge(true);
        sendResponse({ success: true });
      } catch (error) {
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
    return true;
  }

  // 处理 Agent Bridge 禁用请求（来自 panel）
  if (message.action === 'disableAgentBridge') {
    if (agentBridge) {
      agentBridge.destroy();
      agentBridge = null;
    }

    chrome.runtime
      .sendMessage({
        action: 'agentStatusChanged',
        status: disconnectedAgentBridgeStatus(),
      })
      .catch(() => {
        // 忽略没有接收者的错误
      });

    sendResponse({ success: true });
    return true;
  }

  // 获取 Agent 状态
  if (message.action === 'getAgentStatus') {
    if (agentBridge) {
      sendResponse({ success: true, status: agentBridge.getStatus() });
    } else {
      sendResponse({
        success: true,
        status: disconnectedAgentBridgeStatus(),
      });
    }
    return true;
  }

  return handlePanelMessage(message, sender, sendResponse, tabId, previewSuppressed);
});

// ==================== Debugger 事件监听 ====================

// 监听 Fetch 请求暂停事件；诊断采集由 per-tab diagnostics collector 负责。
chrome.debugger.onEvent.addListener((source, method, params: any) => {
  if (source.tabId !== undefined && method === 'Target.attachedToTarget') {
    void handleAppProfileChildTargetEvent(source.tabId, method, params);
  }
  if (
    source.tabId !== undefined &&
    method === 'Target.detachedFromTarget' &&
    typeof params?.sessionId === 'string'
  ) {
    forgetChildDeviceSession(source.tabId, params.sessionId);
    forgetRequestCollectionWebView(source.tabId, params.sessionId);
    handleDebuggerSessionEvent(
      source.tabId,
      'Runtime.executionContextsCleared',
      {},
      params.sessionId,
    );
  }
  const eventSource = source as chrome.debugger.Debuggee & { sessionId?: string };
  if (source.tabId !== undefined) {
    handleDebuggerSessionEvent(source.tabId, method, params, eventSource.sessionId);
    if (
      method === 'Page.frameNavigated' &&
      (params?.frame?.name === '__mearl_root__' || params?.frame?.name === '__mearl_layer__')
    ) {
      // Each DevTools session restores its saved CSS insets when Blink commits a new document.
      void restorePhoneFrameSafeAreaForTab(source.tabId).catch(() => {});
    }
  }
  if (source.tabId !== undefined && eventSource.sessionId === undefined) {
    const businessUrl = handleRootWebViewFrameEvent(source.tabId, method, params ?? {});
    if (businessUrl) notifyPanelDocumentCommit(source.tabId, businessUrl, Date.now());
    if (method === 'Page.frameNavigated' && params.frame)
      updateAppProfileMainFrame(source.tabId, params.frame);
  }
  if (method === 'Fetch.requestPaused' && source.tabId !== undefined) {
    void handleRequestPaused(source.tabId, params, eventSource.sessionId);
  }
});

// 监听 debugger 分离事件
chrome.debugger.onDetach.addListener((source, reason) => {
  const tabId = source.tabId;
  if (tabId) {
    handleDebuggerDetach(tabId, reason);
    forgetRequestCollectionWebView(tabId);
    interruptDevicePreviewPanel(tabId);
  }
});

// ==================== Tab 管理 ====================

chrome.webNavigation.onCreatedNavigationTarget.addListener(details => {
  void groupAgentNavigationTarget(details);
});

chrome.windows.onRemoved.addListener(windowId => {
  void cleanupDedicatedWorkWindow(windowId);
});

// 清理已关闭的 tab
chrome.tabs.onRemoved.addListener(tabId => {
  void clearSimulationSitePermission(tabId).catch(() => {});
  closeDevicePreviewPanel(tabId);
  void Promise.all([
    cleanupBrowserEnhancements(tabId, { closed: true }),
    cleanupEnvironmentRevisions(tabId),
  ]).catch(error => console.warn('[Mearl] Closed page environment cleanup failed:', error));
  clearAccountAutoLoginTab(tabId);
  void deleteQuickDeviceSimulationState(tabId);
  cleanupQuickSimulationAutoRuleTab(tabId);
  cleanupTab(tabId);
  cleanupCollector(tabId);
  cleanupControlledTab(tabId);
  devtoolsPorts.delete(tabId);
  devtoolsPagePorts.delete(tabId);
  setDevicePreviewDevtoolsVisible(tabId, false);
  cleanupDnrTab(tabId);
  void cleanupTimeForTab(tabId).catch(() => {});
  void cleanupTabPageOverrides(tabId).catch(() => {});
  void cleanupNetworkControlForTab(tabId).catch(() => {});
  void cleanupClosedTabSessionRules(tabId).catch(() => {});
  void getSettingsContextTabId()
    .then(contextTabId => (contextTabId === tabId ? setSettingsContextTabId(null) : undefined))
    .catch(() => {});
  elementPickerStartGenerations.delete(tabId);
  sourceTraceOwners.delete(tabId);
  clearActiveElementPickerSession(tabId);
  clearSpmOverlayState(tabId);
  disposePageRefs(tabId);
  void cleanupClosedTabAppProfile(tabId).catch(() => {});
  void cleanupClosedTabDeviceShell(tabId);
  void removeAgentChatComposerDraft(tabId).catch(() => {});
  toolboxUrlInterceptor.clearTab(tabId);
});

// 页面导航时清除旧的 DNR 命中记录（含同 URL 刷新：changeInfo.url 此时为 undefined）
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    void toolboxUrlInterceptor.maybeIntercept(tabId, changeInfo.url).catch(error => {
      console.warn('[Toolbox] Failed to intercept URL:', error);
    });
  }
  if (changeInfo.status === 'loading' || changeInfo.status === 'complete') {
    void refreshAppProfileActionIconForTab(tabId).catch(error => {
      console.warn('[AppProfile] Failed to refresh action icon after navigation:', error);
    });
  }
  if (changeInfo.status === 'loading') {
    void applyQuickSimulationAutoRuleForTab(tabId, changeInfo.url).catch(error => {
      console.warn('[DeviceEmulation] Failed to apply automatic simulation rule:', error);
    });
    resetDnrTabOnNavigation(tabId);
    resetResponseOverrideCallCounts(tabId);
    clearPageRefsForNavigation(tabId);
    void clearAgentChatComposerPageContext(tabId).catch(() => {});
  }
});

// 监听 DNR 规则命中事件（需要 declarativeNetRequestFeedback 权限）
if (chrome.declarativeNetRequest.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(details => {
    const { tabId } = details.request;
    if (!tabId || tabId < 0) return;
    const { ruleId } = details.rule;
    recordDnrMatch(tabId, ruleId);
    scheduleDnrNotify(tabId);
  });
}

// ==================== DevTools 长连接 ====================

// 向 tab 注入配置到 sessionStorage（用于 early-inject.js 读取）
// 注意：sseMonitoringEnabled 的首选通道是 DNR + Server-Timing（document_start 同步可读），
// 这里同步写入仅作为兜底，处理 Server-Timing 不可用的场景（如 about:blank iframe、
// 被 CSP 剥离响应头等），以及让用户刚变更过的配置在下一次导航前拿到权威值。
async function injectConfigToSessionStorage(tabId: number) {
  const storage = await chrome.storage.sync.get(['language', 'sseMonitoringEnabled']);
  const config = {
    language: storage.language || 'zh_CN',
    sseMonitoringEnabled: storage.sseMonitoringEnabled !== false,
  };

  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    world: 'MAIN',
    func: (cfg: typeof config) => {
      try {
        sessionStorage.setItem('__mearl_config__', JSON.stringify(cfg));
      } catch {
        return;
      }
    },
    args: [config],
  });
}

const connectToolboxInstallQueue = createToolboxInstallQueue(async options => {
  await agentServiceReady;
  const action = 'agent_skills_install';
  return ensureNativeBridge(false).requestNativeHost(
    action,
    options,
    getExtensionServiceTimeout(action),
  );
}, toolboxContextMenu.listTools);

chrome.runtime.onConnect.addListener(port => {
  if (port.name === TOOLBOX_INSTALL_QUEUE_PORT) {
    if (port.sender && isExtensionUiSender(port.sender, chrome.runtime.id)) {
      connectToolboxInstallQueue(port);
    } else {
      port.disconnect();
    }
    return;
  }
  if (
    connectDevicePreviewPanel(port, (tabId, disconnectedPort) => {
      if (sourceTraceOwners.get(tabId)?.previewPort === disconnectedPort) {
        void stopTabElementPicker(tabId);
      }
    })
  )
    return;
  if (port.name === AGENT_SIDE_PANEL_PRESENCE_PORT) {
    let windowId: number | null = null;
    port.onMessage.addListener(message => {
      const nextWindowId = (message as { windowId?: unknown })?.windowId;
      if (
        windowId !== null ||
        typeof nextWindowId !== 'number' ||
        !Number.isInteger(nextWindowId)
      ) {
        return;
      }
      windowId = nextWindowId;
      const ports = sidePanelPresencePorts.get(windowId) || new Set<chrome.runtime.Port>();
      ports.add(port);
      sidePanelPresencePorts.set(windowId, ports);
      openAgentSidePanelWindowIds.add(windowId);
      queueSidePanelStateWrite(windowId, true);
    });
    port.onDisconnect.addListener(() => {
      if (windowId === null) return;
      const ports = sidePanelPresencePorts.get(windowId);
      ports?.delete(port);
      if (ports?.size) {
        queueSidePanelStateWrite(windowId, true);
      } else {
        sidePanelPresencePorts.delete(windowId);
        openAgentSidePanelWindowIds.delete(windowId);
        queueSidePanelStateWrite(windowId, false);
      }
    });
  } else if (port.name.startsWith('devtools-panel-')) {
    const tabId = parseInt(port.name.split('-')[2], 10);
    if (!isNaN(tabId)) {
      devtoolsPorts.set(tabId, port);

      if (getDebuggerStatus(tabId)) {
        void activatePanelDebuggerCapture(tabId, Date.now()).catch(console.warn);
      } else {
        postToPanel(tabId, { action: 'requestCaptureSourceChanged', source: 'devtools' });
      }

      // Panel 打开时注入配置到 sessionStorage
      injectConfigToSessionStorage(tabId).catch(() => {});

      port.onDisconnect.addListener(() => {
        if (devtoolsPorts.get(tabId) === port) devtoolsPorts.delete(tabId);
      });
    }
  } else if (port.name.startsWith('devtools-page-')) {
    const tabId = parseInt(port.name.split('-')[2], 10);
    if (
      !Number.isInteger(tabId) ||
      port.sender?.id !== chrome.runtime.id ||
      port.sender?.url !== chrome.runtime.getURL('src/pages/devtools/index.html')
    ) {
      port.disconnect();
      return;
    }
    devtoolsPagePorts.set(tabId, port);
    port.onMessage.addListener(message => {
      if (
        devtoolsPagePorts.get(tabId) === port &&
        message?.action === DEVICE_PREVIEW_DEVTOOLS_VISIBILITY_ACTION &&
        typeof message.visible === 'boolean'
      ) {
        setDevicePreviewDevtoolsVisible(tabId, message.visible);
        if (message.visible) {
          void clearPageOverlayForTab(tabId).catch(() => {});
          if (sourceTraceOwners.get(tabId)?.previewPort) void stopTabElementPicker(tabId);
        }
      }
    });
    port.onDisconnect.addListener(() => {
      if (devtoolsPagePorts.get(tabId) !== port) return;
      devtoolsPagePorts.delete(tabId);
      setDevicePreviewDevtoolsVisible(tabId, false);
    });
  }
});

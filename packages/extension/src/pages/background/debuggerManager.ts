import {
  cleanupDebuggerSession,
  handleDebuggerSessionDetach,
  registerSessionKeepAliveProvider,
  releaseDebuggerSession,
} from './debuggerSessionManager';
import { clearEmulationConfigForTab, getEmulationConfigForTab } from './deviceEmulationState';
import { notifyDebuggerStatusChanged, tabStates } from './debuggerTabState';

export { initDebuggerDevtoolsPorts, type TimezoneOverrideSource } from './debuggerTabState';
export {
  enableModificationForTab,
  disableModificationForTab,
  refreshFetchPatterns,
} from './debuggerFetch';
export {
  setResponseOverride,
  removeResponseOverride,
  resetResponseOverrideCallCounts,
  updateOverrideConditions,
  matchesConditions,
  selectResponseOverride,
  getOverrides,
  selectAppBridgeResponseOverride,
} from './debuggerOverrides';
export { setGlobalTranslation, handleRequestPaused } from './debuggerRequests';
export {
  setAppProfileNavigationRefresh,
  updateAppProfileMainFrame,
  handleRootWebViewFrameEvent,
  allowLocalRootWebViewReload,
  enableAppProfileDocumentBootstrapForTab,
  disableAppProfileDocumentBootstrapForTab,
  prepareAppProfileWebViewEnvironmentForTab,
  prepareDeviceShellWebViewEnvironmentForTab,
  clearDeviceShellWebViewEnvironmentForTab,
  forgetChildDeviceSession,
  refreshChildDeviceScripts,
  handleAppProfileChildTargetEvent,
} from './debuggerAppProfile';
export {
  type SafeAreaRuntimeState,
  enableSafeAreaInsetsForTab,
  reapplySafeAreaInsetsForTab,
  refreshSafeAreaInsetsForTab,
  restorePhoneFrameSafeAreaForTab,
  disableSafeAreaInsetsForTab,
  releaseSafeAreaInsetsOwnershipForTab,
  getSafeAreaInsetsForTab,
  readSafeAreaRuntimeState,
  safeAreaRuntimeStateMatches,
} from './debuggerSafeArea';
export {
  type EmulationConfig,
  updateDeviceFrameViewportForTab,
  recordHostEnvironmentObservation,
  enableEmulationForTab,
  synchronizeAppDeviceIdentityForTab,
  reapplyEmulationForTab,
  type EmulationRuntimeState,
  emulationRuntimeStateMatches,
  emulationRuntimeStateMatchesForTab,
  readEmulationRuntimeState,
  reloadTabInSession,
  navigateTabInSession,
  disableEmulationForTab,
  hydrateRecordedTimezoneSettings,
  restoreRecordedTimezoneOwnership,
  enableTimezoneForTab,
  disableTimezoneForTab,
} from './debuggerEmulation';

// 设备/时区模拟是会话级 override，靠 session 持续 attach 才能生效，但它们的 lease 即用即还
// （否则一个长持有的 lease 会让域引用计数难以推理）。登记 keep-alive provider，
// 让 detachIfUnused 在还有 override 的 tab 上不要 detach。
// 外部断开（用户取消、DevTools 挤占）不做自动重连：两种 detach reason
// （target_closed / canceled_by_user）都表示该会话不应该继续，handleDebuggerDetach
// 负责把派生状态一并丢弃。
registerSessionKeepAliveProvider({
  shouldKeepAttached: tabId => {
    if (getEmulationConfigForTab(tabId)) return true;
    const state = tabStates.get(tabId);
    if (state?.appProfileDocumentBootstrap) return true;
    if (state?.appProfileChildTargetEnvironment?.ready) return true;
    if (state?.safeAreaInsetsOverride) return true;
    const overrides = state?.timezoneOverrides;
    return Boolean(overrides?.agent ?? overrides?.settings);
  },
});

// 获取 debugger 状态（语义：modification 是否启用——驱动 Panel 的 Mock 开关 UI）
export function getDebuggerStatus(tabId: number): boolean {
  const state = tabStates.get(tabId);
  return state ? state.modificationActive : false;
}

// 获取 tab 状态（用于测试）
export function getTabState(tabId: number) {
  return tabStates.get(tabId);
}

/** 返回仍保存 debugger 会话级状态的标签页，包括已被 Chrome 外部断开的会话。 */
export function listDebuggerControlTabIds(): number[] {
  return Array.from(tabStates.keys());
}

// 清理 tab 状态
export function cleanupTab(tabId: number) {
  tabStates.get(tabId)?.rootWebViewNavigation?.dispose();
  cleanupDebuggerSession(tabId);
  tabStates.delete(tabId);
  clearEmulationConfigForTab(tabId);
}

/**
 * 释放指定标签页的全部 debugger 控制并丢弃会话级临时状态。
 * 标签页本身保留；持久化 DNR 规则等非 debugger 能力不受影响。
 */
export async function releaseDebuggerControlForTab(tabId: number): Promise<boolean> {
  const state = tabStates.get(tabId);
  const released = await releaseDebuggerSession(tabId);
  const shouldNotifyDetached = state?.modificationActive === true;
  state?.rootWebViewNavigation?.dispose();

  tabStates.delete(tabId);
  clearEmulationConfigForTab(tabId);

  if (shouldNotifyDetached) {
    notifyDebuggerStatusChanged(tabId, false);
  }
  return released;
}

// 处理 debugger 分离（session 整体消亡，会话派生状态一并清空）
export function handleDebuggerDetach(tabId: number, reason?: string) {
  console.info('[debuggerManager] session detached', JSON.stringify({ tabId, reason }));
  handleDebuggerSessionDetach(tabId, reason);
  clearEmulationConfigForTab(tabId);
  const state = tabStates.get(tabId);
  if (!state) return;

  state.rootWebViewNavigation?.dispose();
  state.rootWebViewNavigation = undefined;
  const wasModificationActive = state.modificationActive;
  state.modificationActive = false;
  state.modificationLease = undefined;
  state.appliedGenericFetchPatterns = undefined;
  state.timezoneOverrides = {};
  state.hostEnvironment = undefined;
  state.safeAreaInsetsOverride = undefined;
  state.appProfileDocumentBootstrap = undefined;
  state.appProfileChildTargetEnvironment = undefined;
  state.childDeviceScripts = undefined;
  state.rootWebViewSessionId = undefined;

  // 只在 modification 此前确实在用时才通知（与 enableModificationForTab 的 notify 配对）
  if (wasModificationActive) {
    notifyDebuggerStatusChanged(tabId, false);
  }
}

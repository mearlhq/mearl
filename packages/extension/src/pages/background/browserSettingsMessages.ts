import { isExtensionUiSender } from './extensionMessageTrust';
import { scheduleDnrNotify } from './dnrTracker';
import {
  addEnvSwitchCorsRule,
  getSettingsContextTabId,
  setSettingsContextTabId,
} from './envSwitchRules';
import {
  BROWSER_CONTROL_GET_ACTION,
  BROWSER_CONTROL_SET_ACTION,
  BROWSER_CONTROL_CLEAR_ACTION,
} from '../../shared/browserControl';
import { handleBrowserControl } from './browserControlService';
import { getTimeOverrideForTab } from './pageTimeOverride';
import {
  ensureTabPageOverridesApplied,
  getPageTimezoneOverride,
  getTabPageOverrides,
  grantTabTimezoneSiteAccess,
  PageTimezoneSiteAccessError,
  updateTabPageOverrides,
} from './tabPageOverrides';
import { getPanelIdentity } from './utils/userInfo';
import {
  TAB_PAGE_OVERRIDES_GET_ACTION,
  TAB_PAGE_OVERRIDES_SET_ACTION,
} from '../../shared/tabPageOverrides';

export function handleBrowserSettingsMessage(
  message: any,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void,
): boolean {
  if (
    [BROWSER_CONTROL_GET_ACTION, BROWSER_CONTROL_SET_ACTION, BROWSER_CONTROL_CLEAR_ACTION].includes(
      message.action,
    )
  ) {
    void handleBrowserControl(message, sender).then(result => {
      if (result.success && message.action !== BROWSER_CONTROL_GET_ACTION)
        scheduleDnrNotify(message.tabId);
      sendResponse(result);
    });
    return true;
  }

  // origin 与 tabId 均取自发送方，跨域 iframe 不能为其他 tab 建立规则。
  if (
    message.action === 'networkControlReportOrigin' ||
    message.action === 'envSwitchReportOrigin'
  ) {
    const tabId = sender.tab?.id;
    if (typeof tabId === 'number' && sender.url) {
      void addEnvSwitchCorsRule(tabId, sender.url).catch(() => {});
    }
    sendResponse({ ok: true });
    return true;
  }

  if (message.action === 'getPageTimeOverride') {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') {
      sendResponse({ offsetMs: null });
      return true;
    }
    Promise.all([getTimeOverrideForTab(tabId), getPageTimezoneOverride(tabId)])
      .then(([time, timezone]) =>
        sendResponse({ ...(time ?? { offsetMs: null, revision: 0 }), timezone }),
      )
      .catch(() => sendResponse({ offsetMs: null, revision: 0 }));
    return true;
  }

  // 设置页上报当前页面，恢复该 tab 的页面覆盖。
  if (message.action === 'settingsSetContextTab') {
    if (!isExtensionUiSender(sender, chrome.runtime.id)) {
      sendResponse({ ok: false, error: 'Extension UI required' });
      return true;
    }
    void (async () => {
      try {
        const previousTabId = await getSettingsContextTabId();
        const nextTabId = typeof message.tabId === 'number' ? message.tabId : null;
        await setSettingsContextTabId(nextTabId);
        if (nextTabId !== null) await ensureTabPageOverridesApplied(nextTabId);
        if (previousTabId !== null && previousTabId !== nextTabId) scheduleDnrNotify(previousTabId);
        if (nextTabId !== null) scheduleDnrNotify(nextTabId);
        sendResponse({ ok: true });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        console.warn('[Background] Failed to select settings context tab:', error);
        sendResponse({ ok: false, error: reason });
      }
    })();
    return true;
  }

  if (message.action === TAB_PAGE_OVERRIDES_GET_ACTION) {
    const tabId = message.tabId;
    if (typeof tabId !== 'number') {
      sendResponse({ success: false, error: 'No browser tab found' });
      return true;
    }
    getTabPageOverrides(tabId)
      .then(overrides => sendResponse({ success: true, overrides }))
      .catch(error => sendResponse({ success: false, error: String(error) }));
    return true;
  }

  if (message.action === TAB_PAGE_OVERRIDES_SET_ACTION) {
    if (!isExtensionUiSender(sender, chrome.runtime.id)) {
      sendResponse({ success: false, error: 'Extension UI required' });
      return true;
    }
    const tabId = message.tabId;
    if (typeof tabId !== 'number') {
      sendResponse({ success: false, error: 'No browser tab found' });
      return true;
    }
    const update =
      typeof message.siteAccessOrigin === 'string'
        ? grantTabTimezoneSiteAccess(tabId, message.patch, message.siteAccessOrigin)
        : updateTabPageOverrides(tabId, message.patch);
    update
      .then(overrides => {
        scheduleDnrNotify(tabId);
        sendResponse({ success: true, overrides });
      })
      .catch(error =>
        sendResponse({
          success: false,
          error: String(error),
          ...(error instanceof PageTimezoneSiteAccessError
            ? { siteAccessOrigin: error.origin }
            : {}),
        }),
      );
    return true;
  }

  if (message.action === 'panel_user_info_get') {
    getPanelIdentity()
      .then(userId => sendResponse({ userId }))
      .catch(err => sendResponse({ error: String(err) }));
    return true;
  }
  return false;
}

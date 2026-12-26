/** Permission requests prefer the open toolbar popup and fall back to a dedicated window. */

import { isPluginPermission, type RequestPermissionParams } from '@mearl/browser-core';
import {
  enableAgentAllDomains,
  normalizeDomainInputToOrigin,
  grantAgentOriginPermission,
} from '../../../shared/proxyPermissions';
import {
  POPUP_PERMISSION_REQUEST,
  POPUP_PERMISSION_CANCEL,
  POPUP_PERMISSION_ALLOW,
  PERMISSION_REQUEST_PAGE,
  PERMISSION_REQUEST_TIMEOUT_MS,
  PLUGIN_PERMISSION_PARAM,
  type DomainPermissionDecision,
} from '../../../shared/permissionRequest';
import { requestPermissionInWindow } from '../permissionRequestWindow';

type PopupPermissionPayload =
  { domain: string; origin: string } | { plugin: string; title: string; permission: string };

async function requestInPopup(
  payload: PopupPermissionPayload,
  requestId: string,
): Promise<DomainPermissionDecision | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let grantRequest: Promise<DomainPermissionDecision> | undefined;
  let granting = false;
  const origin = 'origin' in payload ? payload.origin : undefined;
  const popupUrl = chrome.runtime.getURL('src/pages/popup/index.html');
  const allowListener = origin
    ? (
        message: { type?: string; requestId?: string; allSites?: boolean },
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: DomainPermissionDecision) => void,
      ) => {
        if (
          message?.type !== POPUP_PERMISSION_ALLOW ||
          message.requestId !== requestId ||
          sender.id !== chrome.runtime.id ||
          sender.url !== popupUrl ||
          sender.tab
        ) {
          return;
        }
        if (!granting || !grantRequest) {
          granting = true;
          // The click's message carries the user gesture; request before any async work.
          // Keep the browser callback and storage write alive if the toolbar popup closes.
          const request =
            message.allSites === true
              ? enableAgentAllDomains()
              : grantAgentOriginPermission(origin);
          grantRequest = request
            .then(granted => ({ granted, ...(granted ? { origin } : {}) }))
            .catch(error => ({
              granted: false,
              error: error instanceof Error ? error.message : String(error),
            }))
            .finally(() => {
              granting = false;
            });
        }
        void grantRequest.then(sendResponse);
        return true;
      }
    : undefined;
  const requestMessage =
    'domain' in payload
      ? { type: POPUP_PERMISSION_REQUEST, domain: payload.domain, requestId }
      : {
          type: POPUP_PERMISSION_REQUEST,
          plugin: payload.plugin,
          title: payload.title,
          permission: payload.permission,
          requestId,
        };
  try {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.POPUP],
    });
    if (contexts.length === 0) return;
    if (allowListener) chrome.runtime.onMessage.addListener(allowListener);
    return await Promise.race([
      chrome.runtime
        .sendMessage(requestMessage)
        .catch(() => undefined)
        .then(decision => decision ?? grantRequest),
      new Promise<DomainPermissionDecision>(resolve => {
        timer = setTimeout(() => resolve({ granted: false }), PERMISSION_REQUEST_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // Context discovery may be unavailable; use the standalone confirmation.
    return;
  } finally {
    if (allowListener) chrome.runtime.onMessage.removeListener(allowListener);
    clearTimeout(timer);
    if (timer !== undefined) {
      void chrome.runtime.sendMessage({ type: POPUP_PERMISSION_CANCEL, requestId }).catch(() => {});
    }
  }
}

function generateRequestId(): string {
  return `pr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function handleRequestPermission(data: RequestPermissionParams): Promise<{
  granted: boolean;
  domain?: string;
  origin?: string;
  plugin?: string;
  permission?: string;
}> {
  if ('plugin' in data && data.plugin !== undefined) {
    const plugin = typeof data.plugin === 'string' ? data.plugin.trim() : '';
    const title = typeof data.title === 'string' ? data.title.trim() : plugin;
    const permission = data.permission;
    if (!plugin || !/^[a-z][a-z0-9_-]*$/.test(plugin)) {
      throw new Error('Invalid plugin name');
    }
    if (!isPluginPermission(permission)) {
      throw new Error(`Unsupported plugin permission: ${String(permission)}`);
    }

    const requestId = generateRequestId();
    const decision = await requestInPopup({ plugin, title, permission }, requestId);
    if (decision && typeof decision.granted === 'boolean') {
      return { granted: decision.granted === true, plugin, permission };
    }
    const popupUrl =
      chrome.runtime.getURL(PERMISSION_REQUEST_PAGE) +
      `?${PLUGIN_PERMISSION_PARAM}=${encodeURIComponent(permission)}` +
      `&plugin=${encodeURIComponent(plugin)}` +
      `&title=${encodeURIComponent(title)}` +
      `&requestId=${encodeURIComponent(requestId)}`;

    const response = await requestPermissionInWindow(popupUrl, requestId, 380, 300);
    return { granted: response.granted === true, plugin, permission };
  }

  const domain = 'domain' in data ? data.domain : '';

  if (!domain || typeof domain !== 'string' || !domain.trim()) {
    throw new Error('Invalid domain: domain must be a non-empty string');
  }

  const origin = normalizeDomainInputToOrigin(domain.trim());
  if (!origin) {
    throw new Error(
      `Invalid domain format: "${domain}". Provide a plain hostname like "example.com".`,
    );
  }

  const requestId = generateRequestId();
  const decision = await requestInPopup({ domain: domain.trim(), origin }, requestId);
  if (decision && typeof decision.granted === 'boolean') {
    return decision.granted ? { granted: true, domain, origin } : { granted: false, domain };
  }
  const popupUrl =
    chrome.runtime.getURL(PERMISSION_REQUEST_PAGE) +
    `?domain=${encodeURIComponent(domain.trim())}&requestId=${encodeURIComponent(requestId)}`;

  const response = await requestPermissionInWindow(popupUrl, requestId, 380, 300);
  return response.granted
    ? { granted: true, domain, origin: response.origin }
    : { granted: false, domain };
}

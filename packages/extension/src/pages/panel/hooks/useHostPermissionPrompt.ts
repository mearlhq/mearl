import { useCallback, useEffect, useState } from 'react';
import {
  formatOriginHost,
  grantAgentOriginPermission,
  normalizeDomainInputToOrigin,
} from '../../../shared/proxyPermissions';

const HOST_PERMISSION_DISMISSED_KEY = 'mearl-dismissed-host-permission';

function evalInPage<T>(expression: string): Promise<T | null> {
  return new Promise(resolve => {
    chrome.devtools.inspectedWindow.eval(expression, (result, exceptionInfo) => {
      if (exceptionInfo) {
        resolve(null);
        return;
      }
      resolve((result as T) ?? null);
    });
  });
}

async function getInspectedHostState(): Promise<{ host: string; dismissed: boolean } | null> {
  const keyLiteral = JSON.stringify(HOST_PERMISSION_DISMISSED_KEY);
  const script = `(() => {
    try {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return null;
      const host = location.hostname || '';
      if (!host) return null;
      const dismissed = sessionStorage.getItem(${keyLiteral}) === '1';
      return { host, dismissed };
    } catch {
      return null;
    }
  })()`;
  return await evalInPage<{ host: string; dismissed: boolean }>(script);
}

async function markHostPromptDismissedOnPage(): Promise<void> {
  const keyLiteral = JSON.stringify(HOST_PERMISSION_DISMISSED_KEY);
  const script = `(() => {
    try {
      sessionStorage.setItem(${keyLiteral}, '1');
      return true;
    } catch {
      return false;
    }
  })()`;
  await evalInPage<boolean>(script);
}

/**
 * 倒数第二段如果是这些"类别前缀"，说明最后两段是公共后缀（如 .com.hk、.co.uk），
 * 需要多取一段才能拿到真正的根域名。
 */
const CATEGORY_PREFIXES = new Set(['com', 'co', 'net', 'org', 'edu', 'gov', 'ac', 'mil']);

/**
 * 将具体的 hostname 转为通配符根域名，例如：
 *   pre-edith.reader.cn     →  *.reader.cn
 *   www.example.com         →  *.example.com
 *   pre-us.example.com.hk   →  *.example.com.hk
 *   www.example.co.uk       →  *.example.co.uk
 *   example.com             →  example.com  (无子域名，不加通配符)
 */
function isIpHostname(host: string): boolean {
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host.startsWith('[');
}

export function getWildcardHost(host: string): string {
  if (isIpHostname(host)) return host;
  const parts = host.split('.');
  // 如果倒数第二段是类别前缀（com/co/edu/gov…），则最后两段是公共后缀
  const secondLast = parts.length >= 2 ? parts[parts.length - 2] : '';
  const rootSegments = CATEGORY_PREFIXES.has(secondLast) ? 3 : 2;

  if (parts.length > rootSegments) {
    return `*.${parts.slice(-rootSegments).join('.')}`;
  }
  return host;
}

function containsOrigin(origin: string): Promise<boolean> {
  if (!chrome.permissions?.contains) return Promise.resolve(true);
  return new Promise(resolve => {
    chrome.permissions.contains({ origins: [origin] }, granted => {
      if (chrome.runtime?.lastError) {
        resolve(false);
        return;
      }
      resolve(Boolean(granted));
    });
  });
}

function requestOrigin(origin: string): Promise<boolean> {
  return new Promise(resolve => {
    chrome.permissions.request({ origins: [origin] }, granted => {
      if (chrome.runtime.lastError) {
        resolve(false);
        return;
      }
      resolve(Boolean(granted));
    });
  });
}

export function useHostPermissionPrompt(tabId: number | null) {
  const [currentHost, setCurrentHost] = useState<string>('');
  const [needsPermission, setNeedsPermission] = useState(false);
  const [granting, setGranting] = useState(false);

  const refreshPermissionStatus = useCallback(async () => {
    if (!tabId || !chrome.devtools?.inspectedWindow) {
      setCurrentHost('');
      setNeedsPermission(false);
      return;
    }

    const hostState = await getInspectedHostState();
    if (!hostState) {
      setCurrentHost('');
      setNeedsPermission(false);
      return;
    }

    const { host, dismissed } = hostState;
    const wildcardHost = getWildcardHost(host);
    const granted = await containsOrigin(`*://${wildcardHost}/*`);
    setCurrentHost(wildcardHost);
    setNeedsPermission(!granted && !dismissed);
  }, [tabId]);

  useEffect(() => {
    void refreshPermissionStatus();
  }, [refreshPermissionStatus]);

  useEffect(() => {
    if (!chrome.devtools?.network) return;
    const handleNavigated = () => {
      void refreshPermissionStatus();
    };

    chrome.devtools.network.onNavigated.addListener(handleNavigated);
    return () => {
      chrome.devtools.network.onNavigated.removeListener(handleNavigated);
    };
  }, [refreshPermissionStatus]);

  const grantCurrentHostPermission = useCallback(async () => {
    if (!currentHost || granting) return false;

    setGranting(true);
    try {
      const granted = await requestOrigin(`*://${currentHost}/*`);
      await refreshPermissionStatus();
      return granted;
    } finally {
      setGranting(false);
    }
  }, [currentHost, granting, refreshPermissionStatus]);

  const dismissCurrentHostPrompt = useCallback(() => {
    if (!currentHost) return;
    setNeedsPermission(false);
    void markHostPromptDismissedOnPage();
  }, [currentHost]);

  return {
    currentHost,
    needsPermission,
    grantCurrentHostPermission,
    dismissCurrentHostPrompt,
  };
}

async function detectJsonTab(tabId: number | undefined, pathname: string): Promise<boolean> {
  if (pathname.toLowerCase().endsWith('.json')) return true;
  if (typeof tabId !== 'number' || !chrome.scripting?.executeScript) return false;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => /(?:^|[+/])json$/i.test((document.contentType || '').split(';', 1)[0].trim()),
    });
    return Boolean(res?.result);
  } catch {
    return false;
  }
}

export function usePopupHostPermission(enabled: boolean) {
  const [missing, setMissing] = useState<{
    host: string;
    origin: string;
    isJsonPage: boolean;
  } | null>(null);
  const [granting, setGranting] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled || !chrome.tabs?.query) return setMissing(null);
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    let parsed: URL;
    try {
      parsed = new URL(tab?.url ?? '');
    } catch {
      return setMissing(null);
    }
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return setMissing(null);
    }
    const checkOrigin = `${parsed.origin}/*`;
    if (await containsOrigin(checkOrigin)) return setMissing(null);
    const isIp = isIpHostname(parsed.hostname);
    const origin = isIp
      ? checkOrigin
      : (normalizeDomainInputToOrigin(getWildcardHost(parsed.hostname)) ?? checkOrigin);
    const isJsonPage = await detectJsonTab(tab?.id, parsed.pathname);
    setMissing({ host: isIp ? parsed.hostname : formatOriginHost(origin), origin, isJsonPage });
  }, [enabled]);

  useEffect(() => {
    void refresh();
    if (!enabled) return;
    const onChange = () => void refresh();
    const onUpdated = (_tabId: number, info: { url?: string; status?: string }) => {
      if (info.url || info.status === 'complete') void refresh();
    };
    const added = chrome.permissions?.onAdded as
      chrome.events.Event<(permissions: chrome.permissions.Permissions) => void> | undefined;
    const removed = chrome.permissions?.onRemoved as
      chrome.events.Event<(permissions: chrome.permissions.Permissions) => void> | undefined;
    added?.addListener(onChange);
    removed?.addListener(onChange);
    chrome.tabs?.onActivated?.addListener(onChange);
    chrome.tabs?.onUpdated?.addListener(onUpdated);
    return () => {
      added?.removeListener(onChange);
      removed?.removeListener(onChange);
      chrome.tabs?.onActivated?.removeListener(onChange);
      chrome.tabs?.onUpdated?.removeListener(onUpdated);
    };
  }, [enabled, refresh]);

  const grantCurrentHostPermission = useCallback(async () => {
    if (!missing || granting) return false;
    setGranting(true);
    try {
      const granted = await grantAgentOriginPermission(missing.origin);
      await refresh();
      return granted;
    } finally {
      setGranting(false);
    }
  }, [missing, granting, refresh]);

  return {
    currentHost: missing?.host ?? '',
    isJsonPage: missing?.isJsonPage ?? false,
    needsPermission: missing !== null,
    granting,
    grantCurrentHostPermission,
  };
}

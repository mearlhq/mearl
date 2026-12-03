export interface BrowserTarget {
  browser: string;
  connector?: string;
}

export const GLOBAL_BROWSER_PREFIX = 'mearl:';

export function encodeBrowserTarget(target: BrowserTarget): string {
  const browser = encodeURIComponent(target.browser).replace(/%3A/g, ':');
  return target.connector
    ? `${GLOBAL_BROWSER_PREFIX}remote:${encodeURIComponent(target.connector)}:${browser}`
    : `${GLOBAL_BROWSER_PREFIX}local:${browser}`;
}

export function decodeBrowserTarget(selector: string | undefined): BrowserTarget | undefined {
  if (!selector?.startsWith(GLOBAL_BROWSER_PREFIX)) return undefined;
  try {
    const target = selector.slice(GLOBAL_BROWSER_PREFIX.length);
    if (target.startsWith('local:')) {
      const browser = decodeURIComponent(target.slice('local:'.length));
      return browser ? { browser } : undefined;
    }
    if (target.startsWith('remote:')) {
      const remoteTarget = target.slice('remote:'.length);
      const separator = remoteTarget.indexOf(':');
      if (separator < 0) return undefined;
      const connector = decodeURIComponent(remoteTarget.slice(0, separator));
      const browser = decodeURIComponent(remoteTarget.slice(separator + 1));
      return connector && browser ? { connector, browser } : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

import { toolboxToolUrl } from '../../shared/toolboxTab';

const MONKEY_TOOL_ID = 'plugin:monkey';
const MAX_INSTALL_URL_LENGTH = 512;

export function isUserscriptInstallUrl(rawUrl: string | undefined): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > MAX_INSTALL_URL_LENGTH) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.searchParams.get('mearl_raw') === '1') {
    return false;
  }
  return /\.user\.js$/i.test(parsed.pathname);
}

function hasMonkeyPlugin(toolsResult: unknown): boolean {
  const tools = Array.isArray((toolsResult as { tools?: unknown[] } | null)?.tools)
    ? (toolsResult as { tools: Array<{ id?: string }> }).tools
    : Array.isArray(toolsResult)
      ? (toolsResult as Array<{ id?: string }>)
      : [];
  return tools.some(tool => tool?.id === MONKEY_TOOL_ID);
}

export function createUserscriptUrlInterceptor(
  listTools: () => Promise<unknown>,
  updateTab: (tabId: number, url: string) => Promise<unknown> = (tabId, url) =>
    chrome.tabs.update(tabId, { url }),
) {
  const recentRedirects = new Map<number, { url: string; at: number }>();

  return {
    async maybeIntercept(tabId: number, url: string | undefined): Promise<boolean> {
      if (!isUserscriptInstallUrl(url) || !url) return false;
      const now = Date.now();
      const prev = recentRedirects.get(tabId);
      if (prev && prev.url === url && now - prev.at < 3000) {
        return false;
      }
      let installed = false;
      try {
        installed = hasMonkeyPlugin(await listTools());
      } catch {
        installed = false;
      }
      if (!installed) return false;

      recentRedirects.set(tabId, { url, at: now });
      const target = toolboxToolUrl(MONKEY_TOOL_ID, { 'install-url': url });
      await updateTab(tabId, target);
      return true;
    },
    clearTab(tabId: number): void {
      recentRedirects.delete(tabId);
    },
  };
}

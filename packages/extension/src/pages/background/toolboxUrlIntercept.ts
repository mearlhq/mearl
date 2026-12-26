import {
  normalizeToolboxUrlHandlers,
  type ToolboxPluginTool,
  type ToolboxUrlHandler,
} from '@mearl/browser-core';
import { toolboxToolUrl } from '../../shared/toolboxTab';

const SESSION_STORAGE_KEY = 'toolboxUrlHandlers.v1';
const MAX_INTERCEPT_URL_LENGTH = 512;
const DEDUP_WINDOW_MS = 3_000;
const RATE_LIMIT_WINDOW_MS = 10_000;
const MAX_INTERCEPTS_PER_WINDOW = 2;

export interface CompiledToolboxUrlHandler {
  toolId: string;
  plugin: string;
  pathSuffix: string;
  queryParam: string;
}

export interface SanitizedInterceptUrl {
  normalizedUrl: string;
  pathnameLower: string;
  dedupKey: string;
}

export function sanitizeInterceptUrl(rawUrl: string | undefined): SanitizedInterceptUrl | null {
  if (typeof rawUrl !== 'string' || !rawUrl || rawUrl.length > MAX_INTERCEPT_URL_LENGTH) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.searchParams.get('mearl_raw') === '1') {
    return null;
  }
  // Strip client-side fragments so OAuth/session tokens in #hash are never forwarded.
  parsed.hash = '';
  const normalizedUrl = parsed.href;
  if (normalizedUrl.length > MAX_INTERCEPT_URL_LENGTH) {
    return null;
  }
  return {
    normalizedUrl,
    pathnameLower: parsed.pathname.toLowerCase(),
    dedupKey: `${parsed.origin}${parsed.pathname}`,
  };
}

export function compileToolboxUrlHandlers(
  tools: readonly ToolboxPluginTool[],
): CompiledToolboxUrlHandler[] {
  const compiled: CompiledToolboxUrlHandler[] = [];
  for (const tool of tools) {
    if (!tool || tool.displayMode === 'popup' || !tool.urlHandlers?.length) continue;
    let validated: ToolboxUrlHandler[] | undefined;
    try {
      validated = normalizeToolboxUrlHandlers(tool.urlHandlers);
    } catch {
      continue;
    }
    if (!validated) continue;
    for (const handler of validated) {
      compiled.push({
        toolId: tool.id,
        plugin: tool.plugin,
        pathSuffix: handler.pathSuffix,
        queryParam: handler.queryParam ?? 'url',
      });
    }
  }
  // Prefer longer, more specific suffixes first; break ties by plugin ID (not plugin-controlled order).
  compiled.sort(
    (left, right) =>
      right.pathSuffix.length - left.pathSuffix.length ||
      left.plugin.localeCompare(right.plugin) ||
      left.pathSuffix.localeCompare(right.pathSuffix),
  );
  return compiled;
}

function isCompiledHandler(value: unknown): value is CompiledToolboxUrlHandler {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<CompiledToolboxUrlHandler>;
  if (
    typeof candidate.toolId !== 'string' ||
    typeof candidate.plugin !== 'string' ||
    typeof candidate.pathSuffix !== 'string' ||
    typeof candidate.queryParam !== 'string'
  ) {
    return false;
  }
  try {
    normalizeToolboxUrlHandlers([
      { pathSuffix: candidate.pathSuffix, queryParam: candidate.queryParam },
    ]);
    return true;
  } catch {
    return false;
  }
}

export interface ToolboxUrlHandlerStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void> | void;
}

export interface ToolboxUrlInterceptorOptions {
  updateTab?: (tabId: number, url: string) => Promise<unknown>;
  now?: () => number;
  storage?: ToolboxUrlHandlerStorage | null;
}

export function createToolboxUrlInterceptor(options: ToolboxUrlInterceptorOptions = {}) {
  const updateTab =
    options.updateTab ?? ((tabId: number, url: string) => chrome.tabs.update(tabId, { url }));
  const now = options.now ?? (() => Date.now());
  const resolveStorage = () =>
    options.storage === undefined ? globalThis.chrome?.storage?.session : options.storage;

  let handlers: CompiledToolboxUrlHandler[] = [];
  let hydrated = false;
  let hydrating: Promise<void> | null = null;
  const recentRedirects = new Map<number, { key: string; at: number }>();
  const recentTimestamps = new Map<number, number[]>();

  async function ensureHydrated(): Promise<void> {
    if (hydrated) return;
    if (hydrating) {
      await hydrating;
      return;
    }
    const storage = resolveStorage();
    if (!storage) {
      hydrated = true;
      return;
    }
    hydrating = (async () => {
      try {
        const stored = await storage.get(SESSION_STORAGE_KEY);
        const items = stored?.[SESSION_STORAGE_KEY];
        if (!hydrated && Array.isArray(items)) {
          handlers = items.filter(isCompiledHandler);
        }
      } catch {
        // Ignore session storage errors and wait for the next tool list refresh.
      } finally {
        hydrated = true;
        hydrating = null;
      }
    })();
    await hydrating;
  }

  return {
    updateTools(tools: readonly ToolboxPluginTool[]): void {
      handlers = compileToolboxUrlHandlers(tools);
      hydrated = true;
      const storage = resolveStorage();
      if (storage) {
        void Promise.resolve(storage.set({ [SESSION_STORAGE_KEY]: handlers })).catch(() => {});
      }
    },

    async maybeIntercept(tabId: number, url: string | undefined): Promise<boolean> {
      const sanitized = sanitizeInterceptUrl(url);
      if (!sanitized) return false;
      await ensureHydrated();
      if (handlers.length === 0) return false;

      const match = handlers.find(handler => sanitized.pathnameLower.endsWith(handler.pathSuffix));
      if (!match) return false;

      const timestamp = now();
      const prev = recentRedirects.get(tabId);
      if (prev && prev.key === sanitized.dedupKey && timestamp - prev.at < DEDUP_WINDOW_MS) {
        return false;
      }

      const history = (recentTimestamps.get(tabId) ?? []).filter(
        ts => timestamp - ts < RATE_LIMIT_WINDOW_MS,
      );
      if (history.length >= MAX_INTERCEPTS_PER_WINDOW) {
        recentTimestamps.set(tabId, history);
        return false;
      }
      history.push(timestamp);
      recentTimestamps.set(tabId, history);
      recentRedirects.set(tabId, { key: sanitized.dedupKey, at: timestamp });

      const target = toolboxToolUrl(match.toolId, { [match.queryParam]: sanitized.normalizedUrl });
      await updateTab(tabId, target);
      return true;
    },

    clearTab(tabId: number): void {
      recentRedirects.delete(tabId);
      recentTimestamps.delete(tabId);
    },
  };
}

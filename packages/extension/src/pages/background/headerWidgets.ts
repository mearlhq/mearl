import {
  validateHeaderWidgetBadgeState,
  type HeaderWidgetBadgeState,
  type HeaderWidgetCookieScope,
} from '@mearl/preset/bundles';
import { HEADER_WIDGET_BADGE_CHANGED } from '../../shared/headerWidgets';
import { isAgentDomainAuthorized } from '../../shared/proxyPermissions';
import { prepareBrowserCapabilities } from './browserCapabilities';
import { browserCapabilityRegistry, onBrowserPresetChange } from './browserCapabilityRegistry';
import { isExternalServiceEnabled } from './externalServices';
import { isExtensionUiSender } from './extensionMessageTrust';

const COOKIE_WATCH_STORAGE_KEY = 'header-widget-cookie-watches';
let initialized = false;
let cacheLoaded = false;
let watchCacheLoadPromise: Promise<void> | null = null;
let watchCacheGeneration = 0;
const watchedCookiesByWidget = new Map<string, HeaderWidgetCookieScope[]>();
let watchWriteQueue: Promise<unknown> = Promise.resolve();

function matchesCookieScope(
  cookie: chrome.cookies.Cookie,
  scope: HeaderWidgetCookieScope,
): boolean {
  if (cookie.name !== scope.name) return false;
  const domain = cookie.domain.replace(/^\./, '').toLowerCase();
  const target = scope.domain.replace(/^\./, '').toLowerCase();
  return domain === target || domain.endsWith(`.${target}`);
}

function ensureWatchCacheLoaded(): Promise<void> {
  if (cacheLoaded) return Promise.resolve();
  if (watchCacheLoadPromise) return watchCacheLoadPromise;
  const generation = watchCacheGeneration;
  const load = (async () => {
    try {
      const raw = (await chrome.storage?.session?.get(COOKIE_WATCH_STORAGE_KEY))?.[
        COOKIE_WATCH_STORAGE_KEY
      ];
      if (generation !== watchCacheGeneration) return;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [key, scopes] of Object.entries(raw as Record<string, unknown>)) {
          if (Array.isArray(scopes) && !watchedCookiesByWidget.has(key)) {
            watchedCookiesByWidget.set(key, scopes as HeaderWidgetCookieScope[]);
          }
        }
      }
      cacheLoaded = true;
    } catch {
      /* Session storage may be unavailable in isolated test hosts. */
      if (generation === watchCacheGeneration) cacheLoaded = true;
    }
  })().finally(() => {
    if (watchCacheLoadPromise === load) watchCacheLoadPromise = null;
  });
  watchCacheLoadPromise = load;
  return load;
}

function persistWatchMap(): void {
  const snapshot = Object.fromEntries(watchedCookiesByWidget.entries());
  watchWriteQueue = watchWriteQueue
    .then(async () => {
      if (!chrome.storage?.session) return;
      if (Object.keys(snapshot).length) {
        await chrome.storage.session.set({ [COOKIE_WATCH_STORAGE_KEY]: snapshot });
      } else {
        await chrome.storage.session.remove(COOKIE_WATCH_STORAGE_KEY);
      }
    })
    .catch(() => {});
}

export function initializeHeaderWidgetCookieWatch(): void {
  if (initialized) return;
  initialized = true;
  onBrowserPresetChange(() => {
    watchCacheGeneration++;
    watchCacheLoadPromise = null;
    watchedCookiesByWidget.clear();
    cacheLoaded = true;
    persistWatchMap();
  });
  chrome.cookies?.onChanged?.addListener(({ cookie }) => {
    void (async () => {
      await ensureWatchCacheLoaded();
      if (!watchedCookiesByWidget.size) return;
      const affected: string[] = [];
      for (const [widgetKey, scopes] of watchedCookiesByWidget) {
        if (scopes.some(scope => matchesCookieScope(cookie, scope))) affected.push(widgetKey);
      }
      if (!affected.length) return;
      void chrome.runtime
        .sendMessage({ action: HEADER_WIDGET_BADGE_CHANGED, widgetKeys: affected })
        .catch(() => {});
    })();
  });
}

export async function handleHeaderWidgetBadge(
  input: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<{
  success: boolean;
  data?: { disabled?: boolean; state?: HeaderWidgetBadgeState };
  error?: string;
}> {
  if (!isExtensionUiSender(sender, chrome.runtime.id))
    return { success: false, error: 'Extension UI required' };
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Expected a header widget badge request');
    const { bundleId, revision, widgetId } = input as Record<string, unknown>;
    if (
      typeof bundleId !== 'string' ||
      typeof revision !== 'string' ||
      typeof widgetId !== 'string'
    )
      throw new Error('Expected header widget identity');
    await ensureWatchCacheLoaded();
    const registry = browserCapabilityRegistry();
    const selection = await registry.captureSelection();
    const widget = await registry.headerWidget(bundleId, widgetId, selection);
    if (!widget || widget.revision !== revision) throw new Error('Header widget selection changed');
    if (
      widget.definition.settingRef &&
      !(await isExternalServiceEnabled(widget.definition.settingRef))
    ) {
      watchedCookiesByWidget.delete(widget.key);
      persistWatchMap();
      return { success: true, data: { disabled: true } };
    }
    if (!widget.definition.badge) {
      watchedCookiesByWidget.delete(widget.key);
      persistWatchMap();
      return { success: true, data: { state: {} } };
    }
    const prepared = await prepareBrowserCapabilities(
      [widget.definition.badge.hook],
      { bundleId, bundleRevision: revision },
      selection,
    );
    const handler = prepared[widget.definition.badge.hook];
    if (!handler) throw new Error('Header widget badge handler is unavailable');
    const raw = await handler.invoke({ widgetId });
    const state = validateHeaderWidgetBadgeState(raw ?? {});
    const authorizedScopes: HeaderWidgetCookieScope[] = [];
    for (const scope of state.watchCookies ?? []) {
      const domain = scope.domain.replace(/^\./, '');
      if (domain && (await isAgentDomainAuthorized(domain))) {
        authorizedScopes.push(scope);
      }
    }
    if (authorizedScopes.length) watchedCookiesByWidget.set(widget.key, authorizedScopes);
    else watchedCookiesByWidget.delete(widget.key);
    persistWatchMap();
    return { success: true, data: { state } };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

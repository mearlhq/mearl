import { getExtensionVersion } from './extensionVersion';
declare const __MEARL_BUILD_CHANNEL__: string;

const MEASUREMENT_ID = import.meta.env.VITE_MEARL_ANALYTICS_ID as string | undefined;
const API_SECRET = import.meta.env.VITE_MEARL_ANALYTICS_SECRET as string | undefined;
const ENDPOINT =
  MEASUREMENT_ID && API_SECRET
    ? `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(MEASUREMENT_ID)}&api_secret=${encodeURIComponent(API_SECRET)}`
    : undefined;

const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const MIN_PAGE_ENGAGEMENT_MS = 1_000;
const PAGE_IDLE_TIMEOUT_MS = 60_000;
const MAX_PAGE_ENGAGEMENT_MS = 5 * 60 * 1000;
const MAX_STRING_PARAM_LENGTH = 100;
const MAX_USER_PROPERTY_LENGTH = 36;
const MAX_EVENT_PARAMS = 25;
const CLIENT_ID_SOURCE_EXTENSION = 'extension';
const CLIENT_ID_SOURCE_NATIVE = 'native';
const ANALYTICS_DISABLED_KEY = 'ga_analytics_disabled';
const NATIVE_IDENTITY_SETTLED_KEY = 'ga_native_identity_settled';
const NATIVE_IDENTITY_WAIT_MS = 5_000;
const PAGE_ORIGIN = 'https://mearl-extension.local';
const DEFAULT_PAGE_CONTEXT: Readonly<AnalyticsParams> = Object.freeze({
  page_title: 'background',
  page_location: `${PAGE_ORIGIN}/background`,
});
const CLIENT_ID_PATTERN = /^\d+\.\d+$/;
const EVENT_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const PARAM_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const RESERVED_PARAM_PREFIX = /^(?:ga_|google_|firebase_)/i;

export type AnalyticsParams = Record<string, string | number | boolean>;

interface TrackEventOptions {
  engagementTime?: number;
  includeEngagement?: boolean;
}

interface ExtensionEnvironment {
  os_name?: string;
  arch?: string;
  browser_name?: string;
  browser_major?: string;
  locale?: string;
}

export function resolveBuildChannel(version: string): 'development' | 'beta' | 'production' {
  const configured =
    typeof __MEARL_BUILD_CHANNEL__ !== 'undefined' ? __MEARL_BUILD_CHANNEL__ : 'development';
  if (configured === 'development') return 'development';
  if (version.includes('-')) return 'beta';
  return 'production';
}

export function normalizePlatformOs(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === 'mac' || lower === 'macos' || lower === 'darwin') return 'macos';
  if (lower === 'win' || lower === 'windows' || lower === 'win32') return 'windows';
  if (lower === 'linux') return 'linux';
  if (lower === 'cros' || lower === 'chromeos') return 'chromeos';
  if (lower === 'android') return 'android';
  if (lower === 'openbsd') return 'openbsd';
  return lower || undefined;
}

export function normalizePlatformArch(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === 'x86-64' || lower === 'x64') return 'x64';
  if (lower === 'x86-32' || lower === 'ia32' || lower === 'x86') return 'x86';
  if (lower === 'arm64' || lower === 'aarch64') return 'arm64';
  if (lower === 'arm') return 'arm';
  return lower || undefined;
}

function parseBrowserFromUserAgent(ua: string): { browser_name: string; browser_major?: string } {
  let browser_name = 'Browser';
  if (/Edg\//.test(ua)) browser_name = 'Edge';
  else if (/OPR\//.test(ua)) browser_name = 'Opera';
  else if (/Chrome\//.test(ua)) browser_name = 'Chrome';
  const majorMatch = /Chrome\/(\d+)/.exec(ua);
  return {
    browser_name,
    ...(majorMatch ? { browser_major: majorMatch[1] } : {}),
  };
}

function inferOsFromNavigator(): string | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platformHint = (
    nav.userAgentData?.platform ||
    nav.platform ||
    nav.userAgent ||
    ''
  ).toLowerCase();
  if (platformHint.includes('mac')) return 'macos';
  if (platformHint.includes('win')) return 'windows';
  if (platformHint.includes('cros')) return 'chromeos';
  if (platformHint.includes('android')) return 'android';
  if (platformHint.includes('linux')) return 'linux';
  return undefined;
}

function readChromePlatformInfo(): Promise<{ os?: string; arch?: string } | null> {
  if (typeof chrome?.runtime?.getPlatformInfo !== 'function') return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false;
    const finish = (info?: { os?: string; arch?: string } | null) => {
      if (settled) return;
      settled = true;
      resolve(info ?? null);
    };
    try {
      const maybePromise: unknown = chrome.runtime.getPlatformInfo(info => finish(info));
      if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
        (maybePromise as Promise<{ os?: string; arch?: string }>)
          .then(info => finish(info))
          .catch(() => finish(null));
      }
    } catch {
      finish(null);
    }
  });
}

let environmentPromise: Promise<ExtensionEnvironment> | null = null;

async function loadExtensionEnvironment(): Promise<ExtensionEnvironment> {
  const platform = await readChromePlatformInfo();
  const os_name = normalizePlatformOs(platform?.os) ?? inferOsFromNavigator();
  const arch = normalizePlatformArch(platform?.arch);
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const browser = ua ? parseBrowserFromUserAgent(ua) : {};
  let locale: string | undefined;
  try {
    locale =
      chrome?.i18n?.getUILanguage?.() ||
      (typeof navigator !== 'undefined' ? navigator.language : undefined);
  } catch {
    locale = typeof navigator !== 'undefined' ? navigator.language : undefined;
  }
  const normalizedLocale = locale ? locale.trim().slice(0, 32) : undefined;
  return {
    ...(os_name ? { os_name } : {}),
    ...(arch ? { arch } : {}),
    ...browser,
    ...(normalizedLocale ? { locale: normalizedLocale } : {}),
  };
}

function getExtensionEnvironment(): Promise<ExtensionEnvironment> {
  if (!environmentPromise) {
    environmentPromise = loadExtensionEnvironment().catch(() => ({}));
  }
  return environmentPromise;
}

// --- Client ID (extension id until the native host connects and replaces it) ---

let clientIdCache: string | null = null;
let clientIdRequest: Promise<string> | null = null;
let analyticsDisabledCache: boolean | null = null;
let nativeIdentitySettledCache = false;
let identityListenerInstalled = false;
const nativeIdentityWaiters = new Set<() => void>();

function resolveNativeIdentityWaiters(): void {
  if (nativeIdentityWaiters.size === 0) return;
  const waiters = [...nativeIdentityWaiters];
  nativeIdentityWaiters.clear();
  for (const resolve of waiters) resolve();
}

function isClientId(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_ID_PATTERN.test(value);
}

function createClientId(seed: string = crypto.randomUUID()): string {
  let first = 2166136261;
  let second = 2246822519;
  for (let index = 0; index < seed.length; index++) {
    const code = seed.charCodeAt(index);
    first = Math.imul(first ^ code, 16777619) >>> 0;
    second = Math.imul(second ^ code, 3266489917) >>> 0;
  }
  return `${first || 1}.${second || 1}`;
}

const identityListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  area: string,
): void => {
  if (area === 'session') {
    if (changes[NATIVE_IDENTITY_SETTLED_KEY]?.newValue === true) {
      nativeIdentitySettledCache = true;
      resolveNativeIdentityWaiters();
    }
    return;
  }
  if (area !== 'local') return;
  if (ANALYTICS_DISABLED_KEY in changes) {
    analyticsDisabledCache = changes[ANALYTICS_DISABLED_KEY]?.newValue === true;
    if (analyticsDisabledCache) resolveNativeIdentityWaiters();
  }
  if (changes.ga_client_source?.newValue === CLIENT_ID_SOURCE_EXTENSION) return;
  if (isClientId(changes.ga_client_id?.newValue)) clientIdCache = changes.ga_client_id.newValue;
  if (changes.ga_client_source?.newValue === CLIENT_ID_SOURCE_NATIVE) {
    nativeIdentitySettledCache = true;
    resolveNativeIdentityWaiters();
  }
};

function ensureIdentityListener(): void {
  if (identityListenerInstalled || !chrome.storage.onChanged) return;
  identityListenerInstalled = true;
  chrome.storage.onChanged.addListener(identityListener);
}

export function clearCachedAnalyticsClientId(): void {
  clientIdCache = null;
  clientIdRequest = null;
  analyticsDisabledCache = null;
  nativeIdentitySettledCache = false;
  resolveNativeIdentityWaiters();
  environmentPromise = null;
  fallbackSession = null;
  pageContext = null;
  if (engagementTrackingStarted) {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pagehide', handlePageHide);
    window.removeEventListener('pointerdown', handleUserActivity);
    window.removeEventListener('keydown', handleUserActivity);
    engagementTrackingStarted = false;
  }
  engagementStart = 0;
  lastActivityAt = 0;
  accumulatedEngagement = 0;
  isVisible = false;
  if (identityListenerInstalled) {
    chrome.storage.onChanged?.removeListener?.(identityListener);
    identityListenerInstalled = false;
  }
}

export function markNativeAnalyticsIdentitySettled(): void {
  nativeIdentitySettledCache = true;
  resolveNativeIdentityWaiters();
  const sessionStorage = chrome?.storage?.session;
  if (!sessionStorage?.set) return;
  void Promise.resolve(sessionStorage.set({ [NATIVE_IDENTITY_SETTLED_KEY]: true })).catch(() => {});
}

export async function readStoredAnalyticsClientId(): Promise<string | undefined> {
  if (clientIdCache) return clientIdCache;
  try {
    const stored = await chrome.storage.local.get('ga_client_id');
    if (isClientId(stored.ga_client_id)) return stored.ga_client_id;
  } catch {
    // best-effort
  }
  return undefined;
}

export function setAnalyticsDisabled(disabled: boolean): void {
  ensureIdentityListener();
  analyticsDisabledCache = disabled;
  if (disabled) resolveNativeIdentityWaiters();
  void Promise.resolve(chrome.storage.local.set({ [ANALYTICS_DISABLED_KEY]: disabled })).catch(
    () => {},
  );
}

function isAnalyticsDisabledCached(): boolean {
  return analyticsDisabledCache === true;
}

export function adoptAnalyticsClientId(value: unknown): boolean {
  if (!isClientId(value)) return false;
  ensureIdentityListener();
  clientIdCache = value;
  nativeIdentitySettledCache = true;
  resolveNativeIdentityWaiters();
  void Promise.resolve(
    chrome.storage.local.set({
      ga_client_id: value,
      ga_client_source: CLIENT_ID_SOURCE_NATIVE,
    }),
  )
    .catch(() => {})
    .finally(() => {
      markNativeAnalyticsIdentitySettled();
    });
  return true;
}

export function applyNativeAnalyticsHandshake(handshake: {
  disabled?: unknown;
  clientId?: unknown;
}): void {
  ensureIdentityListener();
  const localPatch: Record<string, unknown> = {};
  if (typeof handshake.disabled === 'boolean') {
    analyticsDisabledCache = handshake.disabled;
    localPatch[ANALYTICS_DISABLED_KEY] = handshake.disabled;
  }
  if (isClientId(handshake.clientId)) {
    clientIdCache = handshake.clientId;
    localPatch.ga_client_id = handshake.clientId;
    localPatch.ga_client_source = CLIENT_ID_SOURCE_NATIVE;
  }
  nativeIdentitySettledCache = true;
  resolveNativeIdentityWaiters();

  if (Object.keys(localPatch).length === 0) {
    markNativeAnalyticsIdentitySettled();
    return;
  }
  void Promise.resolve(chrome.storage.local.set(localPatch))
    .catch(() => {})
    .finally(() => {
      markNativeAnalyticsIdentitySettled();
    });
}

async function waitForNativeIdentity(): Promise<void> {
  if (nativeIdentitySettledCache || isAnalyticsDisabledCached()) return;
  const sessionStorage = chrome?.storage?.session;
  if (!sessionStorage?.get) {
    nativeIdentitySettledCache = true;
    return;
  }
  try {
    const sessionData = await sessionStorage.get(NATIVE_IDENTITY_SETTLED_KEY);
    if (sessionData?.[NATIVE_IDENTITY_SETTLED_KEY] === true) {
      nativeIdentitySettledCache = true;
      return;
    }
  } catch {
    nativeIdentitySettledCache = true;
    return;
  }
  if (nativeIdentitySettledCache || isAnalyticsDisabledCached()) return;
  ensureIdentityListener();
  await new Promise<void>(resolve => {
    let finished = false;
    const finish = (timedOut = false) => {
      if (finished) return;
      finished = true;
      if (timedOut) nativeIdentitySettledCache = true;
      clearTimeout(timer);
      nativeIdentityWaiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(() => finish(true), NATIVE_IDENTITY_WAIT_MS);
    nativeIdentityWaiters.add(finish);
  });
}

async function readLocalIdentity(): Promise<Record<string, unknown>> {
  return chrome.storage.local.get(['ga_client_id', 'ga_client_source', ANALYTICS_DISABLED_KEY]);
}

async function loadOrCreateClientId(): Promise<string> {
  let stored = await readLocalIdentity();
  if (analyticsDisabledCache === null) {
    analyticsDisabledCache = stored[ANALYTICS_DISABLED_KEY] === true;
  }
  if (analyticsDisabledCache) return '';
  if (stored.ga_client_source === CLIENT_ID_SOURCE_NATIVE && isClientId(stored.ga_client_id)) {
    clientIdCache = stored.ga_client_id;
    nativeIdentitySettledCache = true;
    return stored.ga_client_id;
  }
  if (!nativeIdentitySettledCache) {
    await waitForNativeIdentity();
    if (isAnalyticsDisabledCached()) return '';
    if (clientIdCache && nativeIdentitySettledCache) return clientIdCache;
    stored = await readLocalIdentity();
    if (stored[ANALYTICS_DISABLED_KEY] === true) {
      analyticsDisabledCache = true;
      return '';
    }
    if (stored.ga_client_source === CLIENT_ID_SOURCE_NATIVE && isClientId(stored.ga_client_id)) {
      clientIdCache = stored.ga_client_id;
      nativeIdentitySettledCache = true;
      return stored.ga_client_id;
    }
  }
  if (clientIdCache) return clientIdCache;
  if (isClientId(stored.ga_client_id)) {
    clientIdCache = stored.ga_client_id;
    return stored.ga_client_id;
  }
  const id = createClientId(
    typeof stored.ga_client_id === 'string' ? stored.ga_client_id : undefined,
  );
  clientIdCache = id;
  await chrome.storage.local.set({
    ga_client_id: id,
    ga_client_source: CLIENT_ID_SOURCE_EXTENSION,
  });
  if (clientIdCache && clientIdCache !== id) {
    await chrome.storage.local.set({
      ga_client_id: clientIdCache,
      ga_client_source: CLIENT_ID_SOURCE_NATIVE,
    });
  }
  return clientIdCache ?? id;
}

export function getAnalyticsClientId(): Promise<string> {
  ensureIdentityListener();
  if (clientIdCache && analyticsDisabledCache !== null) return Promise.resolve(clientIdCache);
  if (!clientIdRequest) {
    clientIdRequest = loadOrCreateClientId().finally(() => {
      clientIdRequest = null;
    });
  }
  return clientIdRequest;
}

// --- Session management (shared across pages, 30min inactivity timeout) ---

interface StoredSession {
  id: string;
  timestamp: number;
}

let fallbackSession: { id: number; timestamp: number } | null = null;

function sessionIdFromStored(id: string): number | null {
  if (!/^\d+$/.test(id)) return null;
  const value = Number(id);
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return value > 1e12 ? Math.floor(value / 1000) : value;
}

function getOrCreateFallbackSession(now: number): number {
  if (fallbackSession && now - fallbackSession.timestamp < SESSION_TIMEOUT_MS) {
    fallbackSession.timestamp = now;
    return fallbackSession.id;
  }
  const id = Math.floor(now / 1000);
  fallbackSession = { id, timestamp: now };
  return id;
}

async function getOrCreateSession(): Promise<number> {
  const now = Date.now();
  const sessionStorage = chrome?.storage?.session;
  if (!sessionStorage?.get || !sessionStorage?.set) {
    return getOrCreateFallbackSession(now);
  }
  try {
    const { ga_session } = await sessionStorage.get('ga_session');
    if (ga_session) {
      const data = ga_session as StoredSession;
      const id = typeof data.id === 'string' ? sessionIdFromStored(data.id) : null;
      if (id && now - data.timestamp < SESSION_TIMEOUT_MS) {
        await sessionStorage.set({ ga_session: { id: String(id), timestamp: now } });
        return id;
      }
    }

    const id = Math.floor(now / 1000);
    await sessionStorage.set({ ga_session: { id: String(id), timestamp: now } });
    return id;
  } catch {
    return getOrCreateFallbackSession(now);
  }
}

// --- Engagement time tracking (visibility & activity-based, per page) ---

let engagementStart = 0;
let lastActivityAt = 0;
let accumulatedEngagement = 0;
let isVisible = false;
let engagementTrackingStarted = false;
let pageContext: AnalyticsParams | null = null;

function accumulateActiveEngagement(now: number) {
  if (!isVisible) return;
  const activeEnd = Math.min(now, lastActivityAt + PAGE_IDLE_TIMEOUT_MS);
  if (activeEnd > engagementStart) {
    accumulatedEngagement += activeEnd - engagementStart;
  }
}

function pauseEngagementTimer() {
  accumulateActiveEngagement(Date.now());
  isVisible = false;
}

function resumeEngagementTimer() {
  const now = Date.now();
  engagementStart = now;
  lastActivityAt = now;
  isVisible = true;
}

const handleUserActivity = () => {
  const now = Date.now();
  if (isVisible) {
    accumulateActiveEngagement(now);
    engagementStart = now;
  }
  lastActivityAt = now;
};

const handleVisibilityChange = () => {
  if (document.visibilityState === 'visible') {
    resumeEngagementTimer();
  } else {
    pauseEngagementTimer();
    flushPageEngagement();
  }
};

const handlePageHide = () => {
  pauseEngagementTimer();
  flushPageEngagement();
};

function startEngagementTimer(page: string) {
  pageContext = {
    page_title: page,
    page_location: `${PAGE_ORIGIN}/${encodeURIComponent(page)}`,
  };
  if (engagementTrackingStarted) return;

  const now = Date.now();
  engagementTrackingStarted = true;
  engagementStart = now;
  lastActivityAt = now;
  isVisible = document.visibilityState === 'visible';

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('pointerdown', handleUserActivity, { passive: true });
  window.addEventListener('keydown', handleUserActivity, { passive: true });
}

function consumeEngagementTime(): number {
  if (!engagementTrackingStarted) return 0;

  const now = Date.now();
  accumulateActiveEngagement(now);
  const total = Math.min(Math.max(accumulatedEngagement, 0), MAX_PAGE_ENGAGEMENT_MS);
  accumulatedEngagement = 0;
  engagementStart = now;
  lastActivityAt = now;
  return total;
}

function flushPageEngagement() {
  const engagementTime = consumeEngagementTime();
  if (engagementTime < MIN_PAGE_ENGAGEMENT_MS) return;
  void trackEvent('page_engagement', undefined, {
    engagementTime,
    includeEngagement: false,
  });
}

// --- Event sending ---

function sanitizeEventParams(
  params: unknown,
  maxParams: number,
  reservedKeys: ReadonlySet<string>,
): AnalyticsParams {
  if (!params || typeof params !== 'object' || Array.isArray(params) || maxParams <= 0) return {};
  const sanitized: AnalyticsParams = {};
  let count = 0;
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (count >= maxParams) break;
    if (reservedKeys.has(key) || !PARAM_KEY_PATTERN.test(key) || RESERVED_PARAM_PREFIX.test(key)) {
      continue;
    }
    if (typeof value === 'string') {
      sanitized[key] = value.slice(0, MAX_STRING_PARAM_LENGTH);
      count++;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        sanitized[key] = value;
        count++;
      }
    } else if (typeof value === 'boolean') {
      sanitized[key] = value;
      count++;
    }
  }
  return sanitized;
}

function buildUserProperties(
  version: string,
  env: ExtensionEnvironment,
): Record<string, { value: string }> {
  const properties: Record<string, { value: string }> = {
    extension_version: { value: version.slice(0, MAX_USER_PROPERTY_LENGTH) },
  };
  for (const key of ['os_name', 'arch', 'browser_name', 'browser_major', 'locale'] as const) {
    const value = env[key];
    if (value) properties[key] = { value: value.slice(0, MAX_USER_PROPERTY_LENGTH) };
  }
  return properties;
}

export async function trackEvent(
  name: string,
  params?: Record<string, unknown>,
  options: TrackEventOptions = {},
) {
  if (!ENDPOINT || !EVENT_NAME_PATTERN.test(name) || isAnalyticsDisabledCached()) return;
  try {
    const rawEngagement =
      options.engagementTime ?? (options.includeEngagement === false ? 0 : consumeEngagementTime());
    const engagementTime =
      rawEngagement > 0
        ? Math.max(1, Math.round(rawEngagement))
        : options.includeEngagement === false
          ? 0
          : 1;

    const [clientId, sessionId, env] = await Promise.all([
      getAnalyticsClientId(),
      getOrCreateSession(),
      getExtensionEnvironment(),
    ]);
    if (isAnalyticsDisabledCached() || !clientId) return;

    const version = getExtensionVersion();
    const fixedParams: AnalyticsParams = {
      ...(pageContext ?? DEFAULT_PAGE_CONTEXT),
      session_id: sessionId,
      mearl_version: version,
      runtime: 'extension',
      build_channel: resolveBuildChannel(version),
      ...(env.browser_name ? { browser_name: env.browser_name } : {}),
      ...(engagementTime > 0 ? { engagement_time_msec: engagementTime } : {}),
    };
    const fixedKeys = new Set(Object.keys(fixedParams));
    const eventParams: AnalyticsParams = {
      ...sanitizeEventParams(params, Math.max(0, MAX_EVENT_PARAMS - fixedKeys.size), fixedKeys),
      ...fixedParams,
    };

    const payload = {
      client_id: clientId,
      user_properties: buildUserProperties(version, env),
      events: [{ name, params: eventParams }],
    };

    await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    });
  } catch {
    // Analytics is best-effort and must never affect product behavior.
  }
}

// --- Page initialization (replaces gtag.js auto page_view) ---

export function initAnalytics(page: string) {
  startEngagementTimer(page);
  return trackEvent('page_view', undefined, { engagementTime: 1, includeEngagement: false });
}

export function sanitizeAnalyticsText(value: string, maxLength: number): string {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/\b(Bearer\s+)[A-Z0-9._~+/=-]+/gi, '$1[redacted]')
    .replace(
      /((?:access[_-]?token|token|authorization|cookie|password|passwd|secret|api[_-]?key)["']?\s*[:=]\s*["']?)[^"',;\s}&]+/gi,
      '$1[redacted]',
    )
    .replace(/([?&][^=\s&]+)=([^&#\s]+)/g, '$1=[redacted]')
    .replace(/(https?:\/\/[^\s#]+)#[^\s)]*/g, '$1#[redacted]')
    .replace(/\/Users\/[^/\s]+/g, '/Users/[user]')
    .replace(/C:\\Users\\[^\\\s]+/gi, 'C:\\Users\\[user]')
    .slice(0, maxLength);
}

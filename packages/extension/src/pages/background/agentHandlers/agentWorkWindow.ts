import { t } from '../../../shared/i18n';

type WindowMode = 'normal' | 'incognito';
type DedicatedWindowMap = Partial<Record<WindowMode, number>>;

interface HandoffNotificationTarget {
  windowId: number;
  tabId: number;
}

const DEDICATED_WINDOW_STORAGE_KEY = 'agentDedicatedWorkWindows';
const HANDOFF_NOTIFICATION_STORAGE_KEY = 'agentHandoffNotifications';
const HANDOFF_NOTIFICATION_PREFIX = 'mearl-handoff:';

let fallbackWindows: DedicatedWindowMap = {};
let windowQueue: Promise<void> = Promise.resolve();

let fallbackNotifications: Record<string, HandoffNotificationTarget> = {};
let notificationQueue: Promise<void> = Promise.resolve();

const onNotificationClicked = (notificationId: string) => {
  void handleDedicatedWindowNotificationClick(notificationId);
};

function windowMode(incognito: boolean): WindowMode {
  return incognito ? 'incognito' : 'normal';
}

async function readDedicatedWindows(): Promise<DedicatedWindowMap> {
  if (!chrome.storage?.session) return { ...fallbackWindows };
  const stored = await chrome.storage.session.get(DEDICATED_WINDOW_STORAGE_KEY);
  const value = stored?.[DEDICATED_WINDOW_STORAGE_KEY];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fallbackWindows = {};
    return {};
  }
  const next: DedicatedWindowMap = {};
  for (const mode of ['normal', 'incognito'] as const) {
    const id = (value as Record<string, unknown>)[mode];
    if (typeof id === 'number' && Number.isInteger(id)) next[mode] = id;
  }
  fallbackWindows = { ...next };
  return next;
}

async function writeDedicatedWindows(windows: DedicatedWindowMap): Promise<void> {
  fallbackWindows = { ...windows };
  if (chrome.storage?.session) {
    await chrome.storage.session.set({ [DEDICATED_WINDOW_STORAGE_KEY]: windows });
  }
}

function enqueueWindowOp<T>(operation: () => Promise<T>): Promise<T> {
  const run = windowQueue.catch(() => {}).then(operation);
  windowQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function isValidDedicatedWindow(windowId: number, incognito: boolean): Promise<boolean> {
  try {
    const win = await chrome.windows.get(windowId);
    return win.type === 'normal' && Boolean(win.incognito) === incognito;
  } catch {
    return false;
  }
}

async function removeDedicatedWindowId(windowId: number): Promise<void> {
  const windows = await readDedicatedWindows();
  let changed = false;
  for (const mode of ['normal', 'incognito'] as const) {
    if (windows[mode] === windowId) {
      delete windows[mode];
      changed = true;
    }
  }
  if (changed) await writeDedicatedWindows(windows);
}

export async function isAgentDedicatedWindowEnabled(): Promise<boolean> {
  try {
    const stored = await chrome.storage?.sync?.get('agentDedicatedWindow');
    return Boolean(stored?.agentDedicatedWindow);
  } catch {
    return false;
  }
}

export async function getDedicatedWorkWindowId(incognito = false): Promise<number | undefined> {
  await windowQueue.catch(() => {});
  const mode = windowMode(incognito);
  const windows = await readDedicatedWindows();
  const windowId = windows[mode];
  if (windowId === undefined) return undefined;
  if (await isValidDedicatedWindow(windowId, incognito)) return windowId;
  await enqueueWindowOp(() => removeDedicatedWindowId(windowId));
  return undefined;
}

export interface OpenTabInDedicatedWindowOptions {
  url: string;
  active: boolean;
  incognito?: boolean;
  focused: boolean;
  openerTab?: chrome.tabs.Tab;
}

async function createDedicatedWindowAndTab(
  options: OpenTabInDedicatedWindowOptions,
): Promise<chrome.tabs.Tab> {
  const incognito = Boolean(options.incognito);
  const win = await chrome.windows.create({
    url: options.url,
    type: 'normal',
    focused: options.focused,
    incognito,
  });
  if (typeof win?.id !== 'number') {
    throw new Error('Failed to create dedicated Mearl browser window');
  }
  const windowId = win.id;
  const windows = await readDedicatedWindows();
  windows[windowMode(incognito)] = windowId;
  await writeDedicatedWindows(windows);

  let tab = win.tabs?.[0];
  if (tab?.id === undefined) {
    const queried = await chrome.tabs.query({ windowId });
    tab = queried[0];
  }
  if (tab?.id === undefined) {
    tab = await chrome.tabs.create({ url: options.url, active: options.active, windowId });
  }
  return tab;
}

/**
 * Open a tab inside Mearl's dedicated work window, creating the window on demand.
 * Serialized through windowQueue so concurrent tab_open calls share one window and
 * stale window IDs transparently fall back to creating a fresh window.
 */
export function openTabInDedicatedWindow(
  options: OpenTabInDedicatedWindowOptions,
): Promise<chrome.tabs.Tab> {
  return enqueueWindowOp(async () => {
    const incognito = Boolean(options.incognito);
    const mode = windowMode(incognito);
    const windows = await readDedicatedWindows();
    const existingId = windows[mode];

    if (existingId !== undefined) {
      if (await isValidDedicatedWindow(existingId, incognito)) {
        try {
          return await chrome.tabs.create({
            url: options.url,
            active: options.active,
            windowId: existingId,
            ...(options.openerTab && options.openerTab.windowId === existingId
              ? { openerTabId: options.openerTab.id }
              : {}),
          });
        } catch {
          // The window may have closed between validation and tab creation; fall through to recreate.
        }
      }
      delete windows[mode];
      await writeDedicatedWindows(windows);
    }

    return createDedicatedWindowAndTab(options);
  });
}

export function cleanupDedicatedWorkWindow(windowId: number): Promise<void> {
  return Promise.all([
    enqueueWindowOp(() => removeDedicatedWindowId(windowId)),
    clearDedicatedWindowHandoffNotificationByWindow(windowId),
  ]).then(() => undefined);
}

// ─── Handoff system notifications ────────────────────────────────────────────

function enqueueNotificationOp<T>(operation: () => Promise<T>): Promise<T> {
  const run = notificationQueue.catch(() => {}).then(operation);
  notificationQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function registerDedicatedWindowNotificationListener(): void {
  const onClicked = chrome.notifications?.onClicked;
  if (!onClicked?.addListener) return;
  if (onClicked.hasListener?.(onNotificationClicked)) return;
  onClicked.addListener(onNotificationClicked);
}

async function readHandoffNotifications(): Promise<Record<string, HandoffNotificationTarget>> {
  if (!chrome.storage?.session) return { ...fallbackNotifications };
  const stored = await chrome.storage.session.get(HANDOFF_NOTIFICATION_STORAGE_KEY);
  const value = stored?.[HANDOFF_NOTIFICATION_STORAGE_KEY];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fallbackNotifications = {};
    return {};
  }
  fallbackNotifications = { ...(value as Record<string, HandoffNotificationTarget>) };
  return { ...fallbackNotifications };
}

async function writeHandoffNotifications(
  entries: Record<string, HandoffNotificationTarget>,
): Promise<void> {
  fallbackNotifications = { ...entries };
  if (chrome.storage?.session) {
    await chrome.storage.session.set({ [HANDOFF_NOTIFICATION_STORAGE_KEY]: entries });
  }
}

async function hasNotificationPermission(): Promise<boolean> {
  if (!chrome.notifications?.create) return false;
  if (!chrome.permissions?.contains) return true;
  try {
    return await chrome.permissions.contains({ permissions: ['notifications'] });
  } catch {
    return false;
  }
}

function formatHandoffTargetLabel(tab: chrome.tabs.Tab): string {
  const title = tab.title?.trim();
  if (title) return title;
  if (tab.url) {
    try {
      return new URL(tab.url).host || tab.url;
    } catch {
      return tab.url;
    }
  }
  return 'Mearl';
}

function clearChromeNotification(notificationId: string): Promise<void> {
  if (!chrome.notifications?.clear) return Promise.resolve();
  return new Promise<void>(resolve => chrome.notifications.clear(notificationId, () => resolve()));
}

export function notifyDedicatedWindowHandoff(tabIds: number[]): Promise<void> {
  if (tabIds.length === 0) return Promise.resolve();
  return enqueueNotificationOp(async () => {
    if (!(await hasNotificationPermission())) return;
    registerDedicatedWindowNotificationListener();
    try {
      for (const tabId of tabIds) {
        const tab = await chrome.tabs.get(tabId).catch(() => undefined);
        if (tab?.id === undefined) continue;
        const dedicatedId = await getDedicatedWorkWindowId(Boolean(tab.incognito));
        if (dedicatedId === undefined || tab.windowId !== dedicatedId) continue;

        const win = await chrome.windows.get(dedicatedId).catch(() => undefined);
        if (!win || win.focused) continue;

        const notificationId = `${HANDOFF_NOTIFICATION_PREFIX}${dedicatedId}`;
        const label = formatHandoffTargetLabel(tab);
        await clearChromeNotification(notificationId);
        await new Promise<void>(resolve => {
          chrome.notifications.create(
            notificationId,
            {
              type: 'basic',
              iconUrl: chrome.runtime.getURL('icons/icon-128x128.png'),
              title: t('agentHandoffNotificationTitle'),
              message: t('agentHandoffNotificationMessage', label),
            },
            () => resolve(),
          );
        });
        const entries = await readHandoffNotifications();
        entries[notificationId] = { windowId: dedicatedId, tabId: tab.id };
        await writeHandoffNotifications(entries);
        return;
      }
    } catch (error) {
      console.warn('[AgentBridge] Failed to display handoff notification:', error);
    }
  });
}

export async function handleDedicatedWindowNotificationClick(
  notificationId: string,
): Promise<void> {
  if (!notificationId.startsWith(HANDOFF_NOTIFICATION_PREFIX)) return;
  const target = await enqueueNotificationOp(async () => {
    const entries = await readHandoffNotifications();
    const found = entries[notificationId];
    if (found) {
      delete entries[notificationId];
      await writeHandoffNotifications(entries);
    }
    await clearChromeNotification(notificationId);
    return found;
  });
  if (!target) return;
  try {
    const win = await chrome.windows.get(target.windowId);
    await chrome.windows.update(target.windowId, {
      focused: true,
      ...(win.state === 'minimized' ? { state: 'normal' } : {}),
    });
    await chrome.tabs.update(target.tabId, { active: true }).catch(() => {});
  } catch {
    // The dedicated window or tab may have been closed before the user clicked the notification.
  }
}

export function clearDedicatedWindowHandoffNotifications(tabIds?: number[]): Promise<void> {
  return enqueueNotificationOp(async () => {
    const entries = await readHandoffNotifications();
    const ids = Object.keys(entries);
    if (ids.length === 0) return;
    const filterSet = tabIds ? new Set(tabIds) : undefined;
    let changed = false;
    for (const id of ids) {
      if (!filterSet || filterSet.has(entries[id].tabId)) {
        delete entries[id];
        changed = true;
        await clearChromeNotification(id);
      }
    }
    if (changed) await writeHandoffNotifications(entries);
  });
}

function clearDedicatedWindowHandoffNotificationByWindow(windowId: number): Promise<void> {
  return enqueueNotificationOp(async () => {
    const notificationId = `${HANDOFF_NOTIFICATION_PREFIX}${windowId}`;
    const entries = await readHandoffNotifications();
    if (!(notificationId in entries)) return;
    delete entries[notificationId];
    await writeHandoffNotifications(entries);
    await clearChromeNotification(notificationId);
  });
}

type WindowMode = 'normal' | 'incognito';
type DedicatedWindowMap = Partial<Record<WindowMode, number>>;

const DEDICATED_WINDOW_STORAGE_KEY = 'agentDedicatedWorkWindows';

let fallbackWindows: DedicatedWindowMap = {};
let windowQueue: Promise<void> = Promise.resolve();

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
  return enqueueWindowOp(() => removeDedicatedWindowId(windowId));
}

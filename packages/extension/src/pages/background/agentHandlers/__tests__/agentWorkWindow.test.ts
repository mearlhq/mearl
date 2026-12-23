import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupDedicatedWorkWindow,
  clearDedicatedWindowHandoffNotifications,
  getDedicatedWorkWindowId,
  handleDedicatedWindowNotificationClick,
  isAgentDedicatedWindowEnabled,
  notifyDedicatedWindowHandoff,
  openTabInDedicatedWindow,
  registerDedicatedWindowNotificationListener,
} from '../agentWorkWindow';

describe('agentWorkWindow', () => {
  let sessionStore: Record<string, unknown>;
  let windows: Map<number, chrome.windows.Window>;
  let tabs: Map<number, chrome.tabs.Tab>;
  let nextWindowId: number;
  let nextTabId: number;
  let hasPermissionsMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sessionStore = {};
    windows = new Map();
    tabs = new Map();
    nextWindowId = 200;
    nextTabId = 500;

    chrome.storage = {
      sync: {
        get: vi.fn(async () => ({ agentDedicatedWindow: true })),
      },
      session: {
        get: vi.fn(async (key: string) => ({ [key]: sessionStore[key] })),
        set: vi.fn(async (values: Record<string, unknown>) => {
          Object.assign(sessionStore, values);
        }),
      },
    } as any;

    chrome.windows = {
      get: vi.fn(async (id: number) => {
        const win = windows.get(id);
        if (!win) throw new Error(`No window with id: ${id}`);
        return { ...win };
      }),
      create: vi.fn(async (options?: chrome.windows.CreateData) => {
        const id = nextWindowId++;
        const tabId = nextTabId++;
        const tab = {
          id,
          windowId: id,
          url: typeof options?.url === 'string' ? options.url : 'about:blank',
          active: true,
          incognito: Boolean(options?.incognito),
        } as chrome.tabs.Tab;
        tab.id = tabId;
        tabs.set(tabId, tab);
        const win = {
          id,
          type: 'normal',
          focused: Boolean(options?.focused),
          incognito: Boolean(options?.incognito),
          state: 'normal',
          tabs: [tab],
        } as chrome.windows.Window;
        windows.set(id, win);
        return win;
      }),
      update: vi.fn(async (id: number, update: chrome.windows.UpdateInfo) => {
        const win = windows.get(id);
        if (!win) throw new Error(`No window with id: ${id}`);
        Object.assign(win, update);
        return { ...win };
      }),
    } as any;

    chrome.tabs = {
      get: vi.fn(async (id: number) => {
        const tab = tabs.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        return { ...tab };
      }),
      query: vi.fn(async ({ windowId }: { windowId?: number }) =>
        [...tabs.values()].filter(tab => windowId === undefined || tab.windowId === windowId),
      ),
      create: vi.fn(async (options: chrome.tabs.CreateProperties) => {
        if (options.windowId !== undefined && !windows.has(options.windowId)) {
          throw new Error(`No window with id: ${options.windowId}`);
        }
        const tabId = nextTabId++;
        const tab = {
          id: tabId,
          windowId: options.windowId ?? 1,
          url: options.url ?? 'about:blank',
          active: Boolean(options.active),
          incognito: Boolean(windows.get(options.windowId ?? 1)?.incognito),
        } as chrome.tabs.Tab;
        tabs.set(tabId, tab);
        return tab;
      }),
      update: vi.fn(async (id: number, update: chrome.tabs.UpdateProperties) => {
        const tab = tabs.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        Object.assign(tab, update);
        return { ...tab };
      }),
    } as any;

    hasPermissionsMock = vi.fn(async () => true);
    chrome.permissions = {
      contains: hasPermissionsMock,
    } as any;

    chrome.notifications = {
      create: vi.fn((_id, _options, callback) => callback?.(_id)),
      clear: vi.fn((_id, callback) => callback?.(true)),
    } as any;

    chrome.runtime = {
      ...chrome.runtime,
      getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
    } as any;
  });

  it('defaults dedicated window setting off when unset', async () => {
    vi.mocked(chrome.storage.sync.get).mockResolvedValueOnce({} as any);
    expect(await isAgentDedicatedWindowEnabled()).toBe(false);
    expect(await isAgentDedicatedWindowEnabled()).toBe(true);
  });

  it('creates one window for concurrent tab opens and reuses the initial blank tab', async () => {
    const [first, second] = await Promise.all([
      openTabInDedicatedWindow({ url: 'about:blank', active: false, focused: false }),
      openTabInDedicatedWindow({ url: 'about:blank', active: false, focused: false }),
    ]);

    expect(chrome.windows.create).toHaveBeenCalledTimes(1);
    expect(chrome.tabs.create).toHaveBeenCalledTimes(1);
    expect(first.windowId).toBe(second.windowId);
    expect(first.id).not.toBe(second.id);
    expect(await getDedicatedWorkWindowId(false)).toBe(first.windowId);
  });

  it('falls back to querying window tabs when windows.create omits tabs', async () => {
    vi.mocked(chrome.windows.create).mockImplementationOnce(async () => {
      const id = nextWindowId++;
      const tabId = nextTabId++;
      const tab = { id: tabId, windowId: id, url: 'about:blank', active: true } as chrome.tabs.Tab;
      tabs.set(tabId, tab);
      const win = { id, type: 'normal', focused: false, incognito: false } as chrome.windows.Window;
      windows.set(id, win);
      return win;
    });

    const tab = await openTabInDedicatedWindow({
      url: 'about:blank',
      active: false,
      focused: false,
    });

    expect(tab.windowId).toBe(200);
    expect(chrome.tabs.query).toHaveBeenCalledWith({ windowId: 200 });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('recreates the dedicated window if it disappears between validation and tabs.create', async () => {
    const first = await openTabInDedicatedWindow({
      url: 'about:blank',
      active: false,
      focused: false,
    });
    vi.mocked(chrome.tabs.create).mockImplementationOnce(async () => {
      windows.delete(first.windowId);
      throw new Error(`No window with id: ${first.windowId}`);
    });

    const second = await openTabInDedicatedWindow({
      url: 'about:blank',
      active: false,
      focused: false,
    });

    expect(second.windowId).not.toBe(first.windowId);
    expect(chrome.windows.create).toHaveBeenCalledTimes(2);
    expect(await getDedicatedWorkWindowId(false)).toBe(second.windowId);
  });

  it('separates normal and incognito dedicated windows and cleans up only matching IDs', async () => {
    const normalTab = await openTabInDedicatedWindow({
      url: 'about:blank',
      active: false,
      focused: false,
      incognito: false,
    });
    const incognitoTab = await openTabInDedicatedWindow({
      url: 'about:blank',
      active: false,
      focused: false,
      incognito: true,
    });

    expect(normalTab.windowId).not.toBe(incognitoTab.windowId);
    await cleanupDedicatedWorkWindow(normalTab.windowId);

    expect(await getDedicatedWorkWindowId(false)).toBeUndefined();
    expect(await getDedicatedWorkWindowId(true)).toBe(incognitoTab.windowId);
  });

  it('shows a handoff notification for unfocused dedicated windows and focuses on click', async () => {
    const tab = await openTabInDedicatedWindow({
      url: 'https://example.test/login',
      active: false,
      focused: false,
    });
    tabs.get(tab.id!)!.title = 'Sign in';
    windows.get(tab.windowId)!.state = 'minimized';

    await notifyDedicatedWindowHandoff([tab.id!]);

    expect(chrome.notifications.create).toHaveBeenCalledWith(
      `mearl-handoff:${tab.windowId}`,
      expect.objectContaining({
        type: 'basic',
        title: 'agentHandoffNotificationTitle',
      }),
      expect.any(Function),
    );

    await handleDedicatedWindowNotificationClick(`mearl-handoff:${tab.windowId}`);

    expect(chrome.windows.update).toHaveBeenCalledWith(tab.windowId, {
      focused: true,
      state: 'normal',
    });
    expect(chrome.tabs.update).toHaveBeenCalledWith(tab.id!, { active: true });
    expect(chrome.notifications.clear).toHaveBeenCalledWith(
      `mearl-handoff:${tab.windowId}`,
      expect.any(Function),
    );
  });

  it('skips handoff notifications when the dedicated window is focused or permission is absent', async () => {
    const tab = await openTabInDedicatedWindow({
      url: 'https://example.test/login',
      active: true,
      focused: true,
    });

    await notifyDedicatedWindowHandoff([tab.id!]);
    expect(chrome.notifications.create).not.toHaveBeenCalled();

    windows.get(tab.windowId)!.focused = false;
    hasPermissionsMock.mockResolvedValueOnce(false);
    await notifyDedicatedWindowHandoff([tab.id!]);
    expect(chrome.notifications.create).not.toHaveBeenCalled();
  });

  it('clears pending handoff notifications on cleanup', async () => {
    const tab = await openTabInDedicatedWindow({
      url: 'https://example.test/login',
      active: false,
      focused: false,
    });
    await notifyDedicatedWindowHandoff([tab.id!]);
    await clearDedicatedWindowHandoffNotifications([tab.id!]);

    expect(chrome.notifications.clear).toHaveBeenCalledWith(
      `mearl-handoff:${tab.windowId}`,
      expect.any(Function),
    );
  });

  it('clears pending handoff notifications when the dedicated window closes and registers click listener idempotently', async () => {
    const listeners = new Set<(id: string) => void>();
    chrome.notifications = {
      ...chrome.notifications,
      onClicked: {
        addListener: vi.fn(fn => listeners.add(fn)),
        hasListener: vi.fn(fn => listeners.has(fn)),
      },
    } as any;

    registerDedicatedWindowNotificationListener();
    registerDedicatedWindowNotificationListener();
    expect(chrome.notifications.onClicked.addListener).toHaveBeenCalledTimes(1);

    const tab = await openTabInDedicatedWindow({
      url: 'https://example.test/login',
      active: false,
      focused: false,
    });
    await notifyDedicatedWindowHandoff([tab.id!]);
    vi.mocked(chrome.notifications.clear).mockClear();

    await cleanupDedicatedWorkWindow(tab.windowId);

    expect(chrome.notifications.clear).toHaveBeenCalledWith(
      `mearl-handoff:${tab.windowId}`,
      expect.any(Function),
    );
    expect(await getDedicatedWorkWindowId(false)).toBeUndefined();
  });
});

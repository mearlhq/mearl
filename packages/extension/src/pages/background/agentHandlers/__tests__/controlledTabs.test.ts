import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  cleanupControlledTab,
  getControlledWindowId,
  listControlledTabIds,
  markTabControlled,
  releaseControlledTab,
} from '../controlledTabs';

describe('controlled tab registry', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // 清空上一个用例遗留的登记（storage.session 缺失时走内存兜底）
    for (const tabId of await listControlledTabIds()) {
      cleanupControlledTab(tabId);
    }

    chrome.tabs = {
      get: vi.fn().mockImplementation(async (tabId: number) => ({ id: tabId, windowId: 100 })),
    } as any;
    chrome.windows = {
      get: vi.fn().mockResolvedValue({ type: 'normal' }),
    } as any;
  });

  it('registers the tab in the controlled registry', async () => {
    await markTabControlled(42);

    expect(await listControlledTabIds()).toEqual([42]);
  });

  it('resolves the window of the most recently marked alive tab', async () => {
    const nowSpy = vi.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1000);
    await markTabControlled(1);
    nowSpy.mockReturnValue(2000);
    await markTabControlled(2);
    nowSpy.mockRestore();

    vi.mocked(chrome.tabs.get).mockImplementation(async (tabId: number) => {
      return { id: tabId, windowId: tabId * 10 } as chrome.tabs.Tab;
    });
    await expect(getControlledWindowId()).resolves.toBe(20);

    // 最近的标签页已关闭时回退到次新的存活标签页
    vi.mocked(chrome.tabs.get).mockImplementation(async (tabId: number) => {
      if (tabId === 2) throw new Error('No tab with id: 2');
      return { id: tabId, windowId: tabId * 10 } as chrome.tabs.Tab;
    });
    await expect(getControlledWindowId()).resolves.toBe(10);
  });

  it('unregisters the tab on cleanup', async () => {
    await markTabControlled(5);
    cleanupControlledTab(5);
    // unregister 走串行队列，等一拍
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(await listControlledTabIds()).toEqual([]);
  });

  it('removes the registry entry on release', async () => {
    await markTabControlled(6);

    await releaseControlledTab(6);

    expect(await listControlledTabIds()).toEqual([]);
  });
});

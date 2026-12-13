import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openToolboxToolTab } from '../toolboxTab';

describe('extension content tabs', () => {
  beforeEach(() => {
    chrome.runtime.getURL = vi.fn(path => `chrome-extension://test/${path}`);
    chrome.tabs = {
      create: vi.fn().mockResolvedValue({ id: 42 }),
    } as unknown as typeof chrome.tabs;
  });

  it('opens a bookmarkable tool host URL in an active tab', async () => {
    await openToolboxToolTab('plugin:notebook', {
      id: '00000000-0000-4000-8000-000000000001',
    });

    expect(chrome.tabs.create).toHaveBeenCalledExactlyOnceWith({
      url: 'chrome-extension://test/plugin/index.html?id=00000000-0000-4000-8000-000000000001#notebook',
      active: true,
    });
  });
});

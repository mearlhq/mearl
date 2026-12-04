import { expect, it, vi } from 'vitest';
import type { CdpSession } from '../cdp-session.js';
import { captureCdpDownload } from '../download-handlers.js';

it('gives recovery guidance when shared Chrome completes a download without its path', async () => {
  const listeners = new Map<string, (event: object) => void>();
  const browser = {
    sendCommand: vi.fn(async () => ({})),
    on(method: string, listener: (event: object) => void) {
      listeners.set(method, listener);
      return () => listeners.delete(method);
    },
  };
  const session = {
    getPageSession: async () => ({
      client: { sendCommand: async () => ({ frameTree: { frame: { id: 'source-frame' } } }) },
    }),
    getBrowserClient: async () => browser,
  } as unknown as CdpSession;
  const trigger = vi.fn(async () => {
    listeners.get('Browser.downloadWillBegin')!({
      guid: 'download-guid',
      suggestedFilename: 'fixture.txt',
      frameId: 'source-frame',
    });
    listeners.get('Browser.downloadProgress')!({ guid: 'download-guid', state: 'completed' });
  });

  await expect(
    captureCdpDownload(session, { tabId: 7, trigger: { selector: '#save' } }, false, trigger),
  ).rejects.toThrow(
    /DOWNLOAD_PATH_UNAVAILABLE.*completed download.*Check the current download.*Mearl-managed browser or a Chrome version/,
  );
  expect(trigger).toHaveBeenCalledOnce();
  expect(browser.sendCommand.mock.calls).toEqual([
    ['Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: true }],
    ['Browser.setDownloadBehavior', { behavior: 'default', eventsEnabled: false }],
  ]);
  expect(listeners.size).toBe(0);
});

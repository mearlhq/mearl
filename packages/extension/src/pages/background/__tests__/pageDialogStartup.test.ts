import { afterEach, expect, it, vi } from 'vitest';
import { cleanupDebuggerSession } from '../debuggerSessionManager';
import { getExtensionPageDialogs, withExtensionPageDialogs } from '../pageDialogs';

const tabId = 701;

afterEach(() => {
  cleanupDebuggerSession(tabId);
  vi.unstubAllGlobals();
});

it.each(['attach', 'Page.enable'])(
  'preserves the Chrome error when dialog monitoring fails at %s',
  async stage => {
    const error = new Error('Cannot access a chrome:// URL');
    const attach = vi.fn(async () => {});
    const sendCommand = vi.fn(async () => ({})).mockRejectedValueOnce(error);
    const listeners = new Set<unknown>();
    vi.stubGlobal('chrome', {
      debugger: {
        attach,
        detach: vi.fn(async () => {}),
        sendCommand,
        onEvent: {
          addListener: (listener: unknown) => listeners.add(listener),
          removeListener: (listener: unknown) => listeners.delete(listener),
        },
      },
    });
    if (stage === 'attach') attach.mockRejectedValueOnce(error);
    const work = vi.fn(async () => 1);

    await expect(withExtensionPageDialogs(tabId, work, false)).rejects.toBe(error);
    expect(work).not.toHaveBeenCalled();
    expect(getExtensionPageDialogs(tabId)).toBeUndefined();
    expect(listeners.size).toBe(0);
    await expect(withExtensionPageDialogs(tabId, work, false)).resolves.toBe(1);
  },
);

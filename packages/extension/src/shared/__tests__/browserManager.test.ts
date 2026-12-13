import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestBrowserManager, requestBrowserSessions } from '../browserManager';

vi.mock('../../pages/panel/utils/i18n', () => ({ t: (key: string) => key }));

describe('browser management requests', () => {
  beforeEach(() => {
    vi.mocked(chrome.runtime.sendMessage).mockReset();
  });

  it('keeps instance detach, session release and browser close distinct', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true, data: {} });
    await requestBrowserManager('detach', { browser: 'example-device:instance-one' });
    await requestBrowserSessions({ operation: 'release', sessionId: 'session-one' });
    await requestBrowserManager('close', { browser: 'example-device:instance-one' });
    expect(vi.mocked(chrome.runtime.sendMessage).mock.calls.map(([message]) => message)).toEqual([
      {
        action: 'browser_manage',
        data: { operation: 'detach', browser: 'example-device:instance-one' },
      },
      { action: 'browser_sessions', data: { operation: 'release', sessionId: 'session-one' } },
      {
        action: 'browser_manage',
        data: { operation: 'close', browser: 'example-device:instance-one' },
      },
    ]);
  });

  it('sends provider configuration through its resource and preserves business errors', async () => {
    const result = { error: 'Provider requires configuration', fields: [] };
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true, data: result });
    await expect(
      requestBrowserManager('launchForm', {
        provider: 'example-device',
        variant: 'desktop',
        values: { region: 'cn' },
      }),
    ).resolves.toEqual(result);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
      action: 'browser_providers',
      data: {
        operation: 'launch_form',
        provider: 'example-device',
        variant: 'desktop',
        values: { region: 'cn' },
      },
    });
  });

  it('returns a session list with the operation-specific response type', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({
      success: true,
      data: { sessions: [] },
    });
    const result = await requestBrowserSessions({ operation: 'list' });
    expect(result.sessions).toEqual([]);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
      action: 'browser_sessions',
      data: { operation: 'list' },
    });
  });

  it('does not retry a failed mutation', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({
      success: false,
      error: 'Browser is busy',
    });
    await expect(
      requestBrowserManager('start', { browser: 'example-device:instance-one' }),
    ).rejects.toThrow('Browser is busy');
    expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('invokes browser actions via browser_instances and reassembles chunked replies', async () => {
    const payload = { ok: true, text: 'hello world' };
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const sha256 = Array.from(new Uint8Array(hashBuffer), byte =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const base64 = btoa(String.fromCharCode(...encoded));

    vi.mocked(chrome.runtime.sendMessage)
      .mockResolvedValueOnce({
        success: true,
        data: {
          kind: 'resource',
          resultId: 'res-1',
          bytes: encoded.length,
          chunks: 1,
          sha256,
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          resultId: 'res-1',
          bytes: encoded.length,
          chunks: 1,
          sha256,
          index: 0,
          data: base64,
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { released: true },
      });

    const result = await requestBrowserManager('invoke', {
      browser: 'chrome-main',
      action: 'page_eval',
      payload: { tabId: 1, expression: 'document.title' },
    });

    expect(result).toEqual(payload);
    expect(vi.mocked(chrome.runtime.sendMessage).mock.calls.map(([msg]) => msg)).toEqual([
      {
        action: 'browser_instances',
        data: {
          operation: 'invoke',
          browser: 'chrome-main',
          action: 'page_eval',
          payload: { tabId: 1, expression: 'document.title' },
        },
      },
      {
        action: 'browser_instances',
        data: { operation: 'result_chunk', resultId: 'res-1', index: 0 },
      },
      {
        action: 'browser_instances',
        data: { operation: 'result_release', resultId: 'res-1' },
      },
    ]);
  });

  it('releases chunked resources even when integrity verification fails', async () => {
    const encoded = new TextEncoder().encode(JSON.stringify({ ok: true }));
    const base64 = btoa(String.fromCharCode(...encoded));
    const wrongSha = '0'.repeat(64);

    vi.mocked(chrome.runtime.sendMessage)
      .mockResolvedValueOnce({
        success: true,
        data: {
          kind: 'resource',
          resultId: 'res-bad',
          bytes: encoded.length,
          chunks: 1,
          sha256: wrongSha,
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          resultId: 'res-bad',
          bytes: encoded.length,
          chunks: 1,
          sha256: wrongSha,
          index: 0,
          data: base64,
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { released: true },
      });

    await expect(
      requestBrowserManager('invoke', {
        browser: 'chrome-main',
        action: 'tab_list',
        payload: {},
      }),
    ).rejects.toThrow('integrity check failed');

    expect(vi.mocked(chrome.runtime.sendMessage)).toHaveBeenLastCalledWith({
      action: 'browser_instances',
      data: { operation: 'result_release', resultId: 'res-bad' },
    });
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountAutoLoginAvailability,
  clearAccountAutoLoginTab,
  startAccountAutoLogin,
} from '../accountAutoLogin';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  authorize: vi.fn(),
  consume: vi.fn(),
}));

vi.mock('../browserUiService', () => ({
  invokeConfiguredBrowserOperation: mocks.invoke,
}));

vi.mock('../browserCapabilities', () => ({
  authorizeBrowserCapabilityUrl: mocks.authorize,
}));

vi.mock('../accountSsoOffscreen', () => ({
  consumeAccountSsoInOffscreenDocument: mocks.consume,
}));

const provider = { bundleId: 'demo', revision: 'rev-1' };
const loginPageUrl =
  'https://login.example.test/member/login.jhtml?tpl_redirect_url=https%3A%2F%2Fapp.example.test%2F';

describe('accountAutoLogin (generic loginAssist)', () => {
  beforeEach(() => {
    clearAccountAutoLoginTab(7);
    mocks.invoke.mockReset();
    mocks.authorize.mockReset().mockImplementation(async (url: string) => new URL(url));
    mocks.consume.mockReset().mockResolvedValue(true);
    chrome.tabs = {
      get: vi.fn().mockResolvedValue({ id: 7, url: loginPageUrl }),
      update: vi.fn().mockResolvedValue({}),
      reload: vi.fn().mockResolvedValue(undefined),
    } as any;
  });

  it('reports availability and selector only when loginAssist supports the page and has an active identity', async () => {
    mocks.invoke.mockResolvedValueOnce({
      provider,
      data: {
        success: true,
        data: { supported: true, available: true, selector: '.fm-submit' },
      },
    });
    expect(await accountAutoLoginAvailability(7, loginPageUrl)).toEqual({
      available: true,
      selector: '.fm-submit',
    });

    mocks.invoke.mockResolvedValueOnce({
      provider,
      data: {
        success: true,
        data: { supported: true, available: false, selector: '.fm-submit' },
      },
    });
    expect(await accountAutoLoginAvailability(7, loginPageUrl)).toEqual({ available: false });
  });

  it('executes offscreen SSO, redirects on success, and enforces per-tab cooldown', async () => {
    mocks.invoke
      .mockResolvedValueOnce({
        provider,
        data: {
          success: true,
          data: {
            supported: true,
            available: true,
            selector: '.fm-submit',
            redirectUrl: 'https://app.example.test/',
          },
        },
      })
      .mockResolvedValueOnce({
        provider,
        data: {
          success: true,
          data: { ssoUrl: 'https://sso.example.test/login?ticket=1' },
        },
      })
      .mockResolvedValueOnce({
        provider,
        data: { success: true, data: { supported: true } },
      });

    expect(await startAccountAutoLogin(7, loginPageUrl)).toEqual({ success: true });
    expect(mocks.authorize).toHaveBeenCalledWith('https://sso.example.test/login?ticket=1');
    expect(mocks.consume).toHaveBeenCalledWith('https://sso.example.test/login?ticket=1');
    expect(chrome.tabs.update).toHaveBeenCalledWith(7, { url: 'https://app.example.test/' });
    expect(await startAccountAutoLogin(7, loginPageUrl)).toEqual({
      success: false,
      reason: 'cooldown',
    });
  });

  it('rejects non-HTTPS or unauthorized SSO destinations', async () => {
    mocks.invoke
      .mockResolvedValueOnce({
        provider,
        data: { success: true, data: { supported: true, available: true, selector: '.submit' } },
      })
      .mockResolvedValueOnce({
        provider,
        data: { success: true, data: { ssoUrl: 'http://insecure.example.test/sso' } },
      });

    expect(await startAccountAutoLogin(7, loginPageUrl)).toEqual({
      success: false,
      reason: 'invalid-ticket',
    });
    expect(mocks.consume).not.toHaveBeenCalled();
  });
});

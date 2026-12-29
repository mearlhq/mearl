import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HEADER_WIDGET_BADGE_CHANGED } from '../../../shared/headerWidgets';

const mocks = vi.hoisted(() => ({
  captureSelection: vi.fn(),
  headerWidget: vi.fn(),
  prepareBrowserCapabilities: vi.fn(),
  isExternalServiceEnabled: vi.fn(),
  isExtensionUiSender: vi.fn(),
  isAgentDomainAuthorized: vi.fn(),
  presetListeners: new Set<() => void>(),
  cookieListeners: new Set<(info: { cookie: chrome.cookies.Cookie }) => void>(),
  sendMessage: vi.fn(),
}));

vi.mock('../../../shared/proxyPermissions', () => ({
  isAgentDomainAuthorized: mocks.isAgentDomainAuthorized,
}));

vi.mock('../browserCapabilityRegistry', () => ({
  browserCapabilityRegistry: () => ({
    captureSelection: mocks.captureSelection,
    headerWidget: mocks.headerWidget,
  }),
  onBrowserPresetChange: (listener: () => void) => {
    mocks.presetListeners.add(listener);
    return () => mocks.presetListeners.delete(listener);
  },
}));

vi.mock('../browserCapabilities', () => ({
  prepareBrowserCapabilities: mocks.prepareBrowserCapabilities,
}));

vi.mock('../externalServices', () => ({
  isExternalServiceEnabled: mocks.isExternalServiceEnabled,
}));

vi.mock('../extensionMessageTrust', () => ({
  isExtensionUiSender: mocks.isExtensionUiSender,
}));

import { handleHeaderWidgetBadge, initializeHeaderWidgetCookieWatch } from '../headerWidgets';

describe('headerWidgets background handler', () => {
  beforeEach(() => {
    mocks.captureSelection.mockReset().mockResolvedValue({ bundles: [] });
    mocks.headerWidget.mockReset();
    mocks.prepareBrowserCapabilities.mockReset();
    mocks.isExternalServiceEnabled.mockReset().mockResolvedValue(true);
    mocks.isExtensionUiSender.mockReset().mockReturnValue(true);
    mocks.isAgentDomainAuthorized.mockReset().mockResolvedValue(true);
    mocks.sendMessage.mockReset().mockResolvedValue(undefined);
    const session: Record<string, unknown> = {};
    (globalThis as any).chrome = {
      runtime: { id: 'ext-id', sendMessage: mocks.sendMessage },
      storage: {
        session: {
          get: vi.fn(async (key: string) =>
            Object.hasOwn(session, key) ? { [key]: session[key] } : {},
          ),
          set: vi.fn(async (vals: Record<string, unknown>) => Object.assign(session, vals)),
          remove: vi.fn(async (key: string) => {
            delete session[key];
          }),
        },
      },
      cookies: {
        onChanged: {
          addListener: (listener: (info: { cookie: chrome.cookies.Cookie }) => void) => {
            mocks.cookieListeners.add(listener);
          },
        },
      },
    };
  });

  it('rejects non-extension callers', async () => {
    mocks.isExtensionUiSender.mockReturnValue(false);
    const result = await handleHeaderWidgetBadge({}, {} as chrome.runtime.MessageSender);
    expect(result).toEqual({ success: false, error: 'Extension UI required' });
  });

  it('evaluates badge.hook, validates state, and broadcasts targeted cookie refreshes', async () => {
    initializeHeaderWidgetCookieWatch();
    const widget = {
      key: 'demo/accounts',
      bundleId: 'demo',
      revision: 'rev-1',
      html: '<div></div>',
      definition: {
        schemaVersion: 2 as const,
        id: 'accounts',
        title: { en: 'Accounts' },
        icon: 'user' as const,
        settingRef: 'accountsEnabled',
        badge: { hook: 'demo.badge', cacheLabel: true },
        popover: { entry: 'views/widget.bin', actions: {} },
      },
    };
    mocks.headerWidget.mockResolvedValue(widget);
    mocks.prepareBrowserCapabilities.mockResolvedValue({
      'demo.badge': {
        invoke: vi.fn().mockResolvedValue({
          label: ' alice ',
          tooltip: 'Signed in as alice',
          tone: 'active',
          watchCookies: [{ name: 'sid', domain: 'example.test' }],
        }),
      },
    });

    const result = await handleHeaderWidgetBadge(
      { bundleId: 'demo', revision: 'rev-1', widgetId: 'accounts' },
      {} as chrome.runtime.MessageSender,
    );
    expect(result).toEqual({
      success: true,
      data: {
        state: {
          label: 'alice',
          tooltip: 'Signed in as alice',
          tone: 'active',
          watchCookies: [{ name: 'sid', domain: 'example.test' }],
        },
      },
    });

    for (const listener of mocks.cookieListeners) {
      listener({ cookie: { name: 'other', domain: '.example.test' } as chrome.cookies.Cookie });
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.sendMessage).not.toHaveBeenCalled();

    for (const listener of mocks.cookieListeners) {
      listener({ cookie: { name: 'sid', domain: '.sub.example.test' } as chrome.cookies.Cookie });
    }
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.sendMessage).toHaveBeenCalledWith({
      action: HEADER_WIDGET_BADGE_CHANGED,
      widgetKeys: ['demo/accounts'],
    });
  });

  it('returns disabled when the widget service toggle is turned off', async () => {
    mocks.isExternalServiceEnabled.mockResolvedValue(false);
    mocks.headerWidget.mockResolvedValue({
      key: 'demo/accounts',
      bundleId: 'demo',
      revision: 'rev-1',
      html: '<div></div>',
      definition: {
        schemaVersion: 2 as const,
        id: 'accounts',
        title: { en: 'Accounts' },
        icon: 'user' as const,
        settingRef: 'accountsEnabled',
        badge: { hook: 'demo.badge' },
        popover: { entry: 'views/widget.bin', actions: {} },
      },
    });
    const result = await handleHeaderWidgetBadge(
      { bundleId: 'demo', revision: 'rev-1', widgetId: 'accounts' },
      {} as chrome.runtime.MessageSender,
    );
    expect(result).toEqual({ success: true, data: { disabled: true } });
    expect(mocks.prepareBrowserCapabilities).not.toHaveBeenCalled();
  });
});

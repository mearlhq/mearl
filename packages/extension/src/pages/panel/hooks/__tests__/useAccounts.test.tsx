import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useAccounts } from '../useAccounts';
import type { AccountListItem } from '../../../../shared/types';
import {
  browserDomainPermissionError,
  browserHostPermissionError,
} from '../../../../shared/browserCapabilityPermissions';
const fixture = vi.hoisted(() => ({
  cached: [] as AccountListItem[],
  settings: {},
  fetch: vi.fn(),
  read: vi.fn(),
  permissions: vi.fn(),
}));
vi.mock('../../../../shared/presetPermissions', () => ({
  missingPresetPermissions: fixture.permissions,
}));
vi.mock('../../utils/browserUiSettings', () => ({
  useBrowserUiSettings: () => fixture.settings,
  getBrowserUiSettingsCacheScope: () => undefined,
}));
vi.mock('../../utils/i18n', () => ({ t: (key: string) => key }));
function notifyAccountsChanged() {
  for (const [listener] of vi.mocked(chrome.storage.onChanged.addListener).mock.calls)
    listener({ 'browser-accounts-cache': {} }, 'local');
}

vi.mock('../../utils/accounts', () => ({
  refreshAccountList: async () => {
    const result = await fixture.fetch();
    if (result.success && result.data?.accountList) {
      fixture.cached = result.data.accountList;
      notifyAccountsChanged();
    }
    return result;
  },
  readAccountList: fixture.read,
  withAccountAutoLogin: async (operation: () => unknown) => ({ result: await operation() }),
}));
beforeEach(() => {
  fixture.cached = [];
  fixture.settings = {};
  fixture.permissions.mockReset().mockResolvedValue({
    missingOrigins: ['https://accounts.example.test/*'],
    missingAuthorization: [],
  });
  chrome.permissions = { onAdded: { addListener: vi.fn(), removeListener: vi.fn() } } as any;
  vi.mocked(chrome.storage.onChanged.addListener).mockClear();
  fixture.fetch.mockReset();
  fixture.read
    .mockReset()
    .mockImplementation(async () => ({ success: true, data: fixture.cached }));
  vi.mocked(chrome.runtime.sendMessage).mockReset();
});

it('leaves the cached list untouched until accounts are requested', async () => {
  fixture.cached = [{ id: 1, loginId: 'cached' }];
  fixture.fetch.mockResolvedValue({ success: false, error: 'Network unavailable' });
  const { result } = renderHook(() => useAccounts());
  expect(fixture.read).not.toHaveBeenCalled();
  expect(fixture.fetch).not.toHaveBeenCalled();

  await act(async () => {
    await result.current.requestAccounts();
  });
  expect(fixture.read).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(result.current.accounts).toEqual(fixture.cached);
  expect(result.current.error).toBe('Network unavailable');
});

it('reads cached accounts without a network request when a verified badge needs a label', async () => {
  fixture.cached = [{ id: 1, loginId: 'cached' }];
  const { result, rerender } = renderHook(readCache => useAccounts(readCache), {
    initialProps: false,
  });
  expect(fixture.read).not.toHaveBeenCalled();
  rerender(true);
  await waitFor(() => expect(result.current.accounts).toEqual(fixture.cached));
  expect(fixture.read).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(fixture.fetch).not.toHaveBeenCalled();
});

it.each(['browser-first', 'authorization-first'])(
  'recovers after both permission layers are granted (%s)',
  async order => {
    const origin = 'https://accounts.example.test';
    fixture.settings = { logins: { accounts: { url: `${origin}/` } } };
    fixture.permissions.mockResolvedValue({
      missingOrigins: [origin],
      missingAuthorization: [origin],
    });
    fixture.fetch.mockResolvedValueOnce({
      success: false,
      error: browserHostPermissionError(new URL(origin)),
    });
    const { result } = renderHook(() => useAccounts());
    await act(async () => {
      await result.current.requestAccounts();
    });
    const onAdded = vi.mocked(chrome.permissions.onAdded.addListener).mock.calls[0][0];
    const onChanged = vi.mocked(chrome.storage.onChanged.addListener).mock.calls.at(-1)![0];
    fixture.permissions.mockResolvedValue({
      missingOrigins: order === 'browser-first' ? [] : [origin],
      missingAuthorization: order === 'browser-first' ? [origin] : [],
    });
    await act(async () => {
      if (order === 'browser-first') onAdded({ origins: [`${origin}/*`] });
      else onChanged({ proxyCookieAllowedOrigins: { newValue: [`${origin}/*`] } }, 'sync');
    });
    expect(fixture.fetch).toHaveBeenCalledTimes(1);
    fixture.permissions.mockResolvedValue({ missingOrigins: [], missingAuthorization: [] });
    fixture.fetch.mockResolvedValue({
      success: true,
      data: { accountList: [{ id: 1, loginId: 'recovered' }] },
    });
    await act(async () => {
      if (order === 'browser-first')
        onChanged({ proxyCookieAllowedOrigins: { newValue: [`${origin}/*`] } }, 'sync');
      else onAdded({ origins: [`${origin}/*`] });
    });
    await waitFor(() => expect(result.current.accounts).toEqual([{ id: 1, loginId: 'recovered' }]));
    expect(result.current.error).toBe('');
    expect(fixture.fetch).toHaveBeenCalledTimes(2);
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  },
);

it('keeps cached rows on failure and rereads storage when the worker updates expiry', async () => {
  const cached = { id: 1, loginId: 'cached' };
  fixture.cached = [cached];
  fixture.fetch.mockResolvedValueOnce({ success: false, error: 'Network unavailable' });
  const { result } = renderHook(() => useAccounts(false, { includeExpired: true }));
  await act(async () => {
    await result.current.requestAccounts();
  });
  expect(result.current.accounts).toEqual([cached]);
  expect(result.current.error).toBe('Network unavailable');

  fixture.fetch.mockResolvedValueOnce({
    success: true,
    data: { accountList: [{ ...cached, expired: true }] },
  });
  await act(async () => {
    await result.current.requestAccounts();
  });
  expect(result.current.accounts).toEqual([{ ...cached, expired: true }]);
  expect(result.current.error).toBe('');
});

it('keeps expired rows out of the browser launch account options', async () => {
  const active = { id: 1, loginId: 'active' };
  fixture.cached = [{ id: 2, loginId: 'expired', expired: true }, active];
  const { result } = renderHook(() => useAccounts(true));
  await waitFor(() => expect(result.current.accounts).toEqual([active]));
  expect(fixture.fetch).not.toHaveBeenCalled();
});

it('queues a post-borrow refresh behind an earlier request', async () => {
  let finish!: (value: object) => void;
  fixture.fetch
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ success: true });
  const { result } = renderHook(() => useAccounts());
  await act(async () => {
    void result.current.requestAccounts();
  });
  let retry!: Promise<void>;
  await act(async () => {
    retry = result.current.retryAccounts();
  });
  expect(fixture.fetch).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish({ success: true });
    await retry;
  });
  expect(fixture.fetch).toHaveBeenCalledTimes(2);
});

it('recovers when permission was granted before the failed response reached the UI', async () => {
  const url = new URL('https://accounts.example.test/');
  fixture.settings = { logins: { accounts: { url: url.href } } };
  fixture.permissions.mockResolvedValue({ missingOrigins: [], missingAuthorization: [] });
  fixture.fetch
    .mockResolvedValueOnce({ success: false, error: browserDomainPermissionError(url) })
    .mockResolvedValueOnce({ success: true, data: { accountList: [{ id: 1 }] } });
  const { result } = renderHook(() => useAccounts());
  await act(async () => {
    await result.current.requestAccounts();
  });
  await waitFor(() => expect(result.current.accounts).toEqual([{ id: 1 }]));
  expect(fixture.fetch).toHaveBeenCalledTimes(2);
  expect(result.current.error).toBe('');
});

it('does not retry a disposed account view after a pending permission check resolves', async () => {
  const url = new URL('https://accounts.example.test/');
  fixture.settings = { logins: { accounts: { url: url.href } } };
  let finish!: (value: unknown) => void;
  fixture.permissions.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  fixture.fetch.mockResolvedValue({ success: false, error: browserHostPermissionError(url) });
  const { result, unmount } = renderHook(() => useAccounts());
  await act(async () => {
    await result.current.requestAccounts();
  });
  unmount();
  await act(async () => {
    finish({ missingOrigins: [], missingAuthorization: [] });
  });
  expect(fixture.fetch).toHaveBeenCalledTimes(1);
  expect(chrome.storage.onChanged.removeListener).toHaveBeenCalled();
});
it('drops account results accepted before a preset switch and allows the next provider to load', async () => {
  let finishOld!: (value: unknown) => void;
  fixture.fetch.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finishOld = resolve;
      }),
  );
  const { result, rerender } = renderHook(() => useAccounts());
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.requestAccounts();
  });
  expect(result.current.loading).toBe(true);
  fixture.settings = {};
  rerender();
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => {
    finishOld({ success: false, error: 'Old request failed' });
    await pending;
  });
  expect(result.current.accounts).toEqual([]);
  fixture.fetch.mockResolvedValue({
    success: true,
    data: { accountList: [{ id: 2, loginId: 'new' }] },
  });
  await act(async () => {
    await result.current.requestAccounts();
  });
  await waitFor(() => expect(result.current.accounts).toEqual([{ id: 2, loginId: 'new' }]));
  expect(fixture.fetch).toHaveBeenCalledTimes(2);
});

it('keeps another provider’s stored records hidden when normalization fails', async () => {
  fixture.fetch.mockResolvedValue({
    success: true,
    data: { accountList: [{ id: 1, loginId: 'old' }] },
  });
  const { result, rerender } = renderHook(() => useAccounts());
  await act(async () => {
    await result.current.requestAccounts();
  });
  await waitFor(() => expect(result.current.accounts).toHaveLength(1));
  fixture.read.mockResolvedValue({ success: false, error: 'CAPABILITY_UNAVAILABLE' });
  fixture.settings = {};
  rerender();
  await waitFor(() => expect(result.current.initialized).toBe(true));
  expect(result.current.accounts).toEqual([]);
  expect(fixture.read).toHaveBeenLastCalledWith(undefined);
});

it.each([browserDomainPermissionError, browserHostPermissionError])(
  'requests access only on an explicit retry and reloads after approval',
  async permissionError => {
    const site = new URL('https://accounts.example.test/');
    fixture.settings = { logins: { accounts: { url: site.href } } };
    fixture.fetch.mockResolvedValue({ success: false, error: permissionError(site) });
    const send = vi.mocked(chrome.runtime.sendMessage);
    send.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true });
    const { result } = renderHook(() => useAccounts());
    await act(async () => {
      await result.current.requestAccounts();
    });
    expect(result.current.error).toBe('accountsPermissionRequired');
    expect(send).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.retryAccounts({ requestPermission: true });
    });
    expect(fixture.fetch).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe('accountsPermissionRequired');

    fixture.fetch.mockResolvedValue({
      success: true,
      data: { accountList: [{ id: 1, loginId: 'test-account' }] },
    });
    await act(async () => {
      await result.current.retryAccounts({ requestPermission: true });
    });
    expect(send).toHaveBeenLastCalledWith({
      action: 'browserUiService',
      data: { operation: 'authorizeAccounts', origin: site.origin },
    });
    await waitFor(() => expect(result.current.accounts).toHaveLength(1));
    expect(result.current.error).toBe('');
  },
);

it('does not request a different host from a capability error', async () => {
  fixture.settings = { logins: { accounts: { url: 'https://accounts.example.test/' } } };
  fixture.fetch.mockResolvedValue({
    success: false,
    error: browserDomainPermissionError(new URL('https://other.example.test/')),
  });
  const { result } = renderHook(() => useAccounts());
  await act(async () => {
    await result.current.requestAccounts();
  });
  await act(async () => {
    await result.current.retryAccounts({ requestPermission: true });
  });
  expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  expect(fixture.fetch).toHaveBeenCalledTimes(2);
});

it('treats an existing subdomain-only grant as incomplete and retries with the preset parent scope', async () => {
  const origin = 'https://accounts.example.test';
  const origins = ['*://*.example.test/*'];
  fixture.settings = {
    logins: { accounts: { url: `${origin}/` } },
    accountPermissionOrigins: origins,
  };
  fixture.permissions.mockImplementation(async (scopes: string[]) => ({
    missingOrigins: scopes.includes(origins[0]) ? origins : [],
    missingAuthorization: [],
  }));
  const { result } = renderHook(() => useAccounts());
  await act(async () => {
    await result.current.requestAccounts();
  });
  expect(result.current.error).toBe('accountsPermissionRequired');
  expect(fixture.fetch).not.toHaveBeenCalled();

  const send = vi.mocked(chrome.runtime.sendMessage);
  send.mockImplementation(async () => {
    fixture.permissions.mockResolvedValue({ missingOrigins: [], missingAuthorization: [] });
    return { success: true };
  });
  fixture.fetch.mockResolvedValue({ success: true, data: { accountList: [{ id: 1 }] } });
  await act(async () => {
    await result.current.retryAccounts({ requestPermission: true });
  });
  expect(send).toHaveBeenCalledExactlyOnceWith({
    action: 'browserUiService',
    data: { operation: 'authorizeAccounts', origin, origins },
  });
  await waitFor(() => expect(result.current.accounts).toEqual([{ id: 1 }]));
  expect(result.current.error).toBe('');
});

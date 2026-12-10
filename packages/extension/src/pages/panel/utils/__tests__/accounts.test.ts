import { beforeEach, expect, it, vi } from 'vitest';
import {
  ACCOUNT_LOGIN_REQUIRED,
  isAccountLoginError,
  borrowAccount,
  fetchAccountIdentity,
  fetchAccountSso,
  readAccountLabelCache,
  writeAccountLabelCache,
} from '../accounts';
import { callBrowserUiOperationResult } from '../browserUiSettings';
vi.mock('../browserUiSettings', () => ({ callBrowserUiOperationResult: vi.fn() }));
const provider = { bundleId: 'accounts', revision: 'one' };
const record = { id: 1, principalId: 123, loginId: 'test', site: 'test' };
beforeEach(() => {
  vi.mocked(callBrowserUiOperationResult).mockReset();
});
it('reads the display label synchronously only for the same installed selection and survives unavailable storage', () => {
  writeAccountLabelCache('selection-one', 'cached-account');
  expect(readAccountLabelCache('selection-one')).toBe('cached-account');
  expect(readAccountLabelCache('selection-two')).toBe('');
  expect(readAccountLabelCache()).toBe('');
  writeAccountLabelCache('selection-one', '');
  expect(readAccountLabelCache('selection-one')).toBe('');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('Unavailable');
  });
  expect(() => writeAccountLabelCache('selection-one', 'next-account')).not.toThrow();
});
it('distinguishes a verified empty identity from an unavailable identity service', async () => {
  chrome.runtime.sendMessage = vi
    .fn()
    .mockResolvedValueOnce({ success: true, data: { value: '', watch: [] } })
    .mockResolvedValueOnce({ success: false }) as any;
  expect(await fetchAccountIdentity({ cachedOnly: true })).toEqual({ value: '', watch: [] });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
    action: 'accountIdentity',
    cachedOnly: true,
  });
  await expect(fetchAccountIdentity()).rejects.toThrow('Account identity unavailable');
});
it('preserves login expiry across the identity message boundary without treating a service error as logout', async () => {
  chrome.runtime.sendMessage = vi
    .fn()
    .mockResolvedValueOnce({ success: false, error: ACCOUNT_LOGIN_REQUIRED })
    .mockResolvedValueOnce({ success: false, error: 'Identity service offline' }) as any;
  await expect(fetchAccountIdentity()).rejects.toThrow(ACCOUNT_LOGIN_REQUIRED);
  await expect(fetchAccountIdentity()).rejects.toThrow('Identity service offline');
  expect(isAccountLoginError(ACCOUNT_LOGIN_REQUIRED)).toBe(true);
  expect(isAccountLoginError('Identity service offline')).toBe(false);
});
it('carries the borrowed account provider into subsequent ticket issuance', async () => {
  chrome.runtime.sendMessage = vi
    .fn()
    .mockResolvedValue({ success: true, data: { ...record, provider } }) as any;
  vi.mocked(callBrowserUiOperationResult).mockResolvedValue({
    provider,
    data: { success: true, data: 'https://accounts.example.test/sso' },
  });
  const borrowed = await borrowAccount('test');
  await fetchAccountSso(borrowed.data!.principalId!, borrowed.data!.site!, borrowed.data!.provider);
  expect(callBrowserUiOperationResult).toHaveBeenLastCalledWith(
    'accounts',
    { command: 'sso', principalId: 123, site: 'test' },
    { provider },
  );
});
it('uses the accepted selection when asking the worker to reborrow a row', async () => {
  const account = { ...record, provider, reborrowSelector: 'test/1' };
  chrome.runtime.sendMessage = vi.fn().mockResolvedValue({ success: true, data: account }) as any;
  expect(await borrowAccount(account, 'current-selection')).toEqual({
    success: true,
    data: account,
  });
  expect(chrome.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({
    action: 'browserUiService',
    data: { operation: 'accountBorrow', account, cacheScope: 'current-selection' },
  });
});

it('retains login expiry and message failures for the existing retry controls', async () => {
  chrome.runtime.sendMessage = vi
    .fn()
    .mockResolvedValueOnce({ success: false, error: 'ACCOUNT_LOGIN_REQUIRED' })
    .mockRejectedValueOnce(new Error('SERVICE_DISABLED')) as any;
  expect(await borrowAccount('test')).toMatchObject({
    success: false,
    error: 'ACCOUNT_LOGIN_REQUIRED',
  });
  expect(await borrowAccount('test')).toEqual({ success: false, error: 'SERVICE_DISABLED' });
});

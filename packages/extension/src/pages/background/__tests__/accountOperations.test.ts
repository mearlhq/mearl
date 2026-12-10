import { beforeEach, expect, it, vi } from 'vitest';
import { borrowConfiguredAccount, readAccounts, refreshAccounts } from '../accountOperations';
import { accountCacheVersion, saveAccountObservation } from '../accountState';

const cacheKey = 'browser-accounts-cache';
const historyKey = `${cacheKey}:borrow-history`;
const provider = { bundleId: 'accounts', revision: 'one' };
const home = {
  id: 1,
  principalId: 123,
  loginId: 'same-login',
  site: 'home',
  reborrowSelector: 'account:home',
};
const shop = { ...home, site: 'shop', reborrowSelector: 'account:shop' };
const third = { id: 3, loginId: 'existing', site: 'home' };
const owned = (account: typeof third, owner = provider) => ({ ...account, provider: owner });
const page = (accountList: object[], totalNum?: number, pagedNum?: number) => ({
  success: true,
  data: { accountList, totalNum, pagedNum },
});

let stored: Record<string, unknown>;
const invoke = vi.fn();
const isCurrent = vi.fn();
const operation = { cacheKey, provider, invoke, isCurrent };
beforeEach(() => {
  stored = {};
  chrome.storage.local.get = vi.fn(async () => structuredClone(stored)) as any;
  chrome.storage.local.set = vi.fn(async values => {
    Object.assign(stored, values);
  }) as any;
  invoke.mockReset();
  isCurrent.mockReset().mockResolvedValue(true);
});

it('serializes borrow confirmations and sorts them ahead of discovered accounts', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(100);
  try {
    invoke
      .mockResolvedValueOnce({ success: true, data: home })
      .mockResolvedValueOnce({ success: true, data: shop })
      .mockResolvedValueOnce(page([third, home, shop], 3, 3));
    await Promise.all([
      borrowConfiguredAccount(operation, 'home', undefined),
      borrowConfiguredAccount(operation, 'shop', undefined),
    ]);
    await refreshAccounts(operation);
    expect(await readAccounts(operation)).toEqual([owned(shop), owned(home), owned(third)]);
    expect(stored[historyKey]).toEqual([
      { account: owned(home), borrowedAt: 100, expired: false },
      { account: owned(shop), borrowedAt: 101, expired: false },
      { account: owned(third), expired: false },
    ]);
  } finally {
    now.mockRestore();
  }
});

it('keeps a confirmed borrow active when a list that started earlier omits it', async () => {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  invoke.mockReturnValueOnce(promise).mockResolvedValueOnce({ success: true, data: home });
  const refresh = refreshAccounts(operation);
  await borrowConfiguredAccount(operation, 'home', undefined);
  resolve(page([], 0, 10));
  await refresh;

  expect(await readAccounts(operation)).toEqual([owned(home)]);
  invoke.mockResolvedValueOnce(page([], 0, 10));
  await refreshAccounts(operation);
  expect(await readAccounts(operation)).toEqual([{ ...owned(home), expired: true }]);
});

it('protects an unchanged complete list from an older response', async () => {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  invoke
    .mockResolvedValueOnce(page([home], 1, 10))
    .mockReturnValueOnce(promise)
    .mockResolvedValueOnce(page([home], 1, 10));
  await refreshAccounts(operation);
  const staleList = refreshAccounts(operation);
  await refreshAccounts(operation);
  resolve(page([], 0, 10));
  await staleList;
  expect(await readAccounts(operation)).toEqual([owned(home)]);
});

it('allows a newer background auto-login observation to reactivate an expired record', async () => {
  invoke.mockResolvedValueOnce(page([home], 1, 10)).mockResolvedValueOnce(page([], 0, 10));
  await refreshAccounts(operation);
  await refreshAccounts(operation);
  expect(await readAccounts(operation)).toEqual([{ ...owned(home), expired: true }]);

  await saveAccountObservation(cacheKey, provider, [home], {
    version: accountCacheVersion(cacheKey, provider),
    isCurrent,
  });
  expect(await readAccounts(operation)).toEqual([owned(home)]);
  expect(stored[historyKey]).toEqual([{ account: owned(home), expired: false }]);
});

it.each([
  ['same record and identity', {}, provider, 'account:home'],
  ['same principal as a string', { principalId: '123' }, provider, 'account:home'],
  ['another record', { site: 'shop' }, provider, undefined],
  ['another login', { loginId: 'renamed' }, provider, undefined],
  ['another principal', { principalId: 456 }, provider, undefined],
  ['another revision', {}, { ...provider, revision: 'two' }, undefined],
  ['a replacement selector', { reborrowSelector: 'account:new' }, provider, 'account:new'],
] as const)(
  'refresh keeps the appropriate selector with %s',
  async (_label, changes, owner, selector) => {
    const { reborrowSelector: _selector, ...account } = home;
    const refreshed = { ...account, ...changes };
    const accepted = { ...operation, provider: owner };
    invoke
      .mockResolvedValueOnce(page([home], 1, 10))
      .mockResolvedValueOnce(page([refreshed], 1, 10));
    await refreshAccounts(operation);
    await refreshAccounts(accepted);
    const row = (await readAccounts(accepted)).find(row => !row.expired);
    expect(row).toEqual({
      ...owned(refreshed, owner),
      ...(selector === undefined ? {} : { reborrowSelector: selector }),
    });
  },
);

it('keeps independently configured revisions with a shared bundle and cache key isolated', async () => {
  const other = { ...provider, revision: 'two' };
  const conflicting = { ...home, loginId: 'different-tenant' };
  invoke
    .mockResolvedValueOnce({ success: true, data: home })
    .mockResolvedValueOnce(page([conflicting], 1, 10))
    .mockResolvedValueOnce(page([], 0, 10));
  await borrowConfiguredAccount(operation, 'home', undefined);
  expect(await readAccounts({ ...operation, provider: other })).toEqual([]);
  await refreshAccounts({ ...operation, provider: other });
  expect(await readAccounts({ ...operation, provider: other })).toEqual([
    owned(conflicting, other),
  ]);
  await refreshAccounts({ ...operation, provider: other });
  expect(await readAccounts(operation)).toEqual([owned(home)]);
  expect(await readAccounts({ ...operation, provider: other })).toEqual([
    { ...owned(conflicting, other), expired: true },
  ]);
});

it('uses one accepted handler for every page, then discards results if selection changed', async () => {
  invoke.mockResolvedValueOnce(page([home], 2, 1)).mockResolvedValueOnce(page([shop], 2, 1));
  isCurrent.mockResolvedValue(false);
  await refreshAccounts(operation);
  expect(invoke.mock.calls).toEqual([
    [{ command: 'list', pageIndex: 1 }, undefined],
    [{ command: 'list', pageIndex: 2 }, undefined],
  ]);
  expect(chrome.storage.local.set).not.toHaveBeenCalled();
});

it.each([
  ['missing page size', page([shop], 25), []],
  ['missing total', page([shop]), []],
  ['repeating page', page([shop], 2, 1), [page([shop])]],
  ['failed page', page([shop], 2, 1), [{ success: false, error: 'Offline' }]],
  [
    'page limit',
    page([shop], 21, 1),
    Array.from({ length: 19 }, (_, i) => page([{ ...third, id: i + 4 }])),
  ],
] as const)(
  'retains successful pages and keeps older accounts usable with %s',
  async (_label, first, rest) => {
    invoke.mockResolvedValueOnce(page([home], 1, 10)).mockResolvedValueOnce(first);
    for (const response of rest) invoke.mockResolvedValueOnce(response);
    await refreshAccounts(operation);
    expect(await refreshAccounts(operation)).toEqual({ success: true });
    const rows = await readAccounts(operation);
    expect(rows.slice(0, 2)).toEqual([owned(home), owned(shop)]);
    expect(rows).toHaveLength(_label === 'page limit' ? 21 : 2);
  },
);

it('reborrows an expired row using its stored selector and rejects a provider result for another site', async () => {
  const selected = { ...owned(shop), expired: true };
  stored[historyKey] = [{ account: owned(shop), expired: true }];
  invoke
    .mockResolvedValueOnce({ success: true, data: home })
    .mockResolvedValueOnce({ success: true, data: shop });
  await expect(borrowConfiguredAccount(operation, undefined, selected)).rejects.toThrow(
    'Unexpected borrowed account',
  );
  expect(chrome.storage.local.set).not.toHaveBeenCalled();

  expect(await borrowConfiguredAccount(operation, undefined, selected)).toMatchObject({
    data: owned(shop),
  });
  expect(invoke).toHaveBeenLastCalledWith({ command: 'reborrow', selector: 'account:shop' });
  expect(await readAccounts(operation)).toEqual([owned(shop)]);
});

it.each([
  ['changed selector', { ...shop, reborrowSelector: 'account:updated' }, true, provider],
  ['changed principal', { ...shop, principalId: 456 }, true, provider],
  ['changed login', { ...shop, loginId: 'renamed' }, true, provider],
  ['active record', shop, false, provider],
  ['record owned by another revision', shop, true, { ...provider, revision: 'two' }],
] as const)(
  'rejects reborrow against a %s before invoking the provider',
  async (_label, account, expired, owner) => {
    stored[historyKey] = [{ account: owned(account, owner), expired }];
    await expect(
      borrowConfiguredAccount(operation, undefined, { ...owned(shop), expired: true }),
    ).rejects.toThrow('Invalid reborrow account');
    expect(invoke).not.toHaveBeenCalled();
  },
);

it('revalidates same-bundle legacy cache rows against the accepted normalizer without writing history', async () => {
  const legacy = owned(home, { ...provider, revision: 'old' });
  stored[cacheKey] = [legacy, owned(shop, { bundleId: 'other', revision: 'one' })];
  invoke.mockResolvedValueOnce({ success: true, data: [home] });
  expect(await readAccounts(operation)).toEqual([owned(home)]);
  expect(invoke).toHaveBeenCalledExactlyOnceWith(
    { command: 'normalize', accounts: [legacy] },
    undefined,
  );
  expect(chrome.storage.local.set).not.toHaveBeenCalled();
});

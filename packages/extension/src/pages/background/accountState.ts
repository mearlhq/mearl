import {
  accountRecordKey,
  sameAccountIdentity,
  sameAccountProvider,
  type AccountProvider,
} from '../../shared/accountRecords';
import { accountHistoryKey } from '../../shared/browserUiSettings';
import type { AccountListItem, BrowserAccountItem } from '../../shared/types';

interface HistoryEntry {
  account: BrowserAccountItem;
  borrowedAt?: number;
  expired: boolean;
}

const revisions = new Map<string, number>();
let writes: Promise<unknown> = Promise.resolve();

function scope(cacheKey: string, provider: AccountProvider) {
  return JSON.stringify([cacheKey, provider.bundleId, provider.revision]);
}

export function accountCacheVersion(cacheKey: string, provider: AccountProvider) {
  return revisions.get(scope(cacheKey, provider)) ?? 0;
}

export function readAccountStorage(cacheKey: string, extraKeys: string[] = []) {
  return chrome.storage.local.get([cacheKey, accountHistoryKey(cacheKey), ...extraKeys]);
}

function historyFrom(stored: Record<string, unknown>, cacheKey: string): HistoryEntry[] {
  const entries = stored[accountHistoryKey(cacheKey)];
  return Array.isArray(entries) ? entries : [];
}

export async function readExpiredAccount(cacheKey: string, provider: AccountProvider, key: string) {
  await writes;
  const stored = await readAccountStorage(cacheKey);
  return historyFrom(stored, cacheKey).find(
    entry =>
      entry.expired &&
      sameAccountProvider(entry.account.provider, provider) &&
      accountRecordKey(entry.account) === key,
  )?.account;
}

function cachedFrom(stored: Record<string, unknown>, cacheKey: string): BrowserAccountItem[] {
  const accounts = stored[cacheKey];
  return Array.isArray(accounts) ? accounts : [];
}

function ownedRecordKey(account: BrowserAccountItem) {
  return JSON.stringify([
    account.provider?.bundleId,
    account.provider?.revision,
    accountRecordKey(account),
  ]);
}

export function accountCacheCandidates(
  stored: Record<string, unknown>,
  cacheKey: string,
  provider: AccountProvider,
) {
  const knownRecords = new Set(
    historyFrom(stored, cacheKey).map(entry => ownedRecordKey(entry.account)),
  );
  return cachedFrom(stored, cacheKey).filter(
    account =>
      sameAccountProvider(account.provider, provider) ||
      ((!account.provider || account.provider.bundleId === provider.bundleId) &&
        !knownRecords.has(ownedRecordKey(account))),
  );
}

export async function readAccountRows(
  cacheKey: string,
  provider: AccountProvider,
  normalize: (accounts: BrowserAccountItem[]) => Promise<BrowserAccountItem[]>,
): Promise<AccountListItem[]> {
  const stored = await readAccountStorage(cacheKey);
  const history = historyFrom(stored, cacheKey)
    .filter(entry => sameAccountProvider(entry.account.provider, provider))
    .sort((left, right) => (right.borrowedAt ?? 0) - (left.borrowedAt ?? 0));
  const rows = new Map<string, AccountListItem>(
    history.map(({ account, expired }) => [
      accountRecordKey(account),
      expired ? { ...account, expired } : account,
    ]),
  );
  const cached = accountCacheCandidates(stored, cacheKey, provider);
  const owned = cached.filter(account => sameAccountProvider(account.provider, provider));
  const legacy = cached.filter(account => !sameAccountProvider(account.provider, provider));
  for (const account of [...owned, ...(legacy.length ? await normalize(legacy) : [])]) {
    const key = accountRecordKey(account);
    if (!rows.has(key)) rows.set(key, { ...account, provider });
  }
  return [...rows.values()];
}

type Observation =
  | { borrowed: true }
  | { version: number; complete?: boolean; isCurrent: () => boolean | Promise<boolean> };

export function saveAccountObservation(
  cacheKey: string,
  provider: AccountProvider,
  accounts: BrowserAccountItem[],
  observation: Observation,
) {
  const write = writes.then(async () => {
    const borrowed = 'borrowed' in observation;
    const stored = await readAccountStorage(cacheKey);
    const version = accountCacheVersion(cacheKey, provider);
    // A request that overlapped a newer storage update cannot prove that a loan is absent.
    if (!borrowed && (version !== observation.version || !(await observation.isCurrent())))
      return false;

    const history = historyFrom(stored, cacheKey);
    const previousCache = cachedFrom(stored, cacheKey);
    const selected = new Map(
      history
        .filter(entry => sameAccountProvider(entry.account.provider, provider))
        .map(entry => [accountRecordKey(entry.account), entry]),
    );
    const ownedCache = new Map(
      previousCache
        .filter(account => sameAccountProvider(account.provider, provider))
        .map(account => [accountRecordKey(account), account]),
    );
    const complete = !borrowed && observation.complete === true;
    if (complete) {
      for (const [key, account] of ownedCache)
        if (!selected.has(key)) selected.set(key, { account, expired: true });
      for (const [key, entry] of selected) selected.set(key, { ...entry, expired: true });
    }
    const borrowedAt = borrowed
      ? history.reduce((next, entry) => Math.max(next, (entry.borrowedAt ?? 0) + 1), Date.now())
      : undefined;
    for (const record of accounts) {
      const { provider: _provider, ...data } = record;
      const key = accountRecordKey(record);
      const entry = selected.get(key);
      const previous = entry?.account ?? ownedCache.get(key);
      if (
        !borrowed &&
        data.reborrowSelector === undefined &&
        previous?.reborrowSelector &&
        sameAccountIdentity(previous, record)
      )
        data.reborrowSelector = previous.reborrowSelector;
      const confirmedAt = borrowedAt ?? entry?.borrowedAt;
      selected.set(key, {
        account: { ...data, provider },
        ...(confirmedAt === undefined ? {} : { borrowedAt: confirmedAt }),
        expired: false,
      });
    }

    const knownRecords = new Set(history.map(entry => ownedRecordKey(entry.account)));
    const active = previousCache.filter(
      account =>
        (!sameAccountProvider(account.provider, provider) &&
          ((account.provider && account.provider.bundleId !== provider.bundleId) ||
            knownRecords.has(ownedRecordKey(account)))) ||
        (!complete && !selected.has(accountRecordKey(account))),
    );
    const entries = [...selected.values()];
    const nextCache = [
      ...active,
      ...entries.filter(entry => !entry.expired).map(entry => entry.account),
    ];
    const nextHistory = [
      ...history.filter(entry => !sameAccountProvider(entry.account.provider, provider)),
      ...entries,
    ];
    const changed =
      JSON.stringify([previousCache, history]) !== JSON.stringify([nextCache, nextHistory]);
    if (changed)
      await chrome.storage.local.set({
        [cacheKey]: nextCache,
        [accountHistoryKey(cacheKey)]: nextHistory,
      });
    if (changed || complete) revisions.set(scope(cacheKey, provider), version + 1);
    return true;
  });
  writes = write.catch(() => {});
  return write;
}

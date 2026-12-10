import {
  accountRecordKey,
  sameAccountIdentity,
  sameAccountProvider,
  type AccountProvider,
} from '../../shared/accountRecords';
import type { BrowserAccountItem, BrowserAccountsData } from '../../shared/types';
import {
  accountCacheVersion,
  readAccountRows,
  readExpiredAccount,
  saveAccountObservation,
} from './accountState';

type AccountResult<T> = {
  success: boolean;
  data?: T;
  error?: string;
  silent?: boolean;
};

interface AccountOperation {
  provider: AccountProvider;
  cacheKey: string;
  invoke(input: unknown, signal?: AbortSignal): Promise<unknown>;
  isCurrent(): Promise<boolean>;
}

function isAccount(value: unknown): value is BrowserAccountItem {
  const account = value as BrowserAccountItem | undefined;
  return !!account && Number.isSafeInteger(account.id) && typeof account.loginId === 'string';
}

export async function readAccounts(operation: AccountOperation, signal?: AbortSignal) {
  const { cacheKey, provider, invoke } = operation;
  return readAccountRows(cacheKey, provider, async accounts => {
    const result = (await invoke({ command: 'normalize', accounts }, signal).catch(
      () => undefined,
    )) as AccountResult<BrowserAccountItem[]> | undefined;
    return result?.success && Array.isArray(result.data) ? result.data.filter(isAccount) : [];
  });
}

const MAX_PAGES = 20;

export async function refreshAccounts(operation: AccountOperation, signal?: AbortSignal) {
  const { cacheKey, provider, invoke, isCurrent } = operation;
  const version = accountCacheVersion(cacheKey, provider);
  const list = async (pageIndex: number) =>
    (await invoke({ command: 'list', pageIndex }, signal)) as AccountResult<BrowserAccountsData>;
  const first = await list(1);
  if (!first.success) return first;
  if (!Array.isArray(first.data?.accountList)) throw new Error('Invalid account list');

  const { totalNum, pagedNum } = first.data;
  const expected =
    typeof totalNum === 'number' && Number.isSafeInteger(totalNum) && totalNum >= 0
      ? totalNum
      : undefined;
  const pages =
    expected !== undefined &&
    typeof pagedNum === 'number' &&
    Number.isSafeInteger(pagedNum) &&
    pagedNum > 0
      ? Math.ceil(expected / pagedNum)
      : 1;
  const accounts = new Map<string, BrowserAccountItem>();
  let consistent = true;
  const add = (rows: BrowserAccountItem[]) => {
    for (const row of rows) {
      if (!isAccount(row) || accounts.has(accountRecordKey(row))) consistent = false;
      else accounts.set(accountRecordKey(row), row);
    }
  };
  add(first.data.accountList);
  for (let pageIndex = 2; pageIndex <= Math.min(pages, MAX_PAGES); pageIndex++) {
    const page = await list(pageIndex).catch(() => undefined);
    if (!page?.success || !Array.isArray(page.data?.accountList) || !page.data.accountList.length) {
      consistent = false;
      break;
    }
    if (page.data.totalNum !== undefined && page.data.totalNum !== expected) consistent = false;
    add(page.data.accountList);
  }
  signal?.throwIfAborted();
  const accountList = [...accounts.values()];
  const complete = consistent && pages <= MAX_PAGES && accountList.length === expected;
  await saveAccountObservation(cacheKey, provider, accountList, { version, isCurrent, complete });
  return { success: true };
}

export async function borrowConfiguredAccount(
  operation: AccountOperation,
  input: unknown,
  account: unknown,
) {
  const { cacheKey, provider, invoke } = operation;
  let command: Record<string, unknown>;
  if (account !== undefined) {
    if (!isAccount(account) || !sameAccountProvider(account.provider, provider))
      throw new Error('Invalid reborrow account');
    const stored = await readExpiredAccount(cacheKey, provider, accountRecordKey(account));
    if (
      !stored ||
      typeof stored.reborrowSelector !== 'string' ||
      !stored.reborrowSelector ||
      stored.reborrowSelector !== account.reborrowSelector ||
      !sameAccountIdentity(stored, account)
    )
      throw new Error('Invalid reborrow account');
    command = { command: 'reborrow', selector: stored.reborrowSelector };
  } else {
    if (typeof input !== 'string' || !input.trim()) throw new Error('Expected an account search');
    command = { command: 'borrow', input: input.trim() };
  }
  // An accepted borrow must persist even if the initiating UI closes.
  const result = (await invoke(command)) as AccountResult<BrowserAccountItem>;
  if (!result.success) return result;
  if (
    !isAccount(result.data) ||
    (isAccount(account) && accountRecordKey(account) !== accountRecordKey(result.data))
  )
    throw new Error('Unexpected borrowed account');
  const borrowed = { ...result.data, provider };
  await saveAccountObservation(cacheKey, provider, [borrowed], { borrowed: true });
  return { ...result, data: borrowed };
}

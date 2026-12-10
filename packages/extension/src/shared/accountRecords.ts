import type { BrowserAccountItem } from './types';

export type AccountProvider = NonNullable<BrowserAccountItem['provider']>;

export const sameAccountProvider = (left: AccountProvider | undefined, right: AccountProvider) =>
  left?.bundleId === right.bundleId && left.revision === right.revision;

export const accountRecordKey = (account: BrowserAccountItem) =>
  JSON.stringify([account.id, account.site]);

export const sameAccountIdentity = (left: BrowserAccountItem, right: BrowserAccountItem) =>
  String(left.principalId ?? '') === String(right.principalId ?? '') &&
  left.loginId === right.loginId;

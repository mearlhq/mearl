/**
 * Session-scoped declarativeNetRequest rules isolated per control session.
 *
 * Rules live in Chrome's DNR session rule table (`999000–999599`) and metadata
 * is persisted in `chrome.storage.session`, so concurrent sessions never touch
 * global DevRules (`1–799999`) or interfere with unrelated user tabs.
 */

import type { RulesResult, SetRuleParams } from '@mearl/browser-core';
import { checkDevRulePermissions } from '../../shared/devRulePermissions';
import {
  buildDevRulePermissionWarnings,
  buildStoredRuleFormFromAgentParams,
  formatStoredRuleForAgent,
  storedFormToRule,
  type StoredRuleForm,
} from '../../shared/devRulesUtils';

export const SESSION_DEV_RULE_ID_MIN = 999000;
export const SESSION_DEV_RULE_ID_MAX = 999599;

const SESSION_RULES_STORAGE_KEY = 'mearlSessionDevRules';

interface SessionRuleBucket {
  tabIds: number[];
  rules: StoredRuleForm[];
  retained?: true;
}

type SessionRulesState = Record<string, SessionRuleBucket>;

let updateQueue: Promise<unknown> = Promise.resolve();
let memoryState: SessionRulesState = {};

export function isSessionDevRuleId(id: number): boolean {
  return Number.isInteger(id) && id >= SESSION_DEV_RULE_ID_MIN && id <= SESSION_DEV_RULE_ID_MAX;
}

function withSessionRulesUpdate<T>(task: () => Promise<T>): Promise<T> {
  const next = updateQueue.catch(() => undefined).then(task);
  updateQueue = next.catch(() => undefined);
  return next;
}

function normalizeTabIds(tabIds: unknown): number[] {
  if (!Array.isArray(tabIds)) return [];
  const unique = new Set<number>();
  for (const id of tabIds) {
    if (Number.isSafeInteger(id) && id >= 0) unique.add(id);
  }
  return [...unique].sort((a, b) => a - b);
}

function sameTabIds(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function toSessionDnrRule(form: StoredRuleForm, tabIds: number[]): chrome.declarativeNetRequest.Rule {
  const rule = storedFormToRule(form);
  return {
    ...rule,
    condition: {
      ...rule.condition,
      tabIds: [...tabIds],
    },
  };
}

async function filterLiveTabIds(tabIds: number[]): Promise<number[]> {
  if (!tabIds.length || !chrome.tabs?.get) return tabIds;
  const checks = await Promise.all(
    tabIds.map(async id => {
      try {
        await chrome.tabs.get(id);
        return id;
      } catch {
        return null;
      }
    }),
  );
  return checks.filter((id): id is number => id !== null);
}

async function readState(): Promise<SessionRulesState> {
  const sessionStorage = chrome.storage?.session;
  if (!sessionStorage?.get) return structuredClone(memoryState);
  const result = await sessionStorage.get(SESSION_RULES_STORAGE_KEY);
  const stored = result?.[SESSION_RULES_STORAGE_KEY];
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  return structuredClone(stored as SessionRulesState);
}

async function writeState(state: SessionRulesState): Promise<void> {
  const next = structuredClone(state);
  const sessionStorage = chrome.storage?.session;
  if (!sessionStorage?.set) {
    memoryState = next;
    return;
  }
  await sessionStorage.set({ [SESSION_RULES_STORAGE_KEY]: next });
  memoryState = next;
}

async function allocateSessionRuleId(state: SessionRulesState): Promise<number> {
  const used = new Set<number>();
  for (const bucket of Object.values(state)) {
    for (const rule of bucket.rules) used.add(rule.id);
  }
  if (chrome.declarativeNetRequest?.getSessionRules) {
    const installed = await chrome.declarativeNetRequest.getSessionRules();
    for (const rule of installed) {
      if (isSessionDevRuleId(rule.id)) used.add(rule.id);
    }
  }
  for (let id = SESSION_DEV_RULE_ID_MIN; id <= SESSION_DEV_RULE_ID_MAX; id += 1) {
    if (!used.has(id)) return id;
  }
  throw new Error(
    `Session rule id overflow: all reserved session rule IDs (${SESSION_DEV_RULE_ID_MIN}-${SESSION_DEV_RULE_ID_MAX}) are in use`,
  );
}

function assertSessionId(sessionId: string): void {
  if (typeof sessionId !== 'string' || !sessionId.trim()) {
    throw new Error('Invalid sessionId: must be a non-empty string');
  }
}

export async function handleSetSessionRule(
  sessionId: string,
  rawTabIds: number[],
  data: SetRuleParams,
): Promise<{
  success: boolean;
  ruleId: number;
  affectedCount: number;
  scope: 'session';
  message: string;
  warnings?: string[];
  missingOrigins?: string[];
}> {
  assertSessionId(sessionId);
  const tabIds = normalizeTabIds(rawTabIds);
  return withSessionRulesUpdate(async () => {
    const state = await readState();
    const bucket: SessionRuleBucket = state[sessionId] ?? { tabIds, rules: [] };
    const previousTabIds = bucket.tabIds;
    const tabsChanged = !sameTabIds(previousTabIds, tabIds);

    if (data?.enabled === false) {
      const { ruleId } = data;
      if (!Number.isSafeInteger(ruleId) || ruleId < 1) {
        throw new Error('Invalid ruleId: must be a positive integer');
      }
      const rule = bucket.rules.find(item => item.id === ruleId);
      if (!rule) {
        return {
          success: true,
          ruleId,
          affectedCount: 0,
          scope: 'session',
          message: `Session rule #${ruleId} not found.`,
        };
      }
      const remaining = bucket.rules.filter(item => item.id !== ruleId);
      const removeIds = tabsChanged ? bucket.rules.map(item => item.id) : [ruleId];
      const addRules =
        tabsChanged && tabIds.length > 0
          ? remaining.map(item => toSessionDnrRule(item, tabIds))
          : [];
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: removeIds,
        ...(addRules.length ? { addRules } : {}),
      });
      if (remaining.length === 0) delete state[sessionId];
      else state[sessionId] = { tabIds, rules: remaining };
      try {
        await writeState(state);
      } catch (error) {
        await chrome.declarativeNetRequest
          .updateSessionRules({
            removeRuleIds: bucket.rules.map(item => item.id),
            ...(previousTabIds.length > 0
              ? { addRules: bucket.rules.map(item => toSessionDnrRule(item, previousTabIds)) }
              : {}),
          })
          .catch(() => {});
        throw error;
      }
      return {
        success: true,
        ruleId,
        affectedCount: 1,
        scope: 'session',
        message: `Session rule #${ruleId} removed.`,
      };
    }

    const newRuleId = await allocateSessionRuleId(state);
    const hasChromeRegexCheck =
      tabIds.length === 0 && typeof chrome.declarativeNetRequest?.isRegexSupported === 'function';
    const newRule = buildStoredRuleFormFromAgentParams(
      newRuleId,
      data,
      'Session rule added via Mearl',
      { validateRegex: tabIds.length === 0 && !hasChromeRegexCheck },
    );
    if (hasChromeRegexCheck) {
      const check = await chrome.declarativeNetRequest.isRegexSupported({
        regex: newRule.regexFilter,
      });
      if (!check.isSupported) {
        throw new Error(
          `Invalid filter: ${check.reason ?? 'filter is not a supported regular expression'}`,
        );
      }
    }
    const permissions = await checkDevRulePermissions([newRule]);
    const warnings = buildDevRulePermissionWarnings(permissions);

    const nextRules = [...bucket.rules, newRule];
    const removeIds = tabsChanged ? bucket.rules.map(item => item.id) : [];
    const addRules =
      tabIds.length > 0
        ? (tabsChanged ? nextRules : [newRule]).map(item => toSessionDnrRule(item, tabIds))
        : [];
    if (removeIds.length || addRules.length) {
      await chrome.declarativeNetRequest.updateSessionRules({
        ...(removeIds.length ? { removeRuleIds: removeIds } : {}),
        ...(addRules.length ? { addRules } : {}),
      });
    }

    state[sessionId] = { tabIds, rules: nextRules };
    try {
      await writeState(state);
    } catch (error) {
      await chrome.declarativeNetRequest
        .updateSessionRules({
          removeRuleIds: nextRules.map(item => item.id),
          ...(previousTabIds.length > 0 && bucket.rules.length > 0
            ? { addRules: bucket.rules.map(item => toSessionDnrRule(item, previousTabIds)) }
            : {}),
        })
        .catch(() => {});
      throw error;
    }

    return {
      success: true,
      ruleId: newRuleId,
      affectedCount: 1,
      scope: 'session',
      message: `Session rule #${newRuleId} active for this session.${warnings.length ? ' Host permissions need attention; see warnings.' : ''}`,
      ...(warnings.length ? { warnings } : {}),
      ...(permissions.missingOrigins.length ? { missingOrigins: permissions.missingOrigins } : {}),
    };
  });
}

export async function handleGetSessionRules(sessionId: string): Promise<RulesResult> {
  assertSessionId(sessionId);
  return withSessionRulesUpdate(async () => {
    const state = await readState();
    const rules = state[sessionId]?.rules ?? [];
    return {
      enabled: true,
      scope: 'session',
      rules: rules.map(formatStoredRuleForAgent),
    };
  });
}

export async function syncSessionRuleTabs(
  sessionId: string,
  rawTabIds: number[],
): Promise<{ updated: boolean }> {
  assertSessionId(sessionId);
  const tabIds = normalizeTabIds(rawTabIds);
  return withSessionRulesUpdate(async () => {
    const state = await readState();
    const bucket = state[sessionId];
    if (!bucket || bucket.rules.length === 0) return { updated: false };
    if (sameTabIds(bucket.tabIds, tabIds)) return { updated: false };
    const removeRuleIds = bucket.rules.map(item => item.id);
    const addRules =
      tabIds.length > 0 ? bucket.rules.map(item => toSessionDnrRule(item, tabIds)) : [];
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds,
      ...(addRules.length ? { addRules } : {}),
    });
    state[sessionId] = { ...bucket, tabIds };
    await writeState(state);
    return { updated: true };
  });
}

export async function cleanupSessionRules(
  sessionId: string,
  options?: { preserveTabIds?: number[] },
): Promise<{ removed: number }> {
  assertSessionId(sessionId);
  const requestedPreserveTabIds = normalizeTabIds(options?.preserveTabIds);
  return withSessionRulesUpdate(async () => {
    const state = await readState();
    const bucket = state[sessionId];
    if (!bucket) return { removed: 0 };
    const ruleIds = bucket.rules.map(item => item.id);
    const livePreserveTabIds =
      requestedPreserveTabIds.length > 0 ? await filterLiveTabIds(requestedPreserveTabIds) : [];
    if (livePreserveTabIds.length > 0 && bucket.rules.length > 0) {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: ruleIds,
        addRules: bucket.rules.map(item => toSessionDnrRule(item, livePreserveTabIds)),
      });
      delete state[sessionId];
      state[`retained:${sessionId}`] = {
        tabIds: livePreserveTabIds,
        rules: bucket.rules,
        retained: true,
      };
      await writeState(state);
      return { removed: 0 };
    }
    if (ruleIds.length > 0) {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds });
    }
    delete state[sessionId];
    await writeState(state);
    return { removed: ruleIds.length };
  });
}

export async function cleanupClosedTabSessionRules(tabId: number): Promise<void> {
  if (!Number.isSafeInteger(tabId) || tabId < 0) return;
  await withSessionRulesUpdate(async () => {
    const state = await readState();
    let changed = false;
    const removeRuleIds: number[] = [];
    const addRules: chrome.declarativeNetRequest.Rule[] = [];
    for (const [key, bucket] of Object.entries(state)) {
      if (!bucket.tabIds.includes(tabId)) continue;
      changed = true;
      const nextTabIds = bucket.tabIds.filter(id => id !== tabId);
      for (const rule of bucket.rules) removeRuleIds.push(rule.id);
      if (nextTabIds.length === 0 && bucket.retained) {
        delete state[key];
        continue;
      }
      bucket.tabIds = nextTabIds;
      if (nextTabIds.length > 0) {
        for (const rule of bucket.rules) addRules.push(toSessionDnrRule(rule, nextTabIds));
      }
    }
    if (!changed) return;
    if (removeRuleIds.length || addRules.length) {
      await chrome.declarativeNetRequest.updateSessionRules({
        ...(removeRuleIds.length ? { removeRuleIds } : {}),
        ...(addRules.length ? { addRules } : {}),
      });
    }
    await writeState(state);
  });
}

export async function clearAllSessionRules(): Promise<void> {
  await withSessionRulesUpdate(async () => {
    const state = await readState();
    const removeRuleIds = new Set<number>();
    for (const bucket of Object.values(state)) {
      for (const rule of bucket.rules) removeRuleIds.add(rule.id);
    }
    if (chrome.declarativeNetRequest?.getSessionRules) {
      const installed = await chrome.declarativeNetRequest.getSessionRules();
      for (const rule of installed) {
        if (isSessionDevRuleId(rule.id)) removeRuleIds.add(rule.id);
      }
    }
    if (removeRuleIds.size > 0) {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [...removeRuleIds] });
    }
    await writeState({});
  });
}

export async function listSessionDevRuleForms(): Promise<StoredRuleForm[]> {
  const state = await readState();
  return Object.values(state).flatMap(bucket => bucket.rules);
}

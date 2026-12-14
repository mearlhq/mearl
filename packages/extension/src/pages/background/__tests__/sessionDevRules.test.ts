import { beforeEach, describe, expect, it, vi } from 'vitest';

const permissionMocks = vi.hoisted(() => ({
  checkDevRulePermissions: vi.fn(),
}));

vi.mock('../../../shared/devRulePermissions', () => permissionMocks);

import {
  SESSION_DEV_RULE_ID_MIN,
  cleanupClosedTabSessionRules,
  cleanupSessionRules,
  clearAllSessionRules,
  handleGetSessionRules,
  handleSetSessionRule,
  syncSessionRuleTabs,
} from '../sessionDevRules';

describe('sessionDevRules', () => {
  let installedRules: Map<number, chrome.declarativeNetRequest.Rule>;
  let sessionStorageData: Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    installedRules = new Map();
    sessionStorageData = {};
    permissionMocks.checkDevRulePermissions.mockResolvedValue({
      missingOrigins: [],
      hasUnscopedRules: false,
    });
    (globalThis as any).chrome = {
      declarativeNetRequest: {
        getSessionRules: vi.fn(async () => structuredClone([...installedRules.values()])),
        updateSessionRules: vi.fn(async ({ removeRuleIds = [], addRules = [] }) => {
          for (const id of removeRuleIds) installedRules.delete(id);
          for (const rule of addRules) installedRules.set(rule.id, structuredClone(rule));
        }),
      },
      storage: {
        session: {
          get: vi.fn(async (key: string) => ({ [key]: structuredClone(sessionStorageData[key]) })),
          set: vi.fn(async (patch: Record<string, unknown>) => {
            Object.assign(sessionStorageData, structuredClone(patch));
          }),
        },
      },
    };
  });

  it('isolates rules per session and scopes DNR session rules strictly to session tabIds', async () => {
    const first = await handleSetSessionRule('s_a', [10, 11], {
      actionType: 'modifyHeaders',
      filter: '^https://api\\.example\\.test/',
      requestHeaders: [{ header: 'X-Session', operation: 'set', value: 'A' }],
    });
    const second = await handleSetSessionRule('s_b', [20], {
      actionType: 'block',
      filter: '^https://blocked\\.example\\.test/',
    });

    expect(first.ruleId).toBe(SESSION_DEV_RULE_ID_MIN);
    expect(second.ruleId).toBe(SESSION_DEV_RULE_ID_MIN + 1);
    expect(first.scope).toBe('session');
    expect(installedRules.get(first.ruleId)?.condition.tabIds).toEqual([10, 11]);
    expect(installedRules.get(second.ruleId)?.condition.tabIds).toEqual([20]);

    expect((await handleGetSessionRules('s_a')).rules).toHaveLength(1);
    expect((await handleGetSessionRules('s_b')).rules).toHaveLength(1);
    expect((await handleGetSessionRules('s_a')).rules[0]?.ruleId).toBe(first.ruleId);

    // Deleting a rule belonging to another session is a no-op.
    const crossDelete = await handleSetSessionRule('s_a', [10, 11], {
      enabled: false,
      ruleId: second.ruleId,
    });
    expect(crossDelete.affectedCount).toBe(0);
    expect(installedRules.has(second.ruleId)).toBe(true);
  });

  it('defers DNR installation when a session has no tabs and activates rules once a tab joins', async () => {
    const added = await handleSetSessionRule('s_empty', [], {
      actionType: 'block',
      filter: '^https://ads\\.example\\.test/',
    });
    expect(installedRules.has(added.ruleId)).toBe(false);
    expect((await handleGetSessionRules('s_empty')).rules).toHaveLength(1);

    await syncSessionRuleTabs('s_empty', [42]);
    expect(installedRules.get(added.ruleId)?.condition.tabIds).toEqual([42]);

    await syncSessionRuleTabs('s_empty', [42, 43]);
    expect(installedRules.get(added.ruleId)?.condition.tabIds).toEqual([42, 43]);
  });

  it('cleans up session rules on end and supports retained tabIds until closed', async () => {
    const added = await handleSetSessionRule('s_keep', [5, 6], {
      actionType: 'block',
      filter: '^https://track\\.example\\.test/',
    });
    await cleanupSessionRules('s_keep', { preserveTabIds: [6] });
    expect((await handleGetSessionRules('s_keep')).rules).toEqual([]);
    expect(installedRules.get(added.ruleId)?.condition.tabIds).toEqual([6]);

    await cleanupClosedTabSessionRules(6);
    expect(installedRules.has(added.ruleId)).toBe(false);
  });

  it('removes all session rules on cleanup without preserved tabs or global clearAllSessionRules', async () => {
    const a = await handleSetSessionRule('s_1', [1], {
      actionType: 'block',
      filter: '^https://a\\.example\\.test/',
    });
    const b = await handleSetSessionRule('s_2', [2], {
      actionType: 'block',
      filter: '^https://b\\.example\\.test/',
    });

    await cleanupSessionRules('s_1');
    expect(installedRules.has(a.ruleId)).toBe(false);
    expect(installedRules.has(b.ruleId)).toBe(true);

    await clearAllSessionRules();
    expect(installedRules.size).toBe(0);
  });

  it('drops already-closed tabs when preserving session rules and validates deferred rules', async () => {
    (globalThis as any).chrome.tabs = {
      get: vi.fn(async (tabId: number) => {
        if (tabId === 6) return { id: 6, url: 'https://live.example/' };
        throw new Error('No tab with id');
      }),
    };
    const added = await handleSetSessionRule('s_stale', [5, 6], {
      actionType: 'block',
      filter: '^https://track\\.example\\.test/',
    });
    await cleanupSessionRules('s_stale', { preserveTabIds: [5] });
    expect(installedRules.has(added.ruleId)).toBe(false);

    await expect(
      handleSetSessionRule('s_bad', [], {
        actionType: 'block',
        filter: '[unclosed',
      }),
    ).rejects.toThrow(/valid regular expression/);
    await expect(
      handleSetSessionRule('s_bad', [], {
        actionType: 'modifyHeaders',
        filter: '^https://api\\.example\\.test/',
      }),
    ).rejects.toThrow(/requestHeaders or responseHeaders/);
    expect((await handleGetSessionRules('s_bad')).rules).toEqual([]);
  });
});

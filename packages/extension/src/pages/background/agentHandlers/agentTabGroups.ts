import type { ControlSource } from '@mearl/browser-core';
import { t } from '../../../shared/i18n';
import { getDedicatedWorkWindowId, isAgentDedicatedWindowEnabled } from './agentWorkWindow';

const AGENT_GROUP_TITLE = 'Mearl';
const LOCAL_AGENT_GROUP_COLOR: chrome.tabGroups.ColorEnum = 'blue';
const REMOTE_AGENT_GROUP_COLOR: chrome.tabGroups.ColorEnum = 'purple';
const USER_GROUP_COLOR: chrome.tabGroups.ColorEnum = 'orange';
type GroupCollapseMode = boolean | 'on-create';
let groupQueue: Promise<void> = Promise.resolve();
const workWindowIds = new Map<boolean, number>();

function userGroupTitle(): string {
  return t('agentUserTabGroup');
}

function managedGroupColor(
  title: string,
  controlSource: ControlSource = 'local',
): chrome.tabGroups.ColorEnum {
  if (title !== AGENT_GROUP_TITLE) return USER_GROUP_COLOR;
  return controlSource === 'remote' ? REMOTE_AGENT_GROUP_COLOR : LOCAL_AGENT_GROUP_COLOR;
}

async function getAgentGroups(incognito?: boolean): Promise<chrome.tabGroups.TabGroup[]> {
  const groups = await chrome.tabGroups.query({});
  const managed = groups
    .filter(group => group.title === AGENT_GROUP_TITLE || group.title === userGroupTitle())
    .sort((a, b) => a.id - b.id);
  if (incognito === undefined) return managed;
  const matching: chrome.tabGroups.TabGroup[] = [];
  for (const group of managed) {
    const [tab] = await chrome.tabs.query({ groupId: group.id });
    if (Boolean(tab?.incognito) === incognito) matching.push(group);
  }
  return matching;
}

function selectWorkWindow(
  groups: chrome.tabGroups.TabGroup[],
  incognito: boolean,
): number | undefined {
  const selected =
    groups.find(group => group.windowId === workWindowIds.get(incognito)) ??
    groups.find(group => group.title === AGENT_GROUP_TITLE) ??
    groups[0];
  if (selected) workWindowIds.set(incognito, selected.windowId);
  else workWindowIds.delete(incognito);
  return selected?.windowId;
}

export async function getAgentGroupWindowId(incognito = false): Promise<number | undefined> {
  if (await isAgentDedicatedWindowEnabled()) {
    const dedicatedId = await getDedicatedWorkWindowId(incognito);
    if (dedicatedId !== undefined) return dedicatedId;
  }
  if (!chrome.tabGroups?.query) return undefined;
  try {
    return selectWorkWindow(await getAgentGroups(incognito), incognito);
  } catch {
    return undefined;
  }
}

async function setGroupCollapsed(
  groupId: number,
  windowId: number,
  tabIds: number[],
  collapsed: boolean,
): Promise<void> {
  if (collapsed) {
    const tabs = await chrome.tabs.query({ windowId });
    const active = tabs.find(tab => tab.active);
    if (active?.groupId === groupId) {
      // Keep a page the user is already viewing open. A newly presented
      // automation page can yield to another tab before its group folds.
      if (!tabIds.includes(active.id!)) return;
      const outside =
        tabs.find(tab => tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE) ??
        tabs.find(tab => tab.groupId !== groupId);
      if (outside?.id === undefined) return;
      await chrome.tabs.update(outside.id, { active: true });
    }
  }
  await chrome.tabGroups.update(groupId, { collapsed });
}

function resolveTargetCollapsed(
  collapsed: GroupCollapseMode | undefined,
  existing: chrome.tabGroups.TabGroup | undefined,
  tabs: chrome.tabs.Tab[],
  inDedicatedWindow = false,
): boolean | undefined {
  if (inDedicatedWindow) {
    if (collapsed === 'on-create') return existing?.collapsed ? false : undefined;
    if (collapsed === true) return false;
    return collapsed;
  }
  if (collapsed !== 'on-create') return collapsed;
  if (!existing || (existing.collapsed && tabs.some(tab => tab.active))) return true;
  return undefined;
}

/** Both managed groups share one window; duplicate groups contribute their tabs to the survivor. */
async function groupManagedTabs(
  tabs: chrome.tabs.Tab[],
  title: string,
  collapsed?: GroupCollapseMode,
  controlSource?: ControlSource,
): Promise<void> {
  const incognito = Boolean(tabs[0].incognito);
  const dedicatedWindowId = (await isAgentDedicatedWindowEnabled())
    ? await getDedicatedWorkWindowId(incognito)
    : undefined;
  const groups = await getAgentGroups(incognito);
  const windowId = dedicatedWindowId ?? selectWorkWindow(groups, incognito) ?? tabs[0].windowId;
  const inDedicatedWindow = dedicatedWindowId !== undefined && windowId === dedicatedWindowId;
  workWindowIds.set(incognito, windowId);
  for (const groupTitle of [AGENT_GROUP_TITLE, userGroupTitle()]) {
    const matches = (await getAgentGroups(incognito)).filter(group => group.title === groupTitle);
    const existing = matches.find(group => group.windowId === windowId) ?? matches[0];
    if (existing && existing.windowId !== windowId) {
      await chrome.tabGroups.move(existing.id, { windowId, index: -1 });
    }
    const joining = new Set(groupTitle === title ? tabs.map(tab => tab.id!) : []);
    for (const duplicate of matches) {
      if (duplicate.id === existing?.id) continue;
      for (const tab of await chrome.tabs.query({ groupId: duplicate.id })) {
        if (tab.id !== undefined) joining.add(tab.id);
      }
    }
    let groupId = existing?.id;
    if (joining.size > 0) {
      const tabIds = [...joining];
      const moving: number[] = [];
      for (const tabId of tabIds) {
        const tab = await chrome.tabs.get(tabId);
        if (tab.windowId !== windowId) moving.push(tabId);
      }
      if (moving.length) await chrome.tabs.move(moving, { windowId, index: -1 });
      groupId = await chrome.tabs.group({
        tabIds,
        ...(existing ? { groupId: existing.id } : { createProperties: { windowId } }),
      });
      if (!existing) {
        await chrome.tabGroups.update(groupId, {
          title: groupTitle,
          color: managedGroupColor(groupTitle, controlSource),
        });
      } else if (
        groupTitle === AGENT_GROUP_TITLE &&
        groupTitle === title &&
        controlSource !== undefined
      ) {
        const targetColor = managedGroupColor(groupTitle, controlSource);
        if (existing.color !== targetColor) {
          await chrome.tabGroups.update(groupId, { color: targetColor });
        }
      }
    }
    if (groupId !== undefined && groupTitle === title) {
      const targetCollapsed = resolveTargetCollapsed(collapsed, existing, tabs, inDedicatedWindow);
      if (targetCollapsed !== undefined) {
        await setGroupCollapsed(
          groupId,
          windowId,
          tabs.map(tab => tab.id!),
          targetCollapsed,
        );
      }
    }
  }
}

/** Group creation is serialized so concurrent tasks share the same managed groups. */
export function addTabsToNamedGroup(
  tabIds: number[],
  title: string,
  collapsed?: GroupCollapseMode,
  controlSource?: ControlSource,
): Promise<void> {
  groupQueue = groupQueue
    .catch(() => {})
    .then(async () => {
      if (!chrome.tabGroups?.query || !chrome.tabs.group) return;
      const tabs: chrome.tabs.Tab[] = [];
      for (const tabId of tabIds) {
        const tab = await chrome.tabs.get(tabId).catch(() => undefined);
        if (tab) tabs.push(tab);
      }
      if (tabs.length === 0) return;
      if (title === AGENT_GROUP_TITLE || title === userGroupTitle()) {
        try {
          for (const incognito of new Set(tabs.map(tab => Boolean(tab.incognito)))) {
            await groupManagedTabs(
              tabs.filter(tab => Boolean(tab.incognito) === incognito),
              title,
              collapsed,
              controlSource,
            );
          }
        } catch (error) {
          console.warn('[AgentBridge] Failed to organize agent tabs:', error);
        }
        return;
      }
      const windows = new Map<number, number[]>();
      for (const tab of tabs) {
        const ids = windows.get(tab.windowId) ?? [];
        ids.push(tab.id!);
        windows.set(tab.windowId, ids);
      }
      for (const [windowId, ids] of windows) {
        try {
          const groups = await chrome.tabGroups.query({ title, windowId });
          const existing = groups.find(group => group.title === title);
          const groupId = await chrome.tabs.group({
            tabIds: ids,
            ...(existing ? { groupId: existing.id } : { createProperties: { windowId } }),
          });
          if (!existing) await chrome.tabGroups.update(groupId, { title });
          const targetCollapsed = resolveTargetCollapsed(
            collapsed,
            existing,
            tabs.filter(tab => tab.windowId === windowId),
          );
          if (targetCollapsed !== undefined) {
            await setGroupCollapsed(groupId, windowId, ids, targetCollapsed);
          }
        } catch (error) {
          console.warn('[AgentBridge] Failed to organize agent tabs:', error);
        }
      }
    });
  return groupQueue;
}

export function groupOpenedAgentTab(
  tabId: number,
  group?: string,
  foreground = false,
  controlSource: ControlSource = 'local',
): Promise<void> {
  return addTabsToNamedGroup(
    [tabId],
    group?.trim() ?? (foreground ? userGroupTitle() : AGENT_GROUP_TITLE),
    group === undefined ? (foreground ? false : 'on-create') : undefined,
    controlSource,
  );
}

/** Place an ungrouped controlled tab in the Mearl group without disturbing custom groups or focus. */
export async function groupControlledAgentTab(
  tabId: number | null | undefined,
  controlSource: ControlSource = 'local',
): Promise<void> {
  if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 0) return;
  if (!chrome.tabGroups?.query || !chrome.tabs.group) return;
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab || (tab.groupId !== undefined && tab.groupId >= 0)) return;
  await addTabsToNamedGroup([tabId], AGENT_GROUP_TITLE, undefined, controlSource);
}

export async function handoffAgentTabGroups(tabIds: number[]): Promise<void> {
  if (!chrome.tabGroups?.query) return;
  try {
    const managed: number[] = [];
    const groupIds = new Set((await getAgentGroups()).map(group => group.id));
    for (const tabId of tabIds) {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      if (tab && groupIds.has(tab.groupId)) managed.push(tabId);
    }
    await addTabsToNamedGroup(managed, userGroupTitle(), false);
  } catch (error) {
    console.warn('[AgentBridge] Failed to present agent tab groups:', error);
  }
}

export async function resumeAgentTabGroups(
  tabIds: number[],
  controlSource: ControlSource = 'local',
): Promise<void> {
  if (!chrome.tabGroups?.query) return;
  try {
    const groups = await chrome.tabGroups.query({ title: userGroupTitle() });
    const groupIds = new Set(
      groups.filter(group => group.title === userGroupTitle()).map(group => group.id),
    );
    const returning: number[] = [];
    for (const tabId of tabIds) {
      const tab = await chrome.tabs.get(tabId).catch(() => undefined);
      if (tab && groupIds.has(tab.groupId)) returning.push(tabId);
    }
    await addTabsToNamedGroup(returning, AGENT_GROUP_TITLE, true, controlSource);
  } catch (error) {
    console.warn('[AgentBridge] Failed to restore agent tab groups:', error);
  }
}

/**
 * Detach tabs from Mearl-managed groups before closing or releasing them.
 * Chrome archives auto-saved tab groups as empty bookmark-bar entries when their
 * last tab is closed directly, whereas ungrouping first destroys the empty group.
 */
export function ungroupManagedAgentTabs(tabIds: number[]): Promise<void> {
  const unique = [...new Set(tabIds.filter(id => Number.isInteger(id) && id >= 0))];
  if (unique.length === 0) return Promise.resolve();
  groupQueue = groupQueue
    .catch(() => {})
    .then(async () => {
      if (!chrome.tabGroups?.query || !chrome.tabs.ungroup) return;
      try {
        const groupIds = new Set((await getAgentGroups()).map(group => group.id));
        if (groupIds.size === 0) return;
        const managed: number[] = [];
        for (const tabId of unique) {
          const tab = await chrome.tabs.get(tabId).catch(() => undefined);
          if (tab && groupIds.has(tab.groupId)) managed.push(tabId);
        }
        if (managed.length === 0) return;
        try {
          await chrome.tabs.ungroup(managed);
        } catch (error) {
          if (managed.length === 1) throw error;
          await Promise.allSettled(managed.map(id => chrome.tabs.ungroup(id)));
        }
      } catch (error) {
        console.warn('[AgentBridge] Failed to ungroup managed agent tabs:', error);
      }
    });
  return groupQueue;
}

/** Page-created tabs inherit the presentation of their Mearl opener. */
export async function groupAgentNavigationTarget(
  details: Pick<chrome.webNavigation.WebNavigationSourceCallbackDetails, 'sourceTabId' | 'tabId'>,
  fromAgentAction = false,
  controlSource?: ControlSource,
): Promise<void> {
  if (!chrome.tabGroups?.get) return;
  try {
    const opener = await chrome.tabs.get(details.sourceTabId);
    const group = opener.groupId < 0 ? undefined : await chrome.tabGroups.get(opener.groupId);
    if (group?.title === AGENT_GROUP_TITLE) {
      await addTabsToNamedGroup([details.tabId], AGENT_GROUP_TITLE, group.collapsed);
    } else if (group?.title === userGroupTitle()) {
      await groupOpenedAgentTab(details.tabId, undefined, true);
    } else if (fromAgentAction) {
      await groupOpenedAgentTab(details.tabId, undefined, false, controlSource);
    }
  } catch (error) {
    console.warn('[AgentBridge] Failed to group opened page:', error);
  }
}

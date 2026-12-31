import type { AgentChatEvent, AgentChatProviderDescriptor } from '@mearl/browser-core';
import { conversationEventsForStorage } from './conversationEvents';
import type { AgentChatTabBindingSnapshot } from '../../shared/agentChatTabBindings';
import type { TabChatState, TabChatGroup } from './agentChatState';

export const STORAGE_KEY = 'agentChatSidepanelStateV2';
export const LEGACY_STORAGE_KEY = 'agentChatSidepanelStateV1';
const TAB_STORAGE_KEY_PREFIX = 'agentChatSidepanelTabStateV4:';
const LEGACY_TAB_STORAGE_KEY_PREFIX = 'agentChatSidepanelTabStateV3:';
export const TOOLBOX_SCOPE_STORAGE_KEY_PREFIX = 'agentChatToolboxScopeStateV1:';
export const LAST_USED_PROVIDER_STORAGE_KEY = 'agentChatSidepanelLastUsedProviderV1';
const PROVIDERS_CACHE_KEY = 'mearl.agentChat.providersCache';
const MAX_PERSISTED_CHARS = 1_500_000;

export function readCachedAgentChatProviders(): {
  providers: AgentChatProviderDescriptor[];
  defaultProviderId: string;
} {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PROVIDERS_CACHE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.providers)) {
      return { providers: [], defaultProviderId: 'codex' };
    }
    const providers = parsed.providers.filter(
      (item: unknown): item is AgentChatProviderDescriptor =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as AgentChatProviderDescriptor).id === 'string' &&
        typeof (item as AgentChatProviderDescriptor).name === 'string' &&
        Boolean((item as AgentChatProviderDescriptor).capabilities),
    );
    const defaultProviderId =
      typeof parsed.defaultProviderId === 'string' &&
      providers.some(
        (provider: AgentChatProviderDescriptor) => provider.id === parsed.defaultProviderId,
      )
        ? parsed.defaultProviderId
        : providers.find((provider: AgentChatProviderDescriptor) => provider.available)?.id ||
          providers[0]?.id ||
          'codex';
    return { providers, defaultProviderId };
  } catch {
    return { providers: [], defaultProviderId: 'codex' };
  }
}

export function writeCachedAgentChatProviders(
  providers: AgentChatProviderDescriptor[],
  defaultProviderId: string,
): void {
  try {
    window.localStorage.setItem(
      PROVIDERS_CACHE_KEY,
      JSON.stringify({ providers, defaultProviderId }),
    );
  } catch {
    // 存储不可用时仅依赖实时宿主响应。
  }
}
export interface PersistedTabChatState {
  providerId: string;
  providerSessionId?: string;
  ephemeral?: boolean;
  cwd?: string;
  events?: AgentChatEvent[];
  conversationEvents?: AgentChatEvent[];
  updatedAt?: number;
}

export interface PersistedTabChatGroup {
  version: 1;
  activeProviderId: string;
  chats: Record<string, PersistedTabChatState>;
}

interface PersistedChatStore {
  version: 2;
  chats: Record<string, PersistedTabChatState>;
}

type LegacyPersistedChatState = PersistedTabChatState;

export function tabStorageKey(tabId: number): string {
  return `${TAB_STORAGE_KEY_PREFIX}${tabId}`;
}

export function legacyTabStorageKey(tabId: number): string {
  return `${LEGACY_TAB_STORAGE_KEY_PREFIX}${tabId}`;
}

function persistedChatState(chat: TabChatState): PersistedTabChatState {
  return {
    providerId: chat.providerId,
    ...(chat.session?.providerSessionId || chat.providerSessionId
      ? { providerSessionId: chat.session?.providerSessionId || chat.providerSessionId }
      : {}),
    ...(chat.session?.ephemeral !== undefined || chat.ephemeral !== undefined
      ? { ephemeral: chat.session?.ephemeral ?? chat.ephemeral }
      : {}),
    ...(chat.session?.cwd || chat.cwd ? { cwd: chat.session?.cwd || chat.cwd } : {}),
    events: rawEventsForStorage(chat.events),
    conversationEvents: conversationEventsForStorage(chat.conversationEvents),
    updatedAt: chat.updatedAt,
  };
}

export function persistedChatGroup(group: TabChatGroup): PersistedTabChatGroup {
  return {
    version: 1,
    activeProviderId: group.activeProviderId,
    chats: Object.fromEntries(
      Object.entries(group.chats).map(([providerId, chat]) => [
        providerId,
        persistedChatState(chat),
      ]),
    ),
  };
}

function rawEventsForStorage(events: AgentChatEvent[]): AgentChatEvent[] {
  const selected: AgentChatEvent[] = [];
  let totalChars = 0;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    const serialized = JSON.stringify(event);
    if (serialized.length > MAX_PERSISTED_CHARS && selected.length === 0) {
      selected.push({
        ...event,
        params: { truncated: true, originalChars: serialized.length },
      });
      break;
    }
    if (totalChars + serialized.length > MAX_PERSISTED_CHARS) break;
    selected.push(event);
    totalChars += serialized.length;
  }
  return selected.reverse();
}

export function readStoredConversations(
  stored: Record<string, unknown>,
  openTabs: chrome.tabs.Tab[],
  bindingSnapshot: AgentChatTabBindingSnapshot,
  activeTabId: number,
  contextWindowId: number | null,
) {
  const savedStore = stored[STORAGE_KEY] as PersistedChatStore | undefined;
  const legacy = stored[LEGACY_STORAGE_KEY] as LegacyPersistedChatState | undefined;
  const openTabIds = new Set(openTabs.flatMap(tab => (typeof tab.id === 'number' ? [tab.id] : [])));
  const ownedTabIds = new Set(
    openTabs.flatMap(tab =>
      typeof tab.id === 'number' && tab.windowId === contextWindowId ? [tab.id] : [],
    ),
  );
  const openBindingEntries = Object.entries(bindingSnapshot.bindings).filter(([tabKey]) =>
    openTabIds.has(Number(tabKey)),
  );
  const allBoundOwnerTabIds = new Set(openBindingEntries.map(([, binding]) => binding.ownerTabId));
  const ownedConversationTabIds = new Set(
    [...ownedTabIds].map(tabId => bindingSnapshot.bindings[String(tabId)]?.ownerTabId ?? tabId),
  );
  const allLegacyChats =
    savedStore?.version === 2
      ? savedStore.chats
      : legacy?.providerId
        ? { [String(activeTabId)]: legacy }
        : {};
  const persistedGroups: Record<string, PersistedTabChatGroup> = Object.fromEntries(
    Object.entries(allLegacyChats)
      .filter(([tabKey]) => ownedConversationTabIds.has(Number(tabKey)))
      .map(([tabKey, saved]) => [
        tabKey,
        {
          version: 1 as const,
          activeProviderId: saved.providerId,
          chats: { [saved.providerId]: saved },
        },
      ]),
  );
  const obsoleteStorageKeys: string[] = [];

  for (const [key, value] of Object.entries(stored)) {
    const isCurrentGroup = key.startsWith(TAB_STORAGE_KEY_PREFIX);
    const isLegacyTabChat = key.startsWith(LEGACY_TAB_STORAGE_KEY_PREFIX);
    if (!isCurrentGroup && !isLegacyTabChat) continue;
    const prefix = isCurrentGroup ? TAB_STORAGE_KEY_PREFIX : LEGACY_TAB_STORAGE_KEY_PREFIX;
    const tabId = Number(key.slice(prefix.length));
    if (!Number.isInteger(tabId) || (!openTabIds.has(tabId) && !allBoundOwnerTabIds.has(tabId))) {
      obsoleteStorageKeys.push(key);
      continue;
    }
    if (!ownedConversationTabIds.has(tabId)) continue;
    if (isCurrentGroup) {
      const saved = value as PersistedTabChatGroup | undefined;
      if (saved?.version === 1 && saved.activeProviderId && saved.chats) {
        persistedGroups[String(tabId)] = saved;
      }
    } else {
      const saved = value as PersistedTabChatState | undefined;
      if (saved?.providerId && !persistedGroups[String(tabId)]) {
        persistedGroups[String(tabId)] = {
          version: 1,
          activeProviderId: saved.providerId,
          chats: { [saved.providerId]: saved },
        };
      }
      obsoleteStorageKeys.push(key);
    }
  }

  for (const tabKey of Object.keys(persistedGroups)) {
    const tabId = Number(tabKey);
    if (!Number.isInteger(tabId) || !ownedConversationTabIds.has(tabId)) {
      delete persistedGroups[tabKey];
    }
  }

  return {
    openTabIds,
    ownedTabIds,
    openBindingEntries,
    ownedConversationTabIds,
    persistedGroups,
    obsoleteStorageKeys,
    allLegacyChats,
  };
}

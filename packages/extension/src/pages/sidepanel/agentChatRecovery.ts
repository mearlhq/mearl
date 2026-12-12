import type { AgentChatEvent, AgentChatSession } from '@mearl/browser-core';
import { t } from '../panel/utils/i18n';
import { rebuildConversationEvents } from './conversationEvents';
import {
  AGENT_CHAT_MAX_RAW_EVENTS,
  EMPTY_EVENTS,
  type TabChatState,
  type TabChatGroup,
  mergeEvents,
  createEmptyChat,
  remapEvents,
} from './agentChatState';
import type { readStoredConversations } from './agentChatStorage';

const sessionKey = (tabId: number, providerId: string) => `${tabId}:${providerId}`;

export function selectChatSessions(
  sessions: AgentChatSession[],
  {
    persistedGroups,
    openBindingEntries,
    ownedConversationTabIds,
  }: ReturnType<typeof readStoredConversations>,
) {
  const selectedSessions = new Map<string, { tabId: number; session: AgentChatSession }>();
  const boundSessions = new Map<number, AgentChatSession>();
  for (const [tabKey, group] of Object.entries(persistedGroups)) {
    const tabId = Number(tabKey);
    for (const saved of Object.values(group.chats)) {
      if (!saved.providerSessionId) continue;
      const runtimeSession = sessions
        .filter(
          session =>
            session.providerId === saved.providerId &&
            session.providerSessionId === saved.providerSessionId,
        )
        .at(-1);
      if (runtimeSession) {
        selectedSessions.set(sessionKey(tabId, saved.providerId), {
          tabId,
          session: runtimeSession,
        });
      }
    }
  }

  for (const runtimeSession of sessions) {
    const relatedBinding = openBindingEntries.find(
      ([, binding]) => binding.sessionId === runtimeSession.id,
    )?.[1];
    const ownerTabId = relatedBinding?.ownerTabId ?? runtimeSession.tabId;
    if (ownerTabId === undefined || !ownedConversationTabIds.has(ownerTabId)) continue;
    const key = sessionKey(ownerTabId, runtimeSession.providerId);
    const saved = persistedGroups[String(ownerTabId)]?.chats[runtimeSession.providerId];
    if (relatedBinding) boundSessions.set(ownerTabId, runtimeSession);
    if (relatedBinding || (!saved && !selectedSessions.has(key))) {
      selectedSessions.set(key, { tabId: ownerTabId, session: runtimeSession });
    }
  }

  const selectedSessionIds = new Set(
    [...selectedSessions.values()].map(({ session }) => session.id),
  );
  return { selectedSessions, boundSessions, selectedSessionIds };
}

export function restoreChatGroups(
  {
    persistedGroups,
    openBindingEntries,
    ownedConversationTabIds,
  }: ReturnType<typeof readStoredConversations>,
  { selectedSessions, boundSessions }: ReturnType<typeof selectChatSessions>,
  replayBySession: ReadonlyMap<string, AgentChatEvent[]>,
  sessionToTab: Map<string, number>,
  externalSessionId: string | null,
  defaultProviderId: string,
): Record<string, TabChatGroup> {
  const restoredChats: Record<string, TabChatGroup> = {};

  for (const [tabKey, savedGroup] of Object.entries(persistedGroups)) {
    const tabId = Number(tabKey);
    if (!Number.isInteger(tabId) || !ownedConversationTabIds.has(tabId)) continue;
    const restoredProviderChats: Record<string, TabChatState> = {};
    for (const [providerId, saved] of Object.entries(savedGroup.chats)) {
      const runtimeSession = selectedSessions.get(sessionKey(tabId, providerId))?.session;
      const sameHistory =
        !runtimeSession || runtimeSession.providerSessionId === saved.providerSessionId;
      const savedRawEvents = sameHistory ? (saved.events ?? EMPTY_EVENTS) : EMPTY_EVENTS;
      const savedConversationEvents = sameHistory
        ? (saved.conversationEvents ?? rebuildConversationEvents(savedRawEvents))
        : EMPTY_EVENTS;
      const replayEvents = runtimeSession
        ? replayBySession.get(runtimeSession.id) || []
        : EMPTY_EVENTS;
      const cwd = runtimeSession?.cwd ?? (sameHistory ? saved.cwd : undefined);
      const ephemeral = runtimeSession?.ephemeral ?? (sameHistory ? saved.ephemeral : undefined);
      if (runtimeSession) sessionToTab.set(runtimeSession.id, tabId);
      const restoredRawEvents = runtimeSession
        ? mergeEvents(remapEvents(savedRawEvents, runtimeSession.id), replayEvents).slice(
            -AGENT_CHAT_MAX_RAW_EVENTS,
          )
        : savedRawEvents;
      const restoredConversationEvents = runtimeSession
        ? rebuildConversationEvents(
            mergeEvents(remapEvents(savedConversationEvents, runtimeSession.id), replayEvents),
          )
        : savedConversationEvents;
      restoredProviderChats[providerId] = {
        providerId,
        ...(runtimeSession || (saved.providerSessionId && !saved.ephemeral)
          ? {
              providerSessionId: runtimeSession?.providerSessionId ?? saved.providerSessionId,
            }
          : {}),
        ...(ephemeral !== undefined ? { ephemeral } : {}),
        ...(cwd ? { cwd } : {}),
        session: runtimeSession || null,
        events: restoredRawEvents,
        conversationEvents: restoredConversationEvents,
        submitting: runtimeSession?.status === 'running',
        error: runtimeSession?.status === 'error' ? t('agentChatSessionUnavailable') : null,
        replyRequest: null,
        updatedAt: saved.updatedAt || Date.now(),
      };
    }
    const boundSession = boundSessions.get(tabId);
    const preferredProviderId =
      boundSession &&
      (boundSession.id === externalSessionId ||
        restoredProviderChats[savedGroup.activeProviderId]?.session)
        ? boundSession.providerId
        : savedGroup.activeProviderId;
    const activeProviderId = restoredProviderChats[preferredProviderId]
      ? preferredProviderId
      : Object.keys(restoredProviderChats)[0] || defaultProviderId;
    restoredChats[tabKey] = {
      activeProviderId,
      chats: restoredProviderChats[activeProviderId]
        ? restoredProviderChats
        : {
            ...restoredProviderChats,
            [activeProviderId]: createEmptyChat(activeProviderId),
          },
    };
  }

  for (const { tabId, session: runtimeSession } of selectedSessions.values()) {
    const tabKey = String(tabId);
    const group = restoredChats[tabKey];
    if (group?.chats[runtimeSession.providerId]) continue;
    const replayEvents = replayBySession.get(runtimeSession.id) || [];
    sessionToTab.set(runtimeSession.id, tabId);
    const runtimeChat: TabChatState = {
      ...createEmptyChat(runtimeSession.providerId),
      providerSessionId: runtimeSession.providerSessionId,
      ...(runtimeSession.ephemeral !== undefined ? { ephemeral: runtimeSession.ephemeral } : {}),
      ...(runtimeSession.cwd ? { cwd: runtimeSession.cwd } : {}),
      session: runtimeSession,
      events: replayEvents.slice(-AGENT_CHAT_MAX_RAW_EVENTS),
      conversationEvents: rebuildConversationEvents(replayEvents),
      submitting: runtimeSession.status === 'running',
      error: runtimeSession.status === 'error' ? t('agentChatSessionUnavailable') : null,
    };
    const binding = openBindingEntries.find(
      ([, candidate]) =>
        candidate.ownerTabId === tabId && candidate.sessionId === runtimeSession.id,
    );
    restoredChats[tabKey] = {
      activeProviderId: binding
        ? runtimeSession.providerId
        : (group?.activeProviderId ?? runtimeSession.providerId),
      chats: { ...group?.chats, [runtimeSession.providerId]: runtimeChat },
    };
  }
  return restoredChats;
}

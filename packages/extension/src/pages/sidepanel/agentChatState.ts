import { readAgentChatEventParams } from '@mearl/browser-core';
import type { AgentChatEvent, AgentChatSession } from '@mearl/browser-core';
import { appendConversationEvent, rebuildConversationEvents } from './conversationEvents';

export const AGENT_CHAT_MAX_RAW_EVENTS = 200;
export const EMPTY_EVENTS: AgentChatEvent[] = [];

export interface TabChatState {
  providerId: string;
  providerSessionId?: string;
  ephemeral?: boolean;
  cwd?: string;
  session: AgentChatSession | null;
  events: AgentChatEvent[];
  conversationEvents: AgentChatEvent[];
  submitting: boolean;
  error: string | null;
  replyRequest: AgentChatEvent | null;
  updatedAt: number;
}

export interface TabChatGroup {
  activeProviderId: string;
  chats: Record<string, TabChatState>;
}

export function agentRequestIdKey(requestId: string | number): string {
  return `${typeof requestId}:${String(requestId)}`;
}

export function mergeEvents(...groups: AgentChatEvent[][]): AgentChatEvent[] {
  const byId = new Map<string, AgentChatEvent>();
  for (const event of groups.flat()) {
    const existing = byId.get(event.id);
    byId.set(
      event.id,
      existing ? { ...event, timestamp: Math.min(existing.timestamp, event.timestamp) } : event,
    );
  }
  return [...byId.values()].sort((left, right) => left.timestamp - right.timestamp);
}

export function createEmptyChat(providerId: string): TabChatState {
  return {
    providerId,
    session: null,
    events: [],
    conversationEvents: [],
    submitting: false,
    error: null,
    replyRequest: null,
    updatedAt: Date.now(),
  };
}

export function createEmptyChatGroup(providerId: string): TabChatGroup {
  return {
    activeProviderId: providerId,
    chats: { [providerId]: createEmptyChat(providerId) },
  };
}

export function localEvent(
  session: AgentChatSession,
  method: string,
  params: unknown,
  kind: AgentChatEvent['kind'] = 'lifecycle',
  id?: string,
): AgentChatEvent {
  return {
    id: id || `ui_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    sessionId: session.id,
    providerId: session.providerId,
    kind,
    method,
    params,
    timestamp: Date.now(),
  };
}

export function localTabEvent(
  tabId: number,
  providerId: string,
  method: string,
  params: unknown,
  kind: AgentChatEvent['kind'] = 'lifecycle',
  id?: string,
): AgentChatEvent {
  return {
    id: id || `ui_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    sessionId: `pending_tab_${tabId}`,
    providerId,
    kind,
    method,
    params,
    timestamp: Date.now(),
  };
}

function eventErrorMessage(event: AgentChatEvent): string | null {
  if (!event.params || typeof event.params !== 'object' || Array.isArray(event.params)) return null;
  const params = event.params as Record<string, unknown>;
  const nestedError =
    params.error && typeof params.error === 'object' && !Array.isArray(params.error)
      ? (params.error as Record<string, unknown>)
      : null;
  const value = params.message || nestedError?.message || params.error;
  if (!value) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function applyEventToChat(chat: TabChatState, event: AgentChatEvent): TabChatState {
  let session = chat.session;
  let submitting = chat.submitting;
  let replyRequest = chat.replyRequest;
  let error = chat.error;
  let providerSessionId = chat.providerSessionId;

  if (event.method === 'session/reconnected') {
    const threadId = readAgentChatEventParams(event, 'session/reconnected')?.providerSessionId;
    if (session && threadId) {
      providerSessionId = threadId;
      session = { ...session, providerSessionId };
    }
  } else if (event.method === 'turn/started') {
    const turnId = readAgentChatEventParams(event, 'turn/started')?.turn.id;
    if (session) {
      session = {
        ...session,
        status: 'running',
        activeModel: undefined,
        ...(typeof turnId === 'string' ? { activeTurnId: turnId } : {}),
      };
    }
  } else if (event.method === 'turn/completed') {
    if (session) {
      session = {
        ...session,
        status: session.status === 'error' ? 'error' : 'idle',
        activeTurnId: undefined,
        activeModel: undefined,
      };
    }
    submitting = false;
    replyRequest = null;
  } else if (event.kind === 'request') {
    if (session) session = { ...session, status: 'waiting' };
  } else if (event.method === 'provider/exited') {
    if (session) {
      session = {
        ...session,
        status: 'error',
        activeTurnId: undefined,
        activeModel: undefined,
      };
    }
    submitting = false;
    replyRequest = null;
  } else if (event.method === 'session/model/updated') {
    const model = readAgentChatEventParams(event, 'session/model/updated')?.model;
    if (session) session = { ...session, model };
  } else if (event.method === 'session/activeModel/updated') {
    const activeModel = readAgentChatEventParams(event, 'session/activeModel/updated')?.model;
    if (session) session = { ...session, activeModel };
  }

  if (event.kind === 'error' || event.method === 'chat/error') {
    error = eventErrorMessage(event) || error;
  }

  const existingEventIndex = chat.events.findIndex(existing => existing.id === event.id);
  const rawEvent =
    existingEventIndex >= 0
      ? {
          ...event,
          timestamp: Math.min(chat.events[existingEventIndex]!.timestamp, event.timestamp),
        }
      : event;
  const events =
    existingEventIndex >= 0
      ? chat.events.map((existing, index) => (index === existingEventIndex ? rawEvent : existing))
      : [...chat.events, rawEvent].slice(-AGENT_CHAT_MAX_RAW_EVENTS);
  const existingConversationIndex = chat.conversationEvents.findIndex(
    existing => existing.id === event.id,
  );
  const conversationEvent =
    existingConversationIndex >= 0
      ? {
          ...event,
          timestamp: Math.min(
            chat.conversationEvents[existingConversationIndex]!.timestamp,
            event.timestamp,
          ),
        }
      : event;
  const conversationEvents =
    existingConversationIndex >= 0
      ? rebuildConversationEvents(
          chat.conversationEvents.map((existing, index) =>
            index === existingConversationIndex ? conversationEvent : existing,
          ),
        )
      : appendConversationEvent(chat.conversationEvents, conversationEvent);

  return {
    ...chat,
    session,
    providerSessionId,
    events,
    conversationEvents,
    submitting,
    replyRequest,
    error,
    updatedAt: Date.now(),
  };
}

export function remapEvents(events: AgentChatEvent[], sessionId: string): AgentChatEvent[] {
  return events.map(event => ({ ...event, sessionId }));
}

export function removeChatEvents(chat: TabChatState, eventIds: Set<string>): TabChatState {
  return {
    ...chat,
    events: chat.events.filter(event => !eventIds.has(event.id)),
    conversationEvents: rebuildConversationEvents(
      chat.conversationEvents.filter(event => !eventIds.has(event.id)),
    ),
    submitting: false,
    updatedAt: Date.now(),
  };
}

import { getExtensionVersion } from '../../shared/extensionVersion';
import { extensionRpcErrorCode } from '@mearl/browser-core';
import {
  AGENT_CHAT_MAX_PAGE_TITLE_CHARS,
  AGENT_CHAT_MAX_PAGE_URL_CHARS,
} from '@mearl/browser-core';
import type { NativeHostUpdateInfo } from '../panel/components/NativeHostUpdateGuide';
import { requestNativeHost } from './nativeHostRequest';
import type {
  AgentChatTabDetachmentResult,
  AgentChatTabBinding,
  AgentChatTabBindingSnapshot,
  AgentChatTabRegistrationResult,
} from '../../shared/agentChatTabBindings';

interface AgentBridgeRuntimeStatus {
  connected?: boolean;
  nativeHostVersion?: string | null;
  extensionVersion?: string;
}

export class AgentChatBindingConflictError extends Error {
  constructor(readonly binding: AgentChatTabBinding) {
    super('The active tab is already owned by another Agent Chat conversation');
  }
}

export async function initialPageBinding(tabId: number): Promise<{
  initialPageUrl?: string;
  initialPageTitle?: string;
}> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return {
      ...(tab.url ? { initialPageUrl: tab.url.slice(0, AGENT_CHAT_MAX_PAGE_URL_CHARS) } : {}),
      ...(tab.title
        ? { initialPageTitle: tab.title.slice(0, AGENT_CHAT_MAX_PAGE_TITLE_CHARS) }
        : {}),
    };
  } catch {
    return {};
  }
}

export function currentExtensionVersion(): string {
  try {
    return getExtensionVersion();
  } catch {
    return 'unknown';
  }
}

export function isUnsupportedAgentChatError(cause: unknown): boolean {
  return (
    extensionRpcErrorCode(cause) === 'PROTOCOL_MISMATCH' ||
    extensionRpcErrorCode(cause) === 'UNSUPPORTED_ACTION'
  );
}

export function agentProviderName(providerId: string): string {
  if (providerId === 'codex') return 'Codex';
  if (providerId === 'antigravity') return 'Antigravity';
  return providerId;
}

export async function getAgentBridgeRuntimeStatus(): Promise<AgentBridgeRuntimeStatus | null> {
  try {
    const response = await chrome.runtime.sendMessage({ action: 'getAgentStatus' });
    return response?.success && response.status ? response.status : null;
  } catch {
    return null;
  }
}

export async function requestAgentChatTabBindings(): Promise<AgentChatTabBindingSnapshot> {
  const response = await chrome.runtime.sendMessage({ action: 'getAgentChatTabBindings' });
  if (!response?.success) {
    throw new Error(response?.error || 'Failed to read Agent Chat tab bindings');
  }
  return {
    bindings:
      response.data?.bindings && typeof response.data.bindings === 'object'
        ? response.data.bindings
        : {},
  };
}

export async function registerAgentChatTab(
  ownerTabId: number,
  tabId: number,
  sessionId: string,
): Promise<AgentChatTabRegistrationResult> {
  const response = await chrome.runtime.sendMessage({
    action: 'registerAgentChatTab',
    data: { ownerTabId, tabId, sessionId },
  });
  if (!response?.success) {
    throw new Error(response?.error || 'Failed to register Agent Chat tab');
  }
  return {
    bindings:
      response.data?.bindings && typeof response.data.bindings === 'object'
        ? response.data.bindings
        : {},
    ...(response.data?.conflict ? { conflict: response.data.conflict } : {}),
  };
}

export async function detachAgentChatTab(tabId: number): Promise<AgentChatTabDetachmentResult> {
  const response = await chrome.runtime.sendMessage({
    action: 'detachAgentChatTab',
    data: { tabId },
  });
  if (!response?.success) {
    throw new Error(response?.error || 'Failed to detach Agent Chat tab');
  }
  return {
    bindings:
      response.data?.bindings && typeof response.data.bindings === 'object'
        ? response.data.bindings
        : {},
    ...(response.data?.detached ? { detached: response.data.detached } : {}),
  };
}

export function prepareAgentProvider(providerId: string, warmups: Set<string>): void {
  if (warmups.has(providerId)) return;
  warmups.add(providerId);
  void requestNativeHost('agent_chat_prepare', { providerId }).catch(error => {
    warmups.delete(providerId);
    console.warn('[Agent Chat] Provider warm-up failed:', error);
  });
}

export function nativeHostUpdateInfo(
  status: AgentBridgeRuntimeStatus | null,
): NativeHostUpdateInfo | null {
  const extensionVersion = status?.extensionVersion || currentExtensionVersion();
  // 版本号不同不代表能力不兼容；只有 Native Host 未连接时才提前展示安装引导。
  return status?.connected === false
    ? { extensionVersion, nativeHostVersion: null, reason: 'not-connected' }
    : null;
}

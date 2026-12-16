import { readToolboxClipboard, writeToolboxClipboardImage } from './toolboxClipboard';
import { requestNativeHost } from '../sidepanel/nativeHostRequest';
import { requestToolbox } from '../popup/toolboxRequest';
import { showToast, type ToastType } from '../panel/utils/toast';
import { isPluginTaskId, type ToolboxResultRequest } from '@mearl/browser-core';
import { readChunkedJsonReply } from '../../shared/chunkedJsonReply';
import { readStoredBrowserId } from '../../shared/browserIdentity';
import {
  fetchLaunchIdentities,
  resolveLaunchIdentityUrl,
  withLaunchIdentityAutoLogin,
} from '../panel/utils/launchIdentities';
import type { BrowserUiProvider } from '../panel/utils/browserUiSettings';
import { getConfig } from '../panel/utils/config';

const BUILTIN_BROWSER_MANAGER_TOOL_ID = 'plugin:browser-manager';

function isOwnExtensionUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const ownOrigin = chrome.runtime?.getURL?.('');
    return Boolean(ownOrigin && url.startsWith(ownOrigin));
  } catch {
    return url.startsWith('chrome-extension://');
  }
}

function readToolboxReply(
  reply: unknown,
  request: (input: ToolboxResultRequest) => Promise<unknown>,
): Promise<unknown> {
  return readChunkedJsonReply(reply, request, 'toolbox reply');
}

export async function invokeToolboxCommand(
  toolId: string,
  command: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const reply = await requestToolbox('toolbox_tool_invoke', {
    id: toolId,
    command,
    input,
  });
  if ('result' in reply) return reply.result;
  return readToolboxReply(reply.resource, request =>
    requestToolbox('toolbox_tool_result', { id: toolId, ...request }),
  );
}

export async function invokeToolboxHostCapability(
  toolId: string,
  capability: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  if (capability.startsWith('host.browserManager.')) {
    if (toolId !== BUILTIN_BROWSER_MANAGER_TOOL_ID) {
      throw new Error(`Capability ${capability} is not allowed for ${toolId}`);
    }
    switch (capability) {
      case 'host.browserManager.context': {
        const [currentBrowserId, config, identitiesResult] = await Promise.all([
          readStoredBrowserId().catch(() => undefined),
          getConfig().catch(() => null),
          fetchLaunchIdentities({ cachedOnly: true }).catch(() => ({ success: false, data: [] })),
        ]);
        const launchIdentities =
          identitiesResult.success && Array.isArray(identitiesResult.data)
            ? identitiesResult.data
            : [];
        return {
          currentBrowserId,
          accountsEnabled: Boolean(config?.accountsEnabled),
          launchIdentities,
        };
      }
      case 'host.browserManager.fetchLaunchIdentities': {
        const cachedOnly = input.cachedOnly === true;
        const { result } = await withLaunchIdentityAutoLogin(() =>
          fetchLaunchIdentities({ cachedOnly }),
        );
        return result;
      }
      case 'host.browserManager.listTabs': {
        const allTabs = await chrome.tabs.query({});
        const currentWindowTabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const currentActiveId = currentWindowTabs[0]?.id;
        return allTabs
          .filter(
            tab =>
              typeof tab.id === 'number' &&
              typeof tab.url === 'string' &&
              /^https?:\/\//.test(tab.url) &&
              !isOwnExtensionUrl(tab.url),
          )
          .sort((a, b) => {
            if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
            return (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
          })
          .map(tab => ({
            id: tab.id as number,
            url: tab.url as string,
            title: tab.title ?? '',
            active: Boolean(tab.active),
            currentWindow: tab.id === currentActiveId,
          }));
      }
      case 'host.browserManager.focusTab': {
        if (!Number.isSafeInteger(input.tabId)) throw new Error('Invalid tabId');
        const tab = await chrome.tabs.update(Number(input.tabId), { active: true });
        if (typeof tab?.windowId === 'number') {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
        return null;
      }
      case 'host.browserManager.requestOrigins': {
        if (
          !Array.isArray(input.origins) ||
          input.origins.length > 64 ||
          input.origins.some(
            origin => typeof origin !== 'string' || !/^https?:\/\/[^/\s]+\/\*$/.test(origin),
          )
        ) {
          throw new Error('Invalid origins');
        }
        const origins = input.origins as string[];
        if (origins.length === 0) return true;
        return new Promise<boolean>(resolve => {
          chrome.permissions.request({ origins }, granted => {
            resolve(!chrome.runtime.lastError && Boolean(granted));
          });
        });
      }
      case 'host.browserManager.resolveLaunchIdentity': {
        if (typeof input.id !== 'string' || !input.id) throw new Error('Invalid identity id');
        const provider =
          input.provider && typeof input.provider === 'object'
            ? (input.provider as BrowserUiProvider)
            : undefined;
        return resolveLaunchIdentityUrl(input.id, provider);
      }
      default:
        throw new Error(`Unknown toolbox host capability: ${capability}`);
    }
  }
  if (capability.startsWith('host.model.')) {
    const operation = capability.slice('host.model.'.length);
    if (!['capabilities', 'list', 'start'].includes(operation))
      throw new Error('Invalid model host operation');
    return requestToolbox('toolbox_model', { id: toolId, operation, input });
  }
  if (capability.startsWith('host.page.') || capability.startsWith('host.state.')) {
    const state = capability.startsWith('host.state.');
    const action = state ? 'toolbox_state' : 'toolbox_page';
    const requestedOperation = capability.slice(state ? 'host.state.'.length : 'host.page.'.length);
    const operation = state && requestedOperation === 'getMany' ? 'get-many' : requestedOperation;
    if (
      !(
        state
          ? ['get', 'get-many', 'list', 'transact']
          : ['attach', 'get', 'list', 'send', 'detach', 'events', 'activation']
      ).includes(operation)
    )
      throw new Error('Invalid page host operation');
    const result = await requestToolbox(action, { id: toolId, operation, input });
    return readToolboxReply(result, ({ operation, ...input }) =>
      requestToolbox(action, { id: toolId, operation, input }),
    );
  }
  switch (capability) {
    case 'host.tab.active': {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      return tab?.id !== undefined && /^https?:\/\//.test(tab.url ?? '')
        ? { tabId: tab.id, title: tab.title ?? '', url: tab.url }
        : null;
    }
    case 'host.clipboard.read':
      return readToolboxClipboard();
    case 'host.clipboard.writeText': {
      if (typeof input.text !== 'string' || input.text.length > 1000000)
        throw new Error('Clipboard text must fit within 1000000 characters');
      await navigator.clipboard.writeText(input.text);
      return null;
    }
    case 'host.clipboard.writeImage':
      await writeToolboxClipboardImage(input.data);
      return null;
    case 'host.directory.select': {
      const response = await requestNativeHost('agent_chat_pick_directory');
      return response.path;
    }
    case 'host.link.open': {
      if (typeof input.url !== 'string' || !input.url || input.url.length > 8192)
        throw new Error('External link must fit within 8192 characters');
      const url = new URL(input.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('External link must use HTTP or HTTPS without embedded credentials');
      await chrome.tabs.create({ url: url.href, active: true });
      return null;
    }
    case 'host.toast': {
      if (typeof input.message !== 'string' || !input.message.trim() || input.message.length > 4000)
        throw new Error('Toast message must be non-empty and fit within 4000 characters');
      const type = input.type ?? 'info',
        duration = input.duration ?? 3000;
      if (!['success', 'error', 'info'].includes(type as string))
        throw new Error('Invalid toast type');
      if (
        typeof duration !== 'number' ||
        !Number.isInteger(duration) ||
        duration < 1000 ||
        duration > 30000
      )
        throw new Error('Toast duration must be between 1000 and 30000 milliseconds');
      showToast(input.message.trim(), type as ToastType, duration);
      return null;
    }
    case 'host.task.diagnose': {
      if (
        Object.keys(input).some(
          key =>
            !['taskId', 'instanceId', 'includeErrorMessages', 'includeLocalPaths'].includes(key),
        )
      )
        throw new Error('Invalid diagnostic options');
      return requestToolbox('toolbox_task', { operation: 'diagnose', id: toolId, ...input });
    }
    case 'host.task.start': {
      if (typeof input.command !== 'string' || !/^[a-z][a-z0-9-]*$/.test(input.command))
        throw new Error('Invalid plugin command');
      if (
        input.input !== undefined &&
        (!input.input || typeof input.input !== 'object' || Array.isArray(input.input))
      )
        throw new Error('Plugin input must be an object');
      return requestToolbox('toolbox_task', {
        operation: 'start',
        id: toolId,
        command: input.command,
        input: (input.input ?? {}) as Record<string, unknown>,
        ...(input.executionTimeoutMs !== undefined
          ? { executionTimeoutMs: input.executionTimeoutMs as number }
          : {}),
        ...(input.idempotencyKey !== undefined
          ? { idempotencyKey: input.idempotencyKey as string }
          : {}),
      });
    }
    case 'host.task.get':
    case 'host.task.cancel': {
      if (!isPluginTaskId(input.taskId)) throw new Error('Invalid plugin task id');
      return requestToolbox('toolbox_task', {
        operation: capability === 'host.task.get' ? 'get' : 'cancel',
        id: toolId,
        taskId: input.taskId,
      });
    }
    case 'host.task.list': {
      if (input.cursor !== undefined && typeof input.cursor !== 'string')
        throw new Error('Invalid task list cursor');
      if (
        input.limit !== undefined &&
        (!Number.isSafeInteger(input.limit) || Number(input.limit) < 1 || Number(input.limit) > 200)
      )
        throw new Error('Invalid task list limit');
      return requestToolbox('toolbox_task', {
        operation: 'list',
        id: toolId,
        ...(input.activeOnly !== undefined ? { activeOnly: input.activeOnly !== false } : {}),
        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
        ...(input.limit !== undefined ? { limit: Number(input.limit) } : {}),
      });
    }
    case 'host.task.events': {
      if (!isPluginTaskId(input.taskId)) throw new Error('Invalid plugin task id');
      if (
        input.cursor !== undefined &&
        (!Number.isSafeInteger(input.cursor) || Number(input.cursor) < 0)
      )
        throw new Error('Invalid task event cursor');
      if (
        input.waitMs !== undefined &&
        (!Number.isSafeInteger(input.waitMs) ||
          Number(input.waitMs) < 0 ||
          Number(input.waitMs) > 25000)
      )
        throw new Error('Invalid task event wait');
      return requestToolbox('toolbox_task', {
        operation: 'events',
        id: toolId,
        taskId: input.taskId,
        cursor: Number(input.cursor ?? 0),
        waitMs: Number(input.waitMs ?? 0),
      });
    }
    case 'host.task.result': {
      if (
        !isPluginTaskId(input.taskId) ||
        !Number.isSafeInteger(input.index) ||
        Number(input.index) < 0
      )
        throw new Error('Invalid task result chunk');
      return requestToolbox('toolbox_task', {
        operation: 'result',
        id: toolId,
        taskId: input.taskId,
        index: Number(input.index),
      });
    }
    default:
      throw new Error(`Unknown toolbox host capability: ${capability}`);
  }
}

import { DomainPermissionError, PluginPageRuntimeHost } from '@mearl/browser-core';
import type {
  PluginPageHostAdapter,
  PluginPageNativeCall,
  PluginPageRegisteredScript,
  PluginPageRegisteredScriptInfo,
  PluginPageScriptWorld,
} from '@mearl/browser-core';
import { isAgentDomainAuthorized } from '../../shared/proxyPermissions';
import { configurePageUserScripts, type RegisteredUserScriptDefinition } from './pageUserScripts';
import { resolveToolboxPageFrame } from './toolboxPageFrame';

function userScriptPrefix(plugin: string, installationId: string): string {
  return `mearl-us-${plugin}-${installationId.slice(0, 12)}-`;
}

function toRegisteredInfo(
  prefix: string,
  script: RegisteredUserScriptDefinition,
): PluginPageRegisteredScriptInfo {
  return {
    id: script.id.slice(prefix.length),
    matches: script.matches,
    ...(script.excludeMatches?.length ? { excludeMatches: script.excludeMatches } : {}),
    runAt: script.runAt ?? 'document_idle',
    world: script.world ?? 'USER_SCRIPT',
    allFrames: script.allFrames === true,
  };
}

function extensionAdapter(): PluginPageHostAdapter {
  return {
    session: chrome.storage.session,
    persistent: chrome.storage.local,
    async execute(instance, code, _timeoutMs, world: PluginPageScriptWorld = 'USER_SCRIPT') {
      const worldId = `mearl-page-${instance.plugin}`;
      const api = await configurePageUserScripts(worldId, true);
      const [result] = await api.execute({
        target: {
          tabId: instance.target.tabId,
          documentIds: [instance.target.documentId],
        },
        world,
        ...(world === 'USER_SCRIPT' ? { worldId } : {}),
        injectImmediately: true,
        js: [
          {
            code: `(async () => { try { return { ok: true, value: await (${code}\n) }; } catch (error) { return { ok: false, error: String(error?.message ?? error) }; } })()`,
          },
        ],
      });
      if (
        !result ||
        result.documentId !== instance.target.documentId ||
        result.frameId !== instance.target.frameId
      )
        throw new Error('PLUGIN_PAGE_INVALIDATED: Document changed during page execution');
      if (result.error || result.result?.ok !== true)
        throw new Error(result.error || result.result?.error || 'Plugin page returned no result');
      return result.result.value;
    },
    async getUserScripts(plugin, installationId) {
      const worldId = `mearl-page-${plugin}`;
      const api = await configurePageUserScripts(worldId, true);
      if (typeof api.getScripts !== 'function')
        throw new Error(
          'USER_SCRIPTS_UNSUPPORTED: Browser does not support declarative user scripts',
        );
      const prefix = userScriptPrefix(plugin, installationId);
      const existing = await api.getScripts();
      return existing
        .filter(script => script.id.startsWith(prefix))
        .map(script => toRegisteredInfo(prefix, script));
    },
    async syncUserScripts(
      plugin: string,
      installationId: string,
      scripts: PluginPageRegisteredScript[],
    ) {
      const worldId = `mearl-page-${plugin}`;
      const api = await configurePageUserScripts(worldId, true);
      if (
        typeof api.getScripts !== 'function' ||
        typeof api.register !== 'function' ||
        typeof api.update !== 'function' ||
        typeof api.unregister !== 'function'
      )
        throw new Error(
          'USER_SCRIPTS_UNSUPPORTED: Browser does not support declarative user scripts',
        );
      const prefix = userScriptPrefix(plugin, installationId);
      const existing = (await api.getScripts()).filter(script => script.id.startsWith(prefix));
      const existingById = new Map(existing.map(script => [script.id, script]));
      const desiredIds = new Set(scripts.map(script => `${prefix}${script.id}`));
      const toRegister: RegisteredUserScriptDefinition[] = [];
      const toUpdate: RegisteredUserScriptDefinition[] = [];
      const toUnregister = new Set<string>(
        [...existingById.keys()].filter(id => !desiredIds.has(id)),
      );
      for (const script of scripts) {
        const scriptWorld = script.world ?? 'USER_SCRIPT';
        const id = `${prefix}${script.id}`;
        const definition: RegisteredUserScriptDefinition = {
          id,
          matches: script.matches,
          ...(script.excludeMatches?.length ? { excludeMatches: script.excludeMatches } : {}),
          runAt: script.runAt ?? 'document_idle',
          world: scriptWorld,
          ...(scriptWorld === 'USER_SCRIPT' ? { worldId } : {}),
          allFrames: script.allFrames === true,
          js: [{ code: script.code }],
        };
        const prev = existingById.get(id);
        const prevWorld = prev?.world ?? 'USER_SCRIPT';
        if (prev && prevWorld === scriptWorld) {
          toUpdate.push(definition);
        } else {
          // Chrome's userScripts.update() keeps the prior worldId when transitioning
          // from USER_SCRIPT to MAIN, throwing "World ID can only be specified for USER_SCRIPT worlds."
          if (prev) toUnregister.add(id);
          toRegister.push(definition);
        }
      }
      if (toUnregister.size > 0) await api.unregister({ ids: [...toUnregister] });
      if (toUpdate.length > 0) await api.update(toUpdate);
      if (toRegister.length > 0) await api.register(toRegister);
      const synced = (await api.getScripts()).filter(script => script.id.startsWith(prefix));
      return synced.map(script => toRegisteredInfo(prefix, script));
    },
    async resolve(tabId, frame, expectedDocumentId) {
      if (!Number.isSafeInteger(tabId) || Number(tabId) < 0)
        throw new Error('Plugin page requires an explicit tabId');
      if (
        frame !== 'main' &&
        frame !== 'business' &&
        (!Number.isSafeInteger(frame) || Number(frame) < 0)
      )
        throw new Error('Invalid plugin page frame selector');
      const frameId =
        frame === 'main'
          ? 0
          : frame === 'business'
            ? await resolveToolboxPageFrame(Number(tabId))
            : Number(frame);
      const current = await chrome.webNavigation.getFrame({ tabId: Number(tabId), frameId });
      if (!current?.documentId || current.documentLifecycle !== 'active')
        throw new Error(
          'PLUGIN_PAGE_DOCUMENT_UNAVAILABLE: Provider must expose an active document identity',
        );
      if (expectedDocumentId !== undefined && current.documentId !== expectedDocumentId)
        throw new Error('PLUGIN_PAGE_INVALIDATED: Document changed before attachment');
      const url = new URL(current.url);
      if (url.protocol === 'file:' && !url.hostname && frame === 'main') {
        if (
          !(await chrome.extension.isAllowedFileSchemeAccess()) ||
          !(await chrome.permissions.contains({ origins: ['file:///*'] }))
        )
          throw new Error(
            'DOMAIN_PERMISSION_REQUIRED: Allow the extension to access local file URLs',
          );
      } else if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('Plugin pages require an HTTP(S) document');
      } else if (!(await isAgentDomainAuthorized(url.hostname))) {
        throw new DomainPermissionError('page_runtime', url.hostname);
      }
      return {
        tabId: Number(tabId),
        frameId,
        documentId: current.documentId,
        url: current.url,
      };
    },
    async tabs() {
      return (await chrome.tabs.query({})).flatMap(tab => (tab.id === undefined ? [] : [tab.id]));
    },
    listen(listeners) {
      const runtime = chrome.runtime as typeof chrome.runtime & {
        onUserScriptConnect?: typeof chrome.runtime.onConnect;
      };
      runtime.onUserScriptConnect?.addListener(listeners.connect);
      chrome.webNavigation.onCommitted.addListener(listeners.committed);
      chrome.webNavigation.onCompleted.addListener(listeners.completed);
      chrome.webNavigation.onHistoryStateUpdated.addListener(listeners.navigation);
      chrome.webNavigation.onReferenceFragmentUpdated.addListener(listeners.navigation);
      chrome.tabs.onRemoved.addListener(listeners.removed);
      return () => {
        runtime.onUserScriptConnect?.removeListener(listeners.connect);
        chrome.webNavigation.onCommitted.removeListener(listeners.committed);
        chrome.webNavigation.onCompleted.removeListener(listeners.completed);
        chrome.webNavigation.onHistoryStateUpdated.removeListener(listeners.navigation);
        chrome.webNavigation.onReferenceFragmentUpdated.removeListener(listeners.navigation);
        chrome.tabs.onRemoved.removeListener(listeners.removed);
      };
    },
  };
}

export class PluginPageHost extends PluginPageRuntimeHost {
  constructor(native: PluginPageNativeCall) {
    super(native, extensionAdapter());
  }
}
let host: PluginPageHost | undefined;
export function initializePluginPageHost(native: PluginPageNativeCall): PluginPageHost {
  host ??= new PluginPageHost(native);
  return host;
}
export function handlePluginPageRuntime(data: Record<string, unknown>): Promise<unknown> {
  if (!host) throw new Error('Plugin page host is not initialized');
  return host.handle(data);
}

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

const USER_SCRIPTS_STORAGE_KEY = 'pluginPageUserScripts.v1';

interface StoredUserScriptNamespace {
  plugin: string;
  installationId: string;
  scripts: PluginPageRegisteredScript[];
}

type StoredUserScriptsMap = Record<string, StoredUserScriptNamespace>;

function userScriptPrefix(plugin: string, installationId: string): string {
  return `mearl-us-${plugin}-${installationId.slice(0, 12)}-`;
}

function userScriptNamespaceKey(plugin: string, installationId: string): string {
  return `${plugin}:${installationId}`;
}

function userScriptWorldId(plugin: string): string {
  return `mearl-page-${plugin}`;
}

function buildRegisteredScriptDefinition(
  plugin: string,
  installationId: string,
  script: PluginPageRegisteredScript,
): RegisteredUserScriptDefinition {
  const scriptWorld = script.world ?? 'USER_SCRIPT';
  return {
    id: `${userScriptPrefix(plugin, installationId)}${script.id}`,
    matches: script.matches,
    ...(script.excludeMatches?.length ? { excludeMatches: script.excludeMatches } : {}),
    runAt: script.runAt ?? 'document_idle',
    world: scriptWorld,
    ...(scriptWorld === 'USER_SCRIPT' ? { worldId: userScriptWorldId(plugin) } : {}),
    allFrames: script.allFrames === true,
    js: [{ code: script.code }],
  };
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

function isValidStoredScript(script: unknown): script is PluginPageRegisteredScript {
  if (!script || typeof script !== 'object' || Array.isArray(script)) return false;
  const candidate = script as Partial<PluginPageRegisteredScript>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    Array.isArray(candidate.matches) &&
    candidate.matches.length > 0 &&
    candidate.matches.every(match => typeof match === 'string') &&
    typeof candidate.code === 'string'
  );
}

function readStoredUserScripts(raw: unknown): StoredUserScriptsMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: StoredUserScriptsMap = {};
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { plugin, installationId, scripts } = entry as Partial<StoredUserScriptNamespace>;
    if (
      typeof plugin !== 'string' ||
      !plugin ||
      typeof installationId !== 'string' ||
      !installationId ||
      !Array.isArray(scripts)
    )
      continue;
    const validScripts = scripts.filter(isValidStoredScript);
    if (validScripts.length > 0) result[key] = { plugin, installationId, scripts: validScripts };
  }
  return result;
}

function extensionAdapter(): PluginPageHostAdapter {
  let userScriptQueue: Promise<unknown> = Promise.resolve();
  let reconcileInFlight: Promise<void> | null = null;
  let disposed = false;

  const enqueueUserScriptOp = <T>(work: () => Promise<T>): Promise<T> => {
    const next = userScriptQueue.then(work, work);
    userScriptQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const reconcilePersistedUserScripts = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (reconcileInFlight) return reconcileInFlight;
    const run = enqueueUserScriptOp(async () => {
      if (disposed) return;
      let stored: StoredUserScriptsMap;
      try {
        stored = readStoredUserScripts(
          (await chrome.storage.local.get([USER_SCRIPTS_STORAGE_KEY]))[USER_SCRIPTS_STORAGE_KEY],
        );
      } catch (error) {
        console.warn('[plugin-page] Failed to read persisted user scripts:', error);
        return;
      }
      const namespaces = Object.values(stored).filter(entry => entry.scripts.length > 0);
      if (namespaces.length === 0 || disposed) return;

      const plugins = [...new Set(namespaces.map(entry => entry.plugin))];
      let api;
      try {
        for (const plugin of plugins) {
          if (disposed) return;
          api = await configurePageUserScripts(userScriptWorldId(plugin), true);
        }
      } catch (error) {
        console.warn('[plugin-page] User scripts recovery skipped:', error);
        return;
      }
      if (
        disposed ||
        !api ||
        typeof api.getScripts !== 'function' ||
        typeof api.register !== 'function'
      )
        return;

      let existingIds: Set<string>;
      try {
        existingIds = new Set((await api.getScripts()).map(script => script.id));
      } catch (error) {
        console.warn(
          '[plugin-page] Failed to read registered user scripts during recovery:',
          error,
        );
        return;
      }

      for (const entry of namespaces) {
        if (disposed) return;
        try {
          const missing = entry.scripts
            .map(script =>
              buildRegisteredScriptDefinition(entry.plugin, entry.installationId, script),
            )
            .filter(definition => !existingIds.has(definition.id));
          if (missing.length === 0) continue;
          await api.register(missing);
          for (const definition of missing) existingIds.add(definition.id);
        } catch (error) {
          console.warn(`[plugin-page] Failed to restore user scripts for ${entry.plugin}:`, error);
        }
      }
    }).finally(() => {
      if (reconcileInFlight === run) reconcileInFlight = null;
    });
    reconcileInFlight = run;
    return run;
  };

  return {
    session: chrome.storage.session,
    persistent: chrome.storage.local,
    async execute(instance, code, _timeoutMs, world: PluginPageScriptWorld = 'USER_SCRIPT') {
      const worldId = userScriptWorldId(instance.plugin);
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
    getUserScripts(plugin, installationId) {
      return enqueueUserScriptOp(async () => {
        if (disposed) throw new Error('Plugin page host is unavailable');
        const worldId = userScriptWorldId(plugin);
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
      });
    },
    syncUserScripts(plugin: string, installationId: string, scripts: PluginPageRegisteredScript[]) {
      return enqueueUserScriptOp(async () => {
        if (disposed) throw new Error('Plugin page host is unavailable');
        const worldId = userScriptWorldId(plugin);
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
          const definition = buildRegisteredScriptDefinition(plugin, installationId, script);
          const prev = existingById.get(definition.id);
          const prevWorld = prev?.world ?? 'USER_SCRIPT';
          const scriptWorld = definition.world ?? 'USER_SCRIPT';
          if (prev && prevWorld === scriptWorld) {
            toUpdate.push(definition);
          } else {
            // Chrome's userScripts.update() keeps the prior worldId when transitioning
            // from USER_SCRIPT to MAIN, throwing "World ID can only be specified for USER_SCRIPT worlds."
            if (prev) toUnregister.add(definition.id);
            toRegister.push(definition);
          }
        }
        if (toUnregister.size > 0) await api.unregister({ ids: [...toUnregister] });
        if (toUpdate.length > 0) await api.update(toUpdate);
        if (toRegister.length > 0) await api.register(toRegister);

        // Persist definitions in chrome.storage.local so extension updates/reloads
        // (which clear chrome.userScripts) and browser restarts (which clear configureWorld)
        // can restore them automatically without waiting for native-host sync.
        const stored = readStoredUserScripts(
          (await chrome.storage.local.get([USER_SCRIPTS_STORAGE_KEY]))[USER_SCRIPTS_STORAGE_KEY],
        );
        const namespaceKey = userScriptNamespaceKey(plugin, installationId);
        if (scripts.length > 0) {
          stored[namespaceKey] = { plugin, installationId, scripts };
        } else {
          delete stored[namespaceKey];
        }
        await chrome.storage.local.set({ [USER_SCRIPTS_STORAGE_KEY]: stored });

        const synced = (await api.getScripts()).filter(script => script.id.startsWith(prefix));
        return synced.map(script => toRegisteredInfo(prefix, script));
      });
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
      const onLifecycleReconcile = () => {
        void reconcilePersistedUserScripts();
      };
      runtime.onUserScriptConnect?.addListener(listeners.connect);
      runtime.onInstalled?.addListener(onLifecycleReconcile);
      runtime.onStartup?.addListener(onLifecycleReconcile);
      chrome.webNavigation.onCommitted.addListener(listeners.committed);
      chrome.webNavigation.onCompleted.addListener(listeners.completed);
      chrome.webNavigation.onHistoryStateUpdated.addListener(listeners.navigation);
      chrome.webNavigation.onReferenceFragmentUpdated.addListener(listeners.navigation);
      chrome.tabs.onRemoved.addListener(listeners.removed);
      void reconcilePersistedUserScripts();
      return () => {
        disposed = true;
        runtime.onUserScriptConnect?.removeListener(listeners.connect);
        runtime.onInstalled?.removeListener(onLifecycleReconcile);
        runtime.onStartup?.removeListener(onLifecycleReconcile);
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

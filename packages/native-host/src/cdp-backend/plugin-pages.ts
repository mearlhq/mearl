import {
  PluginPageRuntimeHost,
  type PluginPageHostAdapter,
  type PluginPageNativeCall,
  type PluginPageInstance,
  type PluginPageFrame,
  type PluginPagePort,
  type PluginPageRegisteredScript,
  type PluginPageRegisteredScriptInfo,
  type PluginPageScriptWorld,
  type PluginPageTarget,
} from '@mearl/browser-core';
import {
  ensureDir,
  hashKey,
  isDaemonRecordAlive,
  keyedConfigFile,
  listRecordFiles,
  readRecord,
  removeRecord,
  removeRecordIfPid,
  writeRecord,
} from '@mearl/daemon-core';
import { randomUUID } from 'node:crypto';
import { readdirSync, rmdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { CdpSession } from './cdp-session.js';
import type { CdpChildSession } from './client.js';
import { readCdpFrameEntries } from './frame-tree.js';
import { resolveCdpDeviceShellPageEndpoint } from './device-shell.js';

type Listeners = Parameters<PluginPageHostAdapter['listen']>[0];
interface Document {
  contextId: number;
  documentId: string;
}
interface Target {
  tabId: number;
  targetId: string;
  client: CdpChildSession;
  parent: Awaited<ReturnType<CdpSession['getBrowserClient']>>;
  mainFrameId: string;
  mainTarget: boolean;
  frames: Map<string, string>;
  documents: Map<string, Document>;
  worlds: Map<string, { contextId: number; documentId: string; frameId: string }>;
  userScriptIds: Map<string, string[]>;
  dispose: () => void;
}

const CDP_USER_SCRIPTS_KEY = 'pluginUserScripts.v1';

function matchPatternToRegExpSource(pattern: string): string {
  const match = pattern.match(
    /^(\*|https?):\/\/(\*|\*\.[a-z0-9.-]+|[a-z0-9.-]+|localhost)(:\d+)?(\/[^#]*)$/i,
  );
  if (!match) return '^$';
  const scheme = match[1] === '*' ? 'https?' : match[1].toLowerCase();
  const host = match[2].toLowerCase();
  const hostExpr =
    host === '*'
      ? '[^/:]+'
      : host.startsWith('*.')
        ? `(?:[^/:]+\\.)?${host.slice(2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
        : host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const portExpr = match[3] ? match[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '(?::\\d+)?';
  const pathExpr = match[4]
    .split('*')
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return `^${scheme}://${hostExpr}${portExpr}${pathExpr}(?:#.*)?$`;
}

function wrapCdpUserScript(script: PluginPageRegisteredScript): string {
  const matchSources = script.matches.map(matchPatternToRegExpSource);
  const excludeSources = (script.excludeMatches ?? []).map(matchPatternToRegExpSource);
  const runAt = script.runAt ?? 'document_idle';
  const allFrames = script.allFrames === true;
  return `(() => {
    try {
      if (!${JSON.stringify(allFrames)} && window !== window.top) return;
      const href = String(location.href || '');
      const matches = ${JSON.stringify(matchSources)}.map(s => new RegExp(s, 'i'));
      const excludes = ${JSON.stringify(excludeSources)}.map(s => new RegExp(s, 'i'));
      if (!matches.some(r => r.test(href)) || excludes.some(r => r.test(href))) return;
      const run = () => {
${script.code}
      };
      const runAt = ${JSON.stringify(runAt)};
      if (runAt === 'document_start') {
        run();
      } else if (runAt === 'document_end') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
        else run();
      } else {
        if (document.readyState === 'complete') queueMicrotask(run);
        else window.addEventListener('load', () => queueMicrotask(run), { once: true });
      }
    } catch (error) {
      console.error('[mearl:user-script]', error);
    }
  })();`;
}

function toCdpUserScriptInfo(script: PluginPageRegisteredScript): PluginPageRegisteredScriptInfo {
  return {
    id: script.id,
    matches: script.matches,
    ...(script.excludeMatches?.length ? { excludeMatches: script.excludeMatches } : {}),
    runAt: script.runAt ?? 'document_idle',
    world: script.world ?? 'USER_SCRIPT',
    allFrames: script.allFrames === true,
  };
}

const CDP_PLUGIN_PAGES_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_STORAGE_FILE = /^session-[a-f0-9]{16}\.json$/;
let pluginPagesPrunedThisProcess = false;

function removeEmptyDir(dir: string): boolean {
  try {
    rmdirSync(dir);
    return true;
  } catch {
    return false;
  }
}

/** Session values belong to one browser lifetime; persistent activation rules outlive it. */
export function pruneCdpSessionStorage(storageFile: string, currentIdentity?: string): void {
  const dir = `${storageFile}.d`;
  for (const file of listRecordFiles(dir)) {
    if (!SESSION_STORAGE_FILE.test(basename(file))) continue;
    const saved = readRecord(file);
    if (saved && (currentIdentity === undefined || saved.identity !== currentIdentity))
      removeRecordIfPid(file, saved.pid);
  }
  removeEmptyDir(dir);
}

/**
 * Reclaim empty `.json.d` directories and stale session-only directories whose owners have
 * exited past the grace period. Directories with persistent activation rules are never deleted.
 */
export function pruneStaleCdpPluginPages(
  currentStorageFile: string,
  options: { maxAgeMs?: number; now?: number } = {},
): number {
  const maxAgeMs = options.maxAgeMs ?? CDP_PLUGIN_PAGES_MAX_AGE_MS;
  const now = options.now ?? Date.now();
  const root = dirname(currentStorageFile);
  const currentDirName = `${basename(currentStorageFile)}.d`;

  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.endsWith('.json.d') || entry === currentDirName) continue;
    const dir = join(root, entry);
    let children: string[];
    try {
      children = readdirSync(dir);
    } catch {
      continue;
    }
    if (children.length === 0) {
      if (removeEmptyDir(dir)) removed++;
      continue;
    }
    if (!children.every(name => SESSION_STORAGE_FILE.test(name))) continue;

    const files = children.map(name => join(dir, name));
    const records: Array<{ file: string; pid: number | null }> = [];
    let allStale = true;
    for (const file of files) {
      let mtimeMs: number;
      try {
        mtimeMs = statSync(file).mtimeMs;
      } catch {
        allStale = false;
        break;
      }
      if (now - mtimeMs < maxAgeMs) {
        allStale = false;
        break;
      }
      const saved = readRecord(file);
      if (saved && isDaemonRecordAlive(saved)) {
        allStale = false;
        break;
      }
      records.push({ file, pid: saved ? saved.pid : null });
    }
    if (!allStale) continue;

    for (const { file, pid } of records) {
      if (pid === null) removeRecord(file);
      else removeRecordIfPid(file, pid);
    }
    if (removeEmptyDir(dir)) removed++;
  }
  return removed;
}

/** Port-shaped bridge keeps the document runtime independent of Chrome extension APIs. */
export function installCdpPluginPageBridge(binding: string): void {
  const root = globalThis as any;
  if (root.__mearlPluginPageBridge === binding) return;
  root.__mearlPluginPageDisconnect?.();
  root.__mearlPluginPageBridge = binding;
  const ports = new Map<string, any>();
  root.__mearlPluginPageDisconnect = () => {
    for (const port of [...ports.values()]) port.disconnect();
  };
  root.__mearlPluginPageReceive = (id: string, message: any) => ports.get(id)?.receive(message);
  root.__mearlPluginPageConnect = (name: string) => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), value =>
      value.toString(16).padStart(2, '0'),
    ).join('');
    const messages = new Set<(message: any) => void>(),
      disconnected = new Set<() => void>();
    let closed = false,
      touched = Date.now();
    const post = (message: unknown) => root[binding](JSON.stringify(message));
    const disconnect = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      ports.delete(id);
      try {
        post({ type: 'disconnect', id });
      } catch {
        /* The CDP connection may have ended. */
      }
      for (const listener of disconnected) listener();
    };
    const timer = setInterval(() => {
      if (Date.now() - touched > 30000) disconnect();
    }, 1000);
    ports.set(id, {
      disconnect,
      receive(message: any) {
        touched = Date.now();
        if (message.type === 'disconnect') {
          disconnect();
          return;
        }
        for (const listener of messages) listener(message);
      },
    });
    queueMicrotask(() => {
      if (!closed) post({ type: 'connect', id, name });
    });
    return {
      postMessage: (message: unknown) => {
        if (!closed) post({ type: 'message', id, message });
      },
      disconnect,
      onMessage: { addListener: (listener: (message: any) => void) => messages.add(listener) },
      onDisconnect: { addListener: (listener: () => void) => disconnected.add(listener) },
    };
  };
}

class CdpPageAdapter implements PluginPageHostAdapter {
  readonly session;
  readonly persistent;
  private listeners?: Listeners;
  private readonly binding = `__mearlPluginPage_${randomUUID().replaceAll('-', '')}`;
  private readonly targets = new Map<string, Promise<Target>>();
  private readonly ports = new Map<
    string,
    { target: Target; contextId: number; message: (value: any) => void; disconnect: () => void }
  >();
  private stopped = false;
  private storage?: Promise<{
    identity: string;
    session: Record<string, any>;
    persistent: Record<string, any>;
  }>;

  constructor(
    private readonly cdp: CdpSession,
    private readonly storageFile: string,
  ) {
    const store = (area: 'session' | 'persistent') => ({
      get: async (keys: string[]) => {
        const state = await this.load();
        const values: Record<string, any> = {};
        for (const key of keys) {
          if (!Object.hasOwn(state[area], key)) {
            const saved = readRecord(this.storagePath(area, key));
            state[area][key] =
              area === 'persistent' || saved?.identity === state.identity
                ? saved?.value
                : undefined;
          }
          values[key] = state[area][key];
        }
        return structuredClone(values);
      },
      set: async (values: Record<string, any>) => {
        const state = await this.load();
        ensureDir(`${this.storageFile}.d`);
        for (const [key, value] of Object.entries(values)) {
          const snapshot = structuredClone(value);
          writeRecord(this.storagePath(area, key), {
            pid: process.pid,
            identity: state.identity,
            value: snapshot,
          });
          state[area][key] = snapshot;
        }
      },
    });
    this.session = store('session');
    this.persistent = store('persistent');
  }

  private storagePath(area: 'session' | 'persistent', key: string): string {
    return join(`${this.storageFile}.d`, `${area}-${hashKey(key)}.json`);
  }

  private load() {
    return (this.storage ??= (async () => {
      const identity = await this.cdp.browserSessionIdentity();
      pruneCdpSessionStorage(this.storageFile, identity);
      if (!pluginPagesPrunedThisProcess) {
        pluginPagesPrunedThisProcess = true;
        pruneStaleCdpPluginPages(this.storageFile);
      }
      return {
        identity,
        session: {} as Record<string, any>,
        persistent: {} as Record<string, any>,
      };
    })());
  }

  listen(listeners: Listeners): () => void {
    this.listeners = listeners;
    const removeConnected = this.cdp.onBrowserConnected(() => {
      void this.watchBrowser().catch(() => {});
    });
    void this.watchBrowser().catch(() => {});
    return () => {
      this.stopped = true;
      this.listeners = undefined;
      removeConnected();
      this.removeDestroyed?.();
      for (const port of this.ports.values()) port.disconnect();
      for (const target of this.targets.values())
        void target.then(value => value.dispose()).catch(() => {});
      this.targets.clear();
    };
  }

  private watchedBrowser?: Awaited<ReturnType<CdpSession['getBrowserClient']>>;
  private removeDestroyed?: () => void;
  private async watchBrowser() {
    const browser = await this.cdp.getBrowserClient();
    if (this.stopped || browser === this.watchedBrowser) return;
    this.removeDestroyed?.();
    this.watchedBrowser = browser;
    const state = await this.load();
    if (state.identity !== browser.identity) {
      for (const target of this.targets.values())
        void target.then(value => value.dispose()).catch(() => {});
      this.targets.clear();
      state.identity = browser.identity;
      state.session = {};
      await this.listeners?.reset();
    }
    if (this.stopped || browser !== this.watchedBrowser) return;
    const removeDestroyed = browser.on('Target.targetDestroyed', ({ targetId }) => {
      const pending = this.targets.get(targetId);
      if (!pending) return;
      this.targets.delete(targetId);
      void pending
        .then(target => {
          target.dispose();
          if (target.mainTarget) this.listeners?.removed(target.tabId);
          else
            this.listeners?.committed({
              tabId: target.tabId,
              frameId: target.mainFrameId,
              documentId: `departed:${randomUUID()}`,
              url: '',
            });
        })
        .catch(() => {});
    });
    const changed = ({ targetInfo }: any) => {
      if (targetInfo?.type !== 'page' || !/^https?:/.test(targetInfo.url)) return;
      void this.cdp
        .ensureTargetRegistered(targetInfo.targetId)
        .then(tabId => this.listeners?.completed({ tabId }))
        .catch(() => {});
    };
    const removeCreated = browser.on('Target.targetCreated', changed);
    const removeChanged = browser.on('Target.targetInfoChanged', changed);
    this.removeDestroyed = () => {
      removeDestroyed();
      removeCreated();
      removeChanged();
    };
    await browser.sendCommand('Target.setDiscoverTargets', { discover: true });
  }

  async tabs(): Promise<number[]> {
    const browser = await this.cdp.getBrowserClient();
    const { targetInfos = [] } = await browser.sendCommand('Target.getTargets', {});
    const targets = await this.cdp.publicPageTargets(targetInfos);
    return Promise.all(
      targets
        .filter(target => /^https?:/.test(target.url))
        .map(target => this.cdp.ensureTargetRegistered(target.targetId)),
    );
  }

  private target(tabId: number, targetId: string): Promise<Target> {
    const previous = this.targets.get(targetId);
    if (previous)
      return previous.then(target => {
        if (!target.client.closed) return target;
        if (this.targets.get(targetId) === previous) this.targets.delete(targetId);
        target.dispose();
        return this.target(tabId, targetId);
      });
    const pending = this.attachTarget(tabId, targetId);
    this.targets.set(targetId, pending);
    void pending.catch(() => {
      if (this.targets.get(targetId) === pending) this.targets.delete(targetId);
    });
    return pending;
  }

  private async attachTarget(tabId: number, targetId: string): Promise<Target> {
    const parent = await this.cdp.getBrowserClient();
    const page = await this.cdp.getPageSession(tabId);
    const { sessionId } = await parent.sendCommand('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const client = parent.createChildSession(sessionId);
    const disposers: Array<() => void> = [];
    const target: Target = {
      tabId,
      targetId,
      parent,
      client,
      mainFrameId: '',
      mainTarget: page.targetId === targetId,
      frames: new Map(),
      documents: new Map(),
      worlds: new Map(),
      userScriptIds: new Map(),
      dispose: () => {
        for (const remove of disposers.splice(0)) remove();
        for (const [id, port] of this.ports)
          if (port.target === target) {
            port.disconnect();
            this.ports.delete(id);
          }
        target.documents.clear();
        target.worlds.clear();
        void parent.sendCommand('Target.detachFromTarget', { sessionId }, 3000).catch(() => {});
      },
    };
    const invalidate = (frameId: string) => {
      target.documents.delete(frameId);
      for (const [name, world] of target.worlds)
        if (world.frameId === frameId) target.worlds.delete(name);
      for (const [id, port] of this.ports)
        if (
          port.target === target &&
          ![...target.worlds.values()].some(world => world.contextId === port.contextId)
        ) {
          port.disconnect();
          this.ports.delete(id);
        }
      this.listeners?.committed({
        tabId,
        frameId,
        documentId: `departed:${randomUUID()}`,
        url: target.frames.get(frameId) ?? '',
        mainFrame: target.mainTarget && frameId === target.mainFrameId,
      });
    };
    disposers.push(
      client.on('Runtime.executionContextCreated', ({ context }) => {
        const frameId = context?.auxData?.frameId;
        if (typeof frameId !== 'string' || context.auxData.isDefault !== true) return;
        target.documents.set(frameId, {
          contextId: context.id,
          documentId: typeof context.uniqueId === 'string' ? context.uniqueId : randomUUID(),
        });
        queueMicrotask(() => {
          if (!this.stopped) this.listeners?.completed({ tabId });
        });
      }),
      client.on('Runtime.executionContextDestroyed', ({ executionContextId }) => {
        for (const [frameId, document] of target.documents)
          if (document.contextId === executionContextId) invalidate(frameId);
        for (const [name, world] of target.worlds)
          if (world.contextId === executionContextId) target.worlds.delete(name);
        for (const port of this.ports.values())
          if (port.target === target && port.contextId === executionContextId) port.disconnect();
      }),
      client.on('Runtime.executionContextsCleared', () => {
        for (const frameId of [...target.documents.keys()]) invalidate(frameId);
      }),
      client.on('Page.frameNavigated', ({ frame }) => {
        target.frames.set(frame.id, frame.url);
        invalidate(frame.id);
      }),
      client.on('Page.frameDetached', ({ frameId }) => invalidate(frameId)),
      client.on('Page.navigatedWithinDocument', ({ frameId, url }) => {
        target.frames.set(frameId, url);
        const document = target.documents.get(frameId);
        if (document)
          this.listeners?.navigation({ tabId, frameId, documentId: document.documentId, url });
      }),
      client.on('Runtime.bindingCalled', params => {
        void this.receive(target, params).catch(() => {});
      }),
    );
    try {
      const { frameTree } = await client.sendCommand('Page.getFrameTree', {});
      const append = (tree: any) => {
        target.frames.set(tree.frame.id, tree.frame.url);
        for (const child of tree.childFrames ?? []) append(child);
      };
      target.mainFrameId = frameTree.frame.id;
      append(frameTree);
      await client.sendCommand('Page.enable');
      await client.sendCommand('Runtime.addBinding', { name: this.binding });
      await client.sendCommand('Runtime.enable');
      if (this.stopped) throw new Error('CDP page host stopped during attachment');
      const savedUserScripts = readRecord(this.storagePath('persistent', CDP_USER_SCRIPTS_KEY));
      if (
        savedUserScripts?.value &&
        typeof savedUserScripts.value === 'object' &&
        !Array.isArray(savedUserScripts.value) &&
        Object.keys(savedUserScripts.value).length > 0
      ) {
        await this.applyAllUserScriptsToTarget(
          target,
          savedUserScripts.value as Record<string, PluginPageRegisteredScript[]>,
        );
      }
      return target;
    } catch (error) {
      target.dispose();
      throw error;
    }
  }

  private async documentTarget(tabId: number, frame: PluginPageFrame, expectedDocumentId?: string) {
    const page = await this.cdp.getPageSession(tabId);
    let target = await this.target(tabId, page.targetId);
    let frameId = frame === 'main' || frame === 0 ? target.mainFrameId : frame;
    if (frame === 'business') {
      const endpoint = await resolveCdpDeviceShellPageEndpoint(page);
      frameId =
        endpoint.frameId ??
        (endpoint.client === page.client
          ? target.mainFrameId
          : (await endpoint.client.sendCommand('Page.getFrameTree', {})).frameTree.frame.id);
    }
    if (typeof frameId !== 'string' || !frameId)
      throw new Error('CDP plugin pages require a frame ID from page_frames');
    if (!target.documents.has(frameId)) {
      const entries = await readCdpFrameEntries(page);
      const entry = entries.find(entry => entry.frame.frameId === frameId);
      if (!entry) throw new Error('PLUGIN_PAGE_DOCUMENT_UNAVAILABLE: CDP frame is unavailable');
      target = await this.target(tabId, entry.targetId);
    }
    const document = target.documents.get(frameId);
    if (
      !document ||
      (expectedDocumentId !== undefined && expectedDocumentId !== document.documentId)
    )
      throw new Error('PLUGIN_PAGE_INVALIDATED: CDP document changed');
    const url = target.frames.get(frameId);
    if (
      !url ||
      (!/^https?:/.test(url) &&
        !(
          target.targetId === page.targetId &&
          frameId === target.mainFrameId &&
          url.startsWith('file:///')
        ))
    )
      throw new Error('Plugin pages require an HTTP(S) document or a main-frame local preview');
    return { target, identity: { tabId, frameId, documentId: document.documentId, url } };
  }

  async resolve(
    tabId: number,
    frame: PluginPageFrame,
    expectedDocumentId?: string,
  ): Promise<Omit<PluginPageTarget, 'browserSessionId'>> {
    return (await this.documentTarget(tabId, frame, expectedDocumentId)).identity;
  }

  async execute(
    instance: PluginPageInstance,
    code: string,
    timeoutMs = 30000,
    world: PluginPageScriptWorld = 'USER_SCRIPT',
  ): Promise<any> {
    const identity = instance.target;
    const { target, identity: current } = await this.documentTarget(
      identity.tabId,
      identity.frameId,
      identity.documentId,
    );
    let contextId: number;
    if (world === 'MAIN') {
      const document = target.documents.get(String(identity.frameId));
      if (!document || document.documentId !== current.documentId)
        throw new Error('PLUGIN_PAGE_INVALIDATED: Main world execution context is unavailable');
      contextId = document.contextId;
    } else {
      const key = `${identity.frameId}:${instance.plugin}`;
      let isolated = target.worlds.get(key);
      if (!isolated || isolated.documentId !== current.documentId) {
        const context = await target.client.sendCommand('Page.createIsolatedWorld', {
          frameId: identity.frameId,
          worldName: `mearl-page-${instance.plugin}`,
        });
        isolated = {
          contextId: context.executionContextId,
          documentId: current.documentId,
          frameId: String(identity.frameId),
        };
        target.worlds.set(key, isolated);
        try {
          const installed = await target.client.sendCommand('Runtime.evaluate', {
            expression: `(${installCdpPluginPageBridge.toString()})(${JSON.stringify(this.binding)})`,
            contextId: isolated.contextId,
            returnByValue: true,
          });
          if (installed.exceptionDetails)
            throw new Error(
              installed.exceptionDetails.text ?? 'CDP page bridge could not be installed',
            );
        } catch (error) {
          if (target.worlds.get(key) === isolated) target.worlds.delete(key);
          throw error;
        }
      }
      contextId = isolated.contextId;
    }
    const reply = await target.client.sendCommand(
      'Runtime.evaluate',
      {
        expression: `(async () => { try { return { ok: true, value: await (${code}\n) }; } catch (error) { return { ok: false, error: String(error?.message ?? error) }; } })()`,
        contextId,
        awaitPromise: true,
        returnByValue: true,
      },
      timeoutMs,
    );
    await this.resolve(identity.tabId, identity.frameId, identity.documentId);
    if (reply.exceptionDetails || reply.result?.value?.ok !== true)
      throw new Error(
        reply.result?.value?.error ?? reply.exceptionDetails?.text ?? 'CDP page returned no result',
      );
    return reply.result.value.value;
  }

  private async readStoredUserScripts(): Promise<Record<string, PluginPageRegisteredScript[]>> {
    const stored = await this.persistent.get([CDP_USER_SCRIPTS_KEY]);
    const raw = stored[CDP_USER_SCRIPTS_KEY];
    return raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, PluginPageRegisteredScript[]>)
      : {};
  }

  private async applyUserScriptsToTarget(
    target: Target,
    namespace: string,
    plugin: string,
    scripts: PluginPageRegisteredScript[],
  ): Promise<void> {
    const previous = target.userScriptIds.get(namespace) ?? [];
    for (const identifier of previous) {
      await target.client
        .sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier }, 5000)
        .catch(() => {});
    }
    if (!scripts.length) {
      target.userScriptIds.delete(namespace);
      return;
    }
    const ids: string[] = [];
    for (const script of scripts) {
      const world = script.world ?? 'USER_SCRIPT';
      const params: Record<string, unknown> = {
        source: wrapCdpUserScript(script),
      };
      if (world === 'USER_SCRIPT') params.worldName = `mearl-page-${plugin}`;
      const result = await target.client
        .sendCommand('Page.addScriptToEvaluateOnNewDocument', params, 5000)
        .catch(() => null);
      if (result?.identifier) ids.push(String(result.identifier));
    }
    target.userScriptIds.set(namespace, ids);
  }

  private async applyAllUserScriptsToTarget(
    target: Target,
    all: Record<string, PluginPageRegisteredScript[]>,
  ): Promise<void> {
    for (const [namespace, scripts] of Object.entries(all)) {
      const plugin = namespace.split(':')[0] ?? '';
      if (!plugin || !Array.isArray(scripts) || !scripts.length) continue;
      await this.applyUserScriptsToTarget(target, namespace, plugin, scripts);
    }
  }

  async getUserScripts(
    plugin: string,
    installationId: string,
  ): Promise<PluginPageRegisteredScriptInfo[]> {
    const all = await this.readStoredUserScripts();
    const list = all[`${plugin}:${installationId}`] ?? [];
    return list.map(toCdpUserScriptInfo);
  }

  async syncUserScripts(
    plugin: string,
    installationId: string,
    scripts: PluginPageRegisteredScript[],
  ): Promise<PluginPageRegisteredScriptInfo[]> {
    const namespace = `${plugin}:${installationId}`;
    const all = await this.readStoredUserScripts();
    if (scripts.length) all[namespace] = scripts;
    else delete all[namespace];
    await this.persistent.set({ [CDP_USER_SCRIPTS_KEY]: all });
    await Promise.all(
      [...this.targets.values()].map(async targetPromise => {
        const target = await targetPromise.catch(() => null);
        if (target) await this.applyUserScriptsToTarget(target, namespace, plugin, scripts);
      }),
    );
    return scripts.map(toCdpUserScriptInfo);
  }

  reconnect(instance: PluginPageInstance): Promise<boolean> {
    return this.execute(
      instance,
      `(() => { const instance = globalThis.__mearlPluginPageInstances?.get(${JSON.stringify(instance.instanceId)}); if (!instance) return false; instance.reconnect(); return true; })()`,
    );
  }

  private async receive(target: Target, params: any): Promise<void> {
    if (
      this.stopped ||
      params.name !== this.binding ||
      typeof params.payload !== 'string' ||
      params.payload.length > 128 * 1024
    )
      return;
    const world = [...target.worlds.values()].find(
      world =>
        world.contextId === params.executionContextId &&
        target.documents.get(world.frameId)?.documentId === world.documentId,
    );
    if (!world) return;
    const message = JSON.parse(params.payload);
    if (typeof message.id !== 'string' || message.id.length > 80) return;
    if (message.type !== 'connect') {
      const connection = this.ports.get(message.id);
      if (
        !connection ||
        connection.target !== target ||
        connection.contextId !== params.executionContextId
      )
        return;
      if (message.type === 'disconnect') {
        connection.disconnect();
        this.ports.delete(message.id);
      } else if (message.type === 'message') connection.message(message.message);
      return;
    }
    if (typeof message.name !== 'string' || this.ports.has(message.id) || this.ports.size >= 64)
      return;
    const events = new Set<(value: any) => void>(),
      disconnects = new Set<() => void>();
    let connected = true;
    const connection = {
      target,
      contextId: params.executionContextId,
      message: (value: any) => {
        for (const listener of events) listener(value);
      },
      disconnect: () => {
        if (!connected) return;
        connected = false;
        this.ports.delete(message.id);
        for (const listener of disconnects) listener();
      },
    };
    this.ports.set(message.id, connection);
    const deliver = (value: any) =>
      target.client
        .sendCommand(
          'Runtime.evaluate',
          {
            expression: `globalThis.__mearlPluginPageReceive?.(${JSON.stringify(message.id)},${JSON.stringify(value)})`,
            contextId: params.executionContextId,
            returnByValue: true,
          },
          5000,
        )
        .catch(() => connection.disconnect());
    const port: PluginPagePort = {
      name: message.name,
      sender: { tab: { id: target.tabId }, frameId: world.frameId, documentId: world.documentId },
      postMessage: value => {
        if (connected) void deliver(value);
      },
      disconnect: () => {
        void deliver({ type: 'disconnect' });
        connection.disconnect();
      },
      onMessage: { addListener: listener => events.add(listener) },
      onDisconnect: { addListener: listener => disconnects.add(listener) },
    };
    this.listeners?.connect(port);
  }
}

export class CdpPluginPageHost extends PluginPageRuntimeHost {
  constructor(
    cdp: CdpSession,
    native: PluginPageNativeCall,
    options: { browserId: string; storageFile?: string },
  ) {
    super(
      native,
      new CdpPageAdapter(
        cdp,
        options.storageFile ?? keyedConfigFile('plugin-pages', options.browserId),
      ),
    );
  }
}

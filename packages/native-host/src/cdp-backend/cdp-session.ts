/**
 * CDP session manager — maintains browser-level and page-level CDP connections.
 *
 * - Browser client: connected to the browser's top-level WebSocket endpoint.
 *   Used for Target.* commands (list/open/close tabs).
 * - Page sessions: per-target connections used for page interaction, screenshots,
 *   and buffered network/log/event collection.
 */

import http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { NodePageRuntimeStore, type PageRuntimeOwner } from '../page-runtime-store.js';
import { dirname } from 'node:path';
import { ensureDir, readRecord, writeRecord, processIdentity } from '@mearl/daemon-core';
import type { ControlSource, ResolvedEmulationConfig } from '@mearl/browser-core';
import { CdpClient, type CdpChildSession } from './client.js';
import { normalizeCdpEndpointConfig, type CdpEndpointConfig } from './endpoint.js';
import type { CdpBuffers } from './buffers.js';
import { discoverTargets, readDevToolsActivePort, type CdpTarget } from './discover.js';
import type { PageAction } from './action-registry.js';
import { CdpPageRuntime, CdpTargetAlreadyOwnedError } from './page-runtime.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PageSession {
  /** External owners check their native task lease before host-side effects. */
  assertHostControl?: () => Promise<void>;
  hostSignal?: AbortSignal;
  actionSignal?(): AbortSignal;
  actionCleanup?<T>(run: () => Promise<T>): () => Promise<T>;
  assertRequestDeadline(): void;
  activate(): Promise<void>;
  pendingHostRequests?: number;
  onHostRequestActivity?: (active: boolean) => void;
  tabId: number;
  client: CdpClient | CdpChildSession;
  buffers: CdpBuffers;
  targetId: string;
  runtimeOwner?: PageRuntimeOwner;
  url: string;
  emulation?: {
    mobile: boolean;
    touch: boolean;
    config?: ResolvedEmulationConfig;
    deviceShell?: boolean;
    splitScreen?: boolean;
  };
}

export interface CdpSessionOptions {
  port?: number;
  userDataDir?: string;
  useActivePortFile?: boolean;
  requireActivePortFile?: boolean;
  endpointUrl?: string;
  endpointHeaders?: Record<string, string>;
  endpointHandshakeTimeoutMs?: number;
  endpointResolver?: () => Promise<string | CdpEndpointConfig>;
  targetRegistryFile?: string;
  onTabRemoved?: (tabId: number) => void;
}

export interface CdpAvailabilityProbe {
  available: boolean;
  error?: string;
}

interface BrowserEndpoint {
  url: string;
  headers?: Record<string, string>;
  handshakeTimeoutMs?: number;
  approvalRequired?: boolean;
  discoveryFileError?: Error;
}

class CdpHttpDiscoveryError extends Error {
  constructor(readonly statusCode: number) {
    super(`CDP HTTP discovery returned status ${statusCode}`);
  }
}

export function isImplicitlySelectablePageUrl(url: string): boolean {
  return (
    !url.startsWith('chrome-extension://') &&
    !url.startsWith('about:') &&
    !url.startsWith('chrome://')
  );
}

export function isCdpRequestTargetUrl(url: string): boolean {
  return /^about:blank#mearl-request-[\da-f-]{36}$/.test(url);
}

// ─── CdpSession ───────────────────────────────────────────────────────────────

export class CdpSession {
  readonly port: number;
  readonly userDataDir?: string;
  private readonly endpointUrl?: string;
  private readonly endpointHeaders?: Record<string, string>;
  private readonly endpointHandshakeTimeoutMs?: number;
  private readonly useActivePortFile: boolean = true;
  private readonly requireActivePortFile: boolean = false;
  private readonly endpointResolver?: () => Promise<string | CdpEndpointConfig>;
  private readonly targetRegistryFile?: string;
  private readonly onTabRemoved?: (tabId: number) => void;
  private browserClient: CdpClient | null = null;
  private runtimeBrowserOwner?: Omit<PageRuntimeOwner, 'target'>;
  private browserClientPromise: Promise<CdpClient> | null = null;
  private browserConnectedListeners = new Set<() => void>();
  private pageSessions = new Map<string, CdpPageRuntime>();
  private pageSessionPromises = new Map<string, Promise<PageSession>>();
  private pageSessionInitializers = new Set<(session: PageSession) => Promise<void>>();
  private controlSession = new AsyncLocalStorage<() => void>();
  private requestTargets = new Set<string>();
  private requestTargetCreations = new Set<Promise<string>>();
  /** Virtual tabId counter → CDP targetId */
  private tabIdMap = new Map<number, string>();
  private nextTabId = 1000;

  constructor(options: number | CdpSessionOptions = 9222) {
    if (typeof options === 'number') {
      this.port = options;
      return;
    }
    this.port = options.port ?? 9222;
    this.userDataDir = options.userDataDir;
    this.useActivePortFile = options.useActivePortFile ?? true;
    this.requireActivePortFile = options.requireActivePortFile ?? false;
    this.endpointUrl = options.endpointUrl;
    this.endpointHeaders = options.endpointHeaders;
    this.endpointHandshakeTimeoutMs = options.endpointHandshakeTimeoutMs;
    this.endpointResolver = options.endpointResolver;
    this.targetRegistryFile = options.targetRegistryFile;
    this.onTabRemoved = options.onTabRemoved;
  }

  // ── Browser-level ──────────────────────────────────────────────────────────

  async getBrowserClient(): Promise<CdpClient> {
    if (this.browserClient && !this.browserClient.closed) {
      return this.browserClient;
    }

    if (!this.browserClientPromise) {
      this.browserClientPromise = this.connectBrowserClient();
    }

    const pending = this.browserClientPromise;
    try {
      return await pending;
    } finally {
      if (this.browserClientPromise === pending) {
        this.browserClientPromise = null;
      }
    }
  }

  onBrowserConnected(listener: () => void): () => void {
    this.browserConnectedListeners.add(listener);
    return () => this.browserConnectedListeners.delete(listener);
  }

  async browserSessionIdentity(): Promise<string> {
    return (await this.getBrowserClient()).identity;
  }

  // ── Page-level ─────────────────────────────────────────────────────────────

  /**
   * Get (or create) a page session.
   *
   * @param virtualTabId  Numeric tabId returned by `tab_open` (optional).
   *                      If omitted, connects to the first available page target.
   */
  async getPageSession(virtualTabId?: number): Promise<PageSession> {
    if (this.targetRegistryFile) await this.getBrowserClient();
    let targetId: string | undefined;

    if (virtualTabId !== undefined) {
      targetId = this.tabIdMap.get(virtualTabId);
      if (!targetId) {
        throw new Error(`Tab ${virtualTabId} not found. Open a tab first with tab_open.`);
      }
    }

    if (targetId) {
      const existing = this.pageSessions.get(targetId);
      if (existing && !existing.closed) return this.preparePageSession(existing.page);
      const pending = this.pageSessionPromises.get(targetId);
      if (pending) return pending;
    }

    // Discover a page target
    const target = targetId
      ? await this.findTargetById(targetId)
      : await this.findDefaultPageTarget();

    if (!target) {
      throw new Error(
        virtualTabId
          ? `CDP target for tab ${virtualTabId} is no longer available`
          : 'No implicitly selectable page target found. about:, chrome:, and extension pages are excluded; pass a tabId returned by tab_open or open a web page.',
      );
    }

    const existing = this.pageSessions.get(target.id);
    if (existing && !existing.closed) return this.preparePageSession(existing.page);
    const pending = this.pageSessionPromises.get(target.id);
    if (pending) return pending;

    return this.getOrCreatePageSession(target);
  }

  /** Register a newly opened target as a virtual tabId and return the numeric ID. */
  async registerTarget(targetId: string): Promise<number> {
    const virtualId = await this.ensureTargetRegistered(targetId);

    const target = await this.findTargetById(targetId);
    if (target) {
      await this.getOrCreatePageSession(target);
    }

    return virtualId;
  }

  /** Return the existing virtual tabId for a target, registering it when first discovered. */
  async ensureTargetRegistered(targetId: string): Promise<number> {
    if (this.targetRegistryFile) await this.getBrowserClient();
    if (this.requestTargetCreations.size)
      await Promise.allSettled([...this.requestTargetCreations]);
    if (this.requestTargets.has(targetId)) throw new Error('Internal CDP request target');
    for (const [virtualId, registeredTargetId] of this.tabIdMap) {
      if (registeredTargetId === targetId) return virtualId;
    }
    const virtualId = this.nextTabId++;
    this.tabIdMap.set(virtualId, targetId);
    try {
      this.saveTargetRegistry();
    } catch (error) {
      this.tabIdMap.delete(virtualId);
      this.nextTabId = virtualId;
      throw error;
    }
    return virtualId;
  }

  async createRequestTarget(
    browser: CdpClient,
    options: { hidden: boolean; browserContextId?: string },
    timeout: number,
  ): Promise<string> {
    const url = `about:blank#mearl-request-${randomUUID()}`;
    const pending = browser
      .sendCommand('Target.createTarget', { ...options, url, background: true }, timeout)
      .then(({ targetId }) => {
        if (typeof targetId !== 'string' || !targetId)
          throw new Error('CDP did not return a request target ID');
        this.requestTargets.add(targetId);
        return targetId;
      });
    this.requestTargetCreations.add(pending);
    try {
      return await pending;
    } catch (error) {
      // A timed-out create command may still have created the inert marker page.
      const open = await browser.sendCommand('Target.getTargets', {}, 1000).catch(() => null);
      const target = open?.targetInfos?.find((entry: { url?: string }) => entry.url === url);
      if (target) await this.closeRequestTarget(browser, target.targetId);
      throw error;
    } finally {
      this.requestTargetCreations.delete(pending);
    }
  }

  async closeRequestTarget(browser: CdpClient, targetId: string): Promise<void> {
    if (browser.closed) return;
    const closed = await browser
      .sendCommand('Target.closeTarget', { targetId }, 2000)
      .catch(() => null);
    if (closed?.success) this.requestTargets.delete(targetId);
  }

  async publicPageTargets<T extends { targetId: string; type: string; url: string }>(
    targets: T[],
  ): Promise<T[]> {
    if (this.requestTargetCreations.size)
      await Promise.allSettled([...this.requestTargetCreations]);
    return targets.filter(
      target =>
        target.type === 'page' &&
        !isCdpRequestTargetUrl(target.url) &&
        !this.requestTargets.has(target.targetId),
    );
  }

  private restoreTargetRegistry(identity: string): void {
    if (!this.targetRegistryFile) return;
    const saved = readRecord(this.targetRegistryFile);
    this.tabIdMap.clear();
    // Stale requests must not address a new tab when the browser endpoint changes.
    if (
      typeof saved?.nextTabId === 'number' &&
      Number.isSafeInteger(saved.nextTabId) &&
      saved.nextTabId >= 1000
    )
      this.nextTabId = Math.max(this.nextTabId, saved.nextTabId);
    if (saved?.identity !== identity || !Array.isArray(saved.targets)) return;
    const seenTargets = new Set<string>();
    const restored = new Map<number, string>();
    for (const entry of saved.targets) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        !Number.isSafeInteger(entry[0]) ||
        entry[0] < 1000 ||
        typeof entry[1] !== 'string' ||
        !entry[1] ||
        restored.has(entry[0]) ||
        seenTargets.has(entry[1])
      )
        return;
      restored.set(entry[0], entry[1]);
      seenTargets.add(entry[1]);
    }
    const nextTabId = saved.nextTabId;
    if (
      typeof nextTabId !== 'number' ||
      !Number.isSafeInteger(nextTabId) ||
      nextTabId < 1000 ||
      [...restored.keys()].some(id => id >= nextTabId)
    )
      return;
    this.tabIdMap = restored;
    this.nextTabId = Math.max(this.nextTabId, nextTabId);
  }

  private saveTargetRegistry(): void {
    if (!this.targetRegistryFile || !this.browserClient) return;
    ensureDir(dirname(this.targetRegistryFile));
    writeRecord(this.targetRegistryFile, {
      pid: process.pid,
      identity: this.browserClient.identity,
      nextTabId: this.nextTabId,
      targets: [...this.tabIdMap],
    });
  }

  addPageSessionInitializer(initializer: (session: PageSession) => Promise<void>): () => void {
    this.pageSessionInitializers.add(initializer);
    return () => this.pageSessionInitializers.delete(initializer);
  }

  async attachOpenPageTargets(): Promise<void> {
    const browser = await this.getBrowserClient();
    const result = await browser.sendCommand('Target.getTargets', {});
    for (const target of await this.publicPageTargets(result.targetInfos ?? [])) {
      if (/^(?:chrome:|chrome-extension:)/.test(target.url ?? '')) continue;
      const tabId = await this.ensureTargetRegistered(target.targetId);
      await this.getPageSession(tabId);
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private async connectBrowserClient(): Promise<CdpClient> {
    const endpoint = await this.resolveBrowserEndpoint();
    let client: CdpClient;
    try {
      const handshakeTimeoutMs = endpoint.approvalRequired
        ? 30000
        : (endpoint.handshakeTimeoutMs ?? (this.isRemote() ? 15000 : 5000));
      client = await CdpClient.connect(endpoint.url, {
        handshakeTimeoutMs,
        ...(endpoint.headers ? { headers: endpoint.headers } : {}),
      });
    } catch (error) {
      if (!endpoint.approvalRequired) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Chrome CDP approval connection failed on port ${this.port}: ${detail}. ` +
          'Allow the remote debugging connection in Chrome when prompted.' +
          (endpoint.discoveryFileError ? ` ${endpoint.discoveryFileError.message}` : ''),
        { cause: error },
      );
    }
    this.restoreTargetRegistry(client.identity);
    this.runtimeBrowserOwner = { browser: client.identity };
    if (!this.isRemote()) {
      try {
        const info = await client.sendCommand('SystemInfo.getProcessInfo', {}, 2000);
        const pid = info.processInfo?.find(
          (entry: { type: string }) => entry.type === 'browser',
        )?.id;
        if (Number.isSafeInteger(pid) && pid > 0)
          this.runtimeBrowserOwner = {
            browser: client.identity,
            pid,
            processIdentity: processIdentity(pid),
          };
      } catch {
        /* Remote or restricted CDP may expose no local browser process. */
      }
    }
    try {
      const inventory = await client.sendCommand('Target.getTargets');
      new NodePageRuntimeStore().reconcile(
        client.identity,
        new Set(inventory.targetInfos.map((target: { targetId: string }) => target.targetId)),
      );
    } catch (error) {
      console.warn('[cdp] Could not reconcile page runtime references', error);
    }
    this.browserClient = client;
    for (const listener of this.browserConnectedListeners) listener();
    client.on('Target.targetDestroyed', (params: any) => {
      this.requestTargets.delete(params.targetId);
      let removedTabId: number | undefined;
      for (const [virtualId, targetId] of this.tabIdMap) {
        if (targetId === params.targetId) {
          removedTabId = virtualId;
          this.tabIdMap.delete(virtualId);
          try {
            this.saveTargetRegistry();
          } catch (error) {
            console.warn('[cdp] Could not persist removed target', error);
          }
          break;
        }
      }
      this.pageSessions.get(params.targetId)?.abandon();
      try {
        new NodePageRuntimeStore().release({ browser: client.identity, target: params.targetId });
      } catch (error) {
        console.warn('[cdp] Could not release page runtime reference', error);
      }
      if (removedTabId !== undefined) this.onTabRemoved?.(removedTabId);
    });
    if (this.onTabRemoved) {
      void client.sendCommand('Target.setDiscoverTargets', { discover: true }).catch(() => {});
    }

    return client;
  }

  private async createPageSession(target: CdpTarget): Promise<PageSession> {
    let tabId = [...this.tabIdMap].find(([, targetId]) => targetId === target.id)?.[0];
    tabId ??= await this.ensureTargetRegistered(target.id);
    let runtime: CdpPageRuntime;
    let directClient: CdpClient | undefined;
    const options = (owner: Omit<PageRuntimeOwner, 'target'>) => ({
      tabId,
      targetId: target.id,
      url: target.url,
      runtimeOwner: { ...owner, target: target.id },
      initializers: this.pageSessionInitializers,
      onClose: () => {
        if (this.pageSessions.get(target.id) === runtime) this.pageSessions.delete(target.id);
        directClient?.close();
      },
    });
    try {
      const browser = await this.getBrowserClient();
      runtime = await CdpPageRuntime.attach(
        browser,
        options(this.runtimeBrowserOwner ?? { browser: browser.identity }),
      );
    } catch (error) {
      if (error instanceof CdpTargetAlreadyOwnedError) throw error;
      if (this.isRemote()) {
        throw new Error(
          `Failed to attach to remote CDP target ${target.id}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      // Some local DevTools endpoints accept only a direct page socket.
      directClient = await CdpClient.connect(target.webSocketDebuggerUrl);
      try {
        runtime = await CdpPageRuntime.attach(
          directClient,
          options(this.runtimeBrowserOwner ?? { browser: directClient.identity }),
          true,
        );
      } catch (directError) {
        directClient.close();
        throw directError;
      }
    }
    this.pageSessions.set(target.id, runtime);
    try {
      return await runtime.prepare();
    } catch (error) {
      await runtime.dispose();
      throw error;
    }
  }

  private async preparePageSession(session: PageSession): Promise<PageSession> {
    const runtime = this.pageSessions.get(session.targetId);
    if (runtime?.page !== session) throw new Error('Page runtime is closed');
    return runtime.prepare();
  }

  withControlSession<T>(assertSessionActive: () => void, dispatch: () => T): T {
    return this.controlSession.run(assertSessionActive, dispatch);
  }

  invokePage(
    session: PageSession,
    entry: PageAction,
    data: Record<string, unknown>,
    source: ControlSource,
    deadline?: number,
  ): Promise<any> {
    const runtime = this.pageSessions.get(session.targetId);
    if (runtime?.page !== session) throw new Error('Page runtime is closed');
    // Chrome may continue a viewport change or activation after the caller stops waiting.
    // Keep those operations serialized through the CDP response or command timeout.
    const signal =
      entry.name === 'page_screenshot' &&
      data.captureMode !== 'visible' &&
      !data.selector &&
      !session.emulation &&
      deadline !== undefined
        ? AbortSignal.timeout(Math.max(0, Math.min(0x7fffffff, deadline - Date.now())))
        : undefined;
    return runtime.invoke(entry, data, source, {
      decorate: true,
      deadline,
      signal,
      assertSessionActive: this.controlSession.getStore(),
    });
  }

  private async getOrCreatePageSession(target: CdpTarget): Promise<PageSession> {
    const existing = this.pageSessions.get(target.id);
    if (existing && !existing.closed && !this.pageSessionPromises.has(target.id))
      return existing.page;
    let pending = this.pageSessionPromises.get(target.id);
    if (!pending) {
      pending = this.createPageSession(target);
      this.pageSessionPromises.set(target.id, pending);
    }
    try {
      return await pending;
    } finally {
      if (this.pageSessionPromises.get(target.id) === pending)
        this.pageSessionPromises.delete(target.id);
    }
  }

  private async findTargetById(targetId: string): Promise<CdpTarget | null> {
    if (this.isRemote()) return this.findTargetByIdViaCdp(targetId);
    try {
      const targets = await discoverTargets(this.getEffectivePort());
      return targets.find(t => t.id === targetId && t.webSocketDebuggerUrl) ?? null;
    } catch {
      // HTTP not available — fall back to Target.getTargets via browser WS
      return this.findTargetByIdViaCdp(targetId);
    }
  }

  private async findDefaultPageTarget(): Promise<CdpTarget | null> {
    if (this.isRemote()) return this.findDefaultPageTargetViaCdp();
    try {
      const targets = await discoverTargets(this.getEffectivePort());
      if (this.requestTargetCreations.size)
        await Promise.allSettled([...this.requestTargetCreations]);
      return (
        targets.find(
          t =>
            t.type === 'page' &&
            t.webSocketDebuggerUrl &&
            !this.requestTargets.has(t.id) &&
            isImplicitlySelectablePageUrl(t.url),
        ) ?? null
      );
    } catch {
      // HTTP not available — fall back to Target.getTargets via browser WS
      return this.findDefaultPageTargetViaCdp();
    }
  }

  // ── CDP-based target discovery (when HTTP /json is unavailable) ───────────

  /** Effective port: from DevToolsActivePort file if present, else this.port */
  getEffectivePort(): number {
    if (this.requireActivePortFile) return this.port;
    return (
      (this.useActivePortFile ? readDevToolsActivePort(this.userDataDir)?.port : undefined) ??
      this.port
    );
  }

  /**
   * Resolve the browser-level WebSocket URL.
   * Priority: DevToolsActivePort file → HTTP /json/version → approval-mode WebSocket.
   */
  private async resolveBrowserEndpoint(): Promise<BrowserEndpoint> {
    if (this.endpointResolver) {
      return normalizeCdpEndpointConfig(await this.endpointResolver());
    }
    if (this.endpointUrl !== undefined) {
      return normalizeCdpEndpointConfig({
        url: this.endpointUrl,
        ...(this.endpointHeaders ? { headers: this.endpointHeaders } : {}),
        ...(this.endpointHandshakeTimeoutMs !== undefined
          ? { handshakeTimeoutMs: this.endpointHandshakeTimeoutMs }
          : {}),
      });
    }
    let discoveryFileError: Error | undefined;
    const fileInfo = this.useActivePortFile
      ? readDevToolsActivePort(this.userDataDir, error => {
          discoveryFileError = error;
        })
      : null;
    if (this.requireActivePortFile && fileInfo?.port !== this.port)
      throw new Error(
        'The Chrome profile debugging port changed during attachment. Run browser_manage with operation "attach" again.',
      );
    if (fileInfo) {
      return { url: `ws://localhost:${fileInfo.port}${fileInfo.browserWsPath}` };
    }
    try {
      const versionInfo = await this.fetchVersionInfo();
      if (!versionInfo.webSocketDebuggerUrl)
        throw new Error('No browser-level WebSocket URL available from CDP');
      return { url: versionInfo.webSocketDebuggerUrl };
    } catch (error) {
      // Approval mode disables HTTP discovery and requires Chrome's user prompt
      // instead of a GUID in the browser endpoint path.
      if (error instanceof CdpHttpDiscoveryError && error.statusCode === 404) {
        return {
          url: `ws://127.0.0.1:${this.port}/devtools/browser`,
          approvalRequired: true,
          discoveryFileError,
        };
      }
      if (!discoveryFileError) throw error;
      throw new Error(
        `${discoveryFileError.message}; ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  /**
   * Build a page-level WebSocket URL from a target ID.
   * Used when HTTP /json is unavailable.
   */
  private pageWsUrl(targetId: string): string {
    const port = this.getEffectivePort();
    return `ws://localhost:${port}/devtools/page/${targetId}`;
  }

  private isRemote(): boolean {
    return Boolean(this.endpointUrl || this.endpointResolver);
  }

  private async findTargetByIdViaCdp(targetId: string): Promise<CdpTarget | null> {
    try {
      const browser = await this.getBrowserClient();
      const result: any = await browser.sendCommand('Target.getTargets', {});
      const raw = result.targetInfos as any[];
      const info = raw.find(t => t.targetId === targetId);
      if (!info) return null;
      return {
        id: info.targetId,
        title: info.title ?? '',
        type: info.type ?? 'page',
        url: info.url ?? '',
        webSocketDebuggerUrl: this.pageWsUrl(info.targetId),
      };
    } catch {
      return null;
    }
  }

  private async findDefaultPageTargetViaCdp(): Promise<CdpTarget | null> {
    try {
      const browser = await this.getBrowserClient();
      const result: any = await browser.sendCommand('Target.getTargets', {});
      const raw = await this.publicPageTargets<{
        targetId: string;
        type: string;
        url: string;
        title?: string;
      }>(result.targetInfos);
      const info = raw.find(t => isImplicitlySelectablePageUrl(t.url));
      if (!info) return null;
      return {
        id: info.targetId,
        title: info.title ?? '',
        type: info.type ?? 'page',
        url: info.url ?? '',
        webSocketDebuggerUrl: this.pageWsUrl(info.targetId),
      };
    } catch {
      return null;
    }
  }

  private fetchVersionInfo(): Promise<any> {
    return new Promise((resolve, reject) => {
      const req = http.get(`http://localhost:${this.port}/json/version`, res => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new CdpHttpDiscoveryError(res.statusCode ?? 0));
          return;
        }
        let data = '';
        res.on('data', (chunk: string) => (data += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            reject(new Error(`Failed to parse CDP version info: ${e}`));
          }
        });
      });
      req.on('error', reject);
      req.setTimeout(3000, () => {
        req.destroy();
        reject(new Error('CDP version info timeout'));
      });
    });
  }

  async probeAvailability(): Promise<CdpAvailabilityProbe> {
    try {
      const client = await this.getBrowserClient();
      await client.sendCommand('Target.getTargets', {}, this.isRemote() ? 10000 : 3000);
      return { available: true };
    } catch (error) {
      this.browserClient?.close();
      this.browserClient = null;
      const message = error instanceof Error ? error.message : String(error);
      return {
        available: false,
        error: message.trim() || 'CDP connection failed',
      };
    }
  }

  async isAvailable(): Promise<boolean> {
    return (await this.probeAvailability()).available;
  }

  hasActiveConnections(): boolean {
    return (
      (this.browserClient !== null && !this.browserClient.closed) ||
      Array.from(this.pageSessions.values()).some(runtime => !runtime.closed)
    );
  }

  listOpenPageSessions(): PageSession[] {
    return Array.from(this.pageSessions.values())
      .filter(runtime => !runtime.closed)
      .map(runtime => runtime.page);
  }

  async clearBackgroundFocus(tabIds: number[]): Promise<void> {
    await Promise.all(
      tabIds.map(tabId => {
        const targetId = this.tabIdMap.get(tabId);
        return targetId ? this.pageSessions.get(targetId)?.clearBackgroundFocus() : undefined;
      }),
    );
  }

  async releasePages(): Promise<void> {
    await Promise.all(Array.from(this.pageSessions.values(), runtime => runtime.dispose(true)));
  }

  listRegisteredTabIds(targetIds?: ReadonlySet<string>): number[] {
    return Array.from(this.tabIdMap.entries())
      .filter(([, targetId]) => !targetIds || targetIds.has(targetId))
      .map(([tabId]) => tabId);
  }

  close(): void {
    this.browserClient?.close();
    this.browserClient = null;
    for (const runtime of this.pageSessions.values()) runtime.abandon();
    this.pageSessions.clear();
    this.pageSessionPromises.clear();
    this.tabIdMap.clear();
    this.requestTargets.clear();
  }
}

import type {
  ExtensionCdpCommand,
  ExtensionCdpMessage,
  ExtensionCdpTarget,
  ExtensionCdpVersion,
} from '@mearl/browser-core';
import { reserveDebuggerTab } from './debuggerSessionManager';

type PageTarget = ExtensionCdpTarget & { tabId: number };
type DebuggerSession = chrome.debugger.Debuggee & { sessionId?: string };

interface PageSession {
  id: string;
  target: PageTarget;
  release: () => void;
  mode: 'manual' | 'auto' | 'page';
  detaching?: Promise<void>;
}

interface ChildSession {
  page: PageSession;
  parentId: string;
}

interface PendingPage {
  targetId: string;
  invalidated: boolean;
}

class ProtocolError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function protocolError(error: unknown): { code: number; message: string; data?: unknown } {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof ProtocolError) return { code: error.code, message };
  try {
    const parsed = JSON.parse(message);
    if (typeof parsed?.code === 'number' && typeof parsed.message === 'string') {
      return { code: parsed.code, message: parsed.message, data: parsed.data };
    }
  } catch {
    // Extension API failures that originate outside CDP are plain text.
  }
  return { code: -32000, message };
}

function isPageUrl(url: string): boolean {
  return /^(https?:|data:|blob:(?:https?:|null\/)|about:blank(?:$|[?#]))/i.test(url);
}

export function externalCdpVersion(): ExtensionCdpVersion {
  const userAgent = navigator.userAgent;
  const match = userAgent.match(/(?:HeadlessChrome|Chrome|Chromium)\/([\d.]+)/);
  return {
    product: `Chrome/${match?.[1] ?? '0.0.0.0'}`,
    protocolVersion: '1.3',
    userAgent,
    revision: '',
    jsVersion: '',
  };
}

async function pageTargets(): Promise<PageTarget[]> {
  const [tabs, targets] = await Promise.all([chrome.tabs.query({}), chrome.debugger.getTargets()]);
  const pages = targets.filter(target => target.type === 'page' && target.tabId !== undefined);
  const tabsById = new Map(tabs.filter(tab => !tab.incognito).map(tab => [tab.id, tab]));
  const pageIds = new Map(pages.map(target => [target.tabId, target.id]));
  return pages.flatMap(target => {
    const tab = tabsById.get(target.tabId);
    if (!tab) return [];
    const url = target.url || tab.pendingUrl || tab.url || 'about:blank';
    if ([url, tab.url, tab.pendingUrl].some(candidate => candidate && !isPageUrl(candidate)))
      return [];
    const openerId = pageIds.get(tab.openerTabId);
    return [
      {
        tabId: target.tabId!,
        targetId: target.id,
        type: 'page',
        title: target.title,
        url,
        attached: target.attached,
        canAccessOpener: openerId !== undefined,
        ...(openerId ? { openerId } : {}),
      },
    ];
  });
}

function targetInfo({ tabId: _tabId, ...info }: PageTarget): ExtensionCdpTarget {
  return info;
}

export async function externalCdpTargets(): Promise<ExtensionCdpTarget[]> {
  return (await pageTargets()).map(targetInfo);
}

function targetIdParam(params: Record<string, unknown>): string {
  if (typeof params.targetId !== 'string' || !params.targetId)
    throw new ProtocolError(-32602, 'targetId is required');
  return params.targetId;
}

// These Target methods address this page and its related frames/workers.
const PAGE_TARGET_METHODS = new Set(['Target.getTargetInfo', 'Target.setAutoAttach']);

export class ExternalCdpSession {
  private readonly pages = new Map<string, PageSession>();
  private readonly pendingPages = new Map<number, PendingPage>();
  private readonly children = new Map<string, ChildSession>();
  private readonly discovered = new Map<string, PageTarget>();
  private readonly browserContextId = crypto.randomUUID().replaceAll('-', '');
  private rootCommands = Promise.resolve();
  private primary?: PageSession;
  private discover = false;
  private autoAttach = false;
  private discoveryFilter: unknown;
  private autoAttachFilter: unknown;
  private closed = false;

  constructor(
    private readonly emit: (message: ExtensionCdpMessage) => void,
    private readonly onUserDetach: () => void,
  ) {
    chrome.debugger.onEvent.addListener(this.onDebuggerEvent);
    chrome.debugger.onDetach.addListener(this.onDebuggerDetach);
    chrome.tabs.onCreated.addListener(this.onTabsChanged);
    chrome.tabs.onUpdated.addListener(this.onTabUpdated);
    chrome.tabs.onRemoved.addListener(this.onTabsChanged);
    chrome.tabs.onReplaced.addListener(this.onTabsChanged);
    chrome.webNavigation.onBeforeNavigate.addListener(this.onBeforeNavigate);
  }

  async connect(targetId?: string): Promise<void> {
    if (targetId) {
      await this.queueRoot(async () => {
        this.primary = await this.attach(await this.findTarget(targetId), 'page');
      });
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    chrome.debugger.onEvent.removeListener(this.onDebuggerEvent);
    chrome.debugger.onDetach.removeListener(this.onDebuggerDetach);
    chrome.tabs.onCreated.removeListener(this.onTabsChanged);
    chrome.tabs.onUpdated.removeListener(this.onTabUpdated);
    chrome.tabs.onRemoved.removeListener(this.onTabsChanged);
    chrome.tabs.onReplaced.removeListener(this.onTabsChanged);
    chrome.webNavigation.onBeforeNavigate.removeListener(this.onBeforeNavigate);
    await this.rootCommands;
    await Promise.all([...this.pages.values()].map(page => this.detach(page)));
  }

  async command(command: ExtensionCdpCommand): Promise<void> {
    const { id, method, params = {}, sessionId } = command;
    const scope = sessionId === undefined ? {} : { sessionId };
    try {
      if (this.closed) throw new ProtocolError(-32000, 'CDP connection is closed');
      const result =
        sessionId !== undefined || this.primary
          ? await this.send(method, params, sessionId)
          : await this.queueRoot(() => this.browserCommand(method, params));
      if (!this.closed) this.emit({ id, result: result ?? {}, ...scope });
    } catch (error) {
      if (!this.closed) this.emit({ id, error: protocolError(error), ...scope });
    }
  }

  private queueRoot<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.rootCommands.then(operation);
    this.rootCommands = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private async browserCommand(method: string, params: Record<string, unknown>): Promise<unknown> {
    this.assertOpen();
    switch (method) {
      case 'Browser.getVersion':
        return externalCdpVersion();
      case 'Browser.setDownloadBehavior':
        // The attached profile retains its download handling. Browser clients can
        // initialize with their default download behavior even without a Browser domain.
        if (
          (params.browserContextId === undefined ||
            params.browserContextId === this.browserContextId) &&
          ['default', 'allow', 'allowAndName'].includes(String(params.behavior))
        )
          return {};
        break;
      case 'Target.getBrowserContexts':
        return { browserContextIds: [] };
      case 'Target.getTargetInfo':
        return {
          targetInfo:
            params.targetId === undefined
              ? {
                  targetId: 'browser',
                  type: 'browser',
                  title: '',
                  url: '',
                  attached: true,
                  canAccessOpener: false,
                }
              : this.protocolTarget(await this.findTarget(targetIdParam(params))),
        };
      case 'Target.getTargets':
        return {
          targetInfos: (await pageTargets())
            .filter(target => this.matches(target, params.filter))
            .map(target => this.protocolTarget(target)),
        };
      case 'Target.setDiscoverTargets':
        this.discover = params.discover === true;
        this.discoveryFilter = params.filter;
        if (!this.discover) this.discovered.clear();
        else await this.refreshTargets();
        return {};
      case 'Target.setAutoAttach':
        if (params.autoAttach && params.flatten !== true)
          throw new ProtocolError(-32602, 'Flat sessions are required');
        this.autoAttach = params.autoAttach === true;
        this.autoAttachFilter = params.filter;
        await Promise.all(
          [...this.pages.values()]
            .filter(
              page =>
                page.mode === 'auto' &&
                (!this.autoAttach || !this.matches(page.target, params.filter)),
            )
            .map(page => this.detach(page)),
        );
        await this.refreshTargets();
        return {};
      case 'Target.attachToTarget':
        if (params.flatten !== true) throw new ProtocolError(-32602, 'Flat sessions are required');
        return { sessionId: (await this.attach(await this.findTarget(targetIdParam(params)))).id };
      case 'Target.detachFromTarget': {
        const page = [...this.pages.values()].find(item => item.id === params.sessionId);
        if (!page) throw new ProtocolError(-32001, 'Session not found');
        await this.detach(page);
        return {};
      }
      case 'Target.createTarget': {
        if (typeof params.url !== 'string' || (params.url !== '' && !isPageUrl(params.url)))
          throw new ProtocolError(-32602, 'A debuggable page URL is required');
        if (
          (params.browserContextId !== undefined &&
            params.browserContextId !== this.browserContextId) ||
          params.newWindow ||
          params.hidden
        )
          throw new ProtocolError(-32602, 'Targets use a tab in the current browser context');
        const windows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(
          window => !window.incognito,
        );
        const windowId = (windows.find(window => window.focused) ?? windows[0])?.id;
        if (windowId === undefined)
          throw new ProtocolError(-32000, 'No regular browser window is available');
        this.assertOpen();
        const tab = await chrome.tabs.create({
          windowId,
          url: params.url || 'about:blank',
          active: params.background !== true,
        });
        const target = (await pageTargets()).find(page => page.tabId === tab.id);
        if (!target) throw new ProtocolError(-32000, 'The new tab has no debuggable target');
        await this.refreshTargets();
        return { targetId: target.targetId };
      }
      case 'Target.activateTarget': {
        await this.withTargetControl(targetIdParam(params), tabId =>
          chrome.tabs.update(tabId, { active: true }),
        );
        return {};
      }
      case 'Target.closeTarget': {
        await this.withTargetControl(targetIdParam(params), tabId => chrome.tabs.remove(tabId));
        return { success: true };
      }
    }
    throw new ProtocolError(-32601, `'${method}' is unavailable for the extension browser target`);
  }

  private assertOpen(): void {
    if (this.closed) throw new ProtocolError(-32000, 'CDP connection is closed');
  }

  private async withTargetControl(
    id: string,
    action: (tabId: number) => Promise<unknown>,
  ): Promise<void> {
    const target = await this.findTarget(id);
    this.assertOpen();
    const owned = this.pages.get(id);
    if (owned && !owned.detaching) {
      await action(target.tabId);
      return;
    }
    if (target.attached || owned)
      throw new ProtocolError(-32000, 'The target already has a debugger');

    const release = await reserveDebuggerTab(target.tabId);
    try {
      const current = await this.findTarget(id);
      if (current.tabId !== target.tabId || current.attached)
        throw new ProtocolError(-32000, 'The target changed or acquired a debugger');
      this.assertOpen();
      await action(target.tabId);
    } finally {
      release();
    }
  }

  private matches(target: PageTarget, filter: unknown): boolean {
    if (!Array.isArray(filter)) return true;
    const firstMatch = filter.find(entry => entry && (!entry.type || entry.type === target.type));
    return firstMatch !== undefined && firstMatch.exclude !== true;
  }

  private protocolTarget(target: PageTarget) {
    return { ...targetInfo(target), browserContextId: this.browserContextId };
  }

  private normalizeTargetInfo<T extends { targetInfo?: unknown }>(payload: T): T {
    const info = payload.targetInfo;
    if (info && typeof info === 'object') {
      return { ...payload, targetInfo: { ...info, browserContextId: this.browserContextId } };
    }
    return payload;
  }

  private async findTarget(id: string): Promise<PageTarget> {
    const target = (await pageTargets()).find(page => page.targetId === id);
    if (!target) throw new ProtocolError(-32000, 'No debuggable page with this targetId');
    return target;
  }

  private async refreshTargets(): Promise<void> {
    if (this.closed || (!this.discover && !this.autoAttach)) return;
    const targets = await pageTargets();
    if (this.closed) return;
    if (this.discover) {
      const visible = new Map(
        targets
          .filter(target => this.matches(target, this.discoveryFilter))
          .map(target => [target.targetId, target]),
      );
      for (const id of this.discovered.keys()) {
        if (!visible.has(id))
          this.emit({ method: 'Target.targetDestroyed', params: { targetId: id } });
      }
      for (const [id, target] of visible) {
        const previous = this.discovered.get(id);
        if (!previous || JSON.stringify(previous) !== JSON.stringify(target))
          this.emit({
            method: previous ? 'Target.targetInfoChanged' : 'Target.targetCreated',
            params: { targetInfo: this.protocolTarget(target) },
          });
      }
      this.discovered.clear();
      for (const [id, target] of visible) this.discovered.set(id, target);
    }
    if (this.autoAttach) {
      // Chrome can reject individual targets (a restricted URL, a closed tab or
      // an existing debugger). Other pages are still available to the client.
      await Promise.all(
        targets
          .filter(
            target =>
              !this.pages.has(target.targetId) && this.matches(target, this.autoAttachFilter),
          )
          .map(target => this.attach(target, 'auto').catch(() => {})),
      );
    }
  }

  private readonly onTabsChanged = (): void => {
    if (this.discover || this.autoAttach)
      void this.queueRoot(() => this.refreshTargets()).catch(() => {});
  };

  private readonly onTabUpdated: Parameters<typeof chrome.tabs.onUpdated.addListener>[0] = (
    _tabId,
    change,
  ) => {
    if (change.url !== undefined || change.title !== undefined || change.status === 'complete')
      this.onTabsChanged();
  };

  private readonly onBeforeNavigate: Parameters<
    typeof chrome.webNavigation.onBeforeNavigate.addListener
  >[0] = details => {
    if (
      !/^(?:blob:)?chrome-extension:/i.test(details.url) &&
      (details.frameId !== 0 || isPageUrl(details.url))
    )
      return;
    const pending = this.pendingPages.get(details.tabId);
    if (pending) pending.invalidated = true;
    const page = [...this.pages.values()].find(item => item.target.tabId === details.tabId);
    if (page) void this.detach(page);
  };

  private async attach(
    target: PageTarget,
    mode: PageSession['mode'] = 'manual',
  ): Promise<PageSession> {
    this.assertOpen();
    if (this.pages.has(target.targetId))
      throw new ProtocolError(-32000, 'A session already owns this target');
    if (target.attached) throw new ProtocolError(-32000, 'The target already has a debugger');
    const pending = { targetId: target.targetId, invalidated: false };
    const debuggee = { targetId: target.targetId };
    this.pendingPages.set(target.tabId, pending);
    let release: (() => void) | undefined;
    let attached = false;
    let page: PageSession;
    try {
      release = await reserveDebuggerTab(target.tabId);
      this.assertOpen();
      if (pending.invalidated)
        throw new ProtocolError(-32000, 'The page target changed while attaching');
      await chrome.debugger.attach(debuggee, '1.3');
      attached = true;
      const current = await this.findTarget(target.targetId);
      this.assertOpen();
      if (pending.invalidated || current.tabId !== target.tabId)
        throw new ProtocolError(-32000, 'The page target changed while attaching');
      page = { id: crypto.randomUUID(), target: current, release, mode };
      this.pages.set(target.targetId, page);
    } catch (error) {
      if (attached) await chrome.debugger.detach(debuggee).catch(() => {});
      release?.();
      throw error;
    } finally {
      this.pendingPages.delete(target.tabId);
    }
    if (mode !== 'page' && !this.closed)
      this.emit({
        method: 'Target.attachedToTarget',
        params: {
          sessionId: page.id,
          targetInfo: { ...this.protocolTarget(page.target), attached: true },
          waitingForDebugger: false,
        },
      });
    return page;
  }

  private removeChildren(parentId: string): void {
    for (const [id, child] of this.children) {
      if (child.parentId !== parentId) continue;
      this.children.delete(id);
      this.removeChildren(id);
    }
  }

  private forget(page: PageSession): void {
    if (this.pages.get(page.target.targetId) !== page) return;
    this.pages.delete(page.target.targetId);
    this.removeChildren(page.id);
    page.release();
    if (this.closed) return;
    if (this.primary === page) {
      this.emit({ method: 'Inspector.detached', params: { reason: 'target_closed' } });
    } else {
      this.emit({
        method: 'Target.detachedFromTarget',
        params: { sessionId: page.id, targetId: page.target.targetId },
      });
    }
  }

  private detach(page: PageSession): Promise<void> {
    page.detaching ??= chrome.debugger
      .detach({ targetId: page.target.targetId })
      .catch(() => {})
      .then(() => this.forget(page));
    return page.detaching;
  }

  private async send(
    method: string,
    params: Record<string, unknown>,
    sessionId?: string,
  ): Promise<unknown> {
    const child = sessionId === undefined ? undefined : this.children.get(sessionId);
    const page =
      child?.page ??
      (sessionId === undefined
        ? this.primary
        : [...this.pages.values()].find(item => item.id === sessionId));
    if (!page || page.detaching || this.pages.get(page.target.targetId) !== page)
      throw new ProtocolError(-32001, 'Session not found');
    if (
      method.startsWith('Target.') &&
      (!PAGE_TARGET_METHODS.has(method) || params.targetId !== undefined)
    )
      throw new ProtocolError(-32601, `'${method}' is unavailable for the extension page target`);
    if (method === 'Page.navigate' && (typeof params.url !== 'string' || !isPageUrl(params.url)))
      throw new ProtocolError(-32602, 'A debuggable page URL is required');
    const debuggee: DebuggerSession = {
      targetId: page.target.targetId,
      ...(child ? { sessionId } : {}),
    };
    const result = await chrome.debugger.sendCommand(debuggee, method, params);
    return method === 'Target.getTargetInfo' && result
      ? this.normalizeTargetInfo(result as { targetInfo?: unknown })
      : result;
  }

  private readonly onDebuggerEvent = (
    source: DebuggerSession,
    method: string,
    rawParams?: object,
  ): void => {
    const params = rawParams as Record<string, unknown> | undefined;
    const page = source.targetId && this.pages.get(source.targetId);
    if (!page || page.detaching || this.closed) return;
    if (method === 'Target.attachedToTarget' || method === 'Target.targetInfoChanged') {
      const info = params?.targetInfo as { url?: string } | undefined;
      if (/^(?:blob:)?chrome-extension:/i.test(info?.url ?? '')) {
        void this.detach(page);
        return;
      }
    }
    if (source.sessionId && this.children.get(source.sessionId)?.page !== page) return;
    const parentId = source.sessionId ?? page.id;
    if (typeof params?.sessionId === 'string') {
      if (method === 'Target.attachedToTarget')
        this.children.set(params.sessionId, { page, parentId });
      if (method === 'Target.detachedFromTarget') {
        this.children.delete(params.sessionId);
        this.removeChildren(params.sessionId);
      }
    }
    const sessionId = source.sessionId ?? (page === this.primary ? undefined : page.id);
    this.emit({
      method,
      params:
        params && (method === 'Target.attachedToTarget' || method === 'Target.targetInfoChanged')
          ? this.normalizeTargetInfo(params)
          : params,
      ...(sessionId ? { sessionId } : {}),
    });
  };

  private readonly onDebuggerDetach = (source: DebuggerSession, reason: string): void => {
    const page = source.targetId && this.pages.get(source.targetId);
    const pending =
      source.targetId &&
      [...this.pendingPages.values()].find(item => item.targetId === source.targetId);
    if (page) this.forget(page);
    if (pending) pending.invalidated = true;
    if ((page || pending) && reason === 'canceled_by_user') this.onUserDetach();
  };
}

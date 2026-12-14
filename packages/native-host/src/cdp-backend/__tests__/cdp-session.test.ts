import { afterEach, describe, expect, it, vi } from 'vitest';
import { CdpSession, type PageSession } from '../cdp-session.js';
import { CdpClient } from '../client.js';
import { getAction, type PageAction } from '../action-registry.js';
import '../browser-handlers.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRecord } from '@mearl/daemon-core';

afterEach(() => vi.restoreAllMocks());

describe('CDP control session background focus', () => {
  async function fixture(background = true) {
    const target = { id: 'target-a', url: 'https://example.test' };
    let receive: (message: string) => void;
    const focus = vi.fn<(enabled: boolean) => Promise<void>>().mockResolvedValue(undefined);
    const sent: { method: string; sessionId?: string }[] = [];
    const client = CdpClient.fromTransport({
      identity: 'background-focus',
      subscribe(listener) {
        receive = listener;
        return () => {};
      },
      send(message) {
        const { id, method, params, sessionId } = JSON.parse(message);
        sent.push({ method, sessionId });
        if (method === 'Emulation.setFocusEmulationEnabled') {
          void focus(params.enabled).then(
            () => receive(JSON.stringify({ id, result: {} })),
            (error: Error) => receive(JSON.stringify({ id, error: { message: error.message } })),
          );
          return;
        }
        const result = method === 'Target.attachToTarget' ? { sessionId: 'page-session' } : {};
        if (method === 'Runtime.evaluate' && params.expression.includes('document.hidden')) {
          Object.assign(result, { result: { value: background } });
        }
        queueMicrotask(() => receive(JSON.stringify({ id, result })));
      },
    });
    const browser = new CdpSession();
    const internals = browser as unknown as { findDefaultPageTarget(): Promise<typeof target> };
    vi.spyOn(internals, 'findDefaultPageTarget').mockResolvedValue(target);
    vi.spyOn(browser, 'getBrowserClient').mockResolvedValue(client);
    const page = await browser.getPageSession();
    const handler = vi.fn().mockResolvedValue({ clicked: true });
    const invoke = (name: PageAction['name'] = 'page_click', data: Record<string, unknown> = {}) =>
      browser.invokePage(page, { name, session: 'page', handler }, data, 'local');
    const close = () => {
      browser.close();
      client.close();
    };
    return { browser, page, focus, handler, invoke, sent, close };
  }

  it('activates a scoped background target once and reactivates only after cleanup', async () => {
    const { browser, page, focus, handler, invoke, sent, close } = await fixture();
    try {
      await invoke();
      const scope = (action?: PageAction['name'], data?: Record<string, unknown>) =>
        browser.withControlSession(
          () => {},
          () => invoke(action, data),
        );
      await scope('page_snapshot');
      await scope('page_click', { clickMode: 'dom' });
      expect(focus).not.toHaveBeenCalled();
      await scope();
      await scope('page_scroll');
      expect(focus.mock.calls).toEqual([[true]]);
      expect(focus.mock.invocationCallOrder[0]!).toBeLessThan(handler.mock.invocationCallOrder[3]!);
      expect(sent.filter(({ method }) => method === 'Emulation.setFocusEmulationEnabled')).toEqual([
        { method: 'Emulation.setFocusEmulationEnabled', sessionId: 'page-session' },
      ]);
      expect(
        sent.some(
          ({ method }) => method === 'Target.activateTarget' || method === 'Page.bringToFront',
        ),
      ).toBe(false);
      await browser.clearBackgroundFocus([page.tabId]);
      await scope();
      await browser.releasePages();
      expect(focus.mock.calls).toEqual([[true], [false], [true], [false]]);
    } finally {
      close();
    }
  });

  it('resets an in-flight activation before completing handoff and drops its pending click', async () => {
    const { browser, page, focus, handler, invoke, close } = await fixture();
    try {
      let acknowledge!: () => void;
      focus.mockImplementationOnce(
        () =>
          new Promise<void>(resolve => {
            acknowledge = resolve;
          }),
      );
      const session = { active: true };
      const pending = browser.withControlSession(
        () => {
          if (!session.active) throw new Error('CONTROL_SESSION_PAUSED');
        },
        () => invoke(),
      );
      const stopped = expect(pending).rejects.toMatchObject({
        message: 'CONTROL_SESSION_PAUSED',
        pageActionFailureStage: 'precondition',
      });
      await vi.waitFor(() => expect(acknowledge).toBeDefined());
      session.active = false;
      const clearing = browser.clearBackgroundFocus([page.tabId]);
      acknowledge();
      await Promise.all([stopped, clearing]);
      expect(focus.mock.calls).toEqual([[true], [false]]);
      expect(handler).not.toHaveBeenCalled();
    } finally {
      close();
    }
  });

  it.each([false, true])(
    'keeps input usable when focus emulation is unnecessary or unsupported (background %s)',
    async background => {
      const { browser, page, focus, invoke, close } = await fixture(background);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        focus.mockRejectedValueOnce(new Error('Focus emulation is unavailable'));
        await expect(
          browser.withControlSession(
            () => {},
            () => invoke(),
          ),
        ).resolves.toEqual({ clicked: true });
        await browser.clearBackgroundFocus([page.tabId]);
        expect(focus.mock.calls).toEqual(background ? [[true]] : []);
        expect(warn).toHaveBeenCalledTimes(background ? 1 : 0);
      } finally {
        close();
      }
    },
  );
});

describe('CDP session reuse', () => {
  it('cancels an unanswered screenshot at the browser request deadline and restores page styles', async () => {
    const target = { id: 'target-a', url: 'https://example.test' };
    let receive: (message: string) => void;
    const send = vi.fn((message: string) => {
      const { id, method, params } = JSON.parse(message);
      if (method === 'Page.captureScreenshot') return;
      const result = method === 'Target.attachToTarget' ? { sessionId: 'page-session' } : {};
      if (method === 'Runtime.evaluate' && params.expression.includes('const properties =')) {
        Object.assign(result, {
          result: {
            value: [{ property: '--mearl-device-cutout-display', value: '', priority: '' }],
          },
        });
      }
      queueMicrotask(() => receive(JSON.stringify({ id, result })));
    });
    const client = CdpClient.fromTransport({
      identity: 'screenshot-deadline',
      subscribe(listener) {
        receive = listener;
        return () => {};
      },
      send,
    });
    const browser = new CdpSession();
    const internals = browser as unknown as { findDefaultPageTarget(): Promise<typeof target> };
    vi.spyOn(internals, 'findDefaultPageTarget').mockResolvedValue(target);
    vi.spyOn(browser, 'getBrowserClient').mockResolvedValue(client);
    try {
      const page = await browser.getPageSession();
      const capture = browser.invokePage(
        page,
        getAction('page_screenshot') as PageAction,
        { tabId: page.tabId },
        'local',
        Date.now() + 500,
      );
      await expect(capture).rejects.toMatchObject({ name: 'TimeoutError' });
      expect(
        send.mock.calls.some(
          ([message]) => JSON.parse(message).method === 'Page.captureScreenshot',
        ),
      ).toBe(true);
      await vi.waitFor(() =>
        expect(
          send.mock.calls.some(([message]) =>
            message.includes('root.style.removeProperty(property)'),
          ),
        ).toBe(true),
      );
    } finally {
      browser.close();
      client.close();
    }
  });

  it('holds a dispatched visible activation through its acknowledgement after the deadline', async () => {
    const target = { id: 'target-a', url: 'https://example.test' };
    let receive: (message: string) => void;
    let didDispatch!: (id: number) => void;
    const dispatched = new Promise<number>(resolve => {
      didDispatch = resolve;
    });
    const send = vi.fn((message: string) => {
      const { id, method, params } = JSON.parse(message);
      if (method === 'Target.activateTarget') {
        didDispatch(id);
        return;
      }
      const result = method === 'Target.attachToTarget' ? { sessionId: 'page-session' } : {};
      if (method === 'Runtime.evaluate' && params.expression === 'document.visibilityState') {
        Object.assign(result, { result: { value: 'hidden' } });
      }
      queueMicrotask(() => receive(JSON.stringify({ id, result })));
    });
    const client = CdpClient.fromTransport({
      identity: 'screenshot-activation-deadline',
      subscribe(listener) {
        receive = listener;
        return () => {};
      },
      send,
    });
    const browser = new CdpSession();
    const internals = browser as unknown as { findDefaultPageTarget(): Promise<typeof target> };
    vi.spyOn(internals, 'findDefaultPageTarget').mockResolvedValue(target);
    vi.spyOn(browser, 'getBrowserClient').mockResolvedValue(client);
    try {
      const page = await browser.getPageSession();
      const capture = browser.invokePage(
        page,
        getAction('page_screenshot') as PageAction,
        { tabId: page.tabId, captureMode: 'visible' },
        'local',
        Date.now() + 500,
      );
      const settled = vi.fn();
      const observed = capture.then(settled, settled);
      const id = await dispatched;
      await new Promise(resolve => setTimeout(resolve, 550));
      expect(settled).not.toHaveBeenCalled();

      receive(JSON.stringify({ id, result: {} }));
      await observed;
      expect(settled).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Browser request deadline exceeded before dispatch',
        }),
      );
      expect(
        send.mock.calls.some(
          ([message]) => JSON.parse(message).method === 'Page.captureScreenshot',
        ),
      ).toBe(false);
    } finally {
      browser.close();
      client.close();
    }
  });

  it('uses the local page WebSocket when the browser WebSocket is unavailable', async () => {
    const pageUrl = 'ws://localhost/devtools/page/target-a';
    const pageTarget = {
      id: 'target-a',
      url: 'https://example.test',
      webSocketDebuggerUrl: pageUrl,
    };
    let receive: (message: string) => void;
    const client = CdpClient.fromTransport({
      identity: 'page-only-connection',
      subscribe(listener) {
        receive = listener;
        return () => {};
      },
      send(message) {
        const { id } = JSON.parse(message);
        queueMicrotask(() => receive(JSON.stringify({ id, result: {} })));
      },
    });
    const browser = new CdpSession();
    const internals = browser as unknown as { findDefaultPageTarget(): Promise<typeof pageTarget> };
    vi.spyOn(internals, 'findDefaultPageTarget').mockResolvedValue(pageTarget);
    vi.spyOn(browser, 'getBrowserClient').mockRejectedValue(
      new Error('Browser WebSocket unavailable'),
    );
    const connect = vi.spyOn(CdpClient, 'connect').mockResolvedValue(client);
    try {
      const page = await browser.getPageSession();
      expect(page.runtimeOwner).toEqual({ browser: client.identity, target: 'target-a' });
      expect(connect).toHaveBeenCalledExactlyOnceWith(pageUrl);
    } finally {
      browser.close();
    }
    expect(client.closed).toBe(true);
  });

  it('restores target IDs before discovery after a host restart and separates browser lifetimes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'mearl-cdp-targets-'));
    const targetRegistryFile = join(directory, 'targets.json');
    const client = (identity: string) => {
      const listeners = new Map<string, (event: any) => void>();
      return {
        identity,
        closed: false,
        close() {
          this.closed = true;
        },
        on: vi.fn((event, listener) => {
          listeners.set(event, listener);
          return () => listeners.delete(event);
        }),
        listeners,
      };
    };
    const first = client('same-browser'),
      second = client('same-browser'),
      next = client('new-browser');
    vi.spyOn(CdpClient, 'connect')
      .mockResolvedValueOnce(first as any)
      .mockResolvedValueOnce(second as any)
      .mockResolvedValueOnce(next as any);
    const create = () =>
      new CdpSession({ endpointUrl: 'ws://localhost/devtools/browser/test', targetRegistryFile });
    const sessions: CdpSession[] = [];
    try {
      const original = create();
      sessions.push(original);
      expect(await original.ensureTargetRegistered('closed-tab')).toBe(1000);
      expect(await original.ensureTargetRegistered('surviving-tab')).toBe(1001);
      first.listeners.get('Target.targetDestroyed')?.({ targetId: 'closed-tab' });
      original.close();
      const restarted = create();
      sessions.push(restarted);
      const observed = vi.fn(() => expect(restarted.listRegisteredTabIds()).toEqual([1001]));
      restarted.onBrowserConnected(observed);
      expect(await restarted.ensureTargetRegistered('new-tab-discovered-first')).toBe(1002);
      expect(observed).toHaveBeenCalledOnce();
      expect(await restarted.ensureTargetRegistered('surviving-tab')).toBe(1001);
      expect(readRecord(targetRegistryFile)?.targets).toEqual([
        [1001, 'surviving-tab'],
        [1002, 'new-tab-discovered-first'],
      ]);
      restarted.close();
      const newBrowser = create();
      sessions.push(newBrowser);
      expect(await newBrowser.ensureTargetRegistered('fresh-tab')).toBe(1003);
      expect(newBrowser.listRegisteredTabIds()).toEqual([1003]);
      await expect(newBrowser.getPageSession(1001)).rejects.toThrow('Tab 1001 not found');
    } finally {
      sessions.forEach(session => session.close());
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('reuses the attached default page when an action omits tabId', async () => {
    const session = new CdpSession();
    const page = {
      targetId: 'target-a',
      client: { closed: false },
    } as PageSession;
    const internals = session as unknown as {
      pageSessions: Map<string, { page: PageSession; prepare: () => Promise<PageSession> }>;
      findDefaultPageTarget: ReturnType<typeof vi.fn>;
      createPageSession: ReturnType<typeof vi.fn>;
    };
    internals.pageSessions.set('target-a', { page, prepare: async () => page });
    internals.findDefaultPageTarget = vi.fn().mockResolvedValue({ id: 'target-a' });
    internals.createPageSession = vi.fn();

    await expect(session.getPageSession()).resolves.toBe(page);
    expect(internals.createPageSession).not.toHaveBeenCalled();
  });

  it('initializes a target once when discovery and tab control attach concurrently', async () => {
    const session = new CdpSession();
    const page = { targetId: 'target-a', client: { closed: false } } as PageSession;
    const internals = session as unknown as {
      findTargetById: ReturnType<typeof vi.fn>;
      createPageSession: ReturnType<typeof vi.fn>;
    };
    internals.findTargetById = vi.fn().mockResolvedValue({ id: 'target-a' });
    internals.createPageSession = vi.fn().mockResolvedValue(page);
    const tabId = await session.ensureTargetRegistered('target-a');

    await expect(
      Promise.all([session.getPageSession(tabId), session.getPageSession(tabId)]),
    ).resolves.toEqual([page, page]);
    expect(internals.createPageSession).toHaveBeenCalledTimes(1);
  });

  it('reuses the discovered tab ID when tab_open registers the same target', async () => {
    const session = new CdpSession();
    const internals = session as unknown as {
      findTargetById: ReturnType<typeof vi.fn>;
      createPageSession: ReturnType<typeof vi.fn>;
    };
    internals.findTargetById = vi.fn().mockResolvedValue({ id: 'target-a' });
    internals.createPageSession = vi.fn().mockResolvedValue({ targetId: 'target-a' });
    const discoveredId = await session.ensureTargetRegistered('target-a');

    await expect(session.registerTarget('target-a')).resolves.toBe(discoveredId);
    expect(session.listRegisteredTabIds()).toEqual([discoveredId]);
  });

  it('notifies session state when the browser connection is replaced', async () => {
    const first = { closed: false, on: vi.fn() };
    const second = { closed: false, on: vi.fn() };
    vi.spyOn(CdpClient, 'connect')
      .mockResolvedValueOnce(first as unknown as CdpClient)
      .mockResolvedValueOnce(second as unknown as CdpClient);
    const session = new CdpSession({ endpointUrl: 'ws://localhost/devtools/browser/test' });
    const onConnected = vi.fn();
    session.onBrowserConnected(onConnected);

    await expect(session.getBrowserClient()).resolves.toBe(first);
    first.closed = true;
    await expect(session.getBrowserClient()).resolves.toBe(second);
    expect(onConnected).toHaveBeenCalledTimes(2);
  });
});

it('does not publish the browser connection before asynchronous reference initialization completes', async () => {
  let inventoryReady!: (value: unknown) => void;
  const inventory = new Promise(resolve => {
    inventoryReady = resolve;
  });
  const client = {
    identity: 'a'.repeat(64),
    closed: false,
    close: vi.fn(),
    on: vi.fn(),
    sendCommand: vi.fn(() => inventory),
  };
  vi.spyOn(CdpClient, 'connect').mockResolvedValue(client as any);
  const session = new CdpSession({ endpointUrl: 'ws://localhost/devtools/browser/test' });
  const first = session.getBrowserClient();
  await vi.waitFor(() => expect(client.sendCommand).toHaveBeenCalledWith('Target.getTargets'));
  let published = false;
  const second = session.getBrowserClient().then(value => {
    published = true;
    return value;
  });
  await Promise.resolve();
  expect(published).toBe(false);
  inventoryReady({ targetInfos: [] });
  expect(await first).toBe(client);
  expect(await second).toBe(client);
  expect(client.on).toHaveBeenCalledWith('Target.targetDestroyed', expect.any(Function));
  session.close();
});

describe('CdpSession remote endpoint config', () => {
  it('forwards resolved headers and handshake timeout to CdpClient.connect', async () => {
    const client = {
      identity: 'b'.repeat(64),
      closed: false,
      close: vi.fn(),
      on: vi.fn(),
      sendCommand: vi.fn().mockResolvedValue({ targetInfos: [] }),
    };
    const connectSpy = vi
      .spyOn(CdpClient, 'connect')
      .mockResolvedValue(client as unknown as CdpClient);
    const session = new CdpSession({
      endpointResolver: async () => ({
        url: 'wss://browser.example.test/devtools/browser/session-1',
        headers: { Authorization: 'Bearer test-token' },
        handshakeTimeoutMs: 25000,
      }),
    });

    await expect(session.probeAvailability()).resolves.toEqual({ available: true });
    expect(connectSpy).toHaveBeenCalledWith(
      'wss://browser.example.test/devtools/browser/session-1',
      {
        handshakeTimeoutMs: 25000,
        headers: { Authorization: 'Bearer test-token' },
      },
    );
    expect(client.sendCommand).toHaveBeenCalledWith('Target.getTargets', {}, 10000);
    session.close();
  });

  it('uses extended handshake timeout by default for remote endpoints', async () => {
    const client = {
      identity: 'c'.repeat(64),
      closed: false,
      close: vi.fn(),
      on: vi.fn(),
      sendCommand: vi.fn().mockResolvedValue({ targetInfos: [] }),
    };
    const connectSpy = vi
      .spyOn(CdpClient, 'connect')
      .mockResolvedValue(client as unknown as CdpClient);
    const session = new CdpSession({
      endpointUrl: 'wss://browser.example.test/devtools/browser/session-2',
      endpointHeaders: { 'X-Api-Key': 'key-1' },
    });

    await session.getBrowserClient();
    expect(connectSpy).toHaveBeenCalledWith(
      'wss://browser.example.test/devtools/browser/session-2',
      {
        handshakeTimeoutMs: 15000,
        headers: { 'X-Api-Key': 'key-1' },
      },
    );
    session.close();
  });

  it('fails instead of falling back to local discovery when endpointResolver returns empty string', async () => {
    const connectSpy = vi.spyOn(CdpClient, 'connect');
    const session = new CdpSession({
      endpointResolver: async () => '',
    });

    await expect(session.getBrowserClient()).rejects.toThrow(/Invalid CDP WebSocket URL/);
    expect(connectSpy).not.toHaveBeenCalled();
    session.close();
  });

  it('preserves local handshake and probe timeouts for non-remote endpoints', async () => {
    const client = {
      identity: 'd'.repeat(64),
      closed: false,
      close: vi.fn(),
      on: vi.fn(),
      sendCommand: vi.fn().mockResolvedValue({ targetInfos: [] }),
    };
    const connectSpy = vi
      .spyOn(CdpClient, 'connect')
      .mockResolvedValue(client as unknown as CdpClient);
    const session = new CdpSession({ port: 9222, useActivePortFile: false });
    vi.spyOn(
      session as unknown as { fetchVersionInfo(): Promise<{ webSocketDebuggerUrl: string }> },
      'fetchVersionInfo',
    ).mockResolvedValue({
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/local',
    });

    await expect(session.probeAvailability()).resolves.toEqual({ available: true });
    expect(connectSpy).toHaveBeenCalledWith('ws://127.0.0.1:9222/devtools/browser/local', {
      handshakeTimeoutMs: 5000,
    });
    expect(client.sendCommand).toHaveBeenCalledWith('Target.getTargets', {}, 3000);
    session.close();
  });
});

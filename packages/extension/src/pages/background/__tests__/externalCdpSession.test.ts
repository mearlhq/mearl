import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionCdpMessage } from '@mearl/browser-core';
import { acquireDebuggerLease } from '../debuggerSessionManager';
import { ExternalCdpSession } from '../externalCdpSession';

function event<T extends (...args: any[]) => void>() {
  const listeners = new Set<T>();
  return {
    addListener: (listener: T) => listeners.add(listener),
    removeListener: (listener: T) => listeners.delete(listener),
    emit: (...args: Parameters<T>) => listeners.forEach(call => call(...args)),
  };
}

const targets = [
  {
    id: 'page',
    tabId: 101,
    type: 'page',
    url: 'https://example.test',
    title: 'Regular',
    attached: false,
  },
  {
    id: 'private',
    tabId: 102,
    type: 'page',
    url: 'https://example.test',
    title: 'Private',
    attached: false,
  },
  {
    id: 'settings',
    tabId: 103,
    type: 'page',
    url: 'chrome-extension://mearl/options.html',
    title: 'Settings',
    attached: false,
  },
  {
    id: 'file',
    tabId: 104,
    type: 'page',
    url: 'file:///settings.html',
    title: 'Local file',
    attached: false,
  },
  {
    id: 'otherOwner',
    tabId: 105,
    type: 'page',
    url: 'https://example.test/',
    title: 'Owned',
    attached: true,
  },
  {
    id: 'stale',
    tabId: 106,
    type: 'page',
    url: 'https://example.test/',
    title: 'Stale',
    attached: false,
  },
];

function fakeChrome() {
  return {
    debugger: {
      attach: vi.fn(async () => {}),
      detach: vi.fn(async () => {}),
      getTargets: vi.fn(async () => targets),
      sendCommand: vi.fn(async () => ({})),
      onEvent:
        event<
          (source: { targetId: string; sessionId?: string }, method: string, params: object) => void
        >(),
      onDetach: event<(source: { targetId: string }, reason: string) => void>(),
    },
    tabs: {
      query: vi.fn(async () => [
        { id: 101 },
        { id: 102, incognito: true },
        { id: 103 },
        { id: 104 },
        { id: 105 },
        { id: 106, url: 'chrome-extension://mearl/options.html' },
      ]),
      update: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
      onCreated: event(),
      onRemoved: event(),
      onUpdated: event(),
      onReplaced: event(),
    },
    windows: { getAll: vi.fn(async () => [{ id: 1, focused: true, incognito: false }]) },
    webNavigation: {
      onBeforeNavigate: event<(details: { tabId: number; frameId: number; url: string }) => void>(),
    },
  };
}

describe('external extension CDP session', () => {
  let browser: ReturnType<typeof fakeChrome>;
  let session: ExternalCdpSession;
  let messages: ExtensionCdpMessage[];
  const onUserDetach = vi.fn();

  beforeEach(() => {
    browser = fakeChrome();
    vi.stubGlobal('chrome', browser);
    messages = [];
    onUserDetach.mockClear();
    session = new ExternalCdpSession(message => messages.push(message), onUserDetach);
  });

  afterEach(async () => {
    await session.close();
    vi.unstubAllGlobals();
  });

  async function autoAttach() {
    await session.command({
      id: 1,
      method: 'Target.setAutoAttach',
      params: { autoAttach: true, flatten: true, waitForDebuggerOnStart: true },
    });
    const attached = messages.find(
      message => 'method' in message && message.method === 'Target.attachedToTarget',
    );
    if (!attached || !('params' in attached)) throw new Error('No attachment announcement');
    return attached.params?.sessionId as string;
  }

  it('auto-attaches only regular pages and routes flattened child sessions', async () => {
    const pageSessionId = await autoAttach();
    expect(browser.debugger.attach.mock.calls).toEqual([[{ targetId: 'page' }, '1.3']]);
    expect(messages[0]).toMatchObject({
      method: 'Target.attachedToTarget',
      params: { targetInfo: { targetId: 'page', attached: true }, waitingForDebugger: false },
    });
    const rootEvent = messages[0]!;
    const rootInfo = ('method' in rootEvent ? rootEvent.params?.targetInfo : undefined) as
      { browserContextId: string } | undefined;
    const browserContextId = rootInfo?.browserContextId;
    expect(browserContextId).toEqual(expect.any(String));
    browser.debugger.onEvent.emit({ targetId: 'page' }, 'Target.attachedToTarget', {
      sessionId: 'IFRAME',
      targetInfo: { browserContextId: 'CHROMIUM-CONTEXT' },
    });
    expect(messages.at(-1)).toMatchObject({
      method: 'Target.attachedToTarget',
      sessionId: pageSessionId,
    });
    expect(messages.at(-1)).toMatchObject({ params: { targetInfo: { browserContextId } } });
    browser.debugger.sendCommand.mockResolvedValueOnce({
      targetInfo: { browserContextId: 'CHROMIUM-CONTEXT' },
    });
    await session.command({ id: 9, sessionId: 'IFRAME', method: 'Target.getTargetInfo' });
    expect(messages.at(-1)).toMatchObject({ id: 9, result: { targetInfo: { browserContextId } } });
    await session.command({ id: 2, sessionId: 'IFRAME', method: 'Runtime.enable' });
    expect(browser.debugger.sendCommand).toHaveBeenLastCalledWith(
      { targetId: 'page', sessionId: 'IFRAME' },
      'Runtime.enable',
      {},
    );
    expect(messages.at(-1)).toEqual({ id: 2, sessionId: 'IFRAME', result: {} });

    browser.debugger.onEvent.emit({ targetId: 'page' }, 'Target.detachedFromTarget', {
      sessionId: 'IFRAME',
    });
    await session.command({ id: 3, sessionId: 'IFRAME', method: 'Runtime.enable' });
    expect(messages.at(-1)).toMatchObject({ id: 3, error: { code: -32001 } });
  });

  it('holds debugger ownership until detach and rejects commands to privileged targets', async () => {
    const pageSessionId = await autoAttach();
    await expect(acquireDebuggerLease(101, { consumer: 'mearl' })).rejects.toThrow('external CDP');
    await session.command({
      id: 2,
      sessionId: pageSessionId,
      method: 'Page.navigate',
      params: { url: targets[2]!.url },
    });
    expect(messages.at(-1)).toMatchObject({ id: 2, error: { code: -32602 } });
    expect(browser.debugger.sendCommand).not.toHaveBeenCalled();
    browser.webNavigation.onBeforeNavigate.emit({ tabId: 101, frameId: 1, url: targets[2]!.url });
    await vi.waitFor(() =>
      expect(messages.at(-1)).toMatchObject({
        method: 'Target.detachedFromTarget',
        params: { sessionId: pageSessionId },
      }),
    );
    const lease = await acquireDebuggerLease(101, { consumer: 'mearl' });
    await lease.release();
  });

  it('revokes the relay when the user cancels Chrome debugging', async () => {
    await autoAttach();
    browser.debugger.onDetach.emit({ targetId: 'page' }, 'canceled_by_user');
    expect(onUserDetach).toHaveBeenCalledOnce();
  });

  it('rejects protected navigation during an in-flight debugger attach', async () => {
    const pending = Promise.withResolvers<void>();
    browser.debugger.attach.mockReturnValueOnce(pending.promise);
    const attachment = session.command({
      id: 4,
      method: 'Target.attachToTarget',
      params: { targetId: 'page', flatten: true },
    });
    await vi.waitFor(() => expect(browser.debugger.attach).toHaveBeenCalledOnce());
    browser.webNavigation.onBeforeNavigate.emit({
      tabId: 101,
      frameId: 0,
      url: 'blob:chrome-extension://mearl/settings',
    });
    pending.resolve();
    await attachment;
    expect(messages).toEqual([
      { id: 4, error: { code: -32000, message: expect.stringMatching(/changed while attaching/) } },
    ]);
    expect(browser.debugger.detach).toHaveBeenCalledWith({ targetId: 'page' });
  });

  it('preserves the owner of a target and suppresses a tab mutation after revocation', async () => {
    for (const method of ['Target.closeTarget', 'Target.activateTarget']) {
      await session.command({ id: 5, method, params: { targetId: 'otherOwner' } });
      expect(messages.at(-1)).toMatchObject({ id: 5, error: { code: -32000 } });
    }
    expect(browser.tabs.remove).not.toHaveBeenCalled();
    expect(browser.tabs.update).not.toHaveBeenCalled();

    const lookup = Promise.withResolvers<typeof targets>();
    browser.debugger.getTargets.mockClear().mockReturnValueOnce(lookup.promise);
    const pending = session.command({
      id: 6,
      method: 'Target.closeTarget',
      params: { targetId: 'page' },
    });
    await vi.waitFor(() => expect(browser.debugger.getTargets).toHaveBeenCalledOnce());
    const closed = session.close();
    lookup.resolve(targets);
    await Promise.all([closed, pending]);
    expect(browser.tabs.remove).not.toHaveBeenCalled();
  });
});

import { expect, it, vi } from 'vitest';
import { createPageRuntime, type CdpTransport } from '../page-runtime.js';

vi.mock('../native-capability-services.js', () => ({
  nativeCapabilities: { refresh: async () => {} },
}));

type Command = { id: number; method: string; params: Record<string, any>; sessionId?: string };

function fixture() {
  let receive: ((message: string) => void) | undefined;
  const sent: Command[] = [];
  const close = vi.fn();
  const unsubscribe = vi.fn(() => {
    receive = undefined;
  });
  const respond = (command: Command, result: Record<string, unknown> = {}) =>
    queueMicrotask(() => receive?.(JSON.stringify({ id: command.id, result })));
  const hold = new Set<string>();
  const subscribe = vi.fn<CdpTransport['subscribe']>(listener => {
    receive = listener;
    return unsubscribe;
  });
  const transport = {
    identity: 'fixture-browser',
    subscribe,
    close,
    send(raw: string) {
      const command = JSON.parse(raw) as Command;
      sent.push(command);
      const { method, params } = command;
      if (hold.has(method) || (method === 'Runtime.evaluate' && params.expression === 'pending'))
        return;
      const result =
        method === 'Target.attachToTarget'
          ? { sessionId: `session-${params.targetId}` }
          : method === 'Runtime.evaluate'
            ? { result: { value: 'fixture' } }
            : {};
      respond(command, result);
    },
  };
  const first = {
    protocol: 'cdp',
    tabId: 1,
    targetId: 'a',
    url: 'https://example.test',
    transport,
    assertControl: vi.fn(async () => {}),
  } as const;
  return { first, sent, close, subscribe, unsubscribe, hold, respond };
}

it('shares one CDP reader, rejects duplicate targets, and detaches only its own session', async () => {
  const { first, sent, close, subscribe, unsubscribe } = fixture();
  const [a, b] = await Promise.all([
    createPageRuntime(first),
    createPageRuntime({ ...first, tabId: 2, targetId: 'b' }),
  ]);
  try {
    expect(subscribe).toHaveBeenCalledOnce();
    await expect(createPageRuntime({ ...first, tabId: 3 })).rejects.toThrow('already owns target');
    await expect(a.invoke('page_eval', { tabId: 2 })).rejects.toThrow('target mismatch');
    await expect(a.invoke('browser_close')).rejects.toThrow('Unsupported');
    expect(new Set(sent.map(command => command.id)).size).toBe(sent.length);
    const dispose = a.dispose();
    expect(a.dispose()).toBe(dispose);
    await dispose;
    expect(
      sent
        .filter(command => command.method === 'Target.detachFromTarget')
        .map(command => command.params),
    ).toEqual([{ sessionId: 'session-a' }]);
    expect(unsubscribe).not.toHaveBeenCalled();
    await expect(b.invoke('page_eval', { expression: 'value' })).resolves.toEqual({
      result: 'fixture',
    });
  } finally {
    await Promise.all([a.dispose(), b.dispose()]);
  }
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  const reopened = await createPageRuntime(first);
  await reopened.dispose();
  expect(new Set(sent.map(command => command.id)).size).toBe(sent.length);
});

it('lets a later action finish preparation when the first action on a renewed lease is cancelled', async () => {
  const { first, sent, hold, respond } = fixture();
  const page = await createPageRuntime(first);
  try {
    page.suspend();
    hold.add('Page.enable');
    const controller = new AbortController();
    const cancelled = expect(
      page.invoke('page_eval', { expression: 'cancelled' }, { signal: controller.signal }),
    ).rejects.toThrow('one action cancelled');
    const enables = () => sent.filter(command => command.method === 'Page.enable');
    await vi.waitFor(() => expect(enables()).toHaveLength(2));
    controller.abort(new Error('one action cancelled'));
    await cancelled;
    hold.delete('Page.enable');
    respond(enables().at(-1)!);
    await expect(page.invoke('page_eval', { expression: 'later' })).resolves.toEqual({
      result: 'fixture',
    });
    expect(sent.some(command => command.params?.expression === 'cancelled')).toBe(false);
    expect(enables()).toHaveLength(2);
  } finally {
    await page.dispose();
  }
});

it('does not renew a lease with a control check that began before the latest suspension', async () => {
  const { first, sent } = fixture();
  const page = await createPageRuntime(first);
  try {
    page.suspend();
    let allow!: () => void;
    first.assertControl.mockReturnValueOnce(
      new Promise<void>(resolve => {
        allow = resolve;
      }),
    );
    const before = sent.length;
    const checks = first.assertControl.mock.calls.length;
    const stale = expect(page.invoke('page_eval', { expression: 'stale' })).rejects.toThrow(
      'control ended',
    );
    await vi.waitFor(() => expect(first.assertControl).toHaveBeenCalledTimes(checks + 1));
    page.suspend();
    allow();
    await stale;
    expect(sent).toHaveLength(before);
    await expect(page.invoke('page_eval', { expression: 'authorized' })).resolves.toEqual({
      result: 'fixture',
    });
  } finally {
    await page.dispose();
  }
});

it('aborts an action independently of the lease and renews capture only after restored control', async () => {
  const { first, sent } = fixture();
  const page = await createPageRuntime(first);
  try {
    const cancellation = new AbortController();
    const action = page.invoke(
      'page_eval',
      { expression: 'pending' },
      { signal: cancellation.signal },
    );
    const rejected = expect(action).rejects.toThrow('test cancelled');
    await vi.waitFor(() => expect(sent.at(-1)?.params.expression).toBe('pending'));
    cancellation.abort(new Error('test cancelled'));
    await rejected;
    const firstCapture = await page.invoke('tab_checkpoint');
    const pending = page.invoke('page_eval', { expression: 'pending' });
    const revoked = expect(pending).rejects.toThrow('control ended');
    await vi.waitFor(() =>
      expect(sent.filter(command => command.params.expression === 'pending')).toHaveLength(2),
    );
    page.suspend();
    await revoked;
    first.assertControl.mockRejectedValueOnce(new Error('user control'));
    const before = sent.length;
    await expect(page.invoke('tab_checkpoint')).rejects.toThrow('user control');
    expect(sent).toHaveLength(before);
    const nextCapture = await page.invoke('tab_checkpoint');
    expect(nextCapture.cursor).not.toEqual(firstCapture.cursor);
  } finally {
    page.suspend();
    const before = sent.length;
    await page.dispose();
    expect(sent).toHaveLength(before);
  }
});

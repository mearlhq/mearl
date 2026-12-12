import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UnifiedClient } from '../unified.js';

const sockets: TestSocket[] = [];

class TestSocket extends EventEmitter {
  static OPEN = 1;
  readyState = 0;
  send = vi.fn<(message: string) => void>();

  constructor() {
    super();
    sockets.push(this);
  }

  open() {
    this.readyState = TestSocket.OPEN;
    this.emit('open');
  }

  close() {
    this.readyState = 2;
  }

  finishClose() {
    this.readyState = 3;
    this.emit('close', 1001, Buffer.from('restart'));
  }

  respond() {
    const { id } = JSON.parse(this.send.mock.lastCall![0]);
    const response = { id, success: true, data: { count: 0, connectors: [] } };
    this.emit('message', Buffer.from(JSON.stringify(response) + '\n'));
  }
}

vi.mock('ws', async importOriginal => ({
  ...(await importOriginal<typeof import('ws')>()),
  get default() {
    return TestSocket;
  },
}));

let client: UnifiedClient;
beforeEach(() => {
  vi.useFakeTimers();
  client = new UnifiedClient({ serverUrl: 'ws://localhost', heartbeatInterval: 1 });
});

afterEach(() => {
  client.disconnect();
  sockets.length = 0;
  vi.useRealTimers();
});

it('keeps delayed messages and close events from a previous socket out of new requests', async () => {
  const first = client.listConnectors();
  const old = sockets[0]!;
  old.open();
  await vi.advanceTimersByTimeAsync(0);
  old.respond();
  await first;
  old.emit('message', Buffer.from('partial'));
  client.disconnect();

  const second = client.listConnectors();
  const current = sockets[1]!;
  current.open();
  await vi.advanceTimersByTimeAsync(0);
  old.emit('message', Buffer.from('late'));
  old.finishClose();
  current.respond();
  await expect(second).resolves.toEqual({ count: 0, connectors: [] });
  await vi.advanceTimersByTimeAsync(1000);
  expect(JSON.parse(current.send.mock.lastCall![0]).type).toBe('ping');
});

it('stops the heartbeat and discards partial input on a remote close', async () => {
  const request = client.listConnectors();
  const socket = sockets[0]!;
  socket.open();
  await vi.advanceTimersByTimeAsync(0);
  socket.emit('message', Buffer.from('partial'));
  socket.finishClose();
  await expect(request).rejects.toThrow('restart');
  expect(vi.getTimerCount()).toBe(0);

  const retry = client.listConnectors();
  sockets[1]!.open();
  await vi.advanceTimersByTimeAsync(0);
  sockets[1]!.respond();
  await expect(retry).resolves.toMatchObject({ count: 0 });
});

it('can reconnect while an interrupted handshake is still closing', async () => {
  const interrupted = client.listConnectors();
  client.disconnect();
  const retry = client.listConnectors();
  expect(sockets).toHaveLength(2);
  sockets[0]!.finishClose();
  await expect(interrupted).rejects.toThrow('closed');
  const concurrent = client.listConnectors();
  expect(sockets).toHaveLength(2);
  sockets[1]!.open();
  await vi.advanceTimersByTimeAsync(0);
  for (const [message] of sockets[1]!.send.mock.calls) {
    const { id } = JSON.parse(message);
    if (id)
      sockets[1]!.emit(
        'message',
        Buffer.from(JSON.stringify({ id, success: true, data: {} }) + '\n'),
      );
  }
  await expect(Promise.all([retry, concurrent])).resolves.toEqual([{}, {}]);
});

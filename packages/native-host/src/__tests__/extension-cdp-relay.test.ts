import { once } from 'node:events';
import { get } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  EXTENSION_CDP_CHUNK_LENGTH,
  type ExtensionCdpRequest,
  type ExtensionCdpTarget,
  type ExtensionCdpVersion,
} from '@mearl/browser-core';
import { ExtensionCdpRelay } from '../extension-cdp-relay.js';

const version: ExtensionCdpVersion = {
  product: 'Chrome/146.0.0.0',
  protocolVersion: '1.3',
  userAgent: 'Chrome/146.0.0.0',
  revision: '',
  jsVersion: '',
};
const target: ExtensionCdpTarget = {
  targetId: 'PAGE-ID',
  type: 'page',
  title: 'Fixture',
  url: 'https://example.test/',
  attached: false,
  canAccessOpener: false,
};

describe('extension CDP relay', () => {
  let relay: ExtensionCdpRelay | undefined;

  afterEach(async () => {
    await relay?.close();
    relay = undefined;
  });

  it('requires the token and a trusted Host and rejects browser Origin headers', async () => {
    relay = new ExtensionCdpRelay(async request =>
      request.operation === 'version' ? version : [target],
    );
    const access = await relay.open();
    expect(await relay.open()).toEqual(access);
    const unauthorized = new URL('/json/version', access.httpUrl);
    expect((await fetch(unauthorized)).status).toBe(404);
    const url = access.httpUrl + '/json/version/';
    expect((await fetch(url, { headers: { Origin: 'https://example.test' } })).status).toBe(404);
    const [wrongHost] = await once(get(url, { headers: { Host: 'example.test' } }), 'response');
    wrongHost.resume();
    expect(wrongHost.statusCode).toBe(404);
    expect(await (await fetch(url)).json()).toMatchObject({
      Browser: version.product,
      webSocketDebuggerUrl: access.webSocketUrl,
    });
    expect(await (await fetch(access.httpUrl + '/json/list')).json()).toEqual([
      expect.objectContaining({
        id: target.targetId,
        webSocketDebuggerUrl: expect.stringMatching(/\/devtools\/page\/PAGE-ID$/),
      }),
    ]);
    const ws = new WebSocket(access.webSocketUrl, { origin: 'https://example.test' });
    await expect(once(ws, 'open')).rejects.toThrow('404');
  });

  it('relays flattened commands and large messages and releases one client at a time', async () => {
    const message = JSON.stringify({
      id: 3,
      sessionId: 'PAGE-SESSION',
      result: { data: '屏🙂'.repeat(250_000) },
    });
    const invoke = vi.fn(async (request: ExtensionCdpRequest) => {
      if (request.operation === 'version') return version;
      if (request.operation === 'command') {
        for (let start = 0; start < message.length; start += EXTENSION_CDP_CHUNK_LENGTH) {
          const end = start + EXTENSION_CDP_CHUNK_LENGTH;
          relay?.receive({
            type: 'cdp_bridge_frame',
            connectionId: request.connectionId,
            chunk: message.slice(start, end),
            final: end >= message.length,
            ...(end >= message.length ? { reply: { id: 3, sessionId: 'PAGE-SESSION' } } : {}),
          });
        }
      }
    });
    relay = new ExtensionCdpRelay(invoke);
    const access = await relay.open();
    const socket = new WebSocket(access.webSocketUrl);
    await once(socket, 'open');
    const competing = new WebSocket(access.webSocketUrl);
    await expect(once(competing, 'open')).rejects.toThrow('409');

    const reply = once(socket, 'message');
    socket.send(JSON.stringify({ id: 3, method: 'Runtime.evaluate', sessionId: 'PAGE-SESSION' }));
    expect((await reply)[0].toString()).toBe(message);
    const connect = invoke.mock.calls.find(([request]) => request.operation === 'connect')?.[0];
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'command',
        command: { id: 3, method: 'Runtime.evaluate', sessionId: 'PAGE-SESSION' },
      }),
    );

    const closed = once(socket, 'close');
    relay.receive({ type: 'cdp_bridge_revoked' });
    await closed;
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith({
        ...connect,
        operation: 'disconnect',
        targetId: undefined,
      }),
    );
    await expect(fetch(access.httpUrl + '/json/version')).rejects.toThrow();
    expect((await relay.open()).webSocketUrl).not.toBe(access.webSocketUrl);
  });

  it('cannot start a listener after access is revoked during initialization', async () => {
    const pending = Promise.withResolvers<ExtensionCdpVersion>();
    const invoke = vi.fn(async (request: ExtensionCdpRequest) => {
      if (request.operation === 'version') return pending.promise;
    });
    relay = new ExtensionCdpRelay(invoke);
    const opening = relay.open();
    const refused = expect(opening).rejects.toThrow('CDP export was closed');
    await relay.close();
    const authorization = invoke.mock.calls[0]?.[0];
    if (authorization?.operation !== 'version')
      throw new Error('Expected an authorization request');
    expect(invoke).toHaveBeenNthCalledWith(2, {
      operation: 'cancel_authorization',
      requestId: authorization.requestId,
    });
    pending.resolve(version);
    await refused;
    expect(relay.currentAccess()).toBeNull();
  });

  it('does not publish an endpoint when approval comes after the caller deadline', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const pending = Promise.withResolvers<ExtensionCdpVersion>();
    const invoke = vi.fn(() => pending.promise);
    relay = new ExtensionCdpRelay(invoke);
    try {
      const opening = relay.open(1250);
      expect(invoke).toHaveBeenCalledWith({
        operation: 'version',
        requestId: expect.any(String),
        deadline: 1250,
      });
      now.mockReturnValue(1250);
      pending.resolve(version);
      await expect(opening).rejects.toThrow('CDP authorization timed out');
      expect(relay.currentAccess()).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it('settles response IDs by session and allows reuse before transport acknowledgement', async () => {
    const acknowledgement = Promise.withResolvers<void>();
    let received = 0;
    relay = new ExtensionCdpRelay(async request => {
      if (request.operation === 'version') return version;
      if (request.operation !== 'command') return;
      const { id, sessionId } = request.command;
      const result = ++received;
      relay?.receive({
        type: 'cdp_bridge_frame',
        connectionId: request.connectionId,
        chunk: JSON.stringify({ id, sessionId, result }),
        final: true,
        reply: { id, sessionId },
      });
      await acknowledgement.promise;
    });
    const access = await relay.open();
    const ws = new WebSocket(access.webSocketUrl);
    await once(ws, 'open');
    for (const [index, sessionId] of ['session-a', 'session-b', 'session-a'].entries()) {
      const reply = once(ws, 'message');
      ws.send(JSON.stringify({ id: 1, sessionId, method: 'Runtime.evaluate' }));
      expect(JSON.parse((await reply)[0].toString())).toEqual({
        id: 1,
        sessionId,
        result: index + 1,
      });
    }
    acknowledgement.resolve();
  });

  it('closes a vanished page socket and keeps the browser endpoint available', async () => {
    const connected = Promise.withResolvers<string>();
    relay = new ExtensionCdpRelay(async request => {
      if (request.operation === 'version') return version;
      if (request.operation === 'targets') return [target];
      if (request.operation === 'connect' && request.targetId === target.targetId)
        connected.resolve(request.connectionId);
    });
    const access = await relay.open();
    const page = new WebSocket(
      `${access.httpUrl.replace('http:', 'ws:')}/devtools/page/${target.targetId}`,
    );
    await once(page, 'open');
    const closed = once(page, 'close');
    relay.receive({ type: 'cdp_bridge_closed', connectionId: await connected.promise });
    expect((await closed)[0]).toBe(1000);
    const browser = new WebSocket(access.webSocketUrl);
    await once(browser, 'open');
  });
});

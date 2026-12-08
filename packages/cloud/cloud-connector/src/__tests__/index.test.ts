import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { MAX_BUFFER_SIZE } from '@mearl/cloud-types';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue({ ok: true }) }));

vi.mock('@mearl/client/local', async importOriginal => ({
  ...(await importOriginal<typeof import('@mearl/client/local')>()),
  invoke,
}));

import { CloudConnector } from '../index.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('CloudConnector', () => {
  it('forwards the cloud action timeout to the local socket client', async () => {
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      connectorId: 'node-a',
      connectorName: 'Browser node',
    });
    const send = vi.fn();
    (connector as any).ws = { readyState: 1, send };

    await (connector as any).handleCloudMessage({
      id: 'request-1',
      action: 'browser_launch',
      data: { name: 'account-a' },
      browser: 'mearl:remote:node-a:control',
      timeoutSec: 90,
    });

    expect(invoke).toHaveBeenCalledWith(
      'browser_launch',
      { name: 'account-a' },
      {
        browser: 'mearl:remote:node-a:control',
        connectorId: 'node-a',
        timeoutSec: 90,
        controlSource: 'remote',
      },
    );
    expect(JSON.parse(send.mock.calls[0][0])).toMatchObject({
      id: 'request-1',
      success: true,
    });
  });

  it('allows Provider discovery only with the matching explicit route', async () => {
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      connectorId: 'node-a',
      connectorName: 'Browser node',
    });
    (connector as any).ws = { readyState: 1, send: vi.fn() };
    const data = { provider: 'fixture' };
    for (const route of [undefined, { id: 'node-b' }, { id: 'node-a' }]) {
      await (connector as any).handleCloudMessage({
        id: 'fixture-discovery',
        action: 'browser_list',
        data,
        connector: route,
      });
      expect(invoke).toHaveBeenLastCalledWith(
        'browser_list',
        data,
        expect.objectContaining({ connectorId: 'node-a', controlSource: 'remote' }),
      );
      expect(invoke.mock.lastCall?.[2]?.allowProviderDiscovery).toBe(
        route?.id === 'node-a' ? true : undefined,
      );
    }
  });

  it('forwards domain permission details to the calling client', async () => {
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      connectorId: 'node-a',
      connectorName: 'Browser node',
    });
    const send = vi.fn();
    (connector as any).ws = { readyState: 1, send };
    const errorDetails = {
      code: 'DOMAIN_PERMISSION_REQUIRED',
      requestDispatched: false,
      action: 'tab_open',
      domain: 'example.test',
    };
    invoke.mockRejectedValueOnce(Object.assign(new Error('Permission required'), errorDetails));
    await (connector as any).handleCloudMessage({
      id: 'permission',
      action: 'tab_open',
      data: { url: 'https://example.test/' },
    });
    expect(JSON.parse(send.mock.calls[0][0])).toEqual({
      id: 'permission',
      success: false,
      error: 'Permission required',
      errorDetails,
    });
  });

  it('identifies the browser-side machine before receiving routed actions', () => {
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      connectorId: 'node-a',
      connectorName: 'Browser node',
    });
    const send = vi.fn();
    (connector as any).ws = { readyState: 1, send };

    (connector as any).sendConnectorHello();

    expect(JSON.parse(send.mock.calls[0][0])).toMatchObject({
      type: 'connector_hello',
      connectorId: 'node-a',
      name: 'Browser node',
    });
  });

  it('sends a heartbeat immediately without waiting for the configured interval', () => {
    vi.useFakeTimers();
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      heartbeatInterval: 120,
    });
    const send = vi.fn();
    (connector as any).ws = { readyState: 1, send };
    (connector as any).startHeartbeat();
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(send.mock.calls[0][0])).toMatchObject({ type: 'ping' });
    vi.advanceTimersByTime(120_000);
    expect(send).toHaveBeenCalledTimes(2);
    (connector as any).stopHeartbeat();
  });

  it('returns a small error instead of sending an oversized response', () => {
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      connectorId: 'node-a',
      connectorName: 'Browser node',
    });
    const send = vi.fn();
    (connector as any).ws = { readyState: 1, send };

    (connector as any).sendResponse({
      id: 'large-screenshot',
      success: true,
      data: 'x'.repeat(MAX_BUFFER_SIZE),
    });

    expect(send).toHaveBeenCalledOnce();
    expect(Buffer.byteLength(send.mock.calls[0][0])).toBeLessThan(MAX_BUFFER_SIZE);
    expect(JSON.parse(send.mock.calls[0][0])).toMatchObject({
      id: 'large-screenshot',
      success: false,
    });
  });

  it('stops reconnecting when the server replaces it with a newer connector', () => {
    const onSuperseded = vi.fn();
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      connectorId: 'node-a',
      connectorName: 'Browser node',
      onSuperseded,
    });
    const reconnect = vi.spyOn(connector as any, 'tryReconnect');

    (connector as any).handleClose(
      1000,
      'Connector replaced by a newer connection',
      'ws://localhost:8080',
    );

    expect(onSuperseded).toHaveBeenCalledOnce();
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('reports reconnect health details after a transient disconnect', () => {
    vi.useFakeTimers();
    const onStateChange = vi.fn();
    const connector = new CloudConnector({
      serverUrl: 'ws://localhost:8080',
      connectorId: 'node-a',
      connectorName: 'Browser node',
      onStateChange,
    });

    (connector as any).handleClose(1006, 'network lost', 'ws://localhost:8080');

    expect(onStateChange).toHaveBeenLastCalledWith({
      state: 'reconnecting',
      reason: 'network lost',
      reconnectAttempt: 1,
      retryInMs: 1000,
    });
    connector.disconnect();
  });

  it('retries a connection that stalls before the WebSocket upgrade', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const server = createServer();
    const relay = new WebSocketServer({ noServer: true });
    let stalledSocket: Duplex | undefined;
    server.on('upgrade', (request, socket, head) => {
      if (!stalledSocket) {
        stalledSocket = socket;
        return;
      }
      relay.handleUpgrade(request, socket, head, peer => {
        peer.send(`${JSON.stringify({ type: 'pong', timestamp: Date.now() })}\n`);
      });
    });

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const onStateChange = vi.fn();
    const connector = new CloudConnector({ serverUrl: `ws://127.0.0.1:${port}`, onStateChange });
    try {
      const firstAttempt = once(server, 'upgrade');
      connector.connect();
      await firstAttempt;
      vi.advanceTimersByTime(10_000);
      await vi.waitFor(() => {
        expect(onStateChange).toHaveBeenCalledWith({
          state: 'reconnecting',
          reason: 'WebSocket connection timed out',
          reconnectAttempt: 1,
          retryInMs: 1000,
        });
      });
      vi.advanceTimersByTime(1000);
      await vi.waitFor(() => {
        expect(onStateChange).toHaveBeenLastCalledWith({ state: 'connected', heartbeat: true });
      });
    } finally {
      connector.disconnect();
      stalledSocket?.destroy();
      for (const peer of relay.clients) peer.terminate();
      relay.close();
      server.close();
    }
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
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
});

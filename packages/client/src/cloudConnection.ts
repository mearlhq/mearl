import WebSocket, { WebSocket as WebSocketType } from 'ws';
import {
  MAX_BUFFER_SIZE,
  isHeartbeatMessage,
  type AgentHelloMessage,
  type CloudMessage,
  type CloudResponse,
  type HeartbeatMessage,
} from '@mearl/cloud-types';
import { browserActionResponseError } from '@mearl/browser-core';
import { decodeBrowserTarget } from './browserTarget.js';
import { createTransportError } from './transportFallback.js';

const RESPONSE_GRACE_MS = 1_000;

export class CloudConnection {
  private ws: WebSocketType | null = null;
  private connectPromise: Promise<WebSocketType> | null = null;
  private messageBuffer = '';
  private pendingRequests = new Map<
    string,
    {
      resolve: (value: any) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly options: {
      serverUrl?: string;
      connectTimeoutSec: number;
      heartbeatInterval: number;
      requestDeadline?: number;
    },
  ) {}

  disconnect(): void {
    const ws = this.ws;
    this.clearConnection(new Error('Connection closed by user'));
    ws?.close();
  }

  private clearConnection(error: Error): void {
    this.ws = null;
    this.connectPromise = null;
    this.messageBuffer = '';
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.rejectAllPending(error);
  }

  private async ensureConnected(): Promise<WebSocketType> {
    if (this.ws?.readyState === WebSocket.OPEN) return this.ws;
    if (this.connectPromise) return this.connectPromise;
    if (this.ws) this.clearConnection(new Error('Connection closed'));
    const connecting = this.connect();
    this.connectPromise = connecting;
    try {
      return await connecting;
    } finally {
      if (this.connectPromise === connecting) this.connectPromise = null;
    }
  }

  private connect(): Promise<WebSocketType> {
    return new Promise((resolve, reject) => {
      if (!this.options.serverUrl) {
        reject(
          createTransportError(
            'Cloud server URL is required. Run mearl-cloud-server status on the Agent machine. ' +
              'Resolution order: --server > MEARL_SERVER_URL > ~/.mearl/cloud-server.json.',
            'CLOUD_TRANSPORT_UNAVAILABLE',
          ),
        );
        return;
      }
      const ws = new WebSocket(this.options.serverUrl);
      this.ws = ws;
      let settled = false;
      const timer = setTimeout(() => {
        ws.close();
        if (!settled)
          reject(
            createTransportError(
              `Connection timeout after ${this.options.connectTimeoutSec}s`,
              'CLOUD_TRANSPORT_UNAVAILABLE',
            ),
          );
      }, this.options.connectTimeoutSec * 1_000);
      ws.on('open', () => {
        settled = true;
        clearTimeout(timer);
        if (this.ws !== ws) {
          reject(new Error('Connection closed by user'));
          return;
        }
        ws.send(JSON.stringify({ type: 'agent_hello' } satisfies AgentHelloMessage) + '\n');
        this.startHeartbeat();
        resolve(ws);
      });
      ws.on('message', data => {
        if (this.ws === ws) this.handleMessage(data as Buffer);
      });
      ws.on('close', (code, reason) => {
        clearTimeout(timer);
        const message = `Connection closed (${code}: ${reason.toString()})`;
        const error = settled
          ? new Error(message)
          : createTransportError(message, 'CLOUD_TRANSPORT_UNAVAILABLE');
        if (!settled) reject(error);
        // A previous socket can finish closing after its replacement has opened.
        if (this.ws === ws) this.clearConnection(error);
      });
      ws.on('error', error => {
        clearTimeout(timer);
        if (!settled) {
          reject(
            createTransportError(
              error.message || 'Cloud connection failed',
              'CLOUD_TRANSPORT_UNAVAILABLE',
              { cause: error },
            ),
          );
        }
      });
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({ type: 'ping', timestamp: Date.now() } satisfies HeartbeatMessage) + '\n',
        );
      }
    }, this.options.heartbeatInterval * 1_000);
  }

  private handleMessage(data: Buffer): void {
    this.messageBuffer += data.toString('utf8');
    if (this.messageBuffer.length > MAX_BUFFER_SIZE) {
      this.disconnect();
      return;
    }
    let newlineIndex: number;
    while ((newlineIndex = this.messageBuffer.indexOf('\n')) !== -1) {
      const line = this.messageBuffer.slice(0, newlineIndex);
      this.messageBuffer = this.messageBuffer.slice(newlineIndex + 1);
      if (!line.trim()) continue;
      try {
        const message = JSON.parse(line);
        if (!isHeartbeatMessage(message)) this.handleResponse(message as CloudResponse);
      } catch {
        // Ignore malformed or unrelated frames; pending requests retain their timeout.
      }
    }
  }

  private handleResponse(response: CloudResponse): void {
    const pending = this.pendingRequests.get(response.id);
    if (!pending) return;
    this.pendingRequests.delete(response.id);
    clearTimeout(pending.timer);
    if (response.versionWarning) console.warn(response.versionWarning);
    if (response.success) pending.resolve(response.data);
    else pending.reject(browserActionResponseError(response, 'Unknown error from cloud-server'));
  }

  async request(
    action: string,
    data: Record<string, any>,
    timeoutSec: number,
    browser: string | undefined,
    connector: CloudMessage['connector'],
    controlSessionId?: string,
  ): Promise<any> {
    const ws = await this.ensureConnected();
    if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) {
      throw createTransportError('Connection is not open', 'CLOUD_TRANSPORT_UNAVAILABLE');
    }
    if (this.options.requestDeadline !== undefined) {
      const remainingSec = (this.options.requestDeadline - Date.now()) / 1000;
      if (remainingSec <= 0) throw new Error('Browser request deadline exceeded before dispatch');
      timeoutSec = Math.min(timeoutSec, remainingSec);
    }
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const message: CloudMessage = { id, action, data, timeoutSec };
    if (browser) message.browser = browser;
    const pinned =
      decodeBrowserTarget(browser)?.connector ??
      (typeof connector === 'object'
        ? connector.id
        : action === 'browser_manage'
          ? connector
          : undefined);
    if (pinned) message.connector = { id: pinned };
    else if (connector) message.connector = connector;
    if (controlSessionId) message.controlSessionId = controlSessionId;
    const serialized = `${JSON.stringify(message)}\n`;
    const bytes = Buffer.byteLength(serialized, 'utf8');
    if (bytes > MAX_BUFFER_SIZE) {
      throw new Error(
        `Cloud request exceeds ${MAX_BUFFER_SIZE} byte message limit (${bytes} bytes)`,
      );
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pendingRequests.delete(id);
          const help = pinned ? '. Check the Cloud Server and Cloud Connector versions.' : '';
          reject(new Error(`Request timeout after ${timeoutSec}s${help}`));
        },
        timeoutSec * 1_000 + RESPONSE_GRACE_MS,
      );
      this.pendingRequests.set(id, { resolve, reject, timer });
      ws.send(serialized);
    });
  }

  private rejectAllPending(error: Error): void {
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingRequests.clear();
  }
}

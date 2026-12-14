/** WebSocket CDP client shared by local and remote browser sessions. */

import WebSocket, { type RawData } from 'ws';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  normalizeCdpHandshakeTimeoutMs,
  normalizeCdpHeaders,
  normalizeCdpWebSocketUrl,
} from './endpoint.js';

export interface CdpConnectOptions {
  handshakeTimeoutMs?: number;
  headers?: Record<string, string>;
}

/** External browser owners supply a control-checked native CDP channel. */
export interface CdpTransport {
  /** Stable for one browser lifetime, including across reconnects to that browser. */
  identity: string;
  send(message: string): void;
  subscribe(receive: (message: string) => void, closed: () => void): () => void;
}
interface CdpConnection {
  url: string;
  readyState: number;
  on(event: string, listener: (...args: any[]) => void): unknown;
  send(message: string, callback: (error?: Error) => void): void;
  terminate(): void;
}

type EventCallback = (params: any) => void;

interface PendingRequest {
  resolve: (r: any) => void;
  reject: (e: Error) => void;
}

export interface CdpCommandScope {
  signal(): AbortSignal;
  listen(remove: () => void): () => void;
}

export class CdpChildSession {
  getDefaultExecutionContexts(): ReadonlyMap<string, number> {
    return this.parent.getDefaultExecutionContexts(this.sessionId);
  }
  constructor(
    private readonly parent: CdpClient,
    readonly sessionId?: string,
    private readonly scope?: CdpCommandScope,
  ) {}

  sendCommand(method: string, params?: Record<string, any>, timeoutMs = 30000): Promise<any> {
    return this.parent.sendCommandInSession(
      this.sessionId,
      method,
      params,
      timeoutMs,
      this.scope?.signal(),
    );
  }

  on(method: string, callback: EventCallback): () => void {
    const remove = this.sessionId
      ? this.parent.onSession(this.sessionId, method, callback)
      : this.parent.on(method, callback);
    return this.scope?.listen(remove) ?? remove;
  }

  createChildSession(sessionId: string): CdpChildSession {
    return this.parent.createChildSession(sessionId, this.scope);
  }

  get closed(): boolean {
    return this.parent.closed || this.scope?.signal().aborted === true;
  }

  close(): void {
    // The child shares the browser-level connection with its parent.
  }
}

export class CdpClient {
  /** Stable across reconnects to one browser endpoint without exposing its credentials. */
  get identity(): string {
    return createHash('sha256').update(this.socket.url).digest('hex');
  }
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private eventHandlers = new Map<string, Set<EventCallback>>();
  private sessionEventHandlers = new Map<string, Map<string, Set<EventCallback>>>();
  private _closed = false;
  private closeListeners = new Set<() => void>();
  private defaultContexts = new Map<string, Map<string, number>>();

  /** Contexts emitted before a page subsystem starts listening remain available for reconnection. */
  getDefaultExecutionContexts(sessionId = ''): ReadonlyMap<string, number> {
    return new Map(this.defaultContexts.get(sessionId));
  }

  private constructor(
    private readonly socket: CdpConnection,
    private readonly allocateId = () => this.nextId++,
  ) {
    socket.on('message', data => this.consumeMessage(data));
    socket.on('close', () => this.handleClosed());
    socket.on('error', () => this.handleClosed());
  }

  static fromTransport(transport: CdpTransport, allocateId?: () => number): CdpClient {
    const events = new EventEmitter();
    let closed = false;
    let unsubscribe = () => {};
    const socket: CdpConnection = {
      url: transport.identity,
      get readyState() {
        return closed ? WebSocket.CLOSED : WebSocket.OPEN;
      },
      on: (event, listener) => events.on(event, listener),
      send(message, callback) {
        try {
          transport.send(message);
          callback();
        } catch (error) {
          callback(error instanceof Error ? error : new Error(String(error)));
        }
      },
      terminate() {
        if (!closed) {
          closed = true;
          unsubscribe();
          events.emit('close');
        }
      },
    };
    const client = new CdpClient(socket, allocateId);
    unsubscribe = transport.subscribe(
      message => events.emit('message', Buffer.from(message)),
      () => {
        closed = true;
        unsubscribe();
        events.emit('close');
      },
    );
    if (closed) unsubscribe();
    return client;
  }

  static connect(wsUrl: string, options: number | CdpConnectOptions = 5000): Promise<CdpClient> {
    let url: URL;
    let handshakeTimeoutMs: number;
    let headers: Record<string, string> | undefined;
    try {
      url = new URL(normalizeCdpWebSocketUrl(wsUrl));
      if (typeof options === 'number') {
        handshakeTimeoutMs = normalizeCdpHandshakeTimeoutMs(options)!;
      } else if (typeof options === 'object' && options !== null && !Array.isArray(options)) {
        handshakeTimeoutMs = normalizeCdpHandshakeTimeoutMs(options.handshakeTimeoutMs) ?? 5000;
        headers = normalizeCdpHeaders(options.headers);
      } else {
        throw new Error('CDP connect options must be a timeout number or object');
      }
    } catch (error) {
      return Promise.reject(error);
    }

    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url, {
        handshakeTimeout: handshakeTimeoutMs,
        maxPayload: 64 * 1024 * 1024,
        perMessageDeflate: false,
        ...(headers ? { headers } : {}),
      });
      let settled = false;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        socket.terminate();
        reject(error);
      };

      socket.once('open', () => {
        if (settled) return;
        settled = true;
        resolve(new CdpClient(socket));
      });
      socket.once('error', fail);
      socket.once('unexpected-response', (_request, response) => {
        response.resume();
        fail(new Error(`CDP WebSocket upgrade failed with status ${response.statusCode ?? 0}`));
      });
    });
  }

  createChildSession(sessionId?: string, scope?: CdpCommandScope): CdpChildSession {
    return new CdpChildSession(this, sessionId, scope);
  }

  sendCommandInSession(
    sessionId: string | undefined,
    method: string,
    params?: Record<string, any>,
    timeoutMs = 30000,
    signal?: AbortSignal,
  ): Promise<any> {
    return this.sendRequest(method, params, timeoutMs, sessionId, signal);
  }

  onSession(sessionId: string, method: string, callback: EventCallback): () => void {
    if (!this.sessionEventHandlers.has(sessionId)) {
      this.sessionEventHandlers.set(sessionId, new Map());
    }
    const sessionMap = this.sessionEventHandlers.get(sessionId)!;
    if (!sessionMap.has(method)) sessionMap.set(method, new Set());
    sessionMap.get(method)!.add(callback);
    return () => {
      const handlers = sessionMap.get(method);
      handlers?.delete(callback);
      if (!handlers?.size) sessionMap.delete(method);
      if (!sessionMap.size && this.sessionEventHandlers.get(sessionId) === sessionMap)
        this.sessionEventHandlers.delete(sessionId);
    };
  }

  sendCommand(method: string, params?: Record<string, any>, timeoutMs = 30000): Promise<any> {
    return this.sendRequest(method, params, timeoutMs);
  }

  on(method: string, callback: EventCallback): () => void {
    if (!this.eventHandlers.has(method)) this.eventHandlers.set(method, new Set());
    this.eventHandlers.get(method)!.add(callback);
    return () => {
      const handlers = this.eventHandlers.get(method);
      handlers?.delete(callback);
      if (!handlers?.size) this.eventHandlers.delete(method);
    };
  }

  close(): void {
    if (this._closed) return;
    this.socket.terminate();
    this.handleClosed();
  }

  onClosed(listener: () => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  get closed(): boolean {
    return this._closed;
  }

  private sendRequest(
    method: string,
    params: Record<string, any> | undefined,
    timeoutMs: number,
    sessionId?: string,
    signal?: AbortSignal,
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      if (this._closed || this.socket.readyState !== WebSocket.OPEN) {
        reject(new Error('CDP client is closed'));
        return;
      }

      const id = this.allocateId();
      const cleanup = () => {
        clearTimeout(timer);
        this.pending.delete(id);
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        cleanup();
        reject(signal?.reason);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`CDP command timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: result => {
          cleanup();
          resolve(result);
        },
        reject: error => {
          cleanup();
          reject(error);
        },
      });
      signal?.addEventListener('abort', abort, { once: true });
      this.socket.send(
        JSON.stringify({ id, method, params: params ?? {}, ...(sessionId ? { sessionId } : {}) }),
        error => {
          if (!error) return;
          const pending = this.pending.get(id);
          if (!pending) return;
          pending.reject(error);
        },
      );
    });
  }

  private consumeMessage(data: RawData): void {
    try {
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.isBuffer(data)
          ? data.toString('utf8')
          : Buffer.from(data).toString('utf8');
      this.handleMessage(JSON.parse(text));
    } catch {
      // Ignore malformed messages from the remote endpoint.
    }
  }

  private handleMessage(msg: any): void {
    if (msg.id !== undefined) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      if (msg.error) {
        pending.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
      } else {
        pending.resolve(msg.result ?? {});
      }
      return;
    }

    if (!msg.method) return;
    const key = typeof msg.sessionId === 'string' ? msg.sessionId : '';
    if (msg.method === 'Runtime.executionContextsCleared') this.defaultContexts.delete(key);
    else if (msg.method === 'Runtime.executionContextCreated') {
      const context = msg.params?.context;
      if (
        context?.auxData?.isDefault === true &&
        typeof context.auxData.frameId === 'string' &&
        typeof context.id === 'number'
      ) {
        if (!this.defaultContexts.has(key)) this.defaultContexts.set(key, new Map());
        this.defaultContexts.get(key)!.set(context.auxData.frameId, context.id);
      }
    } else if (msg.method === 'Runtime.executionContextDestroyed') {
      for (const [frame, id] of this.defaultContexts.get(key) ?? [])
        if (id === msg.params?.executionContextId) this.defaultContexts.get(key)!.delete(frame);
    } else if (msg.method === 'Target.detachedFromTarget')
      this.defaultContexts.delete(msg.params?.sessionId);
    const handlers = msg.sessionId
      ? this.sessionEventHandlers.get(msg.sessionId)?.get(msg.method)
      : this.eventHandlers.get(msg.method);
    if (!handlers) return;
    for (const callback of handlers) {
      try {
        callback(msg.params);
      } catch {
        // Event consumers are isolated from the CDP connection.
      }
    }
  }

  private handleClosed(): void {
    if (this._closed) return;
    this._closed = true;
    this.defaultContexts.clear();
    this.rejectPending('CDP connection closed');
    this.eventHandlers.clear();
    this.sessionEventHandlers.clear();
    for (const listener of this.closeListeners) {
      try {
        listener();
      } catch (error) {
        console.warn('[cdp] Connection cleanup failed', error);
      }
    }
    this.closeListeners.clear();
  }

  private rejectPending(message: string): void {
    for (const pending of this.pending.values()) pending.reject(new Error(message));
  }
}

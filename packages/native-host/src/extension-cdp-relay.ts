import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  EXTENSION_CDP_CHUNK_LENGTH,
  EXTENSION_CDP_MESSAGE_LIMIT,
  type BrowserCdpAccess,
  type ExtensionCdpCommand,
  type ExtensionCdpEvent,
  type ExtensionCdpRequest,
  type ExtensionCdpTarget,
  type ExtensionCdpVersion,
} from '@mearl/browser-core';

interface Client {
  id: string;
  socket: WebSocket;
  chunks: string[];
  length: number;
  pending: Map<string, { bytes: number }>;
  pendingBytes: number;
}

interface Listener {
  server: Server;
  webSockets: WebSocketServer;
  prefix: string;
  browserPath: string;
  version: ExtensionCdpVersion;
  client?: Client;
}

const LOOPBACK = '127.0.0.1';
const MAX_PENDING_COMMANDS = 128;

function commandKey({ id, sessionId }: Pick<ExtensionCdpCommand, 'id' | 'sessionId'>): string {
  return JSON.stringify([sessionId, id]);
}

function parseCommand(raw: string): ExtensionCdpCommand | undefined {
  const value = JSON.parse(raw);
  if (
    !Number.isSafeInteger(value?.id) ||
    typeof value.method !== 'string' ||
    !/^[A-Za-z]+\.[A-Za-z][A-Za-z0-9]*$/.test(value.method) ||
    (value.sessionId !== undefined && typeof value.sessionId !== 'string') ||
    (value.params !== undefined &&
      (value.params === null || typeof value.params !== 'object' || Array.isArray(value.params)))
  )
    return undefined;
  const { id, method, params, sessionId } = value;
  return { id, method, params, sessionId };
}

export class ExtensionCdpRelay {
  private listener?: Listener;
  private opening?: { requestId: string; promise: Promise<BrowserCdpAccess> };
  private generation = 0;
  private clientTransitions = Promise.resolve();

  constructor(private readonly invoke: (request: ExtensionCdpRequest) => Promise<unknown>) {}

  currentAccess(): BrowserCdpAccess | null {
    return this.listener ? this.access(this.listener) : null;
  }

  open(deadline?: number): Promise<BrowserCdpAccess> {
    if (this.opening) return this.opening.promise;
    if (this.listener) return Promise.resolve(this.access(this.listener));
    const requestId = randomUUID();
    const promise = this.listen(this.generation, requestId, deadline).finally(() => {
      if (this.opening?.requestId === requestId) this.opening = undefined;
    });
    this.opening = { requestId, promise };
    return promise;
  }

  async close(): Promise<boolean> {
    this.generation++;
    const listener = this.listener;
    const opening = this.opening;
    this.listener = undefined;
    this.opening = undefined;
    if (!listener) {
      if (opening)
        await this.invoke({
          operation: 'cancel_authorization',
          requestId: opening.requestId,
        }).catch(() => {});
      return false;
    }
    const client = listener.client;
    listener.webSockets.close();
    listener.server.close();
    listener.server.closeAllConnections();
    for (const socket of listener.webSockets.clients) socket.terminate();
    if (client) await this.disconnect(listener, client);
    return true;
  }

  receive(event: ExtensionCdpEvent): void {
    if (event.type === 'cdp_bridge_revoked') {
      void this.close();
      return;
    }
    const listener = this.listener;
    const client = listener?.client;
    if (!listener || !client || event.connectionId !== client.id) return;
    if (event.type === 'cdp_bridge_closed') {
      client.socket.close(1000, 'CDP page target detached');
      void this.disconnect(listener, client, false);
      return;
    }
    if (
      typeof event.chunk !== 'string' ||
      event.chunk.length > EXTENSION_CDP_CHUNK_LENGTH ||
      typeof event.final !== 'boolean'
    ) {
      client.socket.terminate();
      return;
    }
    client.length += event.chunk.length;
    if (client.length > EXTENSION_CDP_MESSAGE_LIMIT) {
      client.socket.terminate();
      return;
    }
    client.chunks.push(event.chunk);
    if (!event.final) return;
    const frame = client.chunks.join('');
    client.chunks = [];
    client.length = 0;
    if (event.reply) {
      const key = commandKey(event.reply);
      const pending = client.pending.get(key);
      if (!pending) return;
      client.pending.delete(key);
      client.pendingBytes -= pending.bytes;
    }
    this.send(client, frame);
  }

  private async listen(
    generation: number,
    requestId: string,
    deadline?: number,
  ): Promise<BrowserCdpAccess> {
    const validateOpening = () => {
      if (generation !== this.generation) throw new Error('CDP export was closed');
      if (deadline !== undefined && deadline <= Date.now())
        throw new Error('CDP authorization timed out');
    };
    validateOpening();
    const version = (await this.invoke({
      operation: 'version',
      requestId,
      deadline,
    })) as ExtensionCdpVersion;
    validateOpening();
    const prefix = '/' + randomBytes(24).toString('base64url');
    const browserPath = `${prefix}/devtools/browser/browser`;
    const webSockets = new WebSocketServer({
      noServer: true,
      maxPayload: EXTENSION_CDP_MESSAGE_LIMIT,
    });
    const server = createServer(
      { requestTimeout: 10_000, headersTimeout: 5_000, keepAliveTimeout: 2_000 },
      (request, response) => void this.handleHttp(listener, request, response),
    );
    const listener: Listener = { server, webSockets, prefix, browserPath, version };
    server.on('upgrade', (request, socket, head) => {
      if (listener !== this.listener || !this.authorized(listener, request)) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      const pagePrefix = `${prefix}/devtools/page/`;
      const targetId = request.url?.startsWith(pagePrefix)
        ? request.url.slice(pagePrefix.length)
        : undefined;
      if (request.url !== browserPath && (!targetId || !/^[A-Za-z0-9_-]+$/.test(targetId))) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      if (listener.client) {
        socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');
        return;
      }
      webSockets.handleUpgrade(request, socket, head, client =>
        this.connect(listener, client, targetId),
      );
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, LOOPBACK, () => {
        server.off('error', reject);
        resolve();
      });
    }).catch(error => {
      webSockets.close();
      throw error;
    });
    try {
      validateOpening();
    } catch (error) {
      webSockets.close();
      server.close();
      server.closeAllConnections();
      throw error;
    }
    this.listener = listener;
    server.on('error', () => {
      if (this.listener === listener) void this.close();
    });
    return this.access(listener);
  }

  private access(listener: Listener): BrowserCdpAccess {
    const authority = this.authority(listener);
    return {
      httpUrl: `http://${authority}${listener.prefix}`,
      webSocketUrl: `ws://${authority}${listener.browserPath}`,
      sensitive: true,
    };
  }

  private authority({ server }: Listener): string {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('CDP listener is closed');
    return `${LOOPBACK}:${address.port}`;
  }

  private authorized(listener: Listener, request: IncomingMessage): boolean {
    return (
      request.headers.host === this.authority(listener) &&
      request.headers.origin === undefined &&
      request.url?.startsWith(`${listener.prefix}/`) === true
    );
  }

  private async handleHttp(listener: Listener, request: IncomingMessage, response: ServerResponse) {
    if (
      listener !== this.listener ||
      !this.authorized(listener, request) ||
      request.method !== 'GET'
    ) {
      response.writeHead(404).end();
      return;
    }
    const path = request.url!.slice(listener.prefix.length).replace(/\/$/, '');
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (path === '/json/version') {
      const { product, protocolVersion, userAgent, jsVersion } = listener.version;
      response.end(
        JSON.stringify({
          Browser: product,
          'Protocol-Version': protocolVersion,
          'User-Agent': userAgent,
          'V8-Version': jsVersion,
          webSocketDebuggerUrl: this.access(listener).webSocketUrl,
        }),
      );
    } else if (path === '/json/list' || path === '/json') {
      const authority = this.authority(listener);
      try {
        const targets = (await this.invoke({ operation: 'targets' })) as ExtensionCdpTarget[];
        if (listener !== this.listener) return void response.writeHead(404).end();
        response.end(
          JSON.stringify(
            targets.map(({ targetId, type, title, url }) => ({
              id: targetId,
              type,
              title,
              url,
              description: '',
              webSocketDebuggerUrl: `ws://${authority}${listener.prefix}/devtools/page/${targetId}`,
            })),
          ),
        );
      } catch {
        response.writeHead(503).end();
      }
    } else {
      response.writeHead(404).end();
    }
  }

  private connect(listener: Listener, socket: WebSocket, targetId?: string): void {
    const client: Client = {
      id: randomUUID(),
      socket,
      chunks: [],
      length: 0,
      pending: new Map(),
      pendingBytes: 0,
    };
    listener.client = client;
    const ready = this.transition(() => {
      if (listener.client !== client) return;
      return this.invoke({ operation: 'connect', connectionId: client.id, targetId });
    });
    void ready.catch(() => socket.close(1011, 'Could not attach extension CDP session'));
    socket.on('error', () => socket.terminate());
    socket.once('close', () => void this.disconnect(listener, client));
    socket.on('message', (data, binary) => {
      if (listener.client !== client || socket.readyState !== WebSocket.OPEN) return;
      let command: ExtensionCdpCommand | undefined;
      let code = -32600;
      const raw = data.toString();
      try {
        if (!binary) command = parseCommand(raw);
      } catch {
        code = -32700;
      }
      if (!command) {
        this.send(
          client,
          JSON.stringify({ id: null, error: { code, message: 'Invalid CDP command' } }),
        );
        return;
      }
      const key = commandKey(command);
      if (client.pending.has(key)) {
        socket.close(1008, 'Duplicate outstanding CDP command ID');
        return;
      }
      const bytes = Buffer.byteLength(raw);
      if (
        client.pending.size >= MAX_PENDING_COMMANDS ||
        client.pendingBytes + bytes > EXTENSION_CDP_MESSAGE_LIMIT
      ) {
        this.sendError(client, command, 'Too many outstanding CDP commands');
        return;
      }
      const pending = { bytes };
      client.pending.set(key, pending);
      client.pendingBytes += bytes;
      void ready
        .then(() => {
          if (listener.client === client)
            return this.invoke({ operation: 'command', connectionId: client.id, command });
        })
        .catch(error => {
          if (client.pending.get(key) !== pending) return;
          this.sendError(client, command, error instanceof Error ? error.message : String(error));
          // A transport failure can leave a late reply in flight with this CDP ID.
          socket.close(1011, 'Extension CDP transport failed');
        });
    });
  }

  private async disconnect(listener: Listener, client: Client, terminate = true): Promise<void> {
    if (listener.client !== client) return;
    listener.client = undefined;
    if (terminate) client.socket.terminate();
    await this.transition(() =>
      this.invoke({ operation: 'disconnect', connectionId: client.id }),
    ).catch(() => {});
  }

  private transition(operation: () => Promise<unknown> | undefined): Promise<unknown> {
    const result = this.clientTransitions.then(operation);
    this.clientTransitions = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private sendError(client: Client, { id, sessionId }: ExtensionCdpCommand, message: string): void {
    this.send(client, JSON.stringify({ id, sessionId, error: { code: -32000, message } }));
  }

  private send(client: Client, json: string): void {
    if (client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > EXTENSION_CDP_MESSAGE_LIMIT) client.socket.terminate();
    else client.socket.send(json);
  }
}

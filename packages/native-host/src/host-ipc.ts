import net from 'node:net';
import fs from 'node:fs';
import { getDomainPermissionFailure } from '@mearl/browser-core';
import { Utf8LineBuffer } from './socketLines.js';

const MAX_SOCKET_BUFFER_SIZE = 64 * 1024 * 1024;

export interface HostDispatchResult {
  data: any;
  closeHost?: boolean;
  closeConnection?: boolean;
}

interface HostIpcOptions {
  dispatch(request: any): Promise<HostDispatchResult>;
  versionWarning(version?: string): string | null;
  shutdown(): void;
  log(...args: unknown[]): void;
}

/** Local IPC carries host requests and is independent of extension framing and lifecycle. */
export function createHostIpc(options: HostIpcOptions) {
  let versionWarningEmitted = false;
  const { log } = options;

  async function respond(socket: net.Socket, line: string): Promise<void> {
    let request: any;
    try {
      request = JSON.parse(line);
    } catch {
      socket.write(
        JSON.stringify({ id: '', success: false, error: 'Invalid JSON request' }) + '\n',
      );
      return;
    }
    const id = request?.id ?? '';
    try {
      const result = await options.dispatch(request);
      const response: Record<string, any> = { id, success: true, data: result.data };
      if (!versionWarningEmitted) {
        const warning = options.versionWarning(request.version);
        if (warning) {
          versionWarningEmitted = true;
          response.versionWarning = warning;
        }
      }
      const encoded = JSON.stringify(response) + '\n';
      if (result.closeHost) {
        // Flush the receipt even if the client closes first.
        let shuttingDown = false;
        const shutdown = () => {
          if (shuttingDown) return;
          shuttingDown = true;
          socket.off('close', shutdown);
          options.shutdown();
        };
        if (socket.destroyed) shutdown();
        else {
          socket.once('close', shutdown);
          socket.end(encoded, shutdown);
        }
      } else if (result.closeConnection) socket.end(encoded);
      else socket.write(encoded);
    } catch (error) {
      const errorDetails = getDomainPermissionFailure(error);
      socket.write(
        JSON.stringify({
          id,
          success: false,
          error: error instanceof Error ? error.message : String(error),
          ...(errorDetails ? { errorDetails } : {}),
        }) + '\n',
      );
    }
  }

  function onConnection(socket: net.Socket): void {
    const buffer = new Utf8LineBuffer(MAX_SOCKET_BUFFER_SIZE);
    socket.on('error', error => log('socket error:', String(error)));
    socket.on('data', (chunk: Buffer) => {
      const result = buffer.push(chunk);
      if (result.overflow) {
        log(`socket request exceeded ${MAX_SOCKET_BUFFER_SIZE} bytes; closing connection`);
        socket.destroy();
        return;
      }
      for (const line of result.lines) if (line.trim()) void respond(socket, line);
    });
  }

  return function listen(socketPath: string): Promise<net.Server> {
    return new Promise((resolve, reject) => {
      const server = net.createServer(onConnection);
      server.once('error', reject);
      server.listen(socketPath, () => {
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(socketPath, 0o600);
          } catch (error) {
            server.close();
            reject(error);
            return;
          }
        }
        server.removeListener('error', reject);
        server.on('error', error => log('socket server error:', String(error)));
        log(`listening on ${socketPath}`);
        resolve(server);
      });
    });
  };
}

export function isSocketConnectionRefused(socketPath: string): Promise<boolean> {
  return new Promise(resolve => {
    const client = net.createConnection(socketPath);
    const done = (refused: boolean): void => {
      clearTimeout(timer);
      client.destroy();
      resolve(refused);
    };
    const timer = setTimeout(() => done(false), 500);
    client.once('connect', () => done(false));
    client.once('error', (error: NodeJS.ErrnoException) => done(error.code === 'ECONNREFUSED'));
  });
}

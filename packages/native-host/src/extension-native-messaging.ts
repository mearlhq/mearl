import { encodeNativeMessageFrames } from '@mearl/browser-core';

interface ExtensionMessagingOptions {
  onMessage(message: unknown): void;
  onDisconnect(code: number): void;
  log(...args: unknown[]): void;
}

export interface SendExtensionMessageOptions {
  chunked?: boolean;
}

/** Native Messaging is the extension's framed stdio channel. */
export function startExtensionNativeMessaging(options: ExtensionMessagingOptions) {
  const { stdin, stdout } = process;
  let buffer: Buffer = Buffer.alloc(0);
  function read() {
    let chunk: Buffer | null;
    while ((chunk = stdin.read()) !== null) {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const length = buffer.readUInt32LE(0);
        if (buffer.length < 4 + length) break;
        const bytes = buffer.subarray(4, 4 + length);
        buffer = buffer.subarray(4 + length);
        try {
          options.onMessage(JSON.parse(bytes.toString('utf8')));
        } catch (error) {
          options.log('Failed to parse extension message:', String(error));
        }
      }
    }
  }
  function disconnected() {
    options.log('Extension disconnected (stdin end)');
    options.onDisconnect(0);
  }
  function failed(error: Error) {
    options.log('stdin error:', String(error));
    options.onDisconnect(1);
  }
  stdin.on('readable', read);
  stdin.on('end', disconnected);
  stdin.on('error', failed);

  return {
    send(message: Record<string, unknown>, sendOptions?: SendExtensionMessageOptions): void {
      const { frames } = encodeNativeMessageFrames(message, {
        chunked: sendOptions?.chunked === true,
      });
      for (const frame of frames) {
        const json = Buffer.from(frame, 'utf8');
        const packet = Buffer.allocUnsafe(4 + json.length);
        packet.writeUInt32LE(json.length, 0);
        json.copy(packet, 4);
        stdout.write(packet);
      }
    },
    dispose(): void {
      stdin.off('readable', read);
      stdin.off('end', disconnected);
      stdin.off('error', failed);
    },
  };
}

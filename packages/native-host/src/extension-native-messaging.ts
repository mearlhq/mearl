interface ExtensionMessagingOptions {
  onMessage(message: unknown): void;
  onDisconnect(code: number): void;
  log(...args: unknown[]): void;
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
    send(message: Record<string, unknown>): void {
      const json = Buffer.from(JSON.stringify(message));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(json.length);
      stdout.write(header);
      stdout.write(json);
    },
    dispose(): void {
      stdin.off('readable', read);
      stdin.off('end', disconnected);
      stdin.off('error', failed);
    },
  };
}

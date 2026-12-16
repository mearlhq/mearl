import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NATIVE_MESSAGE_MAX_SINGLE_BYTES,
  NativeMessageChunkReassembler,
  isNativeMessageChunk,
} from '@mearl/browser-core';
import { startExtensionNativeMessaging } from '../extension-native-messaging.js';

function decodeFramedStdout(buffer: Buffer): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const length = buffer.readUInt32LE(offset);
    expect(length).toBeLessThanOrEqual(NATIVE_MESSAGE_MAX_SINGLE_BYTES);
    const slice = buffer.subarray(offset + 4, offset + 4 + length);
    messages.push(JSON.parse(slice.toString('utf8')));
    offset += 4 + length;
  }
  expect(offset).toBe(buffer.length);
  return messages;
}

describe('startExtensionNativeMessaging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes chunked frames under 1 MiB for large messages when chunked mode is enabled', () => {
    const chunks: Buffer[] = [];
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: any) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    }) as any);

    const messaging = startExtensionNativeMessaging({
      onMessage: () => {},
      onDisconnect: () => {},
      log: () => {},
    });

    try {
      const largeMock = {
        id: 'mock_large_1',
        action: 'set_mock',
        data: {
          tabId: 12,
          apiName: 'catalog.items',
          mockData: { items: 'x'.repeat(1_500_000) },
        },
      };

      messaging.send(largeMock, { chunked: true });
      const frames = decodeFramedStdout(Buffer.concat(chunks));
      expect(frames.length).toBeGreaterThan(2);

      const reassembler = new NativeMessageChunkReassembler();
      let restored: Record<string, unknown> | null = null;
      for (const frame of frames) {
        expect(isNativeMessageChunk(frame)).toBe(true);
        if (isNativeMessageChunk(frame)) {
          restored = reassembler.push(frame);
        }
      }
      expect(restored).toEqual(largeMock);
    } finally {
      messaging.dispose();
      writeSpy.mockRestore();
    }
  });

  it('rejects > 1 MiB messages before writing to stdout when peer does not support chunking', () => {
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation((() => true) as any);
    const messaging = startExtensionNativeMessaging({
      onMessage: () => {},
      onDisconnect: () => {},
      log: () => {},
    });

    try {
      const oversized = {
        id: 'mock_over_1',
        action: 'set_mock',
        data: { mockData: 'x'.repeat(NATIVE_MESSAGE_MAX_SINGLE_BYTES + 1024) },
      };

      expect(() => messaging.send(oversized, { chunked: false })).toThrow(/exceeds 1 MiB limit/i);
      expect(writeSpy).not.toHaveBeenCalled();
    } finally {
      messaging.dispose();
      writeSpy.mockRestore();
    }
  });

  it('writes each frame as a single atomic stdout packet and keeps small messages inline', () => {
    const writes: Buffer[] = [];
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: any) => {
      writes.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    }) as any);

    const messaging = startExtensionNativeMessaging({
      onMessage: () => {},
      onDisconnect: () => {},
      log: () => {},
    });

    try {
      const small = { id: 'small_1', action: 'get_mocks', data: { tabId: 1 } };
      messaging.send(small, { chunked: true });
      expect(writes).toHaveLength(1);
      expect(decodeFramedStdout(writes[0]!)).toEqual([small]);
    } finally {
      messaging.dispose();
      writeSpy.mockRestore();
    }
  });
});

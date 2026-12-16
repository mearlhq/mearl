import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NATIVE_MESSAGE_CHUNK_TYPE,
  NATIVE_MESSAGE_INLINE_MAX_BYTES,
  NATIVE_MESSAGE_MAX_SINGLE_BYTES,
  NativeMessageChunkReassembler,
  encodeNativeMessageFrames,
  isNativeMessageChunk,
  type NativeMessageChunkEnvelope,
} from '../nativeMessagingChunks.js';

describe('nativeMessagingChunks', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps small messages inline without chunking overhead', () => {
    const message = {
      id: 'req_1',
      action: 'set_mock',
      data: { apiName: 'cart.query', mockData: { ok: true } },
    };
    const encoded = encodeNativeMessageFrames(message, { chunked: true });

    expect(encoded.chunked).toBe(false);
    expect(encoded.frames).toHaveLength(1);
    expect(JSON.parse(encoded.frames[0]!)).toEqual(message);
    expect(isNativeMessageChunk(JSON.parse(encoded.frames[0]!))).toBe(false);
  });

  it('chunks payloads larger than 1 MiB including multibyte UTF-8 characters and reassembles cleanly', () => {
    const largeText = '中文测试🚀'.repeat(160_000); // > 1.5 MiB UTF-8
    const message = {
      id: 'req_big',
      action: 'set_mock',
      data: { tabId: 42, apiName: 'feed.list', mockData: { payload: largeText } },
    };

    const encoded = encodeNativeMessageFrames(message, { chunked: true, chunkId: 'chunk-utf8' });
    expect(encoded.chunked).toBe(true);
    expect(encoded.byteLength).toBeGreaterThan(NATIVE_MESSAGE_MAX_SINGLE_BYTES);
    expect(encoded.frames.length).toBeGreaterThan(2);

    const reassembler = new NativeMessageChunkReassembler();
    let result: Record<string, unknown> | null = null;
    for (const frame of encoded.frames) {
      expect(Buffer.byteLength(frame, 'utf8')).toBeLessThan(NATIVE_MESSAGE_MAX_SINGLE_BYTES);
      const parsed = JSON.parse(frame);
      expect(isNativeMessageChunk(parsed)).toBe(true);
      result = reassembler.push(parsed);
    }

    expect(result).toEqual(message);
    expect(reassembler.pendingCount).toBe(0);
    expect(reassembler.currentBufferedBytes).toBe(0);
  });

  it('reassembles out-of-order chunks', () => {
    const message = {
      id: 'req_ooo',
      data: { text: 'a'.repeat(NATIVE_MESSAGE_INLINE_MAX_BYTES + 100_000) },
    };
    const encoded = encodeNativeMessageFrames(message, { chunked: true, chunkId: 'ooo-1' });
    expect(encoded.frames.length).toBeGreaterThanOrEqual(2);

    const parsedFrames = encoded.frames.map(
      frame => JSON.parse(frame) as NativeMessageChunkEnvelope,
    );
    const reversed = [...parsedFrames].reverse();

    const reassembler = new NativeMessageChunkReassembler();
    let result: Record<string, unknown> | null = null;
    for (let i = 0; i < reversed.length; i += 1) {
      result = reassembler.push(reversed[i]!);
      if (i < reversed.length - 1) {
        expect(result).toBeNull();
      }
    }
    expect(result).toEqual(message);
  });

  it('allows payloads between inline threshold and 1 MiB when peer does not support chunking, and rejects > 1 MiB', () => {
    const medium = { id: 'req_med', data: 'x'.repeat(NATIVE_MESSAGE_INLINE_MAX_BYTES + 32 * 1024) };
    const mediumEncoded = encodeNativeMessageFrames(medium, { chunked: false });
    expect(mediumEncoded.chunked).toBe(false);
    expect(mediumEncoded.frames).toHaveLength(1);

    const oversized = { id: 'req_over', data: 'x'.repeat(NATIVE_MESSAGE_MAX_SINGLE_BYTES + 1024) };
    expect(() => encodeNativeMessageFrames(oversized, { chunked: false })).toThrow(
      /exceeds 1 MiB limit/i,
    );
  });

  it('rejects messages exceeding the maximum total byte budget', () => {
    const message = { id: 'req_huge', data: 'x'.repeat(4096) };
    expect(() =>
      encodeNativeMessageFrames(message, { chunked: true, maxTotalBytes: 2048 }),
    ).toThrow(/exceeds 2048 byte limit/);
  });

  it('enforces validation, duplicate rejection, buffer bounds, and TTL expiry on reassembly', () => {
    vi.useFakeTimers();
    const reassembler = new NativeMessageChunkReassembler({
      maxTotalBytes: 1024,
      maxBufferedBytes: 512,
      maxPendingMessages: 2,
      ttlMs: 5000,
    });

    // Reject invalid envelope
    expect(() =>
      reassembler.push({
        type: NATIVE_MESSAGE_CHUNK_TYPE,
        chunkId: '',
        index: 0,
        total: 1,
        totalBytes: 10,
        data: '',
      }),
    ).toThrow(/Invalid native message chunk envelope/);

    // Duplicate index drops pending entry
    const chunk0: NativeMessageChunkEnvelope = {
      type: NATIVE_MESSAGE_CHUNK_TYPE,
      chunkId: 'dup-1',
      index: 0,
      total: 2,
      totalBytes: 20,
      data: Buffer.from('0123456789').toString('base64'),
    };
    expect(reassembler.push(chunk0)).toBeNull();
    expect(reassembler.pendingCount).toBe(1);
    expect(() => reassembler.push(chunk0)).toThrow(/Duplicate/);
    expect(reassembler.pendingCount).toBe(0);
    expect(reassembler.currentBufferedBytes).toBe(0);

    // TTL cleans up abandoned chunks
    expect(
      reassembler.push({
        type: NATIVE_MESSAGE_CHUNK_TYPE,
        chunkId: 'stale-1',
        index: 0,
        total: 2,
        totalBytes: 20,
        data: Buffer.from('abcdefghij').toString('base64'),
      }),
    ).toBeNull();
    expect(reassembler.pendingCount).toBe(1);
    vi.advanceTimersByTime(5001);
    expect(reassembler.pendingCount).toBe(0);
    expect(reassembler.currentBufferedBytes).toBe(0);

    // Rejects unbounded total / total > totalBytes / invalid base64
    expect(() =>
      reassembler.push({
        type: NATIVE_MESSAGE_CHUNK_TYPE,
        chunkId: 'dos-1',
        index: 0,
        total: 2 ** 32,
        totalBytes: 10,
        data: Buffer.from('0123456789').toString('base64'),
      }),
    ).toThrow(/Invalid native message chunk envelope/);
    expect(() =>
      reassembler.push({
        type: NATIVE_MESSAGE_CHUNK_TYPE,
        chunkId: 'dos-2',
        index: 0,
        total: 100,
        totalBytes: 10,
        data: Buffer.from('0123456789').toString('base64'),
      }),
    ).toThrow(/Invalid native message chunk envelope/);
    expect(() =>
      reassembler.push({
        type: NATIVE_MESSAGE_CHUNK_TYPE,
        chunkId: 'bad-b64',
        index: 0,
        total: 1,
        totalBytes: 3,
        data: '!!!',
      }),
    ).toThrow(/Invalid native message chunk payload/);

    // Enforces maxPendingMessages and clear()
    reassembler.push({
      type: NATIVE_MESSAGE_CHUNK_TYPE,
      chunkId: 'p1',
      index: 0,
      total: 2,
      totalBytes: 20,
      data: Buffer.from('0123456789').toString('base64'),
    });
    reassembler.push({
      type: NATIVE_MESSAGE_CHUNK_TYPE,
      chunkId: 'p2',
      index: 0,
      total: 2,
      totalBytes: 20,
      data: Buffer.from('0123456789').toString('base64'),
    });
    expect(() =>
      reassembler.push({
        type: NATIVE_MESSAGE_CHUNK_TYPE,
        chunkId: 'p3',
        index: 0,
        total: 2,
        totalBytes: 20,
        data: Buffer.from('0123456789').toString('base64'),
      }),
    ).toThrow(/Too many concurrent/);
    reassembler.clear();
    expect(reassembler.pendingCount).toBe(0);
    expect(reassembler.currentBufferedBytes).toBe(0);
  });

  it('works identically via browser btoa/atob fallback when Buffer is unavailable', () => {
    const originalBuffer = globalThis.Buffer;
    vi.stubGlobal('Buffer', undefined);
    try {
      const message = { id: 'browser-1', text: '浏览器测试🎉'.repeat(4000) }; // > 64 KiB
      const encoded = encodeNativeMessageFrames(message, {
        chunked: true,
        chunkId: 'web-1',
        inlineMaxBytes: 1024,
        chunkRawBytes: 40_000,
      });
      expect(encoded.chunked).toBe(true);
      expect(encoded.frames.length).toBeGreaterThan(1);

      const reassembler = new NativeMessageChunkReassembler();
      let restored: Record<string, unknown> | null = null;
      for (const frame of encoded.frames) {
        restored = reassembler.push(JSON.parse(frame));
      }
      expect(restored).toEqual(message);

      expect(() =>
        reassembler.push({
          type: NATIVE_MESSAGE_CHUNK_TYPE,
          chunkId: 'web-bad',
          index: 0,
          total: 1,
          totalBytes: 3,
          data: '!!!',
        }),
      ).toThrow(/Invalid native message chunk payload/);
    } finally {
      vi.stubGlobal('Buffer', originalBuffer);
    }
  });

  it('rejects invalid chunkRawBytes option', () => {
    expect(() =>
      encodeNativeMessageFrames({ ok: true }, { chunked: true, chunkRawBytes: 0 }),
    ).toThrow(/chunkRawBytes/);
  });
});

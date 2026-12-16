export const NATIVE_MESSAGE_CHUNK_TYPE = '__native_chunk' as const;

/** Chrome Native Messaging imposes a 1 MiB per-message limit from native host to extension. */
export const NATIVE_MESSAGE_MAX_SINGLE_BYTES = 1024 * 1024;

/** UTF-8 payloads larger than this are split when chunked transport is negotiated. */
export const NATIVE_MESSAGE_INLINE_MAX_BYTES = 768 * 1024;

/** Raw UTF-8 bytes per chunk (~683 KiB after base64, safely below Chrome's 1 MiB frame cap). */
export const NATIVE_MESSAGE_CHUNK_RAW_BYTES = 512 * 1024;

/** Maximum reassembled message size, aligned with local IPC socket and CDP limits. */
export const NATIVE_MESSAGE_MAX_TOTAL_BYTES = 64 * 1024 * 1024;

export interface NativeMessageChunkEnvelope {
  type: typeof NATIVE_MESSAGE_CHUNK_TYPE;
  chunkId: string;
  index: number;
  total: number;
  totalBytes: number;
  data: string;
}

export interface EncodeNativeMessageOptions {
  /** Whether the peer negotiated support for `__native_chunk` frames. */
  chunked?: boolean;
  /** Optional deterministic chunk ID (primarily for tests). */
  chunkId?: string;
  inlineMaxBytes?: number;
  chunkRawBytes?: number;
  maxTotalBytes?: number;
}

export interface EncodedNativeMessage {
  frames: string[];
  byteLength: number;
  chunked: boolean;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function encodeBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const step = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += step) {
    const slice = bytes.subarray(offset, offset + step);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

function decodeBase64(base64: string): Uint8Array {
  if (base64.length % 4 !== 0 || !BASE64_PATTERN.test(base64)) {
    throw new Error('Invalid base64 encoding');
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function generateChunkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function isNativeMessageChunk(value: unknown): value is NativeMessageChunkEnvelope {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as Record<string, unknown>).type === NATIVE_MESSAGE_CHUNK_TYPE
  );
}

export function encodeNativeMessageFrames(
  message: Record<string, unknown>,
  options: EncodeNativeMessageOptions = {},
): EncodedNativeMessage {
  const inlineMaxBytes = options.inlineMaxBytes ?? NATIVE_MESSAGE_INLINE_MAX_BYTES;
  const chunkRawBytes = options.chunkRawBytes ?? NATIVE_MESSAGE_CHUNK_RAW_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? NATIVE_MESSAGE_MAX_TOTAL_BYTES;

  if (!Number.isSafeInteger(chunkRawBytes) || chunkRawBytes < 1) {
    throw new Error('chunkRawBytes must be a positive safe integer');
  }

  const serialized = JSON.stringify(message);
  if (serialized === undefined) {
    throw new Error('Native message must be JSON serializable');
  }

  const bytes = textEncoder.encode(serialized);
  const byteLength = bytes.byteLength;

  if (byteLength > maxTotalBytes) {
    throw new Error(`Native message exceeds ${maxTotalBytes} byte limit (${byteLength} bytes)`);
  }

  if (byteLength <= inlineMaxBytes) {
    return { frames: [serialized], byteLength, chunked: false };
  }

  if (!options.chunked) {
    if (byteLength > NATIVE_MESSAGE_MAX_SINGLE_BYTES) {
      throw new Error(
        `Native message exceeds 1 MiB limit (${byteLength} bytes). Update the Mearl extension to enable chunked Native Messaging.`,
      );
    }
    return { frames: [serialized], byteLength, chunked: false };
  }

  const chunkId = options.chunkId ?? generateChunkId();
  const total = Math.ceil(byteLength / chunkRawBytes);
  const frames: string[] = [];

  for (let index = 0; index < total; index += 1) {
    const start = index * chunkRawBytes;
    const slice = bytes.subarray(start, Math.min(start + chunkRawBytes, byteLength));
    const envelope: NativeMessageChunkEnvelope = {
      type: NATIVE_MESSAGE_CHUNK_TYPE,
      chunkId,
      index,
      total,
      totalBytes: byteLength,
      data: encodeBase64(slice),
    };
    frames.push(JSON.stringify(envelope));
  }

  return { frames, byteLength, chunked: true };
}

export interface NativeMessageChunkReassemblerOptions {
  maxTotalBytes?: number;
  maxBufferedBytes?: number;
  maxPendingMessages?: number;
  maxChunks?: number;
  ttlMs?: number;
}

interface PendingChunkEntry {
  total: number;
  totalBytes: number;
  parts: Array<Uint8Array | undefined>;
  receivedCount: number;
  receivedBytes: number;
  timer: ReturnType<typeof setTimeout>;
}

/** Reassembles `__native_chunk` frames received over Native Messaging with bounded memory and TTL. */
export class NativeMessageChunkReassembler {
  private readonly maxTotalBytes: number;
  private readonly maxBufferedBytes: number;
  private readonly maxPendingMessages: number;
  private readonly maxChunks: number;
  private readonly ttlMs: number;
  private readonly pending = new Map<string, PendingChunkEntry>();
  private bufferedBytes = 0;

  constructor(options: NativeMessageChunkReassemblerOptions = {}) {
    this.maxTotalBytes = options.maxTotalBytes ?? NATIVE_MESSAGE_MAX_TOTAL_BYTES;
    this.maxBufferedBytes = options.maxBufferedBytes ?? NATIVE_MESSAGE_MAX_TOTAL_BYTES;
    this.maxPendingMessages = options.maxPendingMessages ?? 16;
    this.maxChunks = options.maxChunks ?? 4096;
    this.ttlMs = options.ttlMs ?? 30_000;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  get currentBufferedBytes(): number {
    return this.bufferedBytes;
  }

  clear(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
    }
    this.pending.clear();
    this.bufferedBytes = 0;
  }

  private drop(chunkId: string): void {
    const entry = this.pending.get(chunkId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(chunkId);
    this.bufferedBytes = Math.max(0, this.bufferedBytes - entry.receivedBytes);
  }

  private scheduleExpiry(chunkId: string): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.drop(chunkId);
    }, this.ttlMs);
    if (
      typeof timer === 'object' &&
      timer !== null &&
      'unref' in timer &&
      typeof timer.unref === 'function'
    ) {
      timer.unref();
    }
    return timer;
  }

  push(chunk: NativeMessageChunkEnvelope): Record<string, unknown> | null {
    const { chunkId, index, total, totalBytes, data } = chunk;
    if (
      typeof chunkId !== 'string' ||
      chunkId.length === 0 ||
      chunkId.length > 128 ||
      typeof totalBytes !== 'number' ||
      !Number.isSafeInteger(totalBytes) ||
      totalBytes < 1 ||
      totalBytes > this.maxTotalBytes ||
      typeof total !== 'number' ||
      !Number.isSafeInteger(total) ||
      total < 1 ||
      total > this.maxChunks ||
      total > totalBytes ||
      typeof index !== 'number' ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= total ||
      typeof data !== 'string'
    ) {
      throw new Error('Invalid native message chunk envelope');
    }

    let decoded: Uint8Array;
    try {
      decoded = decodeBase64(data);
    } catch (error) {
      this.drop(chunkId);
      throw new Error('Invalid native message chunk payload', { cause: error });
    }

    let entry = this.pending.get(chunkId);
    if (!entry) {
      if (this.pending.size >= this.maxPendingMessages) {
        throw new Error('Too many concurrent chunked native messages');
      }
      if (this.bufferedBytes + decoded.byteLength > this.maxBufferedBytes) {
        throw new Error('Chunked native message buffer limit exceeded');
      }
      entry = {
        total,
        totalBytes,
        parts: new Array<Uint8Array | undefined>(total),
        receivedCount: 0,
        receivedBytes: 0,
        timer: this.scheduleExpiry(chunkId),
      };
      this.pending.set(chunkId, entry);
    } else {
      if (entry.total !== total || entry.totalBytes !== totalBytes) {
        this.drop(chunkId);
        throw new Error('Native message chunk metadata mismatch');
      }
      if (entry.parts[index] !== undefined) {
        this.drop(chunkId);
        throw new Error(`Duplicate native message chunk index ${index}`);
      }
      if (this.bufferedBytes + decoded.byteLength > this.maxBufferedBytes) {
        this.drop(chunkId);
        throw new Error('Chunked native message buffer limit exceeded');
      }
      clearTimeout(entry.timer);
      entry.timer = this.scheduleExpiry(chunkId);
    }

    if (entry.receivedBytes + decoded.byteLength > entry.totalBytes) {
      this.drop(chunkId);
      throw new Error('Native message chunk size exceeds declared totalBytes');
    }

    entry.parts[index] = decoded;
    entry.receivedCount += 1;
    entry.receivedBytes += decoded.byteLength;
    this.bufferedBytes += decoded.byteLength;

    if (entry.receivedCount < entry.total) {
      return null;
    }

    const parts = entry.parts;
    const expectedBytes = entry.totalBytes;
    const actualBytes = entry.receivedBytes;
    this.drop(chunkId);

    if (actualBytes !== expectedBytes) {
      throw new Error(
        `Native message chunk totalBytes mismatch: expected ${expectedBytes}, got ${actualBytes}`,
      );
    }

    const combined = new Uint8Array(expectedBytes);
    let offset = 0;
    for (const part of parts) {
      if (!part) throw new Error('Missing native message chunk during reassembly');
      combined.set(part, offset);
      offset += part.byteLength;
    }

    const parsed = JSON.parse(textDecoder.decode(combined));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Reassembled native message must be a JSON object');
    }
    return parsed as Record<string, unknown>;
  }
}

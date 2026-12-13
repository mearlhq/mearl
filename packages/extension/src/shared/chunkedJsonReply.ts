import {
  TOOLBOX_RESULT_CHUNK_BYTES,
  TOOLBOX_RESULT_MAX_BYTES,
  type ToolboxJsonReply,
  type ToolboxResultChunk,
  type ToolboxResultRequest,
} from '@mearl/browser-core';

/** Reassembles chunked Native Messaging JSON replies with SHA-256 verification. */
export async function readChunkedJsonReply(
  reply: unknown,
  request: (input: ToolboxResultRequest) => Promise<unknown>,
  label = 'reply',
): Promise<unknown> {
  const result = reply as ToolboxJsonReply | undefined;
  if (result?.kind === 'value') return result.value;
  if (result?.kind !== 'resource' || typeof result.resultId !== 'string') {
    throw new Error(`Invalid ${label}`);
  }

  const { resultId, bytes: totalBytes, chunks, sha256 } = result;
  try {
    if (
      !Number.isSafeInteger(totalBytes) ||
      totalBytes < 1 ||
      totalBytes > TOOLBOX_RESULT_MAX_BYTES ||
      chunks !== Math.ceil(totalBytes / TOOLBOX_RESULT_CHUNK_BYTES) ||
      typeof sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(sha256)
    ) {
      throw new Error(`Invalid ${label}`);
    }

    const bytes = new Uint8Array(totalBytes);
    for (let index = 0; index < chunks; index++) {
      const chunk = (await request({
        operation: 'result_chunk',
        resultId,
        index,
      })) as ToolboxResultChunk | undefined;
      if (
        chunk?.resultId !== resultId ||
        chunk.index !== index ||
        chunk.bytes !== totalBytes ||
        chunk.sha256 !== sha256 ||
        chunk.chunks !== chunks ||
        typeof chunk.data !== 'string'
      ) {
        throw new Error(`Chunked ${label} identity mismatch`);
      }
      const offset = index * TOOLBOX_RESULT_CHUNK_BYTES;
      const length = Math.min(TOOLBOX_RESULT_CHUNK_BYTES, totalBytes - offset);
      if (chunk.data.length !== Math.ceil(length / 3) * 4) {
        throw new Error(`Invalid ${label} chunk length`);
      }
      const part = atob(chunk.data);
      if (part.length !== length) throw new Error(`Invalid ${label} chunk length`);
      bytes.set(
        Uint8Array.from(part, value => value.charCodeAt(0)),
        offset,
      );
    }
    const actualHash = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      value => value.toString(16).padStart(2, '0'),
    ).join('');
    if (actualHash !== sha256) throw new Error(`Chunked ${label} integrity check failed`);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } finally {
    await request({ operation: 'result_release', resultId }).catch(() => {});
  }
}

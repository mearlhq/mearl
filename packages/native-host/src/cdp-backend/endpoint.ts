import fs from 'node:fs';

const HTTP_HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const INVALID_HTTP_HEADER_VALUE_PATTERN = /[^\t\x20-\x7e\x80-\xff]/;
const MAX_HANDSHAKE_TIMEOUT_MS = 0x7fffffff;

export interface CdpEndpointConfig {
  url: string;
  headers?: Record<string, string>;
  handshakeTimeoutMs?: number;
}

export function normalizeCdpHeaders(headers: unknown): Record<string, string> | undefined {
  if (headers === undefined) return undefined;
  if (typeof headers !== 'object' || headers === null || Array.isArray(headers)) {
    throw new Error('CDP endpoint headers must be an object of string key-value pairs');
  }
  const normalized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HTTP_HEADER_NAME_PATTERN.test(name)) {
      throw new Error('Invalid CDP WebSocket header name');
    }
    if (typeof value !== 'string' || INVALID_HTTP_HEADER_VALUE_PATTERN.test(value)) {
      throw new Error(`Invalid CDP WebSocket header value for "${name}"`);
    }
    normalized[name] = value;
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

export function normalizeCdpHandshakeTimeoutMs(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > MAX_HANDSHAKE_TIMEOUT_MS
  ) {
    throw new Error('CDP endpoint handshakeTimeoutMs must be a positive 32-bit integer');
  }
  return value;
}

export function normalizeCdpWebSocketUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Invalid CDP WebSocket URL');
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    throw new Error(`Unsupported CDP endpoint protocol: ${url.protocol}`);
  }
  return url.toString();
}

export function normalizeCdpEndpointConfig(input: string | CdpEndpointConfig): CdpEndpointConfig {
  if (typeof input === 'string') {
    return { url: normalizeCdpWebSocketUrl(input) };
  }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('CDP endpoint config must be a WebSocket URL or JSON object');
  }
  if (typeof input.url !== 'string' || !input.url.trim()) {
    throw new Error('CDP endpoint config requires a non-empty string "url"');
  }
  const url = normalizeCdpWebSocketUrl(input.url.trim());
  const headers = normalizeCdpHeaders(input.headers);
  const handshakeTimeoutMs = normalizeCdpHandshakeTimeoutMs(input.handshakeTimeoutMs);
  return {
    url,
    ...(headers ? { headers } : {}),
    ...(handshakeTimeoutMs !== undefined ? { handshakeTimeoutMs } : {}),
  };
}

/**
 * Parses a CDP endpoint file containing either a plain ws:// / wss:// URL
 * or a JSON object `{ url, headers?, handshakeTimeoutMs? }`.
 */
export function parseCdpEndpointFileContent(raw: string): CdpEndpointConfig {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('CDP endpoint file is empty');
  }
  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Do not echo raw file contents because endpoint configs may include auth tokens.
      throw new Error('Invalid JSON in CDP endpoint file');
    }
    return normalizeCdpEndpointConfig(parsed as CdpEndpointConfig);
  }
  return normalizeCdpEndpointConfig(trimmed);
}

export function readCdpEndpointFile(filePath: string): CdpEndpointConfig {
  return parseCdpEndpointFileContent(fs.readFileSync(filePath, 'utf8'));
}

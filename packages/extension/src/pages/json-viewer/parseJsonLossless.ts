/**
 * Parses and formats JSON while preserving integer tokens outside IEEE-754 safe range
 * without truncating 64-bit IDs or mutating exported number types.
 */
const JSON_TOKEN_RE = /"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function isUnsafeIntegerToken(token: string): boolean {
  if (!/^-?\d+$/.test(token)) return false;
  const digits = token.startsWith('-') ? token.slice(1) : token;
  if (digits.length < 16) return false;
  if (digits.length > 16) return true;
  return !Number.isSafeInteger(Number(token));
}

export function preserveUnsafeIntegers(raw: string): string {
  return raw.replace(JSON_TOKEN_RE, token => {
    if (token.startsWith('"')) return token;
    return isUnsafeIntegerToken(token) ? `"${token}"` : token;
  });
}

export function parseJsonLossless(raw: string): unknown {
  return JSON.parse(preserveUnsafeIntegers(raw));
}

export function formatJsonLossless(raw: string): string {
  let marker = '__MEARL_BIGINT_';
  while (raw.includes(marker)) marker += 'X';
  const tagged = raw.replace(JSON_TOKEN_RE, token => {
    if (token.startsWith('"')) return token;
    return isUnsafeIntegerToken(token) ? `"${marker}${token}${marker}"` : token;
  });
  const pretty = JSON.stringify(JSON.parse(tagged), null, 2);
  const restoreRe = new RegExp(`"${marker}(-?\\d+)${marker}"`, 'g');
  return pretty.replace(restoreRe, '$1');
}

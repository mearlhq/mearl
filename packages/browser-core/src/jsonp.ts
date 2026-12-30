const SCRIPT_CONTENT_TYPE_RE = /javascript|ecmascript/i;
const STYLESHEET_CONTENT_TYPE_RE = /text\/css/i;
const IMAGE_CONTENT_TYPE_RE = /^image\//i;
const FONT_CONTENT_TYPE_RE = /^font\//i;
const FONT_FALLBACK_CONTENT_TYPE_RE = /woff2?|ttf|otf|font/i;
const MEDIA_CONTENT_TYPE_RE = /^(video|audio)\//i;
const DOCUMENT_CONTENT_TYPE_RE = /(text\/html|application\/xhtml\+xml)/i;

// Dev servers (Vite/Webpack) serve .ts/.tsx/.vue/.svelte modules with application/javascript;
// exclude source file extensions and virtual dev-server paths so they are not misclassified as JSONP.
const SCRIPT_FILE_URL_RE = /\.(?:m?js|cjs|tsx?|jsx|vue|svelte)(?:[?#,&]|$)/i;
const DEV_SERVER_PATH_RE =
  /(?:^|\/)(?:@vite\/|@id\/|@fs\/|@react-refresh|node_modules\/\.vite\/|__vite_ping|sockjs-node\/|webpack-internal:\/\/|_next\/static\/|_next\/webpack-hmr|hot-update\.|src\/)/i;
const STYLESHEET_FILE_URL_RE = /\.css(?:[?#,&]|$)/i;
const IMAGE_FILE_URL_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(?:[?#,&]|$)/i;
const FONT_FILE_URL_RE = /\.(woff2?|ttf|otf|eot)(?:[?#,&]|$)/i;
const MEDIA_FILE_URL_RE = /\.(mp4|webm|ogg|mp3|wav|m4a|aac|flac)(?:[?#,&]|$)/i;
const DOCUMENT_FILE_URL_RE = /\.html?(?:[?#,&]|$)/i;

const JSONP_CALLBACK_EXPR =
  '[A-Za-z_$][A-Za-z0-9_$]*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*|\\[(?:\\d+|\'[A-Za-z0-9_$-]+\'|"[A-Za-z0-9_$-]+")\\])*';
const STANDARD_JSONP_RE = new RegExp(
  `^(?:\\/\\*\\*\\/\\s*)?(?:typeof\\s+${JSONP_CALLBACK_EXPR}\\s*===\\s*['"]function['"]\\s*&&\\s*)?${JSONP_CALLBACK_EXPR}\\s*\\(\\s*(\\{[\\s\\S]*\\}|\\[[\\s\\S]*\\])\\s*\\)\\s*;?$`,
);
const TRY_CATCH_JSONP_RE = new RegExp(
  `^try\\s*\\{\\s*${JSONP_CALLBACK_EXPR}\\s*\\(\\s*(\\{[\\s\\S]*\\}|\\[[\\s\\S]*\\])\\s*\\)\\s*\\}\\s*catch\\s*\\([^)]*\\)\\s*\\{\\s*\\}\\s*;?$`,
);
const VAR_ASSIGN_JSONP_DETECT_RE =
  /^(?:\/\*\*\/\s*)?var\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*\{[\s\S]*\}/;
const VAR_ASSIGN_JSONP_CALL_RE = new RegExp(`${JSONP_CALLBACK_EXPR}\\s*\\([^)]*\\)`);
const VAR_ASSIGN_JSONP_EXTRACT_RE =
  /^(?:\/\*\*\/\s*)?var\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(\{[\s\S]*\})/;

function getHeaderValueLower(
  headers: Array<{ name: string; value: string }> | undefined,
  name: string,
): string {
  const target = name.toLowerCase();
  const header = headers?.find(item => item.name.toLowerCase() === target);
  return header?.value?.toLowerCase() || '';
}

function isDevServerScript(url: string): boolean {
  try {
    return DEV_SERVER_PATH_RE.test(new URL(url).pathname);
  } catch {
    return DEV_SERVER_PATH_RE.test(url);
  }
}

function tryParseJsonStrict(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

export function isJsonpRequest(url: string): boolean {
  try {
    const searchParams = new URL(url).searchParams;
    return Boolean(searchParams.get('callback') || searchParams.get('jsonp'));
  } catch {
    return false;
  }
}

export function inferResourceTypeFromContentType(contentType: string): string | null {
  if (!contentType) return null;
  if (SCRIPT_CONTENT_TYPE_RE.test(contentType)) return 'script';
  if (STYLESHEET_CONTENT_TYPE_RE.test(contentType)) return 'stylesheet';
  if (IMAGE_CONTENT_TYPE_RE.test(contentType)) return 'image';
  if (FONT_CONTENT_TYPE_RE.test(contentType) || FONT_FALLBACK_CONTENT_TYPE_RE.test(contentType)) {
    return 'font';
  }
  if (MEDIA_CONTENT_TYPE_RE.test(contentType)) return 'media';
  if (DOCUMENT_CONTENT_TYPE_RE.test(contentType)) return 'document';
  return null;
}

export function inferResourceTypeFromUrl(url: string): string | null {
  if (SCRIPT_FILE_URL_RE.test(url)) return 'script';
  if (STYLESHEET_FILE_URL_RE.test(url)) return 'stylesheet';
  if (IMAGE_FILE_URL_RE.test(url)) return 'image';
  if (FONT_FILE_URL_RE.test(url)) return 'font';
  if (MEDIA_FILE_URL_RE.test(url)) return 'media';
  if (DOCUMENT_FILE_URL_RE.test(url)) return 'document';
  return null;
}

export function isPotentialJsonpScriptUrl(url: string): boolean {
  if (isJsonpRequest(url)) return true;
  return inferResourceTypeFromUrl(url) === null && !isDevServerScript(url);
}

export function normalizeNonProtocolResourceType(
  rawType: string,
  url: string,
  responseHeaders: Array<{ name: string; value: string }> | undefined,
): string {
  if (rawType === 'script') {
    if (isJsonpRequest(url)) return 'jsonp';
    const contentType = getHeaderValueLower(responseHeaders, 'content-type');
    if (SCRIPT_CONTENT_TYPE_RE.test(contentType) && isPotentialJsonpScriptUrl(url)) {
      return 'jsonp';
    }
  }

  if (rawType !== 'xhr' && rawType !== 'fetch') return rawType;

  const contentType = getHeaderValueLower(responseHeaders, 'content-type');
  const inferredByContentType = inferResourceTypeFromContentType(contentType);

  if (inferredByContentType === 'script' && isPotentialJsonpScriptUrl(url)) {
    return 'jsonp';
  }

  if (inferredByContentType) return inferredByContentType;

  const inferredByUrl = inferResourceTypeFromUrl(url);
  if (inferredByUrl) return inferredByUrl;

  return rawType;
}

export function isJsonpResponse(content: string): boolean {
  if (typeof content !== 'string') return false;
  const trimmed = content.trim();
  if (STANDARD_JSONP_RE.test(trimmed)) return true;
  if (TRY_CATCH_JSONP_RE.test(trimmed)) return true;
  return VAR_ASSIGN_JSONP_DETECT_RE.test(trimmed) && VAR_ASSIGN_JSONP_CALL_RE.test(trimmed);
}

/** Decodes JSON or a JSONP wrapper; other response text remains unchanged. */
export function parseJsonResponseText(content: string): unknown {
  if (typeof content !== 'string') return content;

  const direct = tryParseJsonStrict(content);
  if (direct.ok) return direct.value;

  const trimmed = content.trim();

  const standardMatch = trimmed.match(STANDARD_JSONP_RE);
  if (standardMatch) {
    const parsed = tryParseJsonStrict(standardMatch[1]);
    if (parsed.ok) return parsed.value;
  }

  const tryCatchMatch = trimmed.match(TRY_CATCH_JSONP_RE);
  if (tryCatchMatch) {
    const parsed = tryParseJsonStrict(tryCatchMatch[1]);
    if (parsed.ok) return parsed.value;
  }

  if (VAR_ASSIGN_JSONP_DETECT_RE.test(trimmed) && VAR_ASSIGN_JSONP_CALL_RE.test(trimmed)) {
    const varMatch = trimmed.match(VAR_ASSIGN_JSONP_EXTRACT_RE);
    if (varMatch) {
      const parsed = tryParseJsonStrict(varMatch[2]);
      if (parsed.ok) return parsed.value;
    }
  }

  return content;
}

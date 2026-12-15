/**
 * Payload file reference resolution (`@` prefix, top-level fields only)
 *
 * If a **top-level field** of the payload is a string starting with `@`, the rest is
 * treated as a file path and replaced with the file's content before sending:
 * - Parsed as JSON by default; if parsing fails, injected as raw text (scripts / HTML / plain-text bodies).
 * - **If the file is missing or unreadable, the string is kept as-is** (no error), so
 *   ordinary values like `@xxx` that are not file paths are left untouched.
 *
 * Purpose: keep large fields (mock response bodies, send_request body, page_eval script, etc.)
 * in local files; callers pass only `"@/abs/path"` instead of stuffing the content into context.
 *
 * Resolution runs in the client `invoke`; remote Provider discovery parameters are taken literally.
 * Paths resolve against the process cwd, so absolute paths are recommended.
 * Only top-level fields are resolved; nesting is not recursed.
 */

import fs from 'node:fs';

const FILE_REF_PREFIX = '@';

function resolveValue(value: unknown): unknown {
  if (typeof value !== 'string' || !value.startsWith(FILE_REF_PREFIX)) return value;
  const filePath = value.slice(FILE_REF_PREFIX.length);
  if (!filePath) return value;

  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    // Missing or unreadable file: keep the string as-is
    return value;
  }
  try {
    return JSON.parse(content);
  } catch {
    // Non-JSON files are injected as raw text
    return content;
  }
}

/**
 * Resolve `@<path>` file references in top-level payload fields. Returns a new object; input is not mutated.
 * Non-object input is returned unchanged.
 */
export function resolveFileRefs(data: Record<string, any>): Record<string, any> {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return data;
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    out[key] = resolveValue(value);
  }
  return out;
}

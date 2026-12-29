import { preprocessData } from '../../../shared/dataPreprocessor';
import { tryParseJsonString } from './stringFormats';

export type DiffStatus = 'unchanged' | 'added' | 'removed' | 'modified';

export interface DiffStats {
  added: number;
  removed: number;
  modified: number;
  unchanged: number;
}

export interface JsonDiffNode {
  key?: string;
  path: string;
  status: DiffStatus;
  kind: 'object' | 'array' | 'primitive';
  before?: unknown;
  after?: unknown;
  /** Format id when a string value was unwrapped into a structured object/array for diffing. */
  nestedFormat?: string;
  children?: JsonDiffNode[];
  stats: DiffStats;
}

export interface JsonDiffOptions {
  /** Automatically unwrap nested JSON strings, URLs, and query strings for structural diffing. */
  parseNestedStrings?: boolean;
  /** Max recursion depth before falling back to direct equality comparison. */
  maxDepth?: number;
}

const DEFAULT_MAX_DEPTH = 32;
const MAX_ID_ALIGN_LENGTH = 500;

function emptyStats(): DiffStats {
  return { added: 0, removed: 0, modified: 0, unchanged: 0 };
}

function addStats(target: DiffStats, delta: DiffStats): void {
  target.added += delta.added;
  target.removed += delta.removed;
  target.modified += delta.modified;
  target.unchanged += delta.unchanged;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStructured(value: unknown): value is Record<string, unknown> | unknown[] {
  return typeof value === 'object' && value !== null;
}

function unwrapJsonQuotedString(text: string): string {
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed === 'string') return parsed;
  } catch {
    // Keep original text when it is not a JSON-quoted string literal.
  }
  return text;
}

/**
 * Normalize a top-level raw input (JSON, URL, query string, JSON-encoded string, etc.)
 * into a structured value using Mearl's existing string format and preprocessor pipeline.
 */
export function normalizeDiffInput(raw: unknown): { value: unknown; formatId?: string } {
  if (typeof raw !== 'string') {
    return { value: raw };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: '' };
  }

  const unwrapped = unwrapJsonQuotedString(trimmed);
  const direct = tryParseJsonString(unwrapped);
  if (direct.format && direct.parsed !== undefined) {
    return { value: direct.parsed, formatId: direct.format.id };
  }

  const preprocessed = preprocessData(unwrapped);
  if (isStructured(preprocessed)) {
    return { value: preprocessed };
  }

  return { value: unwrapped };
}

function tryUnwrapNestedString(
  value: unknown,
): { parsed: Record<string, unknown> | unknown[]; formatId: string } | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < 2) return null;
  const result = tryParseJsonString(trimmed);
  if (result.format && isStructured(result.parsed)) {
    return { parsed: result.parsed, formatId: result.format.id };
  }
  return null;
}

function childPath(parentPath: string, key: string, isArrayIndex: boolean): string {
  if (isArrayIndex) return `${parentPath}[${key}]`;
  return `${parentPath}.${key}`;
}

function buildAddedOrRemovedNode(
  value: unknown,
  status: 'added' | 'removed',
  path: string,
  key: string | undefined,
  options: Required<JsonDiffOptions>,
  depth: number,
): JsonDiffNode {
  const before = status === 'removed' ? value : undefined;
  const after = status === 'added' ? value : undefined;

  if (options.parseNestedStrings && depth < options.maxDepth) {
    const unwrapped = tryUnwrapNestedString(value);
    if (unwrapped) {
      const node = buildAddedOrRemovedNode(unwrapped.parsed, status, path, key, options, depth + 1);
      return {
        ...node,
        nestedFormat: unwrapped.formatId,
      };
    }
  }

  if (Array.isArray(value) && depth < options.maxDepth) {
    const stats = emptyStats();
    const children = value.map((item, index) => {
      const childKey = String(index);
      const child = buildAddedOrRemovedNode(
        item,
        status,
        childPath(path, childKey, true),
        childKey,
        options,
        depth + 1,
      );
      addStats(stats, child.stats);
      return child;
    });
    if (children.length === 0) {
      stats[status] = 1;
    }
    return {
      key,
      path,
      status,
      kind: 'array',
      before,
      after,
      children,
      stats,
    };
  }

  if (isPlainObject(value) && depth < options.maxDepth) {
    const stats = emptyStats();
    const keys = Object.keys(value);
    const children = keys.map(childKey => {
      const child = buildAddedOrRemovedNode(
        value[childKey],
        status,
        childPath(path, childKey, false),
        childKey,
        options,
        depth + 1,
      );
      addStats(stats, child.stats);
      return child;
    });
    if (children.length === 0) {
      stats[status] = 1;
    }
    return {
      key,
      path,
      status,
      kind: 'object',
      before,
      after,
      children,
      stats,
    };
  }

  const stats = emptyStats();
  stats[status] = 1;
  return {
    key,
    path,
    status,
    kind: 'primitive',
    before,
    after,
    stats,
  };
}

function detectUniqueIdKey(items: unknown[]): 'id' | 'key' | null {
  if (items.length === 0 || items.length > MAX_ID_ALIGN_LENGTH) return null;
  for (const candidate of ['id', 'key'] as const) {
    const seen = new Set<string>();
    let valid = true;
    for (const item of items) {
      if (!isPlainObject(item)) {
        valid = false;
        break;
      }
      const rawId = item[candidate];
      if (typeof rawId !== 'string' && typeof rawId !== 'number') {
        valid = false;
        break;
      }
      const serialized = String(rawId);
      if (seen.has(serialized)) {
        valid = false;
        break;
      }
      seen.add(serialized);
    }
    if (valid) return candidate;
  }
  return null;
}

function diffArrays(
  before: unknown[],
  after: unknown[],
  path: string,
  key: string | undefined,
  options: Required<JsonDiffOptions>,
  depth: number,
): JsonDiffNode {
  const stats = emptyStats();
  const children: JsonDiffNode[] = [];

  const beforeIdKey = detectUniqueIdKey(before);
  const afterIdKey = beforeIdKey ? detectUniqueIdKey(after) : null;

  if (beforeIdKey && afterIdKey === beforeIdKey) {
    const idKey = beforeIdKey;
    const afterById = new Map<string, { item: unknown; index: number }>();
    after.forEach((item, index) => {
      const id = String((item as Record<string, unknown>)[idKey]);
      afterById.set(id, { item, index });
    });

    const matchedIds = new Set<string>();
    before.forEach((item, index) => {
      const id = String((item as Record<string, unknown>)[idKey]);
      const match = afterById.get(id);
      const label = `${index} (${idKey}=${id})`;
      if (match) {
        matchedIds.add(id);
        const child = diffValues(
          item,
          match.item,
          childPath(path, `${idKey}=${id}`, true),
          label,
          options,
          depth + 1,
        );
        addStats(stats, child.stats);
        children.push(child);
      } else {
        const child = buildAddedOrRemovedNode(
          item,
          'removed',
          childPath(path, `${idKey}=${id}`, true),
          label,
          options,
          depth + 1,
        );
        addStats(stats, child.stats);
        children.push(child);
      }
    });

    after.forEach((item, index) => {
      const id = String((item as Record<string, unknown>)[idKey]);
      if (matchedIds.has(id)) return;
      const label = `${index} (${idKey}=${id})`;
      const child = buildAddedOrRemovedNode(
        item,
        'added',
        childPath(path, `${idKey}=${id}`, true),
        label,
        options,
        depth + 1,
      );
      addStats(stats, child.stats);
      children.push(child);
    });
  } else {
    const maxLen = Math.max(before.length, after.length);
    for (let i = 0; i < maxLen; i += 1) {
      const childKey = String(i);
      const itemPath = childPath(path, childKey, true);
      if (i >= before.length) {
        const child = buildAddedOrRemovedNode(
          after[i],
          'added',
          itemPath,
          childKey,
          options,
          depth + 1,
        );
        addStats(stats, child.stats);
        children.push(child);
      } else if (i >= after.length) {
        const child = buildAddedOrRemovedNode(
          before[i],
          'removed',
          itemPath,
          childKey,
          options,
          depth + 1,
        );
        addStats(stats, child.stats);
        children.push(child);
      } else {
        const child = diffValues(before[i], after[i], itemPath, childKey, options, depth + 1);
        addStats(stats, child.stats);
        children.push(child);
      }
    }
  }

  const hasChanges = stats.added > 0 || stats.removed > 0 || stats.modified > 0;
  if (children.length === 0) {
    stats.unchanged = 1;
  }

  return {
    key,
    path,
    status: hasChanges ? 'modified' : 'unchanged',
    kind: 'array',
    before,
    after,
    children,
    stats,
  };
}

function diffObjects(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: string,
  key: string | undefined,
  options: Required<JsonDiffOptions>,
  depth: number,
): JsonDiffNode {
  const stats = emptyStats();
  const children: JsonDiffNode[] = [];
  const beforeKeys = Object.keys(before);
  const afterKeys = Object.keys(after);
  const seen = new Set<string>();

  for (const k of beforeKeys) {
    seen.add(k);
    const propPath = childPath(path, k, false);
    if (Object.prototype.hasOwnProperty.call(after, k)) {
      const child = diffValues(before[k], after[k], propPath, k, options, depth + 1);
      addStats(stats, child.stats);
      children.push(child);
    } else {
      const child = buildAddedOrRemovedNode(before[k], 'removed', propPath, k, options, depth + 1);
      addStats(stats, child.stats);
      children.push(child);
    }
  }

  for (const k of afterKeys) {
    if (seen.has(k)) continue;
    const propPath = childPath(path, k, false);
    const child = buildAddedOrRemovedNode(after[k], 'added', propPath, k, options, depth + 1);
    addStats(stats, child.stats);
    children.push(child);
  }

  const hasChanges = stats.added > 0 || stats.removed > 0 || stats.modified > 0;
  if (children.length === 0) {
    stats.unchanged = 1;
  }

  return {
    key,
    path,
    status: hasChanges ? 'modified' : 'unchanged',
    kind: 'object',
    before,
    after,
    children,
    stats,
  };
}

function deepEqualsAtLimit(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => deepEqualsAtLimit(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      k => Object.prototype.hasOwnProperty.call(b, k) && deepEqualsAtLimit(a[k], b[k]),
    );
  }
  return false;
}

function diffValues(
  before: unknown,
  after: unknown,
  path: string,
  key: string | undefined,
  options: Required<JsonDiffOptions>,
  depth: number,
): JsonDiffNode {
  if (!isStructured(before) && !isStructured(after) && Object.is(before, after)) {
    const stats = emptyStats();
    stats.unchanged = 1;
    return {
      key,
      path,
      status: 'unchanged',
      kind: 'primitive',
      before,
      after,
      stats,
    };
  }

  if (depth < options.maxDepth) {
    if (Array.isArray(before) && Array.isArray(after)) {
      return diffArrays(before, after, path, key, options, depth);
    }
    if (isPlainObject(before) && isPlainObject(after)) {
      return diffObjects(before, after, path, key, options, depth);
    }

    if (options.parseNestedStrings && typeof before === 'string' && typeof after === 'string') {
      const parsedBefore = tryUnwrapNestedString(before);
      const parsedAfter = tryUnwrapNestedString(after);
      if (parsedBefore && parsedAfter) {
        const nestedNode = diffValues(
          parsedBefore.parsed,
          parsedAfter.parsed,
          path,
          key,
          options,
          depth + 1,
        );
        return {
          ...nestedNode,
          nestedFormat: parsedAfter.formatId || parsedBefore.formatId,
        };
      }
    }
  } else if (deepEqualsAtLimit(before, after)) {
    const stats = emptyStats();
    stats.unchanged = 1;
    return {
      key,
      path,
      status: 'unchanged',
      kind: Array.isArray(before) ? 'array' : isPlainObject(before) ? 'object' : 'primitive',
      before,
      after,
      stats,
    };
  }

  const stats = emptyStats();
  stats.modified = 1;
  return {
    key,
    path,
    status: 'modified',
    kind: 'primitive',
    before,
    after,
    stats,
  };
}

/**
 * Compute a structural diff tree between two raw inputs (JSON strings, URLs, query strings, or JS values).
 */
export function computeJsonDiff(
  beforeRaw: unknown,
  afterRaw: unknown,
  options: JsonDiffOptions = {},
): JsonDiffNode {
  const resolvedOptions: Required<JsonDiffOptions> = {
    parseNestedStrings: options.parseNestedStrings ?? true,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
  };

  const beforeNormalized = normalizeDiffInput(beforeRaw);
  const afterNormalized = normalizeDiffInput(afterRaw);

  const root = diffValues(
    beforeNormalized.value,
    afterNormalized.value,
    '$',
    undefined,
    resolvedOptions,
    0,
  );

  if (
    !root.nestedFormat &&
    afterNormalized.formatId &&
    afterNormalized.formatId !== 'json' &&
    afterNormalized.formatId === beforeNormalized.formatId
  ) {
    return { ...root, nestedFormat: afterNormalized.formatId };
  }

  return root;
}

export function hasDiffChanges(node: JsonDiffNode): boolean {
  return node.stats.added > 0 || node.stats.removed > 0 || node.stats.modified > 0;
}

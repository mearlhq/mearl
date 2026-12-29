import type { JsonObject, JsonValue } from './types.js';

export class PresetError extends Error {
  constructor(
    readonly code: 'PRESET_INVALID' | 'PRESET_CYCLE' | 'PRESET_INCOMPATIBLE' | 'PRESET_DEPENDENCY',
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'PresetError';
  }
}

const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);

function invalid(path: string, reason: string): never {
  throw new PresetError('PRESET_INVALID', `${path}: ${reason}`);
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function object(value: unknown, path: string): asserts value is Record<string, unknown> {
  if (!isJsonObject(value)) invalid(path, 'expected a plain object');
  for (const key of Object.keys(value)) if (unsafeKeys.has(key)) invalid(path, `unsafe key ${key}`);
}

export interface ValidatePresetOptions {
  /** Optional hook notified with the dotted path of any unknown field ignored during validation. */
  onUnknownField?: (path: string) => void;
}

function json(value: unknown, path: string, depth = 0): JsonValue {
  if (depth > 32) invalid(path, 'JSON nesting exceeds 32 levels');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value))
    return Array.from(value, (item, index) => json(item, `${path}[${index}]`, depth + 1));
  object(value, path);
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, json(item, `${path}.${key}`, depth + 1)]),
  );
}

/** Validates and clones JSON configuration without executing or evaluating it. */
export function clonePresetDefaults(value: unknown): JsonObject {
  object(value, 'defaults');
  return json(value, 'defaults') as JsonObject;
}

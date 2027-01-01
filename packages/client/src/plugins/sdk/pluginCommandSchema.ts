import { PluginError } from '../pluginRegistry.js';

export type PluginCommandArgType = 'string' | 'number' | 'integer' | 'boolean';

export interface PluginCommandArgSchema {
  type?: PluginCommandArgType;
  required?: boolean;
  default?: string | number | boolean;
  enum?: readonly (string | number | boolean)[];
  min?: number;
  max?: number;
  description?: string;
}

export interface PluginCommandSchema {
  args?: Record<string, PluginCommandArgSchema>;
  allowUnknown?: boolean;
}

export interface PluginCommandOptions extends PluginCommandSchema {
  description?: string;
  examples?: string[];
}

const ARG_TYPES = new Set<PluginCommandArgType>(['string', 'number', 'integer', 'boolean']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

export function normalizePluginCommandSchema(schema: unknown): PluginCommandSchema | undefined {
  if (schema === undefined) return undefined;
  if (!isPlainObject(schema)) {
    throw new Error('Command schema must be an object');
  }
  const normalized: PluginCommandSchema = {};
  if (schema.allowUnknown !== undefined) {
    if (typeof schema.allowUnknown !== 'boolean') {
      throw new Error('Command schema allowUnknown must be a boolean');
    }
    normalized.allowUnknown = schema.allowUnknown;
  }
  if (schema.args !== undefined) {
    if (!isPlainObject(schema.args)) {
      throw new Error('Command schema args must be an object');
    }
    const args: Record<string, PluginCommandArgSchema> = {};
    for (const [key, raw] of Object.entries(schema.args)) {
      if (!/^[a-zA-Z][\w]*$/.test(key)) {
        throw new Error(`Invalid schema argument name (use camelCase): ${key}`);
      }
      if (!isPlainObject(raw)) {
        throw new Error(`Schema for argument ${key} must be an object`);
      }
      const def: PluginCommandArgSchema = {};
      if (raw.type !== undefined) {
        if (typeof raw.type !== 'string' || !ARG_TYPES.has(raw.type as PluginCommandArgType)) {
          throw new Error(`Invalid schema type for ${key}: ${String(raw.type)}`);
        }
        def.type = raw.type as PluginCommandArgType;
      }
      if (raw.required !== undefined) {
        if (typeof raw.required !== 'boolean') {
          throw new Error(`Schema required for ${key} must be a boolean`);
        }
        def.required = raw.required;
      }
      if (raw.default !== undefined) {
        if (!isPrimitive(raw.default)) {
          throw new Error(`Schema default for ${key} must be a string, number or boolean`);
        }
        def.default = raw.default;
      }
      if (raw.enum !== undefined) {
        if (!Array.isArray(raw.enum) || raw.enum.length === 0 || !raw.enum.every(isPrimitive)) {
          throw new Error(`Schema enum for ${key} must be a non-empty array of primitives`);
        }
        def.enum = [...raw.enum];
      }
      if (raw.min !== undefined) {
        if (typeof raw.min !== 'number' || !Number.isFinite(raw.min)) {
          throw new Error(`Schema min for ${key} must be a finite number`);
        }
        def.min = raw.min;
      }
      if (raw.max !== undefined) {
        if (typeof raw.max !== 'number' || !Number.isFinite(raw.max)) {
          throw new Error(`Schema max for ${key} must be a finite number`);
        }
        def.max = raw.max;
      }
      if (def.min !== undefined && def.max !== undefined && def.min > def.max) {
        throw new Error(`Schema min cannot exceed max for ${key}`);
      }
      if (raw.description !== undefined) {
        if (typeof raw.description !== 'string') {
          throw new Error(`Schema description for ${key} must be a string`);
        }
        def.description = raw.description;
      }
      args[key] = def;
    }
    normalized.args = args;
  }
  return normalized;
}

function coerceValue(name: string, value: unknown, type: PluginCommandArgType): unknown {
  if (type === 'string') {
    if (typeof value !== 'string') {
      throw new PluginError('PLUGIN_INVALID_INPUT', `Argument ${name} must be a string`);
    }
    return value;
  }
  if (type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const lowered = value.trim().toLowerCase();
      if (lowered === 'true') return true;
      if (lowered === 'false') return false;
    }
    throw new PluginError('PLUGIN_INVALID_INPUT', `Argument ${name} must be a boolean`);
  }
  const label = type === 'integer' ? 'an integer' : `a ${type}`;
  // number or integer
  let parsed: number;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    parsed = Number(value);
  } else {
    throw new PluginError('PLUGIN_INVALID_INPUT', `Argument ${name} must be ${label}`);
  }
  if (!Number.isFinite(parsed)) {
    throw new PluginError('PLUGIN_INVALID_INPUT', `Argument ${name} must be ${label}`);
  }
  if (type === 'integer' && !Number.isInteger(parsed)) {
    throw new PluginError('PLUGIN_INVALID_INPUT', `Argument ${name} must be an integer`);
  }
  return parsed;
}

export function validateAndCoerceCommandInput(
  input: Record<string, unknown>,
  positionalNames: readonly string[],
  schema: PluginCommandSchema | undefined,
): Record<string, unknown> {
  if (!schema) return input;
  const declaredArgs = schema.args ?? {};
  const allowed = new Set<string>([...positionalNames, ...Object.keys(declaredArgs)]);
  if (schema.allowUnknown !== true) {
    for (const key of Object.keys(input)) {
      if (!allowed.has(key)) {
        throw new PluginError('PLUGIN_INVALID_INPUT', `Unknown argument: ${key}`);
      }
    }
  }
  const result: Record<string, unknown> = { ...input };
  for (const [key, def] of Object.entries(declaredArgs)) {
    let value = Object.hasOwn(result, key) ? result[key] : undefined;
    if (value === undefined && def.default !== undefined) {
      value = def.default;
      result[key] = value;
    }
    if (value === undefined) {
      if (def.required) {
        throw new PluginError('PLUGIN_INVALID_INPUT', `Missing required argument: ${key}`);
      }
      continue;
    }
    if (value === null || value === '') {
      if (def.required) {
        throw new PluginError('PLUGIN_INVALID_INPUT', `Missing required argument: ${key}`);
      }
      if (!def.type && !def.enum) {
        continue;
      }
    }
    if (def.type) {
      value = coerceValue(key, value, def.type);
      result[key] = value;
    }
    if (def.enum && !def.enum.includes(value as string | number | boolean)) {
      throw new PluginError(
        'PLUGIN_INVALID_INPUT',
        `Argument ${key} must be one of: ${def.enum.join(', ')}`,
      );
    }
    if (typeof value === 'number') {
      if (def.min !== undefined && value < def.min) {
        throw new PluginError('PLUGIN_INVALID_INPUT', `Argument ${key} must be >= ${def.min}`);
      }
      if (def.max !== undefined && value > def.max) {
        throw new PluginError('PLUGIN_INVALID_INPUT', `Argument ${key} must be <= ${def.max}`);
      }
    }
  }
  return result;
}

function toKebabCase(name: string): string {
  return name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
}

export function formatCommandSchemaHelp(
  positionalNames: readonly string[],
  schema: PluginCommandSchema | undefined,
): string[] {
  const args = schema?.args;
  if (!args || Object.keys(args).length === 0) return [];
  const positionals = new Set(positionalNames);
  const lines: string[] = [];
  for (const [key, def] of Object.entries(args)) {
    const label = positionals.has(key)
      ? key
      : def.type === 'boolean'
        ? `--${toKebabCase(key)}`
        : `--${toKebabCase(key)} <${def.type ?? 'value'}>`;
    const meta: string[] = [];
    if (def.required) meta.push('required');
    if (def.enum) meta.push(`choices: ${def.enum.join('|')}`);
    if (def.min !== undefined || def.max !== undefined) {
      const range = `${def.min ?? ''}..${def.max ?? ''}`;
      meta.push(`range: ${range}`);
    }
    if (def.default !== undefined) meta.push(`default: ${JSON.stringify(def.default)}`);
    const suffix = meta.length ? ` (${meta.join(', ')})` : '';
    const desc = def.description ? `  ${def.description}` : '';
    lines.push(`    ${label}${desc}${suffix}`);
  }
  return lines;
}

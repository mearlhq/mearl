import { assertPluginName } from '../pluginRegistry.js';

export const DEPENDENCY_PLUGIN_MANAGER = '@mearl/setup:dependency';

export interface PluginDependencyDeclaration {
  source: string;
  skill: string;
  version?: string;
}

export type PluginDependenciesDeclaration = Record<string, PluginDependencyDeclaration>;

const MAX_DEPENDENCIES = 32;
const MAX_SOURCE_LENGTH = 2048;
const MAX_VERSION_LENGTH = 128;
const SKILL_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateToken(value: unknown, field: string, maxLength: number): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim() !== value ||
    value.length > maxLength ||
    /[\0\r\n]/.test(value) ||
    value.startsWith('-')
  ) {
    throw new Error(`Invalid dependency ${field}`);
  }
  return value;
}

export function normalizePluginDependencies(
  value: unknown,
): PluginDependenciesDeclaration | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) throw new Error('Entry dependencies export must be an object');
  const entries = Object.entries(value);
  if (entries.length > MAX_DEPENDENCIES) {
    throw new Error(`Entry dependencies cannot declare more than ${MAX_DEPENDENCIES} plugins`);
  }
  const normalized: PluginDependenciesDeclaration = Object.create(null);
  for (const [name, raw] of entries) {
    assertPluginName(name);
    if (!isPlainObject(raw)) {
      throw new Error(`Invalid dependency declaration for ${name}`);
    }
    if (Object.keys(raw).some(key => !['source', 'skill', 'version'].includes(key))) {
      throw new Error(`Unexpected dependency field for ${name}`);
    }
    const source = validateToken(raw.source, `${name}.source`, MAX_SOURCE_LENGTH);
    if (typeof raw.skill !== 'string' || !SKILL_NAME_PATTERN.test(raw.skill)) {
      throw new Error(`Invalid dependency ${name}.skill`);
    }
    const version =
      raw.version !== undefined
        ? validateToken(raw.version, `${name}.version`, MAX_VERSION_LENGTH)
        : undefined;
    normalized[name] = {
      source,
      skill: raw.skill,
      ...(version ? { version } : {}),
    };
  }
  return Object.keys(normalized).length ? normalized : undefined;
}

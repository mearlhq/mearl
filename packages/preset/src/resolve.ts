import { clonePresetDefaults, isJsonObject, PresetError } from './manifest.js';
import type {
  BasePresetComponent,
  JsonObject,
  PresetComponentKind,
  PresetComponentSelection,
  ResolvedComponent,
} from './types.js';

const selectableComponentId = /^[a-z][a-z0-9-]{0,79}$/;
const unsafeComponentKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function isPresetComponentSelectable(
  entry: Pick<BasePresetComponent, 'enabled' | 'optional'>,
): boolean {
  return entry.enabled !== false || entry.optional === true;
}

export function isPresetComponentRequired(
  entry: Pick<BasePresetComponent, 'enabled' | 'optional'>,
): boolean {
  return entry.enabled !== false && entry.optional === false;
}

export function validateComponentSelection(value: unknown): PresetComponentSelection {
  if (!isJsonObject(value))
    throw new PresetError('PRESET_INVALID', 'components: expected a plain object');
  if (Object.keys(value).some(key => key !== 'skills' && key !== 'providers'))
    throw new PresetError('PRESET_INVALID', 'components: unexpected component kind');
  const result: PresetComponentSelection = {};
  for (const kind of ['skills', 'providers'] as const) {
    if (!(kind in value) || value[kind] === undefined) continue;
    const map = value[kind];
    if (!isJsonObject(map))
      throw new PresetError('PRESET_INVALID', `components.${kind}: expected a plain object`);
    const entries = Object.entries(map);
    if (entries.length > 256)
      throw new PresetError('PRESET_INVALID', `components.${kind}: exceeds 256 entries`);
    const normalized: Record<string, boolean> = {};
    for (const [id, enabled] of entries) {
      if (!selectableComponentId.test(id) || unsafeComponentKeys.has(id))
        throw new PresetError('PRESET_INVALID', `components.${kind}.${id}: invalid ID`);
      if (typeof enabled !== 'boolean')
        throw new PresetError('PRESET_INVALID', `components.${kind}.${id}: expected a boolean`);
      normalized[id] = enabled;
    }
    if (Object.keys(normalized).length) result[kind] = normalized;
  }
  return result;
}

export function readComponentSelection(overrides?: {
  components?: unknown;
}): PresetComponentSelection | undefined {
  if (!overrides || !isJsonObject(overrides.components)) return undefined;
  try {
    const selection = validateComponentSelection(overrides.components);
    return selection.skills || selection.providers ? selection : undefined;
  } catch {
    return undefined;
  }
}

export function isPresetComponentEnabled(
  kind: 'skills' | 'providers',
  id: string,
  entry: Pick<BasePresetComponent, 'enabled' | 'optional'>,
  overrides?: { components?: unknown },
): boolean {
  if (!isPresetComponentSelectable(entry)) return false;
  if (isPresetComponentRequired(entry)) return true;
  const selected = readComponentSelection(overrides)?.[kind];
  if (selected && Object.hasOwn(selected, id)) return selected[id];
  return entry.enabled !== false;
}

export function resolveEnabledPresetComponents<T extends ResolvedComponent>(
  kind: 'skills' | 'providers',
  entries: Record<string, T>,
  overrides?: { components?: unknown },
): Array<[string, T]> {
  if (kind === 'skills') {
    return Object.entries(entries).filter(([id, entry]) =>
      isPresetComponentEnabled('skills', id, entry, overrides),
    );
  }
  const result: Array<[string, T]> = [];
  const done = new Set<string>();
  const active = new Set<string>();
  const visit = (id: string) => {
    if (done.has(id) || active.has(id)) return;
    const entry = Object.hasOwn(entries, id) ? entries[id] : undefined;
    if (!entry || !isPresetComponentSelectable(entry)) return;
    active.add(id);
    for (const dependency of entry.dependsOn ?? []) visit(dependency);
    active.delete(id);
    done.add(id);
    result.push([id, entry]);
  };
  for (const [id, entry] of Object.entries(entries)) {
    if (isPresetComponentEnabled('providers', id, entry, overrides)) visit(id);
  }
  return result;
}

/** Objects merge recursively; arrays, scalars and explicit null replace the previous value. */
export function mergePresetDefaults(base: JsonObject, overrides: JsonObject): JsonObject {
  const result = clonePresetDefaults(base);
  for (const [key, value] of Object.entries(clonePresetDefaults(overrides))) {
    result[key] =
      isJsonObject(value) && isJsonObject(result[key])
        ? mergePresetDefaults(result[key] as JsonObject, value as JsonObject)
        : value;
  }
  return result;
}

export function sourceUrl(source: string, parent?: string): string {
  try {
    const url = parent ? new URL(source, parent) : new URL(source);
    if (!['https:', 'http:', 'file:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('unsupported source');
    }
    // URL fragments do not identify a different manifest for transport or cycle detection.
    url.hash = '';
    return url.href;
  } catch {
    throw new PresetError(
      'PRESET_INVALID',
      'Expected an absolute HTTP(S)/file source URL without embedded credentials',
    );
  }
}

/** Install sources retain the selected tool's repository, package and ref syntax. */
export function componentSource(kind: PresetComponentKind, source: string, parent: string): string {
  if (kind === 'packages') return sourceUrl(source, parent);
  if (source.length > 8192 || /^[\s-]/.test(source) || /[\0-\x1f\x7f]/.test(source))
    throw new PresetError('PRESET_INVALID', 'Invalid component install source');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) {
    try {
      if (new URL(source).password) throw new Error('embedded credentials');
    } catch {
      throw new PresetError('PRESET_INVALID', 'Invalid component install URL');
    }
  }
  if (/^(?:https?:|file:|\.{1,2}\/|\/)/i.test(source)) {
    try {
      const url = new URL(source, parent);
      if (url.username || url.password) throw new Error('embedded credentials');
      return url.href;
    } catch {
      throw new PresetError('PRESET_INVALID', 'Invalid component install URL');
    }
  }
  return source;
}

export function validateDependencies(
  kind: PresetComponentKind,
  entries: Record<
    string,
    { source?: string; enabled?: boolean; optional?: boolean; dependsOn?: string[] }
  >,
): void {
  const active = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string, allowOptional = false): void => {
    if (done.has(id)) return;
    if (active.has(id))
      throw new PresetError('PRESET_DEPENDENCY', `${kind}: dependency cycle at ${id}`);
    const entry = Object.hasOwn(entries, id) ? entries[id] : undefined;
    const available =
      entry && (entry.enabled !== false || (allowOptional && entry.optional === true));
    if (!available)
      throw new PresetError('PRESET_DEPENDENCY', `${kind}: missing or disabled dependency ${id}`);
    if (!entry.source)
      throw new PresetError('PRESET_INVALID', `${kind}.${id}: enabled component requires a source`);
    active.add(id);
    for (const dependency of entry.dependsOn ?? []) visit(dependency, allowOptional);
    active.delete(id);
    done.add(id);
  };
  for (const [id, entry] of Object.entries(entries)) {
    if (entry.enabled !== false) visit(id, false);
  }
  for (const [id, entry] of Object.entries(entries)) {
    if (entry.enabled === false && entry.optional === true) visit(id, true);
  }
}

import {
  BundleError,
  MAX_BROWSER_STORAGE_BYTES,
  MAX_BUNDLE_BYTES,
  bundleDigest,
} from './bundle.js';
import { clonePresetDefaults, isJsonObject } from './manifest.js';
import type { JsonObject } from './types.js';

export const MULTI_PROVIDER_CAPABILITY_HOOKS: ReadonlySet<string> = new Set([
  'tracking.request',
  'request.protocol',
  'browser.access.capability',
  'browser.access.resolve',
]);

export interface CapabilityBindingRef {
  module: string;
  handler: string;
}

export interface CapabilitySelection {
  schemaVersion: 1;
  modules: Record<string, { sha256: string; byteLength: number; config?: JsonObject }>;
  bindings: Record<string, CapabilityBindingRef>;
  multiBindings?: Record<string, CapabilityBindingRef[]>;
}
export interface CapabilitySnapshot extends CapabilitySelection {
  revision: string;
}
export interface CapabilityActivation extends CapabilitySnapshot {
  installationRevision?: string;
}
export const MAX_CAPABILITY_SELECTION_BYTES = 262_144;

const identifier = /^[a-z][a-z0-9-]{0,79}$/;
const hookName = /^[a-z][a-zA-Z0-9_.-]{0,127}$/;
const digest = /^[a-f0-9]{64}$/;
function invalid(message: string): never {
  throw new BundleError('BUNDLE_INVALID', message);
}
function fields(value: unknown, allowed: string[]): asserts value is JsonObject {
  if (!isJsonObject(value) || Object.keys(value).some(key => !allowed.includes(key)))
    invalid('Invalid Capability selection structure');
}

/** Explicit module configuration survives periods where a preset disables its module. */
export function validateCapabilityConfig(
  value: Record<string, JsonObject>,
): Record<string, JsonObject> {
  const configs = clonePresetDefaults(value);
  if (
    Object.keys(configs).length > 64 ||
    new TextEncoder().encode(JSON.stringify(configs)).byteLength > MAX_CAPABILITY_SELECTION_BYTES
  )
    throw new BundleError('BUNDLE_QUOTA', 'Capability module configuration exceeds its limit');
  for (const [id, config] of Object.entries(configs))
    if (!identifier.test(id) || !isJsonObject(config))
      invalid('Capability module configuration must map IDs to JSON objects');
  return configs as Record<string, JsonObject>;
}

/** Exact content and bindings are selected together; filesystem and code loading belong to hosts. */
export async function prepareCapabilitySnapshot(
  input: CapabilitySelection,
): Promise<CapabilitySnapshot> {
  const value = clonePresetDefaults(input);
  fields(value, ['schemaVersion', 'modules', 'bindings', 'multiBindings']);
  if (value.schemaVersion !== 1 || !isJsonObject(value.modules) || !isJsonObject(value.bindings))
    invalid('Invalid Capability selection');
  if (Object.keys(value.modules).length > 64 || Object.keys(value.bindings).length > 256)
    throw new BundleError('BUNDLE_QUOTA', 'Capability selection exceeds the entry limit');
  const modules: CapabilitySelection['modules'] = {};
  let total = 0;
  for (const id of Object.keys(value.modules).sort()) {
    if (!identifier.test(id)) invalid('Invalid Capability module ID');
    const entry = value.modules[id];
    fields(entry, ['sha256', 'byteLength', 'config']);
    if (
      typeof entry.sha256 !== 'string' ||
      !digest.test(entry.sha256) ||
      typeof entry.byteLength !== 'number' ||
      !Number.isSafeInteger(entry.byteLength) ||
      entry.byteLength <= 0 ||
      entry.byteLength > MAX_BUNDLE_BYTES
    )
      invalid('Invalid Capability module resource');
    if (entry.config !== undefined && !isJsonObject(entry.config))
      invalid('Capability module configuration must be a JSON object');
    total += entry.byteLength;
    if (total > MAX_BROWSER_STORAGE_BYTES)
      throw new BundleError('BUNDLE_QUOTA', 'Capability resources exceed 64 MiB');
    modules[id] = {
      sha256: entry.sha256,
      byteLength: entry.byteLength,
      ...(entry.config === undefined ? {} : { config: clonePresetDefaults(entry.config) }),
    };
  }
  const bindings: CapabilitySelection['bindings'] = {};
  for (const name of Object.keys(value.bindings).sort()) {
    if (!hookName.test(name)) invalid('Invalid Capability hook name');
    const binding = value.bindings[name];
    fields(binding, ['module', 'handler']);
    if (
      typeof binding.module !== 'string' ||
      !Object.hasOwn(modules, binding.module) ||
      typeof binding.handler !== 'string' ||
      !hookName.test(binding.handler)
    )
      invalid('Capability hook must bind a declared module handler');
    bindings[name] = { module: binding.module, handler: binding.handler };
  }
  let multiBindings: CapabilitySelection['multiBindings'];
  if (value.multiBindings !== undefined) {
    if (!isJsonObject(value.multiBindings) || Object.keys(value.multiBindings).length > 64)
      invalid('Invalid Capability multi-provider bindings');
    const normalized: Record<string, CapabilityBindingRef[]> = {};
    for (const name of Object.keys(value.multiBindings).sort()) {
      if (!MULTI_PROVIDER_CAPABILITY_HOOKS.has(name) || !Object.hasOwn(bindings, name))
        invalid('Invalid Capability multi-provider hook');
      const list = value.multiBindings[name];
      if (!Array.isArray(list) || list.length < 2 || list.length > 16)
        invalid('Invalid Capability multi-provider list');
      const seenModules = new Set<string>();
      normalized[name] = list.map(entry => {
        fields(entry, ['module', 'handler']);
        if (
          typeof entry.module !== 'string' ||
          !Object.hasOwn(modules, entry.module) ||
          seenModules.has(entry.module) ||
          typeof entry.handler !== 'string' ||
          !hookName.test(entry.handler)
        )
          invalid('Capability hook must bind a declared module handler');
        seenModules.add(entry.module);
        return { module: entry.module, handler: entry.handler };
      });
      if (
        normalized[name][0].module !== bindings[name].module ||
        normalized[name][0].handler !== bindings[name].handler
      )
        invalid('Capability multi-provider primary binding mismatch');
    }
    if (Object.keys(normalized).length) multiBindings = normalized;
  }
  const selection: CapabilitySelection = {
    schemaVersion: 1,
    modules,
    bindings,
    ...(multiBindings ? { multiBindings } : {}),
  };
  if (
    new TextEncoder().encode(JSON.stringify(selection)).byteLength + 80 >
    MAX_CAPABILITY_SELECTION_BYTES
  )
    throw new BundleError('BUNDLE_QUOTA', 'Capability selection metadata exceeds 256 KiB');
  return {
    ...selection,
    revision: await bundleDigest(new TextEncoder().encode(JSON.stringify(selection))),
  };
}

export async function verifyCapabilitySnapshot(
  input: CapabilitySnapshot,
): Promise<CapabilitySnapshot> {
  const value = clonePresetDefaults(input);
  fields(value, ['schemaVersion', 'modules', 'bindings', 'multiBindings', 'revision']);
  if (typeof value.revision !== 'string' || !digest.test(value.revision))
    invalid('Invalid Capability revision');
  const { revision, ...selection } = value;
  const prepared = await prepareCapabilitySnapshot(selection as unknown as CapabilitySelection);
  if (prepared.revision !== revision)
    throw new BundleError('BUNDLE_INTEGRITY', 'Capability selection revision does not match');
  return prepared;
}

/** The installer receipt and Node selection share one atomic filesystem pointer. */
export async function verifyCapabilityActivation(
  input: CapabilityActivation,
): Promise<CapabilityActivation> {
  const value = clonePresetDefaults(input);
  const { installationRevision, ...selection } = value;
  if (
    installationRevision !== undefined &&
    (typeof installationRevision !== 'string' || !digest.test(installationRevision))
  )
    invalid('Invalid capability installation revision');
  const snapshot = await verifyCapabilitySnapshot(selection as unknown as CapabilitySnapshot);
  return {
    ...snapshot,
    ...(installationRevision === undefined
      ? {}
      : { installationRevision: installationRevision as string }),
  };
}

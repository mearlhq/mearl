import {
  BundleError,
  MAX_BROWSER_STORAGE_BYTES,
  MAX_BUNDLE_BYTES,
  MAX_BUNDLE_MANIFEST_BYTES,
  MAX_PAGE_RUNTIME_BYTES,
  MAX_REQUEST_UI_BYTES,
  bundleDigest,
  bundleSourceUrl,
  type BundleLoader,
  type CapabilityRuntimeDeclaration,
  type PrepareBundleOptions,
} from './bundle.js';
import {
  MULTI_PROVIDER_CAPABILITY_HOOKS,
  prepareCapabilitySnapshot,
  validateCapabilityConfig,
  type CapabilityBindingRef,
  type CapabilitySelection,
  type CapabilitySnapshot,
} from './capabilitySnapshot.js';
import { validateServiceSettingKey } from './extensionContributions.js';
import { MAX_HEADER_WIDGETS_PER_BUNDLE } from './headerWidgets.js';
import { validateInstallationOrigin } from './installation.js';
import { clonePresetDefaults, isJsonObject } from './manifest.js';
import { browserUiHttpUrl, validateBrowserUiText, type BrowserUiText } from './requestUi.js';
import { mergePresetDefaults } from './resolve.js';
import { satisfies, valid, validRange } from './semverLite.js';
import { parseToolboxCatalogs, type ToolboxCatalogConfigs } from './toolboxCatalogs.js';
import type { BundleRevision, JsonObject, PresetRuntime } from './types.js';

export interface SettingDefinition {
  type: 'boolean' | 'enum';
  label: BrowserUiText;
  description?: BrowserUiText;
  default?: boolean | string;
  options?: Array<{ value: string; label: BrowserUiText }>;
}

export interface AuthEntryDefinition {
  url: string;
  title: BrowserUiText;
  size?: 'default' | 'fullscreen';
  allowFragment?: boolean;
}

export interface OperationDefinition {
  hook: string;
  settingRef?: string;
}

export interface BundleRuntimesV2 {
  browser?: Record<string, CapabilityRuntimeDeclaration>;
  node?: Record<string, CapabilityRuntimeDeclaration>;
  page?: Record<string, string>;
}

export interface BundleUiContributionsV2 {
  views?: Record<string, string>;
  headerWidgets?: string[];
  controls?: string[];
  request?: string;
}

export interface BundleContributionsV2 {
  runtimes?: BundleRuntimesV2;
  settings?: Record<string, SettingDefinition>;
  auth?: Record<string, AuthEntryDefinition>;
  operations?: Record<string, OperationDefinition>;
  controllers?: Record<string, string>;
  ui?: BundleUiContributionsV2;
  appProfiles?: string[];
  toolCatalogs?: ToolboxCatalogConfigs;
  rulePresets?: string;
  queryPresets?: string;
}

export interface BundleManifestV2 {
  schemaVersion: 2;
  id: string;
  version: string;
  requires?: { mearlApi: string };
  permissions?: { origins?: string[] };
  defaults?: JsonObject;
  resources: Record<string, { sha256: string; byteLength: number }>;
  contributions?: BundleContributionsV2;
}

export interface PreparedBundleV2 {
  source: string;
  revision: BundleRevision;
  manifest: BundleManifestV2;
  resources: Record<string, Uint8Array>;
}

const unsafeIds = new Set(['__proto__', 'constructor', 'prototype']);
const identifierPattern = /^[a-z][a-z0-9-]{0,79}$/;
const symbolPattern = /^[a-z][a-zA-Z0-9_.-]{0,95}$/;
const hookPattern = /^[a-z][a-zA-Z0-9_.-]{0,127}$/;
const slotPattern = /^[a-z][a-zA-Z0-9_.-]{0,79}$/;
const digestPattern = /^[a-f0-9]{64}$/;

function invalid(message: string): never {
  throw new BundleError('BUNDLE_INVALID', message);
}

function fields(
  value: unknown,
  location: string,
  names: string[],
): asserts value is Record<string, unknown> {
  if (!isJsonObject(value)) invalid(`Expected an object at ${location}`);
  for (const key of Object.keys(value)) {
    if (!names.includes(key))
      invalid(`Unknown manifest field ${JSON.stringify(`${location}.${key.slice(0, 80)}`)}`);
  }
}

function validateResourcePath(value: string): void {
  if (
    !/^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,255}$/.test(value) ||
    value.split('/').some(segment => !segment || segment === '.' || segment === '..')
  ) {
    invalid('Resource paths must stay inside the bundle directory');
  }
}

function requireDeclaredResource(
  resources: BundleManifestV2['resources'],
  value: unknown,
  maxBytes: number,
  label: string,
): string {
  if (typeof value !== 'string' || !Object.hasOwn(resources, value))
    invalid(`${label} must reference a declared resource`);
  if (resources[value].byteLength > maxBytes)
    throw new BundleError('BUNDLE_QUOTA', `${label} exceeds ${maxBytes} bytes`);
  return value;
}

function validateSettings(value: unknown): Record<string, SettingDefinition> {
  if (!isJsonObject(value)) invalid('Expected a settings map');
  const entries = Object.entries(value);
  if (entries.length > 32)
    throw new BundleError('BUNDLE_QUOTA', 'Bundle settings exceed 32 entries');
  const result: Record<string, SettingDefinition> = {};
  for (const [key, raw] of entries) {
    validateServiceSettingKey(key, 'Invalid setting key');
    fields(raw, `contributions.settings.${key}`, [
      'type',
      'label',
      'description',
      'default',
      'options',
    ]);
    if (raw.type !== 'boolean' && raw.type !== 'enum') invalid(`Invalid setting type for ${key}`);
    validateBrowserUiText(raw.label);
    if (raw.description !== undefined) validateBrowserUiText(raw.description);
    if (raw.type === 'boolean') {
      if (raw.options !== undefined) invalid(`Boolean setting ${key} cannot declare options`);
      if (raw.default !== undefined && typeof raw.default !== 'boolean')
        invalid(`Boolean setting ${key} requires a boolean default`);
    } else {
      if (!Array.isArray(raw.options) || raw.options.length < 2 || raw.options.length > 16)
        invalid(`Enum setting ${key} requires 2–16 options`);
      const values = new Set<string>();
      for (const option of raw.options) {
        fields(option, `contributions.settings.${key}.options`, ['value', 'label']);
        if (typeof option.value !== 'string' || !slotPattern.test(option.value))
          invalid(`Invalid enum option value for ${key}`);
        if (values.has(option.value)) invalid(`Duplicate enum option value for ${key}`);
        values.add(option.value);
        validateBrowserUiText(option.label);
      }
      if (
        raw.default !== undefined &&
        (typeof raw.default !== 'string' || !values.has(raw.default))
      )
        invalid(`Enum setting ${key} default must match a declared option`);
    }
    result[key] = raw as unknown as SettingDefinition;
  }
  return result;
}

function validateAuthEntries(value: unknown): Record<string, AuthEntryDefinition> {
  if (!isJsonObject(value)) invalid('Expected an auth map');
  const entries = Object.entries(value);
  if (entries.length > 32) throw new BundleError('BUNDLE_QUOTA', 'Bundle auth entries exceed 32');
  const result: Record<string, AuthEntryDefinition> = {};
  for (const [id, raw] of entries) {
    if (!symbolPattern.test(id)) invalid(`Invalid auth entry ID: ${id}`);
    fields(raw, `contributions.auth.${id}`, ['url', 'title', 'size', 'allowFragment']);
    if (raw.allowFragment !== undefined && typeof raw.allowFragment !== 'boolean')
      invalid(`Invalid allowFragment for auth.${id}`);
    if (raw.size !== undefined && raw.size !== 'default' && raw.size !== 'fullscreen')
      invalid(`Invalid modal size for auth.${id}`);
    raw.url = browserUiHttpUrl(raw.url, { allowFragment: raw.allowFragment === true });
    validateBrowserUiText(raw.title);
    result[id] = raw as unknown as AuthEntryDefinition;
  }
  return result;
}

function validateOperations(
  value: unknown,
  settings: Record<string, SettingDefinition>,
): Record<string, OperationDefinition> {
  if (!isJsonObject(value)) invalid('Expected an operations map');
  const entries = Object.entries(value);
  if (entries.length > 64)
    throw new BundleError('BUNDLE_QUOTA', 'Bundle operations exceed 64 entries');
  const result: Record<string, OperationDefinition> = {};
  for (const [name, raw] of entries) {
    if (!symbolPattern.test(name)) invalid(`Invalid operation name: ${name}`);
    fields(raw, `contributions.operations.${name}`, ['hook', 'settingRef']);
    if (typeof raw.hook !== 'string' || !hookPattern.test(raw.hook))
      invalid(`Invalid hook for operation ${name}`);
    if (raw.settingRef !== undefined) {
      if (typeof raw.settingRef !== 'string' || !Object.hasOwn(settings, raw.settingRef))
        invalid(`Operation ${name} must reference a declared setting`);
    }
    result[name] = raw as unknown as OperationDefinition;
  }
  return result;
}

function validateRuntimeDeclarations(
  value: unknown,
  resources: BundleManifestV2['resources'],
  label: 'Browser' | 'Node',
): Record<string, CapabilityRuntimeDeclaration> {
  if (!isJsonObject(value) || Object.keys(value).length > 16)
    invalid(`Invalid ${label} runtime declarations`);
  const result: Record<string, CapabilityRuntimeDeclaration> = {};
  for (const [host, declaration] of Object.entries(value)) {
    if (!identifierPattern.test(host)) invalid(`Invalid ${label} runtime host`);
    fields(declaration, `contributions.runtimes.${label.toLowerCase()}.${host}`, [
      'entry',
      'bindings',
    ]);
    if (
      typeof declaration.entry !== 'string' ||
      !Object.hasOwn(resources, declaration.entry) ||
      !declaration.entry.endsWith('.cjs')
    )
      invalid(`${label} runtime entry must reference a declared CommonJS resource`);
    if (
      !isJsonObject(declaration.bindings) ||
      Object.keys(declaration.bindings).length > 256 ||
      Object.entries(declaration.bindings).some(
        ([hook, handler]) =>
          !hookPattern.test(hook) || typeof handler !== 'string' || !hookPattern.test(handler),
      )
    )
      invalid(`Invalid ${label} runtime bindings`);
    result[host] = declaration as unknown as CapabilityRuntimeDeclaration;
  }
  return result;
}

export function validateBundleManifestV2(
  value: unknown,
  mearlApiVersion: string,
): BundleManifestV2 {
  let json: Record<string, unknown>;
  try {
    json = clonePresetDefaults(value);
  } catch {
    invalid('Expected a JSON manifest');
  }
  fields(json, 'manifest', [
    'schemaVersion',
    'id',
    'version',
    'requires',
    'permissions',
    'defaults',
    'resources',
    'contributions',
  ]);
  if (json.defaults !== undefined) json.defaults = clonePresetDefaults(json.defaults);
  if (
    json.schemaVersion !== 2 ||
    typeof json.id !== 'string' ||
    !identifierPattern.test(json.id) ||
    unsafeIds.has(json.id)
  )
    invalid('Invalid bundle identity');
  if (typeof json.version !== 'string' || valid(json.version) !== json.version)
    invalid('Expected an exact bundle version');
  if (valid(mearlApiVersion) !== mearlApiVersion) invalid('Expected an exact host API version');
  if (json.requires !== undefined) {
    fields(json.requires, 'requires', ['mearlApi']);
    const requirement = json.requires.mearlApi;
    if (typeof requirement !== 'string' || !requirement.trim() || validRange(requirement) === null)
      invalid('Invalid host API requirement');
    if (!satisfies(mearlApiVersion, requirement))
      throw new BundleError('BUNDLE_INCOMPATIBLE', `Requires host API ${requirement}`);
  }
  if (json.permissions !== undefined) {
    fields(json.permissions, 'permissions', ['origins']);
    if (json.permissions.origins !== undefined) {
      if (!Array.isArray(json.permissions.origins) || json.permissions.origins.length > 64)
        invalid('Expected at most 64 permission origins');
      const origins: string[] = [];
      const seen = new Set<string>();
      for (const origin of json.permissions.origins) {
        let normalized: string;
        try {
          normalized = validateInstallationOrigin(origin);
        } catch {
          invalid('Bundle permission origin must be a valid HTTP(S) scope');
        }
        if (!seen.has(normalized)) {
          seen.add(normalized);
          origins.push(normalized);
        }
      }
      json.permissions = { origins };
    }
  }
  if (!isJsonObject(json.resources)) invalid('Expected a resource map');
  const resourceEntries = Object.entries(json.resources);
  if (!resourceEntries.length || resourceEntries.length > 64)
    invalid('A bundle requires 1–64 resources');
  let total = 0;
  for (const [name, resource] of resourceEntries) {
    validateResourcePath(name);
    fields(resource, `resources.${name}`, ['sha256', 'byteLength']);
    if (
      typeof resource.sha256 !== 'string' ||
      !digestPattern.test(resource.sha256) ||
      typeof resource.byteLength !== 'number' ||
      !Number.isSafeInteger(resource.byteLength) ||
      resource.byteLength < 0
    )
      invalid('Invalid resource metadata');
    total += resource.byteLength;
    if (total > MAX_BUNDLE_BYTES)
      throw new BundleError('BUNDLE_QUOTA', 'Bundle resources exceed 16 MiB');
  }
  const resources = json.resources as BundleManifestV2['resources'];

  if (json.contributions !== undefined) {
    fields(json.contributions, 'contributions', [
      'runtimes',
      'settings',
      'auth',
      'operations',
      'controllers',
      'ui',
      'appProfiles',
      'toolCatalogs',
      'rulePresets',
      'queryPresets',
    ]);
    const contributions = json.contributions;
    const settings =
      contributions.settings === undefined ? {} : validateSettings(contributions.settings);
    if (contributions.settings !== undefined) contributions.settings = settings;
    if (contributions.auth !== undefined)
      contributions.auth = validateAuthEntries(contributions.auth);
    if (contributions.operations !== undefined)
      contributions.operations = validateOperations(contributions.operations, settings);

    if (contributions.runtimes !== undefined) {
      fields(contributions.runtimes, 'contributions.runtimes', ['browser', 'node', 'page']);
      if (contributions.runtimes.browser !== undefined) {
        contributions.runtimes.browser = validateRuntimeDeclarations(
          contributions.runtimes.browser,
          resources,
          'Browser',
        );
      }
      if (contributions.runtimes.node !== undefined) {
        contributions.runtimes.node = validateRuntimeDeclarations(
          contributions.runtimes.node,
          resources,
          'Node',
        );
      }
      if (contributions.runtimes.page !== undefined) {
        const page = contributions.runtimes.page;
        if (
          !isJsonObject(page) ||
          Object.keys(page).length > 16 ||
          Object.entries(page).some(
            ([id, name]) => !identifierPattern.test(id) || typeof name !== 'string',
          )
        )
          invalid('Invalid page runtime declarations');
        for (const name of Object.values(page)) {
          requireDeclaredResource(resources, name, MAX_PAGE_RUNTIME_BYTES, 'Page runtime');
        }
      }
    }

    if (contributions.controllers !== undefined) {
      const controllers = contributions.controllers;
      if (
        !isJsonObject(controllers) ||
        Object.keys(controllers).length > 8 ||
        Object.keys(controllers).some(id => !slotPattern.test(id))
      )
        invalid('Invalid controller declarations');
      for (const resource of Object.values(controllers)) {
        requireDeclaredResource(resources, resource, MAX_REQUEST_UI_BYTES, 'Controller definition');
      }
    }

    if (contributions.ui !== undefined) {
      fields(contributions.ui, 'contributions.ui', [
        'views',
        'headerWidgets',
        'controls',
        'request',
      ]);
      const ui = contributions.ui;
      if (ui.views !== undefined) {
        if (
          !isJsonObject(ui.views) ||
          Object.keys(ui.views).length > 16 ||
          Object.keys(ui.views).some(slot => !slotPattern.test(slot) || slot === 'headerWidget')
        )
          invalid('Invalid UI view declarations');
        for (const resource of Object.values(ui.views)) {
          requireDeclaredResource(resources, resource, MAX_REQUEST_UI_BYTES, 'UI view definition');
        }
      }
      if (ui.headerWidgets !== undefined) {
        if (
          !Array.isArray(ui.headerWidgets) ||
          new Set(ui.headerWidgets).size !== ui.headerWidgets.length
        )
          invalid('Header widgets must reference distinct declared resources');
        if (ui.headerWidgets.length > MAX_HEADER_WIDGETS_PER_BUNDLE)
          throw new BundleError('BUNDLE_QUOTA', 'Bundle header widget count exceeds 4');
        for (const resource of ui.headerWidgets) {
          requireDeclaredResource(
            resources,
            resource,
            MAX_REQUEST_UI_BYTES,
            'Header widget definition',
          );
        }
      }
      if (ui.controls !== undefined) {
        if (
          !Array.isArray(ui.controls) ||
          ui.controls.length > 8 ||
          new Set(ui.controls).size !== ui.controls.length
        )
          invalid('UI controls must reference distinct declared resources');
        for (const resource of ui.controls) {
          requireDeclaredResource(
            resources,
            resource,
            MAX_REQUEST_UI_BYTES,
            'UI control definition',
          );
        }
      }
      if (ui.request !== undefined) {
        requireDeclaredResource(
          resources,
          ui.request,
          MAX_REQUEST_UI_BYTES,
          'Request UI contribution',
        );
      }
    }

    if (contributions.appProfiles !== undefined) {
      const profiles = contributions.appProfiles;
      if (
        !Array.isArray(profiles) ||
        profiles.some(name => typeof name !== 'string' || !Object.hasOwn(resources, name)) ||
        new Set(profiles).size !== profiles.length
      )
        invalid('App profiles must reference distinct declared resources');
    }
    if (contributions.toolCatalogs !== undefined) {
      try {
        contributions.toolCatalogs = parseToolboxCatalogs(contributions.toolCatalogs);
      } catch (error) {
        invalid(error instanceof Error ? error.message : 'Invalid tool catalogs');
      }
    }
    if (contributions.rulePresets !== undefined) {
      requireDeclaredResource(
        resources,
        contributions.rulePresets,
        MAX_REQUEST_UI_BYTES * 4,
        'Rule presets resource',
      );
    }
    if (contributions.queryPresets !== undefined) {
      requireDeclaredResource(
        resources,
        contributions.queryPresets,
        MAX_REQUEST_UI_BYTES * 4,
        'Query presets resource',
      );
    }
  }

  if (new TextEncoder().encode(JSON.stringify(json)).byteLength > MAX_BUNDLE_MANIFEST_BYTES)
    throw new BundleError('BUNDLE_QUOTA', 'Manifest exceeds 64 KiB');
  return json as unknown as BundleManifestV2;
}

async function manifestRevisionV2(
  source: string,
  manifest: BundleManifestV2,
): Promise<BundleRevision> {
  return bundleDigest(new TextEncoder().encode(JSON.stringify({ source, manifest })));
}

export function bundleTargetsV2(bundle: Pick<PreparedBundleV2, 'manifest'>): PresetRuntime[] {
  const contributions = bundle.manifest.contributions;
  const targets: PresetRuntime[] = [];
  if (
    contributions &&
    (Object.keys(contributions.runtimes?.browser ?? {}).length ||
      Object.keys(contributions.runtimes?.page ?? {}).length ||
      Object.keys(contributions.settings ?? {}).length ||
      Object.keys(contributions.auth ?? {}).length ||
      Object.keys(contributions.operations ?? {}).length ||
      Object.keys(contributions.controllers ?? {}).length ||
      Object.keys(contributions.ui?.views ?? {}).length ||
      contributions.ui?.headerWidgets?.length ||
      contributions.ui?.controls?.length ||
      contributions.ui?.request ||
      contributions.appProfiles?.length ||
      Object.keys(contributions.toolCatalogs ?? {}).length ||
      contributions.rulePresets ||
      contributions.queryPresets)
  ) {
    targets.push('browser');
  }
  if (Object.keys(contributions?.runtimes?.node ?? {}).length) {
    targets.push('node');
  }
  return targets.length ? targets : ['browser', 'node'];
}

export function readBundleJsonV2(bundle: PreparedBundleV2, name: string): unknown {
  if (!Object.hasOwn(bundle.resources, name)) invalid('Bundle resource is unavailable');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bundle.resources[name]));
  } catch {
    invalid('Expected a UTF-8 JSON resource');
  }
}

export function readBundleTextV2(bundle: PreparedBundleV2, name: string): string {
  if (!Object.hasOwn(bundle.resources, name)) invalid('Bundle resource is unavailable');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bundle.resources[name]);
  } catch {
    invalid('Expected a UTF-8 text resource');
  }
}

export async function loadBundleResourcesV2(
  source: string,
  manifest: BundleManifestV2,
  options: { load: BundleLoader; signal?: AbortSignal },
): Promise<PreparedBundleV2> {
  const resources: Record<string, Uint8Array> = {};
  for (const [name, expected] of Object.entries(manifest.resources)) {
    options.signal?.throwIfAborted();
    const resource = Uint8Array.from(
      await options.load(new URL(name, source).href, {
        maxBytes: expected.byteLength,
        signal: options.signal,
      }),
    );
    options.signal?.throwIfAborted();
    if (
      resource.byteLength !== expected.byteLength ||
      (await bundleDigest(resource)) !== expected.sha256
    ) {
      throw new BundleError('BUNDLE_INTEGRITY', `Resource integrity check failed: ${name}`);
    }
    resources[name] = resource;
  }
  options.signal?.throwIfAborted();
  return {
    source,
    manifest,
    revision: await manifestRevisionV2(source, manifest),
    resources,
  };
}

export async function prepareBundleV2(
  source: string,
  options: PrepareBundleOptions,
): Promise<PreparedBundleV2> {
  options.signal?.throwIfAborted();
  source = bundleSourceUrl(source);
  if (
    options.version !== undefined &&
    (!options.version.trim() || validRange(options.version) === null)
  )
    invalid('Invalid requested bundle version');
  const bytes = Uint8Array.from(
    await options.load(source, { maxBytes: MAX_BUNDLE_MANIFEST_BYTES, signal: options.signal }),
  );
  options.signal?.throwIfAborted();
  if (bytes.byteLength > MAX_BUNDLE_MANIFEST_BYTES)
    throw new BundleError('BUNDLE_QUOTA', 'Manifest exceeds 64 KiB');
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    invalid('Expected a UTF-8 JSON manifest');
  }
  const manifest = validateBundleManifestV2(value, options.mearlApiVersion);
  if (options.expectedId !== undefined && manifest.id !== options.expectedId)
    invalid('Bundle identity does not match the requested package');
  if (options.version && !satisfies(manifest.version, options.version))
    throw new BundleError(
      'BUNDLE_INCOMPATIBLE',
      'Bundle version does not satisfy the requested range',
    );
  return loadBundleResourcesV2(source, manifest, options);
}

export async function verifyBundleV2(
  bundle: PreparedBundleV2,
  mearlApiVersion: string,
): Promise<PreparedBundleV2> {
  const source = bundleSourceUrl(bundle.source);
  const manifest = validateBundleManifestV2(bundle.manifest, mearlApiVersion);
  const revision = bundle.revision;
  if (
    !bundle.resources ||
    typeof bundle.resources !== 'object' ||
    Array.isArray(bundle.resources) ||
    Object.keys(bundle.resources).length !== Object.keys(manifest.resources).length
  )
    invalid('Stored resource set does not match the manifest');
  const resources: Record<string, Uint8Array> = {};
  for (const [name, expected] of Object.entries(manifest.resources)) {
    const original = Object.hasOwn(bundle.resources, name) ? bundle.resources[name] : undefined;
    if (!(original instanceof Uint8Array))
      throw new BundleError('BUNDLE_INTEGRITY', 'Stored resource is not a byte buffer');
    const bytes = Uint8Array.from(original);
    if (bytes.byteLength !== expected.byteLength)
      throw new BundleError('BUNDLE_INTEGRITY', `Stored resource integrity check failed: ${name}`);
    resources[name] = bytes;
  }
  if ((await manifestRevisionV2(source, manifest)) !== revision)
    throw new BundleError('BUNDLE_INTEGRITY', 'Stored manifest revision does not match');
  for (const [name, expected] of Object.entries(manifest.resources)) {
    if ((await bundleDigest(resources[name])) !== expected.sha256)
      throw new BundleError('BUNDLE_INTEGRITY', `Stored resource integrity check failed: ${name}`);
  }
  return { source, manifest, revision, resources };
}

async function prepareRuntimeBundleSnapshotV2(
  bundles: PreparedBundleV2[],
  kind: 'node' | 'browser',
  host: string,
  mearlApiVersion: string,
  config: Record<string, JsonObject>,
): Promise<{ snapshot: CapabilitySnapshot; resources: Record<string, Uint8Array> }> {
  if (!identifierPattern.test(host)) invalid('Invalid capability runtime host');
  const configs = validateCapabilityConfig(config);
  const modules: CapabilitySelection['modules'] = {};
  const bindings: CapabilitySelection['bindings'] = {};
  const multiBindings: Record<string, CapabilityBindingRef[]> = {};
  const resources: Record<string, Uint8Array> = {};
  const pending: Array<{ id: string; bytes: Uint8Array; sha256: string }> = [];
  let total = 0;
  for (const bundle of bundles) {
    const manifest = validateBundleManifestV2(bundle.manifest, mearlApiVersion);
    const runtime = manifest.contributions?.runtimes?.[kind]?.[host];
    if (!runtime) continue;
    if (Object.hasOwn(modules, manifest.id)) invalid('Duplicate Capability module ID');
    const metadata = manifest.resources[runtime.entry];
    if (!Object.hasOwn(bundle.resources, runtime.entry))
      invalid('Capability module resource is missing');
    total += metadata.byteLength;
    if (pending.length >= 64 || total > MAX_BROWSER_STORAGE_BYTES)
      throw new BundleError('BUNDLE_QUOTA', 'Capability resources exceed the selection limit');
    const entryBytes = bundle.resources[runtime.entry];
    if (!(entryBytes instanceof Uint8Array))
      invalid('Capability module resource must be a byte buffer');
    pending.push({
      id: manifest.id,
      bytes: entryBytes,
      sha256: metadata.sha256,
    });
    if (entryBytes.byteLength !== metadata.byteLength)
      invalid('Capability module length does not match');
    const effectiveConfig = mergePresetDefaults(
      manifest.defaults ?? {},
      configs[manifest.id] ?? {},
    );
    modules[manifest.id] = {
      ...metadata,
      ...(Object.keys(effectiveConfig).length ? { config: effectiveConfig } : {}),
    };
    for (const [name, handler] of Object.entries(runtime.bindings)) {
      if (Object.hasOwn(bindings, name)) {
        if (kind !== 'node' || !MULTI_PROVIDER_CAPABILITY_HOOKS.has(name))
          invalid('Capability hook has multiple providers');
        multiBindings[name] ??= [bindings[name]];
        multiBindings[name].push({ module: manifest.id, handler });
      } else {
        bindings[name] = { module: manifest.id, handler };
      }
    }
  }
  const captured = pending.map(resource => ({
    ...resource,
    bytes: Uint8Array.from(resource.bytes),
  }));
  for (const resource of captured) {
    if ((await bundleDigest(resource.bytes)) !== resource.sha256)
      throw new BundleError(
        'BUNDLE_INTEGRITY',
        `Capability module digest does not match: ${resource.id}`,
      );
    resources[resource.sha256] = resource.bytes;
  }
  return {
    snapshot: await prepareCapabilitySnapshot({
      schemaVersion: 1,
      modules,
      bindings,
      ...(Object.keys(multiBindings).length ? { multiBindings } : {}),
    }),
    resources,
  };
}

export function prepareNodeBundleSnapshotV2(
  bundles: PreparedBundleV2[],
  host: string,
  mearlApiVersion: string,
  config: Record<string, JsonObject> = {},
) {
  return prepareRuntimeBundleSnapshotV2(bundles, 'node', host, mearlApiVersion, config);
}

export function prepareBrowserBundleSnapshotV2(
  bundles: PreparedBundleV2[],
  host: string,
  mearlApiVersion: string,
  config: Record<string, JsonObject> = {},
) {
  return prepareRuntimeBundleSnapshotV2(bundles, 'browser', host, mearlApiVersion, config);
}

export interface SelectedCapabilityPrimitivesV2 {
  settings: Record<string, SettingDefinition & { bundleId: string }>;
  auth: Record<string, AuthEntryDefinition & { bundleId: string }>;
  operations: Record<string, OperationDefinition & { bundleId: string; revision: BundleRevision }>;
  origins: string[];
}

/** Aggregates bundle-declared primitives and rejects cross-bundle identity conflicts. */
export function selectCapabilityPrimitivesV2(
  bundles: PreparedBundleV2[],
): SelectedCapabilityPrimitivesV2 {
  const settings: SelectedCapabilityPrimitivesV2['settings'] = {};
  const auth: SelectedCapabilityPrimitivesV2['auth'] = {};
  const operations: SelectedCapabilityPrimitivesV2['operations'] = {};
  const origins = new Set<string>();

  for (const bundle of bundles) {
    const contributions = bundle.manifest.contributions;
    for (const origin of bundle.manifest.permissions?.origins ?? []) {
      origins.add(origin);
    }
    if (!contributions) continue;
    const browserBindings = contributions.runtimes?.browser?.extension?.bindings ?? {};
    for (const [key, setting] of Object.entries(contributions.settings ?? {})) {
      if (Object.hasOwn(settings, key))
        throw new BundleError('BUNDLE_CONFLICT', `Multiple providers for setting: ${key}`);
      settings[key] = { ...setting, bundleId: bundle.manifest.id };
    }
    for (const [id, entry] of Object.entries(contributions.auth ?? {})) {
      if (Object.hasOwn(auth, id))
        throw new BundleError('BUNDLE_CONFLICT', `Multiple providers for auth entry: ${id}`);
      auth[id] = { ...entry, bundleId: bundle.manifest.id };
    }
    for (const [name, op] of Object.entries(contributions.operations ?? {})) {
      if (Object.hasOwn(operations, name))
        throw new BundleError('BUNDLE_CONFLICT', `Multiple providers for operation: ${name}`);
      if (!Object.hasOwn(browserBindings, op.hook))
        invalid(`Operation ${name} must bind a hook from its own browser runtime`);
      operations[name] = {
        ...op,
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
      };
    }
  }

  return { settings, auth, operations, origins: [...origins] };
}

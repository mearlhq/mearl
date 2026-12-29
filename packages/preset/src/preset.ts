import { validateCapabilityConfig } from './capabilitySnapshot.js';
import { validateInstallationOrigin } from './installation.js';
import { parseSetupManagement, type SetupManagement } from './management.js';
import {
  clonePresetDefaults,
  isJsonObject,
  PresetError,
  type ValidatePresetOptions,
} from './manifest.js';
import { browserUiHttpUrl, validateBrowserUiText, type BrowserUiText } from './requestUi.js';
import {
  componentSource,
  mergePresetDefaults,
  sourceUrl,
  validateComponentSelection,
  validateDependencies,
} from './resolve.js';
import { satisfies, valid, validRange } from './semverLite.js';
import { parseToolboxCatalogs, type ToolboxCatalogConfigs } from './toolboxCatalogs.js';
import type {
  JsonObject,
  PackageComponent,
  PresetComponentKind,
  PresetComponentSelection,
  PresetReference,
  ProviderComponent,
  ResolvePresetOptions,
  ResolvedPackageComponent,
  ResolvedProviderComponent,
  ResolvedSkillComponent,
  SkillComponent,
} from './types.js';

export interface PresetBindings {
  /** Maps short app IDs (e.g. "sample") to qualified bundle profiles ("profile-sample/h5"). */
  appProfiles?: Record<string, string>;
}

export interface PresetHostDefaults {
  simulation?: JsonObject;
  services?: Record<string, boolean>;
  toolCatalogs?: ToolboxCatalogConfigs;
  links?: Record<string, string>;
  linkTemplates?: Record<string, { template: string; title: BrowserUiText }>;
  messages?: Record<string, BrowserUiText>;
  appVersions?: Record<string, string>;
  skillCatalog?: JsonObject;
  skillCatalogSource?: string;
}

/** Defaults are strictly partitioned into host preferences and per-package configuration. */
export interface PresetDefaults {
  host?: PresetHostDefaults;
  packages?: Record<string, JsonObject>;
  components?: PresetComponentSelection;
}

export interface PresetManifest {
  schemaVersion: 2;
  id: string;
  version: string;
  description?: BrowserUiText;
  extends?: PresetReference;
  requires?: { mearlApi?: string };
  /** Distribution lifecycle settings; cannot be overridden by user overrides. */
  management?: { setup?: SetupManagement };
  packages?: Record<string, PackageComponent>;
  skills?: Record<string, SkillComponent>;
  providers?: Record<string, ProviderComponent>;
  bindings?: PresetBindings;
  defaults?: PresetDefaults;
  permissions?: { origins?: string[] };
}

export interface ResolvedPreset {
  schemaVersion: 2;
  id: string;
  version: string;
  description?: BrowserUiText;
  management?: { setup?: SetupManagement };
  /** Parent-first order; every source and exact preset version is retained. */
  chain: Array<{ source: string; id: string; version: string }>;
  packages: Record<string, ResolvedPackageComponent>;
  skills: Record<string, ResolvedSkillComponent>;
  providers: Record<string, ResolvedProviderComponent>;
  bindings: { appProfiles: Record<string, string> };
  defaults: { host: PresetHostDefaults; packages: Record<string, JsonObject> };
  /** Declared preset origins before package-level origins are aggregated during preparation. */
  permissions: { origins: string[] };
}

const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);
const componentIdPattern = /^[a-z][a-z0-9-]{0,79}$/;
const hostDefaultKeys = [
  'simulation',
  'services',
  'toolCatalogs',
  'links',
  'linkTemplates',
  'messages',
  'appVersions',
  'skillCatalog',
  'skillCatalogSource',
];

function invalid(path: string, reason: string): never {
  throw new PresetError('PRESET_INVALID', `${path}: ${reason}`);
}

function assertObject(value: unknown, path: string): asserts value is Record<string, unknown> {
  if (!isJsonObject(value)) invalid(path, 'expected a plain object');
  for (const key of Object.keys(value)) if (unsafeKeys.has(key)) invalid(path, `unsafe key ${key}`);
}

function checkFields(
  value: unknown,
  path: string,
  names: string[],
  onUnknownField?: (path: string) => void,
): asserts value is Record<string, unknown> {
  assertObject(value, path);
  if (onUnknownField) {
    for (const key of Object.keys(value)) {
      if (!names.includes(key)) onUnknownField(`${path}.${key}`);
    }
  }
}

function assertText(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim())
    invalid(path, 'expected a non-empty trimmed string');
}

function assertId(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !componentIdPattern.test(value) || unsafeKeys.has(value))
    invalid(path, 'invalid ID');
}

function assertRange(value: unknown, path: string): asserts value is string {
  assertText(value, path);
  if (validRange(value) === null) invalid(path, 'invalid version range');
}

function assertStringArray(value: unknown, path: string): asserts value is string[] {
  if (!Array.isArray(value)) invalid(path, 'expected an array');
  for (const [index, item] of value.entries()) assertText(item, `${path}[${index}]`);
  if (new Set(value).size !== value.length) invalid(path, 'duplicate values');
}

function validateComponent(
  value: unknown,
  path: string,
  kind: PresetComponentKind,
  onUnknownField?: (path: string) => void,
): PackageComponent | SkillComponent | ProviderComponent {
  const allowed = [
    'source',
    'version',
    'enabled',
    ...(kind !== 'skills' ? ['dependsOn'] : []),
    ...(kind === 'packages' ? ['targets'] : ['optional', 'label', 'description']),
    ...(kind === 'skills' ? ['migrateFrom'] : []),
  ];
  checkFields(value, path, allowed, onUnknownField);
  const result: Record<string, unknown> = {};
  if ('source' in value) {
    assertText(value.source, `${path}.source`);
    result.source = value.source;
  }
  if ('version' in value) {
    assertRange(value.version, `${path}.version`);
    result.version = value.version;
  }
  if ('enabled' in value) {
    if (typeof value.enabled !== 'boolean') invalid(`${path}.enabled`, 'expected a boolean');
    result.enabled = value.enabled;
  }
  if (kind !== 'packages') {
    if ('optional' in value) {
      if (typeof value.optional !== 'boolean') invalid(`${path}.optional`, 'expected a boolean');
      result.optional = value.optional;
    }
    if ('label' in value) {
      try {
        validateBrowserUiText(value.label);
      } catch {
        invalid(`${path}.label`, 'expected localized text');
      }
      result.label = { ...(value.label as BrowserUiText) };
    }
    if ('description' in value) {
      try {
        validateBrowserUiText(value.description);
      } catch {
        invalid(`${path}.description`, 'expected localized text');
      }
      result.description = { ...(value.description as BrowserUiText) };
    }
  }
  if (kind === 'packages' && 'targets' in value) {
    assertStringArray(value.targets, `${path}.targets`);
    if (
      value.targets.length === 0 ||
      value.targets.some(item => item !== 'browser' && item !== 'node')
    )
      invalid(`${path}.targets`, 'expected browser and/or node');
    result.targets = [...value.targets];
  }
  if (kind === 'skills' && 'migrateFrom' in value) {
    assertStringArray(value.migrateFrom, `${path}.migrateFrom`);
    if (value.migrateFrom.length > 16) invalid(`${path}.migrateFrom`, 'exceeds 16 sources');
    result.migrateFrom = [...value.migrateFrom];
  }
  if (kind !== 'skills' && 'dependsOn' in value) {
    assertStringArray(value.dependsOn, `${path}.dependsOn`);
    for (const item of value.dependsOn) assertId(item, `${path}.dependsOn`);
    result.dependsOn = [...value.dependsOn];
  }
  return result as PackageComponent | SkillComponent | ProviderComponent;
}

function validatePackageDefaults(value: unknown, path: string): Record<string, JsonObject> {
  try {
    return validateCapabilityConfig(value as Record<string, JsonObject>);
  } catch (error) {
    invalid(path, error instanceof Error ? error.message : 'invalid package configuration map');
  }
}

function validateHostDefaults(
  value: unknown,
  onUnknownField?: (path: string) => void,
): PresetHostDefaults {
  checkFields(value, 'defaults.host', hostDefaultKeys, onUnknownField);
  const host = value;
  const result: PresetHostDefaults = {};
  if ('simulation' in host) {
    assertObject(host.simulation, 'defaults.host.simulation');
    result.simulation = host.simulation as JsonObject;
  }
  if ('skillCatalog' in host) {
    assertObject(host.skillCatalog, 'defaults.host.skillCatalog');
    result.skillCatalog = host.skillCatalog as JsonObject;
  }
  if ('toolCatalogs' in host) {
    assertObject(host.toolCatalogs, 'defaults.host.toolCatalogs');
    result.toolCatalogs = host.toolCatalogs as PresetHostDefaults['toolCatalogs'];
  }
  if ('services' in host) {
    assertObject(host.services, 'defaults.host.services');
    for (const [k, v] of Object.entries(host.services)) {
      if (typeof v !== 'boolean') invalid(`defaults.host.services.${k}`, 'expected a boolean');
    }
    result.services = host.services as Record<string, boolean>;
  }
  if ('appVersions' in host) {
    assertObject(host.appVersions, 'defaults.host.appVersions');
    for (const [k, v] of Object.entries(host.appVersions)) {
      assertText(v, `defaults.host.appVersions.${k}`);
    }
    result.appVersions = host.appVersions as Record<string, string>;
  }
  if ('links' in host) {
    assertObject(host.links, 'defaults.host.links');
    if (Object.keys(host.links).length > 32) invalid('defaults.host.links', 'exceeds 32 entries');
    const links: Record<string, string> = {};
    for (const [k, v] of Object.entries(host.links)) {
      try {
        links[k] = browserUiHttpUrl(v, { allowFragment: true });
      } catch {
        invalid(`defaults.host.links.${k}`, 'expected an HTTPS or loopback URL');
      }
    }
    result.links = links;
  }
  if ('linkTemplates' in host) {
    assertObject(host.linkTemplates, 'defaults.host.linkTemplates');
    if (Object.keys(host.linkTemplates).length > 32)
      invalid('defaults.host.linkTemplates', 'exceeds 32 entries');
    const linkTemplates: Record<string, { template: string; title: BrowserUiText }> = {};
    for (const [k, entry] of Object.entries(host.linkTemplates)) {
      checkFields(entry, `defaults.host.linkTemplates.${k}`, ['template', 'title'], onUnknownField);
      if (typeof entry.template !== 'string' || !entry.template.trim())
        invalid(`defaults.host.linkTemplates.${k}.template`, 'expected a URL template');
      try {
        browserUiHttpUrl(
          entry.template
            .replaceAll('{value}', 'sample')
            .replaceAll('{startTime}', '0')
            .replaceAll('{endTime}', '1'),
          { allowFragment: true },
        );
        validateBrowserUiText(entry.title);
      } catch {
        invalid(
          `defaults.host.linkTemplates.${k}`,
          'expected a valid HTTPS URL template and title',
        );
      }
      linkTemplates[k] = {
        template: entry.template,
        title: entry.title as BrowserUiText,
      };
    }
    result.linkTemplates = linkTemplates;
  }
  if ('messages' in host) {
    assertObject(host.messages, 'defaults.host.messages');
    if (Object.keys(host.messages).length > 128)
      invalid('defaults.host.messages', 'exceeds 128 entries');
    for (const [k, msg] of Object.entries(host.messages)) {
      try {
        validateBrowserUiText(msg);
      } catch {
        invalid(
          `defaults.host.messages.${k}`,
          'expected localized text with en and optional zh_CN',
        );
      }
    }
    result.messages = host.messages as Record<string, BrowserUiText>;
  }
  if ('skillCatalogSource' in host) {
    assertText(host.skillCatalogSource, 'defaults.host.skillCatalogSource');
    result.skillCatalogSource = host.skillCatalogSource;
  }
  return result;
}

function validateDefaults(value: unknown, onUnknownField?: (path: string) => void): PresetDefaults {
  const cloned = clonePresetDefaults(value);
  checkFields(cloned, 'defaults', ['host', 'packages'], onUnknownField);
  const result: PresetDefaults = {};
  if ('host' in cloned) result.host = validateHostDefaults(cloned.host, onUnknownField);
  if ('packages' in cloned) {
    result.packages = validatePackageDefaults(cloned.packages, 'defaults.packages');
  }
  return result;
}

export function validatePreset(
  value: unknown,
  options: ValidatePresetOptions = {},
): PresetManifest {
  const { onUnknownField } = options;
  checkFields(
    value,
    'preset',
    [
      'schemaVersion',
      'id',
      'version',
      'description',
      'extends',
      'requires',
      'management',
      'packages',
      'skills',
      'providers',
      'bindings',
      'defaults',
      'permissions',
    ],
    onUnknownField,
  );
  if (value.schemaVersion !== 2) invalid('schemaVersion', 'expected version 2');
  assertId(value.id, 'id');
  assertText(value.version, 'version');
  if (valid(value.version) !== value.version)
    invalid('version', 'expected an exact semantic version');

  const result: PresetManifest = { schemaVersion: 2, id: value.id, version: value.version };

  if ('description' in value) {
    try {
      validateBrowserUiText(value.description);
    } catch {
      invalid('description', 'expected localized text with en and optional zh_CN');
    }
    result.description = clonePresetDefaults(value.description) as unknown as BrowserUiText;
  }

  if ('extends' in value) {
    checkFields(value.extends, 'extends', ['source', 'version'], onUnknownField);
    assertText(value.extends.source, 'extends.source');
    if ('version' in value.extends) assertRange(value.extends.version, 'extends.version');
    result.extends = {
      source: value.extends.source,
      ...(value.extends.version === undefined ? {} : { version: value.extends.version as string }),
    };
  }

  if ('requires' in value) {
    checkFields(value.requires, 'requires', ['mearlApi'], onUnknownField);
    if ('mearlApi' in value.requires) assertRange(value.requires.mearlApi, 'requires.mearlApi');
    result.requires = {
      ...(value.requires.mearlApi === undefined
        ? {}
        : { mearlApi: value.requires.mearlApi as string }),
    };
  }

  if ('management' in value) {
    const setup = parseSetupManagement(value.management);
    if (setup) result.management = { setup };
  }

  for (const kind of ['packages', 'skills', 'providers'] as const) {
    if (!(kind in value)) continue;
    const declarations = value[kind];
    assertObject(declarations, kind);
    result[kind] = Object.fromEntries(
      Object.entries(declarations).map(([key, item]) => {
        assertId(key, `${kind}.${key}`);
        return [key, validateComponent(item, `${kind}.${key}`, kind, onUnknownField)];
      }),
    ) as never;
  }

  if ('bindings' in value) {
    checkFields(value.bindings, 'bindings', ['appProfiles'], onUnknownField);
    const bindings: PresetBindings = {};
    if ('appProfiles' in value.bindings) {
      assertObject(value.bindings.appProfiles, 'bindings.appProfiles');
      bindings.appProfiles = Object.fromEntries(
        Object.entries(value.bindings.appProfiles).map(([key, target]) => {
          assertId(key, `bindings.appProfiles.${key}`);
          assertText(target, `bindings.appProfiles.${key}`);
          return [key, target];
        }),
      );
    }
    result.bindings = bindings;
  }

  if ('defaults' in value) result.defaults = validateDefaults(value.defaults, onUnknownField);

  if ('permissions' in value) {
    checkFields(value.permissions, 'permissions', ['origins'], onUnknownField);
    if ('origins' in value.permissions)
      assertStringArray(value.permissions.origins, 'permissions.origins');
    const origins = (value.permissions.origins as string[] | undefined) ?? [];
    if (origins.length > 64) invalid('permissions.origins', 'exceeds 64 scopes');
    result.permissions = {
      origins: [
        ...new Set(
          origins.map((origin, index) => {
            try {
              return validateInstallationOrigin(origin);
            } catch {
              return invalid(
                `permissions.origins[${index}]`,
                'expected an explicit HTTP host scope',
              );
            }
          }),
        ),
      ],
    };
  }

  if (JSON.stringify(result).length > 262_144)
    invalid('preset', 'manifest exceeds 256 Ki UTF-16 code units');
  return result;
}

/** Resolves a v2 preset inheritance chain into a normalized, dependency-checked graph. */
export async function resolvePreset(
  source: string,
  options: ResolvePresetOptions & {
    onManifest?: (url: string, manifest: PresetManifest) => void;
  },
): Promise<ResolvedPreset> {
  if (valid(options.mearlApiVersion) !== options.mearlApiVersion)
    throw new PresetError('PRESET_INVALID', 'mearlApiVersion requires an exact semantic version');

  const active = new Set<string>();
  const load = async (url: string, upgradeHops = 0, isRoot = false): Promise<ResolvedPreset> => {
    options.signal?.throwIfAborted();
    if (active.has(url)) throw new PresetError('PRESET_CYCLE', `Inheritance cycle at ${url}`);
    if (active.size >= 32)
      throw new PresetError('PRESET_INVALID', 'Inheritance exceeds 32 presets');
    active.add(url);
    const raw = await options.load(url);
    options.signal?.throwIfAborted();
    if (isJsonObject(raw) && raw.schemaVersion === 1) {
      if (!isRoot) {
        throw new PresetError(
          'PRESET_INCOMPATIBLE',
          'Legacy schemaVersion 1 preset cannot be extended by a v2 preset',
        );
      }
      if (upgradeHops >= 4)
        throw new PresetError('PRESET_INVALID', `Legacy preset upgrade exceeds 4 hops at ${url}`);
      if (typeof raw.upgrade !== 'string' || !raw.upgrade.trim()) {
        throw new PresetError(
          'PRESET_INCOMPATIBLE',
          'Legacy schemaVersion 1 preset requires an upgrade URL',
        );
      }
      const nextUrl = sourceUrl(raw.upgrade.trim(), url);
      if (
        URL.canParse(url) &&
        new URL(url).protocol === 'https:' &&
        new URL(nextUrl).protocol !== 'https:'
      ) {
        throw new PresetError(
          'PRESET_INVALID',
          'Legacy preset upgrade from HTTPS must target an HTTPS URL',
        );
      }
      const upgraded = await load(nextUrl, upgradeHops + 1, true);
      active.delete(url);
      return upgraded;
    }
    const manifest = validatePreset(raw);
    options.onManifest?.(url, manifest);
    if (
      manifest.requires?.mearlApi &&
      !satisfies(options.mearlApiVersion, manifest.requires.mearlApi)
    ) {
      throw new PresetError(
        'PRESET_INCOMPATIBLE',
        `${manifest.id} requires Mearl API ${manifest.requires.mearlApi}`,
      );
    }
    let parent: ResolvedPreset | undefined;
    if (manifest.extends) {
      const parentUrl = sourceUrl(manifest.extends.source, url);
      if (
        URL.canParse(url) &&
        new URL(url).protocol === 'https:' &&
        new URL(parentUrl).protocol !== 'https:'
      ) {
        throw new PresetError('PRESET_INVALID', 'HTTPS preset parent must be an HTTPS URL');
      }
      parent = await load(parentUrl, 0, false);
      if (manifest.extends.version && !satisfies(parent.version, manifest.extends.version)) {
        throw new PresetError(
          'PRESET_INCOMPATIBLE',
          `${manifest.id} requires parent ${manifest.extends.version}; received ${parent.version}`,
        );
      }
    }

    const host = mergePresetDefaults(
      (parent?.defaults.host ?? {}) as JsonObject,
      (manifest.defaults?.host ?? {}) as JsonObject,
    ) as unknown as PresetHostDefaults;
    const packagesDefaults = mergePresetDefaults(
      (parent?.defaults.packages ?? {}) as JsonObject,
      (manifest.defaults?.packages ?? {}) as JsonObject,
    ) as Record<string, JsonObject>;

    const result: ResolvedPreset = {
      schemaVersion: 2,
      id: manifest.id,
      version: manifest.version,
      ...((manifest.description ?? parent?.description)
        ? { description: manifest.description ?? parent?.description }
        : {}),
      ...((manifest.management ?? parent?.management)
        ? {
            management: {
              ...(parent?.management ?? {}),
              ...(manifest.management ?? {}),
            },
          }
        : {}),
      chain: [
        ...(parent?.chain ?? []),
        { source: url, id: manifest.id, version: manifest.version },
      ],
      packages: { ...parent?.packages },
      skills: { ...parent?.skills },
      providers: { ...parent?.providers },
      bindings: {
        appProfiles: {
          ...(parent?.bindings.appProfiles ?? {}),
          ...(manifest.bindings?.appProfiles ?? {}),
        },
      },
      defaults: {
        host,
        packages: packagesDefaults,
      },
      permissions: {
        origins: [
          ...new Set([
            ...(parent?.permissions.origins ?? []),
            ...(manifest.permissions?.origins ?? []),
          ]),
        ],
      },
    };

    for (const [id, patch] of Object.entries(manifest.packages ?? {})) {
      result.packages[id] = {
        ...result.packages[id],
        ...patch,
        ...(patch.source === undefined
          ? {}
          : { source: componentSource('packages', patch.source, url) }),
        declaredBy: url,
      };
    }
    for (const [id, patch] of Object.entries(manifest.skills ?? {})) {
      result.skills[id] = {
        ...result.skills[id],
        ...patch,
        ...(patch.source === undefined
          ? {}
          : { source: componentSource('skills', patch.source, url) }),
        ...(patch.migrateFrom === undefined
          ? {}
          : {
              migrateFrom: patch.migrateFrom.map(item => componentSource('skills', item, url)),
            }),
        declaredBy: url,
      };
    }
    for (const [id, patch] of Object.entries(manifest.providers ?? {})) {
      result.providers[id] = {
        ...result.providers[id],
        ...patch,
        ...(patch.source === undefined
          ? {}
          : { source: componentSource('providers', patch.source, url) }),
        declaredBy: url,
      };
    }

    active.delete(url);
    return result;
  };

  const resolved = await load(sourceUrl(source), 0, true);
  if (resolved.defaults.host.toolCatalogs !== undefined) {
    resolved.defaults.host.toolCatalogs = parseToolboxCatalogs(resolved.defaults.host.toolCatalogs);
  }
  validatePackageDefaults(resolved.defaults.packages, 'defaults.packages');
  validateDependencies('packages', resolved.packages);
  validateDependencies('skills', resolved.skills);
  validateDependencies('providers', resolved.providers);
  options.signal?.throwIfAborted();
  return resolved;
}

/**
 * Migrates flat v1 user overrides into the partitioned v2 `{ host, packages }` structure.
 * Drops `management` (which is never user-overridable) and normalizes legacy `extension` keys.
 */
export function migrateLegacyOverrides(v1Overrides: JsonObject): PresetDefaults {
  const input = clonePresetDefaults(v1Overrides);
  const host: Record<string, unknown> = {};
  let packages: Record<string, JsonObject> | undefined;

  if (isJsonObject(input.host) || isJsonObject(input.packages)) {
    if (isJsonObject(input.host)) {
      for (const [key, value] of Object.entries(input.host)) {
        if (hostDefaultKeys.includes(key)) host[key] = value;
      }
    }
    if (isJsonObject(input.packages)) {
      packages = validatePackageDefaults(input.packages, 'overrides.packages');
    }
  }

  for (const key of [
    'simulation',
    'services',
    'appVersions',
    'skillCatalog',
    'skillCatalogSource',
  ] as const) {
    if (Object.hasOwn(input, key)) host[key] = input[key];
  }

  if (isJsonObject(input.extension)) {
    for (const key of ['toolCatalogs', 'links', 'linkTemplates', 'messages'] as const) {
      if (Object.hasOwn(input.extension, key)) host[key] = input.extension[key];
    }
  }

  if (isJsonObject(input.capabilities)) {
    packages = mergePresetDefaults(
      (packages ?? {}) as JsonObject,
      validatePackageDefaults(input.capabilities, 'overrides.capabilities') as JsonObject,
    ) as Record<string, JsonObject>;
  }

  let components: PresetComponentSelection | undefined;
  if (isJsonObject(input.components)) {
    const selection = validateComponentSelection(input.components);
    if (selection.skills || selection.providers) components = selection;
  }

  const validatedHost = Object.keys(host).length ? validateHostDefaults(host) : undefined;

  return {
    ...(validatedHost ? { host: validatedHost } : {}),
    ...(packages && Object.keys(packages).length ? { packages } : {}),
    ...(components ? { components } : {}),
  };
}

export function presetRequiresBrowser(preset: ResolvedPreset): boolean {
  return (
    Object.values(preset.packages).some(
      entry => entry.enabled !== false && entry.targets?.includes('browser'),
    ) ||
    Object.keys(preset.bindings.appProfiles).length > 0 ||
    Object.keys(preset.defaults.host).some(
      key =>
        key === 'simulation' ||
        key === 'services' ||
        key === 'toolCatalogs' ||
        key === 'links' ||
        key === 'linkTemplates' ||
        key === 'messages',
    )
  );
}

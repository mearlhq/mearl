import {
  appProfileRevision,
  APP_PROFILE_NAMES,
  validateAppProfileDefinition,
  type AppProfileCatalogEntry,
} from '@mearl/browser-core';
import {
  mergePresetDefaults,
  validateCapabilityConfig,
  type PresetDefaults,
  type ResolvedPreset,
  type JsonObject,
} from '@mearl/preset';
import {
  BundleError,
  readBundleJson,
  readBundleText,
  prepareBrowserBundleSnapshot,
  selectCapabilityPrimitives,
  selectControllers,
  selectControls,
  selectHeaderWidgets,
  selectRequestUi,
  selectViews,
  type BrowserBundleStore,
  type PreparedBundle,
  type BrowserViewSlot,
  type SelectedHeaderWidget,
  type SelectedRequestUi,
  type SelectedView,
} from '@mearl/preset/bundles';
import { validateRequestUiSetting } from '../../shared/browserRequestUiValidation';
import { validateBrowserViewPreferences } from '../../shared/browserViewPreferences';
import { resolveBrowserPresetSettings } from '../../shared/browserPresetSettings';
import {
  parseBrowserUiSettings,
  type BrowserUiServiceDefinition,
} from '../../shared/browserUiSettings';

export type BrowserBundleSelection = Awaited<ReturnType<BrowserBundleStore['list']>>;
export const BROWSER_BUNDLE_API_VERSION = '2.0.0';

function collectBundleDataUiSettings(bundles: PreparedBundle[]) {
  const rulePresets: Record<string, unknown> = {};
  const queryPresets: Record<string, unknown> = {};
  const toolCatalogs: Record<string, unknown> = {};
  for (const bundle of bundles) {
    const contributions = bundle.manifest.contributions;
    if (!contributions) continue;
    if (contributions.rulePresets) {
      const value = readBundleJson(bundle, contributions.rulePresets);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        Object.assign(rulePresets, value);
      }
    }
    if (contributions.queryPresets) {
      const value = readBundleJson(bundle, contributions.queryPresets);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        Object.assign(queryPresets, value);
      }
    }
    if (contributions.toolCatalogs) {
      Object.assign(toolCatalogs, contributions.toolCatalogs);
    }
  }
  const input: Record<string, unknown> = {};
  if (Object.keys(rulePresets).length) input.rulePresets = rulePresets;
  if (Object.keys(queryPresets).length) input.queryPresets = queryPresets;
  if (Object.keys(toolCatalogs).length) input.toolCatalogs = toolCatalogs;
  return Object.keys(input).length ? parseBrowserUiSettings(input).settings : {};
}

export function presetSettings(
  preset: ResolvedPreset,
  overrides: PresetDefaults,
  bundles: PreparedBundle[],
  profiles = bundles.flatMap(profileEntries),
) {
  const primitives = selectCapabilityPrimitives(bundles);
  const controls = selectControls(bundles);
  const requestUi = selectRequestUi(bundles);
  const views = selectViews(bundles);
  const headerWidgets = selectHeaderWidgets(bundles);
  const controllers = selectControllers(bundles);
  const browserControl = controls.find(
    control =>
      control.definition.kind === 'segmented' &&
      control.definition.options?.some(option => option.effect?.kind === 'networkRoutes'),
  );
  const settings = resolveBrowserPresetSettings(
    preset,
    overrides,
    new Set([
      ...APP_PROFILE_NAMES,
      ...Object.keys(preset.bindings.appProfiles),
      ...profiles.map(profile => profile.id),
    ]),
  );
  const declaredServices: Record<string, BrowserUiServiceDefinition> = {};
  const declaredServiceDefaults: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(primitives.settings)) {
    if (entry.type !== 'boolean') continue;
    declaredServices[key] = {
      label: entry.label,
      ...(entry.description ? { description: entry.description } : {}),
      ...(typeof entry.default === 'boolean' ? { default: entry.default } : {}),
    };
    if (typeof entry.default === 'boolean') declaredServiceDefaults[key] = entry.default;
  }
  const operations = Object.fromEntries(
    Object.entries(primitives.operations).map(([name, entry]) => [
      name,
      { hook: entry.hook, ...(entry.settingRef ? { setting: entry.settingRef } : {}) },
    ]),
  );
  const logins = Object.fromEntries(
    Object.entries(primitives.auth).map(([name, entry]) => [
      name,
      { url: entry.url, title: entry.title, ...(entry.size ? { size: entry.size } : {}) },
    ]),
  );
  const fieldDecorators = requestUi.fieldDecorators;
  const dataUiSettings = collectBundleDataUiSettings(bundles);
  return {
    ...settings,
    services: {
      ...declaredServiceDefaults,
      ...settings.services,
    },
    extension: {
      ...dataUiSettings,
      ...settings.extension,
      operations,
      logins,
      ...(Object.keys(declaredServices).length ? { services: declaredServices } : {}),
      ...(fieldDecorators.length ? { fieldDecorators } : {}),
    },
    browserControl,
    primitives,
    controls,
    requestUi,
    views,
    headerWidgets,
    controllers,
  };
}

export function browserPresetStatus(preset: ResolvedPreset, revision: string, browserReady = true) {
  const pending = (['packages', 'skills', 'providers'] as const).flatMap(kind =>
    Object.entries(preset[kind]).flatMap(([id, entry]) =>
      entry.enabled === false
        ? []
        : ('targets' in entry && Array.isArray(entry.targets)
            ? (entry.targets as readonly ('browser' | 'node')[])
            : (['node'] as const)
          )
            .filter(runtime => kind !== 'packages' || runtime !== 'browser')
            .map(runtime => ({ kind, id, runtime })),
    ),
  );
  return {
    id: preset.id,
    version: preset.version,
    revision,
    browserReady,
    ready: browserReady && pending.length === 0,
    pending,
  };
}

export function profileEntries(bundle: PreparedBundle): AppProfileCatalogEntry[] {
  const files = bundle.manifest.contributions?.appProfiles ?? [];
  const ids = new Set<string>();
  return files.map(file => {
    let definition;
    try {
      definition = validateAppProfileDefinition(readBundleJson(bundle, file));
    } catch (error) {
      throw new BundleError(
        'BUNDLE_INVALID',
        error instanceof Error ? error.message : 'Invalid app profile definition',
      );
    }
    if (!definition.name.startsWith(`${bundle.manifest.id}/`) || ids.has(definition.name)) {
      throw new BundleError(
        'BUNDLE_INVALID',
        'App Profile IDs must be unique and start with the source ID followed by a slash',
      );
    }
    if (definition.pageRuntime) {
      const runtime = definition.pageRuntime;
      const id = runtime.id.slice(bundle.manifest.id.length + 1);
      const path = bundle.manifest.contributions?.runtimes?.page?.[id];
      if (
        !runtime.id.startsWith(`${bundle.manifest.id}/`) ||
        !path ||
        bundle.manifest.resources[path]?.sha256 !== runtime.sha256 ||
        !readBundleText(bundle, path).trim()
      ) {
        throw new BundleError(
          'BUNDLE_INVALID',
          'The app page runtime must reference its own verified installer resource',
        );
      }
    }
    ids.add(definition.name);
    return {
      id: definition.name,
      label: definition.label,
      source: 'plugin',
      plugin: bundle.manifest.id,
      available: true,
      revision: appProfileRevision(definition),
      definition,
    };
  });
}

function browserProfileCatalog(result: BrowserBundleSelection) {
  const profiles: AppProfileCatalogEntry[] = [];
  const errors = result.errors.map(error => ({ plugin: error.id, error: error.error }));
  for (const bundle of result.bundles) {
    try {
      profiles.push(...profileEntries(bundle));
    } catch (error) {
      errors.push({
        plugin: bundle.manifest.id,
        error: error instanceof Error ? error.message : 'Invalid App Profile source',
      });
    }
  }
  const bindings = result.activation?.preset.bindings.appProfiles ?? {};
  const selected: AppProfileCatalogEntry[] = [];
  for (const [id, target] of Object.entries(bindings)) {
    const bundleId = target.split('/')[0];
    const expected = result.activation!.snapshot.bundleRevisions[bundleId];
    const intact = result.bundles.some(
      bundle => bundle.manifest.id === bundleId && bundle.revision === expected,
    );
    const profile = intact ? profiles.find(profile => profile.id === target) : undefined;
    if (!profile) {
      errors.push({
        plugin: target.split('/')[0],
        error: 'The selected app implementation is missing',
      });
      continue;
    }
    const definition = validateAppProfileDefinition({ ...profile.definition, name: id });
    selected.push({ ...profile, id, definition, revision: appProfileRevision(definition) });
  }
  if (result.activationError) errors.push({ plugin: '', error: result.activationError });
  const selectedTargets = new Set(Object.values(bindings));
  const independentIds = new Map<string, number>();
  const standaloneId = (profile: AppProfileCatalogEntry) =>
    profile.plugin &&
    !Object.hasOwn(result.activation?.snapshot.bundleRevisions ?? {}, profile.plugin)
      ? profile.definition.defaultAppId
      : undefined;
  for (const profile of profiles) {
    const id = standaloneId(profile);
    if (id) independentIds.set(id, (independentIds.get(id) ?? 0) + 1);
  }
  const available = profiles
    .filter(profile => !selectedTargets.has(profile.id))
    .flatMap(profile => {
      const id = standaloneId(profile);
      if (!id) return [profile];
      if (Object.hasOwn(bindings, id)) return [];
      if (independentIds.get(id) !== 1) return [profile];
      const definition = { ...profile.definition, name: id };
      return [{ ...profile, id, definition, revision: appProfileRevision(definition) }];
    });
  return {
    profiles: [...selected, ...available],
    errors,
    boundAppIds: Object.keys(bindings),
    presetUnavailable: Boolean(result.activationError),
    preset:
      result.activation &&
      browserPresetStatus(
        result.activation.preset,
        result.activation.snapshot.revision,
        selected.length === Object.keys(bindings).length &&
          !errors.some(error =>
            Object.hasOwn(result.activation!.snapshot.bundleRevisions, error.plugin),
          ),
      ),
    presetRevision: result.activeRevision,
    bundleIds: [
      ...result.bundles.map(bundle => bundle.manifest.id),
      ...result.errors.map(error => error.id),
    ],
  };
}

/** A catalog is derived from one verified snapshot; its lazy sections fail independently. */
const catalogs = new WeakMap<BrowserBundleSelection, ReturnType<typeof createCatalog>>();
function createCatalog(selection: BrowserBundleSelection) {
  let profiles: ReturnType<typeof browserProfileCatalog> | undefined;
  let settings: ReturnType<typeof presetSettings> | undefined;
  let runtimes: ReturnType<typeof prepareBrowserBundleSnapshot> | undefined;
  let request: { value: SelectedRequestUi } | undefined;
  let widgets: SelectedHeaderWidget[] | undefined;
  let allViews: Record<string, SelectedView> | undefined;
  let allControllers: ReturnType<typeof selectControllers> | undefined;
  const views = new Map<BrowserViewSlot, SelectedView | undefined>();
  const profileCatalog = () => (profiles ??= browserProfileCatalog(selection));
  return {
    profiles: profileCatalog,
    settings() {
      if (!settings) {
        const preset: ResolvedPreset = selection.activation?.preset ?? {
          schemaVersion: 2,
          id: 'standalone',
          version: '0.0.0',
          chain: [],
          packages: {},
          skills: {},
          providers: {},
          bindings: { appProfiles: {} },
          defaults: { host: {}, packages: {} },
          permissions: { origins: [] },
        };
        settings = presetSettings(
          preset,
          selection.installation?.overrides ?? {},
          selection.bundles,
          profileCatalog().profiles,
        );
      }
      return settings;
    },
    runtimes: () =>
      (runtimes ??= prepareBrowserBundleSnapshot(
        selection.bundles,
        'extension',
        BROWSER_BUNDLE_API_VERSION,
        validateCapabilityConfig(
          mergePresetDefaults(
            (selection.activation?.preset.defaults.packages ?? {}) as JsonObject,
            (selection.installation?.overrides?.packages ?? {}) as JsonObject,
          ) as Record<string, JsonObject>,
        ),
      )),
    requestUi() {
      if (!request) {
        const value = selectRequestUi(selection.bundles);
        validateRequestUiSetting(value);
        request = { value };
      }
      return request.value;
    },
    view(slot: BrowserViewSlot) {
      if (!views.has(slot)) {
        allViews ??= selectViews(selection.bundles);
        const found = Object.hasOwn(allViews, slot) ? allViews[slot] : undefined;
        views.set(slot, validateBrowserViewPreferences(found));
      }
      return views.get(slot);
    },
    controller(id: string) {
      allControllers ??= selectControllers(selection.bundles);
      return Object.hasOwn(allControllers, id) ? allControllers[id] : undefined;
    },
    headerWidgets() {
      return (widgets ??= selectHeaderWidgets(selection.bundles));
    },
  };
}
export function browserCapabilityCatalog(selection: BrowserBundleSelection) {
  let catalog = catalogs.get(selection);
  if (!catalog) {
    catalog = createCatalog(selection);
    catalogs.set(selection, catalog);
  }
  return catalog;
}

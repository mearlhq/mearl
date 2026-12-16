import {
  mergePresetDefaults,
  resolveCapabilityConfig,
  parseSetupManagement,
  type PresetDefaultsV2,
  type ResolvedPresetV2,
  type SetupManagement,
  type JsonObject,
} from '@mearl/preset';
import { parseBrowserUiSettings, type BrowserUiSettings } from './browserUiSettings';
import { BundleError } from '@mearl/preset/bundles';
import {
  isQuickAppProfileName,
  isQuickDeviceSelection,
  normalizeQuickDeviceSelection,
  type QuickAppProfileName,
  type QuickDeviceSelection,
} from './quickAppProfile';

export interface BrowserPresetSettings {
  setup?: SetupManagement;
  services?: Record<string, boolean>;
  extension?: BrowserUiSettings;
  simulation: {
    app?: QuickAppProfileName;
    deviceSelection?: QuickDeviceSelection & { splitScreen: boolean };
  };
  pending: string[];
}

/** Defaults remain separate from stored user choices and active document state. */
export function resolveBrowserPresetSettings(
  defaults: JsonObject,
  overrides: JsonObject,
  availableProfiles: ReadonlySet<string>,
): BrowserPresetSettings {
  const value = mergePresetDefaults(defaults, overrides);
  const settings: BrowserPresetSettings = { simulation: {}, pending: [] };
  const setup = parseSetupManagement(value.management);
  if (setup) settings.setup = setup;
  for (const key of Object.keys(value)) {
    // The Skill catalog is consumed by the local CLI.
    if (key === 'skillCatalog' || key === 'skillCatalogSource') continue;
    if (!['simulation', 'services', 'extension', 'capabilities', 'management'].includes(key))
      settings.pending.push(key);
  }
  if (value.capabilities !== undefined) resolveCapabilityConfig(value);
  if (value.extension !== undefined) {
    const parsed = parseBrowserUiSettings(value.extension);
    if (Object.keys(parsed.settings).length) settings.extension = parsed.settings;
    settings.pending.push(...parsed.pending);
  }
  if (value.services !== undefined) {
    const services = value.services;
    if (
      !services ||
      typeof services !== 'object' ||
      Array.isArray(services) ||
      Object.entries(services).some(
        ([key, enabled]) =>
          !/^[a-z][a-zA-Z0-9]{0,95}Enabled$/.test(key) || typeof enabled !== 'boolean',
      )
    )
      throw new BundleError('BUNDLE_INVALID', 'Service defaults must map setting keys to booleans');
    settings.services = { ...services } as Record<string, boolean>;
  }
  if (value.simulation === undefined) return settings;
  const simulation = value.simulation;
  if (!simulation || typeof simulation !== 'object' || Array.isArray(simulation))
    throw new BundleError('BUNDLE_INVALID', 'Simulation defaults must be an object');
  for (const key of Object.keys(simulation))
    if (!['app', 'deviceSelection'].includes(key)) settings.pending.push(`simulation.${key}`);
  if (simulation.app !== undefined) {
    if (!isQuickAppProfileName(simulation.app) || !availableProfiles.has(simulation.app))
      throw new BundleError('BUNDLE_INVALID', 'The default simulation app is unavailable');
    settings.simulation.app = simulation.app;
  }
  if (simulation.deviceSelection !== undefined) {
    const selection: unknown = simulation.deviceSelection;
    if (
      !isQuickDeviceSelection(selection) ||
      Object.keys(selection).some(
        key =>
          !['preset', 'orientation', 'fitToWindow', 'deviceShell', 'splitScreen'].includes(key),
      ) ||
      selection.splitScreen === true
    )
      throw new BundleError(
        'BUNDLE_INVALID',
        'Invalid default simulation device; split screen is a document preference',
      );
    settings.simulation.deviceSelection = normalizeQuickDeviceSelection({
      ...selection,
      splitScreen: false,
    });
  }
  return settings;
}

/** Resolves partitioned v2 preset host defaults and user overrides without legacy key filtering. */
export function resolveBrowserPresetSettingsV2(
  preset: ResolvedPresetV2,
  overrides: PresetDefaultsV2,
  availableProfiles: ReadonlySet<string>,
): BrowserPresetSettings {
  const host = mergePresetDefaults(
    (preset.defaults.host ?? {}) as JsonObject,
    (overrides.host ?? {}) as JsonObject,
  );
  const settings: BrowserPresetSettings = { simulation: {}, pending: [] };
  if (preset.management?.setup) settings.setup = preset.management.setup;

  const uiInput: Record<string, unknown> = {};
  for (const key of ['toolCatalogs', 'links', 'linkTemplates', 'messages'] as const) {
    if (host[key] !== undefined) uiInput[key] = host[key];
  }
  if (Object.keys(uiInput).length) {
    const parsed = parseBrowserUiSettings(uiInput);
    if (Object.keys(parsed.settings).length) settings.extension = parsed.settings;
    settings.pending.push(...parsed.pending);
  }

  if (host.services !== undefined) {
    const services = host.services;
    if (
      !services ||
      typeof services !== 'object' ||
      Array.isArray(services) ||
      Object.entries(services).some(
        ([key, enabled]) =>
          !/^[a-z][a-zA-Z0-9]{0,95}Enabled$/.test(key) || typeof enabled !== 'boolean',
      )
    )
      throw new BundleError('BUNDLE_INVALID', 'Service defaults must map setting keys to booleans');
    settings.services = { ...services } as Record<string, boolean>;
  }

  if (host.simulation === undefined) return settings;
  const simulation = host.simulation;
  if (!simulation || typeof simulation !== 'object' || Array.isArray(simulation))
    throw new BundleError('BUNDLE_INVALID', 'Simulation defaults must be an object');
  for (const key of Object.keys(simulation))
    if (!['app', 'deviceSelection'].includes(key)) settings.pending.push(`simulation.${key}`);
  if (simulation.app !== undefined) {
    if (!isQuickAppProfileName(simulation.app) || !availableProfiles.has(simulation.app))
      throw new BundleError('BUNDLE_INVALID', 'The default simulation app is unavailable');
    settings.simulation.app = simulation.app;
  }
  if (simulation.deviceSelection !== undefined) {
    const selection: unknown = simulation.deviceSelection;
    if (
      !isQuickDeviceSelection(selection) ||
      Object.keys(selection).some(
        key =>
          !['preset', 'orientation', 'fitToWindow', 'deviceShell', 'splitScreen'].includes(key),
      ) ||
      selection.splitScreen === true
    )
      throw new BundleError(
        'BUNDLE_INVALID',
        'Invalid default simulation device; split screen is a document preference',
      );
    settings.simulation.deviceSelection = normalizeQuickDeviceSelection({
      ...selection,
      splitScreen: false,
    });
  }
  return settings;
}

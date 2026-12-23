export { PresetError, validatePreset, clonePresetDefaults } from './manifest.js';
export type { ValidatePresetOptions } from './manifest.js';
export {
  mergePresetDefaults,
  resolvePreset,
  isPresetComponentSelectable,
  isPresetComponentRequired,
  isPresetComponentEnabled,
  validateComponentSelection,
  readComponentSelection,
  resolveEnabledPresetComponents,
} from './resolve.js';
export type * from './types.js';
export {
  parseSetupManagement,
  setupManagementCommand,
  setupRuntimeCompatible,
} from './management.js';
export type { SetupManagement } from './management.js';
export {
  prepareNodeBundleSnapshot,
  prepareCapabilitySnapshot,
  verifyCapabilitySnapshot,
  verifyCapabilityActivation,
  validateCapabilityConfig,
  resolveCapabilityConfig,
  MAX_CAPABILITY_SELECTION_BYTES,
  MULTI_PROVIDER_CAPABILITY_HOOKS,
} from './capabilitySnapshot.js';
export type {
  CapabilityBindingRef,
  CapabilitySelection,
  CapabilitySnapshot,
  CapabilityActivation,
} from './capabilitySnapshot.js';
export { parseToolboxCatalogs } from './toolboxCatalogs.js';
export type { ToolboxCatalogConfig, ToolboxCatalogConfigs } from './toolboxCatalogs.js';
export {
  validatePresetV2,
  resolvePresetV2,
  migrateV1OverridesToV2,
  presetRequiresBrowserV2,
} from './presetV2.js';
export type {
  PresetBindingsV2,
  PresetHostDefaultsV2,
  PresetDefaultsV2,
  PresetManifestV2,
  ResolvedPresetV2,
} from './presetV2.js';

export { PresetError, clonePresetDefaults } from './manifest.js';
export type { ValidatePresetOptions } from './manifest.js';
export {
  mergePresetDefaults,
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
  prepareCapabilitySnapshot,
  verifyCapabilitySnapshot,
  verifyCapabilityActivation,
  validateCapabilityConfig,
  MAX_CAPABILITY_SELECTION_BYTES,
  MULTI_PROVIDER_CAPABILITY_HOOKS,
} from './capabilitySnapshot.js';
export type {
  CapabilityBindingRef,
  CapabilitySelection,
  CapabilitySnapshot,
  CapabilityActivation,
} from './capabilitySnapshot.js';
export { prepareNodeBundleSnapshot } from './capability.js';
export { parseToolboxCatalogs } from './toolboxCatalogs.js';
export type { ToolboxCatalogConfig, ToolboxCatalogConfigs } from './toolboxCatalogs.js';
export {
  validatePreset,
  resolvePreset,
  validatePresetOverrides,
  presetRequiresBrowser,
} from './preset.js';
export type {
  PresetBindings,
  PresetHostDefaults,
  PresetDefaults,
  PresetManifest,
  ResolvedPreset,
} from './preset.js';

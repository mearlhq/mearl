export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}

export type PresetRuntime = 'browser' | 'node';

declare const revisionBrand: unique symbol;
type BrandedRevision<Name extends string> = string & { readonly [revisionBrand]?: Name };

/** SHA-256 revision of a single capability package (source + manifest + resources). */
export type BundleRevision = BrandedRevision<'BundleRevision'>;
/** SHA-256 revision of a full (browser + node) preset inheritance and package graph. */
export type PresetGraphRevision = BrandedRevision<'PresetGraphRevision'>;
/** SHA-256 revision of the browser-only projection of a preset graph. */
export type BrowserProjectionRevision = BrandedRevision<'BrowserProjectionRevision'>;
/** SHA-256 revision of a Node capability snapshot (modules + effective config + bindings). */
export type NodeCapabilityRevision = BrandedRevision<'NodeCapabilityRevision'>;
/** Installation receipt revision, or `node:<NodeCapabilityRevision>` when no preset is installed. */
export type InstallationRevision = BrandedRevision<'InstallationRevision'>;

export interface PresetUiText {
  en: string;
  zh_CN?: string;
}

export interface PresetComponentSelection {
  skills?: Record<string, boolean>;
  providers?: Record<string, boolean>;
}

/** Shared fields for any preset component; child declarations patch parent entries by ID. */
export interface BasePresetComponent {
  /** Bundle URL for packages; installer-specific source for skills and providers. */
  source?: string;
  version?: string;
  enabled?: boolean;
  /** When false on an enabled component, the installer treats it as required. When true on a disabled component, users may opt in. */
  optional?: boolean;
  label?: PresetUiText;
  description?: PresetUiText;
}

export interface PackageComponent extends BasePresetComponent {
  dependsOn?: string[];
  /** Optional activation subset; supported locations are defined by the package. */
  targets?: PresetRuntime[];
}

export interface SkillComponent extends BasePresetComponent {
  /** Previous Skill sources eligible for migration only when setup owns the installation. */
  migrateFrom?: string[];
}

export interface ProviderComponent extends BasePresetComponent {
  dependsOn?: string[];
}

/** Broad component shape accepted by generic helpers across packages, skills and providers. */
export interface PresetComponent extends BasePresetComponent {
  dependsOn?: string[];
  /** Previous Skill sources eligible for migration only when setup owns the installation. */
  migrateFrom?: string[];
  /** Optional activation subset; supported locations are defined by the package. */
  targets?: PresetRuntime[];
}

export interface PresetReference {
  source: string;
  version?: string;
}

export interface PresetManifest {
  schemaVersion: 1;
  id: string;
  version: string;
  extends?: PresetReference;
  requires?: { mearlApi?: string };
  packages?: Record<string, PackageComponent>;
  skills?: Record<string, SkillComponent>;
  providers?: Record<string, ProviderComponent>;
  appProfiles?: Record<string, string>;
  defaults?: JsonObject;
  permissions?: { origins?: string[] };
}

export type PresetComponentKind = 'packages' | 'skills' | 'providers';

export interface ResolvedPackageComponent extends PackageComponent {
  /** Preset URL that most recently declared this entry. */
  declaredBy: string;
}

export interface ResolvedSkillComponent extends SkillComponent {
  /** Preset URL that most recently declared this entry. */
  declaredBy: string;
}

export interface ResolvedProviderComponent extends ProviderComponent {
  /** Preset URL that most recently declared this entry. */
  declaredBy: string;
}

export interface ResolvedComponent extends PresetComponent {
  /** Preset URL that most recently declared this entry. */
  declaredBy: string;
}

export interface ResolvedPreset {
  id: string;
  version: string;
  /** Parent-first order; every source and exact preset version is retained. */
  chain: Array<{ source: string; id: string; version: string }>;
  packages: Record<string, ResolvedPackageComponent>;
  skills: Record<string, ResolvedSkillComponent>;
  providers: Record<string, ResolvedProviderComponent>;
  appProfiles: Record<string, string>;
  defaults: JsonObject;
  /** Required origins only. Actual browser grants belong to the installer. */
  permissions: { origins: string[] };
}

export interface ResolvePresetOptions {
  mearlApiVersion: string;
  /** Receives canonical absolute URLs; owns transport, credentials and source trust. */
  load(source: string): Promise<unknown>;
  signal?: AbortSignal;
}

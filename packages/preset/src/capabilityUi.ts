import { BundleError, MAX_REQUEST_UI_BYTES } from './bundle.js';
import {
  ALLOWED_BROWSER_VIEW_URL_SCHEMES,
  type BrowserViewAllowedUrlScheme,
} from './browserViews.js';
import {
  readBundleJson,
  readBundleText,
  type BundleManifest,
  type PreparedBundle,
} from './capability.js';
import {
  validateServiceSettingKey,
  type ExtensionFieldDecorator,
} from './extensionContributions.js';
import {
  HEADER_WIDGET_DEFAULT_HEIGHT,
  HEADER_WIDGET_DEFAULT_WIDTH,
  HEADER_WIDGET_ICONS,
  HEADER_WIDGET_MAX_HEIGHT,
  HEADER_WIDGET_MAX_WIDTH,
  HEADER_WIDGET_MIN_HEIGHT,
  HEADER_WIDGET_MIN_WIDTH,
  MAX_HEADER_WIDGETS,
  MAX_HEADER_WIDGET_ICON_BYTES,
  validateHeaderWidgetSvg,
  type HeaderWidgetBadgeConfig,
  type HeaderWidgetIcon,
  type HeaderWidgetIconName,
  type HeaderWidgetSurface,
  type HeaderWidgetTrigger,
} from './headerWidgets.js';
import { installationOriginCovered, validateInstallationOrigin } from './installation.js';
import { clonePresetDefaults, isJsonObject } from './manifest.js';
import { parseNetworkRoutePlan, type NetworkRoutePlan } from './networkRoutes.js';
import { browserUiHttpUrl, validateBrowserUiText, type BrowserUiText } from './requestUi.js';
import type { BundleRevision, JsonValue } from './types.js';

export type SharedPreferenceKey =
  'editor.highlight' | 'json.viewMode' | 'json.shortcuts' | 'code.shortcuts';

export type HeaderWidgetCapability = 'pageOverlay';

export interface SandboxViewAction {
  hook: string;
  settingRef?: string;
  disabledResult?: JsonValue;
}

export interface SandboxViewTransport {
  kind: 'websocket' | 'eventSource';
  settingRef: string;
}

export interface SandboxViewPreference {
  area?: 'local' | 'session';
  shared?: SharedPreferenceKey;
}

/** Shared sandboxed HTML view contract reused by DOM views and header widget popovers. */
export interface SandboxViewSpec {
  entry: string;
  actions: Record<string, SandboxViewAction>;
  preferences?: Record<string, SandboxViewPreference>;
  transports?: Record<string, SandboxViewTransport>;
  authRefs?: Record<string, string>;
  permissions?: string[];
}

export interface ViewDefinition extends SandboxViewSpec {
  schemaVersion: 2;
  allowedUrlSchemes?: BrowserViewAllowedUrlScheme[];
}

export interface SelectedView {
  bundleId: string;
  revision: BundleRevision;
  slot: string;
  definition: ViewDefinition;
  html: string;
}

export interface HeaderWidgetPopover extends Omit<SandboxViewSpec, 'preferences'> {
  preferences?: Record<string, { area?: 'local' | 'session' }>;
  trigger?: HeaderWidgetTrigger;
  width?: number;
  maxHeight?: number;
}

export interface HeaderWidgetDefinition {
  schemaVersion: 2;
  id: string;
  title: BrowserUiText;
  icon: HeaderWidgetIcon;
  surfaces?: HeaderWidgetSurface[];
  settingRef?: string;
  capabilities?: HeaderWidgetCapability[];
  badge?: HeaderWidgetBadgeConfig;
  popover: HeaderWidgetPopover;
}

export interface SelectedHeaderWidget {
  key: string;
  bundleId: string;
  revision: BundleRevision;
  definition: HeaderWidgetDefinition;
  html: string;
  svgIcon?: string;
}

export interface ControllerDefinition {
  schemaVersion: 2;
  entry: string;
  actions: Record<string, SandboxViewAction>;
  transports?: Record<string, SandboxViewTransport>;
  permissions?: string[];
}

export interface SelectedController {
  bundleId: string;
  revision: BundleRevision;
  id: string;
  definition: ControllerDefinition;
  html: string;
}

export type ControlOptionEffect =
  { kind: 'networkRoutes'; plan: NetworkRoutePlan } | { kind: 'hook'; hook: string };

export interface ControlOption {
  value: string;
  label: BrowserUiText;
  effect: ControlOptionEffect;
}

export interface ControlDefinition {
  schemaVersion: 2;
  id: string;
  kind: 'segmented' | 'action';
  scope: 'tab' | 'global';
  label: BrowserUiText;
  description?: BrowserUiText;
  settingRef?: string;
  aliases?: string[];
  defaultValue?: string;
  messages?: { changed: BrowserUiText; failed: BrowserUiText };
  options?: ControlOption[];
  hook?: string;
}

export interface SelectedControl {
  bundleId: string;
  revision: BundleRevision;
  definition: ControlDefinition;
}

export interface RequestApiLink {
  settingRef?: string;
  url: string;
  query?: Record<string, string>;
  apiParameter: string;
  versionParameter?: string;
  title: BrowserUiText;
}

export interface RequestDetailSection {
  id: string;
  title: BrowserUiText;
  toggleLabel: BrowserUiText;
  notFound: BrowserUiText;
  hook: string;
  settingRef?: string;
  auth?: {
    authRef: string;
    requiredMessage: BrowserUiText;
    errorIncludes: string[];
  };
}

export interface RequestToolbarAction {
  id: string;
  title: BrowserUiText;
  icon?: HeaderWidgetIconName;
  hook: string;
  settingRef?: string;
}

export interface RequestCaseSaver {
  settingRef?: string;
  listHook: string;
  saveHook: string;
  identityOperation?: string;
}

export interface RequestUiContribution {
  schemaVersion: 2;
  apiLink?: RequestApiLink;
  fieldDecorators?: ExtensionFieldDecorator[];
  detailSections?: RequestDetailSection[];
  actions?: RequestToolbarAction[];
  caseSaver?: RequestCaseSaver;
}

export interface SelectedRequestUi {
  apiLink?: RequestApiLink & { bundleId: string; revision: BundleRevision };
  fieldDecorators: Array<ExtensionFieldDecorator & { bundleId: string }>;
  detailSections: Array<
    RequestDetailSection & { key: string; bundleId: string; revision: BundleRevision }
  >;
  actions: Array<
    RequestToolbarAction & { key: string; bundleId: string; revision: BundleRevision }
  >;
  caseSaver?: RequestCaseSaver & { bundleId: string; revision: BundleRevision };
}

const identifierPattern = /^[a-z][a-zA-Z0-9_.-]{0,79}$/;
const hookPattern = /^[a-z][a-zA-Z0-9_.-]{0,127}$/;
const iconSet = new Set<string>(HEADER_WIDGET_ICONS);
const surfaceSet = new Set<HeaderWidgetSurface>(['popup', 'panel', 'panel:requests', 'panel:rum']);
const allowedSchemeSet = new Set<string>(ALLOWED_BROWSER_VIEW_URL_SCHEMES);
const sharedPreferenceArea: Record<SharedPreferenceKey, 'local' | 'session'> = {
  'editor.highlight': 'session',
  'json.viewMode': 'local',
  'json.shortcuts': 'local',
  'code.shortcuts': 'local',
};
const sharedPreferenceSlots = new Set(['requestImport', 'requestCases']);

function invalid(message: string): never {
  throw new BundleError('BUNDLE_INVALID', message);
}

function fields(
  value: unknown,
  keys: string[],
  label: string,
): asserts value is Record<string, unknown> {
  if (!isJsonObject(value) || Object.keys(value).some(key => !keys.includes(key)))
    invalid(`Invalid ${label} structure`);
}

function uiText(value: unknown): BrowserUiText {
  validateBrowserUiText(value);
  return value as BrowserUiText;
}

function cloneUiObject(input: unknown, label: string): Record<string, unknown> {
  try {
    return clonePresetDefaults(input);
  } catch {
    invalid(`Expected a JSON object for ${label}`);
  }
}

function validateHttpPermissionOrigin(value: unknown): string {
  let normalized: string;
  try {
    normalized = validateInstallationOrigin(value);
  } catch {
    invalid('Permission must be a valid HTTP(S) origin pattern');
  }
  if (!normalized.startsWith('https://') && !normalized.startsWith('http://'))
    invalid('Permission must use http:// or https://');
  return normalized;
}

function requireSettingRef(manifest: BundleManifest, value: unknown, label: string): string {
  if (typeof value !== 'string' || !Object.hasOwn(manifest.contributions?.settings ?? {}, value))
    invalid(`${label} must reference a declared bundle setting`);
  return value;
}

function requireAuthRef(manifest: BundleManifest, value: unknown, label: string): string {
  if (typeof value !== 'string' || !Object.hasOwn(manifest.contributions?.auth ?? {}, value))
    invalid(`${label} must reference a declared bundle auth entry`);
  return value;
}

function validateHookName(value: unknown, label: string): string {
  if (typeof value !== 'string' || !hookPattern.test(value))
    invalid(`${label} must specify a valid hook name`);
  return value;
}

function requireBrowserHook(manifest: BundleManifest, value: unknown, label: string): string {
  const bindings = manifest.contributions?.runtimes?.browser?.extension?.bindings ?? {};
  if (typeof value !== 'string' || !hookPattern.test(value) || !Object.hasOwn(bindings, value))
    invalid(`${label} must reference a hook bound by the bundle browser runtime`);
  return value;
}

function validateActions(
  value: unknown,
  manifest: BundleManifest,
  label: string,
): Record<string, SandboxViewAction> {
  if (!isJsonObject(value) || Object.keys(value).length > 32) invalid(`Invalid ${label} actions`);
  const result: Record<string, SandboxViewAction> = {};
  for (const [name, raw] of Object.entries(value)) {
    if (!identifierPattern.test(name)) invalid(`Invalid ${label} action name: ${name}`);
    fields(raw, ['hook', 'settingRef', 'disabledResult'], `${label} action`);
    const hook = requireBrowserHook(manifest, raw.hook, `${label} action ${name}`);
    const action: SandboxViewAction = { hook };
    if (raw.settingRef !== undefined)
      action.settingRef = requireSettingRef(manifest, raw.settingRef, `${label} action ${name}`);
    if (raw.disabledResult !== undefined) action.disabledResult = raw.disabledResult as JsonValue;
    result[name] = action;
  }
  return result;
}

function validateTransports(
  value: unknown,
  manifest: BundleManifest,
  label: string,
): Record<string, SandboxViewTransport> {
  if (!isJsonObject(value) || Object.keys(value).length > 8) invalid(`Invalid ${label} transports`);
  const result: Record<string, SandboxViewTransport> = {};
  for (const [name, raw] of Object.entries(value)) {
    if (!identifierPattern.test(name)) invalid(`Invalid ${label} transport name: ${name}`);
    fields(raw, ['kind', 'settingRef'], `${label} transport`);
    if (raw.kind !== 'websocket' && raw.kind !== 'eventSource')
      invalid(`Invalid ${label} transport kind`);
    result[name] = {
      kind: raw.kind,
      settingRef: requireSettingRef(manifest, raw.settingRef, `${label} transport ${name}`),
    };
  }
  return result;
}

function validatePermissionsList(
  value: unknown,
  manifest: BundleManifest,
  label: string,
): string[] {
  if (!Array.isArray(value) || value.length > 32) invalid(`Invalid ${label} permissions`);
  const bundleOrigins = manifest.permissions?.origins ?? [];
  const normalized = [...new Set(value.map(validateHttpPermissionOrigin))];
  for (const origin of normalized) {
    if (!installationOriginCovered(origin, bundleOrigins)) {
      invalid(`${label} permission ${origin} must be covered by bundle permissions.origins`);
    }
  }
  return normalized;
}

export function validateSandboxViewSpec(
  input: unknown,
  manifest: BundleManifest,
  options: { allowSharedPreferences: boolean; label: string },
): SandboxViewSpec {
  const value = cloneUiObject(input, options.label);
  fields(
    value,
    ['entry', 'actions', 'preferences', 'transports', 'authRefs', 'permissions'],
    options.label,
  );
  if (typeof value.entry !== 'string' || !Object.hasOwn(manifest.resources, value.entry))
    invalid(`${options.label} entry must reference a declared resource`);
  const result: SandboxViewSpec = {
    entry: value.entry,
    actions: validateActions(value.actions, manifest, options.label),
  };
  if (value.preferences !== undefined) {
    if (!isJsonObject(value.preferences) || Object.keys(value.preferences).length > 32)
      invalid(`Invalid ${options.label} preferences`);
    const preferences: Record<string, SandboxViewPreference> = {};
    const seenShared = new Set<string>();
    for (const [name, raw] of Object.entries(value.preferences)) {
      if (!identifierPattern.test(name)) invalid(`Invalid ${options.label} preference: ${name}`);
      fields(
        raw,
        options.allowSharedPreferences ? ['area', 'shared'] : ['area'],
        `${options.label} preference`,
      );
      if (raw.area !== undefined && raw.area !== 'local' && raw.area !== 'session')
        invalid(`Invalid ${options.label} preference area`);
      const pref: SandboxViewPreference = {};
      if (raw.area !== undefined) pref.area = raw.area;
      if (raw.shared !== undefined) {
        if (typeof raw.shared !== 'string' || !Object.hasOwn(sharedPreferenceArea, raw.shared))
          invalid(`Unsupported shared preference: ${String(raw.shared)}`);
        if (seenShared.has(raw.shared))
          invalid(`Duplicate shared preference binding: ${raw.shared}`);
        seenShared.add(raw.shared);
        const expectedArea = sharedPreferenceArea[raw.shared as SharedPreferenceKey];
        if ((raw.area ?? 'local') !== expectedArea)
          invalid(`Shared preference ${raw.shared} requires area "${expectedArea}"`);
        pref.shared = raw.shared as SharedPreferenceKey;
      }
      preferences[name] = pref;
    }
    result.preferences = preferences;
  }
  if (value.transports !== undefined)
    result.transports = validateTransports(value.transports, manifest, options.label);
  if (value.authRefs !== undefined) {
    if (!isJsonObject(value.authRefs) || Object.keys(value.authRefs).length > 16)
      invalid(`Invalid ${options.label} authRefs`);
    const authRefs: Record<string, string> = {};
    for (const [alias, ref] of Object.entries(value.authRefs)) {
      if (!identifierPattern.test(alias)) invalid(`Invalid ${options.label} auth alias: ${alias}`);
      authRefs[alias] = requireAuthRef(manifest, ref, `${options.label} authRefs.${alias}`);
    }
    result.authRefs = authRefs;
  }
  if (value.permissions !== undefined)
    result.permissions = validatePermissionsList(value.permissions, manifest, options.label);
  return result;
}

export function validateViewDefinition(
  input: unknown,
  slot: string,
  manifest: BundleManifest,
): ViewDefinition {
  const value = cloneUiObject(input, `view(${slot})`);
  fields(
    value,
    [
      'schemaVersion',
      'entry',
      'actions',
      'preferences',
      'transports',
      'authRefs',
      'permissions',
      'allowedUrlSchemes',
    ],
    `view(${slot})`,
  );
  if (value.schemaVersion !== 2) invalid(`View ${slot} requires schemaVersion 2`);
  const { schemaVersion: _v, allowedUrlSchemes, ...specInput } = value;
  const spec = validateSandboxViewSpec(specInput, manifest, {
    allowSharedPreferences: sharedPreferenceSlots.has(slot),
    label: `view(${slot})`,
  });
  let schemes: BrowserViewAllowedUrlScheme[] | undefined;
  if (allowedUrlSchemes !== undefined) {
    if (
      !Array.isArray(allowedUrlSchemes) ||
      allowedUrlSchemes.length > 4 ||
      new Set(allowedUrlSchemes).size !== allowedUrlSchemes.length ||
      allowedUrlSchemes.some(item => typeof item !== 'string' || !allowedSchemeSet.has(item))
    )
      invalid(`Invalid allowedUrlSchemes in view ${slot}`);
    schemes = allowedUrlSchemes as BrowserViewAllowedUrlScheme[];
  }
  return {
    schemaVersion: 2,
    ...spec,
    ...(schemes ? { allowedUrlSchemes: schemes } : {}),
  };
}

export function selectViews(bundles: PreparedBundle[]): Record<string, SelectedView> {
  const selected: Record<string, SelectedView> = {};
  for (const bundle of bundles) {
    const views = bundle.manifest.contributions?.ui?.views;
    if (!views) continue;
    for (const [slot, resource] of Object.entries(views)) {
      if (Object.hasOwn(selected, slot))
        throw new BundleError('BUNDLE_CONFLICT', `Multiple providers for UI view slot: ${slot}`);
      const definition = validateViewDefinition(
        readBundleJson(bundle, resource),
        slot,
        bundle.manifest,
      );
      selected[slot] = {
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
        slot,
        definition,
        html: readBundleText(bundle, definition.entry),
      };
    }
  }
  return selected;
}

export function validateHeaderWidget(
  input: unknown,
  bundle: PreparedBundle,
): { definition: HeaderWidgetDefinition; svgIcon?: string } {
  const value = cloneUiObject(input, 'header widget');
  fields(
    value,
    [
      'schemaVersion',
      'id',
      'title',
      'icon',
      'surfaces',
      'settingRef',
      'capabilities',
      'badge',
      'popover',
    ],
    'header widget',
  );
  if (
    value.schemaVersion !== 2 ||
    typeof value.id !== 'string' ||
    !identifierPattern.test(value.id)
  )
    invalid('Invalid header widget identity');
  validateBrowserUiText(value.title);

  let icon: HeaderWidgetIcon;
  let svgIcon: string | undefined;
  if (typeof value.icon === 'string') {
    if (!iconSet.has(value.icon)) invalid('Unsupported header widget icon');
    icon = value.icon as HeaderWidgetIconName;
  } else {
    fields(value.icon, ['resource'], 'header widget icon');
    const resource = value.icon.resource;
    if (typeof resource !== 'string' || !Object.hasOwn(bundle.manifest.resources, resource))
      invalid('Header widget icon must reference a declared resource');
    if (bundle.manifest.resources[resource].byteLength > MAX_HEADER_WIDGET_ICON_BYTES)
      throw new BundleError('BUNDLE_QUOTA', 'Header widget icon exceeds 8 KiB');
    svgIcon = validateHeaderWidgetSvg(readBundleText(bundle, resource));
    icon = { resource };
  }

  let surfaces: HeaderWidgetSurface[] | undefined;
  if (value.surfaces !== undefined) {
    if (
      !Array.isArray(value.surfaces) ||
      !value.surfaces.length ||
      value.surfaces.length > 4 ||
      new Set(value.surfaces).size !== value.surfaces.length ||
      value.surfaces.some(
        surface => typeof surface !== 'string' || !surfaceSet.has(surface as HeaderWidgetSurface),
      )
    )
      invalid('Invalid header widget surfaces');
    surfaces = value.surfaces as HeaderWidgetSurface[];
  }

  const settingRef =
    value.settingRef === undefined
      ? undefined
      : requireSettingRef(bundle.manifest, value.settingRef, `headerWidget(${value.id})`);

  let capabilities: HeaderWidgetCapability[] | undefined;
  if (value.capabilities !== undefined) {
    if (
      !Array.isArray(value.capabilities) ||
      value.capabilities.length > 4 ||
      new Set(value.capabilities).size !== value.capabilities.length ||
      value.capabilities.some(cap => cap !== 'pageOverlay')
    )
      invalid('Invalid header widget capabilities');
    capabilities = value.capabilities as HeaderWidgetCapability[];
  }

  let badge: HeaderWidgetBadgeConfig | undefined;
  if (value.badge !== undefined) {
    fields(value.badge, ['hook', 'placeholder', 'cacheLabel'], 'header widget badge');
    const hook = requireBrowserHook(
      bundle.manifest,
      value.badge.hook,
      `headerWidget(${value.id}).badge`,
    );
    if (value.badge.placeholder !== undefined) validateBrowserUiText(value.badge.placeholder);
    if (value.badge.cacheLabel !== undefined && typeof value.badge.cacheLabel !== 'boolean')
      invalid('Invalid header widget badge cacheLabel');
    badge = {
      hook,
      ...(value.badge.placeholder !== undefined
        ? { placeholder: uiText(value.badge.placeholder) }
        : {}),
      ...(value.badge.cacheLabel !== undefined ? { cacheLabel: value.badge.cacheLabel } : {}),
    };
  }

  fields(
    value.popover,
    [
      'entry',
      'actions',
      'preferences',
      'transports',
      'authRefs',
      'permissions',
      'trigger',
      'width',
      'maxHeight',
    ],
    'header widget popover',
  );
  const { trigger, width, maxHeight, ...specInput } = value.popover;
  if (trigger !== undefined && trigger !== 'click' && trigger !== 'hover')
    invalid('Invalid header widget popover trigger');
  if (
    width !== undefined &&
    (typeof width !== 'number' ||
      !Number.isSafeInteger(width) ||
      width < HEADER_WIDGET_MIN_WIDTH ||
      width > HEADER_WIDGET_MAX_WIDTH)
  )
    invalid('Invalid header widget popover width');
  if (
    maxHeight !== undefined &&
    (typeof maxHeight !== 'number' ||
      !Number.isSafeInteger(maxHeight) ||
      maxHeight < HEADER_WIDGET_MIN_HEIGHT ||
      maxHeight > HEADER_WIDGET_MAX_HEIGHT)
  )
    invalid('Invalid header widget popover maxHeight');

  const spec = validateSandboxViewSpec(specInput, bundle.manifest, {
    allowSharedPreferences: false,
    label: `headerWidget(${value.id}).popover`,
  });

  const popover: HeaderWidgetPopover = {
    ...(spec as Omit<SandboxViewSpec, 'preferences'>),
    ...(spec.preferences
      ? { preferences: spec.preferences as Record<string, { area?: 'local' | 'session' }> }
      : {}),
    trigger: (trigger as HeaderWidgetTrigger | undefined) ?? 'click',
    width: (width as number | undefined) ?? HEADER_WIDGET_DEFAULT_WIDTH,
    maxHeight: (maxHeight as number | undefined) ?? HEADER_WIDGET_DEFAULT_HEIGHT,
  };

  return {
    definition: {
      schemaVersion: 2,
      id: value.id,
      title: uiText(value.title),
      icon,
      ...(surfaces ? { surfaces } : {}),
      ...(settingRef ? { settingRef } : {}),
      ...(capabilities ? { capabilities } : {}),
      ...(badge ? { badge } : {}),
      popover,
    },
    svgIcon,
  };
}

export function selectHeaderWidgets(bundles: PreparedBundle[]): SelectedHeaderWidget[] {
  const selected: SelectedHeaderWidget[] = [];
  const keys = new Set<string>();
  for (const bundle of bundles) {
    for (const resource of bundle.manifest.contributions?.ui?.headerWidgets ?? []) {
      const { definition, svgIcon } = validateHeaderWidget(
        readBundleJson(bundle, resource),
        bundle,
      );
      const key = `${bundle.manifest.id}:${definition.id}`;
      if (keys.has(key))
        throw new BundleError('BUNDLE_CONFLICT', `Duplicate header widget key: ${key}`);
      keys.add(key);
      if (selected.length >= MAX_HEADER_WIDGETS)
        throw new BundleError('BUNDLE_QUOTA', `Header widget count exceeds ${MAX_HEADER_WIDGETS}`);
      selected.push({
        key,
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
        definition,
        html: readBundleText(bundle, definition.popover.entry),
        ...(svgIcon !== undefined ? { svgIcon } : {}),
      });
    }
  }
  return selected;
}

export function validateController(
  input: unknown,
  id: string,
  manifest: BundleManifest,
): ControllerDefinition {
  const value = cloneUiObject(input, `controller(${id})`);
  fields(
    value,
    ['schemaVersion', 'entry', 'actions', 'transports', 'permissions'],
    `controller(${id})`,
  );
  if (value.schemaVersion !== 2) invalid(`Controller ${id} requires schemaVersion 2`);
  if (typeof value.entry !== 'string' || !Object.hasOwn(manifest.resources, value.entry))
    invalid(`Controller ${id} entry must reference a declared resource`);
  return {
    schemaVersion: 2,
    entry: value.entry,
    actions: validateActions(value.actions, manifest, `controller(${id})`),
    ...(value.transports !== undefined
      ? { transports: validateTransports(value.transports, manifest, `controller(${id})`) }
      : {}),
    ...(value.permissions !== undefined
      ? { permissions: validatePermissionsList(value.permissions, manifest, `controller(${id})`) }
      : {}),
  };
}

export function selectControllers(bundles: PreparedBundle[]): Record<string, SelectedController> {
  const selected: Record<string, SelectedController> = {};
  for (const bundle of bundles) {
    const controllers = bundle.manifest.contributions?.controllers;
    if (!controllers) continue;
    for (const [id, resource] of Object.entries(controllers)) {
      if (Object.hasOwn(selected, id))
        throw new BundleError('BUNDLE_CONFLICT', `Multiple providers for controller: ${id}`);
      const definition = validateController(readBundleJson(bundle, resource), id, bundle.manifest);
      selected[id] = {
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
        id,
        definition,
        html: readBundleText(bundle, definition.entry),
      };
    }
  }
  return selected;
}

export function validateControl(input: unknown, manifest?: BundleManifest): ControlDefinition {
  const value = cloneUiObject(input, 'UI control');
  fields(
    value,
    [
      'schemaVersion',
      'id',
      'kind',
      'scope',
      'label',
      'description',
      'settingRef',
      'aliases',
      'defaultValue',
      'messages',
      'options',
      'hook',
    ],
    'UI control',
  );
  if (
    value.schemaVersion !== 2 ||
    typeof value.id !== 'string' ||
    !identifierPattern.test(value.id) ||
    (value.kind !== 'segmented' && value.kind !== 'action') ||
    (value.scope !== 'tab' && value.scope !== 'global')
  )
    invalid('Invalid UI control declaration');
  validateBrowserUiText(value.label);
  if (value.description !== undefined) validateBrowserUiText(value.description);
  const settingRef =
    value.settingRef === undefined
      ? undefined
      : manifest
        ? requireSettingRef(manifest, value.settingRef, `control(${value.id})`)
        : validateServiceSettingKey(value.settingRef, `control(${value.id})`);
  if (
    value.aliases !== undefined &&
    (!Array.isArray(value.aliases) ||
      value.aliases.length > 8 ||
      new Set(value.aliases).size !== value.aliases.length ||
      value.aliases.some(alias => typeof alias !== 'string' || !identifierPattern.test(alias)))
  )
    invalid('Invalid UI control aliases');

  if (value.messages !== undefined) {
    fields(value.messages, ['changed', 'failed'], 'UI control messages');
    validateBrowserUiText(value.messages.changed);
    validateBrowserUiText(value.messages.failed);
  }

  let options: ControlOption[] | undefined;
  let hook: string | undefined;
  if (value.kind === 'segmented') {
    if (value.hook !== undefined) invalid('Segmented control cannot declare a top-level hook');
    if (typeof value.defaultValue !== 'string' || !identifierPattern.test(value.defaultValue))
      invalid('Segmented control requires defaultValue');
    if (!Array.isArray(value.options) || value.options.length < 2 || value.options.length > 8)
      invalid('Segmented control requires 2–8 options');
    const seen = new Set<string>();
    let hasNetworkRoutes = false;
    options = value.options.map(raw => {
      fields(raw, ['value', 'label', 'effect'], 'segmented control option');
      if (
        typeof raw.value !== 'string' ||
        !identifierPattern.test(raw.value) ||
        seen.has(raw.value)
      )
        invalid('Invalid segmented control option value');
      seen.add(raw.value);
      validateBrowserUiText(raw.label);
      if (!isJsonObject(raw.effect)) invalid('Invalid control option effect');
      let effect: ControlOptionEffect;
      if (raw.effect.kind === 'networkRoutes') {
        fields(raw.effect, ['kind', 'plan'], 'networkRoutes effect');
        hasNetworkRoutes = true;
        try {
          effect = { kind: 'networkRoutes', plan: parseNetworkRoutePlan(raw.effect.plan) };
        } catch {
          invalid('Invalid control network route plan');
        }
      } else if (raw.effect.kind === 'hook') {
        fields(raw.effect, ['kind', 'hook'], 'hook effect');
        effect = {
          kind: 'hook',
          hook: manifest
            ? requireBrowserHook(manifest, raw.effect.hook, `control(${value.id})`)
            : validateHookName(raw.effect.hook, `control(${value.id})`),
        };
      } else {
        invalid('Unsupported control option effect kind');
      }
      return { value: raw.value, label: uiText(raw.label), effect };
    });
    if (!seen.has(value.defaultValue))
      invalid('Segmented control defaultValue must match an option');
    if (hasNetworkRoutes) {
      const defaultOption = options.find(opt => opt.value === value.defaultValue)!;
      if (
        defaultOption.effect.kind !== 'networkRoutes' ||
        defaultOption.effect.plan.routes.length > 0
      )
        invalid('Network-route control default option must clear network routes');
    }
  } else {
    if (value.options !== undefined || value.defaultValue !== undefined)
      invalid('Action control cannot declare options or defaultValue');
    hook = manifest
      ? requireBrowserHook(manifest, value.hook, `action control(${value.id})`)
      : validateHookName(value.hook, `action control(${value.id})`);
  }

  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_REQUEST_UI_BYTES)
    throw new BundleError('BUNDLE_QUOTA', 'UI control exceeds 64 KiB');

  return {
    schemaVersion: 2,
    id: value.id,
    kind: value.kind,
    scope: value.scope,
    label: uiText(value.label),
    ...(value.description !== undefined ? { description: uiText(value.description) } : {}),
    ...(settingRef ? { settingRef } : {}),
    ...(value.aliases !== undefined ? { aliases: value.aliases as string[] } : {}),
    ...(value.defaultValue !== undefined ? { defaultValue: value.defaultValue as string } : {}),
    ...(value.messages !== undefined
      ? {
          messages: {
            changed: uiText((value.messages as Record<string, unknown>).changed),
            failed: uiText((value.messages as Record<string, unknown>).failed),
          },
        }
      : {}),
    ...(options ? { options } : {}),
    ...(hook ? { hook } : {}),
  };
}

/** Selects UI controls across bundles while enforcing the exclusive networkRoutes resource lock. */
export function selectControls(bundles: PreparedBundle[]): SelectedControl[] {
  const selected: SelectedControl[] = [];
  const ids = new Set<string>();
  let networkRoutesOwner: string | undefined;
  for (const bundle of bundles) {
    for (const resource of bundle.manifest.contributions?.ui?.controls ?? []) {
      const definition = validateControl(readBundleJson(bundle, resource), bundle.manifest);
      if (ids.has(definition.id))
        throw new BundleError('BUNDLE_CONFLICT', `Duplicate UI control ID: ${definition.id}`);
      ids.add(definition.id);
      const usesNetworkRoutes =
        definition.options?.some(option => option.effect.kind === 'networkRoutes') ?? false;
      if (usesNetworkRoutes) {
        if (networkRoutesOwner)
          throw new BundleError(
            'BUNDLE_CONFLICT',
            'Browser networkRoutes control has multiple providers',
          );
        networkRoutesOwner = `${bundle.manifest.id}:${definition.id}`;
      }
      selected.push({ bundleId: bundle.manifest.id, revision: bundle.revision, definition });
    }
  }
  return selected;
}

function validateFieldDecorator(
  decorator: unknown,
  manifest: BundleManifest,
): ExtensionFieldDecorator {
  fields(
    decorator,
    [
      'target',
      'name',
      'kind',
      'setting',
      'template',
      'title',
      'windowMs',
      'operation',
      'copyable',
      'headerCopy',
      'copyTitle',
    ],
    'field decorator',
  );
  if (
    !['queryParam', 'requestHeader', 'responseHeader'].includes(decorator.target as string) ||
    typeof decorator.name !== 'string' ||
    !/^[a-zA-Z0-9_.-]{1,128}$/.test(decorator.name) ||
    !['linkTemplate', 'metadataLookup', 'copyBadge'].includes(decorator.kind as string)
  )
    invalid('Invalid field decorator target or kind');
  if (decorator.setting !== undefined)
    requireSettingRef(manifest, decorator.setting, `fieldDecorator(${decorator.name})`);
  if (decorator.title !== undefined) validateBrowserUiText(decorator.title);
  if (decorator.copyTitle !== undefined) validateBrowserUiText(decorator.copyTitle);
  if (decorator.copyable !== undefined && typeof decorator.copyable !== 'boolean')
    invalid('Invalid field decorator copyable');
  if (decorator.headerCopy !== undefined && typeof decorator.headerCopy !== 'boolean')
    invalid('Invalid field decorator headerCopy');
  if (
    decorator.windowMs !== undefined &&
    (typeof decorator.windowMs !== 'number' ||
      !Number.isSafeInteger(decorator.windowMs) ||
      decorator.windowMs < 0 ||
      decorator.windowMs > 86_400_000)
  )
    invalid('Invalid field decorator windowMs');
  if (decorator.kind === 'linkTemplate') {
    if (typeof decorator.template !== 'string' || !decorator.template.includes('{value}'))
      invalid('Link template decorator requires {value}');
    const sample = decorator.template
      .replaceAll('{value}', 'sample')
      .replaceAll('{startTime}', '0')
      .replaceAll('{endTime}', '1');
    browserUiHttpUrl(sample, { allowFragment: true });
  }
  if (decorator.kind === 'metadataLookup') {
    if (
      typeof decorator.operation !== 'string' ||
      !Object.hasOwn(manifest.contributions?.operations ?? {}, decorator.operation)
    )
      invalid('Metadata lookup decorator must reference an operation in the same bundle');
  }
  return decorator as unknown as ExtensionFieldDecorator;
}

export function validateRequestUi(input: unknown, manifest: BundleManifest): RequestUiContribution {
  const value = cloneUiObject(input, 'request UI contribution');
  fields(
    value,
    ['schemaVersion', 'apiLink', 'fieldDecorators', 'detailSections', 'actions', 'caseSaver'],
    'request UI contribution',
  );
  if (value.schemaVersion !== 2) invalid('Request UI contribution requires schemaVersion 2');
  const result: RequestUiContribution = { schemaVersion: 2 };

  if (value.apiLink !== undefined) {
    fields(
      value.apiLink,
      ['settingRef', 'url', 'query', 'apiParameter', 'versionParameter', 'title'],
      'request apiLink',
    );
    const url = browserUiHttpUrl(value.apiLink.url);
    if (typeof value.apiLink.apiParameter !== 'string' || !value.apiLink.apiParameter.trim())
      invalid('apiLink requires apiParameter');
    if (
      value.apiLink.versionParameter !== undefined &&
      (typeof value.apiLink.versionParameter !== 'string' || !value.apiLink.versionParameter.trim())
    )
      invalid('Invalid apiLink versionParameter');
    if (value.apiLink.query !== undefined) {
      if (
        !isJsonObject(value.apiLink.query) ||
        Object.keys(value.apiLink.query).length > 16 ||
        Object.values(value.apiLink.query).some(v => typeof v !== 'string')
      )
        invalid('Invalid apiLink query');
    }
    validateBrowserUiText(value.apiLink.title);
    result.apiLink = {
      url,
      apiParameter: value.apiLink.apiParameter,
      title: uiText(value.apiLink.title),
      ...(value.apiLink.settingRef !== undefined
        ? { settingRef: requireSettingRef(manifest, value.apiLink.settingRef, 'request.apiLink') }
        : {}),
      ...(value.apiLink.query !== undefined
        ? { query: value.apiLink.query as Record<string, string> }
        : {}),
      ...(value.apiLink.versionParameter !== undefined
        ? { versionParameter: value.apiLink.versionParameter as string }
        : {}),
    };
  }

  if (value.fieldDecorators !== undefined) {
    if (!Array.isArray(value.fieldDecorators) || value.fieldDecorators.length > 32)
      invalid('Invalid request fieldDecorators');
    result.fieldDecorators = value.fieldDecorators.map(item =>
      validateFieldDecorator(item, manifest),
    );
  }

  if (value.detailSections !== undefined) {
    if (!Array.isArray(value.detailSections) || value.detailSections.length > 8)
      invalid('Invalid request detailSections');
    const seenIds = new Set<string>();
    result.detailSections = value.detailSections.map(raw => {
      fields(
        raw,
        ['id', 'title', 'toggleLabel', 'notFound', 'hook', 'settingRef', 'auth'],
        'request detailSection',
      );
      if (typeof raw.id !== 'string' || !identifierPattern.test(raw.id) || seenIds.has(raw.id))
        invalid('Invalid or duplicate detailSection ID');
      seenIds.add(raw.id);
      validateBrowserUiText(raw.title);
      validateBrowserUiText(raw.toggleLabel);
      validateBrowserUiText(raw.notFound);
      const hook = requireBrowserHook(manifest, raw.hook, `detailSection(${raw.id})`);
      const settingRef =
        raw.settingRef === undefined
          ? undefined
          : requireSettingRef(manifest, raw.settingRef, `detailSection(${raw.id})`);
      let auth: RequestDetailSection['auth'];
      if (raw.auth !== undefined) {
        fields(raw.auth, ['authRef', 'requiredMessage', 'errorIncludes'], 'detailSection auth');
        const authRef = requireAuthRef(manifest, raw.auth.authRef, `detailSection(${raw.id}).auth`);
        validateBrowserUiText(raw.auth.requiredMessage);
        if (
          !Array.isArray(raw.auth.errorIncludes) ||
          !raw.auth.errorIncludes.length ||
          raw.auth.errorIncludes.length > 16 ||
          raw.auth.errorIncludes.some(item => typeof item !== 'string' || !item.trim())
        )
          invalid('Invalid detailSection auth.errorIncludes');
        auth = {
          authRef,
          requiredMessage: uiText(raw.auth.requiredMessage),
          errorIncludes: raw.auth.errorIncludes as string[],
        };
      }
      return {
        id: raw.id,
        title: uiText(raw.title),
        toggleLabel: uiText(raw.toggleLabel),
        notFound: uiText(raw.notFound),
        hook,
        ...(settingRef ? { settingRef } : {}),
        ...(auth ? { auth } : {}),
      };
    });
  }

  if (value.actions !== undefined) {
    if (!Array.isArray(value.actions) || value.actions.length > 8)
      invalid('Invalid request toolbar actions');
    const seenIds = new Set<string>();
    result.actions = value.actions.map(raw => {
      fields(raw, ['id', 'title', 'icon', 'hook', 'settingRef'], 'request toolbar action');
      if (typeof raw.id !== 'string' || !identifierPattern.test(raw.id) || seenIds.has(raw.id))
        invalid('Invalid or duplicate request action ID');
      seenIds.add(raw.id);
      validateBrowserUiText(raw.title);
      if (raw.icon !== undefined && (typeof raw.icon !== 'string' || !iconSet.has(raw.icon)))
        invalid('Unsupported request action icon');
      const hook = requireBrowserHook(manifest, raw.hook, `request.action(${raw.id})`);
      const settingRef =
        raw.settingRef === undefined
          ? undefined
          : requireSettingRef(manifest, raw.settingRef, `request.action(${raw.id})`);
      return {
        id: raw.id,
        title: uiText(raw.title),
        ...(raw.icon !== undefined ? { icon: raw.icon as HeaderWidgetIconName } : {}),
        hook,
        ...(settingRef ? { settingRef } : {}),
      };
    });
  }

  if (value.caseSaver !== undefined) {
    fields(
      value.caseSaver,
      ['settingRef', 'listHook', 'saveHook', 'identityOperation'],
      'request caseSaver',
    );
    const listHook = requireBrowserHook(
      manifest,
      value.caseSaver.listHook,
      'request.caseSaver.listHook',
    );
    const saveHook = requireBrowserHook(
      manifest,
      value.caseSaver.saveHook,
      'request.caseSaver.saveHook',
    );
    const settingRef =
      value.caseSaver.settingRef === undefined
        ? undefined
        : requireSettingRef(manifest, value.caseSaver.settingRef, 'request.caseSaver');
    if (
      value.caseSaver.identityOperation !== undefined &&
      (typeof value.caseSaver.identityOperation !== 'string' ||
        !Object.hasOwn(manifest.contributions?.operations ?? {}, value.caseSaver.identityOperation))
    )
      invalid('request.caseSaver.identityOperation must reference an operation in the same bundle');
    result.caseSaver = {
      listHook,
      saveHook,
      ...(settingRef ? { settingRef } : {}),
      ...(value.caseSaver.identityOperation !== undefined
        ? { identityOperation: value.caseSaver.identityOperation as string }
        : {}),
    };
  }

  return result;
}

export function selectRequestUi(bundles: PreparedBundle[]): SelectedRequestUi {
  const result: SelectedRequestUi = {
    fieldDecorators: [],
    detailSections: [],
    actions: [],
  };
  const decoratorKeys = new Set<string>();
  for (const bundle of bundles) {
    const resource = bundle.manifest.contributions?.ui?.request;
    if (!resource) continue;
    const definition = validateRequestUi(readBundleJson(bundle, resource), bundle.manifest);
    if (definition.apiLink) {
      if (result.apiLink)
        throw new BundleError('BUNDLE_CONFLICT', 'Multiple providers for request apiLink');
      result.apiLink = {
        ...definition.apiLink,
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
      };
    }
    if (definition.caseSaver) {
      if (result.caseSaver)
        throw new BundleError('BUNDLE_CONFLICT', 'Multiple providers for request caseSaver');
      result.caseSaver = {
        ...definition.caseSaver,
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
      };
    }
    for (const decorator of definition.fieldDecorators ?? []) {
      const key = `${decorator.target}:${decorator.name.toLowerCase()}`;
      if (decoratorKeys.has(key))
        throw new BundleError('BUNDLE_CONFLICT', `Multiple field decorators for ${key}`);
      decoratorKeys.add(key);
      result.fieldDecorators.push({ ...decorator, bundleId: bundle.manifest.id });
    }
    for (const section of definition.detailSections ?? []) {
      result.detailSections.push({
        ...section,
        key: `${bundle.manifest.id}:${section.id}`,
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
      });
    }
    for (const action of definition.actions ?? []) {
      result.actions.push({
        ...action,
        key: `${bundle.manifest.id}:${action.id}`,
        bundleId: bundle.manifest.id,
        revision: bundle.revision,
      });
    }
  }
  return result;
}

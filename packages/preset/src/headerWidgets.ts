import {
  BundleError,
  MAX_REQUEST_UI_BYTES,
  readBundleJson,
  readBundleText,
  validateBundleManifest,
  type PreparedBundle,
} from './bundle.js';
import { clonePresetDefaults, isJsonObject } from './manifest.js';
import type { JsonObject } from './types.js';
import { browserUiHttpUrl, validateBrowserUiText, type BrowserUiText } from './requestUi.js';
import { validateInstallationOrigin } from './installation.js';
import type { BrowserViewAction, BrowserViewTransport } from './browserViews.js';

export const HEADER_WIDGET_ICONS = [
  'user',
  'user-round',
  'users',
  'key',
  'shield',
  'globe',
  'sparkles',
  'sliders',
  'layers',
  'zap',
  'bell',
  'plug',
  'wrench',
  'terminal',
  'tag',
  'bookmark',
  'link',
  'database',
  'activity',
  'check-circle',
  'info',
] as const;

export type HeaderWidgetIconName = (typeof HEADER_WIDGET_ICONS)[number];
export type HeaderWidgetIcon = HeaderWidgetIconName | { resource: string };
export type HeaderWidgetSurface = 'popup' | 'panel';
export type HeaderWidgetTone = 'default' | 'active' | 'warning' | 'error';
export type HeaderWidgetTrigger = 'click' | 'hover';

export const MAX_HEADER_WIDGETS_PER_BUNDLE = 4;
export const MAX_HEADER_WIDGETS = 8;
export const MAX_HEADER_WIDGET_ICON_BYTES = 8 * 1024;
export const HEADER_WIDGET_MIN_WIDTH = 220;
export const HEADER_WIDGET_MAX_WIDTH = 420;
export const HEADER_WIDGET_DEFAULT_WIDTH = 288;
export const HEADER_WIDGET_MIN_HEIGHT = 84;
export const HEADER_WIDGET_MAX_HEIGHT = 480;
export const HEADER_WIDGET_DEFAULT_HEIGHT = 420;

export interface HeaderWidgetBadgeConfig {
  hook: string;
  placeholder?: BrowserUiText;
  cacheLabel?: boolean;
}

export interface HeaderWidgetPopoverDefinition {
  entry: string;
  actions: Record<string, BrowserViewAction>;
  preferences?: Record<string, { area?: 'local' | 'session' }>;
  transports?: Record<string, BrowserViewTransport>;
  logins?: Record<string, { url: string; title: BrowserUiText; size?: 'default' | 'fullscreen' }>;
  trigger?: HeaderWidgetTrigger;
  width?: number;
  maxHeight?: number;
  permissions?: string[];
}

export interface HeaderWidgetDefinition {
  schemaVersion: 1;
  id: string;
  title: BrowserUiText;
  icon: HeaderWidgetIcon;
  surfaces?: HeaderWidgetSurface[];
  setting?: string;
  badge?: HeaderWidgetBadgeConfig;
  popover: HeaderWidgetPopoverDefinition;
}

export interface SelectedHeaderWidget {
  key: string;
  bundleId: string;
  revision: string;
  definition: HeaderWidgetDefinition;
  html: string;
  svgIcon?: string;
}

export interface HeaderWidgetCookieScope {
  name: string;
  domain: string;
}

export interface HeaderWidgetBadgeState {
  label?: string;
  tooltip?: string;
  tone?: HeaderWidgetTone;
  watchCookies?: HeaderWidgetCookieScope[];
}

const identifier = /^[a-z][a-zA-Z0-9_.-]{0,79}$/;
const hookPattern = /^[a-z][a-zA-Z0-9_.-]{0,127}$/;
const settingPattern = /^[a-z][a-zA-Z0-9_-]{0,72}Enabled$/;
const resourcePattern = /^[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,255}$/;
const reservedSettings = new Set([
  'agentEnabled',
  'sseMonitoringEnabled',
  'agentFloatingButtonEnabled',
]);
const iconSet = new Set<string>(HEADER_WIDGET_ICONS);
const toneSet = new Set<string>(['default', 'active', 'warning', 'error']);

function invalid(message: string): never {
  throw new BundleError('BUNDLE_INVALID', message);
}

function fields(value: unknown, keys: string[]): asserts value is JsonObject {
  if (!isJsonObject(value) || Object.keys(value).some(key => !keys.includes(key)))
    invalid('Invalid header widget structure');
}

function entries(value: unknown, limit: number): Array<[string, unknown]> {
  if (
    !isJsonObject(value) ||
    Object.keys(value).length > limit ||
    Object.keys(value).some(key => !identifier.test(key))
  )
    invalid('Invalid header widget entries');
  return Object.entries(value);
}

function safeResourcePath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !resourcePattern.test(value) ||
    value.split('/').some(part => !part || part === '.' || part === '..')
  )
    invalid('Invalid header widget resource path');
  return value;
}

function validateSetting(value: unknown): string {
  if (typeof value !== 'string' || !settingPattern.test(value) || reservedSettings.has(value))
    invalid('Invalid header widget setting');
  return value;
}

function validatePermissionOrigin(value: unknown): string {
  let normalized: string;
  try {
    normalized = validateInstallationOrigin(value);
  } catch {
    invalid('Header widget permission must be a valid HTTP(S) origin pattern');
  }
  if (!normalized.startsWith('https://') && !normalized.startsWith('http://'))
    invalid('Header widget permission must use http:// or https://');
  return normalized;
}

export function validateHeaderWidgetSvg(svg: string): string {
  const trimmed = svg.trim();
  if (!trimmed) invalid('Header widget SVG icon must not be empty');
  if (new TextEncoder().encode(trimmed).byteLength > MAX_HEADER_WIDGET_ICON_BYTES)
    throw new BundleError('BUNDLE_QUOTA', 'Header widget SVG icon exceeds 8 KiB');
  if (!/^<svg\b/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed))
    invalid('Header widget icon resource must be an SVG element');
  if ((trimmed.match(/<svg\b/gi) ?? []).length !== 1)
    invalid('Header widget SVG icon must contain a single root <svg> element');
  if (
    /<!(?:DOCTYPE|ENTITY|\[CDATA\[)|<\?/i.test(trimmed) ||
    /<(?:script|foreignObject|iframe|object|embed|style|animate\w*|set|use|image|feImage)\b/i.test(
      trimmed,
    ) ||
    /\b(?:on[a-z]+|style)\s*=/i.test(trimmed) ||
    /\b(?:href|xlink:href)\s*=/i.test(trimmed) ||
    /url\s*\(\s*['"]?\s*(?:https?:|data:|javascript:|vbscript:)/i.test(trimmed) ||
    /(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/i.test(trimmed)
  )
    invalid('Header widget SVG icon contains disallowed active or external content');
  return trimmed;
}

/** Validates a standalone header widget declaration; bundle resource ownership is checked during selection. */
export function validateHeaderWidget(input: unknown): HeaderWidgetDefinition {
  const value = clonePresetDefaults(input);
  fields(value, [
    'schemaVersion',
    'id',
    'title',
    'icon',
    'surfaces',
    'setting',
    'badge',
    'popover',
  ]);
  if (value.schemaVersion !== 1 || typeof value.id !== 'string' || !identifier.test(value.id))
    invalid('Invalid header widget identity');
  validateBrowserUiText(value.title);
  if (typeof value.icon === 'string') {
    if (!iconSet.has(value.icon)) invalid('Unsupported header widget icon');
  } else {
    fields(value.icon, ['resource']);
    const iconPath = safeResourcePath(value.icon.resource);
    if (!iconPath.toLowerCase().endsWith('.svg'))
      invalid('Header widget icon resource must be an SVG file');
  }
  if (value.surfaces !== undefined) {
    if (
      !Array.isArray(value.surfaces) ||
      !value.surfaces.length ||
      value.surfaces.length > 2 ||
      new Set(value.surfaces).size !== value.surfaces.length ||
      value.surfaces.some(surface => surface !== 'popup' && surface !== 'panel')
    )
      invalid('Invalid header widget surfaces');
  }
  if (value.setting !== undefined) validateSetting(value.setting);
  if (value.badge !== undefined) {
    fields(value.badge, ['hook', 'placeholder', 'cacheLabel']);
    if (typeof value.badge.hook !== 'string' || !hookPattern.test(value.badge.hook))
      invalid('Invalid header widget badge hook');
    if (value.badge.placeholder !== undefined) validateBrowserUiText(value.badge.placeholder);
    if (value.badge.cacheLabel !== undefined && typeof value.badge.cacheLabel !== 'boolean')
      invalid('Invalid header widget badge cacheLabel');
  }
  fields(value.popover, [
    'entry',
    'actions',
    'preferences',
    'transports',
    'logins',
    'trigger',
    'width',
    'maxHeight',
    'permissions',
  ]);
  if (
    value.popover.trigger !== undefined &&
    value.popover.trigger !== 'click' &&
    value.popover.trigger !== 'hover'
  )
    invalid('Header widget popover trigger must be click or hover');
  safeResourcePath(value.popover.entry);
  for (const [, action] of entries(value.popover.actions, 32)) {
    fields(action, ['hook', 'setting', 'disabledResult']);
    if (typeof action.hook !== 'string' || !hookPattern.test(action.hook))
      invalid('Invalid header widget popover action hook');
    if (action.setting !== undefined) validateSetting(action.setting);
    if ((action.setting === undefined) !== (action.disabledResult === undefined))
      invalid('A guarded header widget action requires its disabled result');
  }
  if (value.popover.preferences !== undefined) {
    for (const [, preference] of entries(value.popover.preferences, 32)) {
      fields(preference, ['area']);
      if (
        preference.area !== undefined &&
        preference.area !== 'local' &&
        preference.area !== 'session'
      )
        invalid('Invalid header widget preference area');
    }
  }
  if (value.popover.transports !== undefined) {
    for (const [, transport] of entries(value.popover.transports, 16)) {
      fields(transport, ['kind', 'setting']);
      if (transport.kind !== 'websocket' && transport.kind !== 'eventSource')
        invalid('Invalid header widget transport');
      validateSetting(transport.setting);
    }
  }
  if (value.popover.logins !== undefined) {
    for (const [, login] of entries(value.popover.logins, 16)) {
      fields(login, ['url', 'title', 'size']);
      login.url = browserUiHttpUrl(login.url);
      validateBrowserUiText(login.title);
      if (login.size !== undefined && !['default', 'fullscreen'].includes(login.size as string))
        invalid('Invalid header widget login size');
    }
  }
  if (
    value.popover.width !== undefined &&
    (typeof value.popover.width !== 'number' ||
      !Number.isSafeInteger(value.popover.width) ||
      value.popover.width < HEADER_WIDGET_MIN_WIDTH ||
      value.popover.width > HEADER_WIDGET_MAX_WIDTH)
  )
    invalid('Header widget popover width must be an integer between 220 and 420');
  if (
    value.popover.maxHeight !== undefined &&
    (typeof value.popover.maxHeight !== 'number' ||
      !Number.isSafeInteger(value.popover.maxHeight) ||
      value.popover.maxHeight < HEADER_WIDGET_MIN_HEIGHT ||
      value.popover.maxHeight > HEADER_WIDGET_MAX_HEIGHT)
  )
    invalid(
      `Header widget popover maxHeight must be an integer between ${HEADER_WIDGET_MIN_HEIGHT} and ${HEADER_WIDGET_MAX_HEIGHT}`,
    );
  if (value.popover.permissions !== undefined) {
    if (!Array.isArray(value.popover.permissions) || value.popover.permissions.length > 16)
      invalid('Invalid header widget permissions');
    const normalizedPermissions = value.popover.permissions.map(validatePermissionOrigin);
    if (new Set(normalizedPermissions).size !== normalizedPermissions.length)
      invalid('Invalid header widget permissions');
    value.popover.permissions = normalizedPermissions;
  }
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_REQUEST_UI_BYTES)
    throw new BundleError('BUNDLE_QUOTA', 'Header widget definition exceeds 64 KiB');
  return value as unknown as HeaderWidgetDefinition;
}

export function validateBundleHeaderWidgets(bundle: PreparedBundle): SelectedHeaderWidget[] {
  const resources = bundle.manifest.contributions?.headerWidgets;
  if (!resources?.length) return [];
  if (resources.length > MAX_HEADER_WIDGETS_PER_BUNDLE)
    throw new BundleError('BUNDLE_QUOTA', 'Bundle header widget count exceeds 4');
  const bindings = bundle.manifest.contributions?.browserRuntimes?.extension?.bindings ?? {};
  const ids = new Set<string>();
  const selected: SelectedHeaderWidget[] = [];
  for (const resource of resources) {
    const definition = validateHeaderWidget(readBundleJson(bundle, resource));
    if (ids.has(definition.id)) invalid('Duplicate header widget id in bundle');
    ids.add(definition.id);
    if (definition.badge && !Object.hasOwn(bindings, definition.badge.hook))
      invalid('Header widget badge hook must belong to its own browser runtime');
    if (
      Object.values(definition.popover.actions).some(
        action => !Object.hasOwn(bindings, action.hook),
      )
    )
      invalid('Header widget popover actions must belong to their own browser runtime');
    if (!Object.hasOwn(bundle.manifest.resources, definition.popover.entry))
      invalid('Header widget popover entry must be a declared resource');
    const html = readBundleText(bundle, definition.popover.entry);
    if (!html.trim()) invalid('Header widget popover entry must not be empty');
    let svgIcon: string | undefined;
    if (typeof definition.icon !== 'string') {
      if (!Object.hasOwn(bundle.manifest.resources, definition.icon.resource))
        invalid('Header widget icon must be a declared resource');
      svgIcon = validateHeaderWidgetSvg(readBundleText(bundle, definition.icon.resource));
    }
    selected.push({
      key: `${bundle.manifest.id}/${definition.id}`,
      bundleId: bundle.manifest.id,
      revision: bundle.revision,
      definition,
      html,
      ...(svgIcon ? { svgIcon } : {}),
    });
  }
  return selected;
}

/** Selects all declared header widgets across active bundles in deterministic bundle order. */
export function selectHeaderWidgets(
  bundles: PreparedBundle[],
  apiVersion?: string,
): SelectedHeaderWidget[] {
  const selected: SelectedHeaderWidget[] = [];
  for (const bundle of bundles) {
    if (apiVersion !== undefined) validateBundleManifest(bundle.manifest, apiVersion);
    const items = validateBundleHeaderWidgets(bundle);
    selected.push(...items);
    if (selected.length > MAX_HEADER_WIDGETS)
      throw new BundleError('BUNDLE_QUOTA', 'Active header widget count exceeds 8');
  }
  return selected;
}

export function validateHeaderWidgetBadgeState(input: unknown): HeaderWidgetBadgeState {
  if (!isJsonObject(input)) throw new Error('Invalid header widget badge state');
  const keys = Object.keys(input);
  if (keys.some(key => !['label', 'tooltip', 'tone', 'watchCookies'].includes(key)))
    throw new Error('Unexpected header widget badge state field');
  const result: HeaderWidgetBadgeState = {};
  if (input.label !== undefined) {
    if (typeof input.label !== 'string') throw new Error('Invalid header widget badge label');
    const label = input.label.trim();
    if (label.length > 64) throw new Error('Header widget badge label exceeds 64 characters');
    result.label = label;
  }
  if (input.tooltip !== undefined) {
    if (typeof input.tooltip !== 'string' || input.tooltip.length > 256)
      throw new Error('Invalid header widget badge tooltip');
    result.tooltip = input.tooltip;
  }
  if (input.tone !== undefined) {
    if (typeof input.tone !== 'string' || !toneSet.has(input.tone))
      throw new Error('Invalid header widget badge tone');
    result.tone = input.tone as HeaderWidgetTone;
  }
  if (input.watchCookies !== undefined) {
    if (!Array.isArray(input.watchCookies) || input.watchCookies.length > 8)
      throw new Error('Invalid header widget badge cookie watch list');
    result.watchCookies = input.watchCookies.map(item => {
      if (
        !isJsonObject(item) ||
        Object.keys(item).some(key => key !== 'name' && key !== 'domain') ||
        typeof item.name !== 'string' ||
        !item.name ||
        item.name.length > 128 ||
        typeof item.domain !== 'string' ||
        !item.domain ||
        item.domain.length > 128
      )
        throw new Error('Invalid header widget badge cookie watch entry');
      return { name: item.name, domain: item.domain };
    });
  }
  return result;
}

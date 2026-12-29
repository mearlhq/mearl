import { BundleError } from './bundle.js';
import { isJsonObject } from './manifest.js';
import type { BrowserUiText } from './requestUi.js';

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
  'flame',
] as const;

export type HeaderWidgetIconName = (typeof HEADER_WIDGET_ICONS)[number];
export type HeaderWidgetIcon = HeaderWidgetIconName | { resource: string };
export type HeaderWidgetSurface = 'popup' | 'panel' | 'panel:requests' | 'panel:rum';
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

const toneSet = new Set<string>(['default', 'active', 'warning', 'error']);

function invalid(message: string): never {
  throw new BundleError('BUNDLE_INVALID', message);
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

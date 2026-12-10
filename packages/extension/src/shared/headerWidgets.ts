import type {
  HeaderWidgetIcon,
  HeaderWidgetTone,
  HeaderWidgetTrigger,
} from '@mearl/preset/bundles';

export const HEADER_WIDGET_BADGE_CHANGED = 'mearlHeaderWidgetBadgeChanged';
export const HEADER_WIDGET_POPOVER_SLOT = 'headerWidget' as const;

const HEADER_WIDGET_LABEL_CACHE_KEY = 'mearl.header-widget-labels';
const HEADER_WIDGET_SHELL_CACHE_KEY = 'mearl.header-widget-shells';
const HEADER_WIDGET_HEIGHT_CACHE_KEY = 'mearl.header-widget-heights';

interface LabelCacheRecord {
  scope: string;
  label: string;
}

export interface HeaderWidgetShellCacheEntry {
  key: string;
  bundleId: string;
  revision: string;
  id: string;
  title: string;
  icon: HeaderWidgetIcon;
  svgIcon?: string;
  hasBadge: boolean;
  trigger: HeaderWidgetTrigger;
  label: string;
  tooltip?: string;
  tone?: HeaderWidgetTone;
}

function readJsonMap<T>(storageKey: string): Record<string, T> {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** Synchronous display-only label snapshot for native header badges; never used for actions. */
export function readHeaderWidgetLabelCache(key: string, scope?: string): string {
  if (!scope) return '';
  const entry = readJsonMap<LabelCacheRecord>(HEADER_WIDGET_LABEL_CACHE_KEY)[key];
  return entry?.scope === scope && typeof entry.label === 'string' ? entry.label : '';
}

export function writeHeaderWidgetLabelCache(
  key: string,
  scope: string | undefined,
  label: string,
): void {
  if (!scope) return;
  try {
    const map = readJsonMap<LabelCacheRecord>(HEADER_WIDGET_LABEL_CACHE_KEY);
    if (!label) delete map[key];
    else map[key] = { scope, label };
    localStorage.setItem(HEADER_WIDGET_LABEL_CACHE_KEY, JSON.stringify(map));
  } catch {
    /* Display caching must not interrupt the UI. */
  }
}

/** Synchronous display-only shell snapshot so header triggers paint on frame 0 without layout shift. */
export function readHeaderWidgetShellCache(surface: string): HeaderWidgetShellCacheEntry[] {
  const entries = readJsonMap<HeaderWidgetShellCacheEntry[]>(HEADER_WIDGET_SHELL_CACHE_KEY)[
    surface
  ];
  return Array.isArray(entries) ? entries : [];
}

export function writeHeaderWidgetShellCache(
  surface: string,
  entries: HeaderWidgetShellCacheEntry[],
): void {
  try {
    const map = readJsonMap<HeaderWidgetShellCacheEntry[]>(HEADER_WIDGET_SHELL_CACHE_KEY);
    if (!entries.length) delete map[surface];
    else map[surface] = entries;
    localStorage.setItem(HEADER_WIDGET_SHELL_CACHE_KEY, JSON.stringify(map));
  } catch {
    /* Display caching must not interrupt the UI. */
  }
}

export function readHeaderWidgetHeightCache(key: string): number | undefined {
  const value = readJsonMap<number>(HEADER_WIDGET_HEIGHT_CACHE_KEY)[key];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function writeHeaderWidgetHeightCache(key: string, height: number): void {
  try {
    const map = readJsonMap<number>(HEADER_WIDGET_HEIGHT_CACHE_KEY);
    map[key] = height;
    localStorage.setItem(HEADER_WIDGET_HEIGHT_CACHE_KEY, JSON.stringify(map));
  } catch {
    /* Display caching must not interrupt the UI. */
  }
}

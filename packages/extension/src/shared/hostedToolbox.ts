import type {
  ToolboxDisplayMode,
  ToolboxPluginTool,
  ToolboxPluginToolLocale,
  ToolboxToolOpenResult,
} from '@mearl/browser-core';
import {
  isValidHostedToolUrl,
  parseToolboxCatalog,
  type ToolboxInstallableTool,
} from './toolboxCatalog';

export const HOSTED_TOOLBOX_STORAGE_KEY = 'mearl.toolbox.hostedInstalled.v1';
const TOOLBOX_CATALOG_CACHE_PREFIX = 'mearl-toolbox-catalog-cache:';

export interface InstalledHostedTool {
  id: string;
  plugin: string;
  title: string;
  description?: string;
  icon?: string;
  locales?: Record<string, ToolboxPluginToolLocale>;
  displayMode?: ToolboxDisplayMode;
  hostedUrl: string;
  catalogSourceId: string;
  repository: string;
  skill: string;
  installedAt: number;
}

export type ToolboxToolRuntime = 'local' | 'hosted';

export interface ResolvedToolboxTool extends ToolboxPluginTool {
  runtime: ToolboxToolRuntime;
  hostedUrl?: string;
  hasLocal?: boolean;
  hasHosted?: boolean;
  repository?: string;
  skill?: string;
}

function normalizeHostedTool(value: unknown): InstalledHostedTool | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Partial<InstalledHostedTool>;
  if (
    typeof record.id !== 'string' ||
    typeof record.plugin !== 'string' ||
    record.id !== `plugin:${record.plugin}` ||
    record.plugin === 'browser-manager' ||
    typeof record.title !== 'string' ||
    !record.title.trim() ||
    typeof record.hostedUrl !== 'string' ||
    typeof record.repository !== 'string' ||
    typeof record.skill !== 'string'
  ) {
    return null;
  }
  const hostedUrl = isValidHostedToolUrl(record.hostedUrl);
  if (!hostedUrl) return null;
  const displayMode =
    record.displayMode === 'popup' || record.displayMode === 'tab' || record.displayMode === 'both'
      ? record.displayMode
      : undefined;
  return {
    id: record.id,
    plugin: record.plugin,
    title: record.title,
    ...(typeof record.description === 'string' ? { description: record.description } : {}),
    ...(typeof record.icon === 'string' ? { icon: record.icon } : {}),
    ...(record.locales && typeof record.locales === 'object' ? { locales: record.locales } : {}),
    ...(displayMode ? { displayMode } : {}),
    hostedUrl,
    catalogSourceId:
      typeof record.catalogSourceId === 'string' ? record.catalogSourceId : 'official',
    repository: record.repository,
    skill: record.skill,
    installedAt:
      typeof record.installedAt === 'number' && Number.isFinite(record.installedAt)
        ? record.installedAt
        : 0,
  };
}

export async function readInstalledHostedTools(): Promise<InstalledHostedTool[]> {
  try {
    const stored = await chrome.storage.local.get(HOSTED_TOOLBOX_STORAGE_KEY);
    const raw = stored?.[HOSTED_TOOLBOX_STORAGE_KEY];
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const result: InstalledHostedTool[] = [];
    for (const item of raw) {
      const normalized = normalizeHostedTool(item);
      if (!normalized || seen.has(normalized.id)) continue;
      seen.add(normalized.id);
      result.push(normalized);
    }
    return result;
  } catch {
    return [];
  }
}

async function writeInstalledHostedTools(tools: InstalledHostedTool[]): Promise<void> {
  await chrome.storage.local.set({ [HOSTED_TOOLBOX_STORAGE_KEY]: tools });
}

export async function installHostedTool(
  tool: ToolboxInstallableTool,
  catalogSourceId: string,
): Promise<InstalledHostedTool[]> {
  const hostedUrl = tool.hostedUrl ? isValidHostedToolUrl(tool.hostedUrl) : null;
  if (!hostedUrl || tool.plugin === 'browser-manager') {
    throw new Error(`Tool ${tool.id} does not support hosted browser execution`);
  }
  const existing = await readInstalledHostedTools();
  const nextEntry: InstalledHostedTool = {
    id: tool.id,
    plugin: tool.plugin,
    title: tool.title,
    description: tool.description,
    icon: tool.icon,
    ...(tool.locales ? { locales: tool.locales } : {}),
    ...(tool.displayMode ? { displayMode: tool.displayMode } : {}),
    hostedUrl,
    catalogSourceId,
    repository: tool.repository,
    skill: tool.skill,
    installedAt: Date.now(),
  };
  const next = [...existing.filter(item => item.id !== tool.id), nextEntry];
  await writeInstalledHostedTools(next);
  return next;
}

export async function uninstallHostedTool(toolId: string): Promise<InstalledHostedTool[]> {
  const existing = await readInstalledHostedTools();
  const next = existing.filter(item => item.id !== toolId);
  if (next.length !== existing.length) {
    await writeInstalledHostedTools(next);
  }
  return next;
}

export async function syncHostedToolsMetadata(
  catalogTools: ToolboxInstallableTool[],
): Promise<InstalledHostedTool[]> {
  const existing = await readInstalledHostedTools();
  if (existing.length === 0 || catalogTools.length === 0) return existing;
  const byId = new Map(catalogTools.map(tool => [tool.id, tool]));
  let changed = false;
  const next = existing.map(item => {
    const match = byId.get(item.id);
    if (!match?.hostedUrl) return item;
    const hostedUrl = isValidHostedToolUrl(match.hostedUrl);
    if (!hostedUrl) return item;
    const updated: InstalledHostedTool = {
      ...item,
      title: match.title,
      description: match.description,
      icon: match.icon,
      locales: match.locales,
      displayMode: match.displayMode,
      hostedUrl,
      repository: match.repository,
      skill: match.skill,
    };
    if (JSON.stringify(updated) !== JSON.stringify(item)) changed = true;
    return updated;
  });
  if (changed) await writeInstalledHostedTools(next).catch(() => {});
  return next;
}

export async function readCachedCatalogHostedMap(): Promise<Map<string, ToolboxInstallableTool>> {
  const map = new Map<string, ToolboxInstallableTool>();
  try {
    const all = await chrome.storage.local.get(null);
    for (const [key, value] of Object.entries(all ?? {})) {
      if (!key.startsWith(TOOLBOX_CATALOG_CACHE_PREFIX) || !value) continue;
      const baseUrl = key.slice(TOOLBOX_CATALOG_CACHE_PREFIX.length);
      try {
        const parsed = parseToolboxCatalog(value, baseUrl);
        for (const tool of parsed) {
          if (tool.hostedUrl && !map.has(tool.id)) map.set(tool.id, tool);
        }
      } catch {
        // Ignore stale or invalid catalog cache entries.
      }
    }
  } catch {
    // Storage unavailable.
  }
  return map;
}

export function toHostedOpenResult(
  tool: Pick<InstalledHostedTool, 'title' | 'displayMode' | 'icon' | 'locales' | 'hostedUrl'>,
): ToolboxToolOpenResult {
  const url = isValidHostedToolUrl(tool.hostedUrl);
  if (!url) throw new Error('Invalid hosted tool URL');
  return {
    title: tool.title,
    ...(tool.displayMode ? { displayMode: tool.displayMode } : {}),
    ...(tool.icon ? { icon: tool.icon } : {}),
    ...(tool.locales ? { locales: tool.locales } : {}),
    page: {
      type: 'hosted',
      url,
    },
  };
}

export function mergeToolboxTools(
  localTools: ToolboxPluginTool[],
  hostedTools: InstalledHostedTool[],
  _options?: {
    nativeHostAvailable?: boolean;
  },
): ResolvedToolboxTool[] {
  const hostedById = new Map(hostedTools.map(tool => [tool.id, tool]));
  const seen = new Set<string>();
  const merged: ResolvedToolboxTool[] = [];

  for (const local of localTools) {
    seen.add(local.id);
    const hosted = hostedById.get(local.id);
    merged.push({
      ...local,
      runtime: 'local',
      ...(hosted?.hostedUrl ? { hostedUrl: hosted.hostedUrl } : {}),
      hasLocal: true,
      hasHosted: Boolean(hosted),
      ...(hosted ? { repository: hosted.repository, skill: hosted.skill } : {}),
    });
  }

  for (const hosted of hostedTools) {
    if (seen.has(hosted.id)) continue;
    seen.add(hosted.id);
    merged.push({
      id: hosted.id,
      plugin: hosted.plugin,
      title: hosted.title,
      order: 100,
      ...(hosted.description ? { description: hosted.description } : {}),
      ...(hosted.icon ? { icon: hosted.icon } : {}),
      ...(hosted.locales ? { locales: hosted.locales } : {}),
      ...(hosted.displayMode ? { displayMode: hosted.displayMode } : {}),
      runtime: 'hosted',
      hostedUrl: hosted.hostedUrl,
      hasLocal: false,
      hasHosted: true,
      repository: hosted.repository,
      skill: hosted.skill,
    });
  }

  return merged;
}

export async function findHostedFallbackTool(
  toolId: string,
): Promise<ToolboxToolOpenResult | null> {
  const hosted = await readInstalledHostedTools();
  const installed = hosted.find(item => item.id === toolId);
  if (installed) return toHostedOpenResult(installed);
  const catalogMap = await readCachedCatalogHostedMap();
  const fromCatalog = catalogMap.get(toolId);
  if (fromCatalog?.hostedUrl) {
    return toHostedOpenResult({
      title: fromCatalog.title,
      displayMode: fromCatalog.displayMode,
      icon: fromCatalog.icon,
      locales: fromCatalog.locales,
      hostedUrl: fromCatalog.hostedUrl,
    });
  }
  return null;
}

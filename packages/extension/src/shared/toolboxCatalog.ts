import { parseToolboxCatalogs, type ToolboxCatalogConfigs } from '@mearl/preset';
import { INSTALLATION_SITE } from './installation';
import {
  parseToolboxIcon,
  type ToolboxDisplayMode,
  type ToolboxPluginToolLocale,
} from '@mearl/browser-core';

export interface ToolboxInstallableTool {
  id: string;
  plugin: string;
  repository: string;
  skill: string;
  title: string;
  description: string;
  icon: string;
  url?: string;
  hostedUrl?: string;
  displayMode?: ToolboxDisplayMode;
  locales?: Record<string, ToolboxPluginToolLocale>;
}

export const TOOLBOX_CATALOG_URL = new URL('toolbox.json', INSTALLATION_SITE).href;
export const COMMUNITY_TOOLBOX_CATALOG_URL = new URL('toolbox-community.json', INSTALLATION_SITE)
  .href;

export function toolboxSkillSource(repository: string): string {
  return repository === 'mearlhq/mearl' ? `https://github.com/${repository}` : repository;
}

const GITHUB_SHORTHAND_PATTERN =
  /^([a-zA-Z0-9][a-zA-Z0-9_.-]*\/[a-zA-Z0-9][a-zA-Z0-9_.-]*)(?:#[a-zA-Z0-9_./-]+)?$/;
const SCP_GIT_PATTERN = /^git@([a-zA-Z0-9.-]+):([a-zA-Z0-9_./-]+)(?:#[a-zA-Z0-9_./-]+)?$/;

function stripGitSuffix(path: string): string {
  return path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
}

/** Shorten a Git repository identifier to its owner/repo path for compact display. */
export function formatToolboxRepository(repository: string): string {
  const scp = SCP_GIT_PATTERN.exec(repository);
  if (scp) {
    return stripGitSuffix(scp[2]) || repository;
  }
  const shorthand = GITHUB_SHORTHAND_PATTERN.exec(repository);
  if (shorthand) {
    return stripGitSuffix(shorthand[1]) || repository;
  }
  try {
    const parsed = new URL(repository);
    return stripGitSuffix(parsed.pathname) || repository;
  } catch {
    return stripGitSuffix(repository.split('#')[0]) || repository;
  }
}

/** Resolve a browsable HTTPS page URL for a catalog tool, if one can be safely derived. */
export function toolboxToolUrl(
  tool: Pick<ToolboxInstallableTool, 'repository' | 'skill' | 'url'>,
): string | undefined {
  if (tool.url) return validToolUrl(tool.url) ?? undefined;
  if (tool.repository === 'mearlhq/mearl') {
    return `https://github.com/mearlhq/mearl/tree/main/skills/${encodeURIComponent(tool.skill)}`;
  }
  const shorthand = GITHUB_SHORTHAND_PATTERN.exec(tool.repository);
  if (shorthand) {
    const path = stripGitSuffix(shorthand[1]);
    return path ? (validToolUrl(`https://github.com/${path}`) ?? undefined) : undefined;
  }
  const scp = SCP_GIT_PATTERN.exec(tool.repository);
  if (scp) {
    const path = stripGitSuffix(scp[2]);
    return path ? (validToolUrl(`https://${scp[1]}/${path}`) ?? undefined) : undefined;
  }
  try {
    const parsed = new URL(tool.repository);
    const path = stripGitSuffix(parsed.pathname);
    if (!path) return undefined;
    if (parsed.protocol === 'https:') {
      return validToolUrl(`https://${parsed.host}/${path}`) ?? undefined;
    }
    if (parsed.protocol === 'ssh:' && !parsed.port) {
      return validToolUrl(`https://${parsed.hostname}/${path}`) ?? undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export type ToolboxCatalogSourceKind = 'preset' | 'official' | 'community';

export interface ToolboxCatalogSource {
  id: string;
  url: string;
  label: string;
  kind: ToolboxCatalogSourceKind;
}

/** Return catalog sources in display order: preset directories, official, then community. */
export function toolboxCatalogSources(config?: ToolboxCatalogConfigs): ToolboxCatalogSource[] {
  const seen = new Set([TOOLBOX_CATALOG_URL, COMMUNITY_TOOLBOX_CATALOG_URL]);
  const presetSources: ToolboxCatalogSource[] = [];
  for (const [id, entry] of Object.entries(parseToolboxCatalogs(config))) {
    if (entry.enabled === false || !entry.url || seen.has(entry.url)) continue;
    seen.add(entry.url);
    presetSources.push({ id, url: entry.url, label: entry.label ?? id, kind: 'preset' });
  }
  return [
    ...presetSources,
    { id: 'official', url: TOOLBOX_CATALOG_URL, label: 'Official', kind: 'official' },
    {
      id: 'community',
      url: COMMUNITY_TOOLBOX_CATALOG_URL,
      label: 'Community',
      kind: 'community',
    },
  ];
}

function validRepository(value: string): boolean {
  if (value.length > 2048 || /[\s\x00-\x1f\x7f]/.test(value) || value.startsWith('-')) return false;
  if (GITHUB_SHORTHAND_PATTERN.test(value)) return true;
  if (SCP_GIT_PATTERN.test(value)) return true;
  try {
    const url = new URL(value);
    return (
      !url.password &&
      !url.search &&
      ((url.protocol === 'https:' && !url.username) ||
        (url.protocol === 'ssh:' && (!url.username || url.username === 'git'))) &&
      url.pathname.length > 1
    );
  } catch {
    return false;
  }
}

function validToolUrl(value: string): string | null {
  if (value.length > 2048 || /[\s\x00-\x1f\x7f]/.test(value)) return null;
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      !parsed.hostname ||
      parsed.hostname.includes('..') ||
      !/[a-zA-Z0-9]/.test(parsed.hostname)
    ) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

const RESERVED_HOSTED_PLUGINS = new Set(['browser-manager']);

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/** Validate and resolve a hosted tool page URL against an optional catalog base URL. */
export function isValidHostedToolUrl(value: string, baseUrl?: string): string | null {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 2048 ||
    /[\s\x00-\x1f\x7f]/.test(value)
  ) {
    return null;
  }
  try {
    const parsed = baseUrl ? new URL(value, baseUrl) : new URL(value);
    if (
      parsed.username ||
      parsed.password ||
      !parsed.hostname ||
      parsed.hostname.includes('..') ||
      !/[a-zA-Z0-9]/.test(parsed.hostname)
    ) {
      return null;
    }
    if (parsed.protocol === 'https:') return parsed.href;
    if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      if (!baseUrl) return parsed.href;
      const base = new URL(baseUrl);
      if (
        base.protocol === 'http:' &&
        isLoopbackHost(base.hostname) &&
        parsed.origin === base.origin
      ) {
        return parsed.href;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Validate website metadata before rendering or caching the install list. */
export function parseToolboxCatalog(value: unknown, baseUrl?: string): ToolboxInstallableTool[] {
  if (!isRecord(value) || !Array.isArray(value.tools) || value.tools.length > 256) {
    throw new Error('Invalid toolbox catalog');
  }
  const ids = new Set<string>();
  return value.tools.map(tool => {
    if (
      !isRecord(tool) ||
      typeof tool.plugin !== 'string' ||
      !/^[a-z][a-z0-9-]*$/.test(tool.plugin) ||
      typeof tool.id !== 'string' ||
      tool.id !== `plugin:${tool.plugin}` ||
      ids.has(tool.id) ||
      typeof tool.repository !== 'string' ||
      !validRepository(tool.repository) ||
      typeof tool.skill !== 'string' ||
      !/^[a-z][a-z0-9-]*$/.test(tool.skill) ||
      typeof tool.title !== 'string' ||
      !tool.title.trim() ||
      typeof tool.description !== 'string' ||
      typeof tool.icon !== 'string' ||
      !parseToolboxIcon(tool.icon)
    ) {
      throw new Error('Invalid toolbox catalog entry');
    }
    let url: string | undefined;
    if (tool.url !== undefined) {
      if (typeof tool.url !== 'string') throw new Error('Invalid toolbox catalog entry');
      const normalized = validToolUrl(tool.url);
      if (!normalized) throw new Error('Invalid toolbox catalog entry');
      url = normalized;
    }
    let hostedUrl: string | undefined;
    if (typeof tool.hostedUrl === 'string' && !RESERVED_HOSTED_PLUGINS.has(tool.plugin)) {
      const normalized = isValidHostedToolUrl(tool.hostedUrl, baseUrl);
      if (normalized) hostedUrl = normalized;
    }
    const displayMode =
      tool.displayMode === 'popup' || tool.displayMode === 'tab' || tool.displayMode === 'both'
        ? tool.displayMode
        : undefined;
    if (
      tool.locales !== undefined &&
      (!isRecord(tool.locales) ||
        Object.values(tool.locales).some(
          locale =>
            !isRecord(locale) ||
            (locale.title !== undefined && typeof locale.title !== 'string') ||
            (locale.description !== undefined && typeof locale.description !== 'string'),
        ))
    ) {
      throw new Error('Invalid toolbox catalog locales');
    }
    ids.add(tool.id);
    return {
      id: tool.id,
      plugin: tool.plugin,
      repository: tool.repository,
      skill: tool.skill,
      title: tool.title,
      description: tool.description,
      icon: tool.icon,
      ...(url ? { url } : {}),
      ...(hostedUrl ? { hostedUrl } : {}),
      ...(displayMode ? { displayMode } : {}),
      ...(tool.locales ? { locales: tool.locales as Record<string, ToolboxPluginToolLocale> } : {}),
    };
  });
}

export async function fetchToolboxCatalog(
  fetchImpl: typeof fetch = fetch,
  url = TOOLBOX_CATALOG_URL,
  signal?: AbortSignal,
): Promise<ToolboxInstallableTool[]> {
  const response = await fetchImpl(url, {
    cache: 'no-cache',
    credentials: 'omit',
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(5_000)])
      : AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Toolbox catalog returned HTTP ${response.status}`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty toolbox catalog response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256 * 1024) throw new Error('Toolbox catalog exceeds 256 KiB');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return parseToolboxCatalog(JSON.parse(new TextDecoder().decode(bytes)), url);
}

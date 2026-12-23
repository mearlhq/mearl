import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ToolboxPageChunkResult,
  ToolboxPluginTool,
  ToolboxToolOpenResult,
} from '@mearl/browser-core';

export const BUILTIN_BROWSER_MANAGER_TOOL_ID = 'plugin:browser-manager';
export const BUILTIN_BROWSER_MANAGER_PLUGIN = 'browser-manager';

const PAGE_CHUNK_BYTES = 384 * 1024;

export const BUILTIN_BROWSER_MANAGER_COMMANDS = new Set([
  'list',
  'select-default',
  'launch',
  'close',
  'access',
  'providers',
  'configure',
  'launchForm',
  'start',
  'detach',
  'syncCookies',
  'invoke',
  'sessions',
]);

interface CachedBundle {
  mtimeMs: number;
  buffer: Buffer;
  hash: string;
  size: number;
  chunks: number;
}

let cachedBundle: CachedBundle | null = null;

function resolveBundlePath(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, 'browser-manager/index.html'),
    resolve(here, '../dist/browser-manager/index.html'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function loadBundle(): CachedBundle | null {
  const filePath = resolveBundlePath();
  if (!filePath) return null;
  const mtimeMs = statSync(filePath).mtimeMs;
  if (cachedBundle && cachedBundle.mtimeMs === mtimeMs) return cachedBundle;
  const buffer = readFileSync(filePath);
  const hash = createHash('sha256').update(buffer).digest('hex');
  cachedBundle = {
    mtimeMs,
    buffer,
    hash,
    size: buffer.byteLength,
    chunks: Math.max(1, Math.ceil(buffer.byteLength / PAGE_CHUNK_BYTES)),
  };
  return cachedBundle;
}

const BUILTIN_LOCALES = {
  zh_CN: {
    title: '浏览器管理',
    description: '管理、启动与操控本机及远端浏览器实例',
  },
  en: {
    title: 'Browsers',
    description: 'Manage, launch, and control local and remote browser instances',
  },
};

export function getBuiltinBrowserManagerTool(): ToolboxPluginTool | null {
  if (!loadBundle()) return null;
  return {
    id: BUILTIN_BROWSER_MANAGER_TOOL_ID,
    plugin: BUILTIN_BROWSER_MANAGER_PLUGIN,
    title: 'Browsers',
    description: BUILTIN_LOCALES.en.description,
    displayMode: 'both',
    icon: 'laptop',
    locales: BUILTIN_LOCALES,
    order: 5,
  };
}

export function openBuiltinBrowserManagerTool(): ToolboxToolOpenResult {
  const bundle = loadBundle();
  if (!bundle) {
    throw new Error(`Tool is not available: ${BUILTIN_BROWSER_MANAGER_TOOL_ID}`);
  }
  return {
    title: 'Browsers',
    displayMode: 'both',
    icon: 'laptop',
    locales: BUILTIN_LOCALES,
    page: {
      type: 'sandbox',
      hash: bundle.hash,
      size: bundle.size,
      chunks: bundle.chunks,
    },
  };
}

export function readBuiltinBrowserManagerChunk(
  hash: string,
  index: number,
): ToolboxPageChunkResult {
  const bundle = loadBundle();
  if (!bundle || bundle.hash !== hash) {
    throw new Error('Tool page changed while loading');
  }
  if (!Number.isInteger(index) || index < 0 || index >= bundle.chunks) {
    throw new Error('Tool page chunk index is out of range');
  }
  const start = index * PAGE_CHUNK_BYTES;
  const slice = bundle.buffer.subarray(start, Math.min(bundle.size, start + PAGE_CHUNK_BYTES));
  return {
    hash: bundle.hash,
    index,
    total: bundle.chunks,
    data: slice.toString('base64'),
  };
}

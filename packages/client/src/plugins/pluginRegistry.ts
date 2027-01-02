import {
  isPluginPermission,
  isToolboxUiComponent,
  normalizeToolboxUrlHandlers,
  parseToolboxIcon,
  PLUGIN_PERMISSIONS,
  TOOLBOX_UI_COMPONENTS,
  validateAppProfileContribution,
  type AppProfileContribution,
  type PluginPermission,
  type ToolboxAgentConfig,
  type ToolboxPluginPermissions,
  type ToolboxUiComponent,
  type ToolboxUrlHandler,
} from '@mearl/browser-core';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { COMMAND_MAP } from '../commands.js';
import {
  buildPluginPageBundle,
  PLUGIN_PAGE_CHUNK_BYTES,
  PLUGIN_PAGE_RUNTIME_HASH,
  type BuiltPluginPageBundle,
} from './pluginPageBundle.js';
import { pluginFileVersion } from './pluginSource.js';

const RESERVED_NAMES = new Set([
  'guide',
  'check',
  'run',
  'help',
  'connector_list',
  'capture_checkpoint',
  'plugin',
  'plugins',
  'plugin_state',
  'plugin_model',
  'plugin_page',
  'plugin_schedules',
  'plugin_invoke_child',
  'plugin_task_checkpoint',
]);

export class PluginError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(`${code}: ${message}`, options);
  }
}

export interface PluginToolboxSandboxPage {
  type: 'sandbox';
  runtime?: 'preact';
  standalone?: boolean;
  components?: ToolboxUiComponent[];
  entry: string;
  commands: string[];
}

export interface PluginToolboxLocale {
  title?: string;
  description?: string;
}

export interface PluginToolboxAgentConfig extends Pick<
  ToolboxAgentConfig,
  'layout' | 'pageElementActions'
> {
  skill: string;
}

export interface PluginToolboxContribution {
  version: 1;
  displayMode?: 'popup' | 'tab' | 'both';
  title: string;
  description?: string;
  icon?: string;
  locales?: Record<string, PluginToolboxLocale>;
  agent?: PluginToolboxAgentConfig;
  permissions?: PluginPermission[];
  urlHandlers?: ToolboxUrlHandler[];
  page: PluginToolboxSandboxPage;
  order?: number;
}

export interface PluginPageBundleRegistration {
  hash: string;
  size: number;
  chunks: number;
}

export interface PluginRegistration {
  entry: string;
  hasPublicCommands?: boolean;
  description?: string;
  managedBy?: string;
  toolbox?: PluginToolboxContribution;
  appProfiles?: AppProfileContribution;
  pageBundle?: PluginPageBundleRegistration;
  source?: {
    entry: string;
    profiles?: Record<string, string>;
    page?: Record<string, string>;
    pageRuntime?: string;
  };
}

export function pluginRegistrationNeedsRefresh(
  registration: PluginRegistration,
  includePage = false,
): boolean {
  if (!registration.source) return true;
  if (pluginFileVersion(registration.entry) !== registration.source.entry) return true;
  if (
    Object.entries(registration.source.profiles ?? {}).some(([path, version]) => {
      try {
        return pluginFileVersion(path) !== version;
      } catch {
        return true;
      }
    })
  )
    return true;
  if (!includePage || !registration.toolbox) return false;
  if (registration.source.pageRuntime !== PLUGIN_PAGE_RUNTIME_HASH) return true;
  if (!registration.source.page) return true;
  return Object.entries(registration.source.page).some(
    ([path, version]) => pluginFileVersion(path) !== version,
  );
}

export interface PluginRegistrationOptions {
  hasPublicCommands?: boolean;
  managedBy?: string;
  toolbox?: PluginToolboxContribution;
  appProfiles?: AppProfileContribution;
  profileSources?: Record<string, string>;
}

export function pluginDirectory(): string {
  return resolve(process.env.MEARL_PLUGIN_DIR || join(homedir(), '.mearl', 'plugins'));
}

function pluginPageDirectory(): string {
  return join(pluginDirectory(), '.pages');
}

function pluginPageBundlePath(name: string, hash: string): string {
  return join(pluginPageDirectory(), `${name}-${hash}.html`);
}

function removePluginPageBundles(name: string, exceptHash?: string): void {
  let files: string[];
  try {
    files = readdirSync(pluginPageDirectory());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const keep = exceptHash ? `${name}-${exceptHash}.html` : undefined;
  for (const file of files) {
    if (file === keep || !file.startsWith(`${name}-`) || !file.endsWith('.html')) continue;
    rmSync(join(pluginPageDirectory(), file), { force: true });
  }
}

function normalizePageBundle(value: unknown): PluginPageBundleRegistration {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('invalid page bundle');
  }
  const candidate = value as Partial<PluginPageBundleRegistration>;
  if (
    typeof candidate.hash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(candidate.hash) ||
    !Number.isInteger(candidate.size) ||
    (candidate.size ?? 0) <= 0 ||
    !Number.isInteger(candidate.chunks) ||
    candidate.chunks !== Math.ceil((candidate.size ?? 0) / PLUGIN_PAGE_CHUNK_BYTES)
  ) {
    throw new Error('invalid page bundle');
  }
  return {
    hash: candidate.hash,
    size: candidate.size!,
    chunks: candidate.chunks!,
  };
}

function persistPluginPageBundle(name: string, bundle: BuiltPluginPageBundle): void {
  const directory = pluginPageDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const target = pluginPageBundlePath(name, bundle.hash);
  try {
    if (statSync(target).isFile()) return;
  } catch {
    // Create a new immutable artifact when the page content hash changes.
  }
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, bundle.content, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function isValidPluginName(name: string): boolean {
  return /^[a-z][a-z0-9_-]*$/.test(name) && !RESERVED_NAMES.has(name) && !COMMAND_MAP.has(name);
}

export function assertPluginName(name: string): void {
  if (!isValidPluginName(name)) {
    throw new PluginError('PLUGIN_INVALID_NAME', `Invalid plugin name: ${name}`);
  }
}

const TOOLBOX_ICON_FILE_MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
};

function pluginSkillRoot(entry: string): string {
  const entryDir = dirname(entry);
  return basename(entryDir) === 'scripts' ? dirname(entryDir) : entryDir;
}

function resolveRelativeToolboxIcon(iconPath: string, pluginEntry: string): string | undefined {
  if (isAbsolute(iconPath) || /^[a-z][a-z0-9+.-]*:/i.test(iconPath)) return undefined;
  const ext = extname(iconPath).toLowerCase();
  const mime = TOOLBOX_ICON_FILE_MIME[ext];
  if (!mime) return undefined;

  const root = realpathSync(pluginSkillRoot(pluginEntry));
  const candidate = resolve(root, iconPath);
  let resolved: string;
  try {
    resolved = realpathSync(candidate);
  } catch {
    throw new Error(`toolbox.icon file not found: ${iconPath}`);
  }
  const rel = relative(root, resolved);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`toolbox.icon file must stay inside the skill directory: ${iconPath}`);
  }
  if (!statSync(resolved).isFile()) {
    throw new Error(`toolbox.icon path must be a file: ${iconPath}`);
  }

  const bytes = readFileSync(resolved);
  const inlined =
    ext === '.svg'
      ? bytes.toString('utf8').trim()
      : `data:${mime};base64,${bytes.toString('base64')}`;
  if (!parseToolboxIcon(inlined)) {
    throw new Error(
      `toolbox.icon file "${iconPath}" must be a valid SVG or image up to 32768 characters after encoding`,
    );
  }
  return inlined;
}

export function normalizePluginToolboxContribution(
  value: unknown,
  options?: { pluginEntry?: string },
): PluginToolboxContribution | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('toolbox must be an object');
  }
  const candidate = value as Partial<PluginToolboxContribution>;
  if (
    candidate.displayMode !== undefined &&
    !['popup', 'tab', 'both'].includes(candidate.displayMode)
  ) {
    throw new Error('toolbox.displayMode must be popup, tab, or both');
  }
  const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
  const description =
    typeof candidate.description === 'string' ? candidate.description.trim() : undefined;
  let icon = typeof candidate.icon === 'string' ? candidate.icon.trim() : undefined;
  if (candidate.version !== 1) throw new Error('toolbox.version must be 1');
  if (!title || title.length > 80) throw new Error('toolbox.title must be 1-80 characters');
  if (description && description.length > 240) {
    throw new Error('toolbox.description must not exceed 240 characters');
  }
  if (icon && !parseToolboxIcon(icon)) {
    const resolvedIcon = options?.pluginEntry
      ? resolveRelativeToolboxIcon(icon, options.pluginEntry)
      : undefined;
    if (resolvedIcon) {
      icon = resolvedIcon;
    } else {
      throw new Error(
        'toolbox.icon must be an icon name, SVG, image data URL, HTTP(S) image URL, or relative SVG/image file path, up to 32768 characters',
      );
    }
  }
  let locales: Record<string, PluginToolboxLocale> | undefined;
  if (candidate.locales !== undefined) {
    if (
      !candidate.locales ||
      typeof candidate.locales !== 'object' ||
      Array.isArray(candidate.locales)
    ) {
      throw new Error('toolbox.locales must be an object');
    }
    const entries = Object.entries(candidate.locales);
    if (entries.length === 0 || entries.length > 20) {
      throw new Error('toolbox.locales must contain 1-20 locales');
    }
    locales = Object.fromEntries(
      entries.map(([locale, localized]) => {
        if (!/^[a-z]{2,3}(?:[_-][A-Za-z0-9]{2,8})*$/.test(locale)) {
          throw new Error(`toolbox.locales contains an invalid locale: ${locale}`);
        }
        if (!localized || typeof localized !== 'object' || Array.isArray(localized)) {
          throw new Error(`toolbox.locales.${locale} must be an object`);
        }
        const localizedTitle =
          typeof localized.title === 'string' ? localized.title.trim() : undefined;
        const localizedDescription =
          typeof localized.description === 'string' ? localized.description.trim() : undefined;
        if (localizedTitle !== undefined && (!localizedTitle || localizedTitle.length > 80)) {
          throw new Error(`toolbox.locales.${locale}.title must be 1-80 characters`);
        }
        if (localizedDescription !== undefined && localizedDescription.length > 240) {
          throw new Error(`toolbox.locales.${locale}.description must not exceed 240 characters`);
        }
        if (!localizedTitle && !localizedDescription) {
          throw new Error(`toolbox.locales.${locale} must declare title or description`);
        }
        return [
          locale,
          {
            ...(localizedTitle ? { title: localizedTitle } : {}),
            ...(localizedDescription ? { description: localizedDescription } : {}),
          },
        ];
      }),
    );
  }
  if (!candidate.page || typeof candidate.page !== 'object' || Array.isArray(candidate.page)) {
    throw new Error('toolbox.page must be an object');
  }
  const pageCandidate = candidate.page as Partial<PluginToolboxSandboxPage>;
  if (pageCandidate.type !== 'sandbox') {
    throw new Error('toolbox.page.type must be sandbox');
  }
  if (pageCandidate.runtime !== undefined && pageCandidate.runtime !== 'preact') {
    throw new Error('toolbox.page.runtime only supports preact');
  }
  let components: ToolboxUiComponent[] | undefined;
  if (pageCandidate.components !== undefined) {
    if (!Array.isArray(pageCandidate.components) || pageCandidate.components.length === 0) {
      throw new Error(
        `toolbox.page.components must be a non-empty array; supported: ${TOOLBOX_UI_COMPONENTS.join(', ')}`,
      );
    }
    const normalized: ToolboxUiComponent[] = [];
    for (const item of pageCandidate.components) {
      if (!isToolboxUiComponent(item)) {
        throw new Error(
          `toolbox.page.components contains an unsupported component: ${String(item)} (supported: ${TOOLBOX_UI_COMPONENTS.join(', ')})`,
        );
      }
      if (normalized.includes(item)) {
        throw new Error(`toolbox.page.components must not contain duplicates: ${item}`);
      }
      normalized.push(item);
    }
    components = normalized;
  }
  const pageEntry = typeof pageCandidate.entry === 'string' ? pageCandidate.entry.trim() : '';
  if (
    !pageEntry ||
    pageEntry.length > 240 ||
    isAbsolute(pageEntry) ||
    pageEntry.includes('\\') ||
    pageEntry.split('/').some(segment => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error('toolbox.page.entry must be a relative HTML path inside the plugin directory');
  }
  if (pageCandidate.standalone !== undefined && typeof pageCandidate.standalone !== 'boolean') {
    throw new Error('toolbox.page.standalone must be a boolean');
  }
  const standalone = pageCandidate.standalone === true;
  if (!Array.isArray(pageCandidate.commands)) {
    throw new Error('toolbox.page.commands must be an array of command names');
  }
  const commands = pageCandidate.commands.map(command =>
    typeof command === 'string' ? command.trim() : '',
  );
  if (
    (!standalone && commands.length === 0) ||
    commands.length > 64 ||
    new Set(commands).size !== commands.length ||
    commands.some(command => !/^[a-z][a-z0-9-]*$/.test(command))
  ) {
    throw new Error(
      standalone
        ? 'toolbox.page.commands must contain 0-64 unique plugin command names when standalone is true'
        : 'toolbox.page.commands must contain 1-64 unique plugin command names',
    );
  }
  const page: PluginToolboxSandboxPage = {
    type: 'sandbox',
    ...(pageCandidate.runtime ? { runtime: pageCandidate.runtime } : {}),
    ...(standalone ? { standalone: true } : {}),
    ...(components ? { components } : {}),
    entry: pageEntry,
    commands,
  };
  if ('lifecycle' in pageCandidate)
    throw new Error(
      'toolbox.page.lifecycle is unsupported; declare pageRuntime and activation rules',
    );
  let agent: PluginToolboxAgentConfig | undefined;
  if (candidate.agent !== undefined) {
    if (!candidate.agent || typeof candidate.agent !== 'object' || Array.isArray(candidate.agent)) {
      throw new Error('toolbox.agent must be an object');
    }
    const agentCandidate = candidate.agent as Partial<PluginToolboxAgentConfig>;
    const skill = typeof agentCandidate.skill === 'string' ? agentCandidate.skill.trim() : '';
    if (!skill || skill.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:@/-]*$/.test(skill)) {
      throw new Error('toolbox.agent.skill must be a valid skill name');
    }
    const { layout, pageElementActions } = agentCandidate;
    if (layout !== undefined && layout !== 'drawer' && layout !== 'workspace') {
      throw new Error('toolbox.agent.layout must be drawer or workspace');
    }
    if (pageElementActions !== undefined && typeof pageElementActions !== 'boolean') {
      throw new Error('toolbox.agent.pageElementActions must be a boolean');
    }
    agent = {
      skill,
      ...(layout ? { layout } : {}),
      ...(pageElementActions !== undefined ? { pageElementActions } : {}),
    };
  }
  let permissions: PluginPermission[] | undefined;
  if (candidate.permissions !== undefined) {
    if (!Array.isArray(candidate.permissions) || candidate.permissions.length === 0) {
      throw new Error(
        `toolbox.permissions must be a non-empty array; supported: ${PLUGIN_PERMISSIONS.join(', ')}`,
      );
    }
    const normalized: PluginPermission[] = [];
    for (const item of candidate.permissions) {
      if (!isPluginPermission(item)) {
        throw new Error(
          `toolbox.permissions contains an unsupported permission: ${String(item)} (supported: ${PLUGIN_PERMISSIONS.join(', ')})`,
        );
      }
      if (normalized.includes(item)) {
        throw new Error(`toolbox.permissions must not contain duplicates: ${item}`);
      }
      normalized.push(item);
    }
    permissions = normalized;
  }
  if (standalone && components) {
    throw new Error('toolbox.page.standalone cannot be combined with toolbox.page.components');
  }
  if (standalone && agent) {
    throw new Error('toolbox.page.standalone cannot be combined with toolbox.agent');
  }
  if (standalone && permissions) {
    throw new Error('toolbox.page.standalone cannot be combined with toolbox.permissions');
  }
  const urlHandlers = normalizeToolboxUrlHandlers(candidate.urlHandlers);
  if (standalone && urlHandlers) {
    throw new Error('toolbox.page.standalone cannot be combined with toolbox.urlHandlers');
  }
  if (urlHandlers && candidate.displayMode === 'popup') {
    throw new Error('toolbox.urlHandlers cannot be used with displayMode "popup"');
  }
  if (
    candidate.order !== undefined &&
    (!Number.isInteger(candidate.order) || candidate.order < 0 || candidate.order > 10_000)
  ) {
    throw new Error('toolbox.order must be an integer from 0 to 10000');
  }
  return {
    version: 1,
    title,
    ...(candidate.displayMode !== undefined ? { displayMode: candidate.displayMode } : {}),
    ...(description ? { description } : {}),
    ...(icon ? { icon } : {}),
    ...(locales ? { locales } : {}),
    ...(agent ? { agent } : {}),
    ...(permissions ? { permissions } : {}),
    ...(urlHandlers ? { urlHandlers } : {}),
    page,
    ...(candidate.order !== undefined ? { order: candidate.order } : {}),
  };
}

export function findPluginDirectoryEntry(directory: string): string | undefined {
  for (const filename of ['main.mjs', 'main.py']) {
    const entry = join(directory, 'scripts', filename);
    try {
      if (statSync(entry).isFile()) return entry;
    } catch {
      // A directory without a conventional entry is a plain skill; callers skip auto-registration for it.
    }
  }
  return undefined;
}

export function resolvePluginEntry(target: string): string {
  const absolute = resolve(target);
  try {
    const entry = statSync(absolute).isDirectory() ? findPluginDirectoryEntry(absolute) : absolute;
    if (!entry) throw new Error('not a file');
    if (!statSync(entry).isFile()) throw new Error('not a file');
    return entry;
  } catch {
    throw new PluginError(
      'PLUGIN_ENTRY_MISSING',
      `Entry does not exist: ${absolute} (directories default to scripts/main.mjs or scripts/main.py)`,
    );
  }
}

export function registerPlugin(
  name: string,
  target: string,
  description?: string,
  options: PluginRegistrationOptions = {},
): string {
  assertPluginName(name);
  const entry = resolvePluginEntry(target);
  const entryVersion = pluginFileVersion(entry);
  const directory = pluginDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `${name}.json`);
  // Each plugin is stored separately, so concurrent registrations of different names do not overwrite each other; same-name registration atomically replaces the binding.
  const temporary = `${file}.${randomUUID()}.tmp`;
  const summary = description?.trim();
  const managedBy = options.managedBy?.trim();
  let toolbox: PluginToolboxContribution | undefined;
  try {
    toolbox = normalizePluginToolboxContribution(options.toolbox, { pluginEntry: entry });
  } catch (error) {
    throw new PluginError(
      'PLUGIN_INVALID_TOOLBOX',
      error instanceof Error ? error.message : String(error),
    );
  }
  let builtPage: BuiltPluginPageBundle | undefined;
  if (toolbox) {
    try {
      builtPage = buildPluginPageBundle(entry, toolbox.page.entry);
    } catch (error) {
      throw new PluginError(
        'PLUGIN_INVALID_TOOLBOX_PAGE',
        error instanceof Error ? error.message : String(error),
      );
    }
    persistPluginPageBundle(name, builtPage);
  }
  const record: PluginRegistration = {
    entry,
    ...(options.hasPublicCommands !== undefined
      ? { hasPublicCommands: options.hasPublicCommands }
      : {}),
    source: {
      entry: entryVersion,
      ...(options.profileSources ? { profiles: options.profileSources } : {}),
      ...(builtPage ? { page: builtPage.sources, pageRuntime: PLUGIN_PAGE_RUNTIME_HASH } : {}),
    },
    ...(summary ? { description: summary } : {}),
    ...(managedBy ? { managedBy } : {}),
    ...(toolbox ? { toolbox } : {}),
    ...(options.appProfiles
      ? { appProfiles: validateAppProfileContribution(options.appProfiles) }
      : {}),
    ...(builtPage
      ? { pageBundle: { hash: builtPage.hash, size: builtPage.size, chunks: builtPage.chunks } }
      : {}),
  };
  const previousEntry = findPluginRegistration(name)?.entry;
  try {
    writeFileSync(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
  if (previousEntry && previousEntry !== entry) {
    clearPluginGrantedPermissions(name);
  }
  removePluginPageBundles(name, builtPage?.hash);
  return entry;
}

export function unregisterPlugin(name: string): boolean {
  assertPluginName(name);
  const file = join(pluginDirectory(), `${name}.json`);
  try {
    rmSync(file);
    rmSync(join(pluginDirectory(), '.host', 'installations', `${name}.json`), { force: true });
    removePluginPageBundles(name);
    clearPluginGrantedPermissions(name);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new PluginError('PLUGIN_UNINSTALL_FAILED', `Cannot remove plugin registration: ${file}`);
  }
}

export function findPluginRegistration(name: string): PluginRegistration | undefined {
  if (!/^[a-z][a-z0-9_-]*$/.test(name)) return undefined;
  const file = join(pluginDirectory(), `${name}.json`);
  let content: string;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new PluginError('PLUGIN_REGISTRY_INVALID', `Cannot read plugin record: ${file}`);
  }
  try {
    const record = JSON.parse(content);
    if (typeof record?.entry !== 'string' || !isAbsolute(record.entry))
      throw new Error('invalid entry');
    if (record.hasPublicCommands !== undefined && typeof record.hasPublicCommands !== 'boolean')
      throw new Error('invalid public commands');
    const description =
      typeof record.description === 'string' && record.description.trim()
        ? record.description.trim()
        : undefined;
    const managedBy =
      typeof record.managedBy === 'string' && record.managedBy.trim()
        ? record.managedBy.trim()
        : undefined;
    const toolbox = normalizePluginToolboxContribution(record.toolbox);
    const pageBundle = toolbox ? normalizePageBundle(record.pageBundle) : undefined;
    const appProfiles = validateAppProfileContribution(record.appProfiles);
    const source = record.source;
    if (
      source !== undefined &&
      (!source ||
        typeof source !== 'object' ||
        Array.isArray(source) ||
        typeof source.entry !== 'string' ||
        (source.profiles !== undefined &&
          (!source.profiles ||
            typeof source.profiles !== 'object' ||
            Array.isArray(source.profiles) ||
            Object.entries(source.profiles).some(
              ([path, version]) => !isAbsolute(path) || typeof version !== 'string',
            ))) ||
        (source.pageRuntime !== undefined &&
          (typeof source.pageRuntime !== 'string' || !/^[a-f0-9]{64}$/.test(source.pageRuntime))) ||
        (source.page !== undefined &&
          (!source.page ||
            typeof source.page !== 'object' ||
            Array.isArray(source.page) ||
            Object.entries(source.page).some(
              ([path, version]) => !isAbsolute(path) || typeof version !== 'string',
            ))))
    ) {
      throw new Error('invalid source');
    }
    return {
      entry: record.entry,
      ...(record.hasPublicCommands !== undefined
        ? { hasPublicCommands: record.hasPublicCommands }
        : {}),
      ...(description ? { description } : {}),
      ...(managedBy ? { managedBy } : {}),
      ...(toolbox ? { toolbox } : {}),
      ...(pageBundle ? { pageBundle } : {}),
      ...(appProfiles ? { appProfiles } : {}),
      ...(source ? { source } : {}),
    };
  } catch (cause) {
    const reason =
      cause instanceof SyntaxError
        ? 'Invalid JSON'
        : cause instanceof Error
          ? cause.message
          : 'Unknown validation error';
    throw new PluginError('PLUGIN_REGISTRY_INVALID', `Invalid plugin record: ${file} (${reason})`, {
      cause,
    });
  }
}

export function readPluginPageBundleChunk(
  name: string,
  hash: string,
  index: number,
): { data: string; hash: string; index: number; total: number } {
  assertPluginName(name);
  const registration = findPluginRegistration(name);
  const bundle = registration?.pageBundle;
  if (!bundle || bundle.hash !== hash) {
    throw new PluginError('PLUGIN_PAGE_CHANGED', `Plugin page was updated: ${name}`);
  }
  if (!Number.isInteger(index) || index < 0 || index >= bundle.chunks) {
    throw new PluginError('PLUGIN_PAGE_CHUNK_INVALID', `Invalid plugin page chunk: ${index}`);
  }
  const path = pluginPageBundlePath(name, hash);
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    throw new PluginError('PLUGIN_PAGE_INVALID', `Plugin page artifact does not exist: ${name}`);
  }
  if (size !== bundle.size) {
    throw new PluginError('PLUGIN_PAGE_INVALID', `Plugin page artifact is corrupted: ${name}`);
  }
  const start = index * PLUGIN_PAGE_CHUNK_BYTES;
  const content = Buffer.allocUnsafe(Math.min(PLUGIN_PAGE_CHUNK_BYTES, bundle.size - start));
  let descriptor: number;
  try {
    descriptor = openSync(path, 'r');
  } catch {
    throw new PluginError('PLUGIN_PAGE_INVALID', `Plugin page artifact cannot be read: ${name}`);
  }
  let bytesRead: number;
  try {
    bytesRead = readSync(descriptor, content, 0, content.byteLength, start);
  } finally {
    closeSync(descriptor);
  }
  if (bytesRead !== content.byteLength) {
    throw new PluginError('PLUGIN_PAGE_INVALID', `Plugin page artifact is corrupted: ${name}`);
  }
  return {
    data: content.toString('base64'),
    hash,
    index,
    total: bundle.chunks,
  };
}

export function findPluginEntry(name: string): string | undefined {
  return findPluginRegistration(name)?.entry;
}

export function listPluginNames(): string[] {
  try {
    return readdirSync(pluginDirectory())
      .filter(file => /^[a-z][a-z0-9_-]*\.json$/.test(file))
      .map(file => file.slice(0, -5))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new PluginError('PLUGIN_REGISTRY_INVALID', 'Cannot read plugin directory');
  }
}

interface StoredPluginPermissionRecord {
  entry: string;
  granted: PluginPermission[];
  updatedAt: string;
}

function pluginPermissionsFilePath(): string {
  return join(pluginDirectory(), '.permissions.json');
}

function readAllPluginPermissions(): Record<string, StoredPluginPermissionRecord> {
  try {
    const parsed = JSON.parse(readFileSync(pluginPermissionsFilePath(), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, StoredPluginPermissionRecord>)
      : {};
  } catch {
    return {};
  }
}

function writeAllPluginPermissions(records: Record<string, StoredPluginPermissionRecord>): void {
  const dir = pluginDirectory();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = pluginPermissionsFilePath();
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(records, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function clearPluginGrantedPermissions(name: string): void {
  const records = readAllPluginPermissions();
  if (!Object.hasOwn(records, name)) return;
  delete records[name];
  writeAllPluginPermissions(records);
}

export function getPluginPermissions(name: string): ToolboxPluginPermissions {
  assertPluginName(name);
  const registration = findPluginRegistration(name);
  const requested = registration?.toolbox?.permissions ?? [];
  if (!registration || requested.length === 0) return { requested: [], granted: [] };
  const stored = readAllPluginPermissions()[name];
  if (!stored || stored.entry !== registration.entry || !Array.isArray(stored.granted)) {
    return { requested: [...requested], granted: [] };
  }
  const granted = stored.granted.filter(
    permission => isPluginPermission(permission) && requested.includes(permission),
  );
  return { requested: [...requested], granted: [...new Set(granted)] };
}

export function setPluginGrantedPermissions(
  name: string,
  grantedInput: unknown,
): ToolboxPluginPermissions {
  assertPluginName(name);
  const registration = findPluginRegistration(name);
  if (!registration?.toolbox) {
    throw new PluginError('PLUGIN_NOT_FOUND', `Plugin toolbox is not registered: ${name}`);
  }
  const requested = registration.toolbox.permissions ?? [];
  if (!Array.isArray(grantedInput)) {
    throw new Error('granted permissions must be an array');
  }
  const granted: PluginPermission[] = [];
  for (const item of grantedInput) {
    if (!isPluginPermission(item)) {
      throw new Error(`Unsupported plugin permission: ${String(item)}`);
    }
    if (!requested.includes(item)) {
      throw new Error(`Plugin "${name}" did not declare permission: ${item}`);
    }
    if (!granted.includes(item)) granted.push(item);
  }
  const records = readAllPluginPermissions();
  if (granted.length === 0) {
    delete records[name];
  } else {
    records[name] = {
      entry: registration.entry,
      granted,
      updatedAt: new Date().toISOString(),
    };
  }
  writeAllPluginPermissions(records);
  return { requested: [...requested], granted };
}

export function hasPluginPermission(name: string, permission: PluginPermission): boolean {
  try {
    return getPluginPermissions(name).granted.includes(permission);
  } catch {
    return false;
  }
}

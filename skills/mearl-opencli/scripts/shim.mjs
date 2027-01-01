import { writeFileSync } from 'node:fs';

export const Strategy = Object.freeze({
  PUBLIC: 'PUBLIC',
  COOKIE: 'COOKIE',
  HEADER: 'HEADER',
  INTERCEPT: 'INTERCEPT',
  UI: 'UI',
  LOCAL: 'LOCAL',
  DESKTOP: 'DESKTOP',
  DAEMON: 'DAEMON',
});

export const SUPPORTED_STRATEGIES = new Set([
  Strategy.PUBLIC,
  Strategy.COOKIE,
  Strategy.HEADER,
  Strategy.INTERCEPT,
  Strategy.UI,
]);

export const EXIT_CODES = Object.freeze({
  SUCCESS: 0,
  ERROR: 1,
  USAGE: 2,
  AUTH_REQUIRED: 3,
  TIMEOUT: 4,
  EMPTY: 5,
});

export class CliError extends Error {
  constructor(first, second, third) {
    const isCodeFirst =
      second !== undefined &&
      (third !== undefined || (typeof first === 'string' && /^[A-Z][A-Z0-9_]+$/.test(first)));
    const code = isCodeFirst ? first : second || 'CLI_ERROR';
    const message = isCodeFirst ? second : first;
    const hint = third;
    super(message);
    this.name = 'CliError';
    this.code = code;
    if (hint) this.hint = hint;
  }
}

export class BrowserConnectError extends CliError {
  constructor(message, hint) {
    super('BROWSER_CONNECT_ERROR', message, hint);
    this.name = 'BrowserConnectError';
  }
}

export class CommandExecutionError extends CliError {
  constructor(message, hint) {
    super('COMMAND_EXECUTION_ERROR', message, hint);
    this.name = 'CommandExecutionError';
  }
}

export class ConfigError extends CliError {
  constructor(message, hint) {
    super('CONFIG_ERROR', message, hint);
    this.name = 'ConfigError';
  }
}

export class AuthRequiredError extends CliError {
  constructor(siteOrMessage, hint) {
    const raw = siteOrMessage == null ? 'Authentication required' : String(siteOrMessage);
    const fullMessage = hint && !raw.includes(String(hint)) ? `${raw}: ${hint}` : raw;
    super('AUTH_REQUIRED', fullMessage, hint);
    this.name = 'AuthRequiredError';
  }
}

export class LoginWallError extends AuthRequiredError {
  constructor(message, hint) {
    super(message, hint);
    this.name = 'LoginWallError';
    this.code = 'LOGIN_WALL';
  }
}

export class TimeoutError extends CliError {
  constructor(message, hint) {
    super('TIMEOUT', message, hint);
    this.name = 'TimeoutError';
  }
}

export class ArgumentError extends CliError {
  constructor(message, hint) {
    super('ARGUMENT_ERROR', message, hint);
    this.name = 'ArgumentError';
  }
}

export class SessionBusyError extends CliError {
  constructor(message, hint) {
    super('SESSION_BUSY', message, hint);
    this.name = 'SessionBusyError';
  }
}

export class EmptyResultError extends CliError {
  constructor(message, hint) {
    super('EMPTY_RESULT', message, hint);
    this.name = 'EmptyResultError';
  }
}

export function adapterLoadError(message, hint) {
  return new CliError('ADAPTER_LOAD_ERROR', message, hint);
}

export function selectorError(message, hint) {
  return new CliError('SELECTOR_ERROR', message, hint);
}

export class Page {}

export function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function toEnvelope(error) {
  return {
    ok: false,
    error: {
      code: error?.code ?? 'CLI_ERROR',
      message: getErrorMessage(error),
      ...(error?.hint ? { hint: error.hint } : {}),
    },
  };
}

const traceReceipts = new WeakMap();
export function attachTraceReceipt(error, receipt) {
  if (error && typeof error === 'object') traceReceipts.set(error, receipt);
  return error;
}
export function getTraceReceipt(error) {
  return error && typeof error === 'object' ? traceReceipts.get(error) : undefined;
}

// Logger shim (silent by default so stdout stays clean JSON).
export const log = Object.freeze({
  debug() {},
  info() {},
  warn() {},
  error() {},
});

// Common utils shim (`@jackwener/opencli/utils`).
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

export async function mapConcurrent(items, limit, mapper) {
  const list = Array.from(items ?? []);
  const concurrency = Math.max(1, Number(limit) || 4);
  const results = new Array(list.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const idx = cursor++;
      results[idx] = await mapper(list[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return results;
}

export function saveBase64ToFile(base64, filePath) {
  const clean = String(base64).replace(/^data:[^;]+;base64,/, '');
  writeFileSync(filePath, Buffer.from(clean, 'base64'));
  return filePath;
}

export function htmlToMarkdown(html) {
  return String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function createMarkdownConverter() {
  return { turndown: htmlToMarkdown };
}

export function throwIfLoginWall(signal, site = 'site') {
  if (!signal) return;
  if (typeof signal === 'string') {
    const trimmed = signal.trimStart().slice(0, 64).toLowerCase();
    if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')) {
      throw new LoginWallError(`Login required for ${site}`);
    }
    return;
  }
  if (signal.isLoginWall || signal.status === 401 || signal.status === 403) {
    throw new LoginWallError(signal.message || `Login required for ${site}`);
  }
}

export function parseJsonOrThrowLoginWall(text, site = 'site') {
  throwIfLoginWall(text, site);
  return typeof text === 'string' ? JSON.parse(text) : text;
}

export function evaluateOnce(page, js) {
  return typeof page?.evaluateOnce === 'function' ? page.evaluateOnce(js) : page.evaluate(js);
}

export function pageLifetimeCode(error) {
  const code = typeof error?.code === 'string' ? error.code : undefined;
  if (!code) return undefined;
  return /^(?:PAGE_CLOSED|TAB_CLOSED|TARGET_CLOSED|NAVIGATION_ABORTED|FRAME_DETACHED)$/.test(code)
    ? code
    : undefined;
}

export async function cookieHeaderForUrl(page, url) {
  if (typeof page?.getCookies === 'function') {
    const cookies = await page.getCookies(url);
    if (Array.isArray(cookies)) {
      return cookies
        .filter(c => c && typeof c.name === 'string')
        .map(c => `${c.name}=${c.value ?? ''}`)
        .join('; ');
    }
  }
  return '';
}

export function isUnsupportedBrowserAction(error, action = 'cdp') {
  return (
    error instanceof Error &&
    (!('code' in error) || error.code == null) &&
    error.message.toLowerCase() === `unknown action: ${action}`
  );
}

export async function tryNativeInput(input, action = 'cdp') {
  try {
    await input();
    return true;
  } catch (error) {
    if (!isUnsupportedBrowserAction(error, action)) throw error;
    return false;
  }
}

export const BROWSER_JSON_SNIFF_FN = `(text) => {
  const trimmed = String(text ?? '').trimStart();
  if (/^<!doctype html|^<html/i.test(trimmed)) return { __loginWall: true };
  return JSON.parse(trimmed);
}`;

// Registry capture
const CAPTURE_KEY = '__mearl_opencli_capture__';
const registryMap = new Map();

export function beginCapture() {
  const bucket = [];
  globalThis[CAPTURE_KEY] = bucket;
  return bucket;
}

export function endCapture() {
  const bucket = globalThis[CAPTURE_KEY] ?? [];
  delete globalThis[CAPTURE_KEY];
  return bucket;
}

function normalizeStrategy(value) {
  if (typeof value !== 'string' || !value.trim()) return Strategy.COOKIE;
  return value.trim().toUpperCase();
}

export function normalizeArgsDefinition(rawArgs) {
  if (!rawArgs) return [];
  if (Array.isArray(rawArgs)) {
    return rawArgs.map(item => {
      if (typeof item === 'string') {
        return { name: item, type: 'string', required: false, description: '' };
      }
      if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name) {
        throw new Error('OpenCLI 适配器 arg 定义必须包含有效的 name');
      }
      return {
        name: item.name,
        type: typeof item.type === 'string' ? item.type : 'string',
        required: item.required === true,
        ...(item.default !== undefined ? { default: item.default } : {}),
        ...(Array.isArray(item.choices) ? { choices: [...item.choices] } : {}),
        ...(Array.isArray(item.enum) ? { choices: [...item.enum] } : {}),
        description: String(item.description ?? item.help ?? ''),
      };
    });
  }
  if (typeof rawArgs === 'object') {
    return Object.entries(rawArgs).map(([name, def]) => {
      if (typeof def === 'string') {
        return { name, type: 'string', required: false, description: def };
      }
      const obj = def && typeof def === 'object' ? def : {};
      return {
        name,
        type: typeof obj.type === 'string' ? obj.type : 'string',
        required: obj.required === true,
        ...(obj.default !== undefined ? { default: obj.default } : {}),
        ...(Array.isArray(obj.choices) ? { choices: [...obj.choices] } : {}),
        ...(Array.isArray(obj.enum) ? { choices: [...obj.enum] } : {}),
        description: String(obj.description ?? obj.help ?? ''),
      };
    });
  }
  throw new Error('OpenCLI 适配器的 args 定义格式无效');
}

export function fullName(cmd) {
  if (!cmd) return '';
  return cmd.site && cmd.name ? `${cmd.site}/${cmd.name}` : cmd.name || cmd.site || '';
}

export function strategyLabel(strategy) {
  return normalizeStrategy(strategy);
}

export function cli(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
    throw new Error('cli() 需要传入适配器配置对象');
  }
  const hasExplicitStrategy = typeof definition.strategy === 'string' && definition.strategy.trim() !== '';
  const inferredStrategy = hasExplicitStrategy
    ? normalizeStrategy(definition.strategy)
    : definition.browser === false
      ? Strategy.PUBLIC
      : Strategy.COOKIE;
  const normalized = {
    site: typeof definition.site === 'string' ? definition.site.trim() : '',
    name: typeof definition.name === 'string' ? definition.name.trim() : '',
    description: typeof definition.description === 'string' ? definition.description.trim() : '',
    domain: typeof definition.domain === 'string' ? definition.domain.trim() : '',
    strategy: inferredStrategy,
    browser: definition.browser === true,
    args: normalizeArgsDefinition(definition.args),
    columns: Array.isArray(definition.columns) ? definition.columns.filter(c => typeof c === 'string') : [],
    ...(typeof definition.func === 'function' ? { func: definition.func } : {}),
    ...(typeof definition.run === 'function' && !definition.func ? { func: definition.run } : {}),
    ...(Array.isArray(definition.pipeline) ? { pipeline: definition.pipeline } : {}),
  };
  const key = fullName(normalized);
  if (key) registryMap.set(key, normalized);
  if (Array.isArray(globalThis[CAPTURE_KEY])) {
    globalThis[CAPTURE_KEY].push(normalized);
  }
  return normalized;
}

export const defineCommand = cli;
export const registerCommand = cli;
export function registerCommands(list) {
  return Array.isArray(list) ? list.map(cli) : [];
}
export function getRegistry() {
  return registryMap;
}
export function collectRegistrations(fn) {
  beginCapture();
  try {
    fn();
  } finally {
    return endCapture();
  }
}

export default {
  cli,
  defineCommand,
  registerCommand,
  registerCommands,
  Strategy,
  CliError,
  AuthRequiredError,
  LoginWallError,
  BrowserConnectError,
  CommandExecutionError,
  ConfigError,
  TimeoutError,
  ArgumentError,
  SessionBusyError,
  EmptyResultError,
  Page,
  log,
  isRecord,
  sleep,
  mapConcurrent,
  htmlToMarkdown,
  throwIfLoginWall,
  parseJsonOrThrowLoginWall,
};

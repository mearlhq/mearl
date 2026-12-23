/**
 * Low-level socket communication module
 *
 * Talks to the native host process over a Unix domain socket (macOS/Linux) or named pipe (Windows).
 * Each call opens a new connection and closes it after the response, which keeps things simple and reliable.
 *
 * When the socket is missing, or a legacy socket is a stale file with no listener,
 * it tries to start the native host and retries the connection shortly after.
 */

import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTransportError } from './transportFallback.js';
import {
  clearDefaultBrowser,
  readDefaultBrowser,
  readOwnedSocketIdentity,
  removeStaleSocket,
  resolveExecutableSpawn,
  writeDefaultBrowser,
} from '@mearl/daemon-core';
import { CLIENT_VERSION } from './runtimePaths.js';
import { StringDecoder } from 'node:string_decoder';
import {
  assertProviderControlSessionMode,
  ensureProviderControlHost,
  listInstalledProviders,
  readProviderControlHost,
} from '@mearl/provider/host';
import {
  MEARL_PROVIDER_PROTOCOL_VERSION,
  assertProviderProtocolVersion,
  validateProviderLaunchForm,
} from '@mearl/provider';
import { readLiveProvider, ensureInstalledProvidersRunning } from '@mearl/provider/runtime';
import { resolveFileRefs } from './fileRefs.js';
import { isShortBrowserId, localBrowserShortId } from './browserRoutes.js';
import { decodeBrowserTarget, encodeBrowserTarget } from './browserTarget.js';
import {
  listLiveBrowsers,
  findBrowser,
  describeBrowser,
  type LiveBrowser,
} from './browserRegistry.js';
import { resolveActionTimeoutSec } from './actionTimeouts.js';
import {
  browserActionResponseError,
  browserProviderFormOperation,
  isBrowserCapabilityAction,
  normalizeControlSource,
  parseBrowserListParams,
  parseBrowserManageParams,
  parseSessionManageParams,
  type BrowserControlSessionMode,
  type BrowserProviderDefinition,
} from '@mearl/browser-core';

export { CLIENT_VERSION };
const MAX_SOCKET_BUFFER_SIZE = 64 * 1024 * 1024;

/**
 * Legacy well-known socket. New native-hosts publish per-browser sockets in the
 * registry and we address those; this path is a fallback for pre-registry hosts
 * (or the pre-ping startup window) and is what auto-spawn targets.
 */
export const SOCKET_PATH =
  process.platform === 'win32'
    ? '\\\\.\\pipe\\mearl-agent'
    : path.join(os.tmpdir(), 'mearl-agent.sock');

export type ControlSource = 'local' | 'remote';
type CompatibleControlSource = ControlSource | 'cloud';
type ControlSourceWireValue = 'local' | 'cloud';

function toControlSourceWireValue(source: CompatibleControlSource): ControlSourceWireValue {
  return source === 'remote' || source === 'cloud' ? 'cloud' : 'local';
}

const SESSION_OPTION = Symbol('control-session');

export interface InvokeOptions {
  /** Identity of the connector receiving a browser target over the cloud transport. */
  connectorId?: string;
  /** Set by a connector for requests that explicitly selected this host. */
  allowProviderDiscovery?: boolean;
  controlSessionId?: string;
  /** Pin a known local endpoint for a sequence of transport requests. */
  socketPath?: string;
  /** Timeout in seconds, default 15 */
  timeoutSec?: number;
  /** Absolute cutoff for sending this request, including any routing retries. */
  deadline?: number;
  /** Target a specific browser by id / name (see the browser registry). */
  browser?: string;
  /** Identifies whether browser control originated on this machine or through a remote connector. */
  controlSource?: CompatibleControlSource;
}

/**
 * Process-wide default browser selector. Lets a long-lived host (e.g. the MCP
 * server) pin a target once via `select_browser` without threading it through
 * every call. Explicit `options.browser` still wins per-call.
 */
let defaultBrowser: string | undefined;

/** Pin the default target browser for subsequent invokes (undefined clears it). */
export function setDefaultBrowser(selector: string | undefined): void {
  defaultBrowser = selector && selector.trim() ? selector.trim() : undefined;
}

export function getDefaultBrowser(): string | undefined {
  return defaultBrowser;
}

function readLocalDefaultBrowser(): string | undefined {
  const persisted = readDefaultBrowser();
  if (!persisted) return undefined;
  const target = decodeBrowserTarget(persisted);
  if (target?.connector) return undefined;
  return target ? target.browser : persisted;
}

function effectiveDefaultBrowser(): { selector: string | undefined; fromPersisted: boolean } {
  if (defaultBrowser) return { selector: defaultBrowser, fromPersisted: false };
  const envBrowser = process.env.MEARL_BROWSER?.trim();
  if (envBrowser) return { selector: envBrowser, fromPersisted: false };
  const persisted = readLocalDefaultBrowser();
  if (persisted) return { selector: persisted, fromPersisted: true };
  return { selector: undefined, fromPersisted: false };
}

function findConnectedBrowser(
  items: Record<string, any>[],
  selector: string,
): Record<string, any> | null {
  const target = decodeBrowserTarget(selector);
  if (target?.connector) return null;
  const normalized = (target ? target.browser : selector).trim().toLowerCase();
  const connected = items.filter(item => item.status === 'connected');
  const byId = connected.find(item => String(item.browserId).toLowerCase() === normalized);
  if (byId) return byId;
  if (target) return null;
  const exactNameMatches = connected.filter(item => String(item.name).toLowerCase() === normalized);
  if (exactNameMatches.length > 1) {
    throw new Error(
      `Browser name "${selector.trim()}" is ambiguous. Use a full browserId: ${exactNameMatches
        .map(item => String(item.browserId))
        .join(', ')}`,
    );
  }
  return (
    exactNameMatches[0] ??
    connected.find(
      item =>
        String(item.browserId).toLowerCase().includes(normalized) ||
        String(item.name).toLowerCase().includes(normalized),
    ) ??
    null
  );
}

export function decorateBrowserListResult(result: Record<string, any>): Record<string, any> {
  const { count: _count, connectedCount: _connectedCount, ...inventory } = result ?? {};
  const browsers: Record<string, any>[] = Array.isArray(inventory.browsers)
    ? inventory.browsers
    : [];
  const { selector } = effectiveDefaultBrowser();
  const selected = selector
    ? findConnectedBrowser(browsers, selector)
    : (browsers.find(browser => browser.status === 'connected') ?? null);

  return {
    ...inventory,
    defaultBrowserId: selected?.browserId ?? null,
  };
}

function browserListFromProviderRecords(browsers: LiveBrowser[]): Record<string, any> {
  const providerBrowsers = browsers
    .filter(browser => browser.transport === 'provider')
    .map(browser => ({
      browserId: browser.browserId,
      name: browser.browserName,
      type: 'managed',
      status: browser.status ?? 'running_disconnected',
      transport: 'provider',
      provider: browser.provider,
      ownership: browser.ownership,
      persistence: browser.persistence,
      operations: browser.operations,
      pairing: browser.pairing,
      references: browser.references,
      details: browser.details,
    }));
  return {
    browsers: providerBrowsers,
  };
}

function withInventoryWarning(result: Record<string, any>, error: unknown): Record<string, any> {
  const cause = (error as Error & { cause?: unknown }).cause ?? error;
  const code = (cause as NodeJS.ErrnoException)?.code;
  const detail = code ?? (error instanceof Error ? error.message.split('\n')[0] : String(error));
  return {
    ...result,
    warnings: [
      ...(Array.isArray(result.warnings) ? result.warnings : []),
      `Local browser inventory could not load: ${detail}`,
    ],
  };
}

function areInstalledProvidersRunning(): boolean {
  return listInstalledProviders().every(provider => readLiveProvider(provider.providerId));
}

function isConnectedBrowser(browser: LiveBrowser): boolean {
  return browser.status === undefined || browser.status === 'connected';
}

function supportsAction(browser: LiveBrowser, action: string, data: Record<string, any>): boolean {
  if (action === 'browser_release') return false;
  if (
    browser.details?.taskSessionScope === 'browser' &&
    (data as any)[SESSION_OPTION] &&
    (isBrowserCapabilityAction(action) ||
      action === 'run_actions' ||
      action.startsWith('__artifact_'))
  )
    return true;
  if (browser.transport === 'provider') {
    if (
      action === 'session_manage' ||
      (action === 'get_capabilities' && isConnectedBrowser(browser))
    )
      return true;
    if (action.startsWith('__artifact_'))
      return (
        browser.capabilities?.actions.includes('page_upload') === true ||
        ((action === '__artifact_read' || action === '__artifact_remove') &&
          browser.capabilities?.actions.includes('page_download') === true)
      );
    if (action === 'run_actions' && (data as any)[SESSION_OPTION]) return true;
  }
  if (action === 'get_versions') return true;
  if (action === 'get_browser_access_url') {
    return browser.transport !== 'provider' || browser.operations?.includes('access') === true;
  }
  if (action === 'browser_manage') {
    switch (data.operation) {
      case 'close':
        return (
          browser.transport !== 'provider' ||
          browser.operations?.includes(data.deleteProfile === true ? 'deleteData' : 'close') ===
            true
        );
      case 'detach':
        return browser.operations?.includes('detach') === true;
      case 'release':
        return (
          browser.transport !== 'provider' ||
          browser.capabilities?.actions.includes('browser_release') === true
        );
      default:
        return browser.transport !== 'provider';
    }
  }
  if (!isConnectedBrowser(browser)) return false;
  return (
    browser.transport !== 'provider' ||
    browser.capabilities?.actions.some(capability => capability === action) === true
  );
}

function routableBrowsers(
  browsers: LiveBrowser[],
  action: string,
  data: Record<string, any>,
): LiveBrowser[] {
  return browsers.filter(
    browser =>
      isConnectedBrowser(browser) &&
      (action !== 'browser_list' || browser.transport !== 'provider') &&
      supportsAction(browser, action, data),
  );
}

/** Resolve an existing local route without executing the action. */
export function resolveLocalActionTarget(
  action: string,
  data: Record<string, any>,
  options: InvokeOptions = {},
): { browser?: string; socketPath?: string } | undefined {
  const selector = options.browser ?? effectiveDefaultBrowser().selector ?? undefined;
  const socketPath = options.socketPath ?? process.env.MEARL_SOCKET_PATH?.trim();
  if (socketPath && (options.socketPath || !selector)) return { socketPath };
  const browsers = listLiveBrowsers();
  const target = selector
    ? findBrowser(browsers, selector)
    : routableBrowsers(browsers, action, data)[0];
  return target ? { browser: target.browserId } : undefined;
}

function selectBrowserResult(data: Record<string, any>): Record<string, any> {
  const selector = typeof data.browser === 'string' ? data.browser.trim() : '';
  if (!selector) {
    setDefaultBrowser(undefined);
    clearDefaultBrowser();
    return {
      selected: null,
      note: 'Cleared: default target is now the first connected browser.',
    };
  }

  const browsers = listLiveBrowsers();
  const controllableBrowsers = browsers.filter(isConnectedBrowser);
  const match = findBrowser(controllableBrowsers, selector);
  if (!match)
    throw createTransportError(formatNoMatchError(selector, browsers), 'BROWSER_NOT_FOUND');
  setDefaultBrowser(undefined);
  writeDefaultBrowser(match.browserId);
  return { selected: { browserId: match.browserId, name: match.browserName } };
}

/** Deduplicates concurrent recovery attempts in long-lived clients such as the MCP server. */
let persistentSpawnPromise: Promise<boolean> | null = null;
let inventoryListPromise: Promise<Record<string, any>> | null = null;
let inventoryListCache: {
  key: string;
  until: number;
  result?: Record<string, any>;
  error?: unknown;
} | null = null;
const INVENTORY_STARTUP_TIMEOUT_MS = 3_000;
const INVENTORY_RETRY_INTERVAL_MS = 50;
const INVENTORY_CACHE_MS = 2_000;

function instanceSocketPath(pid: number): string {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\mearl-agent-${pid}`
    : path.join(os.tmpdir(), `mearl-agent-${pid}.sock`);
}

function inventoryCacheKey(): string {
  const browsers = listLiveBrowsers()
    .map(browser => [
      browser.browserId,
      browser.pid,
      browser.socketPath,
      browser.status,
      browser.updatedAt,
    ])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const providers = listInstalledProviders()
    .map(provider => provider.providerId)
    .sort();
  return JSON.stringify({ browsers, providers });
}

async function spawnNativeHost(args: string[]): Promise<number | undefined> {
  const { spawn } = await import('node:child_process');
  const entry = process.env.MEARL_NATIVE_HOST_ENTRY;
  const launch = entry
    ? { command: process.execPath, args: [entry, ...args] }
    : resolveExecutableSpawn('mearl-native-host', args);
  return new Promise((resolve, reject) => {
    const child = spawn(launch.command, launch.args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      ...(launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve(child.pid);
    });
  });
}

/**
 * Attempt to spawn `mearl-native-host` in the background (detached).
 * Returns true if a spawn was attempted (regardless of success).
 */
async function trySpawnNativeHost(): Promise<boolean> {
  if (persistentSpawnPromise) return persistentSpawnPromise;

  const spawnPromise = (async () => {
    try {
      await spawnNativeHost(['--daemon', '--inventory']);
      return true;
    } catch {
      return false;
    }
  })();

  persistentSpawnPromise = spawnPromise;
  try {
    return await spawnPromise;
  } finally {
    if (persistentSpawnPromise === spawnPromise) persistentSpawnPromise = null;
  }
}

async function loadLocalBrowserList(
  timeoutSec: number,
  controlSource: CompatibleControlSource,
  requestDeadline?: number,
): Promise<Record<string, any>> {
  if (inventoryListPromise) return inventoryListPromise;
  const cacheKey = inventoryCacheKey();
  if (
    inventoryListCache &&
    inventoryListCache.key === cacheKey &&
    Date.now() < inventoryListCache.until
  ) {
    if (inventoryListCache.error) throw inventoryListCache.error;
    return inventoryListCache.result!;
  }
  inventoryListCache = null;
  const request = (async () => {
    const pid = await spawnNativeHost(['--daemon', '--inventory', '--skip-browser-registration']);
    if (pid === undefined) throw new Error('Native host did not report its process id');
    const socketPath = instanceSocketPath(pid);
    const deadline = Math.min(Date.now() + timeoutSec * 1_000, requestDeadline ?? Infinity);
    const startupDeadline = Math.min(deadline, Date.now() + INVENTORY_STARTUP_TIMEOUT_MS);
    while (true) {
      try {
        return await invokeOnce(
          'browser_list',
          {},
          timeoutSec,
          socketPath,
          controlSource,
          undefined,
          undefined,
          deadline,
        );
      } catch (error) {
        if (!isConnError(error) || Date.now() >= startupDeadline) throw error;
        await new Promise(resolve => setTimeout(resolve, INVENTORY_RETRY_INTERVAL_MS));
      }
    }
  })();
  inventoryListPromise = request;
  try {
    const result = await request;
    inventoryListCache = { key: cacheKey, result, until: Date.now() + INVENTORY_CACHE_MS };
    return result;
  } catch (error) {
    inventoryListCache = { key: cacheKey, error, until: Date.now() + INVENTORY_CACHE_MS };
    throw error;
  } finally {
    if (inventoryListPromise === request) inventoryListPromise = null;
  }
}

/**
 * Send an action request to the native host and wait for the response.
 *
 * Target resolution order: explicit options.browser → active session → setDefaultBrowser →
 * env var MEARL_BROWSER → persisted default (~/.mearl/default-browser.json) → first connected
 * browser in stable priority order. If the registry is empty,
 * falls back to the legacy well-known socket and starts the native host when the socket is missing or stale.
 */
export function invoke(
  action: string,
  data: Record<string, any> = {},
  options: InvokeOptions = {},
): Promise<any> {
  const target = decodeBrowserTarget(options.browser);
  if (target?.connector) {
    if (target.connector !== options.connectorId)
      return Promise.reject(new Error('The browser belongs to a different cloud connector'));
    options = { ...options, browser: encodeBrowserTarget({ browser: target.browser }) };
  }
  if (action === '__resolve_action_target') {
    if (!isBrowserCapabilityAction(data.action))
      return Promise.reject(new Error('Invalid browser capability action'));
    const target = resolveLocalActionTarget(data.action, data.data ?? {}, options);
    const browser =
      target?.browser ??
      (target?.socketPath
        ? listLiveBrowsers().find(
            item =>
              item.socketPath === target.socketPath &&
              supportsAction(item, data.action, data.data ?? {}),
          )?.browserId
        : undefined);
    return Promise.resolve(browser ? { browser } : null);
  }
  if (action === 'browser_manage' && data?.operation === 'select') {
    try {
      parseBrowserManageParams(data);
      if (options.controlSessionId)
        throw new Error('browser_manage does not accept a control session');
      return Promise.resolve(selectBrowserResult({ browser: options.browser ?? data.browser }));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  const {
    timeoutSec = resolveActionTimeoutSec(action, data),
    browser,
    controlSource = 'local',
  } = options;
  if (action === '__control_session_resolve') {
    return resolveControlSession(data.sessionId, timeoutSec, controlSource);
  }
  if (action === 'session_list') {
    if (options.controlSessionId)
      throw new Error('session_list does not accept a session override');
    return listControlSessions(
      browser,
      timeoutSec,
      controlSource,
      options.socketPath,
      options.deadline,
    );
  }
  // Keep Provider discovery parameters literal when received from a cloud peer.
  const discovery =
    action === 'browser_list' && controlSource !== 'local'
      ? parseBrowserListParams(data)
      : undefined;
  const resolvedData = discovery ? { ...data } : resolveFileRefs(data);
  Object.defineProperty(resolvedData, SESSION_OPTION, { value: options.controlSessionId });
  if (action === 'browser_manage') {
    parseBrowserManageParams(resolvedData);
    if (options.controlSessionId)
      throw new Error('browser_manage does not accept a control session');
  }
  if (action === 'session_manage') parseSessionManageParams(resolvedData);
  if (action === 'browser_list') {
    const query = discovery ?? parseBrowserListParams(resolvedData);
    if (query) {
      return (async () => {
        if (
          options.socketPath ||
          browser ||
          options.controlSessionId ||
          (controlSource !== 'local' && !(options.connectorId && options.allowProviderDiscovery))
        )
          throw new Error(
            'Provider discovery requires a local query or an explicitly selected cloud connector',
          );
        const provider = listInstalledProviders().find(
          provider => provider.providerId === query.provider,
        );
        if (!provider) throw new Error(`Provider is not registered: ${query.provider}`);
        const providerBrowsers = () =>
          browserListFromProviderRecords(
            listLiveBrowsers().filter(browser => browser.provider?.id === query.provider),
          );
        if (!query.launchForm) {
          if (!readLiveProvider(query.provider)) {
            await ensureInstalledProvidersRunning([query.provider]).catch(() => {});
          }
          const {
            name,
            help,
            documentationUrl,
            inputSchema,
            openOperations,
            controlSessionModes,
            dynamicLaunchForm,
          } = provider.browserType;
          const definition: BrowserProviderDefinition = {
            provider: {
              id: provider.providerId,
              name: provider.name,
              builtin: false,
              version: provider.version,
              protocolVersion: provider.protocolVersion,
            },
            browserType: {
              name,
              help,
              documentationUrl,
              inputSchema,
              openOperations,
              controlSessionModes,
              dynamicLaunchForm,
            },
          };
          return decorateBrowserListResult({
            ...providerBrowsers(),
            providerDefinition: definition,
          });
        }
        if (!provider.browserType.dynamicLaunchForm)
          throw new Error(`Provider does not support dynamic launch forms: ${query.provider}`);
        const warnings = await ensureInstalledProvidersRunning([query.provider]);
        if (warnings.length) throw new Error(warnings.join('; '));
        const live = readLiveProvider(query.provider);
        if (!live) throw new Error(`Provider did not start: ${query.provider}`);
        assertProviderProtocolVersion(live.providerProtocolVersion, query.provider);
        const form = await invokeOnce(
          'browser_providers',
          { operation: 'launch_form', ...query.launchForm },
          timeoutSec,
          live.socketPath,
          controlSource,
        );
        validateProviderLaunchForm(form);
        return decorateBrowserListResult({
          ...providerBrowsers(),
          discovery: {
            provider: provider.providerId,
            openOperation: browserProviderFormOperation(provider.browserType, form),
            launchForm: form,
          },
        });
      })();
    }
    return dispatchInvoke(
      action,
      resolvedData,
      timeoutSec,
      undefined,
      controlSource,
      options.socketPath,
      options.deadline,
    ).then(result => {
      const providers = listInstalledProviders().map(provider => ({
        id: provider.providerId,
        name: provider.name,
        builtin: false,
        version: provider.version,
        protocolVersion: provider.protocolVersion,
      }));
      return decorateBrowserListResult({
        ...result,
        ...(providers.length ? { providers } : {}),
      });
    });
  }
  const opensBrowser =
    action === 'browser_manage' &&
    (resolvedData.operation === 'launch' || resolvedData.operation === 'attach');
  const sessionId = options.controlSessionId;
  if (
    !browser &&
    !options.socketPath &&
    !process.env.MEARL_SOCKET_PATH?.trim() &&
    sessionId &&
    sessionId !== 'new'
  ) {
    return resolveControlSession(sessionId, timeoutSec, controlSource, options.deadline).then(
      ({ session }) => {
        if (!session?.browserId) throw new Error('CONTROL_SESSION_NOT_FOUND');
        return dispatchInvoke(
          action,
          resolvedData,
          timeoutSec,
          session.browserId,
          controlSource,
          undefined,
          options.deadline,
        );
      },
    );
  }
  const resolvedDefault = opensBrowser
    ? { selector: undefined, fromPersisted: false }
    : effectiveDefaultBrowser();
  const selector = browser ?? resolvedDefault.selector;
  return dispatchInvoke(
    action,
    resolvedData,
    timeoutSec,
    selector,
    controlSource,
    options.socketPath,
    options.deadline,
    !browser && resolvedDefault.fromPersisted,
  );
}

/** Infrastructure calls stay on this machine even when an Agent has selected an external browser. */
export function invokeLocalHost(
  action: string,
  data: Record<string, any> = {},
  options: Pick<InvokeOptions, 'timeoutSec' | 'socketPath'> = {},
): Promise<any> {
  const timeoutSec = options.timeoutSec ?? resolveActionTimeoutSec(action, data);
  const socketPath = options.socketPath ?? process.env.MEARL_SOCKET_PATH?.trim();
  const accepted = resolveFileRefs(data);
  return socketPath
    ? invokeOnce(action, accepted, timeoutSec, socketPath, 'local')
    : invokeViaLegacy(action, accepted, timeoutSec, 'local', false, true);
}

async function listControlSessions(
  selector: string | undefined,
  timeoutSec: number,
  controlSource: CompatibleControlSource,
  socketPath?: string,
  deadline?: number,
) {
  const explicitSocket = socketPath ?? process.env.MEARL_SOCKET_PATH?.trim();
  const browsers = listLiveBrowsers();
  const target = !socketPath && selector ? findBrowser(browsers, selector) : undefined;
  if (selector && !socketPath && !target) {
    throw createTransportError(formatNoMatchError(selector, browsers), 'BROWSER_NOT_FOUND');
  }
  const sockets = new Set<string>();
  if (target) {
    if (target.transport !== 'provider') sockets.add(target.socketPath);
  } else if (explicitSocket) {
    sockets.add(explicitSocket);
  } else {
    for (const browser of browsers) {
      if (browser.transport !== 'provider') sockets.add(browser.socketPath);
    }
  }
  if (target?.transport === 'provider' || (!explicitSocket && !target)) {
    const host = readProviderControlHost();
    if (host) sockets.add(host.socketPath);
  }
  const requests = [...sockets].map(path =>
    invokeOnce('session_list', {}, timeoutSec, path, controlSource, undefined, undefined, deadline),
  );
  const results = await Promise.allSettled(requests);
  const warnings = results.flatMap(result =>
    result.status === 'rejected' ? [String(result.reason?.message ?? result.reason)] : [],
  );
  if ((selector || explicitSocket) && results.length && warnings.length === results.length)
    throw new Error(warnings.join('; '));
  const sessions = results
    .flatMap(result =>
      result.status === 'fulfilled' && Array.isArray(result.value?.sessions)
        ? result.value.sessions
        : [],
    )
    .filter(session => !target || session.browserId === target.browserId);
  return { sessions, ...(warnings.length ? { warnings } : {}) };
}

/** Session ownership lives in the control hosts and survives individual CLI connections. */
async function resolveControlSession(
  sessionId: string,
  timeoutSec: number,
  controlSource: CompatibleControlSource,
  deadline?: number,
): Promise<any> {
  const browsers = listLiveBrowsers();
  const configuredSocketPath = process.env.MEARL_SOCKET_PATH?.trim();
  const sockets = configuredSocketPath
    ? [configuredSocketPath]
    : [
        ...new Set(
          browsers
            .filter(browser => browser.transport !== 'provider')
            .map(browser => browser.socketPath),
        ),
      ];
  const provider = configuredSocketPath
    ? undefined
    : browsers.find(browser => browser.transport === 'provider');
  if (!sockets.length && !provider) sockets.push(SOCKET_PATH);
  const requests = sockets.map(socketPath =>
    invokeOnce(
      '__control_session_resolve',
      { sessionId },
      timeoutSec,
      socketPath,
      controlSource,
      undefined,
      undefined,
      deadline,
    ),
  );
  if (provider) {
    requests.push(
      invokeOnce(
        '__control_session_resolve',
        { sessionId },
        timeoutSec,
        provider.socketPath,
        controlSource,
        provider.browserId,
        undefined,
        deadline,
      ),
    );
  }
  const results = await Promise.allSettled(requests);
  const sessions = results.flatMap(result =>
    result.status === 'fulfilled' && result.value?.session?.sessionId === sessionId
      ? [result.value.session]
      : [],
  );
  if (sessions.length > 1) throw new Error('CONTROL_SESSION_AMBIGUOUS: multiple hosts own this id');
  if (sessions.length) return { session: sessions[0] };
  const failure = results.find(
    result => result.status === 'rejected' && !isConnError(result.reason),
  );
  if (failure?.status === 'rejected') throw failure.reason;
  return { session: null };
}

function isConnError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === 'ENOENT' || code === 'ECONNREFUSED';
}

function isSocketSandboxError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'EPERM';
}

function isUnavailableConnection(error: unknown): boolean {
  const cause = (error as Error & { cause?: unknown }).cause ?? error;
  const code = (cause as NodeJS.ErrnoException)?.code;
  return (
    isConnError(cause) ||
    isSocketSandboxError(cause) ||
    code === 'EACCES' ||
    code === 'BROWSER_SOCKET_UNAVAILABLE'
  );
}

async function dispatchInvoke(
  action: string,
  data: Record<string, any>,
  timeoutSec: number,
  selector: string | undefined,
  controlSource: CompatibleControlSource,
  socketPath?: string,
  deadline?: number,
  selectorIsPersistedDefault = false,
): Promise<any> {
  const pinnedTarget = decodeBrowserTarget(selector);
  if (pinnedTarget?.connector) throw new Error('An IPC browser target must be local to this host');
  const opensBrowser =
    action === 'browser_manage' && (data.operation === 'launch' || data.operation === 'attach');
  const instanceOperation =
    action === 'browser_manage' && (data.operation === 'close' || data.operation === 'detach');
  if (instanceOperation && !selector)
    throw new Error('Specify the browser with --browser <id|name>');
  const send = (path: string, target?: LiveBrowser) =>
    invokeOnce(
      action,
      action === 'browser_manage' && data.operation === 'close' && target?.transport !== 'provider'
        ? { ...data, browser: pinnedTarget ? selector : (target?.browserId ?? selector) }
        : data,
      timeoutSec,
      path,
      controlSource,
      target?.transport === 'provider' ? target.browserId : undefined,
      target?.capabilities?.controlSessionMode,
      deadline,
    );
  const configuredSocketPath = socketPath ?? process.env.MEARL_SOCKET_PATH?.trim();
  if (configuredSocketPath && (socketPath || !selector)) {
    try {
      return await send(configuredSocketPath);
    } catch (error) {
      if (isConnError(error) || isSocketSandboxError(error)) {
        throw createTransportError(
          formatConnectError(error as NodeJS.ErrnoException, configuredSocketPath),
          'BROWSER_SOCKET_UNAVAILABLE',
          { cause: error },
        );
      }
      throw error;
    }
  }

  const browsers = listLiveBrowsers();
  // Explicit target: must match a live browser; do not silently fall back.
  if (selector) {
    const match = findBrowser(browsers, selector, instanceOperation);
    if (!match) {
      if (action === 'browser_manage' && data.operation === 'close')
        return invokeViaLegacy(
          action,
          { ...data, browser: selector },
          timeoutSec,
          controlSource,
          false,
          true,
          deadline,
        );
      throw createTransportError(
        formatNoMatchError(selector, browsers, selectorIsPersistedDefault),
        'BROWSER_NOT_FOUND',
      );
    }
    if (opensBrowser && match.transport === 'provider')
      return invokeViaLegacy(action, data, timeoutSec, controlSource, false, true, deadline);
    if (match.status === 'pairing' && action !== 'get_versions' && action !== 'browser_manage') {
      throw createTransportError(
        `Browser ${describeBrowser(match)} is waiting for device pairing`,
        'BROWSER_PAIRING_REQUIRED',
      );
    }
    if (!supportsAction(match, action, data)) {
      throw createTransportError(
        `Browser ${describeBrowser(match)} does not support ${action}`,
        'BROWSER_ACTION_UNSUPPORTED',
      );
    }
    try {
      return await send(match.socketPath, match);
    } catch (error) {
      if (isConnError(error) || isSocketSandboxError(error)) {
        throw createTransportError(
          formatConnectError(error as NodeJS.ErrnoException, match.socketPath),
          'BROWSER_SOCKET_UNAVAILABLE',
          { cause: error },
        );
      }
      throw error;
    }
  }

  // No explicit target: prefer the first live browser in stable priority order; on a
  // stale socket, fall through to the legacy path + auto-spawn.
  const candidates = routableBrowsers(browsers, action, data);
  if (candidates.length > 0) {
    const target = candidates[0]!;
    try {
      return await send(target.socketPath, target);
    } catch (error) {
      if (isSocketSandboxError(error)) {
        throw createTransportError(
          formatConnectError(error as NodeJS.ErrnoException, target.socketPath),
          'BROWSER_SOCKET_UNAVAILABLE',
          { cause: error },
        );
      }
      if (!isConnError(error)) throw error;
    }
  }

  if (action === 'browser_list') {
    try {
      return await loadLocalBrowserList(timeoutSec, controlSource, deadline);
    } catch (error) {
      if (
        isUnavailableConnection(error) &&
        browsers.some(browser => browser.transport === 'provider') &&
        areInstalledProvidersRunning()
      ) {
        return withInventoryWarning(browserListFromProviderRecords(browsers), error);
      }
      throw error;
    }
  }

  // A browser command can be the first request in a script without the extension.
  const session = (data as typeof data & { [SESSION_OPTION]?: string })[SESSION_OPTION];
  if (
    (!session || session === 'new') &&
    (action === 'page_record' ||
      (action !== 'browser_release' && isBrowserCapabilityAction(action)) ||
      (action === 'session_manage' && data.operation === 'new'))
  ) {
    await loadLocalBrowserList(timeoutSec, controlSource, deadline).catch(() => undefined);
    const discovered = routableBrowsers(listLiveBrowsers(), action, data).find(
      target => target.socketPath !== candidates[0]?.socketPath,
    );
    if (discovered) return send(discovered.socketPath, discovered);
  }

  return invokeViaLegacy(action, data, timeoutSec, controlSource, false, opensBrowser, deadline);
}

/** Legacy well-known socket, repairing a missing or stale endpoint and retrying once. */
async function invokeViaLegacy(
  action: string,
  data: Record<string, any>,
  timeoutSec: number,
  controlSource: CompatibleControlSource,
  isRetry: boolean,
  localOnly = false,
  deadline?: number,
): Promise<any> {
  const legacySocketIdentity = readOwnedSocketIdentity(SOCKET_PATH);
  try {
    return await invokeOnce(
      action,
      data,
      timeoutSec,
      SOCKET_PATH,
      controlSource,
      undefined,
      undefined,
      deadline,
    );
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    const shouldAttemptSpawn = err.code === 'ENOENT' || err.code === 'ECONNREFUSED';
    if (shouldAttemptSpawn && !isRetry) {
      if (err.code === 'ECONNREFUSED') removeStaleSocket(SOCKET_PATH, legacySocketIdentity);
      const spawned = await trySpawnNativeHost();
      if (spawned) {
        await new Promise(r => setTimeout(r, 1200));
        const browsers = listLiveBrowsers();
        const target = browsers.find(
          browser =>
            isConnectedBrowser(browser) &&
            (!localOnly || browser.transport !== 'provider') &&
            supportsAction(browser, action, data),
        );
        if (target) {
          return invokeOnce(
            action,
            data,
            timeoutSec,
            target.socketPath,
            controlSource,
            target.transport === 'provider' ? target.browserId : undefined,
            target.capabilities?.controlSessionMode,
            deadline,
          );
        }
        return invokeViaLegacy(
          action,
          data,
          timeoutSec,
          controlSource,
          /* isRetry */ true,
          localOnly,
          deadline,
        );
      }
    }
    if (err instanceof Error && !isConnError(err) && !isSocketSandboxError(err)) throw err;
    throw createTransportError(formatConnectError(err, SOCKET_PATH), 'BROWSER_SOCKET_UNAVAILABLE', {
      cause: error,
    });
  }
}

async function invokeOnce(
  action: string,
  data: Record<string, any>,
  timeoutSec: number,
  socketPath: string,
  controlSource: CompatibleControlSource,
  providerTarget?: string,
  controlSessionMode?: BrowserControlSessionMode,
  requestDeadline?: number,
): Promise<any> {
  if (requestDeadline !== undefined && Date.now() >= requestDeadline)
    throw new Error('Browser request deadline exceeded before dispatch');
  if (providerTarget) {
    const host = await ensureProviderControlHost(Math.min(timeoutSec * 1000, 10_000));
    assertProviderControlSessionMode(host, controlSessionMode);
    socketPath = host.socketPath;
  }
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const deadline = Math.min(Date.now() + Math.ceil(timeoutSec * 1000), requestDeadline ?? Infinity);

  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32' && fs.existsSync(socketPath) && process.getuid) {
      const ownerUid = fs.statSync(socketPath).uid;
      if (ownerUid !== process.getuid()) {
        reject(
          createTransportError(
            `Refusing to connect to a socket not owned by the current user: ${socketPath}`,
            'BROWSER_SOCKET_UNAVAILABLE',
          ),
        );
        return;
      }
    }

    const socket = net.createConnection(socketPath);
    let settled = false;
    let buffer = '';
    const decoder = new StringDecoder('utf8');

    const settle = (error: unknown, result?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.end();
      if (error) reject(error instanceof Error ? error : new Error(String(error)));
      else resolve(result);
    };

    const timer = setTimeout(
      () => {
        settle(new Error(`Request timed out after ${timeoutSec} seconds`));
      },
      Math.max(0, Math.min(timeoutSec * 1000, deadline - Date.now())),
    );

    socket.on('connect', () => {
      if (Date.now() >= deadline) {
        settle(new Error('Browser request deadline exceeded before dispatch'));
        return;
      }
      const message: Record<string, any> = {
        id,
        action,
        data,
        version: CLIENT_VERSION,
        protocolVersion: MEARL_PROVIDER_PROTOCOL_VERSION,
        controlSource: toControlSourceWireValue(controlSource),
        deadline,
      };
      if ((data as any)[SESSION_OPTION]) message.controlSessionId = (data as any)[SESSION_OPTION];
      if (providerTarget) {
        message.providerTarget = providerTarget;
      }
      socket.write(JSON.stringify(message) + '\n');
    });

    socket.on('data', chunk => {
      buffer += decoder.write(chunk);
      if (Buffer.byteLength(buffer, 'utf-8') > MAX_SOCKET_BUFFER_SIZE) {
        settle(new Error(`Socket response exceeded the ${MAX_SOCKET_BUFFER_SIZE}-byte limit`));
        return;
      }

      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);

        if (!line.trim()) continue;

        try {
          const response = JSON.parse(line);
          if (response.id !== id) continue;

          if (response.versionWarning) {
            console.warn(response.versionWarning);
          }

          if (response.success) {
            settle(null, response.data);
          } else if (
            action === 'browser_manage' &&
            data.operation === 'attach' &&
            typeof data.provider === 'string' &&
            data.provider.trim() === 'cdp' &&
            response.error === 'Provider is not registered: cdp'
          ) {
            settle(
              new Error(
                'The connected Native Host does not include the CDP Provider. Update Mearl or reload the extension to restart its Native Host, then retry.',
              ),
            );
          } else {
            settle(browserActionResponseError(response, 'Socket server returned an unknown error'));
          }
          return;
        } catch {
          settle(new Error(`Invalid JSON response: ${line}`));
          return;
        }
      }
    });

    // Preserve the raw error (with .code) so the caller can branch on
    // ENOENT / ECONNREFUSED to prune stale sockets or auto-spawn.
    socket.on('error', (error: NodeJS.ErrnoException) => settle(error));

    socket.on('end', () => {
      if (!settled) settle(new Error('Socket closed before a response was received'));
    });
  });
}

const EXTENSION_INSTALL_URL =
  'https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm';

function formatConnectError(error: NodeJS.ErrnoException, socketPath: string): string {
  if (error.code === 'ENOENT') {
    return [
      `Socket not found: ${socketPath}`,
      'This is the desktop host IPC used by the CLI, MCP and client SDK. Run mearl check --local first.',
      'For desktop CDP, enable remote debugging in Chrome or Electron, then connect following mearl guide browsers.',
      `For the extension, install the Mearl extension (${EXTENSION_INSTALL_URL}), run mearl-native-host --init and reopen the extension. Setup installation and MCP configuration also register the extension connection.`,
      'If the CLI or host command is missing, run npx @mearl/setup --local --yes. createPageRuntime connects to CDP in-process and needs no local IPC or extension registration.',
    ].join('\n');
  }

  if (error.code === 'ECONNREFUSED') {
    return [
      `Socket connection refused: ${socketPath}`,
      'Tried to handle the stale socket, but automatic native host recovery still failed. Run mearl check --local to locate the fault.',
      'For desktop CDP, confirm the debugging endpoint is still available. For the extension, confirm Chrome is running and reload the extension at chrome://extensions.',
    ].join('\n');
  }

  if (error.code === 'EPERM') {
    return [
      `Socket connection blocked by the execution environment: ${socketPath}`,
      'The current process lacks permission to access this Mearl Unix socket (EPERM).',
      'If the command runs in an agent sandbox, add this exact socket to the Unix socket allowlist and retry.',
      'Do not reinstall the browser extension, and do not use sudo or change socket permissions.',
    ].join('\n');
  }

  return [
    `Socket connection failed: ${error.message}`,
    'Run mearl check --local to check the desktop host IPC.',
  ].join('\n');
}

/** Error message when a browser selector or persisted default matches no live browser. */
function formatNoMatchError(
  selector: string,
  browsers: ReturnType<typeof listLiveBrowsers>,
  isPersistedDefault = false,
): string {
  const available = browsers.length
    ? browsers.map(b => `  - ${describeBrowser(b)}`).join('\n')
    : '  (no browsers connected)';
  if (isPersistedDefault) {
    const displayId = isShortBrowserId(selector) ? selector : localBrowserShortId(selector);
    return [
      `Default browser "${displayId}" is not connected.`,
      'Connected browsers:',
      available,
      '',
      'Start it, pass --browser <id|name>, or run `mearl browser_manage --browser <id|name> --payload \'{"operation":"select"}\'` to change the default.',
    ].join('\n');
  }
  return [
    `No browser matches "${selector}".`,
    'Connected browsers:',
    available,
    '',
    'Run `mearl browser_list` for the full list; match by browserId or name.',
  ].join('\n');
}

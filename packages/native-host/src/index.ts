#!/usr/bin/env node
import { nativeCapabilityDirectory } from './page-runtime-store.js';
import { createNativePresetAutoUpdater } from './preset-auto-update.js';
import { nativeCapabilities } from './native-capability-services.js';
import { PresetBrowserTransfer } from '@mearl/setup/preset';
import { PresetComponentInstaller } from './preset-components.js';
import { NativePresetInstallation } from './preset-installation.js';
import { pluginPageResults } from './plugin-page-results.js';
import {
  callPluginPageService,
  callPluginStateService,
  callPluginModelService,
} from './plugin-host-services.js';
import { listInstalledAppProfiles } from './app-profile-catalog.js';
import { ControlSessionManager } from './control-session-manager.js';
import { BrowserEnhancementGateway } from './browser-enhancement-gateway.js';
import { ProviderTaskExtension } from './provider-task-extension.js';
import { requestBrowserSocket } from './browser-socket-request.js';
import { providerRequestTimeoutMs } from './provider-request-timeout.js';
import { readProviderControlHost } from '@mearl/provider/host';
import { decodeBrowserTarget } from '@mearl/client';

import type { Server } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearDefaultBrowser,
  keyedDir,
  pruneOrphanLogs,
  readDefaultBrowser,
  readOwnedSocketIdentity,
  removeStaleSocket,
  writeDefaultBrowser,
} from '@mearl/daemon-core';
import { ensureInstalledProvidersRunning } from '@mearl/provider/runtime';
import { createHostIpc, isSocketConnectionRefused, type HostDispatchResult } from './host-ipc.js';
import {
  isAgentServiceAction,
  BACKGROUND_JOBS_UNSUPPORTED,
  type BackgroundJobManageParams,
  type BackgroundJobManageResult,
  isExtensionBrowserAction,
  parseBrowserManageParams,
  parseSessionManageParams,
  resolveSessionManageId,
  type BrowserManageParams,
  isToolboxServiceAction,
  ExtensionRpcError,
  type HostToExtensionActionMap,
  type PageUploadChunkRequest,
  normalizeControlSource,
  validateRequiredActionTabId,
  type AgentServiceAction,
  type AgentServiceHandlerMap,
  type AgentServiceRequest,
  type AgentServiceResponse,
  type AgentChatRunOptions,
  type BrowserTransport,
  type BrowserReleaseFailure,
  type BrowserReleaseResult,
  type ControlSource,
} from '@mearl/browser-core';
import {
  initCloudConnector,
  startCloudConnector,
  stopCloudConnector,
  listCloudConnectors,
} from './cloud-connector.js';
import { listBrowserInventory } from './browser-inventory.js';
import {
  classifyAnalyticsError,
  flushAnalytics,
  normalizeBrowserFamily,
  trackAction,
} from './analytics.js';
import { AgentChatManager, type AgentProviderLoader } from './agent/manager.js';
import { ManagedAgentPrograms } from './agent/managed-programs.js';
import { readChatVisualization } from './agent/chat-visualization.js';
import { AgentSkillManager } from './agent/skill-manager.js';
import { pickWorkspaceDirectory } from './agent/workspace-directory.js';
import {
  initBrowserRegistry,
  listRegisteredBrowsers,
  pruneDeadBrowsers,
} from './browser-registry.js';
import { isPrivateExtensionAction } from './internal-extension-actions.js';
import { NATIVE_HOST_VERSION } from './version.js';
import {
  GracefulRestartController,
  NativeHostUpdateCoordinator,
  runNativeHostUpdate,
} from './host-updater.js';
import { updateSetupManagedExtension } from './extension-updater.js';
import { parseNativeHostRuntimeArgs, type NativeHostRuntimeArgs } from './runtimeArgs.js';
import {
  resolveSandboxBrowserAccess,
  resolveSandboxBrowserAccessCapability,
  type SandboxBrowserAccessCapability,
} from './sandbox-browser-access.js';
import { CdpBrowserProvider } from './builtin-providers/cdp.js';
import { CDP_PROVIDER, createCdpAttachProvider } from './builtin-providers/cdp-attach.js';
import { ExtensionBrowserProvider } from './builtin-providers/extension.js';
import { createLocalBrowserProvider } from './builtin-providers/local.js';
import type { HostBrowserProvider } from './builtin-providers/host-browser-provider.js';
import { assertBrowserRequestDeadline } from './control-session.js';
import { CLOSED_OWN_MANAGED_HOST } from './managed-browser.js';
import { handleBrowserInstanceInvoke } from './browser-instance-invoke.js';
import { BrowserProviderCoordinator } from './browser-provider-coordinator.js';
import {
  listProviderControlSessions,
  openProviderTaskFromExtension,
  updateProviderControlSession,
} from './browser-provider.js';
import {
  startAppAuthorization,
  waitAppAuthorization,
  closeAppAuthorization,
  closeAppAuthorizations,
} from './app-authorization.js';
import {
  findPluginRegistration,
  getPluginPermissions,
  hasPluginPermission,
  setPluginGrantedPermissions,
} from '@mearl/client/plugin';
import { normalizeCookieDomains } from './browser-cookie-copy.js';
import {
  invokeToolboxPluginTool,
  handleToolboxTask,
  handleToolboxToolPermissions,
  listToolboxPluginTools,
  openToolboxPluginTool,
  readToolboxPluginPageChunk,
  readToolboxPluginResult,
  uninstallToolboxPlugin,
  setToolboxSkillEnabled,
} from './toolbox-service.js';

process.env.MEARL_NATIVE_HOST_ENTRY ??= fileURLToPath(import.meta.url);

// CLI argument handling — runs before the native host server starts.
const cliArgs = process.argv.slice(2);
const cliArg = cliArgs[0];

if (cliArg === '--provider-control') {
  const { runProviderControlHost } = await import('./provider-control-host.js');
  await runProviderControlHost(cliArgs[1] ?? '');
  process.exit(0);
}

// Route manifest lifecycle commands to the install entry point.
if (
  cliArg === '--init' ||
  cliArg === '--uninstall' ||
  cliArg === 'init' ||
  cliArg === 'uninstall'
) {
  const { runCli } = await import('./install.js');
  process.exit(await runCli(cliArgs));
}

function printCliHelp(): void {
  console.error(`mearl-native-host v${NATIVE_HOST_VERSION}

Usage:
  mearl-native-host [runtime-options]
  mearl-native-host <init|uninstall> [options]

Lifecycle commands:
  init [--mode <skills|mcp|both>] [--extension-id <id>] [--extra-extension-id <id>]
                             Initialize Native Messaging Host
                             (default: both — installs the Skills and MCP hosts)
  uninstall [--mode <skills|mcp|both>]
                             Remove Native Messaging Host registration

Runtime options:
  --daemon                   Start as standalone CDP daemon (no extension needed)
  --cdp-port <port>          CDP port for daemon mode (default 9222)
  --cdp-user-data-dir <dir>  Read DevToolsActivePort from this Chrome profile
  --cdp-endpoint-file <path> Read a private remote CDP WebSocket URL or JSON { url, headers?, handshakeTimeoutMs? } config from a file
  --skip-browser-registration
                             Keep this CDP runtime private to its Provider
  --browser-id <id>          Registry id for this CDP browser
  --browser-name <name>      Human-readable registry name
  --browser-headless         Mark this CDP browser as having no graphical display
  --version, -v              Show version
  --help, -h                 Show this help message

Compatibility aliases:
  --init, --uninstall        Established flag forms for lifecycle commands

Connection modes (auto-detected at runtime):
  Extension mode             Requires Mearl browser extension installed
  CDP mode (Chrome 145+)     No extension needed. Enable "Allow remote debugging"
                             at chrome://inspect/#remote-debugging (click Allow
                             in the Chrome dialog that appears).
  Auto-started daemon        Serves browser inventory and Provider lifecycle requests.

Examples:
  mearl-native-host init
  mearl-native-host init --mode skills
  mearl-native-host uninstall --mode skills
  mearl-native-host init --extension-id abcdefghijklmnopabcdefghijklmnop
  mearl-native-host init --extra-extension-id abcdefghijklmnopabcdefghijklmnop
  mearl-native-host --daemon
  mearl-native-host --version`);
}

if (!cliArg && process.stdin.isTTY) {
  printCliHelp();
  process.exit(0);
}

let runtimeArgs: NativeHostRuntimeArgs = {
  browserId: 'cdp',
  browserHeadless: false,
  browserName: 'CDP',
  cdpPort: 9222,
  daemon: false,
  attachCdp: false,
  help: false,
  inventory: false,
  skipBrowserRegistration: false,
  version: false,
};
if (cliArgs.length > 0) {
  try {
    runtimeArgs = await parseNativeHostRuntimeArgs(cliArgs);
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    printCliHelp();
    process.exit(2);
  }
}
if (runtimeArgs.version) {
  console.log(NATIVE_HOST_VERSION);
  process.exit(0);
}
if (runtimeArgs.help) {
  printCliHelp();
  process.exit(0);
}

const isDaemonMode = runtimeArgs.daemon;
const attachCdp = runtimeArgs.attachCdp;
const inventoryOnly = runtimeArgs.inventory;
const skipBrowserRegistration = runtimeArgs.skipBrowserRegistration;
const BROWSER_HEADLESS = runtimeArgs.browserHeadless;
const cdpEndpointSource = cliArgs.some(argument =>
  ['--cdp-port', '--cdp-user-data-dir', '--cdp-endpoint-file'].some(
    option => argument === option || argument.startsWith(`${option}=`),
  ),
)
  ? 'command-line'
  : 'built-in default';

function socketPathFor(suffix: string): string {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\mearl-agent${suffix}`
    : path.join(os.tmpdir(), `mearl-agent${suffix}.sock`);
}

/**
 * Well-known socket kept for backward compatibility with clients that predate
 * the per-browser registry. Bound best-effort, first-come, no-takeover — see
 * tryBindLegacySocket. New clients discover us via the registry instead.
 */
const LEGACY_SOCKET_PATH = socketPathFor('');

/**
 * This process's own socket — unique per pid, so multiple native-hosts (one per
 * browser) coexist without contention. Advertised in the browser registry.
 */
const INSTANCE_SOCKET_PATH = socketPathFor(`-${process.pid}`);

const INVENTORY_IDLE_EXIT_MS = 1000;
const ATTACH_REQUEST_IDLE_EXIT_MS = 10_000;

const EXTENSION_INSTALL_URL =
  'https://chromewebstore.google.com/detail/mearl/aoehhjnofngknnjefamjbplchbolghkm';

/**
 * Build a version-mismatch warning string when native-host and extension versions differ.
 * Returns `null` when versions match or the extension version is not yet known.
 */
function majorMinor(version: string): string {
  const parts = version.split('.');
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : version;
}

function extractChromeVersion(input: string): string | null {
  const match = /Chrome\/([\d.]+)/.exec(input);
  if (!match) return null;
  const parts = match[1]!.split('.');
  return parts.slice(0, 3).join('.');
}

const pendingPluginPermissions = new Map<string, Promise<boolean>>();

async function requestPluginPermissionFromHost(
  plugin: string,
  permission: string,
  interactive: boolean,
): Promise<{ granted: boolean; plugin: string; permission: string }> {
  const normalizedPlugin = plugin.trim();
  const registration = normalizedPlugin ? findPluginRegistration(normalizedPlugin) : undefined;
  if (!normalizedPlugin || !registration) {
    throw new Error(`Plugin is not registered: ${normalizedPlugin || 'unknown'}`);
  }
  const declared = registration.toolbox?.permissions?.includes(permission as never) === true;
  if (!declared) {
    throw new Error(
      `PLUGIN_PERMISSION_REQUIRED: Plugin "${normalizedPlugin}" did not declare permission "${permission}"`,
    );
  }
  if (hasPluginPermission(normalizedPlugin, permission as never)) {
    return { granted: true, plugin: normalizedPlugin, permission };
  }
  if (!interactive || !extensionProvider.connected) {
    throw new Error(
      `PLUGIN_PERMISSION_REQUIRED: Plugin "${normalizedPlugin}" requires user permission "${permission}"`,
    );
  }
  const key = `${normalizedPlugin}:${permission}`;
  let pending = pendingPluginPermissions.get(key);
  if (!pending) {
    pending = extensionProvider
      .requestPluginPermission({
        plugin: normalizedPlugin,
        title: registration.toolbox?.title || normalizedPlugin,
        permission,
      })
      .finally(() => pendingPluginPermissions.delete(key));
    pendingPluginPermissions.set(key, pending);
  }
  const granted = await pending;
  if (granted) {
    const current = getPluginPermissions(normalizedPlugin).granted;
    setPluginGrantedPermissions(normalizedPlugin, [...current, permission]);
  }
  return { granted, plugin: normalizedPlugin, permission };
}

async function readAuthorizedPluginCookies(
  plugin: string,
  payload: Record<string, any>,
  interactive: boolean,
): Promise<{ domains: string[]; cookies: unknown[] }> {
  const decision = await requestPluginPermissionFromHost(plugin, 'cookies.read', interactive);
  if (!decision.granted) {
    throw new Error(
      `PLUGIN_PERMISSION_DENIED: Permission "cookies.read" was denied for plugin "${decision.plugin}"`,
    );
  }
  const rawDomains = Array.isArray(payload.domains)
    ? payload.domains
    : typeof payload.url === 'string' && payload.url.trim()
      ? [payload.url.trim()]
      : [];
  const domains = normalizeCookieDomains(rawDomains);
  if (domains.length === 0 || domains.length > 16) {
    throw new Error('plugin_read_cookies requires 1-16 valid domains');
  }
  const cookies = await browserProvider().exportCookies(domains);
  return { domains, cookies };
}

async function managePluginSchedules(
  plugin: string,
  payload: Record<string, any>,
  localOnly: boolean,
): Promise<BackgroundJobManageResult> {
  if (!localOnly) {
    throw new Error('plugin_schedules is only available to local clients');
  }
  const normalizedPlugin = typeof plugin === 'string' ? plugin.trim() : '';
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(normalizedPlugin)) {
    throw new Error('plugin_schedules requires a valid plugin name');
  }
  if (!extensionProvider.connected) {
    throw new Error(
      `${BACKGROUND_JOBS_UNSUPPORTED}: background scheduled jobs require the Mearl Chrome extension`,
    );
  }
  const { plugin: _ignoredPlugin, owner: _ignoredOwner, ...rest } = payload ?? {};
  return extensionProvider.manageBackgroundJobs({
    ...rest,
    owner: `plugin:${normalizedPlugin}`,
  } as BackgroundJobManageParams);
}

function createNativePluginContext(interactive: boolean, pluginScope?: string) {
  const invokeBrowser = extensionProvider.createPluginInvoker(interactive);
  return {
    source: 'toolbox' as const,
    runModel: (
      plugin: string,
      request: import('@mearl/client').PluginModelRequest,
      execution: { signal?: AbortSignal; onProgress?: (progress: any) => void },
    ) => {
      if (pluginScope && plugin !== pluginScope)
        throw new Error('Plugin model is outside the tool scope');
      return callPluginModelService(
        plugin,
        { operation: 'run', request },
        () => createNativePluginContext(false).invoke,
        execution,
      ) as Promise<import('@mearl/client').PluginModelResult>;
    },
    invoke: (
      pluginAction: string,
      payload: Record<string, any> = {},
      options: { timeoutSec?: number } = {},
    ) => {
      if (pluginAction === 'plugin_state' || pluginAction === 'plugin_model') {
        const plugin = pluginScope ?? String(payload.plugin ?? '');
        if (pluginScope && payload.plugin !== pluginScope)
          throw new Error('Plugin request is outside the tool scope');
        return pluginAction === 'plugin_state'
          ? callPluginStateService(plugin, payload, () => createNativePluginContext(false).invoke)
          : callPluginModelService(plugin, payload, () => createNativePluginContext(false).invoke);
      }
      if (pluginAction === 'plugin_page') {
        const plugin = pluginScope ?? String(payload.plugin ?? '');
        if (pluginScope && payload.plugin !== pluginScope)
          throw new Error('Plugin page is outside the tool scope');
        return callPluginPageService(
          plugin,
          payload,
          () => createNativePluginContext(interactive).invoke,
          false,
          interactive,
        );
      }
      if (pluginAction === 'plugin_read_cookies') {
        return readAuthorizedPluginCookies(pluginScope ?? '', payload, interactive);
      }
      if (pluginAction === 'plugin_schedules') {
        const plugin = pluginScope ?? String(payload.plugin ?? '');
        if (pluginScope && payload.plugin && payload.plugin !== pluginScope) {
          throw new Error('Plugin schedule request is outside the tool scope');
        }
        return managePluginSchedules(plugin, payload, true);
      }
      if (pluginAction === 'agent_chat_run')
        return getAgentChatManager().runTask(payload as AgentChatRunOptions);
      return invokeBrowser(pluginAction, payload, options.timeoutSec);
    },
  };
}

async function getCurrentBrowserUserAgent(): Promise<string> {
  if (extensionProvider.connected) {
    try {
      const result = await extensionProvider.browserInfo();
      if (result.userAgent?.trim()) return result.userAgent;
    } catch {
      // Fall back to the CDP transport when the extension cannot report browser information.
    }
  }

  if (isDaemonMode && !inventoryOnly) {
    try {
      const result = await cdpProvider.browserInfo();
      if (result.userAgent?.trim()) return result.userAgent;
    } catch {
      // Surface one provider-neutral error below.
    }
  }
  throw new Error('Could not determine the control browser user agent for userAgentMode=desktop');
}

interface VersionInfo {
  nativeHost: string;
  extension: string | null;
  extensionId?: string;
  setupManagedPath?: string | null;
  browser: string | null;
  browserAccess?: BrowserAccessCapability;
}

type BrowserAccessCapability = SandboxBrowserAccessCapability;

type BrowserAccess = { kind: string; url: string };

function currentBrowserSupportsSandboxAccess(): boolean {
  return !BROWSER_HEADLESS;
}

function resolveBrowserAccessCapability(): BrowserAccessCapability | null {
  if (!currentBrowserSupportsSandboxAccess()) return null;
  return resolveSandboxBrowserAccessCapability();
}

async function resolveBrowserAccess(): Promise<BrowserAccess> {
  const capability = resolveBrowserAccessCapability();
  if (!capability) throw new Error('The selected browser does not expose a browser access URL');
  return resolveSandboxBrowserAccess();
}

async function collectVersions(includeLocalInfo = false): Promise<VersionInfo> {
  const browserAccess = resolveBrowserAccessCapability();
  const info: VersionInfo = {
    nativeHost: NATIVE_HOST_VERSION,
    extension: extensionProvider.version,
    browser: null,
    ...(browserAccess ? { browserAccess } : {}),
  };

  if (extensionProvider.connected) {
    try {
      const browserInfo = await extensionProvider.browserInfo();
      if (browserInfo?.userAgent) info.browser = extractChromeVersion(browserInfo.userAgent);
      if (browserInfo?.extensionVersion) info.extension = browserInfo.extensionVersion;
      if (includeLocalInfo) {
        if (browserInfo?.extensionId) info.extensionId = browserInfo.extensionId;
        if (
          typeof browserInfo?.setupManagedPath === 'string' ||
          browserInfo?.setupManagedPath === null
        ) {
          info.setupManagedPath = browserInfo.setupManagedPath;
        }
      }
    } catch {
      // extension might be older and not implement get_browser_info; fall through.
    }
  }

  if (!info.browser && isDaemonMode && !inventoryOnly) {
    try {
      const { product } = await cdpProvider.browserInfo();
      if (product) info.browser = extractChromeVersion(product);
    } catch {
      // The browser can be disconnected while the host is still available.
    }
  }

  return info;
}

function buildVersionWarning(clientVersion: string | undefined): string | null {
  const versions = [
    clientVersion ? { name: 'client', version: clientVersion } : null,
    { name: 'native-host', version: NATIVE_HOST_VERSION },
    extensionProvider.version ? { name: 'extension', version: extensionProvider.version } : null,
  ].filter(Boolean) as Array<{ name: string; version: string }>;

  const uniqueMajorMinor = new Set(versions.map(v => majorMinor(v.version)));
  if (uniqueMajorMinor.size <= 1) return null;

  const versionList = versions.map(v => `  - ${v.name}: ${v.version}`).join('\n');
  return [
    '⚠️ Mearl version mismatch detected:',
    versionList,
    '',
    'This may cause unexpected behavior. To update:',
    '  npx @mearl/setup update --local',
    `  Browser extension: ${EXTENSION_INSTALL_URL}`,
  ].join('\n');
}

/** Server bound to this process's unique instance socket (primary endpoint). */
let socketServer: Server | null = null;
/** Server bound to the legacy well-known socket, when we managed to acquire it. */
let legacyServer: Server | null = null;
let legacyBind: Promise<void> | undefined;
let inventoryExitTimer: ReturnType<typeof setTimeout> | null = null;
function cancelInventoryExit(): void {
  if (!inventoryExitTimer) return;
  clearTimeout(inventoryExitTimer);
  inventoryExitTimer = null;
}

function scheduleInventoryExit(delayMs = INVENTORY_IDLE_EXIT_MS): void {
  cancelInventoryExit();
  inventoryExitTimer = setTimeout(() => cleanupAndExit(0), delayMs);
  inventoryExitTimer.unref();
}

let controlSessionManager: ControlSessionManager | undefined;
let browserEnhancementGateway: BrowserEnhancementGateway | undefined;
function getBrowserEnhancementGateway(): BrowserEnhancementGateway {
  return (browserEnhancementGateway ??= new BrowserEnhancementGateway({
    browsers: listRegisteredBrowsers,
    controlHost: readProviderControlHost,
    available: () => extensionProvider.protocolReady,
    tabs: async deadline => {
      const result = await extensionProvider.request(
        'tab_list',
        {},
        providerRequestTimeoutMs('tab_list', {}, deadline),
        true,
      );
      return result.tabs.map((tab: { tabId: number }) => tab.tabId);
    },
    verifySource: (provider, tabId, deadline) =>
      requestBrowserSocket(
        provider.socketPath,
        '__provider_enhancement_target',
        { tabId },
        NATIVE_HOST_VERSION,
        providerRequestTimeoutMs('page_frames', {}, deadline),
        provider.providerBrowserId,
        undefined,
        { deadline },
      ),
    run: (action, data, work) =>
      getControlSessionManager().registry.run(undefined, action, data, work, 'extension'),
    invoke: (request, deadline) =>
      extensionProvider.request(
        '__browser_enhancement',
        { ...request, deadline },
        providerRequestTimeoutMs(
          request.operation === 'invoke' ? request.action : 'page_frames',
          request,
          deadline,
        ),
        true,
      ),
  }));
}

function getControlSessionManager(): ControlSessionManager {
  return (controlSessionManager ??= new ControlSessionManager({
    browserId: () => (isDaemonMode ? cdpProvider : extensionProvider).browserId,
    transport: defaultBrowserTransport,
    supportsUploadTransfer: () => extensionProvider.supportsUploadTransfer,
    supportsSessionRules: () => extensionProvider.supportsSessionRules,
    sessionRules: {
      set: (sessionId, tabIds, rule, origin, deadline) =>
        extensionProvider.setSessionRule(
          sessionId,
          tabIds,
          rule,
          normalizeControlSource(origin),
          deadline,
        ),
      get: (sessionId, origin, deadline) =>
        extensionProvider.getSessionRules(sessionId, normalizeControlSource(origin), deadline),
      sync: (sessionId, tabIds, deadline) =>
        extensionProvider.syncSessionRules(sessionId, tabIds, deadline),
      cleanup: (sessionId, preserveTabIds, deadline) =>
        extensionProvider.cleanupSessionRules(sessionId, preserveTabIds, deadline),
    },
    invoke: async (action, data, transport, deadline, trustedUpload, assertSessionActive) => {
      const { __mearlControlSource: origin, ...payload } = data;
      return (
        await dispatchHostRequest(
          { action, data: payload, controlSource: origin ?? 'local', transport, deadline },
          true,
          trustedUpload,
          assertSessionActive,
        )
      ).data;
    },
    deactivate: async (tabs, transport) => browserProvider(transport).deactivate?.(tabs),
    cleanup: (tabs, transport, preserveEnvironment, returningToAgent) =>
      browserProvider(transport).cleanup(tabs, preserveEnvironment, returningToAgent),
    download: (data, transport, origin, assertSessionActive) =>
      browserProvider(transport).download(
        data,
        normalizeControlSource(origin),
        assertSessionActive,
      ),
    openRecording: (transport, tabId, recordingId, options) =>
      browserProvider(transport).openRecording(tabId, recordingId, options),
    notify: () => {
      if (extensionProvider.connected) extensionProvider.send({ type: 'control_sessions_changed' });
    },
  }));
}

let taskExtension: ProviderTaskExtension | undefined;

function log(...args: any[]): void {
  if (process.env.MEARL_DEBUG === '1') console.error('[NativeHost]', ...args);
}

const presetBrowserTransfer = new PresetBrowserTransfer();
let presetBrowserSync: Promise<unknown> = Promise.resolve();
function requestPresetBrowser(
  data: HostToExtensionActionMap['__preset_browser']['request'],
): Promise<HostToExtensionActionMap['__preset_browser']['response']> {
  if (!extensionProvider.connected)
    return Promise.resolve({
      installationRevision: null,
      browserRevision: null,
      ready: false,
      settingsReady: false,
      error: 'EXTENSION_NOT_CONNECTED',
    });
  if (data.operation === 'status')
    return extensionProvider.request('__preset_browser', data, 15000, true);
  const next = presetBrowserSync
    .catch(() => {})
    .then(() => extensionProvider.request('__preset_browser', data, 120000, true));
  presetBrowserSync = next;
  return next;
}

const nativeHostUpdateCoordinator = new NativeHostUpdateCoordinator({
  hostVersion: NATIVE_HOST_VERSION,
  log,
  runUpdate: targetVersion => runNativeHostUpdate(targetVersion),
  requestRestart: () => {
    const outcome = gracefulRestartController.request();
    if (outcome.closeHost) shutdownWithDeadline();
  },
});

let activeExternalHostRequests = 0;
const gracefulRestartController = new GracefulRestartController({
  isBusy: () => activeExternalHostRequests > 0 || Boolean(agentChatManager?.hasActiveSessions()),
  requestRestart: () => {
    shutdownWithDeadline();
  },
  log,
});

let agentChatManager: AgentChatManager | null = null;
const managedAgentPrograms = new ManagedAgentPrograms();
const agentSkillManager = new AgentSkillManager();
const presetComponentInstaller = new PresetComponentInstaller({ skills: agentSkillManager });
const invokePresetHost: NonNullable<
  import('@mearl/setup/preset').PresetInstallerOptions['invoke']
> = async (action, data = {}) => {
  if (action === 'node_capabilities_reload') return nativeCapabilities.synchronize();
  if (action === 'node_capabilities_status') return nativeCapabilities.status();
  if (action === 'preset_browser_status') return requestPresetBrowser({ operation: 'status' });
  if (action === 'preset_browser_sync')
    return requestPresetBrowser({
      operation: 'sync',
      installationRevision: data.installationRevision,
    });
  if (action === 'preset_components_install' || action === 'preset_components_status')
    return action === 'preset_components_install'
      ? presetComponentInstaller.install(data.installationRevision, {
          replaceSkills: data.replaceSkills,
        })
      : presetComponentInstaller.status(data.installationRevision);
  throw new Error('Unsupported preset installation service');
};
const presetInstallation = new NativePresetInstallation({
  request: (data, timeoutMs) =>
    extensionProvider.request('__preset_installation', data, timeoutMs, true),
  invoke: invokePresetHost,
});

function getAgentChatManager(): AgentChatManager {
  if (!agentChatManager) {
    managedAgentPrograms.addToExecutableSearch();
    agentChatManager = new AgentChatManager(
      [
        {
          id: 'codex',
          load: async () => {
            const { CodexAgentProvider } = await import('@mearl/agent-runtime/codex');
            return new CodexAgentProvider(log, NATIVE_HOST_VERSION, INSTANCE_SOCKET_PATH);
          },
        },
        {
          id: 'antigravity',
          load: async () => {
            const { AntigravityAgentProvider } = await import('@mearl/agent-runtime/antigravity');
            return new AntigravityAgentProvider(log, NATIVE_HOST_VERSION);
          },
        },
      ],
      event => {
        try {
          extensionProvider.send({ type: 'agent_chat_event', data: event });
        } catch (error) {
          log('Failed to send agent chat event to extension:', String(error));
        }
      },
      {
        installedProviders: () => {
          const providers: Array<AgentProviderLoader & { revision: unknown }> = nativeCapabilities
            .entries('agent.provider.')
            .map(([name, create]) => ({
              id: name.slice('agent.provider.'.length),
              revision: create,
              load: async () => create({ log, version: NATIVE_HOST_VERSION }),
            }));
          if (!providers.some(provider => provider.id === 'qoder')) {
            const managed = managedAgentPrograms.qoderLoader({ log, version: NATIVE_HOST_VERSION });
            if (managed) providers.push(managed);
          }
          return providers;
        },
      },
    );
  }
  return agentChatManager;
}

const agentServiceHandlers = {
  agent_chat_pick_directory: async () => ({ path: await pickWorkspaceDirectory() }),
  agent_chat_status: async () =>
    managedAgentPrograms.describe(await getAgentChatManager().getStatus()),
  agent_chat_install_provider: data =>
    managedAgentPrograms.install(data?.providerId, () => getAgentChatManager().getStatus()),
  agent_chat_provider_login: async data => ({
    url: await managedAgentPrograms.loginProvider(data?.providerId, () =>
      getAgentChatManager().providerCredentialsChanged(data?.providerId),
    ),
  }),
  agent_chat_prepare: async data => {
    await getAgentChatManager().prepare(data);
    return { ok: true as const };
  },
  agent_chat_list_sessions: data => getAgentChatManager().listSessions(data),
  agent_chat_start: data => getAgentChatManager().startSession(data),
  agent_chat_send: data => getAgentChatManager().sendMessage(data),
  agent_chat_run: data => getAgentChatManager().runTask(data),
  agent_chat_interrupt: async data => {
    await getAgentChatManager().interrupt(data);
    return { ok: true };
  },
  agent_chat_close: async data => {
    await getAgentChatManager().closeSession(data);
    return { ok: true };
  },
  agent_chat_events: data => getAgentChatManager().getEvents(data),
  agent_chat_read_visualization: data => readChatVisualization(data?.path),
  agent_chat_refresh: data => getAgentChatManager().refreshSession(data),
  agent_chat_open_app: async data => {
    await getAgentChatManager().openSession(data);
    return { ok: true };
  },
  agent_chat_open_workspace: async data => {
    await getAgentChatManager().openWorkspace(data);
    return { ok: true };
  },
  agent_chat_respond: data => {
    getAgentChatManager().respondToRequest(data);
    return { ok: true };
  },
  agent_skills_installed: async data => ({ skills: await getAgentChatManager().listSkills(data) }),
  agent_skills_read: data => getAgentChatManager().readSkill(data),
  agent_skills_install: data => agentSkillManager.install(data),
  agent_skills_check_updates: data => agentSkillManager.checkUpdates(data),
  agent_skills_update: data => agentSkillManager.update(data),
  agent_skills_uninstall: data => agentSkillManager.uninstall(data),
} satisfies AgentServiceHandlerMap;

function dispatchAgentServiceAction<A extends AgentServiceAction>(
  action: A,
  request: AgentServiceRequest<A>,
): Promise<AgentServiceResponse<A>> {
  const handler = agentServiceHandlers[action] as (
    value: AgentServiceRequest<A>,
  ) => AgentServiceResponse<A> | Promise<AgentServiceResponse<A>>;
  return Promise.resolve(handler(request));
}

let browserProviderCoordinator: BrowserProviderCoordinator | null = null;

function getBrowserProviderCoordinator(): BrowserProviderCoordinator {
  if (browserProviderCoordinator) return browserProviderCoordinator;
  const local = createLocalBrowserProvider({
    nativeHostScript: fileURLToPath(import.meta.url),
    log,
  });
  const cdp = createCdpAttachProvider(fileURLToPath(import.meta.url), pid =>
    socketPathFor(`-${pid}`),
  );
  browserProviderCoordinator = new BrowserProviderCoordinator([local, cdp], {
    getBrowserUserAgent: getCurrentBrowserUserAgent,
  });
  return browserProviderCoordinator;
}

function openBrowser(
  { operation, ...params }: Extract<BrowserManageParams, { operation: 'launch' | 'attach' }>,
  deadline?: number,
) {
  return getBrowserProviderCoordinator().launch(params, deadline, operation);
}

async function closeBrowser(
  data: any,
  request: {
    deadline?: number;
    controlSource: ControlSource;
    onCloseTarget?: (target: { delegated: boolean; providerId?: string }) => void;
  },
): Promise<any> {
  const selector = String(data?.browser ?? data?.browserId ?? data?.name ?? '').trim();
  if (!selector) throw new Error('browser is required');
  const deleteProfile = data?.deleteProfile === true;
  const coordinator = getBrowserProviderCoordinator();
  const { deadline, controlSource, onCloseTarget } = request;
  return coordinator.close(selector, deleteProfile, (close, localBrowserId, target) => {
    assertBrowserRequestDeadline(deadline);
    const registry = getControlSessionManager().registry;
    if (localBrowserId) {
      if (isDaemonMode && localBrowserId === cdpProvider.browserId) {
        onCloseTarget?.({ delegated: false, providerId: target?.providerId });
        return registry.closeBrowser(close);
      }
      const owner = listRegisteredBrowsers().find(
        browser =>
          browser.browserId === localBrowserId &&
          browser.transport === 'cdp' &&
          browser.pid !== process.pid,
      );
      if (!owner) {
        onCloseTarget?.({ delegated: false, providerId: target?.providerId });
        return close();
      }
      onCloseTarget?.({ delegated: true, providerId: target?.providerId });
      return requestBrowserSocket(
        owner.socketPath,
        'browser_manage',
        {
          operation: 'close',
          browser: decodeBrowserTarget(selector) ? selector : localBrowserId,
          deleteProfile,
        },
        NATIVE_HOST_VERSION,
        undefined,
        localBrowserId,
        undefined,
        { deadline, controlSource },
      );
    }
    onCloseTarget?.({ delegated: target?.external === true, providerId: target?.providerId });
    return close();
  });
}

async function getManagedBrowserAccess(data: any): Promise<BrowserAccess> {
  const selector = String(data?.browser ?? data?.browserId ?? '').trim();
  if (!selector) throw new Error('browser is required');
  return (await getBrowserProviderCoordinator().access(selector)).browserAccess as BrowserAccess;
}

function appendWarnings<T extends { warnings?: string[] }>(result: T, warnings: string[]): T {
  const merged = [...new Set([...(result.warnings ?? []), ...warnings])];
  return { ...result, ...(merged.length > 0 ? { warnings: merged } : {}) };
}

async function invokeBuiltinBrowserManagerCommand(
  command: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  switch (command) {
    case 'list': {
      const providerWarnings = await ensureInstalledProvidersRunning();
      const inventory = await listBrowserInventory(
        getBrowserProviderCoordinator().providerRuntimes,
      );
      const configured = readDefaultBrowser();
      const configuredTarget = configured ? decodeBrowserTarget(configured) : null;
      const configuredLocalId = configured
        ? configuredTarget?.connector
          ? null
          : (configuredTarget?.browser ?? configured)
        : undefined;
      const connected = inventory.browsers.filter(browser => browser.status === 'connected');
      const selected =
        configuredLocalId === undefined
          ? (connected[0] ?? null)
          : configuredLocalId === null
            ? null
            : (connected.find(
                browser => browser.browserId.toLowerCase() === configuredLocalId.toLowerCase(),
              ) ?? null);
      return {
        ...appendWarnings(inventory, providerWarnings),
        defaultBrowserId: selected?.browserId ?? null,
      };
    }
    case 'select-default': {
      const browser = typeof input.browser === 'string' ? input.browser.trim() : '';
      if (!browser) {
        clearDefaultBrowser();
        return { defaultBrowserId: null };
      }
      const inventory = await listBrowserInventory(
        getBrowserProviderCoordinator().providerRuntimes,
      );
      const match = inventory.browsers.find(
        item => item.status === 'connected' && item.browserId === browser,
      );
      if (!match) {
        throw new Error(`No connected browser matches "${browser}"`);
      }
      writeDefaultBrowser(match.browserId);
      return { defaultBrowserId: match.browserId };
    }
    case 'providers':
      return getBrowserProviderCoordinator().definitions();
    case 'configure': {
      if (typeof input.provider !== 'string' || !input.provider.trim()) {
        throw new Error('provider is required');
      }
      return getBrowserProviderCoordinator().configure(input.provider, input.options as never);
    }
    case 'launchForm': {
      if (typeof input.provider !== 'string' || !input.provider.trim()) {
        throw new Error('provider is required');
      }
      return getBrowserProviderCoordinator().getLaunchForm(input.provider, {
        variant: typeof input.variant === 'string' ? input.variant : undefined,
        values: (input.values ?? {}) as never,
      });
    }
    case 'launch': {
      const parsed = parseBrowserManageParams(
        input.operation === 'attach'
          ? {
              operation: 'attach',
              provider: typeof input.provider === 'string' ? input.provider : '',
              providerOptions: input.providerOptions,
            }
          : { ...input, operation: 'launch' },
      );
      if (parsed.operation !== 'launch' && parsed.operation !== 'attach') {
        throw new Error('Invalid browser launch operation');
      }
      const providerResult = parsed.provider
        ? await openProviderTaskFromExtension(
            parsed.operation,
            parsed.provider,
            parsed.providerOptions ?? {},
          )
        : undefined;
      return providerResult ?? (await openBrowser(parsed));
    }
    case 'close': {
      const browser = typeof input.browser === 'string' ? input.browser.trim() : '';
      if (!browser) throw new Error('browser is required');
      return closeBrowser(
        { browser, deleteProfile: Boolean(input.deleteProfile) },
        { controlSource: 'local' },
      );
    }
    case 'detach': {
      const browser = typeof input.browser === 'string' ? input.browser.trim() : '';
      if (!browser) throw new Error('browser is required');
      return getBrowserProviderCoordinator().detach(browser);
    }
    case 'start': {
      const browser = typeof input.browser === 'string' ? input.browser.trim() : '';
      if (!browser) throw new Error('browser is required');
      return getBrowserProviderCoordinator().start(browser);
    }
    case 'access': {
      const browserAccess = await getManagedBrowserAccess(input as never);
      return { browserAccess };
    }
    case 'invoke': {
      const reply = (await handleBrowserInstanceInvoke({
        ...input,
        operation: 'invoke',
      })) as unknown as
        | { kind: 'value'; value: unknown }
        | { kind: 'resource'; resource: { id: string; chunks: number } };
      if (reply.kind === 'value') return reply.value;
      if (reply.kind !== 'resource' || !reply.resource) return reply;
      const resource = reply.resource;
      const buffers: Buffer[] = [];
      try {
        for (let index = 0; index < resource.chunks; index += 1) {
          const chunk = (await handleBrowserInstanceInvoke({
            operation: 'result_chunk',
            resourceId: resource.id,
            index,
          })) as { data: string };
          buffers.push(Buffer.from(chunk.data, 'base64'));
        }
      } finally {
        await handleBrowserInstanceInvoke({
          operation: 'result_release',
          resourceId: resource.id,
        }).catch(() => {});
      }
      return JSON.parse(Buffer.concat(buffers).toString('utf8'));
    }
    case 'sessions': {
      if (input.operation === 'list') {
        return {
          sessions: [
            ...getControlSessionManager().registry.list(),
            ...(await listProviderControlSessions()),
          ],
        };
      }
      if (
        !['handoff', 'resume', 'release'].includes(String(input.operation)) ||
        typeof input.sessionId !== 'string' ||
        !input.sessionId
      ) {
        throw new Error('Invalid browser session operation');
      }
      const operation = input.operation as 'handoff' | 'resume' | 'release';
      let session;
      try {
        getControlSessionManager().registry.info(input.sessionId);
        session = await getControlSessionManager().userControl(input.sessionId, operation);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('CONTROL_SESSION_NOT_FOUND')) {
          throw error;
        }
        session = await updateProviderControlSession(input.sessionId, operation);
      }
      return { session };
    }
    default:
      throw new Error(`Unsupported browser manager command: ${command}`);
  }
}

async function handleExtensionControlMessage(
  message: any,
  sendToExtension: (message: Record<string, any>) => void,
): Promise<void> {
  const { id, action, data = {} } = message;
  if (action === 'page_upload_chunk') {
    if (!extensionProvider.protocolReady) throw new Error('Native Messaging protocol mismatch');
    const chunk = await getControlSessionManager().readUploadChunk(data as PageUploadChunkRequest);
    sendToExtension({ id, success: true, data: chunk });
    return;
  }
  if (action === 'preset_installation') {
    sendToExtension({ id, success: true, data: await presetInstallation.handle(data) });
    return;
  }
  if (action === 'preset_browser_transfer') {
    sendToExtension({ id, success: true, data: await presetBrowserTransfer.handle(data) });
    return;
  }
  if (action === 'preset_components_status' || action === 'preset_components_install') {
    sendToExtension({
      id,
      success: true,
      data: await (action === 'preset_components_install'
        ? presetComponentInstaller.install(data.installationRevision, {
            replaceSkills: data.replaceSkills,
          })
        : presetComponentInstaller.status(data.installationRevision)),
    });
    return;
  }
  if (
    action === 'node_capabilities_status' ||
    (action === 'node_capabilities_reload' && data?.structured === true)
  ) {
    sendToExtension({
      id,
      success: true,
      data:
        action === 'node_capabilities_status'
          ? nativeCapabilities.status()
          : await nativeCapabilities.synchronize(),
    });
    return;
  }
  if (action === 'node_capabilities_reload') {
    await nativeCapabilities.refresh();
    sendToExtension({ id, success: true, data: nativeCapabilities.status() });
    return;
  }
  if (action === 'browser_sessions') {
    if (data.operation === 'list') {
      sendToExtension({
        id,
        success: true,
        data: {
          sessions: [
            ...getControlSessionManager().registry.list(),
            ...(await listProviderControlSessions()),
          ],
        },
      });
      return;
    }
    if (
      !['handoff', 'resume', 'release'].includes(data.operation) ||
      typeof data.sessionId !== 'string' ||
      !data.sessionId
    ) {
      throw new Error('Invalid browser session operation');
    }
    let session;
    try {
      getControlSessionManager().registry.info(data.sessionId);
      session = await getControlSessionManager().userControl(data.sessionId, data.operation);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('CONTROL_SESSION_NOT_FOUND'))
        throw error;
      session = await updateProviderControlSession(data.sessionId, data.operation);
    }
    sendToExtension({ id, success: true, data: { session } });
    return;
  }

  if (action === 'app_authorization_start') {
    const pairing = await startAppAuthorization(data.hook, data.params, phase => {
      try {
        sendToExtension({ id, type: 'progress', data: { phase } });
      } catch {
        // The page may have closed while the installer is running.
      }
    });
    sendToExtension({ id, success: true, data: pairing });
    return;
  }
  if (action === 'app_authorization_wait') {
    const browserId = String(data.browserId ?? '');
    try {
      const response = await waitAppAuthorization(browserId, data.params, phase => {
        try {
          sendToExtension({ id, type: 'progress', data: { phase } });
        } catch {
          // The page may have closed while the device request is still finishing.
        }
      });
      sendToExtension({ id, success: true, data: response });
    } finally {
      await closeAppAuthorization(browserId).catch(() => {});
    }
    return;
  }
  if (action === 'app_authorization_close') {
    await closeAppAuthorization(String(data.browserId ?? ''));
    sendToExtension({ id, success: true, data: {} });
    return;
  }

  if (isAgentServiceAction(action)) {
    const result = await dispatchAgentServiceAction(action, data);
    sendToExtension({ id, success: true, data: result });
    return;
  }

  if (action === 'app_profile_catalog') {
    sendToExtension({
      id,
      success: true,
      data: await listInstalledAppProfiles({ refresh: data?.refresh !== false }),
    });
    return;
  }

  if (action === 'plugin_page_call' || action === 'plugin_page_event') {
    try {
      const result = await callPluginPageService(
        String(data.plugin ?? ''),
        data.input ?? {},
        () => createNativePluginContext(false).invoke,
        action === 'plugin_page_event',
      );
      sendToExtension({ id, success: true, data: result });
    } catch (error) {
      sendToExtension({
        id,
        success: true,
        data: {
          error: {
            code: (error as any)?.code,
            message: error instanceof Error ? error.message : String(error),
          },
        },
      });
    }
    return;
  }

  if (isToolboxServiceAction(action)) {
    const context = createNativePluginContext(true, String(data?.id ?? '').replace(/^plugin:/, ''));
    let result: unknown;
    switch (action) {
      case 'toolbox_model': {
        const plugin = String(data.id ?? '').replace(/^plugin:/, '');
        if (!['capabilities', 'list', 'start'].includes(data.operation))
          throw new Error('Invalid toolbox model operation');
        result = await callPluginModelService(
          plugin,
          { ...(data.input ?? {}), operation: data.operation },
          () => createNativePluginContext(true).invoke,
        );
        break;
      }
      case 'toolbox_state': {
        const plugin = String(data.id ?? '').replace(/^plugin:/, '');
        const resultScope = `page:${plugin}`;
        if (['result_chunk', 'result_release'].includes(data.operation)) {
          result = pluginPageResults.read(resultScope, data.operation, data.input ?? {});
          break;
        }
        if (!['get', 'get-many', 'list', 'transact'].includes(data.operation))
          throw new Error('Invalid toolbox state operation');
        result = pluginPageResults.wrap(
          resultScope,
          await callPluginStateService(
            plugin,
            { ...(data.input ?? {}), operation: data.operation },
            () => createNativePluginContext(true).invoke,
          ),
        );
        break;
      }
      case 'toolbox_page': {
        const plugin = String(data.id ?? '').replace(/^plugin:/, '');
        const resultScope = `page:${plugin}`;
        if (['result_chunk', 'result_release'].includes(data.operation)) {
          result = pluginPageResults.read(resultScope, data.operation, data.input ?? {});
          break;
        }
        if (
          !['attach', 'get', 'list', 'send', 'detach', 'events', 'activation'].includes(
            data.operation,
          )
        )
          throw new Error('Invalid toolbox page operation');
        result = pluginPageResults.wrap(
          resultScope,
          await callPluginPageService(
            plugin,
            { ...(data.input ?? {}), operation: data.operation },
            () => createNativePluginContext(true).invoke,
            false,
            true,
          ),
        );
        break;
      }
      case 'toolbox_tools_list':
        result = await listToolboxPluginTools();
        break;
      case 'toolbox_plugin_uninstall':
        result = await uninstallToolboxPlugin(data?.id);
        break;
      case 'toolbox_skill_set_enabled':
        result = setToolboxSkillEnabled(data?.id, data?.enabled);
        break;
      case 'toolbox_tool_permissions':
        result = handleToolboxToolPermissions(data?.id, data?.granted);
        break;
      case 'toolbox_tool_open':
        result = await openToolboxPluginTool(data?.id, context);
        break;
      case 'toolbox_tool_page_chunk':
        result = readToolboxPluginPageChunk(data?.id, data?.hash, data?.index);
        break;
      case 'toolbox_task':
        result = await handleToolboxTask(data, context);
        break;
      case 'toolbox_tool_invoke':
        result = await invokeToolboxPluginTool(data?.id, data?.command, data?.input, context, {
          invokeBuiltinBrowserManager: (command, input) =>
            invokeBuiltinBrowserManagerCommand(command, input),
        });
        break;
      case 'toolbox_tool_result':
        result = readToolboxPluginResult(data?.id, data);
        break;
      default: {
        const unhandledAction: never = action;
        throw new Error(`Unknown toolbox action: ${unhandledAction}`);
      }
    }
    sendToExtension({ id, success: true, data: result });
    return;
  }

  if (action === 'browser_list') {
    const providerWarnings = await ensureInstalledProvidersRunning();
    const inventory = await listBrowserInventory(getBrowserProviderCoordinator().providerRuntimes);
    sendToExtension({
      id,
      success: true,
      data: appendWarnings(inventory, providerWarnings),
    });
    return;
  }

  if (action === 'browser_providers') {
    const coordinator = getBrowserProviderCoordinator();
    let result: unknown;
    if (data.operation === 'list') result = coordinator.definitions();
    else if (data.operation === 'configure' || data.operation === 'launch_form') {
      if (typeof data.provider !== 'string' || !data.provider.trim())
        throw new Error('provider is required');
      result =
        data.operation === 'configure'
          ? await coordinator.configure(data.provider, data.options)
          : await coordinator.getLaunchForm(data.provider, {
              variant: data.variant,
              values: data.values ?? {},
            });
    } else throw new Error('Invalid browser provider operation');
    sendToExtension({ id, success: true, data: result });
    return;
  }

  if (action === 'browser_manage') {
    const { browser, ...params } = data;
    const command = parseBrowserManageParams(params);
    let result;
    if (command.operation === 'launch' || command.operation === 'attach') {
      result = command.provider
        ? await openProviderTaskFromExtension(
            command.operation,
            command.provider,
            command.providerOptions ?? {},
          )
        : undefined;
      result ??= await openBrowser(command);
    } else if (typeof browser !== 'string' || !browser.trim()) {
      throw new Error('browser is required');
    } else if (command.operation === 'close') {
      result = await closeBrowser(
        { browser, deleteProfile: command.deleteProfile },
        {
          controlSource: 'local',
        },
      );
    } else if (command.operation === 'detach') {
      result = await getBrowserProviderCoordinator().detach(browser);
    } else {
      throw new Error('Invalid browser management operation for the extension');
    }
    sendToExtension({ id, success: true, data: result });
    return;
  }

  if (action === 'browser_instances') {
    if (
      data.operation === 'invoke' ||
      data.operation === 'result_chunk' ||
      data.operation === 'result_release'
    ) {
      sendToExtension({ id, success: true, data: await handleBrowserInstanceInvoke(data) });
      return;
    }
    if (!['start', 'detach'].includes(data.operation))
      throw new Error('Invalid browser instance operation');
    const selector = typeof data.browser === 'string' ? data.browser.trim() : '';
    if (!selector) throw new Error('browser is required');
    const coordinator = getBrowserProviderCoordinator();
    const result =
      data.operation === 'start'
        ? await coordinator.start(selector)
        : await coordinator.detach(selector);
    sendToExtension({ id, success: true, data: result });
    return;
  }

  if (action === 'get_browser_access_url') {
    const browserAccess = await getManagedBrowserAccess(data);
    sendToExtension({ id, success: true, data: { browserAccess } });
    return;
  }

  if (action === 'start_cloud_connector') {
    const serverUrl = data?.serverUrl;
    if (!serverUrl || typeof serverUrl !== 'string') {
      sendToExtension({ id, success: false, error: 'serverUrl is required' });
      return;
    }
    const result = await startCloudConnector(serverUrl, data?.autostart === true);
    sendToExtension({ id, success: result.success, data: result, error: result.error });
    return;
  }

  if (action === 'stop_cloud_connector') {
    const serverUrl = data?.serverUrl;
    if (!serverUrl || typeof serverUrl !== 'string') {
      sendToExtension({ id, success: false, error: 'serverUrl is required' });
      return;
    }
    const result = stopCloudConnector(serverUrl);
    sendToExtension({ id, success: result.success, data: result, error: result.error });
    return;
  }

  if (action === 'list_cloud_connectors') {
    sendToExtension({ id, success: true, data: listCloudConnectors() });
    return;
  }

  if (action === 'update_setup_extension') {
    const result = await updateSetupManagedExtension({
      currentVersion: data?.currentVersion,
      setupManagedPath: data?.setupManagedPath,
    });
    sendToExtension({ id, success: true, data: result });
    return;
  }

  throw new ExtensionRpcError('UNSUPPORTED_ACTION', `Unknown extension action: ${action}`);
}

const extensionProvider = new ExtensionBrowserProvider({
  socketPath: INSTANCE_SOCKET_PATH,
  daemon: isDaemonMode,
  log,
  onDisconnect: cleanupAndExit,
  onRequest: handleExtensionControlMessage,
  onPing: message => {
    nativeHostUpdateCoordinator.evaluate(message.version, message.checkForUpdates);
  },
  onTabRemoved: tabId => {
    void getControlSessionManager().handleTabRemoved(tabId, 'extension');
  },
  onDiscoveryChange: () => void syncLegacySocket(),
  getPresetInstallationRevision: () =>
    presetBrowserTransfer.selectedRevision(nativeCapabilities.status().installationRevision),
});

const cdpProvider = new CdpBrowserProvider({
  args: runtimeArgs,
  socketPath: INSTANCE_SOCKET_PATH,
  endpointSource: cdpEndpointSource,
  useActivePortFile:
    Boolean(runtimeArgs.cdpUserDataDir) || cdpEndpointSource === 'built-in default',
  log,
  onPublish: cancelInventoryExit,
  onAttachDisconnect: scheduleInventoryExit,
  onTabRemoved: tabId => {
    void getControlSessionManager().handleTabRemoved(tabId, 'cdp');
  },
  pluginService: (action, data) =>
    callPluginPageService(
      String(data.plugin ?? ''),
      data.input as Record<string, unknown>,
      () => async (action, payload) => {
        return (
          await dispatchHostRequest(
            { action, data: payload ?? {}, transport: 'cdp', controlSource: 'local' },
            true,
          )
        ).data;
      },
      action === 'plugin_page_event',
      false,
      'cdp',
    ),
});

function defaultBrowserTransport(): 'extension' | 'cdp' {
  return extensionProvider.connected ? 'extension' : 'cdp';
}

function browserProvider(
  transport: BrowserTransport = defaultBrowserTransport(),
): HostBrowserProvider {
  if (transport === 'extension') return extensionProvider;
  if (isDaemonMode && !inventoryOnly) return cdpProvider;
  throw new Error(
    'No connected browser. Run mearl browser_list or attach an existing browser with the CDP Provider.',
  );
}

const isPrivateProviderBackend = isDaemonMode && skipBrowserRegistration && !inventoryOnly;

function resolveTrackedTransport(
  requestTransport: unknown,
  controlSessionId?: string,
): 'extension' | 'cdp' {
  if (requestTransport === 'cdp' || requestTransport === 'extension') return requestTransport;
  if (typeof controlSessionId === 'string' && controlSessionId && controlSessionId !== 'new') {
    const existing = getControlSessionManager().registry.find(controlSessionId)?.transport;
    if (existing === 'cdp' || existing === 'extension') return existing;
  }
  return defaultBrowserTransport();
}

function hostActionBrowserName(transport: string): string | undefined {
  if (transport === 'extension') return normalizeBrowserFamily(extensionProvider.browserName);
  if (transport === 'cdp') return 'CDP';
  return undefined;
}

async function trackHostAction<T>(
  action: string,
  meta: Record<string, unknown>,
  work: () => Promise<T>,
): Promise<T> {
  if (isPrivateProviderBackend) return work();
  const startedAt = Date.now();
  try {
    const result = await work();
    trackAction(action, {
      ...meta,
      success: true,
      duration_ms: Date.now() - startedAt,
      extension_version: extensionProvider.version ?? 'not_connected',
    });
    return result;
  } catch (error) {
    trackAction(action, {
      ...meta,
      success: false,
      duration_ms: Date.now() - startedAt,
      error_code: classifyAnalyticsError(error),
      extension_version: extensionProvider.version ?? 'not_connected',
    });
    throw error;
  }
}

async function releaseBrowserControl(): Promise<BrowserReleaseResult> {
  const affectedTabIds = new Set<number>();
  const transports: Array<'extension' | 'cdp'> = [];
  const failures: BrowserReleaseFailure[] = [];
  let released = true;
  let hadActiveControl = false;
  const releaseErrors: string[] = [];
  for (const transport of ['extension', 'cdp'] as const) {
    if (transport === 'cdp' && (!isDaemonMode || inventoryOnly)) continue;
    try {
      const result = await browserProvider(transport).release({});
      released = released && result?.released !== false;
      hadActiveControl = hadActiveControl || result?.hadActiveControl === true;
      if (result?.hadActiveControl) transports.push(transport);
      for (const tabId of result?.affectedTabIds ?? []) affectedTabIds.add(tabId);
      if (Array.isArray(result?.failures)) failures.push(...result.failures);
    } catch (error) {
      releaseErrors.push(`${transport}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (releaseErrors.length > 0) {
    throw new Error(`Failed to fully release browser control (${releaseErrors.join('; ')})`);
  }

  return {
    released,
    hadActiveControl,
    transports,
    affectedTabIds: [...affectedTabIds].sort((a, b) => a - b),
    ...(failures.length ? { failures } : {}),
  };
}

/** Structured dispatch is shared by Socket requests and scoped browser operations. */
async function dispatchHostRequest(
  request: any,
  managed = false,
  trustedUpload?: true,
  assertSessionActive?: () => void,
): Promise<HostDispatchResult> {
  const { action, data = {} } = request;
  assertBrowserRequestDeadline(request.deadline);
  const controlSource = normalizeControlSource(request.controlSource);
  if (action === '__provider_task_extension') {
    return {
      data: await (taskExtension ??= new ProviderTaskExtension(
        extensionProvider,
        getControlSessionManager().registry,
        getControlSessionManager(),
      )).dispatch(request),
    };
  }
  if (!managed)
    void taskExtension?.prune().catch(error => log('Provider task cleanup failed:', error));
  if (action === '__provider_enhancement') {
    if (request.controlSessionId !== undefined)
      throw new Error('Enhancements do not accept Mearl control sessions');
    return {
      data: await getBrowserEnhancementGateway().invoke(
        request.providerTarget,
        request.providerControlToken,
        data,
        request.deadline,
        request.providerSourceIdentity,
        request.providerPageId,
      ),
    };
  }
  if (action === 'preset_components_status' || action === 'preset_components_install')
    return {
      data: await (action === 'preset_components_install'
        ? presetComponentInstaller.install(data.installationRevision, {
            replaceSkills: data.replaceSkills,
          })
        : presetComponentInstaller.status(data.installationRevision)),
    };
  if (action === 'preset_browser_sync') {
    if (
      typeof data.installationRevision !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.installationRevision)
    )
      throw new Error('Expected a preset installation revision');
    return {
      data: await requestPresetBrowser({
        operation: 'sync',
        installationRevision: data.installationRevision,
        showPermissions:
          !managed && controlSource === 'local' && request.controlSessionId === undefined,
      }),
    };
  }
  if (action === 'preset_browser_status') {
    const status = await requestPresetBrowser({ operation: 'status' });
    return { data: { ...status, uninstallSupported: true } };
  }
  if (action === 'host_restart') {
    if (managed || controlSource !== 'local' || request.controlSessionId !== undefined)
      throw new Error('Host restart requires local setup');
    if (isDaemonMode)
      return {
        data: { status: 'unsupported', reason: 'daemon', version: NATIVE_HOST_VERSION },
      };
    const outcome = gracefulRestartController.request({
      currentVersion: NATIVE_HOST_VERSION,
      targetVersion: typeof data.targetVersion === 'string' ? data.targetVersion : undefined,
    });
    return {
      data: { status: outcome.status, version: NATIVE_HOST_VERSION },
      ...(outcome.closeHost ? { closeHost: true } : {}),
    };
  }
  if (action === 'preset_browser_uninstall') {
    if (managed || controlSource !== 'local' || request.controlSessionId !== undefined)
      throw new Error('Preset removal requires local setup');
    return {
      data: await requestPresetBrowser({
        operation: 'uninstall',
        browserRevision: data.browserRevision,
        installationToken: data.installationToken,
      }),
    };
  }
  if (action === 'profile_install') {
    if (controlSource !== 'local' || request.controlSessionId !== undefined)
      throw new Error('App profile installation requires local setup');
    if (!extensionProvider.connected)
      throw new Error('Connect a Mearl extension before installing App profiles');
    if (typeof data.source !== 'string') throw new Error('Expected an App profile source');
    return {
      data: await extensionProvider.request(
        '__profile_install',
        { source: data.source },
        145000,
        true,
      ),
    };
  }
  if (action === 'node_capabilities_status') return { data: nativeCapabilities.status() };
  if (action === 'node_capabilities_reload' && data.structured === true)
    return { data: await nativeCapabilities.synchronize() };
  if (action === 'node_capabilities_reload') {
    await nativeCapabilities.refresh();
    return { data: nativeCapabilities.status() };
  }
  if (action === '__control_session_resolve') {
    return { data: { session: getControlSessionManager().registry.find(data.sessionId) ?? null } };
  }
  if (action === 'provider_control_sessions_changed') {
    extensionProvider.send({ type: 'control_sessions_changed' });
    return { data: { refreshed: true } };
  }
  if (action === 'session_list') {
    if (request.controlSessionId !== undefined)
      throw new Error('session_list does not accept a session override');
    return { data: { sessions: getControlSessionManager().registry.list() } };
  }
  if (action === 'session_manage') {
    const command = parseSessionManageParams(data);
    const sessionId = resolveSessionManageId(command, request.controlSessionId);
    const transport = resolveTrackedTransport(request.transport, sessionId);
    const browserName = hostActionBrowserName(transport);
    return {
      data: await trackHostAction(
        'session_manage',
        {
          operation: command.operation,
          transport,
          control_source: controlSource,
          ...(browserName ? { browser_name: browserName } : {}),
        },
        async () => {
          if (
            command.operation === 'new' &&
            (request.transport === 'cdp'
              ? !cdpProvider.isConnected
              : !extensionProvider.connected && !cdpProvider.isConnected)
          )
            throw new Error('No connected browser for session_manage new');
          return getControlSessionManager().manageSession(
            command,
            sessionId,
            request.transport,
            request.deadline,
          );
        },
      ),
    };
  }
  // A private CDP host also serves the external Provider's control capability.
  if (action === 'browser_release' && isPrivateProviderBackend) {
    return { data: await getControlSessionManager().releaseBrowser(releaseBrowserControl) };
  }
  if (action === 'browser_manage') {
    if (request.controlSessionId !== undefined)
      throw new Error('browser_manage does not accept a control session');
    const { browser, ...params } = data;
    const command = parseBrowserManageParams(params);
    if (command.operation === 'launch' || command.operation === 'attach') {
      const providerId = command.provider ?? 'local';
      const isExternalProvider = providerId !== 'local' && providerId !== 'cdp';
      const transport = isExternalProvider ? 'provider' : 'cdp';
      const browserName = hostActionBrowserName(transport);
      return {
        data: await trackHostAction(
          'browser_manage',
          {
            operation: command.operation,
            transport,
            provider: providerId,
            control_source: controlSource,
            ...(browserName ? { browser_name: browserName } : {}),
          },
          () => openBrowser(command, request.deadline),
        ),
      };
    }
    if (command.operation === 'close') {
      if (isPrivateProviderBackend) {
        return {
          data: await closeBrowser(
            { browser, deleteProfile: command.deleteProfile },
            { deadline: request.deadline, controlSource },
          ),
        };
      }
      const startedAt = Date.now();
      let closeTarget: { delegated: boolean; providerId?: string } | undefined;
      try {
        const closed = await closeBrowser(
          { browser, deleteProfile: command.deleteProfile },
          {
            deadline: request.deadline,
            controlSource,
            onCloseTarget: target => {
              closeTarget = target;
            },
          },
        );
        if (!closeTarget?.delegated) {
          trackAction('browser_manage', {
            operation: 'close',
            transport: 'cdp',
            ...(closeTarget?.providerId ? { provider: closeTarget.providerId } : {}),
            browser_name: 'CDP',
            control_source: controlSource,
            success: true,
            duration_ms: Date.now() - startedAt,
            extension_version: extensionProvider.version ?? 'not_connected',
          });
        }
        return { data: closed };
      } catch (error) {
        if (!closeTarget?.delegated) {
          trackAction('browser_manage', {
            operation: 'close',
            transport: 'cdp',
            ...(closeTarget?.providerId ? { provider: closeTarget.providerId } : {}),
            browser_name: 'CDP',
            control_source: controlSource,
            success: false,
            duration_ms: Date.now() - startedAt,
            error_code: classifyAnalyticsError(error),
            extension_version: extensionProvider.version ?? 'not_connected',
          });
        }
        throw error;
      }
    }
    const transport = defaultBrowserTransport();
    const browserName = hostActionBrowserName(transport);
    const baseMeta = {
      operation: command.operation,
      transport,
      control_source: controlSource,
      ...(browserName ? { browser_name: browserName } : {}),
    };
    if (command.operation === 'detach' && !cdpProvider.isAttached) {
      return trackHostAction('browser_manage', baseMeta, async () => {
        throw new Error('This browser does not support detach');
      });
    }
    const startedAt = Date.now();
    try {
      const dispatchResult = await getControlSessionManager().releaseBrowser(async () => {
        assertBrowserRequestDeadline(request.deadline);
        const result = await releaseBrowserControl();
        if (command.operation === 'release') return { data: result };
        if (!result.released) throw new Error('Could not fully release control before detaching');
        cdpProvider.dispose();
        return { data: { detached: true }, closeHost: true };
      });
      if (!isPrivateProviderBackend) {
        const releaseData =
          command.operation === 'release' && 'released' in dispatchResult.data
            ? dispatchResult.data
            : undefined;
        const releasedTransports =
          releaseData && Array.isArray(releaseData.transports)
            ? releaseData.transports.join('+') || 'none'
            : transport;
        trackAction('browser_manage', {
          ...baseMeta,
          transport: releasedTransports,
          success: releaseData ? releaseData.released !== false : true,
          duration_ms: Date.now() - startedAt,
          extension_version: extensionProvider.version ?? 'not_connected',
        });
      }
      return dispatchResult;
    } catch (error) {
      if (!isPrivateProviderBackend) {
        trackAction('browser_manage', {
          ...baseMeta,
          success: false,
          duration_ms: Date.now() - startedAt,
          error_code: classifyAnalyticsError(error),
          extension_version: extensionProvider.version ?? 'not_connected',
        });
      }
      throw error;
    }
  }
  if (action === 'request_permission' && typeof data?.plugin === 'string' && data.plugin.trim()) {
    const permission = typeof data?.permission === 'string' ? data.permission.trim() : '';
    return {
      data: await requestPluginPermissionFromHost(
        data.plugin,
        permission,
        controlSource === 'local',
      ),
    };
  }
  if (
    !managed &&
    (isExtensionBrowserAction(action) ||
      action === 'page_download' ||
      action === 'page_record' ||
      (typeof action === 'string' && action.startsWith('__artifact_')))
  ) {
    const invokeAction = () =>
      getControlSessionManager().invoke(
        action,
        data,
        request.controlSessionId,
        request.transport,
        controlSource,
        request.deadline,
      );
    if (typeof action === 'string' && action.startsWith('__')) {
      return { data: await invokeAction() };
    }
    const transport = resolveTrackedTransport(request.transport, request.controlSessionId);
    const browserName = hostActionBrowserName(transport);
    return {
      data: await trackHostAction(
        action,
        {
          transport,
          control_source: controlSource,
          ...(browserName ? { browser_name: browserName } : {}),
        },
        invokeAction,
      ),
    };
  }
  if (action === 'plugin_read_cookies') {
    const plugin = typeof data?.plugin === 'string' ? data.plugin : '';
    return {
      data: await readAuthorizedPluginCookies(plugin, data ?? {}, controlSource === 'local'),
    };
  }
  if (action === 'plugin_schedules') {
    const plugin = typeof data?.plugin === 'string' ? data.plugin : '';
    return {
      data: await managePluginSchedules(plugin, data ?? {}, controlSource === 'local'),
    };
  }
  if (action === 'start_cloud_connector') {
    if (!data.serverUrl || typeof data.serverUrl !== 'string')
      throw new Error('serverUrl is required');
    const result = await startCloudConnector(data.serverUrl, data.autostart === true);
    if (!result.success) throw new Error(result.error ?? 'Cloud connector failed to start');
    return { data: result };
  }
  if (action === 'stop_cloud_connector') {
    if (!data.serverUrl || typeof data.serverUrl !== 'string')
      throw new Error('serverUrl is required');
    const result = stopCloudConnector(data.serverUrl);
    if (!result.success) throw new Error(result.error ?? 'Cloud connector failed to stop');
    return { data: result };
  }
  if (action === 'list_cloud_connectors') return { data: listCloudConnectors() };
  if (action === 'get_versions') return { data: await collectVersions(controlSource === 'local') };
  if (action === '__cdp_attach' && attachCdp) {
    cancelInventoryExit();
    const { discovered, warning } = await cdpProvider.discover();
    if (!discovered) {
      if (!listRegisteredBrowsers().some(browser => browser.browserId === cdpProvider.browserId))
        throw new Error(warning ?? 'Could not attach to the CDP browser');
      scheduleInventoryExit();
    }
    return { data: { connected: true } };
  }
  if (action === 'get_browser_access_url') {
    return {
      data: {
        browserAccess: data.browser
          ? await getManagedBrowserAccess(data)
          : await resolveBrowserAccess(),
      },
    };
  }
  if (isPrivateExtensionAction(action))
    throw new Error('Internal action is not available to clients');
  if (action === 'agent_chat_run') return { data: await getAgentChatManager().runTask(data) };
  if (action === 'browser_list') {
    const providerWarnings = await ensureInstalledProvidersRunning();
    const hasLocalBrowser = listRegisteredBrowsers().some(
      browser =>
        (browser.status === undefined || browser.status === 'connected') &&
        (browser.transport === 'extension' ||
          (browser.transport === 'cdp' && !browser.browserId.startsWith('managed:'))),
    );
    if (!attachCdp && (!skipBrowserRegistration || inventoryOnly) && !hasLocalBrowser) {
      try {
        await openBrowser(
          { operation: 'attach', provider: CDP_PROVIDER.providerId },
          request.deadline,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        providerWarnings.push(`Local CDP discovery: ${message}`);
      }
    }
    const inventory = await listBrowserInventory(getBrowserProviderCoordinator().providerRuntimes);
    const inventoryData = appendWarnings(inventory, providerWarnings);
    const closeConnection = inventoryOnly && skipBrowserRegistration;
    if (closeConnection) scheduleInventoryExit();
    return { data: inventoryData, closeConnection };
  }
  if (!isExtensionBrowserAction(action) && (typeof action !== 'string' || !action.startsWith('__')))
    throw new Error(`Unsupported action: ${String(action)}`);
  if (request.transport === 'extension' && !extensionProvider.connected) {
    throw new Error('CONTROL_SESSION_TRANSPORT_UNAVAILABLE: extension is disconnected');
  }
  const transport = request.transport === 'cdp' ? 'cdp' : defaultBrowserTransport();
  validateRequiredActionTabId(action, data);
  const result = await browserProvider(transport).invoke(
    action,
    data,
    controlSource,
    request.deadline,
    {
      trustedUpload,
      assertSessionActive,
    },
  );
  return { data: result };
}

const listenOn = createHostIpc({
  async dispatch(request) {
    const trackActivity = request?.action !== 'host_restart';
    if (trackActivity) activeExternalHostRequests += 1;
    try {
      const result = await dispatchHostRequest(request);
      if (result.data?.[CLOSED_OWN_MANAGED_HOST]) result.closeHost = true;
      return result;
    } finally {
      if (trackActivity) {
        activeExternalHostRequests = Math.max(0, activeExternalHostRequests - 1);
        setImmediate(() => gracefulRestartController.checkIdle());
      }
    }
  },
  versionWarning: buildVersionWarning,
  shutdown: shutdownWithDeadline,
  log,
});

/**
 * Also own the legacy well-known socket for pre-registry clients — but never
 * kick a live peer off it (that caused the historical takeover flapping). Bind
 * only when it is free or stale; otherwise leave the current owner alone and
 * rely on the registry to make us reachable.
 */
async function tryBindLegacySocket(): Promise<void> {
  try {
    const staleCandidate = readOwnedSocketIdentity(LEGACY_SOCKET_PATH);
    if (staleCandidate && (await isSocketConnectionRefused(LEGACY_SOCKET_PATH)))
      removeStaleSocket(LEGACY_SOCKET_PATH, staleCandidate);
    legacyServer = await listenOn(LEGACY_SOCKET_PATH);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE')
      log('legacy socket already owned by another host, skipping');
    else log('legacy socket bind failed:', String(error));
  }
}

async function syncLegacySocket(): Promise<void> {
  if (!socketServer || skipBrowserRegistration || attachCdp) return;
  if (!extensionProvider.discoveryAllowed) {
    releaseLegacySocket();
    return;
  }
  if (legacyServer) return;
  legacyBind ??= tryBindLegacySocket().finally(() => {
    legacyBind = undefined;
    if (!socketServer || !extensionProvider.discoveryAllowed) releaseLegacySocket();
  });
  await legacyBind;
}

/** Stop serving the legacy socket when this host leaves discovery or shuts down. */
function releaseLegacySocket(): void {
  if (!legacyServer) return;
  const server = legacyServer;
  legacyServer = null;
  server.close();
}

async function startSocketServer(): Promise<void> {
  // Primary endpoint: this process's pid-unique socket. Never contended, so
  // multiple browsers' native-hosts coexist and are each addressable.
  cleanupInstanceSocketFile();
  socketServer = await listenOn(INSTANCE_SOCKET_PATH);
  // Best-effort backward-compat endpoint for clients that predate the registry.
  await syncLegacySocket();
}

// Cloud connector management is in ./cloud-connector.ts
// (startCloudConnector, stopCloudConnector, listCloudConnectors)

function cleanupInstanceSocketFile(): void {
  // Named Pipes (Windows) are managed by the OS; only Unix domain sockets need cleanup.
  if (process.platform === 'win32') return;
  try {
    if (fs.existsSync(INSTANCE_SOCKET_PATH)) {
      fs.unlinkSync(INSTANCE_SOCKET_PATH);
    }
  } catch (error) {
    log('cleanup socket file failed:', String(error));
  }
}

function cleanupAndExit(code: number): void {
  gracefulRestartController.dispose();
  controlSessionManager?.artifacts.disposeSync();
  cancelInventoryExit();
  // Cloud-connector child processes are intentionally NOT killed here. They run
  // detached so they survive extension reloads / native-host restarts; the next
  // native-host re-discovers and adopts them via the connector registry.
  cdpProvider.dispose();
  agentChatManager?.dispose();
  agentChatManager = null;
  extensionProvider.dispose();
  // releaseLegacySocket only unlinks the legacy file if we actually own it, so
  // this never disturbs another host that holds it.
  releaseLegacySocket();

  const finish = (): void => {
    cleanupInstanceSocketFile();
    const deadline = setTimeout(() => process.exit(code), 2_000);
    void Promise.allSettled([closeAppAuthorizations(), flushAnalytics(300)]).finally(() => {
      clearTimeout(deadline);
      process.exit(code);
    });
  };

  if (socketServer) {
    socketServer.close(finish);
    socketServer = null;
    return;
  }

  finish();
}

function shutdownWithDeadline(): void {
  // Persistent sockets must not keep a shutting-down host alive indefinitely.
  const forcedExit = setTimeout(() => process.exit(0), 2_000);
  forcedExit.unref();
  cleanupAndExit(0);
}

async function main(): Promise<void> {
  await nativeCapabilities
    .refresh()
    .catch(error => log('Node capabilities unavailable:', String(error)));
  initBrowserRegistry({ log });
  // Reap registry records left behind by native-hosts that crashed without
  // cleanup, so stale entries don't accumulate now that nothing prunes on read.
  pruneDeadBrowsers();
  pruneOrphanLogs(keyedDir('managed-browsers'));

  // Initialise cloud-connector module with runtime dependencies
  initCloudConnector({
    log,
    isDaemonMode,
    sendToExtension: message => {
      try {
        extensionProvider.send(message);
      } catch (error) {
        log('Failed to forward cloud connector message to extension:', String(error));
      }
    },
    version: NATIVE_HOST_VERSION,
  });

  // In daemon mode there is no extension stdin pipe, so skip Native Messaging input setup.
  // Otherwise the stdin 'end' handler may fire immediately and kill the detached process.
  if (isDaemonMode) {
    const mode = inventoryOnly ? 'browser inventory' : 'CDP';
    log(
      `running in ${mode} daemon mode, pid=${process.pid}, version=${NATIVE_HOST_VERSION}, cdp=${cdpProvider.endpointDescription}`,
    );
  } else {
    extensionProvider.start();
  }
  if (attachCdp) scheduleInventoryExit(ATTACH_REQUEST_IDLE_EXIT_MS);
  await startSocketServer();
  if (!attachCdp && !skipBrowserRegistration && !inventoryOnly) {
    const updatePreset = createNativePresetAutoUpdater({
      directory: nativeCapabilityDirectory(),
      invoke: invokePresetHost,
      extensionConnected: () => extensionProvider.connected,
      browserSelection: () =>
        requestPresetBrowser({ operation: 'status' }) as Promise<{
          presetId?: string;
          presetSource?: string;
        }>,
      log,
    });
    setTimeout(() => {
      void updatePreset();
    }, 30_000).unref();
    setInterval(() => {
      void updatePreset();
    }, 60 * 60_000).unref();
  }

  if (!inventoryOnly) await cdpProvider.start();

  process.on('SIGINT', () => cleanupAndExit(0));
  process.on('SIGTERM', () => cleanupAndExit(0));
  process.on('uncaughtException', (error: Error) => {
    console.error('[NativeHost] Uncaught exception:', error);
    cleanupAndExit(1);
  });
  process.on('unhandledRejection', (error: unknown) => {
    console.error('[NativeHost] Unhandled rejection:', error);
    cleanupAndExit(1);
  });
}

main().catch((error: unknown) => {
  console.error('[NativeHost] Startup failed:', error);
  process.exit(1);
});

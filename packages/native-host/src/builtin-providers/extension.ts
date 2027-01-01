import { invokePageEvalWithArgs } from '@mearl/client/plugin';
import {
  DOMAIN_PERMISSION_ACTION_TIMEOUT_MS,
  EXTENSION_RPC_VERSION,
  ExtensionRpcError,
  extensionRpcErrorCode,
  isExtensionUiServiceAction,
  isHostToExtensionAction,
  requiresExtensionAgentAccess,
  type BackgroundJobManageParams,
  type BackgroundJobManageResult,
  type BrowserReleaseParams,
  type BrowserReleaseResult,
  type ControlSource,
  type ExtensionAgentPolicy,
  type PageDownloadParams,
  type PageRecordingOptions,
  type RulesResult,
  type SetRuleParams,
} from '@mearl/browser-core';
import {
  browserNameForBundle,
  createExtensionBrowserNameResolver,
  detectNativeBrowserBundleId,
} from '../browser-identity.js';
import { registerBrowser, unregisterBrowser } from '../browser-registry.js';
import { watchExtensionDiscovery } from '../extension-discovery.js';
import { startExtensionNativeMessaging } from '../extension-native-messaging.js';
import {
  hasRunActionsSendRequestFiles,
  hasSendRequestFiles,
  sendRequestWithTransferredFiles,
  sendRunActionsWithTransferredFiles,
} from '../extension-file-transfer.js';
import { createExtensionRequestMessage } from '../internal-extension-actions.js';
import { PRESET_INSTALLATION_PROTOCOL } from '../preset-installation.js';
import { createToolboxExtensionInvoker, extensionResponseError } from '../toolbox-permissions.js';
import { getAnalyticsClientId, isAnalyticsDisabled } from '../analytics.js';
import { NATIVE_HOST_VERSION } from '../version.js';
import { providerRequestTimeoutMs } from '../provider-request-timeout.js';
import { toTimeoutMs } from './action-timeout.js';
import type { HostBrowserProvider, ManagedBrowserActionOptions } from './host-browser-provider.js';

interface ExtensionProviderOptions {
  socketPath: string;
  daemon: boolean;
  log: (...args: any[]) => void;
  onDisconnect: (code: number) => void;
  onRequest: (message: any, respond: (response: Record<string, any>) => void) => Promise<void>;
  onPing: (message: any) => void;
  onTabRemoved?: (tabId: number) => void;
  onDiscoveryChange: () => void;
  getPresetInstallationRevision: () => Promise<string | null>;
}

const agentPolicy: ExtensionAgentPolicy = { revision: 0, providerIds: [] };

interface ExtensionBrowserInfo {
  userAgent?: string | null;
  extensionId?: string;
  extensionVersion?: string;
  setupManagedPath?: string | null;
}

export class ExtensionBrowserProvider implements HostBrowserProvider {
  private extensionVersion: string | null = null;
  private rpcVersion: number | null = null;
  private uploadTransfer = false;
  private sessionRules = false;
  private chunkedMessages = false;
  private record?: Parameters<typeof registerBrowser>[0];
  private agentAllowed = false;
  private messaging?: ReturnType<typeof startExtensionNativeMessaging>;
  private readonly pending = new Map<
    string,
    {
      resolve: (data: any) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly discovery: ReturnType<typeof watchExtensionDiscovery>;
  private readonly resolveBrowserName: ReturnType<typeof createExtensionBrowserNameResolver>;

  constructor(private readonly options: ExtensionProviderOptions) {
    const bundleId = options.daemon ? undefined : detectNativeBrowserBundleId();
    this.resolveBrowserName = createExtensionBrowserNameResolver(() =>
      browserNameForBundle(bundleId),
    );
    this.discovery = watchExtensionDiscovery(bundleId, () => {
      this.publishBrowser();
      this.options.onDiscoveryChange();
    });
  }

  get version(): string | null {
    return this.extensionVersion;
  }

  get connected(): boolean {
    return this.version !== null;
  }

  get protocolReady(): boolean {
    return this.connected && this.rpcVersion === EXTENSION_RPC_VERSION;
  }

  get supportsUploadTransfer(): boolean {
    return this.protocolReady && this.uploadTransfer;
  }

  get supportsSessionRules(): boolean {
    return this.protocolReady && this.sessionRules;
  }

  get browserId(): string {
    return this.record?.browserId ?? 'default';
  }

  get browserName(): string | null {
    return this.record?.browserName ?? null;
  }

  get discoveryAllowed(): boolean {
    return this.discovery.allowed();
  }

  start(): void {
    this.messaging ??= startExtensionNativeMessaging({
      onMessage: message => this.handleMessage(message),
      onDisconnect: this.options.onDisconnect,
      log: this.options.log,
    });
  }

  dispose(): void {
    this.messaging?.dispose();
    this.messaging = undefined;
    this.chunkedMessages = false;
    this.discovery.close();
    if (this.record) unregisterBrowser();
  }

  send(message: Record<string, any>): void {
    this.messaging?.send(message, { chunked: this.chunkedMessages });
  }

  async request(
    action: string,
    data: any,
    timeoutMs: number,
    trustedInternal = false,
    controlSource: ControlSource = 'local',
    controlSession?: true,
  ): Promise<any> {
    if (!this.agentAllowed && requiresExtensionAgentAccess(action, data, trustedInternal))
      throw new Error('Extension Agent access is disabled or awaiting coordination');
    if (trustedInternal || isHostToExtensionAction(action)) this.assertRpcVersion(this.rpcVersion);
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Request timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send(
          createExtensionRequestMessage(
            id,
            action,
            data,
            trustedInternal,
            controlSource,
            controlSession,
          ),
        );
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  invoke(
    action: string,
    data: any,
    controlSource: ControlSource,
    deadline?: number,
    {
      trustedUpload,
      assertSessionActive,
      beforeDispatch,
    }: ManagedBrowserActionOptions & {
      beforeDispatch?: () => Promise<void>;
    } = {},
  ): Promise<any> {
    const controlSession = assertSessionActive || beforeDispatch ? true : undefined;
    if (trustedUpload) {
      const upload =
        action === 'run_actions' ? data.actions[0].data.stagedUpload : data.stagedUpload;
      const timeout = upload.deadline - Date.now();
      if (!Number.isFinite(timeout) || timeout <= 0)
        throw new Error('Page upload deadline exceeded');
      return this.request(action, data, timeout, true, controlSource, controlSession);
    }
    return this.invokeAction(action, data, async (action, payload, timeout, trusted) => {
      if (action === '__send_request_files' && payload.operation === 'abort')
        return this.request(action, payload, timeout, trusted, controlSource, controlSession);
      if (action !== '__send_request_files' || payload.operation === 'start')
        await beforeDispatch?.();
      const remaining =
        beforeDispatch && deadline !== undefined
          ? Math.min(timeout, deadline - Date.now())
          : timeout;
      if (remaining <= 0) throw new Error('Extension request deadline exceeded');
      if (beforeDispatch && action === 'send_request') {
        payload = { ...payload, timeout: Math.min(payload.timeout ?? 30_000, remaining) };
      }
      return this.request(action, payload, remaining, trusted, controlSource, controlSession);
    });
  }

  createPluginInvoker(interactive: boolean) {
    const send: Parameters<typeof createToolboxExtensionInvoker>[0] = (
      action,
      data,
      timeout,
      trusted,
    ) => this.request(action, data, timeout, trusted);
    const invoke = interactive ? createToolboxExtensionInvoker(send) : send;
    return (action: string, data: Record<string, any>, timeoutSec?: number) => {
      if (action === 'page_eval' && data.args !== undefined)
        return invokePageEvalWithArgs(
          request => invoke('page_eval', request, toTimeoutMs('page_eval', request), false),
          data as any,
        );
      return this.invokeAction(action, data, invoke, () => {
        const timeoutMs = timeoutSec === undefined ? toTimeoutMs(action, data) : timeoutSec * 1000;
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 3600000)
          throw new Error('Invalid plugin request timeout');
        return timeoutMs;
      });
    };
  }

  private invokeAction(
    action: string,
    data: any,
    send: Parameters<typeof createToolboxExtensionInvoker>[0],
    timeout = () => toTimeoutMs(action, data),
  ): Promise<any> {
    const transfer = (action: string, payload: any, timeoutMs: number) =>
      send(action, payload, timeoutMs, true);
    if (action === 'send_request' && hasSendRequestFiles(data)) {
      return sendRequestWithTransferredFiles(data, transfer);
    }
    if (action === 'run_actions' && hasRunActionsSendRequestFiles(data)) {
      return sendRunActionsWithTransferredFiles(data, transfer, transformed =>
        toTimeoutMs('run_actions', transformed),
      );
    }
    return send(action, data, timeout(), false);
  }

  browserInfo(): Promise<ExtensionBrowserInfo> {
    return this.request('get_browser_info', {}, 3000, true);
  }

  async exportCookies(domains: string[]) {
    const result = await this.request('__export_cookies', { domains }, 20000, true);
    return result.cookies ?? [];
  }

  manageBackgroundJobs(
    params: BackgroundJobManageParams,
    timeoutMs = 25_000,
  ): Promise<BackgroundJobManageResult> {
    return this.request('__bg_jobs', params, timeoutMs, true);
  }

  async requestPluginPermission(data: {
    plugin: string;
    title: string;
    permission: string;
  }): Promise<boolean> {
    const result = await this.request(
      'request_permission',
      data,
      DOMAIN_PERMISSION_ACTION_TIMEOUT_MS,
      true,
    );
    return result?.granted === true;
  }

  async release(data: BrowserReleaseParams): Promise<BrowserReleaseResult | undefined> {
    if (this.connected)
      return this.request('__control_release', data, toTimeoutMs('__control_release', data), true);
  }

  async deactivate(tabIds: number[]): Promise<void> {
    await this.request('__control_deactivate', { tabIds }, 30000, true);
  }

  async cleanup(tabIds: number[], preserveEnvironment: boolean, returningToAgent?: boolean) {
    if (tabIds.length === 0) return;
    const result = await this.request(
      '__control_cleanup',
      { tabIds, preserveEnvironment, ...(returningToAgent ? { returningToAgent } : {}) },
      30000,
      true,
    );
    if (result.released === false)
      throw new Error('Session cleanup failed: ' + JSON.stringify(result.failures));
  }

  download(
    data: PageDownloadParams,
    source: ControlSource,
    assertSessionActive?: () => void,
    options?: { expectedTargetId?: string; deadline?: number },
  ) {
    const payload =
      options?.expectedTargetId !== undefined
        ? { ...data, __mearlExpectedTargetId: options.expectedTargetId }
        : data;
    return this.request(
      '__capture_download',
      payload,
      providerRequestTimeoutMs('page_download', data, options?.deadline),
      true,
      source,
      assertSessionActive ? true : undefined,
    );
  }

  setSessionRule(
    sessionId: string,
    tabIds: number[],
    rule: SetRuleParams,
    source: ControlSource = 'local',
    deadline?: number,
  ) {
    return this.request(
      '__session_set_rule',
      { sessionId, tabIds, rule },
      providerRequestTimeoutMs('set_rule', rule, deadline),
      true,
      source,
    );
  }

  getSessionRules(
    sessionId: string,
    source: ControlSource = 'local',
    deadline?: number,
  ): Promise<RulesResult> {
    return this.request(
      '__session_get_rules',
      { sessionId },
      providerRequestTimeoutMs('get_rules', {}, deadline),
      true,
      source,
    );
  }

  syncSessionRules(sessionId: string, tabIds: number[], deadline?: number) {
    return this.request(
      '__session_rules_sync',
      { sessionId, tabIds },
      providerRequestTimeoutMs('set_rule', {}, deadline),
      true,
    );
  }

  cleanupSessionRules(sessionId: string, preserveTabIds?: number[], deadline?: number) {
    return this.request(
      '__session_rules_cleanup',
      { sessionId, ...(preserveTabIds?.length ? { preserveTabIds } : {}) },
      providerRequestTimeoutMs('set_rule', {}, deadline),
      true,
    );
  }

  async openRecording(
    tabId: number,
    recordingId: string,
    options: Required<PageRecordingOptions>,
  ): ReturnType<HostBrowserProvider['openRecording']> {
    const startTimeoutMs = 10_000;
    await this.request(
      '__page_record',
      {
        operation: 'start',
        recordingId,
        tabId,
        options,
        deadline: Date.now() + startTimeoutMs,
      },
      startTimeoutMs,
      true,
    );
    return {
      isAlive: async () => {
        if (!this.connected) return false;
        try {
          const { active } = await this.request(
            '__page_record_status',
            { recordingId },
            3000,
            true,
          );
          return active === true;
        } catch (error) {
          if (error instanceof Error && error.message.includes('Unknown action'))
            throw new Error('Update the Mearl extension to query recording status', {
              cause: error,
            });
          throw error;
        }
      },
      stop: () => this.request('__page_record', { operation: 'stop', recordingId }, 15_000, true),
      read: size =>
        this.request('__page_record', { operation: 'read', recordingId, size }, 10_000, true),
      close: () => this.request('__page_record', { operation: 'close', recordingId }, 10_000, true),
    };
  }

  private assertRpcVersion(version: unknown): void {
    if (version !== EXTENSION_RPC_VERSION)
      throw new ExtensionRpcError(
        'PROTOCOL_MISMATCH',
        'Update the Mearl extension and local service, then reconnect.',
      );
  }

  private publishBrowser(): void {
    if (this.agentAllowed && this.discoveryAllowed && this.record) registerBrowser(this.record);
    else unregisterBrowser();
  }

  private handlePing(message: any): void {
    this.rpcVersion = typeof message.rpcVersion === 'number' ? message.rpcVersion : null;
    this.uploadTransfer = message.pageUploadTransfer === true;
    this.sessionRules = message.sessionRules === true;
    this.chunkedMessages = message.chunkedNativeMessages === true;
    if (message.version) {
      this.extensionVersion = message.version;
      this.options.log(
        `Extension version: ${this.version}, Native Host version: ${NATIVE_HOST_VERSION}`,
      );
    }
    const details = {
      ...(message.providerTaskServices === true &&
        this.rpcVersion === EXTENSION_RPC_VERSION && {
          providerTaskServices: true,
        }),
      ...(message.sessionRules === true &&
        this.rpcVersion === EXTENSION_RPC_VERSION && {
          sessionRules: true,
        }),
    };
    // Older extensions omit the browser ID. Keep their shared identity discoverable.
    this.record = {
      browserId: typeof message.browserId === 'string' ? message.browserId : 'default',
      socketPath: this.options.socketPath,
      browserName: this.resolveBrowserName(
        typeof message.browserName === 'string' ? message.browserName : 'Browser',
      ),
      nativeHostVersion: NATIVE_HOST_VERSION,
      transport: 'extension',
      extensionVersion: this.version ?? undefined,
      ...(Object.keys(details).length > 0 && { details }),
    };
    this.agentAllowed = message.agentAccessProtocol !== 1;
    this.publishBrowser();
    void this.options
      .getPresetInstallationRevision()
      .catch(error => {
        this.options.log('Preset browser selection unavailable:', String(error));
        return null;
      })
      .then(presetInstallationRevision => {
        const analyticsDisabled = isAnalyticsDisabled();
        this.send({
          type: 'pong',
          timestamp: Date.now(),
          version: NATIVE_HOST_VERSION,
          rpcVersion: EXTENSION_RPC_VERSION,
          presetInstallationRevision,
          presetInstallationProtocol: PRESET_INSTALLATION_PROTOCOL,
          analyticsDisabled,
          ...(analyticsDisabled
            ? {}
            : { analyticsClientId: getAnalyticsClientId(message.analyticsClientId) }),
          agentPolicy,
        });
      });
    this.options.onPing(message);
  }

  private handleMessage(message: any): void {
    if (message?.type === 'agent_access') {
      if (message.revision === agentPolicy.revision && typeof message.enabled === 'boolean') {
        this.agentAllowed = message.enabled;
        this.publishBrowser();
      }
      return;
    }
    if (message?.type === 'ping') {
      this.handlePing(message);
      return;
    }
    if (message?.type === 'tab_removed') {
      if (Number.isSafeInteger(message.tabId) && message.tabId >= 0) {
        this.options.onTabRemoved?.(message.tabId);
      }
      return;
    }
    if (!message || typeof message !== 'object' || !message.id) return;

    const pending = this.pending.get(message.id);
    if (!pending) {
      if (message.action) {
        this.handleRequest(message).catch(error => {
          try {
            this.send({
              id: message.id,
              success: false,
              error: error instanceof Error ? error.message : String(error),
              code: extensionRpcErrorCode(error),
            });
          } catch (sendError) {
            this.options.log('Failed to send extension error response:', String(sendError));
          }
        });
      }
      return;
    }
    clearTimeout(pending.timer);
    this.pending.delete(message.id);
    if (message.success) pending.resolve(message.data);
    else pending.reject(extensionResponseError(message));
  }

  private async handleRequest(message: any): Promise<void> {
    if (isExtensionUiServiceAction(message.action) || message.action === 'preset_installation')
      this.assertRpcVersion(message.rpcVersion);
    return this.options.onRequest(message, response => {
      try {
        this.send(response);
      } catch (error) {
        this.send({
          id: message.id,
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }
}

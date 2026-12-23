import { invokePageEvalWithArgs } from './pageEvalArguments.js';
import { stageFile, exportArtifact } from './artifacts.js';
import { clearDefaultBrowser, readDefaultBrowser, writeDefaultBrowser } from '@mearl/daemon-core';
import type { BrowserArtifact } from '@mearl/browser-core';
import {
  DEFAULT_CONNECT_TIMEOUT,
  DEFAULT_HEARTBEAT_INTERVAL,
  DEFAULT_REQUEST_TIMEOUT,
  resolveCloudConnectorSelector,
  type CloudConnectorInfo,
  type CloudConnectorListResult,
  type CloudMessage,
} from '@mearl/cloud-types';
import { resolveActionTimeoutSec } from './actionTimeouts.js';
import { createTransportError } from './transportFallback.js';
import {
  validateRequiredActionTabId,
  parseBrowserListParams,
  parseBrowserManageParams,
  parseSessionManageParams,
  resolveSessionManageId,
  type ControlSessionInfo,
} from '@mearl/browser-core';
import type { PluginInvocation, PluginInvokeOptions } from './plugins/sdk/plugin.js';
import { invoke as invokeLocalBrowser, resolveLocalActionTarget } from './socket.js';
import { loadCloudServerConfig, loadLocalConnectorId, resolveServer } from './unifiedConfig.js';
import {
  BrowserRoutes,
  findBrowserMatches,
  isShortBrowserId,
  type BrowserSelectorCandidate,
} from './browserRoutes.js';
import { decodeBrowserTarget, encodeBrowserTarget } from './browserTarget.js';
import { CloudConnection } from './cloudConnection.js';
import {
  type BrowserRecord,
  type BrowserListResult,
  type ControlSessionTarget,
  BrowserResults,
} from './browserResults.js';

export { decodeBrowserTarget, encodeBrowserTarget } from './browserTarget.js';

export interface UnifiedInvokeOptions {
  /** Use new on the first tab_open/page_snapshot, then reuse the returned id. */
  session?: string;
  /** Source-local session id used by transport adapters. */
  controlSessionId?: string;
  timeoutSec?: number;
  /** Global browser id, source-local browser id, or unique browser name. */
  browser?: string;
  /** Restrict the action to one remote connector. */
  connector?: string;
  /** Restrict the action to browsers on this machine. */
  local?: boolean;
}

export interface UnifiedClientOptions {
  serverUrl?: string;
  /** Absolute deadline shared by all requests from a script. */
  requestDeadline?: number;
  connectTimeoutSec?: number;
  requestTimeoutSec?: number;
  heartbeatInterval?: number;
  defaultBrowser?: string;
  defaultConnector?: string;
}

interface PinnedPageEvalOptions extends UnifiedInvokeOptions {
  socketPath?: string;
}

interface RemoteBrowserListing {
  connector: CloudConnectorInfo;
  listing: any;
}

function cloudConnectorSelector(
  connector: Pick<CloudConnectorInfo, 'connectorId' | 'pinnedBrowserTargets'>,
): CloudMessage['connector'] {
  return connector.pinnedBrowserTargets ? { id: connector.connectorId } : connector.connectorId;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class UnifiedClient {
  private readonly requestDeadline?: number;
  private readonly routes: BrowserRoutes;
  private readonly controlSessions = new Map<string, ControlSessionTarget>();
  private readonly cloud: CloudConnection;
  private readonly results: BrowserResults;
  private readonly serverUrl?: string;
  private readonly requestTimeoutSec: number;
  private defaultBrowser: string | undefined;
  private defaultConnector: string | undefined;

  constructor(options: UnifiedClientOptions = {}) {
    this.requestDeadline = options.requestDeadline;
    this.routes = new BrowserRoutes(options.serverUrl);
    this.results = new BrowserResults(this.routes, this.controlSessions);
    this.serverUrl = options.serverUrl || undefined;
    this.requestTimeoutSec = options.requestTimeoutSec ?? DEFAULT_REQUEST_TIMEOUT;
    this.cloud = new CloudConnection({
      serverUrl: this.serverUrl,
      requestDeadline: this.requestDeadline,
      connectTimeoutSec: options.connectTimeoutSec ?? DEFAULT_CONNECT_TIMEOUT,
      heartbeatInterval: options.heartbeatInterval ?? DEFAULT_HEARTBEAT_INTERVAL,
    });
    this.defaultBrowser =
      options.defaultBrowser ?? (process.env.MEARL_BROWSER?.trim() || undefined);
    this.defaultConnector = options.defaultConnector;
  }

  disconnect(): void {
    this.cloud.disconnect();
  }

  async invokePlugin(
    name: string,
    invocation: PluginInvocation,
    options: PluginInvokeOptions = {},
  ): Promise<unknown> {
    const { invokeRegisteredPlugin } = await import('./plugins/sdk/plugin.js');
    return invokeRegisteredPlugin(
      name,
      invocation,
      {
        invoke: (action, payload, invokeOptions) => this.invoke(action, payload, invokeOptions),
        runModel: async (plugin, request, execution) => {
          const { PluginModelClient } = await import('./plugins/clients/pluginModels.js');
          const models = new PluginModelClient({ source: options.source ?? 'sdk' });
          try {
            return await models.run(plugin, request, {
              signal: execution.signal,
              onProgress: progress => {
                if (progress !== undefined) execution.onProgress?.(progress);
              },
            });
          } finally {
            models.disconnect();
          }
        },
      },
      options,
    );
  }

  async invoke(
    action: string,
    data: Record<string, any> = {},
    options: UnifiedInvokeOptions = {},
  ): Promise<any> {
    const discovery = action === 'browser_list' ? parseBrowserListParams(data) : undefined;
    if (
      discovery &&
      (Boolean(options.local) === Boolean(options.connector) ||
        options.browser ||
        options.session ||
        options.controlSessionId)
    )
      throw new Error(
        'Provider discovery requires either explicit --local or one --connector, without browser or session overrides',
      );
    if (action === 'plugin_state') {
      const { PluginStateClient } = await import('./plugins/clients/pluginState.js');
      const state = new PluginStateClient();
      try {
        return await state.call(
          String(data.plugin ?? ''),
          data.collection,
          data.operation,
          data,
          options,
        );
      } finally {
        state.disconnect();
      }
    }
    if (action === 'plugin_model') {
      const { PluginModelClient } = await import('./plugins/clients/pluginModels.js');
      const models = new PluginModelClient();
      try {
        if (data.operation === 'capabilities') return await models.capabilities();
        if (data.operation === 'list') return await models.list(data.provider);
        if (data.operation === 'start')
          return await models.start(
            String(data.plugin ?? ''),
            data.request,
            data.taskOptions ?? {},
          );
        if (data.operation === 'run')
          return await models.run(String(data.plugin ?? ''), data.request, data.taskOptions ?? {});
        throw new Error('Invalid model operation');
      } finally {
        models.disconnect();
      }
    }
    if (action === 'plugin_page') {
      const { PluginHostConnection } = await import('./plugins/clients/pluginHostConnection.js');
      const { PluginPageClient } = await import('./plugins/clients/pluginPages.js');
      const connection = new PluginHostConnection();
      const pages = new PluginPageClient({}, connection);
      try {
        const pinned = ['attach', 'activation'].includes(data.operation)
          ? await this.pinBrowserTarget(options)
          : options;
        if (
          isShortBrowserId(pinned.browser) &&
          this.routes.get(pinned.browser)?.connector &&
          resolveServer().serverUrl !== this.serverUrl
        )
          throw new Error(
            'Configure the same Cloud Server for the plugin page service and the caller.',
          );
        return await pages.call(String(data.plugin ?? ''), data.operation, data, pinned);
      } finally {
        pages.disconnect();
        connection.disconnect();
      }
    }
    if (action === 'browser_manage') {
      const command = parseBrowserManageParams(data);
      if (options.session || options.controlSessionId)
        throw new Error('browser_manage does not accept a control session');
      if (command.operation === 'select') {
        const timeoutSec =
          options.timeoutSec ?? resolveActionTimeoutSec(action, data, this.requestTimeoutSec);
        return this.selectDefaultBrowser(
          { browser: options.browser ?? command.browser ?? '' },
          options,
          timeoutSec,
        );
      }
      if ((command.operation === 'close' || command.operation === 'detach') && !options.browser)
        throw new Error('Specify the browser with --browser <id|name>');
      const opensBrowser = command.operation === 'launch' || command.operation === 'attach';
      if (opensBrowser && options.local && options.connector)
        throw new Error('Use either --local or --connector for browser launch or attach');
      if (opensBrowser && !options.browser && (options.local || options.connector)) {
        const timeoutSec =
          options.timeoutSec ?? resolveActionTimeoutSec(action, data, this.requestTimeoutSec);
        if (options.local) return this.invokeLocal(action, data, timeoutSec, undefined);
        const connector = await this.resolveConnector(options.connector!, timeoutSec);
        return this.invokeRemote(action, data, timeoutSec, undefined, connector);
      }
    }
    if (action === 'session_list') {
      if (options.session || options.controlSessionId)
        throw new Error('session_list does not accept a session override');
      if (Object.keys(data).length) throw new Error('session_list does not accept a payload');
      return this.listSessions(await this.resolveBrowserOptions(options));
    }
    if (action === 'session_manage') {
      const command = parseSessionManageParams(data);
      if (options.session === 'new' || options.controlSessionId === 'new')
        throw new Error('Use operation "new" to create a session');
      if (command.operation === 'new') {
        if (options.session || options.controlSessionId)
          throw new Error('session_manage new does not accept a session id');
      } else {
        const id = resolveSessionManageId(command, options.session ?? options.controlSessionId);
        if (options.controlSessionId && id !== options.controlSessionId)
          throw new Error('Conflicting session IDs');
        if (!id && !options.browser)
          throw new Error(
            'Specify a sessionId or --session <id>, or select an external Provider browser',
          );
        if (id) {
          const { sessionId: _id, ...payload } = command;
          data = payload;
          options = { ...options, session: id };
        }
      }
    }
    if (!['browser_list', 'connector_list'].includes(action)) {
      validateRequiredActionTabId(action, data);
      const defaultBrowser =
        !options.session || options.session === 'new'
          ? this.defaultBrowserForScope(options).selector
          : undefined;
      options = await this.resolveBrowserOptions(options, defaultBrowser);
    }
    if (options.session && options.session !== 'new') {
      const session = await this.resolveControlSession(options.session, options);
      const selected = decodeBrowserTarget(options.browser);
      const pinned = decodeBrowserTarget(session.browser);
      if (
        options.browser &&
        (selected
          ? selected.browser !== pinned?.browser || selected.connector !== pinned?.connector
          : options.browser !== pinned?.browser)
      ) {
        throw new Error('The selected browser does not match the control session');
      }
      options = {
        ...options,
        browser: session.browser,
        controlSessionId: session.id,
      };
    } else if (options.session === 'new') {
      if (!['tab_open', 'page_snapshot', 'page_screenshot'].includes(action))
        throw new Error('--session new requires tab_open, page_snapshot or page_screenshot');
      options = { ...options, controlSessionId: 'new' };
    }
    if (action === 'page_eval' && data.args !== undefined) {
      const configuredDefault = this.defaultBrowserForScope(options).selector;
      let pinnedOptions: PinnedPageEvalOptions = {
        ...options,
        ...(options.browser || !configuredDefault ? {} : { browser: configuredDefault }),
        ...(options.connector ||
        !this.defaultConnector ||
        decodeBrowserTarget(options.browser ?? configuredDefault)
          ? {}
          : { connector: this.defaultConnector }),
      };
      let targetPinned = false;
      return invokePageEvalWithArgs(async (request, transfer) => {
        if (transfer && !targetPinned) {
          pinnedOptions = await this.pinPageEvalTarget(pinnedOptions, request);
          targetPinned = true;
        }
        return this.invokeRouted(action, request, pinnedOptions);
      }, data as any);
    }
    if (
      action === 'page_upload' &&
      data.files !== undefined &&
      (!Array.isArray(data.files) ||
        !data.files.length ||
        data.files.some(
          (file: any) =>
            !file || (typeof file.filePath === 'string') === (typeof file.artifactId === 'string'),
        ))
    )
      throw new Error('files requires exactly one filePath or artifactId per entry');
    if (
      action === 'page_upload' &&
      Array.isArray(data.files) &&
      data.files.some((file: any) => file.filePath)
    ) {
      if (data.filePaths) throw new Error('Use files or filePaths, not both');
      const staged: Array<{ artifactId: string }> = [];
      const temporary: string[] = [];
      try {
        for (const file of data.files) {
          if (file.filePath) {
            const uploaded = await stageFile(this, file.filePath, options);
            temporary.push(uploaded.artifactId);
            options = await this.resolveBrowserOptions(uploaded.options);
            staged.push({ artifactId: uploaded.artifactId });
          } else staged.push(file);
        }
        return await this.invokeRouted(action, { ...data, files: staged }, options);
      } finally {
        for (const id of temporary)
          await this.invoke('__artifact_remove', { artifactId: id }, options).catch(() => {});
      }
    }
    return this.invokeRouted(action, data, options);
  }

  saveArtifact(
    artifact: BrowserArtifact & { browserId?: string },
    outputPath: string,
    options: UnifiedInvokeOptions = {},
  ) {
    return exportArtifact(this, artifact, outputPath, options);
  }

  findBrowsers<T extends BrowserSelectorCandidate>(
    browsers: readonly T[],
    selector: string,
    connectedOnly = true,
    exactOnly = false,
  ): T[] {
    const candidates = connectedOnly
      ? browsers.filter(browser => browser.status === 'connected')
      : browsers;
    return findBrowserMatches(candidates, selector, this.routes, exactOnly);
  }

  private defaultBrowserForScope(scope?: { local?: boolean; connector?: string }): {
    selector: string | undefined;
    fromPersisted: boolean;
  } {
    if (this.defaultBrowser) return { selector: this.defaultBrowser, fromPersisted: false };
    const persisted = readDefaultBrowser();
    if (!persisted) return { selector: undefined, fromPersisted: false };
    const target = decodeBrowserTarget(persisted);
    if (scope?.local) {
      return target?.connector
        ? { selector: undefined, fromPersisted: false }
        : { selector: persisted, fromPersisted: true };
    }
    if (scope?.connector) {
      return target?.connector === scope.connector
        ? { selector: persisted, fromPersisted: true }
        : { selector: undefined, fromPersisted: false };
    }
    return { selector: persisted, fromPersisted: true };
  }

  private routeBrowser(browser: BrowserRecord): string {
    const target = this.routes.get(browser.browserId);
    if (!target)
      throw new Error(
        `Missing browser route for "${browser.browserId}". Run \`mearl browser_list\`.`,
      );
    return encodeBrowserTarget(target);
  }

  async pinBrowserTarget(options: UnifiedInvokeOptions = {}): Promise<UnifiedInvokeOptions> {
    const effectiveDefault = this.defaultBrowserForScope(options).selector;
    options = await this.resolveBrowserOptions(options, effectiveDefault);
    const selector = options.browser ?? effectiveDefault;
    const pinnedTarget = decodeBrowserTarget(selector);
    if (pinnedTarget) return { ...options, browser: this.routes.remember(pinnedTarget) };
    const listing = (await this.invoke(
      'browser_list',
      {},
      {
        ...options,
        ...(options.connector || !this.defaultConnector
          ? {}
          : { connector: this.defaultConnector }),
      },
    )) as BrowserListResult;
    const connected = listing.browsers.filter(browser => browser.status === 'connected');
    const matches = selector
      ? this.findBrowsers(connected, selector)
      : connected.filter(browser => browser.browserId === listing.defaultBrowserId);
    const target = matches.length ? matches : selector ? [] : connected;
    if (target.length !== 1)
      throw new Error('Plugin pages require an explicit, connected and unambiguous browser target');
    const pinned = { ...options, browser: target[0]!.browserId };
    delete pinned.connector;
    return pinned;
  }

  private async resolveBrowserOptions(
    options: UnifiedInvokeOptions,
    defaultBrowser?: string,
  ): Promise<UnifiedInvokeOptions> {
    const selector = (options.browser ?? defaultBrowser)?.trim().toLowerCase();
    if (!isShortBrowserId(selector)) return options;
    const cached = this.routes.get(selector);
    if (cached) return { ...options, browser: encodeBrowserTarget(cached) };
    const timeoutSec = options.timeoutSec ?? this.requestTimeoutSec;
    const listing = options.local
      ? await this.listLocalBrowsers(timeoutSec)
      : options.connector
        ? await this.listConnectorBrowsers(options.connector, timeoutSec)
        : await this.listAllBrowsers(timeoutSec);
    const matches = this.findBrowsers(listing.browsers, selector, false, true);
    if (matches.length !== 1) {
      if (matches.length) throw new Error(`Browser ID is ambiguous: ${selector}`);
      throw createTransportError(
        `No browser matches "${selector}". Run \`mearl browser_list\`.`,
        'BROWSER_NOT_FOUND',
      );
    }
    return { ...options, browser: this.routeBrowser(matches[0]!) };
  }

  private async pinPageEvalTarget(
    options: UnifiedInvokeOptions,
    data: Record<string, unknown>,
  ): Promise<PinnedPageEvalOptions> {
    const target = decodeBrowserTarget(options.browser);
    if (target && !options.connector) return options;
    const local = options.local || (!this.serverUrl && !options.connector);
    if (local) {
      const resolved = resolveLocalActionTarget('page_eval', data, {
        browser: options.browser,
      });
      if (resolved?.socketPath) return { ...options, socketPath: resolved.socketPath };
      if (resolved?.browser)
        return { ...options, browser: encodeBrowserTarget({ browser: resolved.browser }) };
    }
    if (options.connector && !options.browser) {
      const timeoutSec = options.timeoutSec ?? this.requestTimeoutSec;
      const connector = await this.resolveConnector(options.connector, timeoutSec);
      const resolved = await this.cloud.request(
        '__resolve_action_target',
        { action: 'page_eval', data },
        timeoutSec,
        undefined,
        cloudConnectorSelector(connector),
      );
      if (!resolved?.browser)
        throw new Error(
          'Cannot pin the connector browser for large page_eval arguments. Pass --browser <global-id>.',
        );
      const pinned = {
        ...options,
        browser: encodeBrowserTarget({
          browser: resolved.browser,
          connector: connector.connectorId,
        }),
      };
      delete pinned.connector;
      return pinned;
    }
    const listing = (await this.invokeRouted('browser_list', {}, options)) as BrowserListResult;
    const connected = listing.browsers.filter(
      browser => browser.status === 'connected' && (!local || browser.transport !== 'provider'),
    );
    const implicitHost = options.local || options.connector || !this.serverUrl;
    const automatic =
      connected.find(browser => browser.browserId === listing.defaultBrowserId) ??
      (implicitHost || connected.length === 1 ? connected[0] : undefined);
    const candidates = options.browser
      ? this.findBrowsers(listing.browsers, options.browser)
      : automatic
        ? [automatic]
        : [];
    if (candidates.length !== 1)
      throw new Error(
        'Large page_eval arguments require a unique connected browser. Pass --browser <global-id>.',
      );
    const browser = candidates[0]!;
    const pinned = { ...options, browser: this.routeBrowser(browser) };
    delete pinned.connector;
    return pinned;
  }

  private async invokeRouted(
    action: string,
    data: Record<string, any> = {},
    options: PinnedPageEvalOptions = {},
  ): Promise<any> {
    validateRequiredActionTabId(action, data);
    const timeoutSec =
      options.timeoutSec ?? resolveActionTimeoutSec(action, data, this.requestTimeoutSec);

    if (options.socketPath)
      return this.invokeLocal(
        action,
        data,
        timeoutSec,
        undefined,
        options.controlSessionId,
        options.socketPath,
      );

    if (action === 'connector_list') return this.listConnectors(timeoutSec);
    if (action === 'browser_list') {
      const discovery = parseBrowserListParams(data);
      if (discovery) {
        const listing = options.connector
          ? await this.listConnectorBrowsers(options.connector, timeoutSec, data)
          : this.applyConfiguredDefault(
              this.results.decorateListing(
                await invokeLocalBrowser('browser_list', data, {
                  timeoutSec,
                  controlSource: 'local',
                }),
                { kind: 'local' },
              ),
            );
        const discoveredProvider = discovery.launchForm
          ? listing.discovery?.launchForm && listing.discovery.provider
          : listing.providerDefinition?.provider.id;
        if (!discoveredProvider || (options.connector && discoveredProvider !== discovery.provider))
          throw new Error('Provider discovery is not supported by this host');
        return listing;
      }
      if (options.local) {
        return this.listLocalBrowsers(timeoutSec);
      }
      const connector = options.connector ?? this.defaultConnector;
      return connector
        ? this.listConnectorBrowsers(connector, timeoutSec)
        : this.listAllBrowsers(timeoutSec);
    }

    if (options.local) {
      return this.invokeExplicitLocal(action, data, options, timeoutSec);
    }

    const opensBrowser =
      action === 'browser_manage' && (data.operation === 'launch' || data.operation === 'attach');
    const resolvedDefault = opensBrowser
      ? { selector: undefined, fromPersisted: false }
      : this.defaultBrowserForScope(
          options.connector ? { connector: options.connector } : undefined,
        );
    const optionTarget = decodeBrowserTarget(options.browser);
    const defaultTarget = options.browser
      ? undefined
      : decodeBrowserTarget(resolvedDefault.selector);
    const target = optionTarget ?? defaultTarget;
    const connector = target?.connector ?? options.connector ?? this.defaultConnector;
    const browser = target
      ? encodeBrowserTarget(target)
      : (options.browser ?? resolvedDefault.selector);

    if (target && !target.connector) {
      if (options.connector) {
        throw new Error('A local browser cannot be used together with --connector.');
      }
      const localBrowser =
        !options.browser && resolvedDefault.fromPersisted && !this.serverUrl ? undefined : browser;
      return this.invokeLocal(action, data, timeoutSec, localBrowser, options.controlSessionId);
    }
    if (connector) {
      const selected =
        target?.connector && !options.connector
          ? { connectorId: target.connector, name: target.connector }
          : await this.resolveConnector(options.connector ?? connector, timeoutSec);
      if (target?.connector && selected.connectorId !== target.connector) {
        throw new Error('The selected browser belongs to a different cloud connector.');
      }
      const remoteDefault = opensBrowser
        ? undefined
        : this.defaultBrowserForScope({ connector: selected.connectorId }).selector;
      const remoteBrowser = target
        ? encodeBrowserTarget(target)
        : (options.browser ?? remoteDefault);
      return this.invokeRemote(
        action,
        data,
        timeoutSec,
        remoteBrowser,
        selected,
        options.controlSessionId,
      );
    }
    if (!this.serverUrl) {
      return this.invokeLocal(
        action,
        data,
        timeoutSec,
        options.browser ?? (opensBrowser ? undefined : this.defaultBrowser),
        options.controlSessionId,
      );
    }

    const selector = options.browser ?? resolvedDefault.selector;
    const instanceOperation =
      action === 'browser_manage' && (data.operation === 'close' || data.operation === 'detach');
    const resolved = await this.resolveUnifiedBrowser(
      selector,
      timeoutSec,
      instanceOperation,
      instanceOperation,
      !options.browser && resolvedDefault.fromPersisted,
    );
    if (resolved) return this.invokeRouted(action, data, { ...options, browser: resolved });

    if (opensBrowser) {
      return this.invokeOpenWithoutControlBrowser(data, timeoutSec);
    }
    throw createTransportError(
      'No connected browser is available. Run `mearl browser_list` to inspect all sources.',
      'NO_CONNECTED_BROWSER',
    );
  }

  private async invokeExplicitLocal(
    action: string,
    data: Record<string, any>,
    options: UnifiedInvokeOptions,
    timeoutSec: number,
  ): Promise<any> {
    const opensBrowser =
      action === 'browser_manage' && (data.operation === 'launch' || data.operation === 'attach');
    const optionTarget = decodeBrowserTarget(options.browser);
    const explicitDefaultTarget = options.browser
      ? undefined
      : decodeBrowserTarget(this.defaultBrowser);
    if (optionTarget?.connector || explicitDefaultTarget?.connector) {
      throw new Error('A remote browser cannot be used together with --local.');
    }
    const browser = options.browser ?? (opensBrowser ? undefined : this.defaultBrowser);
    return this.invokeLocal(action, data, timeoutSec, browser, options.controlSessionId);
  }

  private async invokeOpenWithoutControlBrowser(
    data: Record<string, any>,
    timeoutSec: number,
  ): Promise<any> {
    const local = await this.tryLocalBrowserList(timeoutSec);
    const discoveredConnectors = await this.listConnectors(timeoutSec).then(
      result => result.connectors,
    );
    const localAvailable = local !== null;
    const localConnectorId = localAvailable ? loadLocalConnectorId() : null;
    const connectors = localConnectorId
      ? discoveredConnectors.filter(connector => connector.connectorId !== localConnectorId)
      : discoveredConnectors;
    if (localAvailable && connectors.length === 0) {
      return this.invokeLocal('browser_manage', data, timeoutSec, undefined);
    }
    if (!localAvailable && connectors.length === 1) {
      return this.invokeRemote('browser_manage', data, timeoutSec, undefined, connectors[0]!);
    }
    if (!localAvailable && connectors.length === 0) {
      throw createTransportError(
        'No browser host is available. Install @mearl/native-host locally or connect a cloud connector.',
        'NO_CONNECTED_BROWSER',
      );
    }
    const availableHosts = [
      ...(localAvailable ? ['this machine [--local]'] : []),
      ...connectors.map(connector => `${connector.name} [${connector.connectorId}]`),
    ].join(', ');
    throw new Error(
      'The browser host for browser_manage is ambiguous. ' +
        `Pass --local, --connector <id|name>, or --browser <global-id>. Available: ${availableHosts}`,
    );
  }

  private async selectDefaultBrowser(
    data: Record<string, any>,
    options: UnifiedInvokeOptions,
    timeoutSec: number,
  ): Promise<any> {
    const selector = typeof data.browser === 'string' ? data.browser.trim() : '';
    if (!selector) {
      this.defaultBrowser = undefined;
      this.defaultConnector = undefined;
      clearDefaultBrowser();
      return { selected: null, note: 'Cleared the default browser.' };
    }
    const listing = (await this.invoke(
      'browser_list',
      {},
      {
        timeoutSec,
        ...(options.local ? { local: true } : {}),
        ...(options.connector ? { connector: options.connector } : {}),
      },
    )) as BrowserListResult;
    const matches = this.findBrowsers(listing.browsers, selector);
    if (matches.length > 1) {
      throw new Error(
        `Browser selector "${selector}" is ambiguous. Use an exact global browserId.`,
      );
    }
    const match = matches[0];
    if (!match) {
      throw createTransportError(
        `No connected browser matches "${selector}".`,
        'BROWSER_NOT_FOUND',
      );
    }
    this.defaultBrowser = undefined;
    this.defaultConnector = undefined;
    const routeTarget = this.routes.get(match.browserId);
    writeDefaultBrowser(routeTarget ? encodeBrowserTarget(routeTarget) : match.browserId);
    return { selected: { browserId: match.browserId, name: match.name } };
  }

  private async resolveUnifiedBrowser(
    selector: string | undefined,
    timeoutSec: number,
    includeDisconnected: boolean,
    exactOnly = false,
    isPersistedDefault = false,
  ): Promise<string | undefined> {
    const listing = await this.listAllBrowsers(timeoutSec);
    if (selector) {
      const matches = this.findBrowsers(
        listing.browsers,
        selector,
        !includeDisconnected,
        exactOnly,
      );
      if (matches.length > 1) {
        throw new Error(
          `Browser selector "${selector}" is ambiguous. Use an exact global browserId from browser_list.`,
        );
      }
      if (matches.length === 0) {
        if (isPersistedDefault) {
          throw createTransportError(
            `Default browser "${selector}" is not connected. Start it, pass --browser <global-id>, or run \`mearl browser_manage --browser <global-id> --payload '{"operation":"select"}'\` to change the default.`,
            'BROWSER_NOT_FOUND',
          );
        }
        throw createTransportError(
          `No browser matches "${selector}". Run \`mearl browser_list\`.`,
          'BROWSER_NOT_FOUND',
        );
      }
      return this.routeBrowser(matches[0]!);
    }
    const defaultBrowser = listing.browsers.find(
      browser => browser.browserId === listing.defaultBrowserId,
    );
    if (defaultBrowser) return this.routeBrowser(defaultBrowser);
    const connected = listing.browsers.filter(browser => browser.status === 'connected');
    if (connected.length === 1) return this.routeBrowser(connected[0]!);
    if (connected.length > 1) {
      throw new Error(
        'Multiple browsers are connected and there is no unique default. Pass --browser <global-id>.',
      );
    }
    return undefined;
  }

  async listConnectors(timeoutSec = this.requestTimeoutSec): Promise<CloudConnectorListResult> {
    if (!this.serverUrl) return { count: 0, connectors: [] };
    return this.cloud.request(
      'connector_list',
      {},
      timeoutSec,
      undefined,
      undefined,
    ) as Promise<CloudConnectorListResult>;
  }

  private async resolveConnector(
    selector: string,
    timeoutSec: number,
  ): Promise<CloudConnectorInfo> {
    const connectors = (await this.listConnectors(timeoutSec)).connectors;
    const selection = resolveCloudConnectorSelector(connectors, selector);
    const available = connectors
      .map(connector => `${connector.name} [${connector.connectorId}]`)
      .join(', ');
    if (selection.status === 'ambiguous') {
      throw new Error(
        `Cloud connector selector "${selector}" is ambiguous. Use an exact connectorId. Available: ${available}`,
      );
    }
    if (selection.status !== 'matched') {
      throw new Error(`No cloud connector matches "${selector}". Available: ${available}`);
    }
    return selection.connector;
  }

  private async listLocalBrowsers(timeoutSec: number): Promise<BrowserListResult> {
    const result = await invokeLocalBrowser(
      'browser_list',
      {},
      { timeoutSec, controlSource: 'local' },
    );
    return this.applyConfiguredDefault(this.results.decorateListing(result, { kind: 'local' }), {
      local: true,
    });
  }

  private async tryLocalBrowserList(timeoutSec: number): Promise<any | null> {
    try {
      return await invokeLocalBrowser('browser_list', {}, { timeoutSec, controlSource: 'local' });
    } catch {
      return null;
    }
  }

  private applyConfiguredDefault(
    listing: BrowserListResult,
    scope?: { local?: boolean; connector?: string },
  ): BrowserListResult {
    const configured = this.defaultBrowserForScope(scope).selector;
    if (!configured) return listing;
    const matches = this.findBrowsers(listing.browsers, configured);
    return {
      ...listing,
      defaultBrowserId: matches.length === 1 ? matches[0]!.browserId : null,
    };
  }

  private async listConnectorBrowsers(
    selector: string,
    timeoutSec: number,
    data: Record<string, any> = {},
  ): Promise<BrowserListResult> {
    const connector = await this.resolveConnector(selector, timeoutSec);
    const result = await this.cloud.request(
      'browser_list',
      data,
      timeoutSec,
      undefined,
      cloudConnectorSelector(connector),
    );
    return this.applyConfiguredDefault(this.results.decorateConnectorListing(result, connector), {
      connector: connector.connectorId,
    });
  }

  private async listSessions(options: UnifiedInvokeOptions): Promise<{
    sessions: ControlSessionInfo[];
    warnings?: string[];
  }> {
    const timeoutSec = options.timeoutSec ?? this.requestTimeoutSec;
    const target = decodeBrowserTarget(options.browser);
    if (options.local && (target?.connector || options.connector))
      throw new Error('Use either --local or a remote connector');
    if (target && !target.connector && options.connector)
      throw new Error('A local browser cannot be used together with --connector.');
    const browser = options.browser;
    const connector = target?.connector ?? options.connector;
    if (connector) {
      const selected =
        target?.connector && !options.connector
          ? { connectorId: target.connector, name: target.connector }
          : await this.resolveConnector(options.connector ?? connector, timeoutSec);
      if (target?.connector && target.connector !== selected.connectorId)
        throw new Error('The selected browser belongs to a different cloud connector.');
      return this.invokeRemote('session_list', {}, timeoutSec, browser, selected);
    }
    if (options.local || target || !this.serverUrl)
      return this.invokeLocal('session_list', {}, timeoutSec, browser);
    if (options.browser) {
      const browser = await this.resolveUnifiedBrowser(options.browser, timeoutSec, true);
      if (!browser) {
        throw createTransportError(
          'No browser matches the session list filter',
          'BROWSER_NOT_FOUND',
        );
      }
      return this.listSessions({ ...options, browser });
    }

    const local = this.invokeLocal('session_list', {}, timeoutSec, undefined);
    const remote = this.listConnectors(timeoutSec);
    const [localResult, connectors] = await Promise.allSettled([local, remote]);
    const localConnectorId =
      localResult.status === 'fulfilled' && !process.env.MEARL_SOCKET_PATH
        ? loadLocalConnectorId()
        : null;
    const sources =
      connectors.status === 'fulfilled'
        ? connectors.value.connectors.filter(item => item.connectorId !== localConnectorId)
        : [];
    const results = [
      localResult,
      ...(await Promise.allSettled(
        sources.map(item => this.invokeRemote('session_list', {}, timeoutSec, undefined, item)),
      )),
    ];
    const warnings = connectors.status === 'rejected' ? [errorMessage(connectors.reason)] : [];
    const sessions = results.flatMap((result, index) => {
      const name = index ? sources[index - 1]!.name : 'this machine';
      if (result.status === 'rejected') {
        warnings.push(`${name}: ${errorMessage(result.reason)}`);
        return [];
      }
      for (const warning of result.value.warnings ?? []) warnings.push(`${name}: ${warning}`);
      return result.value.sessions as ControlSessionInfo[];
    });
    return { sessions, ...(warnings.length ? { warnings } : {}) };
  }

  private async listAllBrowsers(timeoutSec: number): Promise<BrowserListResult> {
    const warnings: string[] = [];
    const localPromise = this.tryLocalBrowserList(timeoutSec);
    let connectors: CloudConnectorInfo[] = [];
    if (this.serverUrl) {
      try {
        connectors = (await this.listConnectors(timeoutSec)).connectors;
      } catch (error) {
        warnings.push(`cloud-server: ${errorMessage(error)}`);
      }
    }
    const localResult = await localPromise;
    if (!localResult) warnings.push('this machine: local browser runtime is unavailable');

    const localConnectorId = localResult ? loadLocalConnectorId() : null;
    const remoteConnectors = localConnectorId
      ? connectors.filter(connector => connector.connectorId !== localConnectorId)
      : connectors;
    const settled = await Promise.allSettled(
      remoteConnectors.map(async connector => ({
        connector,
        listing: await this.cloud.request(
          'browser_list',
          {},
          timeoutSec,
          undefined,
          cloudConnectorSelector(connector),
        ),
      })),
    );
    const remoteListings: RemoteBrowserListing[] = [];
    for (let index = 0; index < settled.length; index += 1) {
      const result = settled[index]!;
      const connector = remoteConnectors[index]!;
      if (result.status === 'fulfilled') remoteListings.push(result.value);
      else warnings.push(`${connector.name}: ${errorMessage(result.reason)}`);
    }

    const listings: BrowserListResult[] = [];
    if (localResult) listings.push(this.results.decorateListing(localResult, { kind: 'local' }));
    for (const { connector, listing } of remoteListings) {
      listings.push(this.results.decorateConnectorListing(listing, connector));
    }
    for (const listing of listings) warnings.push(...(listing.warnings ?? []));
    const browsers = listings.flatMap(listing => listing.browsers);
    const providers = listings.flatMap(listing => listing.providers ?? []);
    const defaults = listings
      .map(listing => listing.defaultBrowserId)
      .filter((browserId): browserId is string => typeof browserId === 'string');
    let defaultBrowserId: string | null = null;
    if (
      this.defaultBrowser &&
      browsers.some(browser => browser.browserId === this.defaultBrowser)
    ) {
      defaultBrowserId = this.defaultBrowser;
    } else if (defaults.length === 1) {
      defaultBrowserId = defaults[0]!;
    }
    return this.applyConfiguredDefault({
      defaultBrowserId,
      browsers,
      ...(providers.length ? { providers } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    });
  }

  private async invokeLocal(
    action: string,
    data: Record<string, any>,
    timeoutSec: number,
    browser: string | undefined,
    controlSessionId?: string,
    socketPath?: string,
  ): Promise<any> {
    const result = await invokeLocalBrowser(action, data, {
      timeoutSec,
      ...(this.requestDeadline === undefined ? {} : { deadline: this.requestDeadline }),
      ...(browser ? { browser } : {}),
      ...(socketPath ? { socketPath } : {}),
      controlSource: 'local',
      ...(controlSessionId ? { controlSessionId } : {}),
    });
    return this.results.decorateActionResult(action, result, { kind: 'local' });
  }

  private async invokeRemote(
    action: string,
    data: Record<string, any>,
    timeoutSec: number,
    browser: string | undefined,
    connector: Pick<CloudConnectorInfo, 'connectorId' | 'name' | 'pinnedBrowserTargets'>,
    controlSessionId?: string,
  ): Promise<any> {
    const result = await this.cloud.request(
      action,
      data,
      timeoutSec,
      browser,
      cloudConnectorSelector(connector),
      controlSessionId,
    );
    return this.results.decorateActionResult(action, result, {
      kind: 'remote',
      connectorId: connector.connectorId,
      connectorName: connector.name,
    });
  }

  private async resolveControlSession(
    id: string,
    options: UnifiedInvokeOptions,
  ): Promise<ControlSessionTarget> {
    if (!/^s_[A-Za-z0-9_-]{8}$/.test(id))
      throw new Error('Invalid session id; reuse session.sessionId from the first response');
    const cached = this.controlSessions.get(id);
    const target = decodeBrowserTarget(options.browser);
    if (options.local && (target?.connector || options.connector))
      throw new Error('Use either --local or a remote connector');
    if (target && !target.connector && options.connector)
      throw new Error('A local browser cannot be used together with --connector.');
    const connector = options.connector ?? target?.connector;
    const cachedTarget = decodeBrowserTarget(cached?.browser);
    if (
      cachedTarget &&
      cached &&
      (!options.connector || options.connector === cachedTarget.connector) &&
      (!options.local || !cachedTarget.connector) &&
      (!target ||
        (target.connector === cachedTarget.connector && target.browser === cachedTarget.browser))
    )
      return cached;
    const timeoutSec = options.timeoutSec ?? 15;
    const localLookup = connector
      ? Promise.resolve({ session: null })
      : this.invokeLocal('__control_session_resolve', { sessionId: id }, timeoutSec, undefined);
    const discover = async () => {
      const selected = options.connector
        ? await this.resolveConnector(options.connector, timeoutSec)
        : target?.connector
          ? { connectorId: target.connector, name: target.connector }
          : undefined;
      if (selected && target?.connector && selected.connectorId !== target.connector)
        throw new Error('The selected browser belongs to a different cloud connector.');
      const sources = selected ? [selected] : (await this.listConnectors(timeoutSec)).connectors;
      return Promise.allSettled(
        sources.map(connector =>
          this.invokeRemote(
            '__control_session_resolve',
            { sessionId: id },
            timeoutSec,
            target?.connector ? encodeBrowserTarget(target) : undefined,
            connector,
          ),
        ),
      );
    };
    const queryRemote = this.serverUrl && !options.local && (!target || connector);
    const [local, remote] = await Promise.allSettled([
      localLookup,
      queryRemote ? discover() : Promise.resolve([]),
    ]);
    const localSession = local.status === 'fulfilled' ? local.value?.session : undefined;
    const localTarget = decodeBrowserTarget(localSession?.browserId);
    const localConnectorId = localSession?.sessionId === id ? loadLocalConnectorId() : null;
    const results = [local, ...(remote.status === 'fulfilled' ? remote.value : [remote])].filter(
      result => {
        if (result === local || result.status === 'rejected') return true;
        const session = result.value?.session;
        const target = decodeBrowserTarget(session?.browserId);
        // The same host can be reached over both its local socket and its cloud connector.
        return !(
          localConnectorId &&
          target?.connector === localConnectorId &&
          target.browser === localTarget?.browser &&
          session?.sessionId === id &&
          session.transport === localSession.transport
        );
      },
    );
    const sessions = results.flatMap(result =>
      result.status === 'fulfilled' && result.value?.session?.sessionId === id
        ? [result.value.session]
        : [],
    );
    const ambiguous = results.some(
      result =>
        result.status === 'rejected' &&
        errorMessage(result.reason).startsWith('CONTROL_SESSION_AMBIGUOUS'),
    );
    if (sessions.length > 1 || ambiguous) {
      this.controlSessions.delete(id);
      throw new Error('CONTROL_SESSION_AMBIGUOUS: multiple hosts own this id');
    }
    const session = sessions[0];
    if (!session) {
      const errors = results.flatMap(result =>
        result.status === 'rejected' ? [errorMessage(result.reason)] : [],
      );
      throw new Error(
        `CONTROL_SESSION_NOT_FOUND: ${id}${errors.length ? ` (${errors.join('; ')})` : ''}`,
      );
    }
    const resolved = { browser: session.browserId, id, transport: session.transport };
    this.controlSessions.set(id, resolved);
    return resolved;
  }
}

let defaultBrowser: string | undefined;
let defaultConnector: string | undefined;

export async function invoke(
  action: string,
  data: Record<string, any> = {},
  options: UnifiedInvokeOptions = {},
): Promise<any> {
  const serverUrl = process.env.MEARL_SERVER_URL ?? loadCloudServerConfig()?.server;
  const client = new UnifiedClient({
    ...(serverUrl ? { serverUrl } : {}),
    defaultBrowser,
    defaultConnector,
  });
  try {
    const result = await client.invoke(action, data, options);
    if (action === 'browser_manage' && data?.operation === 'select') {
      defaultBrowser = undefined;
      defaultConnector = undefined;
    }
    return result;
  } finally {
    client.disconnect();
  }
}

export async function invokePlugin(
  name: string,
  invocation: PluginInvocation,
  options: PluginInvokeOptions = {},
): Promise<unknown> {
  const serverUrl = process.env.MEARL_SERVER_URL ?? loadCloudServerConfig()?.server;
  const client = new UnifiedClient({
    ...(serverUrl ? { serverUrl } : {}),
    defaultBrowser,
    defaultConnector,
  });
  try {
    return await client.invokePlugin(name, invocation, options);
  } finally {
    client.disconnect();
  }
}

export function listCloudConnectors(): Promise<CloudConnectorListResult> {
  return invoke('connector_list', {}) as Promise<CloudConnectorListResult>;
}

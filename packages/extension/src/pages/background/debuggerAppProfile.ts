import {
  assertAppProfilePageRuntimeSupported,
  assertDeviceShellSupported,
} from '../../shared/chromiumVersion';
import { installAppProfileDocumentEnvironment } from '@mearl/app-profiles';
import {
  buildEnableDeviceEnvironmentCommands,
  getDeviceSideBarWidth,
  type InjectedAppProfileConfig,
  type SafeAreaInsets,
  preparePausedDebuggerTarget,
  createRootWebViewNavigation,
  type WebViewFrameTree,
  type WebViewFrameEvent,
} from '@mearl/browser-core';
import { buildAppProfileRuntimeProgram } from './appProfileRuntimeSource';
import { acquireDebuggerLease } from './debuggerSessionManager';
import { getEmulationConfigForTab } from './deviceEmulationState';
import {
  inheritsDeviceViewport,
  getDeviceShellBootstrapHeaderForTab,
  getDeviceShellForTab,
  type DeviceShellEmulationConfig,
} from './deviceShellRules';
import { getAppProfileBootstrapHeaderForTab, getAppProfileForTab } from './utils/appProfileRules';
import { registerRequestCollectionWebView } from './backgroundRequestCollector';
import { type TabState, tabStates, ensureTabState, withDebuggerSession } from './debuggerTabState';
import { buildFetchPatterns, configureWebViewFetch } from './debuggerFetch';
import {
  type EmulationConfig,
  sendEmulationCommands,
  buildTabEmulationCommands,
  safeAreaInsetsParams,
  assertHostEnvironment,
  ensureDeviceShellParentEnvironment,
} from './debuggerEmulation';

export let refreshAppProfileNavigation:
  | ((
      tabId: number,
      beforeApply?: () => Promise<void>,
    ) => Promise<InjectedAppProfileConfig | undefined>)
  | undefined;
export function setAppProfileNavigationRefresh(
  handler: NonNullable<typeof refreshAppProfileNavigation>,
): void {
  refreshAppProfileNavigation = handler;
}

export function updateAppProfileMainFrame(
  tabId: number,
  frame: { id?: string; parentId?: string },
): void {
  const state = tabStates.get(tabId);
  if (state && frame.id && !frame.parentId) {
    state.appProfileMainFrameId = frame.id;
    state.appProfileDefinitionRefreshPending = false;
  }
}

export function handleRootWebViewFrameEvent(
  tabId: number,
  method: string,
  params: WebViewFrameEvent,
): string | undefined {
  return tabStates.get(tabId)?.rootWebViewNavigation?.handleFrameEvent(method, params);
}

export function allowLocalRootWebViewReload(
  tabId: number,
  frameId: string,
  url: string,
): (() => void) | undefined {
  return tabStates.get(tabId)?.rootWebViewNavigation?.allowLocalReload(frameId, url);
}

async function initializeRootWebViewNavigationForTab(
  tabId: number,
  state: TabState,
): Promise<void> {
  state.rootWebViewNavigation ??= createRootWebViewNavigation({
    keepSameOriginNavigation: true,
    client: {
      sendCommand: (method, payload) => chrome.debugger.sendCommand({ tabId }, method, payload),
    },
    shellHeaders: async forDocument => {
      const deviceHeader = await getDeviceShellBootstrapHeaderForTab(tabId, forDocument);
      if (!deviceHeader) return undefined;
      const appHeader = await getAppProfileBootstrapHeaderForTab(tabId);
      return appHeader ? [deviceHeader, appHeader] : [deviceHeader];
    },
    preserveOrigin: async (current, destination) => {
      const proxy = (await getAppProfileForTab(tabId))?.layerUrlProxy;
      return Boolean(
        proxy &&
        current.hostname.startsWith(proxy.sourceHostPrefix) &&
        proxy.targetHostSuffixes.some(
          host => destination.hostname === host || destination.hostname.endsWith(`.${host}`),
        ),
      );
    },
  });
  const tree = (await chrome.debugger.sendCommand({ tabId }, 'Page.getFrameTree')) as {
    frameTree?: WebViewFrameTree;
  };
  if (tree?.frameTree) {
    state.appProfileMainFrameId = tree.frameTree.frame.id;
    state.rootWebViewNavigation.initialize(tree.frameTree);
  }
}

async function buildAppProfileDocumentBootstrapScript(
  config: InjectedAppProfileConfig,
): Promise<string> {
  const runtime = await buildAppProfileRuntimeProgram('config', config);
  const serializedConfig = JSON.stringify(config).replace(/[\u2028\u2029]/g, character =>
    character === '\u2028' ? '\\u2028' : '\\u2029',
  );
  return `;(() => {
    const config = ${serializedConfig};
    ${runtime.registration}
    if (window === window.top) {
      (${installAppProfileDocumentEnvironment.toString()})(config, {globals:"always",safeAreaVariables:true});
    } else {
      ${runtime.call};
    }
  })();`;
}

async function buildAppProfileChildTargetBootstrapScript(
  config: InjectedAppProfileConfig,
  emulation: DeviceShellEmulationConfig,
  preserveChildViewport = false,
): Promise<string> {
  return `${buildDeviceShellChildTargetBootstrapScript(emulation, preserveChildViewport)}${await buildAppProfileDocumentBootstrapScript(config)}`;
}

function buildDeviceShellChildTargetBootstrapScript(
  emulation: DeviceShellEmulationConfig,
  preserveChildViewport = false,
): string {
  const fixedViewport = 'width' in emulation ? emulation : null;
  const deviceEnvironment = {
    devicePixelRatio: preserveChildViewport ? null : (fixedViewport?.deviceScaleFactor ?? null),
    screenWidth: preserveChildViewport ? null : (fixedViewport?.width ?? null),
    screenHeight: preserveChildViewport ? null : (fixedViewport?.height ?? null),
    safeAreaInsets: emulation.safeAreaInsets,
  };
  const installDeviceEnvironment = (environment: typeof deviceEnvironment) => {
    const define = (target: object, key: string, value: number) => {
      try {
        Object.defineProperty(target, key, { configurable: true, get: () => value });
      } catch {
        // 浏览器已提供不可配置的原生值时保留原值
      }
    };
    if (environment.devicePixelRatio !== null) {
      define(window, 'devicePixelRatio', environment.devicePixelRatio);
    }
    if (environment.screenWidth !== null && environment.screenHeight !== null) {
      define(screen, 'width', environment.screenWidth);
      define(screen, 'availWidth', environment.screenWidth);
      define(screen, 'height', environment.screenHeight);
      define(screen, 'availHeight', environment.screenHeight);
    }
    const applySafeArea = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.style.setProperty('--safe-area-inset-top', `${environment.safeAreaInsets.top}px`);
      root.style.setProperty('--safe-area-inset-right', `${environment.safeAreaInsets.right}px`);
      root.style.setProperty('--safe-area-inset-bottom', `${environment.safeAreaInsets.bottom}px`);
      root.style.setProperty('--safe-area-inset-left', `${environment.safeAreaInsets.left}px`);
      return true;
    };
    if (!applySafeArea()) {
      const observer = new MutationObserver(() => {
        if (applySafeArea()) observer.disconnect();
      });
      observer.observe(document, { childList: true });
    }
  };
  return `;(${installDeviceEnvironment.toString()})(${JSON.stringify(deviceEnvironment)});`;
}

/** 新文档脚本依赖 Page 域，模拟期间持有域引用，避免短期页面操作结束后禁用它。 */
async function retainAppProfilePageDomain(tabId: number): Promise<void> {
  const state = ensureTabState(tabId);
  if (!state.appProfilePageLease) {
    const includeGeneric = state.interceptGenericRequests;
    const pending = acquireDebuggerLease(tabId, {
      consumer: 'app-profile-page',
      domains: ['Page', 'Fetch'],
      domainParams: { Fetch: { patterns: buildFetchPatterns(includeGeneric) } },
      onInvalidated: () => {
        if (state.appProfilePageLease !== pending) return;
        state.appProfilePageLease = undefined;
        state.appProfileDocumentBootstrap = undefined;
        state.appProfileMainFrameId = undefined;
        state.appProfileUserAgent = undefined;
        state.rootWebViewNavigation?.dispose();
        state.rootWebViewNavigation = undefined;
        if (!state.modificationActive) state.appliedGenericFetchPatterns = undefined;
      },
    });
    state.appProfilePageLease = pending;
    void pending.then(
      () => {
        if (
          state.appProfilePageLease === pending &&
          state.appliedGenericFetchPatterns === undefined
        ) {
          state.appliedGenericFetchPatterns = includeGeneric;
        }
      },
      () => {
        if (state.appProfilePageLease === pending) state.appProfilePageLease = undefined;
      },
    );
  }
  await state.appProfilePageLease;
}

/**
 * CDP 的 new-document 脚本早于业务 JS。顶层只预置无副作用的容器环境，等待标准
 * document_start 链路创建根容器；业务 WebView 则直接安装完整运行时，确保桥和判端同步就位。
 */
export async function enableAppProfileDocumentBootstrapForTab(
  tabId: number,
  config: InjectedAppProfileConfig,
): Promise<void> {
  if (config.pageRuntime) assertAppProfilePageRuntimeSupported();
  const state = ensureTabState(tabId);
  const configKey = JSON.stringify(config);
  const source = await buildAppProfileDocumentBootstrapScript(config);
  await withDebuggerSession(tabId, 'app-profile-document-bootstrap', async () => {
    await retainAppProfilePageDomain(tabId);
    if (!state.appProfileMainFrameId) {
      const tree = (await chrome.debugger.sendCommand({ tabId }, 'Page.getFrameTree')) as {
        frameTree?: { frame?: { id?: string } };
      };
      state.appProfileMainFrameId = tree.frameTree?.frame?.id;
    }
    // Service Worker 的合成/缓存响应不经过 DNR，模拟配置和嵌入响应头必须走网络链路。
    await chrome.debugger.sendCommand({ tabId }, 'Network.setBypassServiceWorker', {
      bypass: true,
    });
    if (state.appProfileDocumentBootstrap?.configKey === configKey) return;

    const previous = state.appProfileDocumentBootstrap;
    if (previous?.identifier) {
      await chrome.debugger
        .sendCommand({ tabId }, 'Page.removeScriptToEvaluateOnNewDocument', {
          identifier: previous.identifier,
        })
        .catch(() => {});
    }
    state.appProfileDocumentBootstrap = undefined;

    const result = (await chrome.debugger.sendCommand(
      { tabId },
      'Page.addScriptToEvaluateOnNewDocument',
      { source },
    )) as { identifier?: string };
    if (!result?.identifier) {
      throw new Error('Chrome did not return an app profile bootstrap script identifier');
    }
    try {
      if (config.pageRuntime || previous?.needsChildRuntime) {
        const autoAttach = Boolean(config.pageRuntime || state.appProfileChildTargetEnvironment);
        await chrome.debugger.sendCommand({ tabId }, 'Target.setAutoAttach', {
          autoAttach,
          waitForDebuggerOnStart: autoAttach,
          flatten: true,
          ...(autoAttach ? { filter: [{ type: 'iframe' }, { exclude: true }] } : {}),
        });
      }
    } catch (error) {
      await chrome.debugger
        .sendCommand({ tabId }, 'Page.removeScriptToEvaluateOnNewDocument', {
          identifier: result.identifier,
        })
        .catch(() => {});
      throw error;
    }
    state.appProfileDocumentBootstrap = {
      identifier: result.identifier,
      configKey,
      ...(config.pageRuntime ? { needsChildRuntime: true } : {}),
    };
    state.appProfileUserAgent = config.userAgent;
  }).catch(async error => {
    if (!state.appProfileDocumentBootstrap) {
      await chrome.debugger
        .sendCommand({ tabId }, 'Network.setBypassServiceWorker', {
          bypass: Boolean(state.appProfileChildTargetEnvironment),
        })
        .catch(() => {});
      const pageLease = state.appProfilePageLease;
      state.appProfilePageLease = undefined;
      if (!state.modificationActive) state.appliedGenericFetchPatterns = undefined;
      await pageLease?.then(lease => lease.release()).catch(() => {});
    }
    throw error;
  });
}

/** 停止后续文档的 App 桥注入；设备外壳独立管理业务 WebView 的自动附加策略。 */
export async function disableAppProfileDocumentBootstrapForTab(tabId: number): Promise<void> {
  const state = ensureTabState(tabId);
  const current = state?.appProfileDocumentBootstrap;
  const pageLease = state.appProfileChildTargetEnvironment ? undefined : state.appProfilePageLease;
  if (pageLease) {
    state.appProfilePageLease = undefined;
    if (!state.modificationActive) state.appliedGenericFetchPatterns = undefined;
  }

  await withDebuggerSession(tabId, 'app-profile-document-bootstrap', async () => {
    state.appProfileDocumentBootstrap = undefined;
    state.appProfileUserAgent = undefined;
    if (current?.needsChildRuntime && !state.appProfileChildTargetEnvironment) {
      await chrome.debugger.sendCommand({ tabId }, 'Target.setAutoAttach', {
        autoAttach: false,
        waitForDebuggerOnStart: false,
        flatten: true,
      });
    }
    await chrome.debugger.sendCommand({ tabId }, 'Network.setBypassServiceWorker', {
      bypass: Boolean(state.appProfileChildTargetEnvironment),
    });
    if (current) {
      await chrome.debugger
        .sendCommand({ tabId }, 'Page.removeScriptToEvaluateOnNewDocument', {
          identifier: current.identifier,
        })
        .catch(() => {});
    }
    await pageLease?.then(lease => lease.release());
  });
}

/**
 * 为业务 WebView 注册设备环境。UA 字符串使用 App profile；iOS WebView 不提供 Chromium
 * UA Client Hints，因此该次覆盖不携带 metadata，避免 Chrome 按桌面 Chrome 重新解释设备指标。
 */
export async function prepareAppProfileWebViewEnvironmentForTab(
  tabId: number,
  config: InjectedAppProfileConfig,
  persistedDeviceConfig?: EmulationConfig,
): Promise<void> {
  const deviceConfig = persistedDeviceConfig ?? getEmulationConfigForTab(tabId);
  if (!deviceConfig) {
    await clearDeviceShellWebViewEnvironmentForTab(tabId);
    return;
  }

  await prepareDeviceShellWebViewEnvironmentForTab(tabId, deviceConfig, config);
}

function resolveDeviceShellChildEnvironment(
  deviceConfig: DeviceShellEmulationConfig,
  appProfile?: InjectedAppProfileConfig,
): {
  appProfile?: InjectedAppProfileConfig;
  safeAreaInsets: SafeAreaInsets;
} {
  const presetName = 'presetName' in deviceConfig ? deviceConfig.presetName : undefined;
  const sideRail = getDeviceSideBarWidth(presetName, deviceConfig.orientation) > 0;
  const shellInsets = sideRail
    ? deviceConfig.safeAreaInsets
    : (appProfile?.safeAreaInsets ?? deviceConfig.safeAreaInsets);
  const safeAreaInsets = sideRail ? { ...shellInsets, right: 0 } : shellInsets;
  return {
    ...(appProfile && {
      appProfile: sideRail ? { ...appProfile, statusBarHeight: 0, safeAreaInsets } : appProfile,
    }),
    safeAreaInsets,
  };
}

export async function prepareDeviceShellWebViewEnvironmentForTab(
  tabId: number,
  deviceConfig: DeviceShellEmulationConfig,
  appProfile?: InjectedAppProfileConfig,
  options: { splitScreen?: boolean } = {},
): Promise<void> {
  assertDeviceShellSupported();
  await assertHostEnvironment(tabId);
  const { appProfile: childAppProfile, safeAreaInsets: insets } =
    resolveDeviceShellChildEnvironment(deviceConfig, appProfile);
  const preserveViewport = inheritsDeviceViewport(deviceConfig);
  const preserveChildViewport =
    preserveViewport || (options.splitScreen === true && deviceConfig.orientation === 'landscape');

  const state = ensureTabState(tabId);
  const webViewConfig: DeviceShellEmulationConfig = {
    ...deviceConfig,
    userAgent: appProfile?.userAgent ?? deviceConfig.userAgent,
    safeAreaInsets: insets,
  };
  const configKey = JSON.stringify([childAppProfile ?? null, webViewConfig, preserveChildViewport]);
  if (
    state.appProfileChildTargetEnvironment?.configKey === configKey &&
    state.appProfileChildTargetEnvironment.ready
  ) {
    return;
  }

  const source = childAppProfile
    ? await buildAppProfileChildTargetBootstrapScript(
        childAppProfile,
        webViewConfig,
        preserveChildViewport,
      )
    : buildDeviceShellChildTargetBootstrapScript(webViewConfig, preserveChildViewport);
  const environment = {
    configKey,
    ready: false,
    source,
    userAgent: appProfile?.userAgent ?? deviceConfig.userAgent,
    platform: deviceConfig.platform,
    safeAreaInsets: insets,
    emulationConfig: webViewConfig,
    preserveChildViewport,
  };
  state.appProfileChildTargetEnvironment = environment;
  await withDebuggerSession(tabId, 'device-shell-webview-environment', async () => {
    await retainAppProfilePageDomain(tabId);
    await initializeRootWebViewNavigationForTab(tabId, state);
    await chrome.debugger.sendCommand({ tabId }, 'Network.setBypassServiceWorker', {
      bypass: true,
    });
    await chrome.debugger.sendCommand({ tabId }, 'Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
      filter: [{ type: 'iframe' }, { exclude: true }],
    });
    const commands = (
      preserveViewport
        ? buildEnableDeviceEnvironmentCommands(webViewConfig)
        : await buildTabEmulationCommands(tabId, webViewConfig as EmulationConfig)
    ).map(command =>
      command.method === 'Emulation.setUserAgentOverride'
        ? {
            ...command,
            params: {
              userAgent: appProfile?.userAgent ?? deviceConfig.userAgent,
              platform: deviceConfig.platform,
            },
          }
        : command,
    );
    await ensureDeviceShellParentEnvironment(
      tabId,
      commands,
      webViewConfig,
      appProfile?.userAgent ?? deviceConfig.userAgent,
    );
    if (state.appProfileChildTargetEnvironment === environment) environment.ready = true;
  }).catch(async error => {
    if (state.appProfileChildTargetEnvironment === environment) {
      state.appProfileChildTargetEnvironment = undefined;
      await chrome.debugger
        .sendCommand({ tabId }, 'Network.setBypassServiceWorker', {
          bypass: Boolean(state.appProfileDocumentBootstrap),
        })
        .catch(() => {});
      if (!state.appProfileDocumentBootstrap) {
        const lease = state.appProfilePageLease;
        state.appProfilePageLease = undefined;
        if (!state.modificationActive) state.appliedGenericFetchPatterns = undefined;
        state.rootWebViewNavigation?.dispose();
        state.rootWebViewNavigation = undefined;
        await lease?.then(current => current.release()).catch(() => {});
      }
    }
    throw error;
  });
}

export async function clearDeviceShellWebViewEnvironmentForTab(tabId: number): Promise<void> {
  const state = ensureTabState(tabId);
  state.appProfileChildTargetEnvironment = undefined;
  state.hostEnvironment = undefined;
  state.rootWebViewNavigation?.dispose();
  state.rootWebViewNavigation = undefined;
  const scripts = state.childDeviceScripts;
  state.childDeviceScripts = undefined;
  await withDebuggerSession(tabId, 'device-shell-webview-environment', async () => {
    await Promise.all(
      Array.from(scripts ?? [], ([sessionId, identifier]) => {
        const target = { tabId, sessionId };
        return chrome.debugger
          .sendCommand(target, 'Page.removeScriptToEvaluateOnNewDocument', { identifier })
          .catch(() => {});
      }),
    );
    await chrome.debugger.sendCommand({ tabId }, 'Network.setBypassServiceWorker', {
      bypass: Boolean(state.appProfileDocumentBootstrap),
    });
    await chrome.debugger
      .sendCommand({ tabId }, 'Target.setAutoAttach', {
        autoAttach: Boolean(state.appProfileDocumentBootstrap?.needsChildRuntime),
        waitForDebuggerOnStart: Boolean(state.appProfileDocumentBootstrap?.needsChildRuntime),
        flatten: true,
        ...(state.appProfileDocumentBootstrap?.needsChildRuntime
          ? { filter: [{ type: 'iframe' }, { exclude: true }] }
          : {}),
      })
      .catch(() => {});
    if (!state.appProfileDocumentBootstrap) {
      const lease = state.appProfilePageLease;
      state.appProfilePageLease = undefined;
      if (!state.modificationActive) state.appliedGenericFetchPatterns = undefined;
      await lease?.then(current => current.release()).catch(() => {});
    }
  });
}

async function registerChildDeviceScript(
  state: TabState,
  target: chrome.debugger.Debuggee & { sessionId: string },
  source: string,
): Promise<void> {
  const scripts = (state.childDeviceScripts ??= new Map());
  const previous = scripts.get(target.sessionId);
  const { identifier } = (await chrome.debugger.sendCommand(
    target,
    'Page.addScriptToEvaluateOnNewDocument',
    {
      source,
    },
  )) as { identifier?: string };
  if (!identifier) return;
  scripts.set(target.sessionId, identifier);
  if (previous) {
    await chrome.debugger.sendCommand(target, 'Page.removeScriptToEvaluateOnNewDocument', {
      identifier: previous,
    });
  }
}

export function forgetChildDeviceSession(tabId: number, sessionId: string): void {
  const state = tabStates.get(tabId);
  if (!state) return;
  state.childDeviceScripts?.delete(sessionId);
  if (state.rootWebViewSessionId === sessionId) state.rootWebViewSessionId = undefined;
  for (const key of state.requestStates.keys()) {
    if (key.startsWith(`${sessionId}:`)) state.requestStates.delete(key);
  }
}

export async function refreshChildDeviceScripts(tabId: number): Promise<void> {
  const state = tabStates.get(tabId);
  const environment = state?.appProfileChildTargetEnvironment;
  if (!state || !environment) return;
  await Promise.all(
    Array.from(state.childDeviceScripts?.keys() ?? [], async sessionId => {
      const target = { tabId, sessionId };
      await chrome.debugger.sendCommand(target, 'Network.setUserAgentOverride', {
        userAgent: environment.userAgent,
        platform: environment.platform,
      });
      await chrome.debugger
        .sendCommand(
          target,
          'Emulation.setSafeAreaInsetsOverride',
          safeAreaInsetsParams(environment.safeAreaInsets),
        )
        .catch(() => {});
      await registerChildDeviceScript(state, target, environment.source);
    }),
  );
}

/**
 * 业务 WebView 的 OOPIF 有独立 CDP target。自动附加会先暂停 iframe target，并通过
 * frame 元数据区分容器创建的 root/layer，不依赖尚未建立的脚本上下文。业务 target 在首行脚本前补齐设备环境；
 * 普通 iframe 仅注册动态运行时，由 document_start 配置安装桥，不接管导航与视口。
 */
export async function handleAppProfileChildTargetEvent(
  tabId: number,
  method: string,
  params: any,
  persistedConfig?: InjectedAppProfileConfig,
  persistedDeviceConfig?: DeviceShellEmulationConfig,
  splitScreen = false,
): Promise<void> {
  if (method !== 'Target.attachedToTarget') return;
  const sessionId = params?.sessionId;
  if (typeof sessionId !== 'string') return;

  const target = { tabId, sessionId };
  const registerPageRuntime = async (signal: AbortSignal) => {
    const config = persistedConfig ?? (await getAppProfileForTab(tabId));
    signal.throwIfAborted();
    if (!config?.pageRuntime) return;
    const { registration } = await buildAppProfileRuntimeProgram('config', config);
    signal.throwIfAborted();
    await chrome.debugger.sendCommand(target, 'Page.addScriptToEvaluateOnNewDocument', {
      source: registration,
    });
    signal.throwIfAborted();
    return registration;
  };
  try {
    const source = await preparePausedDebuggerTarget(
      async signal => {
        if (String(params?.targetInfo?.url ?? '').startsWith('chrome-extension://')) return;
        const targetType = params?.targetInfo?.type;
        let frameName: string | undefined;
        if (targetType === 'iframe') {
          await chrome.debugger.sendCommand(target, 'Page.enable');
          signal.throwIfAborted();
          const tree = (await chrome.debugger.sendCommand(target, 'Page.getFrameTree')) as
            | {
                frameTree?: WebViewFrameTree;
              }
            | undefined;
          signal.throwIfAborted();
          const frame = tree?.frameTree?.frame;
          frameName = frame?.name;
          // An auto-attached iframe can have an empty URL until Chrome resumes its renderer.
          if (
            frameName === '__mearl_preview_panel__' ||
            frame?.url?.startsWith('chrome-extension://')
          )
            return;
          if (frameName !== '__mearl_root__' && frameName !== '__mearl_layer__') {
            return registerPageRuntime(signal);
          }
        }
        let environment = tabStates.get(tabId)?.appProfileChildTargetEnvironment;
        if (!environment && !persistedDeviceConfig) {
          const [profile, deviceShell] = await Promise.all([
            getAppProfileForTab(tabId),
            getDeviceShellForTab(tabId),
          ]);
          signal.throwIfAborted();
          persistedConfig ??= profile ?? undefined;
          persistedDeviceConfig = deviceShell?.emulation;
          splitScreen = deviceShell?.splitScreen ?? splitScreen;
        }
        if (!environment && persistedDeviceConfig) {
          const preserveViewport = inheritsDeviceViewport(persistedDeviceConfig);
          const { appProfile: childAppProfile, safeAreaInsets } =
            resolveDeviceShellChildEnvironment(persistedDeviceConfig, persistedConfig);
          const userAgent = persistedConfig?.userAgent ?? persistedDeviceConfig.userAgent;
          const preserveChildViewport =
            preserveViewport || (splitScreen && persistedDeviceConfig.orientation === 'landscape');
          environment = {
            configKey: JSON.stringify([
              childAppProfile ?? null,
              persistedDeviceConfig,
              preserveChildViewport,
            ]),
            ready: true,
            source: childAppProfile
              ? await buildAppProfileChildTargetBootstrapScript(
                  childAppProfile,
                  {
                    ...persistedDeviceConfig,
                    userAgent,
                    safeAreaInsets,
                  },
                  preserveChildViewport,
                )
              : buildDeviceShellChildTargetBootstrapScript(
                  {
                    ...persistedDeviceConfig,
                    safeAreaInsets,
                  },
                  preserveChildViewport,
                ),
            userAgent,
            platform: persistedDeviceConfig.platform,
            safeAreaInsets,
            emulationConfig: {
              ...persistedDeviceConfig,
              userAgent,
              safeAreaInsets,
            },
            preserveChildViewport,
          };
        }
        signal.throwIfAborted();
        if (targetType === 'iframe') {
          const identity = environment
            ? { userAgent: environment.userAgent, platform: environment.platform }
            : persistedConfig && {
                userAgent: persistedConfig.userAgent,
                platform: persistedConfig.navigatorPlatform,
              };
          if (identity) {
            await assertHostEnvironment(tabId, signal);
            // Each OOPIF owns its network identity. Omitting metadata clears desktop
            // Client Hints without applying a device override to the physical Root.
            await chrome.debugger.sendCommand(target, 'Network.setUserAgentOverride', identity);
            signal.throwIfAborted();
          }
          if (!environment) return registerPageRuntime(signal);
          await registerRequestCollectionWebView(tabId, sessionId);
          signal.throwIfAborted();
          const commands = (
            inheritsDeviceViewport(environment.emulationConfig)
              ? buildEnableDeviceEnvironmentCommands(environment.emulationConfig)
              : await buildTabEmulationCommands(
                  tabId,
                  environment.emulationConfig as EmulationConfig,
                )
          ).map(command => ({
            ...command,
            ...(command.method === 'Emulation.setUserAgentOverride'
              ? {
                  params: {
                    userAgent: environment.userAgent,
                    platform: environment.platform,
                  },
                }
              : {}),
          }));
          // Chromium permits touch on OOPIFs, but device metrics are top-level only.
          await sendEmulationCommands(
            target,
            commands.filter(command => command.method === 'Emulation.setTouchEmulationEnabled'),
            signal,
          );
          await chrome.debugger
            .sendCommand(
              target,
              'Emulation.setSafeAreaInsetsOverride',
              safeAreaInsetsParams(environment.safeAreaInsets),
            )
            .catch(() => {});
          signal.throwIfAborted();
          await registerChildDeviceScript(ensureTabState(tabId), target, environment.source);
          signal.throwIfAborted();
          const state = ensureTabState(tabId);
          if (frameName === '__mearl_root__') state.rootWebViewSessionId = sessionId;
          if (frameName === '__mearl_root__' || state.modificationActive) {
            await configureWebViewFetch(tabId, sessionId, state);
            signal.throwIfAborted();
          }
          // 业务 WebView target 建立及其 UA override 可能让 Chrome 重算外层设备指标；只在
          // 明确的 root/layer WebView 上检查父环境，普通广告和验证码 iframe 不触碰父 target。
          // 状态仍正确时不重设 viewport，避免 clear + set 在跳转中间暴露一帧桌面尺寸。
          await ensureDeviceShellParentEnvironment(
            tabId,
            commands,
            environment.emulationConfig,
            environment.userAgent,
            signal,
          );
          signal.throwIfAborted();
          return environment.source;
        }
      },
      () => chrome.debugger.sendCommand(target, 'Runtime.runIfWaitingForDebugger', {}),
    );
    if (source)
      await chrome.debugger.sendCommand(target, 'Runtime.evaluate', { expression: source });
  } catch (error) {
    console.warn(`[debuggerManager] failed to prepare child WebView target on tab ${tabId}`, error);
  }
}

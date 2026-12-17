import { resolveAppDeviceUserAgent } from '@mearl/app-profiles';
import { getEnvironmentRevision, markEnvironmentMutation } from './environmentRevisions';
import { readPhysicalDeviceEnvironment } from './deviceEnvironmentObservation';
import {
  type DeviceEnvironmentObservation,
  buildEnableEmulationCommands,
  deviceEnvironmentObservationsEqual,
  buildDisableEmulationCommands,
  type ResolvedEmulationConfig,
  type SafeAreaInsets,
} from '@mearl/browser-core';
import { acquireDebuggerLease, isDebuggerSessionGoneError } from './debuggerSessionManager';
import {
  clearEmulationConfigForTab,
  getEmulationConfigForTab,
  setEmulationConfigForTab,
} from './deviceEmulationState';
import {
  inheritsDeviceViewport,
  getDeviceShellForTab,
  type DeviceShellEmulationConfig,
} from './deviceShellRules';
import { getAppProfileForTab } from './utils/appProfileRules';
import {
  type TimezoneOverrideSource,
  tabStates,
  ensureTabState,
  withDebuggerSession,
} from './debuggerTabState';

export type EmulationConfig = ResolvedEmulationConfig;

export async function sendEmulationCommands(
  target: number | chrome.debugger.Debuggee,
  commands: ReturnType<typeof buildEnableEmulationCommands>,
  signal?: AbortSignal,
) {
  const debuggee = typeof target === 'number' ? { tabId: target } : target;
  for (const { method, params, optional } of commands) {
    signal?.throwIfAborted();
    const host =
      !('sessionId' in debuggee && debuggee.sessionId) && typeof debuggee.tabId === 'number'
        ? await currentHostEnvironment(debuggee.tabId)
        : undefined;
    if (host?.conflicted)
      throw new Error('ENVIRONMENT_STATE_CONFLICT: the physical host environment changed');
    const effective =
      host && method === 'Emulation.setUserAgentOverride'
        ? host.identity
        : host?.preserveInput && method === 'Emulation.setEmitTouchEventsForMouse'
          ? { enabled: false }
          : params;
    signal?.throwIfAborted();
    try {
      await chrome.debugger.sendCommand(debuggee, method, effective);
    } catch (error) {
      if (!optional || isDebuggerSessionGoneError(error)) {
        throw new Error(`${method}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
      console.warn(`[debuggerManager] optional emulation command unavailable: ${method}`);
    }
  }
}

export async function buildTabEmulationCommands(
  tabId: number,
  config: EmulationConfig,
  resetViewport = false,
) {
  if (!(await getDeviceShellForTab(tabId))?.config.phoneFrame) {
    return buildEnableEmulationCommands(config);
  }
  const [metrics, ...environment] = buildEnableEmulationCommands({ ...config, scale: 1 });
  // The shell uses the browser's available space and native DPR so cross-origin extension
  // OOPIFs composite and hit-test at 1:1. The business WebView keeps the preset viewport
  // and defines window.devicePixelRatio in its bootstrap.
  return [
    ...(resetViewport ? [{ method: 'Emulation.clearDeviceMetricsOverride', params: {} }] : []),
    { ...metrics, params: { ...metrics.params, width: 0, height: 0, deviceScaleFactor: 0 } },
    ...environment,
  ];
}

export async function updateDeviceFrameViewportForTab(
  tabId: number,
  config: EmulationConfig,
): Promise<void> {
  await withDebuggerSession(tabId, 'device-frame-viewport', async () => {
    const commands = await buildTabEmulationCommands(tabId, config, true);
    await sendEmulationCommands(
      tabId,
      commands.filter(
        ({ method }) =>
          method === 'Emulation.clearDeviceMetricsOverride' ||
          method === 'Emulation.setDeviceMetricsOverride' ||
          method === 'Emulation.setVisibleSize',
      ),
    );
    setEmulationConfigForTab(tabId, config);
  });
}

export function safeAreaInsetsParams(insets: SafeAreaInsets): Record<string, unknown> {
  return {
    insets: {
      top: insets.top,
      topMax: insets.top,
      right: insets.right,
      rightMax: insets.right,
      bottom: insets.bottom,
      bottomMax: insets.bottom,
      left: insets.left,
      leftMax: insets.left,
    },
  };
}

/** Derived from the last successful Root identity write; any later ordinary App/device write expires it. */
async function currentHostEnvironment(tabId: number) {
  const host = tabStates.get(tabId)?.hostEnvironment;
  if (!host) return undefined;
  try {
    const [device, app] = await Promise.all([
      getEnvironmentRevision(tabId, 'device'),
      getEnvironmentRevision(tabId, 'app'),
    ]);
    return tabStates.get(tabId)?.hostEnvironment === host &&
      device === host.deviceRevision &&
      app === host.appRevision
      ? host
      : undefined;
  } catch {
    return undefined;
  }
}

export async function recordHostEnvironmentObservation(
  tabId: number,
  observation: DeviceEnvironmentObservation,
): Promise<void> {
  const host = await currentHostEnvironment(tabId);
  if (host && !host.conflicted) host.observation = structuredClone(observation);
}

export async function assertHostEnvironment(tabId: number, signal?: AbortSignal) {
  const host = await currentHostEnvironment(tabId);
  if (!host) return;
  if (host.conflicted)
    throw new Error('ENVIRONMENT_STATE_CONFLICT: the physical host environment changed');
  signal?.throwIfAborted();
  const observed = await readPhysicalDeviceEnvironment(tabId);
  if ((await currentHostEnvironment(tabId)) !== host)
    throw new Error('ENVIRONMENT_STATE_CONFLICT: the host environment owner changed');
  signal?.throwIfAborted();
  // Before the transaction commits, only its completed identity write is known. Once
  // committed, validate the whole observation before our own child-target writes start.
  const expected = host.observation ?? {
    ...observed,
    userAgent: host.identity.userAgent,
    platform: host.identity.platform,
    userAgentMetadata: host.identity.userAgentMetadata,
  };
  if (!deviceEnvironmentObservationsEqual(observed, expected)) {
    host.conflicted = true;
    throw new Error('ENVIRONMENT_STATE_CONFLICT: the physical host environment changed');
  }
}

/**
 * 启用移动端模拟。复用已存在的 debugger session；重复调用会用新配置覆盖旧配置。
 * 与 modification 完全独立——同时开启时各自管理自己的关闭。
 */
export async function enableEmulationForTab(tabId: number, config: EmulationConfig): Promise<void> {
  await withDebuggerSession(tabId, 'device-emulation', async () => {
    await markEnvironmentMutation(tabId, 'device');
    await sendEmulationCommands(tabId, await buildTabEmulationCommands(tabId, config, true));
    // 登记在 release 之前：detachIfUnused 依据登记表保持 attach
    setEmulationConfigForTab(tabId, config);
  });
}

/** Commit shared UA/safe-area fields once after the App/device intents and document scripts agree. */
export async function synchronizeAppDeviceIdentityForTab(
  tabId: number,
  baseline: DeviceEnvironmentObservation,
  options: { preserveHostPlatform?: boolean; preserveHostInput?: boolean } = {},
): Promise<void> {
  const device = getEmulationConfigForTab(tabId);
  const shell = await getDeviceShellForTab(tabId);
  const app = await getAppProfileForTab(tabId);
  const { userAgent, userAgentMetadata } = resolveAppDeviceUserAgent(
    baseline,
    device,
    shell && app ? app.userAgent : undefined,
  );
  if (!userAgentMetadata)
    throw new Error(
      'ENVIRONMENT_BASELINE_UNSUPPORTED: native Client Hints must be captured before an override',
    );
  const identity = {
    userAgent,
    platform: options.preserveHostPlatform
      ? baseline.platform
      : (device?.platform ?? baseline.platform),
    userAgentMetadata,
  };
  await withDebuggerSession(tabId, 'app-device-identity', async () => {
    await markEnvironmentMutation(tabId, 'device');
    await chrome.debugger.sendCommand({ tabId }, 'Emulation.setUserAgentOverride', identity);
    if (options.preserveHostInput)
      await chrome.debugger.sendCommand({ tabId }, 'Emulation.setEmitTouchEventsForMouse', {
        enabled: false,
      });
    await chrome.debugger.sendCommand(
      { tabId },
      'Emulation.setSafeAreaInsetsOverride',
      safeAreaInsetsParams(device?.safeAreaInsets ?? baseline.safeAreaInsets),
    );
    ensureTabState(tabId).hostEnvironment =
      (device || app) && (options.preserveHostPlatform || options.preserveHostInput)
        ? {
            deviceRevision: await getEnvironmentRevision(tabId, 'device'),
            appRevision: await getEnvironmentRevision(tabId, 'app'),
            identity,
            preserveInput: Boolean(options.preserveHostInput),
          }
        : undefined;
  });
}

/**
 * 重新下发设备模拟：在同一个 session 内先 clear 再重设。
 *
 * 参数不变时重复下发 setDeviceMetricsOverride 是 no-op，不会让已失效的 override 重新生效，
 * 所以必须先 clear。而 disable + enable 分两步调不行：disableEmulationForTab 会先清登记，
 * 使 shouldKeepAttached 变 false，release 时把 session detach 掉，两步之间就多出一个
 * detach + 重新 attach 的竞态窗口。
 */
export async function reapplyEmulationForTab(
  tabId: number,
  config: EmulationConfig,
): Promise<void> {
  await withDebuggerSession(tabId, 'device-emulation', async () => {
    await markEnvironmentMutation(tabId, 'device');
    await sendEmulationCommands(tabId, buildDisableEmulationCommands());
    await sendEmulationCommands(tabId, await buildTabEmulationCommands(tabId, config));
    setEmulationConfigForTab(tabId, config);
  });
}

export interface EmulationRuntimeState {
  screenWidth: number;
  deviceScaleFactor: number;
  userAgent: string;
  maxTouchPoints: number;
}

export async function ensureDeviceShellParentEnvironment(
  tabId: number,
  commands: ReturnType<typeof buildEnableEmulationCommands>,
  config: DeviceShellEmulationConfig,
  expectedUserAgent: string,
  signal?: AbortSignal,
): Promise<void> {
  if (inheritsDeviceViewport(config)) {
    await sendEmulationCommands(tabId, commands, signal);
    return;
  }
  if ((await getDeviceShellForTab(tabId))?.config.phoneFrame) {
    // The preview's iframe owns the preset dimensions. DevTools may size the outer viewport.
    await sendEmulationCommands(
      tabId,
      commands.filter(
        ({ method }) =>
          method !== 'Emulation.setDeviceMetricsOverride' && method !== 'Emulation.setVisibleSize',
      ),
      signal,
    );
    return;
  }
  if (!('width' in config)) {
    throw new Error('Fixed device shell environment requires viewport metrics');
  }

  const runtimeState = await readEmulationRuntimeStateForTarget(tabId);
  signal?.throwIfAborted();
  if (emulationRuntimeStateMatches(runtimeState, config, expectedUserAgent)) return;

  const metricsMatch = emulationMetricsMatch(runtimeState, config);
  if (!metricsMatch) {
    // Chrome 偶尔保留了配置登记但丢失实际 viewport；此时相同参数可能被当成 no-op，
    // 仅在运行态确实不匹配时 clear，避免正常跳转重绘当前页面。
    await sendEmulationCommands(tabId, buildDisableEmulationCommands(), signal);
  }
  await sendEmulationCommands(
    tabId,
    metricsMatch
      ? commands.filter(command => command.method !== 'Emulation.setDeviceMetricsOverride')
      : commands,
    signal,
  );
}

function emulationMetricsMatch(
  state: EmulationRuntimeState | null,
  config: EmulationConfig,
  ignoreDeviceScaleFactor = false,
): boolean {
  return Boolean(
    state &&
    state.screenWidth === config.width &&
    (ignoreDeviceScaleFactor ||
      Math.abs(state.deviceScaleFactor - config.deviceScaleFactor) < 0.01),
  );
}

export function emulationRuntimeStateMatches(
  state: EmulationRuntimeState | null,
  config: EmulationConfig,
  expectedUserAgent = config.userAgent,
  options: { ignoreDeviceScaleFactor?: boolean } = {},
): boolean {
  return Boolean(
    emulationMetricsMatch(state, config, options.ignoreDeviceScaleFactor) &&
    state?.userAgent === expectedUserAgent &&
    (config.touch ? state.maxTouchPoints > 0 : state.maxTouchPoints === 0),
  );
}

export async function emulationRuntimeStateMatchesForTab(
  tabId: number,
  state: EmulationRuntimeState | null,
  config: EmulationConfig,
  expectedUserAgent = config.userAgent,
): Promise<boolean> {
  const shell = await getDeviceShellForTab(tabId);
  return emulationRuntimeStateMatches(state, config, expectedUserAgent, {
    ignoreDeviceScaleFactor: Boolean(shell?.config.phoneFrame),
  });
}

async function readEmulationRuntimeStateForTarget(
  target: number | chrome.debugger.Debuggee,
): Promise<EmulationRuntimeState | null> {
  const debuggee = typeof target === 'number' ? { tabId: target } : target;
  const result = (await chrome.debugger.sendCommand(debuggee, 'Runtime.evaluate', {
    expression: `({
      screenWidth: window.screen.width,
      deviceScaleFactor: window.devicePixelRatio,
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints
    })`,
    returnByValue: true,
  })) as { result?: { value?: EmulationRuntimeState }; exceptionDetails?: unknown };
  if (result.exceptionDetails) return null;
  return result.result?.value ?? null;
}

/**
 * 读取当前文档的实际模拟态。
 *
 * 必须走 lease：reload 后 session 可能已断，裸 sendCommand 会把「读不到」和「模拟未生效」
 * 压成同一个结果，掩盖真正原因。screen.width 比 innerWidth 稳，不受滚动条与页面缩放影响。
 */
export async function readEmulationRuntimeState(
  tabId: number,
): Promise<EmulationRuntimeState | null> {
  try {
    return await withDebuggerSession(tabId, 'emulation-check', () =>
      readEmulationRuntimeStateForTarget(tabId),
    );
  } catch {
    return null;
  }
}

/**
 * 在 CDP session 内重载页面。
 *
 * chrome.tabs.reload() 会间歇性导致 debugger session 被断开（实测：reload 后读取模拟态
 * 报 "not attached"，Emulation override 随之丢失）。Page.reload 是 session 内部的命令，
 * 不经由 tabs API 重新接管标签页，因此不会把自己所在的 session 弄掉。
 */
export async function reloadTabInSession(
  tabId: number,
  options: { startWithDeviceShell?: boolean } = {},
): Promise<void> {
  await withDebuggerSession(tabId, 'emulation-reload', async () => {
    const tab = options.startWithDeviceShell
      ? await chrome.tabs.get(tabId).catch(() => undefined)
      : undefined;
    const state = tabStates.get(tabId);
    const shell =
      tab?.url && !state?.modificationActive
        ? state?.rootWebViewNavigation?.prepareShellReload(tab.url)
        : undefined;
    if (!shell) {
      await chrome.debugger.sendCommand({ tabId }, 'Page.reload', { ignoreCache: false });
      return;
    }
    try {
      // Navigate with GET so opening the shell never repeats a previous form submission.
      // A fragment can trigger same-document navigation, so the shell restores it on commit.
      const result = (await chrome.debugger.sendCommand({ tabId }, 'Page.navigate', {
        url: shell.url,
      })) as { errorText?: string } | undefined;
      if (result?.errorText) throw new Error(result.errorText);
    } catch (error) {
      shell.cancel();
      throw error;
    }
  });
}

/** 在当前 debugger session 内发起页面导航，供需要在首个请求前设置 override 的流程使用。 */
export async function navigateTabInSession(tabId: number, url: string): Promise<void> {
  await withDebuggerSession(tabId, 'page-navigation', async () => {
    await chrome.debugger.sendCommand({ tabId }, 'Page.navigate', { url });
  });
}

/** 关闭移动端模拟。无其他消费者/override 时一并 detach，避免长期占用 session */
export async function disableEmulationForTab(tabId: number): Promise<void> {
  if (!getEmulationConfigForTab(tabId)) return;
  await markEnvironmentMutation(tabId, 'device');
  clearEmulationConfigForTab(tabId);
  const lease = await acquireDebuggerLease(tabId, { consumer: 'device-emulation' });
  try {
    for (const { method, params } of buildDisableEmulationCommands()) {
      await chrome.debugger.sendCommand({ tabId }, method, params).catch(() => {
        // session 可能已被外部断开
      });
    }
  } finally {
    await lease.release();
  }
}

// ==================== 时区模拟 ====================

/** Hydrate only bookkeeping from the latest saved UI preference, without sending CDP effects. */
export function hydrateRecordedTimezoneSettings(tabId: number, timezone?: string): void {
  const state = ensureTabState(tabId);
  if (state.timezoneSettingsKnown) return;
  state.timezoneSettingsKnown = true;
  if (timezone) state.timezoneOverrides.settings = timezone;
}

/** Re-associate a persisted, reverified binding without replaying its browser command. */
export function restoreRecordedTimezoneOwnership(tabId: number, timezone: string): void {
  const state = ensureTabState(tabId);
  if (state.timezoneOverrides.agent !== undefined && state.timezoneOverrides.agent !== timezone)
    throw new Error('ENVIRONMENT_STATE_CONFLICT');
  state.timezoneOverrides.agent = timezone;
}

/** 使用 CDP 原生时区覆盖；与 Mock、移动端模拟共享 debugger session。 */
export async function enableTimezoneForTab(
  tabId: number,
  timezone: string,
  source: TimezoneOverrideSource = 'agent',
): Promise<void> {
  if (source === 'agent') await markEnvironmentMutation(tabId, 'timezone');
  const state = ensureTabState(tabId);
  const previousTimezone = state.timezoneOverrides[source];
  const settingsKnown = state.timezoneSettingsKnown;
  if (source === 'settings') state.timezoneSettingsKnown = true;
  state.timezoneOverrides[source] = timezone;
  const effectiveTimezone = state.timezoneOverrides.agent ?? state.timezoneOverrides.settings;

  const lease = await acquireDebuggerLease(tabId, { consumer: 'timezone-emulation' });
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Emulation.setTimezoneOverride', {
      timezoneId: effectiveTimezone,
    });
  } catch (error) {
    state.timezoneSettingsKnown = settingsKnown;
    if (previousTimezone === undefined) delete state.timezoneOverrides[source];
    else state.timezoneOverrides[source] = previousTimezone;
    throw error;
  } finally {
    await lease.release();
  }
}

/** 恢复浏览器默认时区；无其他消费者时释放 debugger session。 */
export async function disableTimezoneForTab(
  tabId: number,
  source: TimezoneOverrideSource = 'agent',
): Promise<void> {
  const state = tabStates.get(tabId);
  if (state && source === 'settings') state.timezoneSettingsKnown = true;
  if (!state?.timezoneOverrides[source]) return;

  if (source === 'agent') await markEnvironmentMutation(tabId, 'timezone');

  delete state.timezoneOverrides[source];
  const effectiveTimezone = state.timezoneOverrides.agent ?? state.timezoneOverrides.settings ?? '';

  const lease = await acquireDebuggerLease(tabId, { consumer: 'timezone-emulation' });
  try {
    await chrome.debugger
      .sendCommand({ tabId }, 'Emulation.setTimezoneOverride', { timezoneId: effectiveTimezone })
      .catch(() => {
        // session 可能已被外部断开
      });
  } finally {
    await lease.release();
  }
}

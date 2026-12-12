import { ResponseOverride } from '../../shared/types';
import {
  type DeviceEnvironmentObservation,
  type SafeAreaInsets,
  createRootWebViewNavigation,
} from '@mearl/browser-core';
import {
  acquireDebuggerLease,
  handleDebuggerSessionDetach,
  isDebuggerSessionGoneError,
  type DebuggerLease,
} from './debuggerSessionManager';
import { type DeviceShellEmulationConfig } from './deviceShellRules';

// devtools panel 端口映射（由 background/index.ts 注入）
let devtoolsPorts: Map<number, chrome.runtime.Port> | null = null;

export function initDebuggerDevtoolsPorts(ports: Map<number, chrome.runtime.Port>) {
  devtoolsPorts = ports;
}

export function notifyPanelAutoTranslated(tabId: number, apiName: string, duration?: number) {
  const port = devtoolsPorts?.get(tabId);
  if (port) {
    try {
      port.postMessage({ action: 'requestAutoTranslated', tabId, apiName, duration });
    } catch {
      // panel 可能已关闭
    }
  }
}

/**
 * 定向通知 debugger 状态变化
 * - Panel: 通过 devtoolsPorts 发送
 * - Content Script: 通过 chrome.tabs.sendMessage 发送
 */
export function notifyDebuggerStatusChanged(tabId: number, attached: boolean) {
  const action = attached ? 'debuggerAttached' : 'debuggerDetached';

  // 1. 通知 Panel（通过 port，定向）
  const port = devtoolsPorts?.get(tabId);
  if (port) {
    try {
      port.postMessage({ action });
    } catch {
      // panel 可能已关闭
    }
  }

  // 2. 通知 Content Script（通过 tabs.sendMessage，定向）
  chrome.tabs.sendMessage(tabId, { action }).catch(() => {
    // Content script 可能未加载，忽略
  });
}

// 每个 tab 的功能状态。各功能通过独立 lease 共享 debugger session，功能状态与
// session 生命周期分别维护，避免临时动作释放其他功能仍在使用的连接。
export interface TabState {
  hostEnvironment?: {
    deviceRevision: number;
    appRevision: number;
    identity: {
      userAgent: string;
      platform: string;
      userAgentMetadata: NonNullable<DeviceEnvironmentObservation['userAgentMetadata']>;
    };
    preserveInput: boolean;
    conflicted?: true;
    observation?: DeviceEnvironmentObservation;
  };
  modificationActive: boolean;
  modificationLease?: DebuggerLease;
  responseOverrides: Map<string, ResponseOverride[]>;
  responseOverrideCallCounts: Map<string, number>;
  requestStates: Map<string, { startTime: number; selectedOverride?: ResponseOverride }>;
  interceptGenericRequests: boolean;
  appliedGenericFetchPatterns?: boolean;
  timezoneOverrides: Partial<Record<TimezoneOverrideSource, string>>;
  timezoneSettingsKnown: boolean;
  safeAreaInsetsOverride?: SafeAreaInsets;
  appProfilePageLease?: Promise<DebuggerLease>;
  appProfileMainFrameId?: string;
  appProfileUserAgent?: string;
  appProfileDefinitionRefreshPending?: boolean;
  rootWebViewNavigation?: ReturnType<typeof createRootWebViewNavigation>;
  childDeviceScripts?: Map<string, string>;
  rootWebViewSessionId?: string;
  appProfileDocumentBootstrap?: {
    identifier: string;
    configKey: string;
    needsChildRuntime?: boolean;
  };
  appProfileChildTargetEnvironment?: {
    configKey: string;
    ready: boolean;
    source: string;
    userAgent: string;
    platform: string;
    safeAreaInsets: SafeAreaInsets;
    emulationConfig: DeviceShellEmulationConfig;
    preserveChildViewport: boolean;
  };
}

export type TimezoneOverrideSource = 'agent' | 'settings';

export const tabStates = new Map<number, TabState>();

export function ensureTabState(tabId: number): TabState {
  let state = tabStates.get(tabId);
  if (!state) {
    state = {
      modificationActive: false,
      responseOverrides: new Map(),
      responseOverrideCallCounts: new Map(),
      requestStates: new Map(),
      interceptGenericRequests: false,
      timezoneOverrides: {},
      timezoneSettingsKnown: false,
    };
    tabStates.set(tabId, state);
  }
  return state;
}

/**
 * 在一个 debugger lease 内执行 CDP 命令，并对「session 在 acquire 之后被断开」重试一次。
 *
 * acquire 只能保证获取那一刻 session 活着；它与 sendCommand 之间的窗口无法消除（跨 site 导航、
 * DevTools 挤占都会断开），表现为间歇性的 "Debugger is not attached"。第二次 acquire 会探测
 * 到已断并重连，所以重试能收敛；仍失败则是真故障，原错抛出。
 */
export async function withDebuggerSession<T>(
  tabId: number,
  consumer: string,
  run: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const lease = await acquireDebuggerLease(tabId, { consumer });
    try {
      return await run();
    } catch (error) {
      if (attempt >= 1 || !isDebuggerSessionGoneError(error)) {
        console.warn(
          '[debuggerManager] command failed',
          JSON.stringify({
            tabId,
            consumer,
            generation: lease.generation,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        throw error;
      }
      console.warn(
        `[debuggerManager] ${consumer} lost its session mid-command on tab ${tabId}; retrying once`,
        JSON.stringify({
          generation: lease.generation,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      handleDebuggerSessionDetach(tabId, 'command_failed', lease.generation);
    } finally {
      await lease.release();
    }
  }
}

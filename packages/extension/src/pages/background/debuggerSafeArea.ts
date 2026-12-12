import { markEnvironmentMutation } from './environmentRevisions';
import { type SafeAreaInsets } from '@mearl/browser-core';
import { getDeviceShellForTab } from './deviceShellRules';
import { tabStates, ensureTabState, withDebuggerSession } from './debuggerTabState';
import { sendEmulationCommands, safeAreaInsetsParams } from './debuggerEmulation';

export type SafeAreaRuntimeState = SafeAreaInsets;

/**
 * 只覆盖 CSS env(safe-area-inset-*)，保留 DevTools 当前管理的视口、DPR、UA 和触控状态。
 * App 快捷模拟依赖它补齐原生 WebView 安全区，同时不接管用户选择的设备尺寸。
 */
export async function enableSafeAreaInsetsForTab(
  tabId: number,
  insets: SafeAreaInsets,
): Promise<void> {
  const state = ensureTabState(tabId);
  const previous = state.safeAreaInsetsOverride;
  state.safeAreaInsetsOverride = { ...insets };
  try {
    await withDebuggerSession(tabId, 'safe-area-emulation', async () => {
      await markEnvironmentMutation(tabId, 'device');
      await chrome.debugger.sendCommand(
        { tabId },
        'Emulation.setSafeAreaInsetsOverride',
        safeAreaInsetsParams(insets),
      );
    });
  } catch (error) {
    state.safeAreaInsetsOverride = previous;
    throw error;
  }
}

/** 同一 session 内先清后设，确保参数相同时也会重新建立已丢失的 override。 */
export async function reapplySafeAreaInsetsForTab(
  tabId: number,
  insets: SafeAreaInsets,
): Promise<void> {
  const state = ensureTabState(tabId);
  const previous = state.safeAreaInsetsOverride;
  state.safeAreaInsetsOverride = { ...insets };
  try {
    await withDebuggerSession(tabId, 'safe-area-emulation', async () => {
      await markEnvironmentMutation(tabId, 'device');
      await chrome.debugger.sendCommand({ tabId }, 'Emulation.setSafeAreaInsetsOverride', {
        insets: {},
      });
      await chrome.debugger.sendCommand(
        { tabId },
        'Emulation.setSafeAreaInsetsOverride',
        safeAreaInsetsParams(insets),
      );
    });
  } catch (error) {
    state.safeAreaInsetsOverride = previous;
    throw error;
  }
}

/**
 * 在现有模拟会话中刷新 CSS 安全区，不改变安全区或设备模拟的所有权。
 * 新建 WebView 导航前调用，确保新文档从初始化阶段就能读取 env(safe-area-inset-*)。
 */
export async function refreshSafeAreaInsetsForTab(
  tabId: number,
  insets: SafeAreaInsets,
): Promise<void> {
  await withDebuggerSession(tabId, 'safe-area-refresh', async () => {
    await sendEmulationCommands(tabId, [
      {
        method: 'Emulation.setSafeAreaInsetsOverride',
        params: { insets: {} },
        optional: true,
      },
      {
        method: 'Emulation.setSafeAreaInsetsOverride',
        params: safeAreaInsetsParams(insets),
        optional: true,
      },
    ]);
  });
}

/** The DevTools device toolbar can clear Chromium's CSS insets on an active preview. */
export async function restorePhoneFrameSafeAreaForTab(tabId: number): Promise<void> {
  const shell = await getDeviceShellForTab(tabId);
  const state = tabStates.get(tabId);
  const environment = state?.appProfileChildTargetEnvironment;
  if (!shell?.config.phoneFrame || !state || !environment?.ready) return;

  const params = safeAreaInsetsParams(environment.safeAreaInsets);
  const setInsets = (target: chrome.debugger.Debuggee & { sessionId?: string }) =>
    chrome.debugger.sendCommand(target, 'Emulation.setSafeAreaInsetsOverride', params);
  // The top CDP session also applies its insets to same-process WebViews.
  await setInsets({ tabId });
  if (state.appProfileChildTargetEnvironment !== environment) return;
  await Promise.all(
    Array.from(state.childDeviceScripts?.keys() ?? [], sessionId =>
      setInsets({ tabId, sessionId }).catch(() => {
        // A navigating frame may have detached. New frame targets receive insets during setup.
      }),
    ),
  );
}

/** 清除快捷 App 模拟拥有的安全区，不修改其余设备模拟字段。 */
export async function disableSafeAreaInsetsForTab(tabId: number): Promise<void> {
  const state = tabStates.get(tabId);
  if (!state?.safeAreaInsetsOverride) return;

  state.safeAreaInsetsOverride = undefined;
  await withDebuggerSession(tabId, 'safe-area-emulation', async () => {
    await chrome.debugger
      .sendCommand({ tabId }, 'Emulation.setSafeAreaInsetsOverride', { insets: {} })
      .catch(() => {
        // session 已被外部断开时 override 也已随之消失
      });
  });
}

/**
 * 设备模拟已经写入完整安全区时，仅释放独立安全区租约，避免后续清理覆盖新设备的参数。
 */
export function releaseSafeAreaInsetsOwnershipForTab(tabId: number): void {
  const state = tabStates.get(tabId);
  if (state) state.safeAreaInsetsOverride = undefined;
}

export function getSafeAreaInsetsForTab(tabId: number): SafeAreaInsets | undefined {
  const insets = tabStates.get(tabId)?.safeAreaInsetsOverride;
  return insets ? { ...insets } : undefined;
}

/** 读取页面实际解析出的 CSS env 安全区，避免只验证配置登记而误报成功。 */
export async function readSafeAreaRuntimeState(
  tabId: number,
): Promise<SafeAreaRuntimeState | null> {
  try {
    return await withDebuggerSession(tabId, 'safe-area-check', async () => {
      const result = (await chrome.debugger.sendCommand({ tabId }, 'Runtime.evaluate', {
        expression: `(() => {
          const probe = document.createElement('div');
          probe.style.cssText = [
            'position:fixed',
            'visibility:hidden',
            'pointer-events:none',
            'padding-top:env(safe-area-inset-top)',
            'padding-right:env(safe-area-inset-right)',
            'padding-bottom:env(safe-area-inset-bottom)',
            'padding-left:env(safe-area-inset-left)'
          ].join(';');
          document.documentElement.appendChild(probe);
          const style = getComputedStyle(probe);
          const value = {
            top: parseFloat(style.paddingTop) || 0,
            right: parseFloat(style.paddingRight) || 0,
            bottom: parseFloat(style.paddingBottom) || 0,
            left: parseFloat(style.paddingLeft) || 0
          };
          probe.remove();
          return value;
        })()`,
        returnByValue: true,
      })) as { result?: { value?: SafeAreaRuntimeState }; exceptionDetails?: unknown };
      if (result.exceptionDetails) return null;
      return result.result?.value ?? null;
    });
  } catch {
    return null;
  }
}

export function safeAreaRuntimeStateMatches(
  state: SafeAreaRuntimeState | null,
  expected: SafeAreaInsets,
): boolean {
  return Boolean(
    state &&
    state.top === expected.top &&
    state.right === expected.right &&
    state.bottom === expected.bottom &&
    state.left === expected.left,
  );
}

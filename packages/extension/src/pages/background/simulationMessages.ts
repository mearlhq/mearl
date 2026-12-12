import { getAppProfileCatalog } from './appProfileCatalog';
import { updateQuickSimulationContextMenu } from './quickSimulationContextMenu';
import { getAppProfileForTab } from './utils/appProfileRules';
import { handleSetAppProfile } from './agentHandlers/appProfileHandlers';
import {
  getQuickDeviceEmulationState,
  getQuickDeviceEmulationStateWithGlobalDefault,
  restoreQuickDeviceEmulationForTab,
  setQuickDevicePhoneFrame,
} from './quickDeviceEmulation';
import {
  applyQuickSimulationAutoRuleForTab,
  getQuickSimulationAutoRuleForTab,
  runQuickSimulationUpdateWithAutoRuleSync,
  setQuickAppSimulationWithAutoRuleSync,
  setQuickDeviceSimulationWithAutoRuleSync,
  setQuickSimulationAutoRuleForTab,
} from './quickSimulationAutoRules';
import { runSerializedQuickSimulationUpdate } from './quickSimulationUpdateQueue';
import { getRememberedQuickAppProfileForTab } from './quickDeviceSimulationState';
import {
  QUICK_APP_PROFILE_GET_ACTION,
  QUICK_APP_PROFILE_SET_ACTION,
  QUICK_APP_PROFILE_SET_VERSION_ACTION,
  QUICK_DEVICE_CHROME_GET_ACTION,
  QUICK_DEVICE_EMULATION_CLEAR_ACTION,
  QUICK_DEVICE_EMULATION_GET_ACTION,
  QUICK_DEVICE_EMULATION_SET_ACTION,
  QUICK_DEVICE_PHONE_FRAME_SET_ACTION,
  QUICK_DEVICE_SHELL_SET_ACTION,
  QUICK_DEVICE_SPLIT_SCREEN_SET_ACTION,
  QUICK_SIMULATION_AUTO_RULE_GET_ACTION,
  QUICK_SIMULATION_AUTO_RULE_SET_ACTION,
  getQuickDevicePresetModel,
  getQuickDevicePresetOs,
  isQuickAppProfileName,
  isQuickDeviceOrientation,
  isQuickDevicePresetName,
  isQuickDeviceSelection,
  normalizeQuickDeviceSplitScreen,
} from '../../shared/quickAppProfile';
import { getDeviceShellForTab } from './deviceShellRules';

const getQuickActiveDeviceContext = (tabId: number) => {
  const state = getQuickDeviceEmulationState(tabId);
  if (!state.active || !state.preset || !isQuickDevicePresetName(state.preset)) return null;
  return {
    preset: state.preset,
    orientation: state.orientation ?? 'portrait',
    os: getQuickDevicePresetOs(state.preset),
    deviceModel: getQuickDevicePresetModel(state.preset),
  };
};

const runWithRestoredQuickDevice = <T>(tabId: number, task: () => Promise<T>): Promise<T> =>
  restoreQuickDeviceEmulationForTab(tabId).then(() =>
    runSerializedQuickSimulationUpdate(tabId, task),
  );

export function handleSimulationMessage(
  message: any,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void,
): boolean {
  if (message.action === QUICK_DEVICE_EMULATION_GET_ACTION) {
    const tabId = message.tabId;
    if (typeof tabId !== 'number') {
      sendResponse({ success: false, error: 'No browser tab found' });
      return true;
    }
    void restoreQuickDeviceEmulationForTab(tabId)
      .then(() => getQuickDeviceEmulationStateWithGlobalDefault(tabId))
      .then(sendResponse)
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === QUICK_SIMULATION_AUTO_RULE_GET_ACTION) {
    const tabId = message.tabId;
    if (typeof tabId !== 'number') {
      sendResponse({ success: false, error: 'No browser tab found' });
      return true;
    }
    void getQuickSimulationAutoRuleForTab(tabId)
      .then(({ domain, rule }) =>
        sendResponse({ success: true, enabled: Boolean(rule), domain, ...(rule ? { rule } : {}) }),
      )
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === QUICK_SIMULATION_AUTO_RULE_SET_ACTION) {
    const tabId = message.tabId;
    const enabled = message.enabled;
    const validInput =
      enabled === false ||
      (enabled === true &&
        isQuickAppProfileName(message.profile) &&
        (message.appVersion === undefined || typeof message.appVersion === 'string') &&
        isQuickDeviceSelection(message.deviceSelection));
    if (
      typeof tabId !== 'number' ||
      !validInput ||
      (message.applyToTab !== undefined && typeof message.applyToTab !== 'boolean')
    ) {
      sendResponse({ success: false, error: 'Invalid automatic simulation request' });
      return true;
    }
    const input = enabled
      ? {
          profile: message.profile,
          ...(message.appVersion ? { appVersion: message.appVersion } : {}),
          deviceSelection: message.deviceSelection,
        }
      : null;
    void setQuickSimulationAutoRuleForTab(tabId, input)
      .then(async rule => {
        if (rule && message.applyToTab === true) {
          await applyQuickSimulationAutoRuleForTab(tabId);
        }
        const current = await getQuickSimulationAutoRuleForTab(tabId);
        sendResponse({
          success: true,
          enabled: Boolean(current.rule),
          domain: current.domain,
          ...(current.rule ? { rule: current.rule } : {}),
        });
      })
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === QUICK_DEVICE_CHROME_GET_ACTION) {
    const tabId = typeof message.tabId === 'number' ? message.tabId : sender.tab?.id;
    if (typeof tabId !== 'number') {
      sendResponse({ success: false, config: null });
      return true;
    }
    void Promise.all([getDeviceShellForTab(tabId), getAppProfileForTab(tabId)])
      .then(([deviceShell, profile]) =>
        sendResponse({
          success: true,
          config: deviceShell?.config ?? null,
          profileSettings: Boolean(profile?.settingsGroup),
        }),
      )
      .catch(() => sendResponse({ success: false, config: null }));
    return true;
  }

  if (message.action === QUICK_DEVICE_EMULATION_SET_ACTION) {
    const tabId = message.tabId;
    const preset = message.preset;
    const orientation = message.orientation ?? 'portrait';
    const fitToWindow = message.fitToWindow ?? true;
    const deviceShell = message.deviceShell ?? true;
    const splitScreen = isQuickDevicePresetName(preset)
      ? normalizeQuickDeviceSplitScreen(message.splitScreen)
      : message.splitScreen;
    if (
      typeof tabId !== 'number' ||
      !isQuickDevicePresetName(preset) ||
      !isQuickDeviceOrientation(orientation) ||
      typeof fitToWindow !== 'boolean' ||
      typeof deviceShell !== 'boolean' ||
      typeof splitScreen !== 'boolean'
    ) {
      sendResponse({ success: false, error: 'Invalid device emulation request' });
      return true;
    }
    const deviceSelection = { preset, orientation, fitToWindow, deviceShell, splitScreen };
    void setQuickDeviceSimulationWithAutoRuleSync({ tabId, deviceSelection })
      .then(sendResponse)
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === QUICK_DEVICE_PHONE_FRAME_SET_ACTION) {
    const { tabId, enabled } = message;
    if (typeof tabId !== 'number' || typeof enabled !== 'boolean') {
      sendResponse({ success: false, error: 'Invalid phone frame request' });
      return true;
    }
    void restoreQuickDeviceEmulationForTab(tabId)
      .then(() => setQuickDevicePhoneFrame(tabId, enabled))
      .then(sendResponse, error => sendResponse({ success: false, error: String(error) }));
    return true;
  }

  if (message.action === QUICK_DEVICE_SHELL_SET_ACTION) {
    const tabId = message.tabId;
    const deviceShell = message.deviceShell;
    if (typeof tabId !== 'number' || typeof deviceShell !== 'boolean') {
      sendResponse({ success: false, error: 'Invalid device shell request' });
      return true;
    }
    void restoreQuickDeviceEmulationForTab(tabId)
      .then(() => getQuickDeviceEmulationStateWithGlobalDefault(tabId))
      .then(state => {
        if (!state.active || !state.preset) throw new Error('No active device emulation');
        return setQuickDeviceSimulationWithAutoRuleSync({
          tabId,
          deviceSelection: {
            preset: state.preset,
            orientation: state.orientation ?? 'portrait',
            fitToWindow: state.fitToWindow ?? true,
            deviceShell,
            splitScreen: normalizeQuickDeviceSplitScreen(state.splitScreen),
          },
        });
      })
      .then(sendResponse)
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === QUICK_DEVICE_SPLIT_SCREEN_SET_ACTION) {
    const tabId = message.tabId;
    const splitScreen = message.splitScreen;
    if (typeof tabId !== 'number' || typeof splitScreen !== 'boolean') {
      sendResponse({ success: false, error: 'Invalid device split screen request' });
      return true;
    }
    void restoreQuickDeviceEmulationForTab(tabId)
      .then(() => getQuickDeviceEmulationStateWithGlobalDefault(tabId))
      .then(state => {
        if (!state.active || !state.preset) throw new Error('No active device emulation');
        return setQuickDeviceSimulationWithAutoRuleSync({
          tabId,
          deviceSelection: {
            preset: state.preset,
            orientation: state.orientation ?? 'portrait',
            fitToWindow: state.fitToWindow ?? true,
            deviceShell: state.deviceShell ?? true,
            splitScreen,
          },
        });
      })
      .then(sendResponse)
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === QUICK_DEVICE_EMULATION_CLEAR_ACTION) {
    const tabId = message.tabId;
    if (typeof tabId !== 'number') {
      sendResponse({ success: false, error: 'No browser tab found' });
      return true;
    }
    void setQuickDeviceSimulationWithAutoRuleSync({ tabId, deviceSelection: null })
      .then(sendResponse)
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === 'appProfileCatalogGet') {
    void getAppProfileCatalog().then(
      result => {
        updateQuickSimulationContextMenu(
          result.profiles.some(profile => profile.available !== false),
        );
        sendResponse({ success: true, ...result });
      },
      error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return true;
  }

  if (message.action === QUICK_APP_PROFILE_GET_ACTION) {
    const tabId = message.tabId;
    if (typeof tabId !== 'number') {
      sendResponse({ success: false, error: 'No browser tab found' });
      return true;
    }
    void (async () => {
      await restoreQuickDeviceEmulationForTab(tabId);
      const config = await getAppProfileForTab(tabId);
      const profile = config?.profile;
      const lastProfile = isQuickAppProfileName(profile)
        ? profile
        : await getRememberedQuickAppProfileForTab(tabId);
      const appVersion =
        config?.binding?.options.appVersion ?? config?.globals?.['__APP_VERSION__'] ?? null;
      const device = getQuickActiveDeviceContext(tabId);
      return {
        success: true,
        profile: isQuickAppProfileName(profile) ? profile : null,
        ...(lastProfile ? { lastProfile } : {}),
        appVersion,
        os: config ? (config.platform === 'Android' ? 'android' : 'ios') : device?.os,
      };
    })()
      .then(sendResponse)
      .catch(error => {
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return true;
  }

  if (message.action === QUICK_APP_PROFILE_SET_ACTION) {
    const tabId = message.tabId;
    const profile = message.profile;
    const deviceSelection = message.deviceSelection;
    const validDeviceSelection =
      deviceSelection === undefined || isQuickDeviceSelection(deviceSelection);
    if (
      typeof tabId !== 'number' ||
      (profile !== null && !isQuickAppProfileName(profile)) ||
      !validDeviceSelection
    ) {
      sendResponse({ success: false, error: 'Invalid App profile request' });
      return true;
    }
    void setQuickAppSimulationWithAutoRuleSync({
      tabId,
      profile,
      ...(message.appVersion ? { appVersion: message.appVersion } : {}),
      ...(deviceSelection ? { deviceSelection } : {}),
    })
      .then(sendResponse)
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  if (message.action === QUICK_APP_PROFILE_SET_VERSION_ACTION) {
    const tabId = message.tabId;
    const appVersion = message.appVersion;
    if (typeof tabId !== 'number' || typeof appVersion !== 'string') {
      sendResponse({ success: false, error: 'Invalid version request' });
      return true;
    }
    void runWithRestoredQuickDevice(tabId, async () => {
      const config = await getAppProfileForTab(tabId);
      const profile = config?.profile;
      if (!profile || !isQuickAppProfileName(profile)) {
        return { success: false, error: 'No active app profile' };
      }
      return runQuickSimulationUpdateWithAutoRuleSync(
        tabId,
        current => ({
          profile: current.profile,
          appVersion,
          deviceSelection: current.deviceSelection,
        }),
        async () => {
          await handleSetAppProfile(
            {
              tabId,
              enabled: true,
              profile,
              appVersion,
              os: config.platform === 'Android' ? 'android' : 'ios',
              deviceModel: config.binding?.options.deviceModel ?? config.globals.__DEVICE_MODEL__,
            },
            () => null,
            { current: config },
          );
          return {
            success: true,
            profile,
            appVersion,
            os: config.platform === 'Android' ? 'android' : 'ios',
          };
        },
      );
    })
      .then(sendResponse)
      .catch(error =>
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    return true;
  }

  return false;
}

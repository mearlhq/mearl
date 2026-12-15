/**
 * Shared logic for mobile device emulation
 *
 * Reused by both paths:
 * - extension: sends CDP commands via chrome.debugger.sendCommand
 * - native-host CDP backend: sends the same commands via the cdp-session client
 *
 * Both paths share the preset table, default derivation, and input validation so external behavior is identical.
 */

import type { BrowserDevicePresetName, BrowserEmulationOptions } from './browserActionProtocol.js';
import type { DeviceChromeViewConfig } from './deviceChromeView.js';

export interface DevicePreset {
  width: number;
  height: number;
  /** Orientation of the device's natural unfolded form; sizes are still stored as portrait width/height. */
  defaultOrientation?: 'portrait' | 'landscape';
  deviceScaleFactor: number;
  mobile: boolean;
  /** Whether touch events are enabled; follows mobile when unset */
  touch?: boolean;
  userAgent: string;
  platform: string;
  // Fields required by CDP UserAgentMetadata
  platformVersion: string;
  architecture: string;
  model: string;
  /** Portrait safe area for CSS env(safe-area-inset-*), in CSS px */
  safeAreaInsets: SafeAreaInsets;
  /** Landscape safe area; when unset, the portrait insets are rotated */
  landscapeSafeAreaInsets?: SafeAreaInsets;
  /** Device model exposed by the App container; independent of the CDP Client Hints model. */
  appProfileModel: string;
  /** App container OS paired with the device. */
  appProfileOs: 'ios' | 'android';
  /** iPad desktop Safari and the App WebView use different platform identifiers. */
  appProfileIosIdentity?: { uaPlatform: string; systemVersion: string; navigatorPlatform: 'iPad' };
  /** Physical appearance of the top of the screen in portrait. */
  appearance: DeviceAppearance;
}

export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type DeviceCutout = 'none' | 'dynamic-island' | 'notch' | 'side-camera';

export interface DeviceAppearance {
  cutout: DeviceCutout;
}

export interface ResolvedDeviceChromeConfig extends DeviceChromeViewConfig {
  safeAreaInsets: SafeAreaInsets;
}

/** Shared system-bar geometry for H5 containers and local mini-programs. */
export function getDeviceChromeViewConfig(
  emulation: ResolvedEmulationConfig,
): ResolvedDeviceChromeConfig {
  const platform =
    emulation.platform === 'Android' || emulation.platform === 'OpenHarmony' ? 'android' : 'ios';
  const sideBarWidth = getDeviceSideBarWidth(emulation.presetName, emulation.orientation);
  return {
    platform,
    statusBarHeight: sideBarWidth
      ? 0
      : emulation.orientation === 'landscape'
        ? 24
        : emulation.safeAreaInsets.top,
    bottomBarHeight: emulation.safeAreaInsets.bottom,
    ...(sideBarWidth ? { sideBarWidth } : {}),
    safeAreaInsets: { ...emulation.safeAreaInsets },
    cutout: platform === 'ios' ? emulation.appearance.cutout : 'none',
  };
}

const IPHONE_DUO_SIDE_BAR_WIDTH = 84;

/** Except in inner-screen portrait, Duo uses a vertical system bar and the business WebView avoids the right screen edge. */
export function getDeviceSideBarWidth(
  preset: BrowserDevicePresetName | undefined,
  orientation: 'portrait' | 'landscape',
): number {
  if (
    preset === 'iphone-duo-folded' ||
    (preset === 'iphone-duo-unfolded' && orientation === 'landscape')
  ) {
    return IPHONE_DUO_SIDE_BAR_WIDTH;
  }
  return 0;
}

// Safari 26 freezes the iPhone UA OS version at 18_6; the real OS version is conveyed via platform metadata.
const IPHONE_SAFARI_26_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
// Safari 27 keeps WebKit's frozen iPhone OS version segment; Duo keeps its iPhone identity on both screens.
const IPHONE_SAFARI_27_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';

// Chrome's reduced UA hides the Android version and model; full details come from User-Agent Client Hints.
const ANDROID_CHROME_152_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Mobile Safari/537.36';

// Current models follow vendor specs, system design sizes, and browser UAs; legacy models keep their original parameters for compatibility.
// Duo uses the Xcode device profile's render size; the vertical system bar reserves 84 CSS px for the business WebView.
export const DEVICE_PRESETS: Record<BrowserDevicePresetName, DevicePreset> = {
  'iphone-duo-folded': {
    width: 466,
    height: 678,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: IPHONE_SAFARI_27_USER_AGENT,
    platform: 'iPhone',
    platformVersion: '27.0',
    architecture: '',
    model: 'iPhone',
    safeAreaInsets: { top: 0, right: 84, bottom: 34, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 84, bottom: 21, left: 0 },
    appProfileModel: 'iPhone Duo',
    appProfileOs: 'ios',
    appearance: { cutout: 'side-camera' },
  },
  'iphone-duo-unfolded': {
    width: 669,
    height: 951,
    defaultOrientation: 'landscape',
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: IPHONE_SAFARI_27_USER_AGENT,
    platform: 'iPhone',
    platformVersion: '27.0',
    architecture: '',
    model: 'iPhone',
    safeAreaInsets: { top: 80, right: 0, bottom: 34, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 84, bottom: 34, left: 0 },
    appProfileModel: 'iPhone Duo',
    appProfileOs: 'ios',
    appearance: { cutout: 'none' },
  },
  'iphone-17-pro': {
    width: 402,
    height: 874,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: IPHONE_SAFARI_26_USER_AGENT,
    platform: 'iPhone',
    platformVersion: '26.0',
    architecture: '',
    model: 'iPhone',
    safeAreaInsets: { top: 62, right: 0, bottom: 34, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 62, bottom: 21, left: 62 },
    appProfileModel: 'iPhone 17 Pro',
    appProfileOs: 'ios',
    appearance: { cutout: 'dynamic-island' },
  },
  'iphone-17e': {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: IPHONE_SAFARI_26_USER_AGENT,
    platform: 'iPhone',
    platformVersion: '26.0',
    architecture: '',
    model: 'iPhone',
    safeAreaInsets: { top: 47, right: 0, bottom: 34, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 47, bottom: 21, left: 47 },
    appProfileModel: 'iPhone 17e',
    appProfileOs: 'ios',
    appearance: { cutout: 'notch' },
  },
  'pixel-11': {
    width: 412,
    height: 923,
    deviceScaleFactor: 2.625,
    mobile: true,
    userAgent: ANDROID_CHROME_152_USER_AGENT,
    platform: 'Android',
    platformVersion: '17',
    architecture: 'arm',
    model: 'Pixel 11',
    safeAreaInsets: { top: 30, right: 0, bottom: 24, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 24, bottom: 0, left: 24 },
    appProfileModel: 'Pixel 11',
    appProfileOs: 'android',
    appearance: { cutout: 'none' },
  },
  'ipad-mini-a17-pro': {
    width: 744,
    height: 1133,
    deviceScaleFactor: 2,
    // iPad Safari uses a desktop-class UA by default but keeps real touch capability.
    mobile: false,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    platform: 'macOS',
    platformVersion: '10.15.7',
    architecture: 'x86',
    model: '',
    safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 24, bottom: 20, left: 24 },
    appProfileModel: 'iPad mini (A17 Pro)',
    appProfileOs: 'ios',
    appProfileIosIdentity: {
      uaPlatform: 'iPad; CPU OS 18_6 like Mac OS X',
      systemVersion: '26.0',
      navigatorPlatform: 'iPad',
    },
    appearance: { cutout: 'none' },
  },
  'galaxy-s26': {
    width: 360,
    height: 780,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: ANDROID_CHROME_152_USER_AGENT,
    platform: 'Android',
    platformVersion: '16',
    architecture: 'arm',
    model: 'SM-S942B',
    safeAreaInsets: { top: 30, right: 0, bottom: 24, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 24, bottom: 0, left: 24 },
    appProfileModel: 'SM-S942B',
    appProfileOs: 'android',
    appearance: { cutout: 'none' },
  },
  'pura-x-max': {
    // A single viewport covers the unfolded inner screen; in landscape it is the device's usual 939 × 664 vp form.
    width: 664,
    height: 939,
    deviceScaleFactor: 2.75,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (Phone;OpenHarmony 6.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 ArkWeb/6.0.0.42 Mobile',
    platform: 'OpenHarmony',
    platformVersion: '6.0',
    architecture: '',
    model: 'HUAWEI Pura X Max',
    safeAreaInsets: { top: 30, right: 0, bottom: 24, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 24, bottom: 0, left: 24 },
    appProfileModel: 'HUAWEI Pura X Max',
    appProfileOs: 'android',
    appearance: { cutout: 'none' },
  },
  'iphone-15-pro': {
    width: 393,
    height: 852,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    platformVersion: '17.0',
    architecture: '',
    model: 'iPhone',
    safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 59, bottom: 21, left: 59 },
    appProfileModel: 'iPhone 15 Pro',
    appProfileOs: 'ios',
    appearance: { cutout: 'dynamic-island' },
  },
  'iphone-se': {
    width: 375,
    height: 667,
    deviceScaleFactor: 2,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    platformVersion: '16.0',
    architecture: '',
    model: 'iPhone',
    safeAreaInsets: { top: 20, right: 0, bottom: 0, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    appProfileModel: 'iPhone SE',
    appProfileOs: 'ios',
    appearance: { cutout: 'none' },
  },
  'pixel-8': {
    width: 412,
    height: 915,
    deviceScaleFactor: 2.625,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    platform: 'Android',
    platformVersion: '14',
    architecture: '',
    model: 'Pixel 8',
    safeAreaInsets: { top: 30, right: 0, bottom: 24, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 24, bottom: 0, left: 24 },
    appProfileModel: 'Pixel 8',
    appProfileOs: 'android',
    appearance: { cutout: 'none' },
  },
  'ipad-mini': {
    width: 768,
    height: 1024,
    deviceScaleFactor: 2,
    // Current iPad Safari UA is desktop class by default; set the mobile flag to false to match real devices
    mobile: false,
    touch: true,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    platform: 'macOS',
    platformVersion: '10.15.7',
    architecture: 'x86',
    model: '',
    safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 24, bottom: 20, left: 24 },
    appProfileModel: 'iPad mini',
    appProfileOs: 'ios',
    appProfileIosIdentity: {
      uaPlatform: 'iPad; CPU OS 17_0 like Mac OS X',
      systemVersion: '17.0',
      navigatorPlatform: 'iPad',
    },
    appearance: { cutout: 'none' },
  },
  'galaxy-s23': {
    width: 360,
    height: 780,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    platform: 'Android',
    platformVersion: '14',
    architecture: '',
    model: 'SM-S911B',
    safeAreaInsets: { top: 30, right: 0, bottom: 24, left: 0 },
    landscapeSafeAreaInsets: { top: 0, right: 24, bottom: 0, left: 24 },
    appProfileModel: 'SM-S911B',
    appProfileOs: 'android',
    appearance: { cutout: 'none' },
  },
};

export interface ResolvedEmulationConfig {
  width: number;
  height: number;
  deviceScaleFactor: number;
  scale?: number;
  mobile: boolean;
  userAgent: string;
  platform: string;
  platformVersion: string;
  architecture: string;
  model: string;
  touch: boolean;
  orientation: 'portrait' | 'landscape';
  safeAreaInsets: SafeAreaInsets;
  appearance: DeviceAppearance;
  presetName?: BrowserDevicePresetName;
}

export interface SetDeviceEmulationInput extends BrowserEmulationOptions {
  enabled: boolean;
}

/**
 * Normalizes external input plus the preset table into a config that can be sent to CDP directly.
 * Throws an Error on validation failure, stating what is missing or which preset does not exist.
 *
 * `enabled: false` does not come through here; callers should send the clear commands directly.
 */
export function resolveEmulationConfig(input: SetDeviceEmulationInput): ResolvedEmulationConfig {
  if (input.preset && !(input.preset in DEVICE_PRESETS)) {
    throw new Error(
      `set_device_emulation: unknown preset "${input.preset}". ` +
        `Available: ${Object.keys(DEVICE_PRESETS).join(', ')}`,
    );
  }

  const preset = input.preset ? DEVICE_PRESETS[input.preset] : undefined;

  const width = input.width ?? preset?.width;
  const height = input.height ?? preset?.height;
  if (!width || !height) {
    throw new Error(
      'set_device_emulation: must provide either "preset" or both "width" and "height"',
    );
  }

  const mobile = input.mobile ?? preset?.mobile ?? true;
  const orientation: 'portrait' | 'landscape' =
    input.orientation ?? preset?.defaultOrientation ?? 'portrait';
  const scale = input.scale ?? 1;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error('set_device_emulation: "scale" must be a finite positive number');
  }

  // Swap width/height for landscape (after overrides, so user-supplied width/height are in portrait terms)
  const [finalWidth, finalHeight] = orientation === 'landscape' ? [height, width] : [width, height];

  const userAgent = input.userAgent ?? preset?.userAgent ?? '';
  if (!userAgent) {
    throw new Error(
      'set_device_emulation: "userAgent" is required when no preset is used (preset supplies a default)',
    );
  }

  const safeAreaInsets =
    orientation === 'landscape'
      ? (preset?.landscapeSafeAreaInsets ?? {
          top: preset?.safeAreaInsets.left ?? 0,
          right: preset?.safeAreaInsets.top ?? 0,
          bottom: preset?.safeAreaInsets.right ?? 0,
          left: preset?.safeAreaInsets.bottom ?? 0,
        })
      : (preset?.safeAreaInsets ?? { top: 0, right: 0, bottom: 0, left: 0 });
  const appearance: DeviceAppearance = {
    cutout: orientation === 'landscape' ? 'none' : (preset?.appearance.cutout ?? 'none'),
  };

  return {
    width: finalWidth,
    height: finalHeight,
    deviceScaleFactor: input.deviceScaleFactor ?? preset?.deviceScaleFactor ?? (mobile ? 2 : 1),
    scale,
    mobile,
    userAgent,
    platform: preset?.platform ?? (mobile ? 'iPhone' : 'macOS'),
    platformVersion: preset?.platformVersion ?? '',
    architecture: preset?.architecture ?? '',
    model: preset?.model ?? '',
    touch: input.touch ?? preset?.touch ?? mobile,
    orientation,
    safeAreaInsets,
    appearance,
    presetName: input.preset,
  };
}

export interface CdpCommand {
  method: string;
  params: Record<string, unknown>;
  /** Experimental CDP capabilities can be safely skipped when missing in older Chrome */
  optional?: boolean;
}

export type DeviceEnvironmentConfig = Omit<
  ResolvedEmulationConfig,
  'width' | 'height' | 'deviceScaleFactor' | 'scale' | 'presetName'
>;

/** Builds device-environment commands that do not take over the viewport, for combining adaptive mode with the DevTools device toolbar. */
export function buildEnableDeviceEnvironmentCommands(
  config: DeviceEnvironmentConfig,
): CdpCommand[] {
  const safeAreaInsets = config.safeAreaInsets ?? { top: 0, right: 0, bottom: 0, left: 0 };
  return [
    {
      method: 'Emulation.setUserAgentOverride',
      params: {
        userAgent: config.userAgent,
        platform: config.platform,
        userAgentMetadata: {
          mobile: config.mobile,
          platform: config.platform,
          platformVersion: config.platformVersion,
          architecture: config.architecture,
          model: config.model,
        },
      },
    },
    {
      method: 'Emulation.setTouchEmulationEnabled',
      params: config.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
    },
    // Make Input.dispatchMouseEvent emit touch events so swiper/fastclick recognize them
    {
      method: 'Emulation.setEmitTouchEventsForMouse',
      params: { enabled: config.touch, configuration: 'mobile' },
    },
    {
      method: 'Emulation.setSafeAreaInsetsOverride',
      params: {
        insets: {
          top: safeAreaInsets.top,
          topMax: safeAreaInsets.top,
          right: safeAreaInsets.right,
          rightMax: safeAreaInsets.right,
          bottom: safeAreaInsets.bottom,
          bottomMax: safeAreaInsets.bottom,
          left: safeAreaInsets.left,
          leftMax: safeAreaInsets.left,
        },
      },
      optional: true,
    },
  ];
}

/** Builds the CDP command sequence that enables emulation; both sides just send it in order */
export function buildEnableEmulationCommands(config: ResolvedEmulationConfig): CdpCommand[] {
  return [
    {
      method: 'Emulation.setDeviceMetricsOverride',
      params: {
        width: config.width,
        height: config.height,
        screenWidth: config.width,
        screenHeight: config.height,
        deviceScaleFactor: config.deviceScaleFactor,
        scale: config.scale ?? 1,
        ...((config.scale ?? 1) !== 1 ? { dontSetVisibleSize: true } : {}),
        mobile: config.mobile,
        screenOrientation: {
          type: config.orientation === 'landscape' ? 'landscapePrimary' : 'portraitPrimary',
          angle: config.orientation === 'landscape' ? 90 : 0,
        },
      },
    },
    // Synthetic zoom does not change Chrome's visible area; the area size must match the scaled device display.
    ...((config.scale ?? 1) !== 1
      ? [
          {
            method: 'Emulation.setVisibleSize',
            params: {
              width: Math.max(1, Math.round(config.width * (config.scale ?? 1))),
              height: Math.max(1, Math.round(config.height * (config.scale ?? 1))),
            },
          },
        ]
      : []),
    ...buildEnableDeviceEnvironmentCommands(config),
  ];
}

/** Builds the CDP command sequence that clears emulation */
export function buildDisableEmulationCommands(): CdpCommand[] {
  return [
    { method: 'Emulation.clearDeviceMetricsOverride', params: {} },
    { method: 'Emulation.setUserAgentOverride', params: { userAgent: '' } },
    { method: 'Emulation.setTouchEmulationEnabled', params: { enabled: false } },
    { method: 'Emulation.setEmitTouchEventsForMouse', params: { enabled: false } },
    {
      method: 'Emulation.setSafeAreaInsetsOverride',
      params: { insets: {} },
      optional: true,
    },
  ];
}

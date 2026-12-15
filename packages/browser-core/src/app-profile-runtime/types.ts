import type {
  AppProfileBinding,
  AppProfilePolicies,
  AppProfileSetting,
} from '../appProfileDefinition.js';
import type { BrowserDevicePresetName } from '../browserActionProtocol.js';
import type { DeviceCutout } from '../deviceEmulation.js';

/** Bridge call style, matching one-to-one the in-app calling conventions used by page adapters. */
export type AppBridgeStyle = string;

export interface AppBridgeSpec {
  global: string;
  style: AppBridgeStyle;
  /** Keeps the bridge leaves when page scripts reset the global object, while accepting other APIs on the page object. */
  persistent?: boolean;
}

/** Provider-defined identifier, interpreted by its installed page runtime. */
export type AppBridgeBehavior = string;

/** Maps bridge method names to normalized actions. Namespaced bridges use `Class.method`; others use the api name. */
export interface BridgeActionMap {
  open: string[];
  close: string[];
  title: string[];
  navigationBar?: string[];
  statusBar?: string[];
  systemInfo: string[];
  protocol: string[];
  kvGet?: string[];
  kvSet?: string[];
  kvDelete?: string[];
  pageContext?: string[];
  responses?: Record<string, unknown>;
  behaviors?: Record<string, AppBridgeBehavior>;
  noop: string[];
  silent?: string[];
}

export interface AppSchemeRule {
  match: string;
  /** The rule applies only when the target or current page host matches these root domains. */
  hostSuffixes?: string[];
  param?: string;
  /** Keeps path/query/hash of the H5 address decoded from the parameter and projects it onto the current page origin. */
  useCurrentOrigin?: boolean;
  targetPath?: string;
  targetHostPrefix?: string;
  targetParams?: Record<string, string>;
}

export interface AppMiniProgramPaymentRoute {
  /** Pathname of the mini-program payment relay page. */
  pathname: string;
  /** Restricts the business root domain so same-named mini-program routes are not taken over by other projects. */
  hostSuffixes?: string[];
  /** Payment bridge input as a JSON string. */
  paymentParamsParam: string;
  /** Payment-success redirect parameters read in order; a later one is used when the earlier is empty. */
  successUrlParams: string[];
  /** Payment-failure or cancel redirect parameters read in order. */
  failureUrlParams: string[];
  /** Parameter name used to write the payment success result into the redirect URL. */
  successResultParam?: string;
  /** Default parameters passed through from the payment page route to the redirect URL. */
  forwardParams?: string[];
  /** Projects the redirect H5's path/query/hash onto the current page origin. */
  useCurrentOrigin?: boolean;
}

export type AppMiniProgramMessageAction = 'stageBackData' | 'closeAll';

export interface AppMiniProgramMessageRule {
  /** The type sent by H5 via wx.miniProgram.postMessage. */
  type: string;
  /** The container provides only limited page-stack actions; business message names are mapped by the profile. */
  action: AppMiniProgramMessageAction;
  /** Restricts the H5 root domains allowed to send messages. */
  hostSuffixes?: string[];
}

export type AppMiniProgramNativeAction = 'navigateMiniProgram' | 'subscribeMessage';

export interface AppMiniProgramNativeRoute {
  /** Pathname of the mini-program page that hosts native capabilities. */
  pathname: string;
  /** Fixed native actions this page may emulate; the action name is read from the URL's action parameter. */
  actions: AppMiniProgramNativeAction[];
  /** Restricts the business root domain so same-named pages of other mini-programs are not taken over. */
  hostSuffixes?: string[];
}

/** Mini-program container rules are grouped here to avoid adding top-level config for each business page. */
export interface AppMiniProgramConfig {
  paymentRoutes?: AppMiniProgramPaymentRoute[];
  nativeRoutes?: AppMiniProgramNativeRoute[];
  messageRules?: AppMiniProgramMessageRule[];
}

export interface AppImagePickerConfig {
  schemes: string[];
  api: string;
  version: string;
  fcId: string;
  fcGroup: string;
  uploadUrlFunction: string;
  prefix: string;
  region: string;
}

export interface AppOverlayConfig {
  /** Maximum CSS pixel width of the half-sheet; still bounded by the viewport and the maxWidth ratio parameter. */
  maxWidthPx?: number;
  /** Client version from which the max-width limit applies; applies to all versions when unset. */
  maxWidthMinAppVersion?: string;
  enabledParam: string;
  topRatioParam: string;
  /** Parameter for the sheet height as a fraction of the screen; use either this or topRatioParam. */
  heightRatioParam?: string;
  radiusParam: string;
  maskAlphaParam: string;
  tapCloseParam: string;
  /** On mask dismissal, trigger the close control inside the current WebView first to reuse the page's own callback logic. */
  tapCloseSelectors?: string[];
  /** A mask click only exits the current WebView, without invoking the page close control or open callback. */
  silentTapClose?: boolean;
  defaultTopRatio: number;
  defaultRadius: number;
  defaultMaskAlpha: number;
  defaultTapClose: boolean;
}

export interface AppNativeBackConfig {
  /** Document event triggered by the native back key. */
  event?: string;
  /** When it returns true the page handles back itself, then event is dispatched. */
  controlFunction?: string;
  /** Window function called directly by the native back key. */
  handler?: string;
}

export interface AppLayerUrlProxyConfig {
  sourceHostPrefix: string;
  pathPrefix: string;
  targetHostSuffixes: string[];
  defaultTargetHost?: string;
}

export interface AppTitleBarConfig {
  navigationBarHeight: number;
  backgroundColor: string;
  textColor: string;
  hiddenPathnames?: string[];
  statusBarBackgroundColors?: Record<string, string>;
  hostStyles?: AppTitleBarHostStyle[];
}

export interface AppTitleBarHostStyle {
  /** Matches this host and all its subdomains; the configured value has no leading dot. */
  hostSuffix: string;
  titleBarBackgroundColor?: string;
  statusBarBackgroundColor?: string;
}

export interface AppSafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Device appearance snapshot used by the App runtime, avoiding inferring physical traits from model strings. */
export interface AppDeviceAppearance {
  preset: BrowserDevicePresetName;
  orientation: 'portrait' | 'landscape';
  cutout: DeviceCutout;
}

export interface AppRootContainerCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
}

export interface AppRootContainerConfig {
  enabled: boolean;
  initialCookies?: AppRootContainerCookie[];
  /** Keeps the root page in the landscape device shell and presents later business WebViews on the right half. */
  splitScreen?: boolean;
}

/** Accepted host modules are referenced by digest; their code stays in the browser resource store. */
export interface AppProfileHostCapabilities {
  modules: Record<
    string,
    { sha256: string; revision: string; handlers: string[]; config?: Record<string, unknown> }
  >;
  bindings: Record<string, { module: string; handler: string }>;
}

/** Runtime config injected into the page; can be transported via Server-Timing or a CDP new-document script. */
export interface InjectedAppProfileConfig {
  hostCapabilities?: AppProfileHostCapabilities;
  pageRuntime?: { id: string; sha256: string };
  binding?: AppProfileBinding;
  policies?: AppProfilePolicies;
  settings?: AppProfileSetting[];
  settingsUi?: 'runtime';
  settingsGroup?: string;
  profile: string;
  label: string;
  globals: Record<string, string>;
  bridges: AppBridgeSpec[];
  activeEvents: string[];
  maxTouchPoints: number;
  statusBarHeight: number;
  safeAreaInsets?: AppSafeAreaInsets;
  /** Optional, for compatibility with persisted configs that lack a device appearance snapshot. */
  deviceAppearance?: AppDeviceAppearance;
  userAgent: string;
  navigatorPlatform: string;
  platform: string;
  systemVersion: string;
  clientType: string;
  language: string;
  actions: BridgeActionMap;
  schemes: AppSchemeRule[];
  miniProgram?: AppMiniProgramConfig;
  imagePicker?: AppImagePickerConfig;
  overlay?: AppOverlayConfig;
  /** When the URL parameter is truthy, replaces the current business layer with a new WebView. */
  popBeforeOpenParam?: string;
  /** Document event dispatched when a cross-WebView message reaches the opener. */
  messageEvent?: string;
  nativeBack?: AppNativeBackConfig;
  layerUrlProxy?: AppLayerUrlProxyConfig;
  urlSyncHostSuffixes?: string[];
  animationMs?: number;
  runtimeOptions?: Record<string, unknown>;
  titleBar?: AppTitleBarConfig;
  rootContainer?: AppRootContainerConfig;
  simulateSystemBars?: boolean;
  /** The physical status bar and bottom action area are rendered by a separate device runtime; this runtime keeps only the client navigation bar. */
  externalDeviceChrome?: boolean;
}

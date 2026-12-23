/**
 * 扩展配置类型定义和工具函数
 */

import { DEFAULT_QUERY_PRESETS, type UrlQueryPreset } from './urlQueryPresets';
import { toError } from './errors';
import { AGENT_ACCESS_PREFERENCE, readAgentAccess } from '../../../shared/agentAccess';
import {
  getBrowserRequestUiState,
  ensureBrowserRequestUiState,
  subscribeBrowserRequestUi,
  updateBrowserRequestUiPreference,
} from './browserRequestUiState';
import {
  EXTERNAL_SERVICE_KEYS,
  SERVICE_DEFAULTS_CACHE_KEY,
  SERVICE_DEFAULTS_REFRESH_ACTION,
  EXTERNAL_SERVICE_UPDATE_ACTION,
  isServiceSettingKey,
  readServiceDefaultsCache,
  isValidServiceDefaultsCache,
  resolveAllExternalServices,
  type ExternalServiceConfig,
} from '../../../shared/externalServices';

export type Language = 'zh_CN' | 'en';

export type GlobalTranslationTarget = 'none' | 'en' | 'zh-TW';

export interface ExtensionConfig extends ExternalServiceConfig {
  language: Language;
  sseMonitoringEnabled: boolean;
  agentEnabled: boolean;
  agentPreventForeground: boolean;
  agentDedicatedWindow: boolean;
  agentFloatingButtonEnabled: boolean;
  globalTranslation: GlobalTranslationTarget;
  cloudServerUrl?: string;
  /** 动态服务开关映射（包含所有由能力包声明的 *Enabled 开关） */
  services: Record<string, boolean>;
  /** URL query 快捷参数预设，用户可自定义增删 */
  queryPresets: UrlQueryPreset[];
  /** 已向该用户呈现过的内置预设 id，用于新内置项自动补入而不复活已删除项 */
  seenBuiltinPresetIds: string[];
}

export const DEFAULT_CONFIG: ExtensionConfig = {
  language: 'zh_CN',
  sseMonitoringEnabled: true,
  agentEnabled: true,
  agentPreventForeground: true,
  agentDedicatedWindow: false,
  agentFloatingButtonEnabled: false,
  globalTranslation: 'none',
  accountsEnabled: false,
  requestCasesEnabled: false,
  requestMetadataEnabled: false,
  requestImportEnabled: false,
  trackingMetadataEnabled: false,
  services: {},
  queryPresets: DEFAULT_QUERY_PRESETS,
  // 已展示记录只允许补入新内置项，尊重用户删除已有项的选择。
  seenBuiltinPresetIds: [],
};

/**
 * 获取扩展配置
 */
export const getConfig = async ({
  localOnly = false,
  extraServiceKeys = [],
}: { localOnly?: boolean; extraServiceKeys?: Iterable<string> } = {}): Promise<ExtensionConfig> => {
  const [requestUi, cache] = await Promise.all([
    localOnly ? Promise.resolve(getBrowserRequestUiState()) : ensureBrowserRequestUiState(),
    readServiceDefaultsCache(),
  ]);
  const cachedServiceKeys = isValidServiceDefaultsCache(cache) ? Object.keys(cache.services) : [];
  const allServiceKeys = new Set<string>([
    ...EXTERNAL_SERVICE_KEYS,
    ...cachedServiceKeys,
    ...extraServiceKeys,
    ...(requestUi.definition ? [requestUi.definition.setting.key] : []),
  ]);
  // 自动默认值不能作为 storage.get 的回退值，否则无法识别用户偏好是否存在。
  const defaults: Record<string, unknown> = {
    ...DEFAULT_CONFIG,
    cloudServerUrl: undefined,
  };
  delete defaults.services;
  for (const key of allServiceKeys) {
    if (isServiceSettingKey(key)) defaults[key] = null;
  }
  const items = await new Promise<Partial<ExtensionConfig> & Record<string, unknown>>(resolve => {
    chrome.storage.sync.get(defaults, stored => resolve(stored));
  });
  // 首屏使用已安装默认值；后台刷新通过 storage.onChanged 更新已打开的页面。
  if (!localOnly) {
    void Promise.resolve(
      chrome.runtime.sendMessage({ action: SERVICE_DEFAULTS_REFRESH_ACTION }),
    ).catch(() => {});
  }
  const preference = requestUi.definition ? items[requestUi.definition.setting.key] : false;
  const resolvedServices = resolveAllExternalServices(items, cache, allServiceKeys);
  const metadataDefault =
    !!requestUi.definition &&
    isValidServiceDefaultsCache(cache) &&
    cache.services?.[requestUi.definition.setting.key] === true;
  const requestMetadataEnabled =
    !!requestUi.selected && (typeof preference === 'boolean' ? preference : metadataDefault);
  if (requestUi.definition) {
    resolvedServices[requestUi.definition.setting.key] = requestMetadataEnabled;
  }
  resolvedServices.requestMetadataEnabled = requestMetadataEnabled;
  return {
    ...DEFAULT_CONFIG,
    ...items,
    accountsEnabled: resolvedServices.accountsEnabled === true,
    requestCasesEnabled: resolvedServices.requestCasesEnabled === true,
    requestImportEnabled: resolvedServices.requestImportEnabled === true,
    trackingMetadataEnabled: resolvedServices.trackingMetadataEnabled === true,
    requestMetadataEnabled,
    services: resolvedServices,
    agentEnabled: await readAgentAccess(undefined, items.agentEnabled),
  };
};

/** 仅保存用户修改的字段；外部服务偏好由后台按当前默认值归一化。 */
export const updateConfig = async (config: Partial<ExtensionConfig>): Promise<void> => {
  const values: Record<string, unknown> = { ...config };
  const services: Record<string, boolean> = {};
  if (values.services && typeof values.services === 'object' && !Array.isArray(values.services)) {
    for (const [key, enabled] of Object.entries(values.services as Record<string, unknown>)) {
      if (isServiceSettingKey(key) && typeof enabled === 'boolean') services[key] = enabled;
    }
  }
  delete values.services;
  if (typeof values.agentEnabled === 'boolean') {
    await chrome.storage.local.set({ [AGENT_ACCESS_PREFERENCE]: values.agentEnabled });
    delete values.agentEnabled;
  }
  const requestUiState = getBrowserRequestUiState();
  const requestUiKey = requestUiState.definition?.setting.key;
  if (typeof values.requestMetadataEnabled === 'boolean' && requestUiState.selected) {
    await updateBrowserRequestUiPreference(values.requestMetadataEnabled);
    delete values.requestMetadataEnabled;
    if (requestUiKey) delete services[requestUiKey];
  } else if (
    requestUiKey &&
    typeof services[requestUiKey] === 'boolean' &&
    requestUiState.selected
  ) {
    await updateBrowserRequestUiPreference(services[requestUiKey]);
    delete services[requestUiKey];
    delete values.requestMetadataEnabled;
  }
  for (const key of EXTERNAL_SERVICE_KEYS) {
    if (typeof values[key] === 'boolean') services[key] = values[key] as boolean;
    delete values[key];
  }
  if (Object.keys(services).length) {
    const response = await chrome.runtime.sendMessage({
      action: EXTERNAL_SERVICE_UPDATE_ACTION,
      patch: services,
    });
    if (!response?.success)
      throw new Error(response?.error || 'Failed to save service preferences');
  }
  if (!Object.keys(values).length) return;
  await new Promise<void>((resolve, reject) => {
    chrome.storage.sync.set(values, () => {
      if (chrome.runtime.lastError) reject(toError(chrome.runtime.lastError));
      else resolve();
    });
  });
};

/**
 * 监听配置变化
 */
export const onConfigChange = (
  callback: (config: Partial<ExtensionConfig>) => void,
  { extraServiceKeys = [] }: { extraServiceKeys?: Iterable<string> } = {},
): (() => void) => {
  let revision = 0;
  let disposed = false;
  const refreshServices = async () => {
    const currentRevision = ++revision;
    const config = await getConfig({ extraServiceKeys });
    if (disposed || currentRevision !== revision) return;
    callback({
      agentEnabled: config.agentEnabled,
      accountsEnabled: config.accountsEnabled,
      requestCasesEnabled: config.requestCasesEnabled,
      requestMetadataEnabled: config.requestMetadataEnabled,
      requestImportEnabled: config.requestImportEnabled,
      trackingMetadataEnabled: config.trackingMetadataEnabled,
      services: config.services,
    });
  };
  const listener = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
    if (
      (areaName === 'local' && changes[AGENT_ACCESS_PREFERENCE]) ||
      (areaName === 'sync' && changes.agentEnabled)
    )
      void refreshServices();
    if (areaName === 'session' && changes[SERVICE_DEFAULTS_CACHE_KEY]) {
      void refreshServices();
      return;
    }
    if (areaName !== 'sync') return;
    const configChanges: Partial<ExtensionConfig> = {};
    const keys = [...Object.keys(DEFAULT_CONFIG), 'cloudServerUrl'] as (keyof ExtensionConfig)[];
    for (const key of keys) {
      if (
        key === 'agentEnabled' ||
        key === 'services' ||
        EXTERNAL_SERVICE_KEYS.some(service => service === key) ||
        !changes[key]
      )
        continue;
      Object.assign(configChanges, { [key]: changes[key].newValue ?? DEFAULT_CONFIG[key] });
    }
    if (Object.keys(configChanges).length) callback(configChanges);
    if (
      Object.keys(changes).some(key => isServiceSettingKey(key)) ||
      (getBrowserRequestUiState().definition &&
        changes[getBrowserRequestUiState().definition!.setting.key])
    )
      void refreshServices();
  };
  const handleResume = () => {
    void refreshServices();
  };
  chrome.storage.onChanged.addListener(listener);
  const unsubscribeUi = subscribeBrowserRequestUi(() => {
    void refreshServices();
  });
  window.addEventListener('focus', handleResume);
  window.addEventListener('online', handleResume);
  // 订阅时重读默认值，接收 bootstrap 与页面挂载之间完成的刷新。
  void refreshServices();
  return () => {
    disposed = true;
    chrome.storage.onChanged.removeListener(listener);
    unsubscribeUi();
    window.removeEventListener('focus', handleResume);
    window.removeEventListener('online', handleResume);
  };
};

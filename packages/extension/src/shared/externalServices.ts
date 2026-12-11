export const EXTERNAL_SERVICE_KEYS = [
  'accountsEnabled',
  'requestCasesEnabled',
  'requestMetadataEnabled',
  'requestImportEnabled',
  'trackingMetadataEnabled',
] as const;
export type ExternalServiceKey = (typeof EXTERNAL_SERVICE_KEYS)[number];
export type ExternalServiceConfig = Record<ExternalServiceKey, boolean>;

const RESERVED_SERVICE_KEYS = new Set([
  'agentEnabled',
  'sseMonitoringEnabled',
  'agentFloatingButtonEnabled',
]);
const SERVICE_KEY_PATTERN = /^[a-z][a-zA-Z0-9_-]{0,72}Enabled$/;

export function isServiceSettingKey(key: string): boolean {
  return SERVICE_KEY_PATTERN.test(key) && !RESERVED_SERVICE_KEYS.has(key);
}

export const SERVICE_DEFAULTS_CACHE_KEY = 'external-service-defaults';
export const SERVICE_DEFAULTS_REFRESH_ACTION = 'refreshExternalServiceDefaults';
export const EXTERNAL_SERVICE_UPDATE_ACTION = 'updateExternalServicePreferences';

export interface ServiceDefaultsCache {
  services: Record<string, boolean>;
}

export function isValidServiceDefaultsCache(value: unknown): value is ServiceDefaultsCache {
  if (!value || typeof value !== 'object') return false;
  const services = (value as ServiceDefaultsCache).services;
  return (
    !!services &&
    typeof services === 'object' &&
    !Array.isArray(services) &&
    Object.values(services).every(enabled => typeof enabled === 'boolean')
  );
}

export function resolveExternalServices(
  preferences: Partial<ExternalServiceConfig>,
  cache: unknown,
): ExternalServiceConfig {
  const services = isValidServiceDefaultsCache(cache) ? cache.services : {};
  return Object.fromEntries(
    EXTERNAL_SERVICE_KEYS.map(key => [
      key,
      typeof preferences[key] === 'boolean' ? preferences[key] : services[key] === true,
    ]),
  ) as ExternalServiceConfig;
}

export function resolveAllExternalServices(
  preferences: Record<string, unknown>,
  cache: unknown,
  extraKeys: Iterable<string> = [],
): Record<string, boolean> {
  const defaults = isValidServiceDefaultsCache(cache) ? cache.services : {};
  const keys = new Set<string>([...EXTERNAL_SERVICE_KEYS, ...Object.keys(defaults), ...extraKeys]);
  const resolved: Record<string, boolean> = {};
  for (const key of keys) {
    if (!isServiceSettingKey(key)) continue;
    resolved[key] =
      typeof preferences[key] === 'boolean'
        ? (preferences[key] as boolean)
        : defaults[key] === true;
  }
  return resolved;
}

export async function readServiceDefaultsCache(): Promise<unknown> {
  try {
    const stored = await chrome.storage.session.get(SERVICE_DEFAULTS_CACHE_KEY);
    return stored[SERVICE_DEFAULTS_CACHE_KEY];
  } catch {
    return undefined;
  }
}

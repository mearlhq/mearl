import { BundleError } from './bundle.js';
import type { BrowserUiText } from './requestUi.js';

export const RESERVED_SERVICE_SETTINGS = new Set([
  'agentEnabled',
  'sseMonitoringEnabled',
  'agentFloatingButtonEnabled',
]);
const serviceSettingPattern = /^[a-z][a-zA-Z0-9_-]{0,72}Enabled$/;

export function validateServiceSettingKey(
  value: unknown,
  message = 'Invalid service setting',
): string {
  if (
    typeof value !== 'string' ||
    !serviceSettingPattern.test(value) ||
    RESERVED_SERVICE_SETTINGS.has(value)
  )
    throw new BundleError('BUNDLE_INVALID', message);
  return value;
}

export interface ExtensionFieldDecorator {
  target: 'queryParam' | 'requestHeader' | 'responseHeader';
  name: string;
  kind: 'linkTemplate' | 'metadataLookup' | 'copyBadge';
  setting?: string;
  template?: string;
  title?: BrowserUiText;
  windowMs?: number;
  operation?: string;
  copyable?: boolean;
  headerCopy?: boolean;
  copyTitle?: BrowserUiText;
}

import { BundleError } from './bundle.js';
import { clonePresetDefaults, isJsonObject } from './manifest.js';

export interface BrowserUiText {
  en: string;
  zh_CN?: string;
}

export interface BrowserRequestDetailRow {
  label: string;
  value: string;
  href?: string;
  title?: string;
  actionLabel?: string;
}

export interface BrowserRequestDetail {
  displayValue: string;
  jumpUrl: string;
  maintainerDisplayValue?: string;
  maintainerTitle?: string;
  rows?: BrowserRequestDetailRow[];
}

function invalid(message: string): never {
  throw new BundleError('BUNDLE_INVALID', message);
}

function fields(value: unknown, names: string[]): asserts value is Record<string, unknown> {
  if (!isJsonObject(value) || Object.keys(value).some(key => !names.includes(key)))
    invalid('Invalid request UI structure');
}

export function validateBrowserUiText(value: unknown): void {
  fields(value, ['en', 'zh_CN']);
  if (
    typeof value.en !== 'string' ||
    !value.en.trim() ||
    Object.values(value).some(
      entry => typeof entry !== 'string' || entry.length > 1024 || !entry.trim(),
    )
  )
    invalid('Request UI text requires bounded translations');
}

export function browserUiHttpUrl(
  value: unknown,
  options: { allowFragment?: boolean } = {},
): string {
  if (typeof value !== 'string' || value.length > 4096) invalid('Invalid request UI URL');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    invalid('Invalid request UI URL');
  }
  if (
    url.username ||
    url.password ||
    (!options.allowFragment && url.hash) ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  )
    invalid('Request UI requires credential-free HTTPS or loopback URLs');
  return url.href;
}

export function browserUiText(value: BrowserUiText, locale: string): string {
  return /^zh(?:[-_]CN)?$/i.test(locale) && value.zh_CN ? value.zh_CN : value.en;
}

export function browserRequestUiLink(
  value: {
    apiLink: {
      url: string;
      query?: Record<string, string>;
      apiParameter: string;
      versionParameter?: string;
    };
  },
  api: string,
  version: string,
): string {
  const entries: Array<[string, string]> = [
    ...Object.entries(value.apiLink.query ?? {}),
    [value.apiLink.apiParameter, api],
  ];
  if (value.apiLink.versionParameter) {
    entries.push([value.apiLink.versionParameter, version]);
  }
  return (
    value.apiLink.url +
    '?' +
    entries
      .map(([key, entry]) => `${encodeURIComponent(key)}=${encodeURIComponent(entry)}`)
      .join('&')
  );
}

export function browserRequestLoginError(
  value: { login: { errorIncludes: string[] } },
  message: string,
): boolean {
  const lower = message.toLowerCase();
  return value.login.errorIncludes.some(fragment => lower.includes(fragment.toLowerCase()));
}

export function validateBrowserRequestDetail(input: unknown): BrowserRequestDetail {
  const value = clonePresetDefaults(input);
  fields(value, ['displayValue', 'jumpUrl', 'maintainerDisplayValue', 'maintainerTitle', 'rows']);
  if (
    typeof value.displayValue !== 'string' ||
    !value.displayValue ||
    value.displayValue.length > 16384 ||
    ['maintainerDisplayValue', 'maintainerTitle'].some(
      key =>
        value[key] !== undefined &&
        (typeof value[key] !== 'string' || (value[key] as string).length > 16384),
    )
  )
    invalid('Invalid request detail value');
  value.jumpUrl = browserUiHttpUrl(value.jumpUrl);
  if (value.rows !== undefined) {
    if (!Array.isArray(value.rows) || value.rows.length > 16)
      invalid('Invalid request detail rows');
    for (const row of value.rows) {
      fields(row, ['label', 'value', 'href', 'title', 'actionLabel']);
      if (
        typeof row.label !== 'string' ||
        !row.label.trim() ||
        row.label.length > 128 ||
        typeof row.value !== 'string' ||
        row.value.length > 16384 ||
        (row.title !== undefined && (typeof row.title !== 'string' || row.title.length > 1024)) ||
        (row.actionLabel !== undefined &&
          (typeof row.actionLabel !== 'string' ||
            !row.actionLabel.trim() ||
            row.actionLabel.length > 64))
      )
        invalid('Invalid request detail row');
      if (row.href !== undefined) row.href = browserUiHttpUrl(row.href);
    }
  }
  return value as unknown as BrowserRequestDetail;
}

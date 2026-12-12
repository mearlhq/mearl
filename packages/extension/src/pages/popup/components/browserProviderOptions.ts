import type {
  BrowserJsonValue,
  BrowserProviderInputSchema,
  BrowserProviderObjectSchema,
  BrowserProviderLaunchForm,
  BrowserProviderLocales,
} from '@mearl/browser-core';
import { type BrowserProviderSummary } from '../../../shared/browserManager';
import { getCurrentLanguage } from '../../panel/utils/i18n';
import {
  cookieSyncPayloadToSelection,
  isCookieSyncSelectionValid,
  type CookieSyncSelection,
} from './CookieSyncScope';

export function providerText<Field extends string>(
  metadata: (BrowserProviderLocales<Field> & Partial<Record<Field, string>>) | null | undefined,
  field: Field,
): string | undefined {
  if (!metadata?.locales) return metadata?.[field];
  const locale = getCurrentLanguage().replaceAll('-', '_');
  const language = locale.split('_')[0].toLowerCase();
  return (
    metadata.locales[locale]?.[field] ??
    metadata.locales[locale.toLowerCase()]?.[field] ??
    metadata.locales[language]?.[field] ??
    metadata[field]
  );
}

export function initialProviderLaunchForm(
  provider: BrowserProviderSummary | undefined,
  variantId?: string,
): BrowserProviderLaunchForm | null {
  const form = provider?.browserType.dynamicLaunchForm
    ? provider.browserType.launchForm
    : undefined;
  if (!form) return null;
  const variant = form.variants?.find(item => item.id === (variantId ?? form.variant));
  return {
    ...form,
    variant: variant?.id ?? form.variant,
    inputSchema: variant?.inputSchema ?? form.inputSchema,
    values: variant?.values ?? form.values,
    refreshOn: variant?.refreshOn ?? form.refreshOn,
    dynamicFields: variant?.dynamicFields ?? form.dynamicFields,
  };
}

function initialProviderFieldValue(
  schema: BrowserProviderInputSchema,
  required: boolean,
): string | undefined {
  const initialValue = schema.formDefault ?? schema.default;
  if (initialValue !== undefined) {
    return schema.type === 'array' || schema.type === 'object'
      ? JSON.stringify(initialValue)
      : String(initialValue);
  }
  if (schema.type === 'string' && required && schema.enum?.[0]) return schema.enum[0];
  return schema.type === 'boolean' && required ? 'false' : undefined;
}

export function initialProviderOptions(
  inputSchema: BrowserProviderObjectSchema | undefined,
): Record<string, string | undefined> {
  if (!inputSchema) return {};
  const required = new Set(inputSchema.required ?? []);
  return Object.fromEntries(
    Object.entries(inputSchema.properties)
      .filter(([, schema]) => !schema.formHidden)
      .map(([key, schema]) => [key, initialProviderFieldValue(schema, required.has(key))])
      .filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

export function visibleProviderFields(
  fields: Array<[string, BrowserProviderInputSchema]>,
  values: Record<string, string | undefined>,
): Array<[string, BrowserProviderInputSchema]> {
  return fields.filter(([, schema]) => {
    if (schema.formHidden) return false;
    if (!schema.formVisibleWhen) return true;
    const controllingValue = values[schema.formVisibleWhen.field];
    const empty = controllingValue === undefined || !controllingValue.trim();
    return empty === schema.formVisibleWhen.empty;
  });
}

export function parseProviderOptions(
  fields: Array<[string, BrowserProviderInputSchema]>,
  values: Record<string, string | undefined>,
): Record<string, BrowserJsonValue> {
  return Object.fromEntries(
    fields.flatMap(([key, schema]) => {
      const raw = values[key];
      if (raw === undefined || (schema.type !== 'boolean' && !raw.trim())) return [];
      if (schema.type === 'string') return [[key, raw.trim()]];
      if (schema.type === 'number') return [[key, Number(raw)]];
      if (schema.type === 'boolean') return [[key, raw === 'true']];
      return [[key, JSON.parse(raw) as BrowserJsonValue]];
    }),
  );
}

export function parseProviderQueryOptions(
  fields: Array<[string, BrowserProviderInputSchema]>,
  values: Record<string, string | undefined>,
): Record<string, BrowserJsonValue> {
  return Object.fromEntries(
    fields.flatMap(field => {
      try {
        return Object.entries(parseProviderOptions([field], values));
      } catch {
        // Queries can run while structured input is incomplete; launch still validates every field.
        return [];
      }
    }),
  );
}

export function providerValueMatchesSchema(
  schema: BrowserProviderInputSchema,
  value: BrowserJsonValue,
  hostSuppliesTaskSession = false,
): boolean {
  return matchProviderValue(schema, value, hostSuppliesTaskSession) !== false;
}

function matchProviderValue(
  schema: BrowserProviderInputSchema,
  value: BrowserJsonValue,
  hostSuppliesTaskSession: boolean,
): boolean | undefined {
  if (schema.type === 'string') {
    if (typeof value !== 'string') return false;
    if (schema.enum && !schema.enum.includes(value)) return false;
    if (
      schema.options &&
      !schema.options.some(option => option.value === value && !option.disabled)
    )
      return false;
    if (schema.minLength !== undefined && value.length < schema.minLength) return false;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return false;
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern).test(value)) return false;
      } catch {
        return false;
      }
    }
    return true;
  }
  if (schema.type === 'number') {
    return (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      (!schema.integer || Number.isInteger(value)) &&
      (schema.minimum === undefined || value >= schema.minimum) &&
      (schema.maximum === undefined || value <= schema.maximum)
    );
  }
  if (schema.type === 'boolean') return typeof value === 'boolean';
  if (schema.type === 'array') {
    return (
      Array.isArray(value) &&
      (schema.minItems === undefined || value.length >= schema.minItems) &&
      (schema.maxItems === undefined || value.length <= schema.maxItems) &&
      value.every(item => providerValueMatchesSchema(schema.items, item))
    );
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const objectValue = value as Record<string, BrowserJsonValue>;
  const keys = Object.keys(objectValue);
  if (hostSuppliesTaskSession) keys.push('taskSession');
  if (
    (schema.required ?? []).some(
      key => objectValue[key] === undefined && !(hostSuppliesTaskSession && key === 'taskSession'),
    )
  ) {
    return false;
  }
  const strict = hostSuppliesTaskSession
    ? schema.additionalProperties !== true
    : schema.additionalProperties === false;
  if (strict && keys.some(key => schema.properties[key] === undefined)) {
    return false;
  }
  if (
    Object.entries(schema.properties).some(
      ([key, child]) =>
        objectValue[key] !== undefined && !providerValueMatchesSchema(child, objectValue[key]),
    )
  ) {
    return false;
  }
  // A match that depends on the injected task target is resolved by the host.
  const excluded = schema.not
    ? matchProviderValue(schema.not, objectValue, hostSuppliesTaskSession)
    : false;
  if (excluded === true) return false;
  let deferred =
    excluded === undefined ||
    (hostSuppliesTaskSession && schema.properties.taskSession !== undefined);
  if (schema.oneOf) {
    const branches = schema.oneOf.map(option =>
      matchProviderValue(option, objectValue, hostSuppliesTaskSession),
    );
    const matched = branches.filter(result => result === true).length;
    const canDefer = branches.includes(undefined);
    if (matched > 1 || (matched === 0 && !canDefer)) return false;
    deferred ||= canDefer;
  }
  return deferred ? undefined : true;
}

export function providerOptionsAreValid(
  inputSchema: BrowserProviderObjectSchema | undefined,
  fields: Array<[string, BrowserProviderInputSchema]>,
  values: Record<string, string | undefined>,
  hostSuppliesTaskSession = false,
): boolean {
  if (!inputSchema) return false;
  if (
    (inputSchema.required ?? []).some(key => {
      if (hostSuppliesTaskSession && key === 'taskSession') return false;
      const value = values[key];
      return value === undefined || !value.trim();
    })
  ) {
    return false;
  }
  try {
    const options = parseProviderOptions(fields, values);
    return (
      providerValueMatchesSchema(inputSchema, options, hostSuppliesTaskSession) &&
      fields.every(([key, schema]) => {
        if (schema.component !== 'cookie-sync' || values[key] === undefined) return true;
        const selection = cookieSyncSelectionFromValue(values[key]);
        return selection !== null && isCookieSyncSelectionValid(selection);
      })
    );
  } catch {
    return false;
  }
}

export function cookieSyncSelectionFromValue(value: string): CookieSyncSelection | null {
  try {
    return cookieSyncPayloadToSelection(JSON.parse(value));
  } catch {
    return null;
  }
}

export function selectedCookieSyncSelections(
  fields: Array<[string, BrowserProviderInputSchema]>,
  values: Record<string, string | undefined>,
): CookieSyncSelection[] | null {
  const selections: CookieSyncSelection[] = [];
  for (const [key, schema] of fields) {
    if (schema.component !== 'cookie-sync' || values[key] === undefined) continue;
    const selection = cookieSyncSelectionFromValue(values[key]!);
    if (!selection || !isCookieSyncSelectionValid(selection)) return null;
    selections.push(selection);
  }
  return selections;
}

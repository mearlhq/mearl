import { BundleError, readBundleJson, type PreparedBundle } from './bundle.js';
import { clonePresetDefaults, isJsonObject } from './manifest.js';
import { browserUiHttpUrl, validateBrowserUiText, type BrowserUiText } from './requestUi.js';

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

export interface ExtensionServiceDefinition {
  label: BrowserUiText;
  description?: BrowserUiText;
  default?: boolean;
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

export interface ExtensionContributions {
  schemaVersion: 1;
  operations?: Record<string, { hook: string; setting?: string }>;
  logins?: Record<string, { url: string; title: BrowserUiText }>;
  services?: Record<string, ExtensionServiceDefinition>;
  fieldDecorators?: ExtensionFieldDecorator[];
}

export function validateExtensionContributions(input: unknown): ExtensionContributions {
  const value = clonePresetDefaults(input);
  if (
    value.schemaVersion !== 1 ||
    Object.keys(value).some(
      key =>
        !['schemaVersion', 'operations', 'logins', 'services', 'fieldDecorators'].includes(key),
    )
  )
    throw new BundleError('BUNDLE_INVALID', 'Invalid extension contributions');
  for (const kind of ['operations', 'logins', 'services'] as const) {
    const entries = value[kind];
    if (entries === undefined) continue;
    const limit = kind === 'services' ? 32 : 64;
    if (!isJsonObject(entries) || Object.keys(entries).length > limit)
      throw new BundleError('BUNDLE_QUOTA', `Extension contributions exceed ${limit} entries`);
    for (const [name, entry] of Object.entries(entries)) {
      if (!isJsonObject(entry))
        throw new BundleError('BUNDLE_INVALID', 'Invalid extension contribution entry');
      if (kind === 'services') {
        validateServiceSettingKey(name, 'Invalid extension service key');
        if (Object.keys(entry).some(key => !['label', 'description', 'default'].includes(key)))
          throw new BundleError('BUNDLE_INVALID', 'Invalid extension service');
        validateBrowserUiText(entry.label);
        if (entry.description !== undefined) validateBrowserUiText(entry.description);
        if (entry.default !== undefined && typeof entry.default !== 'boolean')
          throw new BundleError('BUNDLE_INVALID', 'Invalid extension service default');
        continue;
      }
      if (!/^[a-z][a-zA-Z0-9_.-]{0,95}$/.test(name))
        throw new BundleError('BUNDLE_INVALID', 'Invalid extension contribution name');
      if (kind === 'operations') {
        if (
          Object.keys(entry).some(key => !['hook', 'setting'].includes(key)) ||
          typeof entry.hook !== 'string' ||
          !/^[a-z][a-zA-Z0-9_.-]{0,127}$/.test(entry.hook)
        )
          throw new BundleError('BUNDLE_INVALID', 'Invalid extension operation');
        if (entry.setting !== undefined)
          validateServiceSettingKey(entry.setting, 'Invalid extension operation');
      } else {
        if (Object.keys(entry).some(key => !['url', 'title'].includes(key)))
          throw new BundleError('BUNDLE_INVALID', 'Invalid extension login');
        entry.url = browserUiHttpUrl(entry.url, { allowFragment: true });
        validateBrowserUiText(entry.title);
      }
    }
  }
  if (value.fieldDecorators !== undefined) {
    if (!Array.isArray(value.fieldDecorators) || value.fieldDecorators.length > 32)
      throw new BundleError('BUNDLE_INVALID', 'Invalid extension field decorators');
    for (const decorator of value.fieldDecorators) {
      if (
        !isJsonObject(decorator) ||
        Object.keys(decorator).some(
          key =>
            ![
              'target',
              'name',
              'kind',
              'setting',
              'template',
              'title',
              'windowMs',
              'operation',
              'copyable',
              'headerCopy',
              'copyTitle',
            ].includes(key),
        )
      )
        throw new BundleError('BUNDLE_INVALID', 'Invalid extension field decorator');
      if (
        !['queryParam', 'requestHeader', 'responseHeader'].includes(decorator.target as string) ||
        typeof decorator.name !== 'string' ||
        !/^[a-zA-Z0-9_.-]{1,128}$/.test(decorator.name) ||
        !['linkTemplate', 'metadataLookup', 'copyBadge'].includes(decorator.kind as string)
      )
        throw new BundleError('BUNDLE_INVALID', 'Invalid extension field decorator target');
      if (decorator.setting !== undefined)
        validateServiceSettingKey(decorator.setting, 'Invalid extension field decorator setting');
      if (decorator.title !== undefined) validateBrowserUiText(decorator.title);
      if (decorator.copyTitle !== undefined) validateBrowserUiText(decorator.copyTitle);
      if (decorator.copyable !== undefined && typeof decorator.copyable !== 'boolean')
        throw new BundleError('BUNDLE_INVALID', 'Invalid extension field decorator copyable');
      if (decorator.headerCopy !== undefined && typeof decorator.headerCopy !== 'boolean')
        throw new BundleError('BUNDLE_INVALID', 'Invalid extension field decorator headerCopy');
      if (
        decorator.windowMs !== undefined &&
        (typeof decorator.windowMs !== 'number' ||
          !Number.isSafeInteger(decorator.windowMs) ||
          decorator.windowMs < 0 ||
          decorator.windowMs > 86_400_000)
      )
        throw new BundleError('BUNDLE_INVALID', 'Invalid extension field decorator windowMs');
      if (decorator.kind === 'linkTemplate') {
        if (typeof decorator.template !== 'string' || !decorator.template.includes('{value}'))
          throw new BundleError('BUNDLE_INVALID', 'Link template decorator requires {value}');
        const sample = decorator.template
          .replaceAll('{value}', 'sample')
          .replaceAll('{startTime}', '0')
          .replaceAll('{endTime}', '1');
        browserUiHttpUrl(sample, { allowFragment: true });
      }
      if (decorator.kind === 'metadataLookup') {
        if (
          typeof decorator.operation !== 'string' ||
          !/^[a-z][a-zA-Z0-9_.-]{0,95}$/.test(decorator.operation)
        )
          throw new BundleError(
            'BUNDLE_INVALID',
            'Metadata lookup decorator requires an operation',
          );
      }
    }
  }
  return value as unknown as ExtensionContributions;
}

/** Definitions belong to packages; preset defaults cannot redirect their handlers. */
export function selectExtensionContributions(bundles: PreparedBundle[]) {
  const operations: NonNullable<ExtensionContributions['operations']> = {};
  const logins: NonNullable<ExtensionContributions['logins']> = {};
  const services: NonNullable<ExtensionContributions['services']> = {};
  const fieldDecorators: ExtensionFieldDecorator[] = [];
  const owners: Record<string, { bundleId: string; revision: string }> = {};
  for (const bundle of bundles) {
    const path = bundle.manifest.contributions?.extension;
    if (!path) continue;
    const definition = validateExtensionContributions(readBundleJson(bundle, path));
    const bindings = bundle.manifest.contributions?.browserRuntimes?.extension?.bindings ?? {};
    for (const [name, operation] of Object.entries(definition.operations ?? {})) {
      if (Object.hasOwn(operations, name))
        throw new BundleError(
          'BUNDLE_CONFLICT',
          `Multiple providers for extension operation: ${name}`,
        );
      if (!Object.hasOwn(bindings, operation.hook))
        throw new BundleError('BUNDLE_INVALID', 'Extension operation must use its own runtime');
      operations[name] = operation;
      owners[name] = { bundleId: bundle.manifest.id, revision: bundle.revision };
    }
    for (const [name, login] of Object.entries(definition.logins ?? {})) {
      if (Object.hasOwn(logins, name))
        throw new BundleError('BUNDLE_CONFLICT', `Multiple providers for extension login: ${name}`);
      logins[name] = login;
    }
    for (const [name, service] of Object.entries(definition.services ?? {})) {
      if (Object.hasOwn(services, name))
        throw new BundleError(
          'BUNDLE_CONFLICT',
          `Multiple providers for extension service: ${name}`,
        );
      services[name] = service;
    }
    for (const decorator of definition.fieldDecorators ?? []) {
      if (
        decorator.kind === 'metadataLookup' &&
        !Object.hasOwn(definition.operations ?? {}, decorator.operation!)
      )
        throw new BundleError(
          'BUNDLE_INVALID',
          'Field decorator operation must be declared in the same bundle',
        );
      fieldDecorators.push(decorator);
    }
  }
  return { operations, logins, services, fieldDecorators, owners };
}

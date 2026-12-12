import { useId, type ReactNode } from 'react';
import type { BrowserProviderInputSchema, BrowserProviderObjectSchema } from '@mearl/browser-core';
import { clsx } from 'clsx';
import { SearchableSelect } from '../../panel/components/SearchableSelect';
import { t } from '../../panel/utils/i18n';
import {
  CookieSyncOption,
  cookieSyncSelectionToPayload,
  readCookieSyncSelection,
} from './CookieSyncScope';
import { providerText, cookieSyncSelectionFromValue } from './browserProviderOptions';

interface ProviderCookieSyncFieldProps {
  value?: string;
  onChange: (value: string | undefined) => void;
  children?: ReactNode;
}

function ProviderCookieSyncField({ value, onChange, children }: ProviderCookieSyncFieldProps) {
  const storedSelection = readCookieSyncSelection();
  const selection = value === undefined ? storedSelection : cookieSyncSelectionFromValue(value);
  const effectiveSelection = selection ?? storedSelection;

  return (
    <CookieSyncOption
      enabled={value !== undefined}
      value={effectiveSelection}
      onEnabledChange={enabled =>
        onChange(
          enabled ? JSON.stringify(cookieSyncSelectionToPayload(effectiveSelection)) : undefined,
        )
      }
      onChange={next => onChange(JSON.stringify(cookieSyncSelectionToPayload(next)))}
    >
      {children}
    </CookieSyncOption>
  );
}

interface BrowserOptionSwitchProps {
  label: string;
  description?: string;
  enabled: boolean;
  required?: boolean;
  onToggle: () => void;
}

export function BrowserOptionSwitch({
  label,
  description,
  enabled,
  required,
  onToggle,
}: BrowserOptionSwitchProps) {
  const fieldId = useId();
  const descriptionId = description ? `${fieldId}-description` : undefined;
  const requiredId = required ? `${fieldId}-required` : undefined;
  const describedBy = [requiredId, descriptionId].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={label}
      aria-describedby={describedBy || undefined}
      onClick={onToggle}
      className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-sm py-2 text-left focus-visible:ring-2 focus-visible:ring-accent-blue disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className="flex min-w-0 items-baseline gap-1.5">
        <span className="truncate text-2xs font-medium text-text-primary">{label}</span>
        {required && (
          <span id={requiredId} className="shrink-0 text-3xs text-red-500">
            {t('browserManagerRequired')}
          </span>
        )}
        {description && (
          <span id={descriptionId} className="flex-1 truncate text-3xs text-text-secondary/70">
            {description}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className={clsx(
          'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors',
          enabled ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600',
        )}
      >
        <span
          className={clsx(
            'inline-block h-3 w-3 transform rounded-full bg-white transition-transform',
            enabled ? 'translate-x-3.5' : 'translate-x-0.5',
          )}
        />
      </span>
    </button>
  );
}

interface ProviderFieldsProps {
  schema: BrowserProviderObjectSchema;
  fields?: Array<[string, BrowserProviderInputSchema]>;
  values: Record<string, string | undefined>;
  onChange: (key: string, value: string | undefined) => void;
  cookieSyncFooter?: ReactNode;
  loadingFields?: readonly string[];
}

export function ProviderFields({
  schema: objectSchema,
  fields: providedFields,
  values,
  onChange,
  cookieSyncFooter,
  loadingFields = [],
}: ProviderFieldsProps) {
  const required = new Set(objectSchema.required ?? []);
  const fields =
    providedFields ??
    (Object.entries(objectSchema.properties) as Array<[string, BrowserProviderInputSchema]>);
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {fields.map(([key, schema]) => {
        const fieldLoading = loadingFields.includes(key);
        const widthClass = schema.formWidth === 'half' ? 'col-span-1' : 'col-span-2';
        if (schema.component === 'cookie-sync') {
          return (
            <fieldset key={key} disabled={fieldLoading} className={clsx(widthClass, 'self-end')}>
              <ProviderCookieSyncField value={values[key]} onChange={value => onChange(key, value)}>
                {cookieSyncFooter}
              </ProviderCookieSyncField>
            </fieldset>
          );
        }
        const label = providerText(schema, 'title') || key;
        const description = providerText(schema, 'description');
        if (schema.type === 'boolean') {
          const enabled = values[key] === 'true';
          return (
            <fieldset
              key={key}
              disabled={fieldLoading}
              className={clsx(
                widthClass,
                'min-w-0 self-end rounded border border-border bg-bg-primary px-2.5',
              )}
            >
              <BrowserOptionSwitch
                label={label}
                description={description}
                enabled={enabled}
                required={required.has(key)}
                onToggle={() => onChange(key, String(!enabled))}
              />
            </fieldset>
          );
        }
        const FieldContainer =
          schema.type === 'string' && (schema.enum || schema.options) ? 'div' : 'label';
        const optional = !required.has(key) && !schema.formHideOptional;
        return (
          <FieldContainer key={key} className={clsx('block min-w-0', widthClass)}>
            <span className="mb-1 flex items-baseline gap-1.5 text-3xs">
              <span className="font-medium text-text-secondary">{label}</span>
              {required.has(key) && (
                <span className="text-red-500">{t('browserManagerRequired')}</span>
              )}
            </span>
            {schema.type === 'string' && (schema.enum || schema.options) ? (
              <SearchableSelect
                options={[
                  ...(optional && values[key]
                    ? [{ value: '', label: t('browserManagerOptional') }]
                    : []),
                  ...(schema.options?.map(option => ({
                    ...option,
                    label: providerText(option, 'label') ?? option.label,
                    description: providerText(option, 'description'),
                  })) ?? schema.enum!.map(value => ({ value, label: value }))),
                ]}
                value={fieldLoading ? '' : (values[key] ?? '')}
                onChange={value => onChange(key, value || undefined)}
                disabled={fieldLoading}
                placeholder={providerText(schema, 'placeholder') ?? t('browserManagerSelectOption')}
                searchPlaceholder={t('browserManagerSearchOptions')}
                noDataText={t('browserManagerNoOptions')}
                searchable={Boolean(schema.options && schema.options.length > 5)}
                minWidth=""
                triggerClassName="flex w-full cursor-pointer items-center gap-1 rounded border border-border bg-bg-primary px-2 py-1.5 text-xs text-text-primary outline-none transition-colors hover:bg-bg-hover focus-visible:border-blue-500"
                panelClassName="w-full"
                ariaLabel={label}
              />
            ) : schema.type === 'array' || schema.type === 'object' ? (
              <textarea
                disabled={fieldLoading}
                value={values[key] ?? ''}
                onChange={event => onChange(key, event.target.value)}
                placeholder={
                  providerText(schema, 'placeholder') ??
                  JSON.stringify(schema.type === 'array' ? [] : {})
                }
                rows={3}
                className="w-full rounded border border-border bg-bg-primary px-2 py-1.5 font-mono text-xs text-text-primary outline-none transition-colors placeholder:text-text-secondary/60 focus:border-blue-500"
              />
            ) : (
              <input
                type={
                  schema.type === 'number'
                    ? 'number'
                    : schema.type === 'string' && schema.secret
                      ? 'password'
                      : 'text'
                }
                disabled={fieldLoading}
                step={schema.type === 'number' && schema.integer ? 1 : undefined}
                min={schema.type === 'number' ? schema.minimum : undefined}
                max={schema.type === 'number' ? schema.maximum : undefined}
                value={values[key] ?? ''}
                onChange={event => onChange(key, event.target.value)}
                placeholder={providerText(schema, 'placeholder')}
                autoComplete={schema.type === 'string' && schema.secret ? 'off' : undefined}
                className="w-full rounded border border-border bg-bg-primary px-2 py-1.5 text-xs text-text-primary outline-none transition-colors placeholder:text-text-secondary/60 focus:border-blue-500"
              />
            )}
            {description && (
              <span className="mt-1 block text-3xs text-text-secondary/70">{description}</span>
            )}
          </FieldContainer>
        );
      })}
    </div>
  );
}

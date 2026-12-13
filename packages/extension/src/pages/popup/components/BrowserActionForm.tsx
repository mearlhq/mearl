import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { BrowserCapabilityCatalog } from '@mearl/browser-core';
import { clsx } from 'clsx';
import { t } from '../../panel/utils/i18n';
import { BrowserOptionSwitch } from './BrowserProviderFields';
import {
  fieldOptions,
  localizeText,
  type BrowserActionField,
  type BrowserActionFormValues,
  type BrowserActionSpec,
} from './browserActionCatalog';

interface BrowserActionFormProps {
  spec: BrowserActionSpec;
  mode: 'form' | 'json';
  values: BrowserActionFormValues;
  jsonText: string;
  capabilities: BrowserCapabilityCatalog | null;
  prereqBar?: ReactNode;
  onChangeValue: (name: string, value: string | boolean) => void;
  onChangeJsonText: (next: string) => void;
  onRun: () => void;
}

const INPUT_CLASS =
  'h-7 w-full rounded border border-border bg-bg-primary px-2 text-2xs text-text-primary placeholder:text-text-secondary/75 focus-visible:border-accent-blue focus-visible:ring-1 focus-visible:ring-accent-blue';

const TEXTAREA_CLASS =
  'w-full rounded border border-border bg-bg-primary px-2 py-1 text-2xs text-text-primary placeholder:text-text-secondary/75 focus-visible:border-accent-blue focus-visible:ring-1 focus-visible:ring-accent-blue';

interface FieldControlProps {
  field: BrowserActionField;
  value: string | boolean | undefined;
  capabilities: BrowserCapabilityCatalog | null;
  onChange: (value: string | boolean) => void;
  onSingleLineKeyDown: (event: KeyboardEvent) => void;
  onMultiLineKeyDown: (event: KeyboardEvent) => void;
}

function FieldControl({
  field,
  value,
  capabilities,
  onChange,
  onSingleLineKeyDown,
  onMultiLineKeyDown,
}: FieldControlProps) {
  const inputId = useId();
  const label = localizeText(field.label);
  const placeholder = field.placeholder ? localizeText(field.placeholder) : undefined;
  const widthClass = field.width === 'half' ? 'col-span-1' : 'col-span-2';

  if (field.kind === 'boolean') {
    return (
      <div className={clsx(widthClass, 'flex items-end')}>
        <div className="w-full rounded bg-bg-secondary/50 px-2">
          <BrowserOptionSwitch
            label={label}
            enabled={Boolean(value)}
            required={field.required}
            onToggle={() => onChange(!value)}
          />
        </div>
      </div>
    );
  }

  const stringValue = typeof value === 'string' ? value : '';

  if (field.kind === 'select') {
    const options = fieldOptions(field, capabilities);
    const hasCustomValue =
      stringValue !== '' && !options.some(option => option.value === stringValue);
    return (
      <div className={clsx(widthClass, 'min-w-0')}>
        <label
          htmlFor={inputId}
          className="mb-0.5 flex items-center gap-1 text-3xs text-text-secondary"
        >
          <span className="truncate">{label}</span>
          {field.required && <span className="text-red-500">*</span>}
        </label>
        {field.dynamicOptions === 'appProfiles' && options.length <= 1 ? (
          <input
            id={inputId}
            type="text"
            value={stringValue}
            onChange={event => onChange(event.target.value)}
            onKeyDown={onSingleLineKeyDown}
            placeholder={placeholder ?? 'example/app'}
            className={INPUT_CLASS}
          />
        ) : (
          <div className="relative">
            <select
              id={inputId}
              value={stringValue}
              onChange={event => onChange(event.target.value)}
              onKeyDown={onSingleLineKeyDown}
              className={clsx(INPUT_CLASS, 'cursor-pointer appearance-none pl-2.5 pr-7')}
            >
              {options.map(option => (
                <option key={option.value || '__empty'} value={option.value}>
                  {option.label || '—'}
                </option>
              ))}
              {hasCustomValue && <option value={stringValue}>{stringValue}</option>}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-secondary"
              aria-hidden="true"
            />
          </div>
        )}
      </div>
    );
  }

  if (field.kind === 'textarea' || field.kind === 'json') {
    return (
      <div className={clsx(widthClass, 'min-w-0')}>
        <label
          htmlFor={inputId}
          className="mb-0.5 flex items-center gap-1 text-3xs text-text-secondary"
        >
          <span className="truncate">{label}</span>
          {field.required && <span className="text-red-500">*</span>}
        </label>
        <textarea
          id={inputId}
          rows={field.kind === 'json' ? 3 : 2}
          value={stringValue}
          onChange={event => onChange(event.target.value)}
          onKeyDown={onMultiLineKeyDown}
          placeholder={placeholder}
          spellCheck={false}
          className={clsx(TEXTAREA_CLASS, 'resize-y font-mono leading-4')}
        />
      </div>
    );
  }

  return (
    <div className={clsx(widthClass, 'min-w-0')}>
      <label
        htmlFor={inputId}
        className="mb-0.5 flex items-center gap-1 text-3xs text-text-secondary"
      >
        <span className="truncate">{label}</span>
        {field.required && <span className="text-red-500">*</span>}
      </label>
      <input
        id={inputId}
        type={field.kind === 'number' ? 'number' : 'text'}
        value={stringValue}
        onChange={event => onChange(event.target.value)}
        onKeyDown={onSingleLineKeyDown}
        placeholder={placeholder}
        className={clsx(INPUT_CLASS, field.kind === 'number' && 'font-mono')}
      />
    </div>
  );
}

export function BrowserActionForm({
  spec,
  mode,
  values,
  jsonText,
  capabilities,
  prereqBar,
  onChangeValue,
  onChangeJsonText,
  onRun,
}: BrowserActionFormProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const handleSingleLineKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onRun();
    }
  };

  const handleMultiLineKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      onRun();
    }
  };

  if (mode === 'json') {
    return (
      <div className="mt-2">
        <textarea
          aria-label={t('browserConsoleModeJson')}
          rows={5}
          value={jsonText}
          onChange={event => onChangeJsonText(event.target.value)}
          onKeyDown={handleMultiLineKeyDown}
          spellCheck={false}
          className={clsx(TEXTAREA_CLASS, 'min-h-20 resize-y font-mono leading-4')}
        />
      </div>
    );
  }

  const visibleFields = spec.fields.filter(field => {
    if (spec.id === 'set_rule' && values.enabled === false) {
      return field.name === 'enabled' || field.name === 'ruleId';
    }
    if (spec.id === 'session_manage') {
      if (values.operation === 'new') return field.name === 'operation';
      if (values.operation !== 'handoff' && field.name === 'reason') return false;
    }
    if (spec.id === 'page_record' && values.operation === 'start' && field.name === 'recordingId') {
      return false;
    }
    if (spec.id === 'page_record' && values.operation !== 'start') {
      return field.name === 'operation' || field.name === 'recordingId';
    }
    return true;
  });

  const isPromotedPrimary = (field: BrowserActionField): boolean => {
    if (spec.id === 'set_rule' && values.enabled === false && field.name === 'ruleId') return true;
    if (spec.id === 'session_manage' && values.operation === 'handoff' && field.name === 'reason') {
      return true;
    }
    return !field.advanced;
  };

  const primaryFields = visibleFields.filter(isPromotedPrimary);
  const advancedFields = visibleFields.filter(field => !isPromotedPrimary(field));

  if (primaryFields.length === 0 && advancedFields.length === 0 && !prereqBar) {
    return (
      <p className="mt-1.5 text-3xs text-text-secondary">{t('browserConsoleNoExtraParams')}</p>
    );
  }

  const activeAdvancedCount = advancedFields.filter(field => {
    const val = values[field.name];
    if (field.kind === 'boolean') return Boolean(val) !== Boolean(field.defaultValue);
    return typeof val === 'string' && val.trim() !== '' && val !== (field.defaultValue ?? '');
  }).length;

  return (
    <div className="mt-2 space-y-2">
      {prereqBar}
      {primaryFields.length > 0 && (
        <div className="grid grid-cols-2 gap-x-2.5 gap-y-2">
          {primaryFields.map(field => (
            <FieldControl
              key={field.name}
              field={field}
              value={values[field.name]}
              capabilities={capabilities}
              onChange={next => onChangeValue(field.name, next)}
              onSingleLineKeyDown={handleSingleLineKeyDown}
              onMultiLineKeyDown={handleMultiLineKeyDown}
            />
          ))}
        </div>
      )}

      {advancedFields.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowAdvanced(value => !value)}
            aria-expanded={showAdvanced}
            className="flex cursor-pointer items-center gap-1 rounded py-0.5 text-3xs font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:ring-1 focus-visible:ring-accent-blue"
          >
            <ChevronRight
              className={clsx('h-3 w-3 transition-transform', showAdvanced && 'rotate-90')}
            />
            <span>{t('browserConsoleAdvanced')}</span>
            {activeAdvancedCount > 0 && (
              <span className="rounded-sm bg-blue-600/10 px-1 text-3xs text-blue-600 dark:text-blue-400">
                {activeAdvancedCount}
              </span>
            )}
          </button>
          {showAdvanced && (
            <div className="mt-2 grid grid-cols-2 gap-x-2.5 gap-y-2 border-t border-border/60 pt-2">
              {advancedFields.map(field => (
                <FieldControl
                  key={field.name}
                  field={field}
                  value={values[field.name]}
                  capabilities={capabilities}
                  onChange={next => onChangeValue(field.name, next)}
                  onSingleLineKeyDown={handleSingleLineKeyDown}
                  onMultiLineKeyDown={handleMultiLineKeyDown}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

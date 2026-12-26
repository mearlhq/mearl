import { useState } from 'react';
import { Check, LoaderCircle } from 'lucide-react';
import type { ManagedBrowserInfo } from '@mearl/browser-core';
import { clsx } from 'clsx';
import { t } from '../host/i18n';
import { type LaunchIdentityOption } from '../host/launchIdentities';

interface AccountPickerProps {
  accounts: LaunchIdentityOption[];
  initialized?: boolean;
  loading: boolean;
  error: string;
  value: string;
  onChange: (accountId: string) => void;
  onRetry: () => Promise<void>;
}

export function AccountPicker({
  accounts,
  initialized = true,
  loading,
  error,
  value,
  onChange,
  onRetry,
}: AccountPickerProps) {
  const optionClass = (selected: boolean) =>
    clsx(
      'flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded border px-2 text-left transition-colors',
      selected
        ? 'border-blue-500 bg-blue-600/10 text-blue-700 dark:text-blue-300'
        : 'border-border bg-bg-secondary text-text-primary hover:bg-bg-hover',
    );

  return (
    <div>
      <div className="mb-1 flex min-w-0 items-baseline gap-1.5">
        <span className="shrink-0 text-2xs font-medium text-text-primary">
          {t('browserManagerAccount')}
        </span>
        <span className="truncate text-3xs text-text-secondary/70">
          {t('browserManagerAccountHint')}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label={t('browserManagerAccount')}
        className="grid max-h-24 grid-cols-2 gap-1 overflow-y-auto sm:grid-cols-3"
      >
        <button
          type="button"
          role="radio"
          aria-checked={value === ''}
          aria-label={t('browserManagerAccountNone')}
          onClick={() => onChange('')}
          className={optionClass(value === '')}
        >
          <span className="min-w-0 flex-1 truncate text-2xs font-medium">
            {t('browserManagerAccountNone')}
          </span>
          {value === '' && <Check className="h-3 w-3 shrink-0" />}
        </button>
        {accounts.map(account => {
          const selected = value === account.id;
          return (
            <button
              key={account.id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={account.label}
              title={account.label}
              onClick={() => onChange(account.id)}
              className={optionClass(selected)}
            >
              <span className="min-w-0 flex-1 truncate text-2xs font-medium">{account.label}</span>
              {selected && <Check className="h-3 w-3 shrink-0" />}
            </button>
          );
        })}
      </div>
      {loading && accounts.length === 0 && (
        <div className="mt-1.5 flex items-center gap-1 text-3xs text-text-secondary">
          <LoaderCircle className="h-3 w-3 animate-spin" />
          {t('requestCasesLoading')}
        </div>
      )}
      {initialized && !loading && !error && accounts.length === 0 && (
        <div className="mt-1.5 text-3xs text-text-secondary">{t('requestCasesNoData')}</div>
      )}
      {error && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-3xs text-red-500">
          <span className="truncate">{t('accountsLoadFailed', error)}</span>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onRetry()}
            className="shrink-0 cursor-pointer text-blue-600 hover:underline dark:text-blue-400 disabled:opacity-50"
          >
            {t('requestCasesRetry')}
          </button>
        </div>
      )}
    </div>
  );
}

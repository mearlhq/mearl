import { FC, useEffect, useRef, useState } from 'react';
import { ExternalLink, Loader } from 'lucide-react';
import { browserUiText, type ExtensionFieldDecorator } from '@mearl/preset/bundles';
import { getCurrentLanguage, t } from '../../utils/i18n';
import { DetailRow } from './DetailRow';
import { getBrowserUiSettings, useBrowserUiSettings } from '../../utils/browserUiSettings';
import { browserUiLink } from '../../../../shared/browserUiSettings';
import {
  getCachedBrowserMetadata,
  queryBrowserMetadata,
  type BrowserMetadataResult,
} from '../../utils/browserMetadataQuery';

type LookupResult = BrowserMetadataResult | { status: 'error' };

interface FieldDecoratorRowProps {
  decorator: ExtensionFieldDecorator;
  label: string;
  value: string;
  timestampMs: number;
  enabled: boolean;
}

export const FieldDecoratorRow: FC<FieldDecoratorRowProps> = ({
  decorator,
  label,
  value,
  timestampMs,
  enabled,
}) => {
  const settings = useBrowserUiSettings();
  const locale = getCurrentLanguage();
  const operationName = decorator.kind === 'metadataLookup' ? decorator.operation : undefined;
  const operation = operationName ? settings.operations?.[operationName] : undefined;
  const ownerRef = useRef(settings);
  ownerRef.current = settings;
  const valueRef = useRef(value);
  const [lookupResult, setLookupResult] = useState<LookupResult | null>(() =>
    operationName ? getCachedBrowserMetadata(settings, operationName, value) : null,
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    valueRef.current = value;
    setLookupResult(
      operationName ? getCachedBrowserMetadata(settings, operationName, value) : null,
    );
    setLoading(false);
  }, [value, operationName, settings]);

  if (decorator.kind === 'metadataLookup') {
    const handleQuery = async () => {
      if (loading || !operationName || !operation) return;
      const queryValue = value;
      setLoading(true);
      try {
        const result = await queryBrowserMetadata(settings, operationName, { value: queryValue });
        if (
          valueRef.current === queryValue &&
          ownerRef.current === settings &&
          getBrowserUiSettings() === settings
        ) {
          setLookupResult(result);
        }
      } catch {
        if (
          valueRef.current === queryValue &&
          ownerRef.current === settings &&
          getBrowserUiSettings() === settings
        ) {
          setLookupResult({ status: 'error' });
        }
      } finally {
        if (
          valueRef.current === queryValue &&
          ownerRef.current === settings &&
          getBrowserUiSettings() === settings
        ) {
          setLoading(false);
        }
      }
    };
    return (
      <DetailRow
        label={label}
        value={
          <span className="font-mono">
            {value}
            {lookupResult && (
              <span className="text-text-secondary">
                {' '}
                (
                {lookupResult.status === 'success'
                  ? lookupResult.name
                  : lookupResult.status === 'unknown'
                    ? t('queryResultUnknown')
                    : t('queryResultError')}
                )
              </span>
            )}
          </span>
        }
        showCopy={decorator.copyable}
        copyText={decorator.copyable ? value : undefined}
        action={
          enabled && operation ? (
            <button
              type="button"
              onClick={handleQuery}
              disabled={loading}
              className="px-2 py-0.5 rounded transition-colors cursor-pointer text-2xs bg-bg-secondary text-text-primary hover:bg-bg-hover min-w-11.25 h-5 flex items-center justify-center disabled:opacity-60 disabled:cursor-not-allowed"
              title={decorator.title ? browserUiText(decorator.title, locale) : t('query')}
            >
              {loading ? <Loader size={12} className="animate-spin" /> : t('query')}
            </button>
          ) : undefined
        }
      />
    );
  }

  if (decorator.kind === 'linkTemplate') {
    const windowMs = decorator.windowMs ?? 60 * 60 * 1000;
    const url =
      enabled && decorator.template && Number.isFinite(timestampMs)
        ? browserUiLink(decorator.template, {
            value,
            startTime: timestampMs - windowMs,
            endTime: timestampMs + windowMs,
          })
        : undefined;
    return (
      <DetailRow
        label={label}
        value={
          <span
            onClick={url ? () => window.open(url, '_blank') : undefined}
            className={
              url
                ? 'cursor-pointer border-b border-dashed border-text-secondary hover:border-solid inline-flex items-center gap-1'
                : undefined
            }
            title={url && decorator.title ? browserUiText(decorator.title, locale) : undefined}
          >
            {value}
            {url && <ExternalLink className="w-3 h-3 opacity-60" />}
          </span>
        }
        showCopy={decorator.copyable}
        copyText={decorator.copyable ? value : undefined}
      />
    );
  }

  return (
    <DetailRow
      label={label}
      value={value}
      showCopy={decorator.copyable !== false}
      copyText={value}
    />
  );
};

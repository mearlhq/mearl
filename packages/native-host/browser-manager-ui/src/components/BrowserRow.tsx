import { ControlSessions, useControlSessions } from './ControlSessions';
import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cookie,
  Laptop,
  Link2,
  LoaderCircle,
  LogOut,
  Power,
  QrCode,
  RotateCcw,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react';
import type { BrowserInfo, ManagedBrowserInfo } from '@mearl/browser-core';
import { clsx } from 'clsx';
import { t } from '../host/i18n';
import { generateQrCodeSvgMarkup } from '../host/qrCode';
import { providerText } from './browserProviderOptions';

export type BrowserRowAction =
  'setDefault' | 'start' | 'close' | 'cleanup' | 'detach' | 'sync' | 'access';

function statusText(status: BrowserInfo['status']): string {
  switch (status) {
    case 'connected':
      return t('browserManagerStatusConnected');
    case 'pairing':
      return t('browserManagerStatusPairing');
    case 'running_disconnected':
      return t('browserManagerStatusConnecting');
    case 'stopped':
      return t('browserManagerStatusStopped');
  }
}

function ManagedBrowserBadges({ browser }: { browser: ManagedBrowserInfo }) {
  return (
    <>
      <span className="rounded-sm bg-blue-600/10 px-1.5 py-0.5 text-3xs text-blue-600 dark:text-blue-400">
        {browser.provider.name}
      </span>
      {browser.ownership && (
        <span className="rounded-sm bg-bg-hover px-1.5 py-0.5 text-3xs text-text-secondary">
          {browser.ownership === 'attached'
            ? t('browserManagerAttached')
            : t('browserManagerOwned')}
        </span>
      )}
      {browser.persistence === 'persistent' && browser.status === 'stopped' && (
        <span className="rounded-sm bg-bg-hover px-1.5 py-0.5 text-3xs text-text-secondary">
          {t('browserManagerProfile')}
        </span>
      )}
    </>
  );
}

interface BrowserDetailItemProps {
  label: string;
  value?: string;
  mono?: boolean;
  wide?: boolean;
  clamp?: boolean;
}

function BrowserDetailItem({
  label,
  value,
  mono = false,
  wide = false,
  clamp = false,
}: BrowserDetailItemProps) {
  if (!value) return null;

  return (
    <div className={clsx('min-w-0', wide && 'col-span-2')}>
      <div className="text-3xs text-text-secondary">{label}</div>
      <div
        className={clsx(
          'mt-0.5 select-text break-all text-2xs text-text-primary',
          mono && 'font-mono',
          clamp && 'line-clamp-2 leading-4',
        )}
        title={value}
      >
        {value}
      </div>
    </div>
  );
}

const COMMON_BROWSER_DETAIL_KEYS = new Set(['headless', 'cdpPort', 'createdAt', 'copiedCookies']);

interface ProviderDetailItem {
  key: string;
  value: string;
  wide: boolean;
}

function providerDetailItems(details: BrowserInfo['details']): ProviderDetailItem[] {
  return Object.entries(details ?? {})
    .filter(([key]) => !COMMON_BROWSER_DETAIL_KEYS.has(key))
    .map(([key, value]) => {
      const formatted = typeof value === 'string' ? value : JSON.stringify(value);
      return {
        key,
        value: formatted,
        wide: typeof value === 'object' || /url/i.test(key) || formatted.length > 80,
      };
    })
    .sort((left, right) => Number(left.wide) - Number(right.wide));
}

function BrowserDetails({ browser }: { browser: BrowserInfo }) {
  const managed = browser.type === 'managed' ? browser : null;
  const details = browser.details;
  const source = browser.source;
  const sourceText =
    source?.kind === 'remote'
      ? [t('browserManagerSourceRemote'), source.connectorName || source.connectorId]
          .filter(Boolean)
          .join(' · ')
      : t('browserManagerSourceLocal');
  const transportText =
    browser.transport === 'extension'
      ? t('browserManagerTransportExtension')
      : browser.transport === 'cdp'
        ? t('browserManagerTransportCdp')
        : browser.transport === 'provider'
          ? t('browserManagerTransportProvider')
          : undefined;
  const providerName = managed?.provider.name;
  const createdAt = details?.createdAt ? new Date(details.createdAt).toLocaleString() : undefined;
  const copiedCookies = details?.copiedCookies
    ? `${details.copiedCookies.count} · ${details.copiedCookies.domains.join(', ')}`
    : undefined;
  const providerDetails = providerDetailItems(details);
  const providerReferences =
    browser.references?.filter(reference => reference.id !== browser.pairing?.code) ?? [];
  const compactProviderReferences = providerReferences.filter(
    reference => reference.id.length <= 80,
  );
  const wideProviderReferences = providerReferences.filter(reference => reference.id.length > 80);
  const pairingQrSvg = browser.pairing?.url
    ? generateQrCodeSvgMarkup(browser.pairing.url, { border: 0 })
    : '';

  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-2 border-t border-border bg-bg-secondary/50 px-11 py-2.5">
      {browser.pairing?.url && (
        <div className="col-span-2 flex items-center gap-3 rounded border border-border bg-bg-primary p-3">
          <div
            className="h-24 w-24 shrink-0 bg-white p-1 [&_svg]:h-full [&_svg]:w-full"
            dangerouslySetInnerHTML={{ __html: pairingQrSvg }}
          />
          <div className="min-w-0">
            <div className="text-xs font-medium text-text-primary">
              {providerText(browser.pairing, 'label') || t('browserManagerPairingScan')}
            </div>
            {browser.pairing.code && (
              <div className="mt-1 break-all font-mono text-2xs text-text-secondary">
                {t('browserManagerPairingCode')}: {browser.pairing.code}
              </div>
            )}
            <div className="mt-1 select-text break-all text-3xs text-text-secondary">
              {browser.pairing.url}
            </div>
          </div>
        </div>
      )}
      <BrowserDetailItem
        label={t('browserManagerBrowserId')}
        value={browser.browserId}
        mono={true}
        wide={true}
      />
      <BrowserDetailItem label={t('browserManagerSource')} value={sourceText} />
      <BrowserDetailItem label={t('browserManagerTransport')} value={transportText} />
      <BrowserDetailItem label={t('browserManagerProvider')} value={providerName} />
      <BrowserDetailItem
        label={t('browserManagerProviderVersion')}
        value={managed?.provider.version}
      />
      <BrowserDetailItem
        label={t('browserManagerPersistent')}
        value={
          managed
            ? managed.persistence === 'persistent'
              ? t('browserManagerYes')
              : t('browserManagerNo')
            : undefined
        }
      />
      <BrowserDetailItem
        label={t('browserManagerHeadless')}
        value={
          managed && typeof details?.headless === 'boolean'
            ? details?.headless
              ? t('browserManagerYes')
              : t('browserManagerNo')
            : undefined
        }
      />
      <BrowserDetailItem
        label={t('browserManagerCdpPort')}
        value={details?.cdpPort === undefined ? undefined : String(details.cdpPort)}
        mono={true}
      />
      {compactProviderReferences.map(reference => (
        <BrowserDetailItem
          key={`${reference.kind}:${reference.id}`}
          label={providerText(reference, 'label') || reference.kind}
          value={reference.id}
          mono
        />
      ))}
      {providerDetails
        .filter(item => !item.wide)
        .map(item => (
          <BrowserDetailItem key={item.key} label={item.key} value={item.value} />
        ))}
      <BrowserDetailItem label={t('browserManagerCreatedAt')} value={createdAt} />
      <BrowserDetailItem
        label={t('browserManagerExtensionVersion')}
        value={browser.extensionVersion}
      />
      <BrowserDetailItem
        label={t('browserManagerNativeHostVersion')}
        value={browser.nativeHostVersion}
      />
      {wideProviderReferences.map(reference => (
        <BrowserDetailItem
          key={`${reference.kind}:${reference.id}`}
          label={providerText(reference, 'label') || reference.kind}
          value={reference.id}
          mono
          wide
          clamp
        />
      ))}
      {providerDetails
        .filter(item => item.wide)
        .map(item => (
          <BrowserDetailItem key={item.key} label={item.key} value={item.value} wide clamp />
        ))}
      <BrowserDetailItem
        label={t('browserManagerCopiedCookies')}
        value={copiedCookies}
        wide={true}
      />
    </div>
  );
}

interface BrowserRowProps {
  browser: BrowserInfo;
  isCurrent: boolean;
  isDefault?: boolean;
  busyAction: BrowserRowAction | null;
  onAction: (action: BrowserRowAction, browser: BrowserInfo) => void;
  onOpenConsole?: (browser: BrowserInfo) => void;
  controlSessions: ReturnType<typeof useControlSessions>;
}

export function BrowserRow({
  browser,
  isCurrent,
  isDefault = false,
  busyAction,
  onAction,
  onOpenConsole,
  controlSessions,
}: BrowserRowProps) {
  const sessions = controlSessions.sessions.filter(
    session => session.browserId === browser.browserId,
  );
  const [expanded, setExpanded] = useState(browser.status === 'pairing');
  const [confirmingAction, setConfirmingAction] = useState<'close' | 'cleanup' | 'detach' | null>(
    null,
  );
  const cancelConfirmRef = useRef<HTMLButtonElement | null>(null);
  const confirmTriggerRefs = useRef<
    Partial<Record<'close' | 'cleanup' | 'detach', HTMLButtonElement | null>>
  >({});
  const restoreFocusToRef = useRef<'close' | 'cleanup' | 'detach' | null>(null);
  const managed = browser.type === 'managed' ? browser : null;
  const operations = managed?.operations ?? [];
  const canStart = operations.includes('start');
  const canClose = operations.includes('close');
  const canCleanup = browser.status === 'stopped' && operations.includes('deleteData');
  const canDetach = operations.includes('detach');
  const activeConfirmingAction =
    confirmingAction === 'close'
      ? canClose
        ? 'close'
        : null
      : confirmingAction === 'cleanup'
        ? canCleanup
          ? 'cleanup'
          : null
        : confirmingAction === 'detach'
          ? canDetach
            ? 'detach'
            : null
          : null;
  useEffect(() => {
    if (confirmingAction && !activeConfirmingAction) {
      setConfirmingAction(null);
      return;
    }
    if (activeConfirmingAction && !busyAction) {
      cancelConfirmRef.current?.focus();
      return;
    }
    if (!activeConfirmingAction && restoreFocusToRef.current) {
      const target = restoreFocusToRef.current;
      restoreFocusToRef.current = null;
      confirmTriggerRefs.current[target]?.focus();
    }
  }, [activeConfirmingAction, busyAction, confirmingAction]);
  const cancelConfirmation = () => {
    restoreFocusToRef.current = activeConfirmingAction;
    setConfirmingAction(null);
  };
  const canSync = operations.includes('syncCookies');
  const canCopyAccess = operations.includes('access');
  const summaryReference = browser.references?.find(item => item.summary);
  const summaryReferenceId = summaryReference?.id ?? browser.pairing?.code;
  const detailId = `browser-manager-details-${browser.browserId}`;
  const detailAction = expanded ? t('browserManagerHideDetails') : t('browserManagerShowDetails');
  const actionDisabled = busyAction !== null;
  const actionButtonClass =
    'cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary disabled:cursor-wait disabled:opacity-50';

  return (
    <section aria-label={browser.name}>
      <div
        className="group flex min-h-12.5 cursor-pointer items-center transition-colors hover:bg-bg-hover/40"
        onClick={() => setExpanded(value => !value)}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-bg-secondary text-text-secondary">
            {browser.status === 'pairing' ? (
              <QrCode className="h-3.5 w-3.5" />
            ) : (
              <Laptop className="h-3.5 w-3.5" />
            )}
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-xs font-medium text-text-primary">{browser.name}</span>
              {isDefault && (
                <span className="shrink-0 whitespace-nowrap rounded-sm bg-emerald-600/10 px-1.5 py-0.5 text-3xs text-emerald-700 dark:text-emerald-400">
                  {t('browserManagerDefault')}
                </span>
              )}
              {isCurrent && (
                <span className="rounded-sm bg-bg-hover px-1.5 py-0.5 text-3xs text-text-secondary">
                  {t('browserManagerCurrent')}
                </span>
              )}
              {managed && <ManagedBrowserBadges browser={managed} />}
            </span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-3xs text-text-secondary">
              <span
                className={clsx(
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  browser.status === 'connected'
                    ? 'bg-green-500'
                    : browser.status === 'running_disconnected' || browser.status === 'pairing'
                      ? 'bg-amber-500'
                      : 'bg-gray-400',
                )}
              />
              <span>{statusText(browser.status)}</span>
              {summaryReferenceId && (
                <span className="min-w-0 truncate font-mono" title={summaryReferenceId}>
                  · {summaryReferenceId}
                </span>
              )}
            </span>
          </span>
        </div>

        {(browser.status === 'connected' &&
          (!isDefault || onOpenConsole) &&
          !activeConfirmingAction) ||
        managed ? (
          <div
            className="flex shrink-0 items-center gap-1"
            onClick={event => event.stopPropagation()}
          >
            {browser.status === 'connected' && !isDefault && !activeConfirmingAction && (
              <button
                type="button"
                onClick={() => onAction('setDefault', browser)}
                disabled={actionDisabled}
                className={clsx(
                  'cursor-pointer whitespace-nowrap rounded px-1.5 py-0.5 text-3xs text-text-secondary transition-opacity hover:bg-bg-hover hover:text-text-primary focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-accent-blue disabled:cursor-wait disabled:opacity-50',
                  busyAction === 'setDefault'
                    ? 'pointer-events-auto opacity-100'
                    : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
                )}
              >
                {busyAction === 'setDefault' ? (
                  <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  t('browserManagerSetDefault')
                )}
              </button>
            )}
            {browser.status === 'connected' && onOpenConsole && !activeConfirmingAction && (
              <button
                type="button"
                onClick={() => onOpenConsole(browser)}
                disabled={actionDisabled}
                title={t('browserConsoleOpenAria', browser.name)}
                aria-label={t('browserConsoleOpenAria', browser.name)}
                className={clsx(
                  actionButtonClass,
                  'focus-visible:ring-1 focus-visible:ring-accent-blue',
                )}
              >
                <SquareTerminal className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            {managed &&
              (activeConfirmingAction && !busyAction ? (
                <div
                  className="flex items-center gap-1"
                  onKeyDown={event => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      event.stopPropagation();
                      cancelConfirmation();
                    }
                  }}
                >
                  <span
                    className="text-2xs text-text-secondary"
                    title={
                      activeConfirmingAction === 'detach'
                        ? t('browserManagerDetachConfirm')
                        : undefined
                    }
                  >
                    {activeConfirmingAction === 'close'
                      ? t('browserManagerCloseConfirmInline')
                      : activeConfirmingAction === 'cleanup'
                        ? t('browserManagerCleanupConfirmInline')
                        : t('browserManagerDetachConfirmInline')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const action = activeConfirmingAction;
                      restoreFocusToRef.current = null;
                      setConfirmingAction(null);
                      onAction(action, browser);
                    }}
                    className="cursor-pointer rounded p-0.5 text-red-600 transition-colors hover:bg-red-600/10 dark:text-red-400"
                    title={t('confirm')}
                    aria-label={t('confirm')}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    ref={cancelConfirmRef}
                    type="button"
                    onClick={cancelConfirmation}
                    className="cursor-pointer rounded p-0.5 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
                    title={t('cancel')}
                    aria-label={t('cancel')}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  {canCopyAccess && (
                    <button
                      type="button"
                      onClick={() => onAction('access', managed)}
                      disabled={actionDisabled}
                      className={actionButtonClass}
                      title={t('browserManagerCopyAccess')}
                      aria-label={t('browserManagerCopyAccess')}
                    >
                      {busyAction === 'access' ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Link2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {canSync && (
                    <button
                      type="button"
                      onClick={() => onAction('sync', managed)}
                      disabled={actionDisabled}
                      className={actionButtonClass}
                      title={t('browserManagerSyncLogin')}
                      aria-label={t('browserManagerSyncLogin')}
                    >
                      <Cookie className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {canStart && (
                    <button
                      type="button"
                      onClick={() => onAction('start', managed)}
                      disabled={actionDisabled}
                      className="cursor-pointer rounded p-1 text-blue-600 transition-colors hover:bg-blue-600/10 disabled:cursor-wait disabled:opacity-50 dark:text-blue-400"
                      title={t('browserManagerStart')}
                      aria-label={t('browserManagerStart')}
                    >
                      {busyAction === 'start' ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {canClose && (
                    <button
                      ref={node => {
                        confirmTriggerRefs.current.close = node;
                      }}
                      type="button"
                      onClick={() => setConfirmingAction('close')}
                      disabled={actionDisabled}
                      className="cursor-pointer rounded p-1 text-red-600 transition-colors hover:bg-red-600/10 disabled:cursor-wait disabled:opacity-50 dark:text-red-400"
                      title={t('browserManagerClose')}
                      aria-label={t('browserManagerClose')}
                    >
                      {busyAction === 'close' ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Power className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {canCleanup && (
                    <button
                      ref={node => {
                        confirmTriggerRefs.current.cleanup = node;
                      }}
                      type="button"
                      onClick={() => setConfirmingAction('cleanup')}
                      disabled={actionDisabled}
                      className="cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-red-600/10 hover:text-red-600 disabled:cursor-wait disabled:opacity-50 dark:hover:text-red-400"
                      title={t('browserManagerCleanup')}
                      aria-label={t('browserManagerCleanup')}
                    >
                      {busyAction === 'cleanup' ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                  {canDetach && (
                    <button
                      ref={node => {
                        confirmTriggerRefs.current.detach = node;
                      }}
                      type="button"
                      onClick={() => setConfirmingAction('detach')}
                      disabled={actionDisabled}
                      className={actionButtonClass}
                      title={t('browserManagerDetach')}
                      aria-label={t('browserManagerDetach')}
                    >
                      {busyAction === 'detach' ? (
                        <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <LogOut className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </>
              ))}
            <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
          </div>
        ) : null}

        <button
          type="button"
          onClick={event => {
            event.stopPropagation();
            setExpanded(value => !value);
          }}
          aria-expanded={expanded}
          aria-controls={detailId}
          aria-label={`${detailAction}: ${browser.name}`}
          title={detailAction}
          className="mr-2 cursor-pointer rounded p-1 text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
        >
          <ChevronRight
            className={clsx('h-3.5 w-3.5 transition-transform', expanded && 'rotate-90')}
          />
        </button>
      </div>

      <ControlSessions
        sessions={sessions}
        busy={controlSessions.busy}
        onUpdate={controlSessions.update}
        onView={controlSessions.view}
      />

      {expanded && (
        <div id={detailId}>
          <BrowserDetails browser={browser} />
        </div>
      )}
    </section>
  );
}

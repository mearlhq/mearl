import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import { Link2 } from 'lucide-react';
import { BROWSER_REQUEST_UI_CHANGED } from '../../../shared/browserRequestUi';
import { setupPresetCommand, type InstallationOpening } from '../../../shared/installation';
import {
  PRESET_MANAGEMENT_ACTION,
  type InstalledPreset,
  type PendingDefaultPresetInstall,
  type PresetAutoUpdateResult,
} from '../../../shared/presetAutoUpdate';
import { t } from '../../panel/utils/i18n';
import { showToast } from '../../panel/utils/toast';
import { Installation } from '../../installation/Installation';
import { Button } from './Button';

async function request<T>(
  operation:
    | 'status'
    | 'pending-default'
    | 'dismiss-pending'
    | 'retry-pending'
    | 'install-available'
    | 'install'
    | 'update',
  options?: { inline?: true; presetId?: string; source?: string },
): Promise<T> {
  const response = await chrome.runtime.sendMessage({
    action: PRESET_MANAGEMENT_ACTION,
    operation,
    ...options,
  });
  if (!response?.success) throw new Error(response?.error);
  return response.data;
}

function installationDialogContainer() {
  // The settings iframe shares the extension origin with the Popup.
  try {
    return window.parent.document.body ?? document.body;
  } catch {
    return document.body;
  }
}

export function InstalledPresets() {
  const [presets, setPresets] = useState<InstalledPreset[]>();
  const [pendingDefault, setPendingDefault] = useState<PendingDefaultPresetInstall | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [sourceDraft, setSourceDraft] = useState<string>();
  const [canInstall, setCanInstall] = useState(false);
  const [installation, setInstallation] = useState<{
    session: string;
    previousSource?: string;
  }>();
  const [opening, setOpening] = useState(false);
  const installTrigger = useRef<HTMLButtonElement | null>(null);

  const refreshPending = () => {
    void request<PendingDefaultPresetInstall | null>('pending-default').then(
      pending => {
        const valid =
          pending &&
          typeof pending === 'object' &&
          typeof pending.guide === 'string' &&
          typeof pending.status === 'string'
            ? pending
            : null;
        setPendingDefault(valid);
      },
      () => {
        setPendingDefault(null);
      },
    );
  };

  useEffect(() => {
    let mounted = true;
    let version = 0;
    const refresh = () => {
      const current = ++version;
      void request<InstalledPreset[]>('status').then(
        result => {
          if (!mounted || current !== version) return;
          setStatusFailed(!Array.isArray(result));
          if (Array.isArray(result)) {
            setPresets(result);
            if (result.length === 0) refreshPending();
            else setPendingDefault(null);
          }
        },
        () => {
          if (mounted && current === version) setStatusFailed(true);
        },
      );
    };
    const onMessage = (message: { action?: string }) => {
      if (message?.action === BROWSER_REQUEST_UI_CHANGED) refresh();
    };
    refresh();
    window.addEventListener('focus', refresh);
    chrome.runtime.onMessage.addListener(onMessage);
    return () => {
      mounted = false;
      window.removeEventListener('focus', refresh);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, []);

  const isEmpty = presets?.length === 0;
  useEffect(() => {
    if (!isEmpty) {
      setPendingDefault(null);
      return;
    }
    let active = true;
    void request<boolean>('install-available').then(
      available => {
        if (active) setCanInstall(available === true);
      },
      () => {
        if (active) setCanInstall(false);
      },
    );
    return () => {
      active = false;
    };
  }, [isEmpty]);

  useLayoutEffect(() => {
    if (installation) return;
    installTrigger.current?.focus({ preventScroll: true });
    installTrigger.current = null;
  }, [installation]);

  async function openInstall(
    trigger: HTMLButtonElement,
    selection: { presetId?: string; source?: string },
  ) {
    setOpening(true);
    try {
      const opened = await request<InstallationOpening>('install', {
        inline: true,
        ...selection,
      });
      if (opened.inline) {
        installTrigger.current = trigger;
        setInstallation({ session: opened.session, previousSource: presets?.[0]?.source });
      }
    } catch (error) {
      const unavailable =
        error instanceof Error && error.message.includes('INSTALLATION_PRESET_UNAVAILABLE');
      const invalid =
        error instanceof Error && error.message.includes('INSTALLATION_SOURCE_DENIED');
      if (!unavailable && !invalid)
        console.warn('[Installation] Could not open the preset selector', error);
      const message = invalid
        ? t('presetManagementInvalidLink')
        : unavailable
          ? t('presetManagementNoPresets')
          : t('presetManagementOpenFailed');
      showToast(message, 'error');
    } finally {
      setOpening(false);
    }
  }

  async function updatePreset(presetId: string, source: string, trigger: HTMLButtonElement) {
    setOpening(true);
    try {
      const result = await request<PresetAutoUpdateResult>('update', { presetId, source });
      if (result.status === 'permission-required') {
        showToast(t('presetManagementUpdatePermission'), 'info', 5000, {
          label: t('presetInstallAllow'),
          onClick: () => {
            void openInstall(trigger, { source });
          },
        });
      } else if (result.status === 'waiting-native') {
        if (result.error === 'INSTALLATION_NATIVE_MISMATCH') {
          await openInstall(trigger, { source });
          return;
        }
        const message =
          result.error === 'INSTALLATION_HOST_OUTDATED'
            ? t('presetManagementHostOutdated')
            : t('presetInstallNativeSync');
        const command = setupPresetCommand(source, /Win/.test(navigator.platform));
        showToast(message, 'info', 8000, {
          label: t('presetInstallCopy'),
          onClick: () => {
            void (async () => {
              try {
                if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
                await navigator.clipboard.writeText(command);
                showToast(t('presetInstallCopied'), 'success');
              } catch {
                showToast(t('presetInstallCopyFailed'), 'error');
              }
            })();
          },
        });
      } else if (result.error === 'INSTALLATION_SYNC_PENDING') {
        showToast(t('presetInstallLocalIncomplete'), 'info', 5000, {
          label: t('presetInstallLocalRetry'),
          onClick: () => {
            void openInstall(trigger, { source });
          },
        });
      } else if (result.status === 'updated' || result.status === 'current') {
        showToast(
          t(result.status === 'updated' ? 'presetManagementUpdated' : 'presetManagementCurrent'),
          'success',
        );
        void request<InstalledPreset[]>('status')
          .then(result => {
            if (Array.isArray(result)) {
              setPresets(result);
              setStatusFailed(false);
            }
          })
          .catch(() => {});
      } else {
        showToast(t('presetManagementUpdateFailed'), 'error');
      }
    } catch {
      showToast(t('presetManagementUpdateFailed'), 'error');
    } finally {
      setOpening(false);
    }
  }

  async function retryPendingDefault(trigger: HTMLButtonElement) {
    setOpening(true);
    try {
      const result = await request<PresetAutoUpdateResult | InstallationOpening>('retry-pending', {
        inline: true,
      });
      if (result && 'inline' in result && result.inline) {
        installTrigger.current = trigger;
        setInstallation({ session: result.session });
        return;
      }
      if (result && 'status' in result) {
        if (result.status === 'updated' || result.status === 'current') {
          showToast(
            t(result.status === 'updated' ? 'presetManagementUpdated' : 'presetManagementCurrent'),
            'success',
          );
          setPendingDefault(null);
          void request<InstalledPreset[]>('status')
            .then(next => {
              if (Array.isArray(next)) {
                setPresets(next);
                setStatusFailed(false);
              }
            })
            .catch(() => {});
        } else if (result.status === 'waiting-native') {
          showToast(t('presetInstallNativeSync'), 'info');
        } else if (result.status === 'permission-required') {
          showToast(t('presetManagementPendingPermission'), 'info');
        } else if (result.status === 'failed') {
          showToast(t('presetManagementUpdateFailed'), 'error');
        }
        refreshPending();
      }
    } catch {
      showToast(t('presetManagementOpenFailed'), 'error');
    } finally {
      setOpening(false);
    }
  }

  async function dismissPendingDefault() {
    try {
      await request('dismiss-pending');
      setPendingDefault(null);
    } catch {
      // Ignoring a transient dismiss failure leaves the current state intact.
    }
  }

  const currentPreset = presets?.[0];
  const installedSource = currentPreset?.source;
  const source = sourceDraft ?? (installedSource?.startsWith('https://') ? installedSource : '');
  const sourceUrl = source.trim();
  const canSubmit = Boolean(sourceUrl || currentPreset || canInstall || pendingDefault);
  const pendingStatusText = pendingDefault
    ? pendingDefault.status === 'permission-required'
      ? t('presetManagementPendingPermission')
      : pendingDefault.status === 'waiting-native'
        ? t('presetManagementPendingNative')
        : t('presetManagementPendingRetry')
    : null;
  const installer =
    installation &&
    createPortal(
      <Installation
        key={installation.session}
        embeddedSession={installation.session}
        onClose={() => {
          setInstallation(undefined);
          void request<InstalledPreset[]>('status')
            .then(result => {
              if (Array.isArray(result)) {
                setPresets(result);
                setStatusFailed(false);
                if (result[0]?.source !== installation.previousSource) setSourceDraft(undefined);
                if (result.length === 0) refreshPending();
                else setPendingDefault(null);
              }
            })
            .catch(() => {});
        }}
      />,
      installationDialogContainer(),
    );
  return (
    <>
      <section id="installed-presets" className="space-y-3" aria-label={t('presetManagementTitle')}>
        {(presets?.length ? presets : [undefined]).map((preset, index) => (
          <div
            key={index === 0 ? 'primary' : (preset?.nativeRevision ?? preset?.browserRevision)}
            className={clsx(
              'rounded border border-border bg-bg-secondary p-4',
              index === 0 &&
                'grid gap-2 sm:min-h-18 sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] sm:items-center sm:gap-4',
            )}
          >
            <div
              className={clsx(
                'flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5',
                index === 0 && 'sm:flex-col sm:items-start',
              )}
            >
              <h2 className="shrink-0 text-xs font-medium text-text-primary">
                {index === 0 ? t('presetManagementTitle') : preset?.id}
              </h2>
              {preset ? (
                <div className="flex min-w-0 items-baseline gap-x-1.5 text-2xs text-text-secondary">
                  {index === 0 && (
                    <span className="min-w-0 truncate" title={preset.id}>
                      {preset.id}
                    </span>
                  )}
                  {preset.version && <span className="shrink-0">v{preset.version}</span>}
                  {preset.nativeRevision && (
                    <span className="min-w-0 truncate" title={t('presetManagementLocal')}>
                      {t('presetManagementLocal')}
                    </span>
                  )}
                  {index > 0 && (
                    <span className="min-w-0 flex-1 truncate" title={preset.source}>
                      {preset.source}
                    </span>
                  )}
                </div>
              ) : (
                <div className="min-w-0 space-y-1">
                  <p role="status" className="min-w-0 break-words text-xs text-text-secondary">
                    {statusFailed
                      ? t('presetManagementStatusFailed')
                      : pendingStatusText
                        ? pendingStatusText
                        : isEmpty
                          ? t('presetManagementDescription')
                          : t('loading')}
                  </p>
                  {isEmpty && pendingDefault && (
                    <div className="flex items-center gap-2 text-2xs">
                      <button
                        type="button"
                        className="cursor-pointer rounded text-text-secondary hover:text-text-primary hover:underline focus-visible:outline focus-visible:outline-accent-blue disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={opening}
                        onClick={() => {
                          void dismissPendingDefault();
                        }}
                      >
                        {t('presetManagementDismiss')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            {index === 0 && (
              <form
                className="flex min-w-0 items-stretch gap-2"
                onSubmit={event => {
                  event.preventDefault();
                  const trigger = event.currentTarget.querySelector<HTMLButtonElement>('button');
                  if (!trigger || opening || !canSubmit) return;
                  if (currentPreset && sourceUrl && sourceUrl === installedSource) {
                    void updatePreset(currentPreset.id, sourceUrl, trigger);
                  } else if (!sourceUrl && !currentPreset && pendingDefault) {
                    void retryPendingDefault(trigger);
                  } else {
                    void openInstall(
                      trigger,
                      sourceUrl
                        ? { source: sourceUrl }
                        : currentPreset
                          ? { presetId: currentPreset.id }
                          : {},
                    );
                  }
                }}
              >
                <div className="relative flex min-w-0 flex-1">
                  <Link2
                    aria-hidden="true"
                    className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-text-secondary"
                  />
                  <input
                    type="url"
                    maxLength={4096}
                    aria-label={t('presetManagementLink')}
                    placeholder={
                      currentPreset
                        ? t('presetManagementLinkPlaceholderUpdate')
                        : canInstall
                          ? t('presetManagementLinkPlaceholderInstall')
                          : t('presetManagementLink')
                    }
                    title={source || undefined}
                    className="min-w-0 flex-1 rounded border border-border bg-bg-primary pl-8 pr-2.5 text-xs text-text-primary focus-visible:outline focus-visible:outline-accent-blue"
                    value={source}
                    onChange={event => setSourceDraft(event.currentTarget.value)}
                  />
                </div>
                <Button
                  type="submit"
                  className="min-w-16 shrink-0 aria-busy:disabled:opacity-100"
                  disabled={opening || !canSubmit}
                  loading={opening}
                >
                  {currentPreset
                    ? t('presetManagementUpdate')
                    : !sourceUrl && pendingDefault
                      ? t('presetManagementRetry')
                      : t('presetManagementInstall')}
                </Button>
              </form>
            )}
          </div>
        ))}
      </section>
      {installer}
    </>
  );
}

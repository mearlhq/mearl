import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, ChevronDown, Loader2, PackagePlus, RefreshCw } from 'lucide-react';
import { clsx } from 'clsx';
import type { PresetComponentSelection } from '@mearl/preset';
import { browserUiText } from '@mearl/preset/bundles';
import { getCurrentLanguage, t } from '../panel/utils/i18n';
import { showToast } from '../panel/utils/toast';
import { Button } from '../options/components/Button';
import { CopyButton } from '../panel/components/CopyButton';
import { Modal, ModalContent, ModalFooter, ModalHeader } from '../panel/components/modal/Modal';
import { AgentPreferencesSection } from './AgentPreferencesSection';
import {
  INSTALLATION_ACTION,
  setupPresetCommand,
  type InstallationPreview,
  type InstallationPreviewItem,
  type InstallationView,
} from '../../shared/installation';

async function call(
  operation: 'inspect' | 'install' | 'retry' | 'confirmSource' | 'selectPreset' | 'grant',
  session: string,
  {
    authorize,
    replaceSkills,
    presetId,
    origins,
    components,
  }: {
    authorize?: boolean;
    replaceSkills?: string[];
    presetId?: string;
    origins?: string[];
    components?: PresetComponentSelection;
  } = {},
): Promise<InstallationView> {
  const result = await chrome.runtime.sendMessage({
    action: INSTALLATION_ACTION,
    operation,
    session,
    ...(presetId ? { presetId } : {}),
    ...(origins ? { origins } : {}),
    ...(authorize ? { authorize } : {}),
    ...(replaceSkills?.length ? { replaceSkills } : {}),
    ...(components !== undefined ? { components } : {}),
  });
  if (!result?.success) {
    console.warn('[Installation] Request failed', {
      operation,
      error: result?.error || 'INSTALLATION_UNAVAILABLE',
    });
    throw new Error(result?.error || 'INSTALLATION_UNAVAILABLE');
  }
  return result.data;
}

function installationError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (
    text.includes('SESSION_EXPIRED') ||
    text.includes('SOURCE_EXPIRED') ||
    text.includes('CATALOG_CHANGED') ||
    text.includes('SELECTION_CHANGED')
  )
    return t('presetInstallSessionExpired');
  if (text.includes('SOURCE_DENIED') || text.includes('SOURCE_CHANGED'))
    return t('presetInstallSourceChanged');
  if (text.includes('INVALID_PRESET_INSTALLATION_REQUEST'))
    return t('presetInstallHostUpdateRequired');
  if (text.includes('INVALID_SKILL_REPLACEMENT_SELECTION'))
    return t('presetInstallReplacementChanged');
  const manifestPermission = 'INSTALLATION_MANIFEST_PERMISSION_REQUIRED ';
  if (text.startsWith(manifestPermission))
    return t('presetInstallManifestPermissionRequired', text.slice(manifestPermission.length));
  if (text === 'INSTALLATION_PERMISSION_RETRY') return t('presetInstallPermissionRetry');
  if (text.includes('PERMISSION')) return t('presetInstallPermissionFailed');
  if (text.includes('BUNDLE_INTEGRITY')) return t('presetInstallIntegrityFailed');
  if (
    text.includes('BUNDLE_INVALID') ||
    text.includes('PRESET_INVALID') ||
    text.includes('BUNDLE_INCOMPATIBLE') ||
    text.includes('PRESET_INCOMPATIBLE')
  )
    return t('presetInstallConfigurationFailed');
  return t('presetInstallFailed');
}

function componentReason(reason: string): string {
  switch (reason) {
    case 'SKILL_NOT_INSTALLED':
    case 'PROVIDER_INSTALL_REQUIRED':
    case 'INSTALL_REQUIRED':
      return t('presetInstallComponentMissing');
    case 'SKILL_SOURCE_CONFLICT':
    case 'PROVIDER_SOURCE_CONFLICT':
      return t('presetInstallComponentConflict');
    case 'SKILL_PLUGIN_REGISTRATION_CONFLICT':
      return t('presetInstallComponentRegistrationConflict');
    case 'SKILL_PLUGIN_REGISTRATION_REQUIRED':
      return t('presetInstallComponentRegistrationPending');
    case 'PLUGIN_CATALOG_SYNC_REQUIRED':
      return t('presetInstallCatalogPending');
    case 'HOST_SYNC_REQUIRED':
      return t('presetInstallHostPending');
    default:
      return t('presetInstallComponentPending');
  }
}

export function Installation({
  embeddedSession,
  onClose,
}: { embeddedSession?: string; onClose?: () => void } = {}) {
  const session = embeddedSession ?? new URLSearchParams(location.search).get('session') ?? '';
  const source = new URLSearchParams(location.search).get('source');
  const explicitEntry = Boolean(embeddedSession) || source === 'website' || source === 'settings';
  const [view, setView] = useState<InstallationView>();
  const [previews, setPreviews] = useState<Record<string, InstallationPreview>>({});
  const [componentChoices, setComponentChoices] = useState<Record<string, Record<string, boolean>>>(
    {},
  );
  const [phase, setPhase] = useState<
    'loading' | 'source' | 'permission' | 'authorizing' | 'installing' | 'done' | 'error'
  >('loading');
  const [error, setError] = useState('');
  const [nativeSync, setNativeSync] = useState(false);
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const [switchingPreset, setSwitchingPreset] = useState(false);
  const [closing, setClosing] = useState(false);
  const active = useRef(true);
  const generation = useRef(0);
  const busy = useRef(false);
  const replacementConfirmation = useRef<HTMLDivElement>(null);
  const replacementButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmReplacement) replacementConfirmation.current?.focus();
    else replacementButton.current?.focus();
  }, [confirmReplacement]);

  const showInstallationResult = (result: InstallationView) => {
    setView(result);
    const done = result.ready || result.browserReady || result.browserRequired === false;
    if (done && embeddedSession && result.ready && !result.hostUpdateRequired) {
      showToast(t('presetInstallAllReady'), 'success');
    }
    setPhase(done ? 'done' : 'error');
    if (!done) setError(t('presetInstallFailed'));
  };
  const showInstallationError = (error: unknown) => {
    const needsNative = error instanceof Error && error.message.includes('NATIVE_SYNC_REQUIRED');
    setNativeSync(needsNative);
    setError(needsNative ? t('presetInstallNativeSync') : installationError(error));
    setPhase('error');
  };
  const initialItemSelected = (presetId: string, item: InstallationPreviewItem) => {
    if (item.required) return true;
    const installedList = view?.installedComponents?.[item.kind];
    if (Array.isArray(installedList)) {
      if (installedList.includes(item.id)) return true;
      if (view?.installedPresetId === presetId) return false;
    }
    const saved = view?.presetId === presetId ? view.componentSelection?.[item.kind] : undefined;
    return saved && Object.hasOwn(saved, item.id) ? saved[item.id] : item.defaultEnabled;
  };
  const isItemSelected = (presetId: string, item: InstallationPreviewItem) => {
    if (item.required) return true;
    const edited = componentChoices[presetId];
    const key = `${item.kind}:${item.id}`;
    return edited && Object.hasOwn(edited, key) ? edited[key] : initialItemSelected(presetId, item);
  };
  const toggleItem = (presetId: string, item: InstallationPreviewItem) => {
    if (item.required) return;
    const key = `${item.kind}:${item.id}`;
    const currentChecked = isItemSelected(presetId, item);
    setComponentChoices(prev => ({
      ...prev,
      [presetId]: { ...(prev[presetId] ?? {}), [key]: !currentChecked },
    }));
  };
  const buildComponentSelection = (presetId: string): PresetComponentSelection | undefined => {
    const items = previews[presetId]?.items;
    if (!items?.length) return undefined;
    const skills: Record<string, boolean> = {};
    const providers: Record<string, boolean> = {};
    let differsFromDefault = false;
    for (const item of items) {
      if (item.required) continue;
      const checked = isItemSelected(presetId, item);
      if (checked !== item.defaultEnabled) {
        differsFromDefault = true;
        if (item.kind === 'skills') skills[item.id] = checked;
        else providers[item.id] = checked;
      }
    }
    if (differsFromDefault) {
      return {
        ...(Object.keys(skills).length ? { skills } : {}),
        ...(Object.keys(providers).length ? { providers } : {}),
      };
    }
    const hadSavedOverride =
      view?.presetId === presetId &&
      Boolean(
        (view.componentSelection?.skills && Object.keys(view.componentSelection.skills).length) ||
        (view.componentSelection?.providers &&
          Object.keys(view.componentSelection.providers).length),
      );
    return hadSavedOverride ? {} : undefined;
  };

  const install = async (
    selected: InstallationView,
    authorize: boolean,
    retry = false,
    replaceSkills?: string[],
  ) => {
    if (busy.current) return;
    busy.current = true;
    setPhase('installing');
    setError('');
    setNativeSync(false);
    setConfirmReplacement(false);
    try {
      const components = retry ? undefined : buildComponentSelection(selected.presetId);
      const result = await call(retry ? 'retry' : 'install', selected.session, {
        authorize,
        replaceSkills,
        presetId: selected.presetId,
        components,
      });
      if (active.current) showInstallationResult(result);
    } catch (error) {
      if (active.current) showInstallationError(error);
    } finally {
      busy.current = false;
    }
  };
  const loadPreviews = async (
    targetSession: string,
  ): Promise<Record<string, InstallationPreview>> => {
    try {
      const result = await chrome.runtime.sendMessage({
        action: INSTALLATION_ACTION,
        operation: 'preview',
        session: targetSession,
      });
      return result?.success ? (result.data ?? {}) : {};
    } catch {
      return {};
    }
  };
  const refresh = async () => {
    const turn = ++generation.current;
    setPhase('loading');
    setError('');
    setConfirmReplacement(false);
    try {
      const selected = await call('inspect', session);
      if (!active.current || turn !== generation.current) return;
      if (selected.needsSourceConfirmation) {
        setView(selected);
        setPhase('source');
      } else if (!selected.needsInstall) {
        setView(selected);
        setPhase(
          selected.ready || selected.browserReady || selected.browserRequired === false
            ? 'done'
            : 'error',
        );
        if (!selected.ready && !selected.browserReady && selected.browserRequired !== false)
          setError(t('presetInstallSessionExpired'));
      } else if (
        selected.sourceRequest ||
        selected.presetChoices?.length ||
        selected.missingOrigins.length ||
        selected.missingAuthorization.length
      ) {
        const nextPreviews = await loadPreviews(selected.session);
        if (!active.current || turn !== generation.current) return;
        setPreviews(nextPreviews);
        setView(selected);
        setPhase('permission');
      } else {
        setView(selected);
        await install(selected, false);
      }
    } catch (error) {
      if (!active.current || turn !== generation.current) return;
      let refreshError = error;
      if (
        error instanceof Error &&
        error.message.includes('SESSION_EXPIRED') &&
        !explicitEntry &&
        !view?.sourceRequest
      ) {
        try {
          const result = await chrome.runtime.sendMessage({
            action: INSTALLATION_ACTION,
            operation: 'restart',
          });
          if (!result?.success || typeof result.data?.session !== 'string') {
            // A failed restart reports its own error independently of the expired session.
            // eslint-disable-next-line preserve-caught-error
            throw new Error(result?.error || 'INSTALLATION_UNAVAILABLE');
          }
          if (!active.current || turn !== generation.current) return;
          const url = new URL(location.href);
          url.searchParams.set('session', result.data.session);
          location.replace(url.href);
          return;
        } catch (failure) {
          refreshError = failure;
        }
      }
      if (active.current && turn === generation.current) {
        setError(installationError(refreshError));
        setPhase('error');
      }
    }
  };
  useEffect(() => {
    active.current = true;
    void refresh();
    return () => {
      active.current = false;
      generation.current++;
    };
  }, [session]);

  const confirmSource = async (selected: InstallationView) => {
    if (busy.current) return;
    busy.current = true;
    setPhase('installing');
    setError('');
    try {
      const result = await call('confirmSource', selected.session);
      const nextPreviews = await loadPreviews(result.session);
      if (active.current) {
        setPreviews(nextPreviews);
        setView(result);
        setPhase('permission');
      }
    } catch (error) {
      if (active.current) {
        setError(installationError(error));
        setPhase('source');
      }
    } finally {
      busy.current = false;
    }
  };
  const choosePreset = async (presetId: string) => {
    if (!view || busy.current || presetId === view.presetId) return;
    busy.current = true;
    setSwitchingPreset(true);
    setError('');
    try {
      const result = await call('selectPreset', view.session, { presetId });
      if (active.current) setView(result);
    } catch (error) {
      if (active.current) setError(installationError(error));
    } finally {
      busy.current = false;
      if (active.current) setSwitchingPreset(false);
    }
  };
  const cancel = async () => {
    if ((!view && !embeddedSession) || busy.current) return;
    busy.current = true;
    try {
      const result = await chrome.runtime.sendMessage({
        action: INSTALLATION_ACTION,
        operation: 'cancel',
        session: view?.session ?? session,
      });
      if (!embeddedSession) {
        if (!result?.success) throw new Error(result?.error || 'INSTALLATION_UNAVAILABLE');
        window.close();
      }
    } catch (error) {
      if (active.current && !embeddedSession) setError(installationError(error));
    } finally {
      if (active.current && embeddedSession) setClosing(true);
      else busy.current = false;
    }
  };
  const grantEmbedded = async (selected: InstallationView) => {
    busy.current = true;
    setPhase('authorizing');
    const source = selected.needsSourceConfirmation;
    try {
      const components = source ? undefined : buildComponentSelection(selected.presetId);
      const result = await call('grant', selected.session, {
        origins: selected.missingOrigins,
        presetId: source ? undefined : selected.presetId,
        components,
      });
      if (!active.current) return;
      if (source) {
        const nextPreviews = await loadPreviews(result.session);
        if (!active.current) return;
        setPreviews(nextPreviews);
        setView(result);
        setPhase('permission');
      } else {
        showInstallationResult(result);
      }
    } catch (error) {
      if (!active.current) return;
      if (source || (error instanceof Error && error.message.includes('PERMISSION'))) {
        setError(installationError(error));
        setPhase(source ? 'source' : 'permission');
      } else {
        showInstallationError(error);
      }
    } finally {
      busy.current = false;
    }
  };
  const allow = () => {
    if (!view || busy.current) return;
    setError('');
    const proceed = () =>
      view.needsSourceConfirmation ? confirmSource(view) : install(view, true);
    const retryPhase = view.needsSourceConfirmation ? 'source' : 'permission';
    if (!view.missingOrigins.length) {
      void proceed();
      return;
    }
    if (embeddedSession) {
      void grantEmbedded(view);
      return;
    }
    busy.current = true;
    // Invoke directly from this foreground click before awaiting any work.
    let request: Promise<boolean>;
    try {
      request = chrome.permissions.request({ origins: view.missingOrigins });
    } catch {
      busy.current = false;
      setError(t('presetInstallPermissionFailed'));
      return;
    }
    setPhase('authorizing');
    void request.then(
      granted => {
        busy.current = false;
        if (!active.current) return;
        if (!granted) {
          setError(t('presetInstallPermissionFailed'));
          setPhase(retryPhase);
          return;
        }
        return proceed();
      },
      () => {
        busy.current = false;
        if (active.current) {
          setError(t('presetInstallPermissionFailed'));
          setPhase(retryPhase);
        }
      },
    );
  };
  const copyCommand = async () => {
    if (!view) return false;
    try {
      await navigator.clipboard.writeText(
        setupPresetCommand(view.source, /Win/.test(navigator.platform)),
      );
      return true;
    } catch {
      if (active.current) setError(t('presetInstallCopyFailed'));
      return false;
    }
  };
  const pending = view?.localComponentCount ?? 0;
  const allReady = view?.ready === true;
  const isSubmitting = phase === 'authorizing' || phase === 'installing';
  const displayPhase =
    isSubmitting && view
      ? view.needsSourceConfirmation
        ? 'source'
        : view.needsInstall &&
            (view.sourceRequest ||
              view.presetChoices?.length ||
              view.missingOrigins.length ||
              view.missingAuthorization.length)
          ? 'permission'
          : !view.needsInstall
            ? 'done'
            : phase
      : phase;
  const purposePreviews =
    displayPhase === 'permission' && view
      ? Object.entries(previews).flatMap(([id, preview]) => {
          const purpose = preview.purpose && browserUiText(preview.purpose, getCurrentLanguage());
          const counts = purpose
            ? []
            : [
                preview.appProfileCount &&
                  t('presetInstallPreviewApps', String(preview.appProfileCount)),
                preview.packageCount &&
                  t('presetInstallPreviewPackages', String(preview.packageCount)),
                preview.skillCount && t('presetInstallPreviewSkills', String(preview.skillCount)),
                preview.providerCount &&
                  t('presetInstallPreviewProviders', String(preview.providerCount)),
              ].filter(Boolean);
          return purpose || counts.length ? [{ id, purpose, counts }] : [];
        })
      : [];
  const showPreview = purposePreviews.some(({ id }) => id === view?.presetId);
  const currentItems = (view ? previews[view.presetId]?.items : undefined) ?? [];
  const selectedItemCount = view
    ? currentItems.filter(item => isItemSelected(view.presetId, item)).length
    : 0;
  const language = getCurrentLanguage();
  const permissionOrigins =
    displayPhase === 'permission' && view
      ? [...new Set([...view.missingOrigins, ...view.missingAuthorization])]
      : [];
  const sourceRequest = view?.sourceRequest;
  const sourceHost =
    sourceRequest && new URL(sourceRequest.requestingPage ?? sourceRequest.presetUrl).host;
  const presetChoices = view?.presetChoices ?? [];
  const showPresetSelector = displayPhase === 'permission' && presetChoices.length > 1;
  let title = t('presetInstallTitle');
  if (view && !view.needsSourceConfirmation && !showPresetSelector)
    title = displayPhase === 'done' ? view.label : t('presetInstallNamedTitle', view.label);
  const conflictingSkills =
    view?.localIssues
      ?.filter(issue =>
        [
          'SKILL_SOURCE_CONFLICT',
          'SKILL_PLUGIN_REGISTRATION_CONFLICT',
          'SKILL_PLUGIN_REGISTRATION_REQUIRED',
        ].includes(issue.reason),
      )
      .map(issue => issue.id) ?? [];
  const showHeaderSourcePopover = Boolean(view?.sourceRequest && displayPhase !== 'source');
  const headerTitle = (
    <span className="relative flex min-w-0 items-center gap-1.5">
      <PackagePlus aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent-blue" />
      <span id="preset-install-title" className="truncate">
        {title}
      </span>
      {sourceHost && (
        <>
          <span aria-hidden="true" className="shrink-0 font-normal text-text-secondary">
            ·
          </span>
          {showHeaderSourcePopover ? (
            <span className="group inline-flex min-w-0 items-center">
              <span
                tabIndex={0}
                aria-label={t('presetInstallSourceTitle')}
                className="cursor-help truncate font-normal text-text-secondary underline decoration-dotted underline-offset-2 transition-colors hover:text-text-primary focus-visible:text-text-primary"
              >
                {sourceHost}
              </span>
              <div
                role="tooltip"
                className="absolute left-0 top-full z-20 hidden w-80 max-w-[calc(100vw-4rem)] pt-1.5 group-hover:block group-focus-within:block"
              >
                <dl className="space-y-1.5 rounded border border-border bg-bg-primary p-2.5 text-2xs font-normal text-text-secondary shadow-lg">
                  {view?.sourceRequest?.catalogUrl && (
                    <>
                      <div>
                        <dt>{t('presetInstallRequestingPage')}</dt>
                        <dd className="mt-0.5 break-all select-text text-text-primary">
                          {view.sourceRequest.requestingPage}
                        </dd>
                      </div>
                      <div>
                        <dt>{t('presetInstallCatalogSource')}</dt>
                        <dd className="mt-0.5 break-all select-text text-text-primary">
                          {view.sourceRequest.catalogUrl}
                        </dd>
                      </div>
                    </>
                  )}
                  {(view?.sourceRequest?.presetUrl || !view?.needsSourceConfirmation) && (
                    <div>
                      <dt>{t('presetInstallPresetSource')}</dt>
                      <dd className="mt-0.5 break-all select-text text-text-primary">
                        {view?.source}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </span>
          ) : (
            <span className="truncate font-normal text-text-secondary">{sourceHost}</span>
          )}
        </>
      )}
    </span>
  );

  const body = (
    <div
      className={clsx(
        'space-y-2.5',
        isSubmitting && displayPhase !== phase && 'pointer-events-none opacity-70',
      )}
    >
      {showPresetSelector && view && (
        <div className="space-y-1.5">
          <h2 id="preset-install-choices" className="text-xs font-medium text-text-primary">
            {t('presetInstallChoose')}
          </h2>
          <div
            role="group"
            aria-labelledby="preset-install-choices"
            className="grid grid-cols-2 gap-1.5"
          >
            {presetChoices.map(({ id, label }) => {
              const selected = id === view.presetId;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected}
                  aria-disabled={switchingPreset || undefined}
                  onClick={() => void choosePreset(id)}
                  className={clsx(
                    'flex min-h-8 min-w-0 cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent-blue aria-disabled:cursor-wait',
                    selected
                      ? 'border-accent-blue/60 bg-accent-blue/10 text-accent-blue'
                      : 'border-border bg-bg-primary text-text-primary hover:bg-bg-hover',
                  )}
                >
                  <span className="min-w-0 break-words">{label}</span>
                  <Check
                    aria-hidden="true"
                    className={clsx('size-3.5 shrink-0', !selected && 'invisible')}
                  />
                </button>
              );
            })}
          </div>
        </div>
      )}
      {(showPresetSelector || showPreview) && (
        <div className={clsx(showPresetSelector && 'min-h-10')}>
          {purposePreviews.length > 0 && (
            <section
              aria-labelledby="preset-install-purpose"
              className={clsx('space-y-1', !showPreview && 'invisible')}
            >
              <h2 id="preset-install-purpose" className="text-xs font-medium text-text-primary">
                {t('presetInstallPurposeTitle')}
              </h2>
              <div className="grid text-xs leading-relaxed text-text-secondary">
                {purposePreviews.map(({ id, purpose, counts }) => {
                  const selected = id === view?.presetId;
                  return (
                    <div
                      key={id}
                      aria-hidden={!selected || undefined}
                      className={clsx('col-start-1 row-start-1 min-w-0', !selected && 'invisible')}
                    >
                      {purpose ? (
                        <p className="break-words">{purpose}</p>
                      ) : (
                        <ul className="flex flex-wrap gap-x-4 gap-y-1">
                          {counts.map(content => (
                            <li key={content}>{content}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
      {(displayPhase === 'loading' ||
        displayPhase === 'authorizing' ||
        displayPhase === 'installing') && (
        <p
          role="status"
          className="flex min-h-64 items-center justify-center gap-2 text-xs text-text-secondary"
        >
          <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" />
          {displayPhase === 'loading'
            ? t('presetInstallLoading')
            : displayPhase === 'authorizing'
              ? t('presetInstallAuthorizing')
              : t('presetInstallWorking')}
        </p>
      )}
      {displayPhase === 'source' && (
        <div className="space-y-2 rounded border border-border bg-bg-primary p-3 text-xs">
          <p className="leading-relaxed text-text-primary">
            {sourceRequest?.presetUrl
              ? t('presetInstallReadPresetHint')
              : t('presetInstallReadSourceHint')}
          </p>
          {view?.sourceRequest && (
            <dl className="space-y-1.5 border-t border-border pt-2 text-2xs text-text-secondary">
              {view.sourceRequest.catalogUrl && (
                <>
                  <div>
                    <dt>{t('presetInstallRequestingPage')}</dt>
                    <dd className="mt-0.5 break-all select-text text-text-primary">
                      {view.sourceRequest.requestingPage}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('presetInstallCatalogSource')}</dt>
                    <dd className="mt-0.5 break-all select-text text-text-primary">
                      {view.sourceRequest.catalogUrl}
                    </dd>
                  </div>
                </>
              )}
              {view.sourceRequest.presetUrl && (
                <div>
                  <dt>{t('presetInstallPresetSource')}</dt>
                  <dd className="mt-0.5 break-all select-text text-text-primary">{view.source}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      )}
      {displayPhase === 'permission' && view && currentItems.length > 0 && (
        <section aria-labelledby="preset-install-components" className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="preset-install-components" className="text-xs font-medium text-text-primary">
              {t('presetInstallComponentsTitle')}
            </h2>
            <span className="text-2xs tabular-nums text-text-secondary">
              {t('presetInstallComponentsCount', [
                String(selectedItemCount),
                String(currentItems.length),
              ])}
            </span>
          </div>
          <ul className="grid grid-cols-2 gap-1.5">
            {currentItems.map(item => {
              const checked = isItemSelected(view.presetId, item);
              const label = item.label ? browserUiText(item.label, language) : item.id;
              const description = item.description && browserUiText(item.description, language);
              return (
                <li key={`${item.kind}:${item.id}`} className="min-w-0">
                  <label
                    title={description || undefined}
                    className={clsx(
                      'group flex h-full min-w-0 flex-col gap-1 rounded border px-2.5 py-2 text-xs transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-blue',
                      item.required ? 'cursor-default' : 'cursor-pointer',
                      checked
                        ? 'border-blue-600/60 bg-bg-primary'
                        : 'border-border bg-bg-primary hover:border-blue-400/60',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={item.required || switchingPreset}
                      onChange={() => toggleItem(view.presetId, item)}
                      className="sr-only"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-text-primary">{label}</span>
                        {item.required && (
                          <span className="shrink-0 rounded bg-bg-hover px-1 py-0.5 text-2xs leading-none text-text-secondary">
                            {t('presetInstallComponentRequired')}
                          </span>
                        )}
                        {!item.required && !item.defaultEnabled && (
                          <span className="shrink-0 rounded bg-bg-hover px-1 py-0.5 text-2xs leading-none text-text-secondary">
                            {t('presetInstallComponentOptional')}
                          </span>
                        )}
                      </div>
                      <span
                        aria-hidden="true"
                        className={clsx(
                          'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                          checked
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-gray-300 bg-bg-primary text-transparent group-hover:border-blue-500 dark:border-gray-500',
                          item.required && 'opacity-60',
                        )}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                    </div>
                    {description && (
                      <p className="line-clamp-2 break-words text-2xs leading-snug text-text-secondary">
                        {description}
                      </p>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {displayPhase === 'permission' && view && (
        <>
          <p className="text-xs leading-relaxed text-text-secondary">
            {view.missingOrigins.length
              ? t('presetInstallPermissions')
              : t('presetInstallConfirmHint')}
          </p>
          {permissionOrigins.length > 0 && (
            <details className="group rounded border border-border bg-bg-primary">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-medium [&::-webkit-details-marker]:hidden">
                {t('presetInstallSiteAccess', String(permissionOrigins.length))}
                <ChevronDown
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-text-secondary group-open:rotate-180"
                />
              </summary>
              <ul className="max-h-36 space-y-1 overflow-auto border-t border-border px-2.5 py-2 text-xs">
                {permissionOrigins.map(origin => (
                  <li className="break-all" key={origin}>
                    {origin}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <AgentPreferencesSection />
        </>
      )}
      {displayPhase === 'done' && !confirmReplacement && (
        <div className="rounded border border-border bg-bg-primary">
          <div className="flex items-start gap-2 p-2.5">
            <CheckCircle2
              aria-hidden="true"
              className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-text-primary">
                {allReady
                  ? t('presetInstallAllReady')
                  : view?.browserRequired === false
                    ? t('presetInstallLocalPendingTitle')
                    : t('presetInstallBrowserReady')}
              </p>
              <p className="mt-0.5 text-xs text-text-secondary">
                {allReady
                  ? t('presetInstallComplete')
                  : view?.localStatus === 'pending'
                    ? t('presetInstallLocalIncomplete')
                    : pending
                      ? t('presetInstallLocalPending')
                      : t('presetInstallComplete')}
              </p>
            </div>
          </div>
          {!allReady && !!view?.localIssues?.length && (
            <div className="space-y-1.5 border-t border-border p-2.5 text-xs">
              <p className="font-medium text-text-primary">{t('presetInstallPendingItems')}</p>
              <ul className="space-y-1 text-text-secondary">
                {view.localIssues.map((entry, index) => (
                  <li key={`${entry.id}:${index}`}>
                    <span className="font-mono text-text-primary">{entry.id}</span>：
                    {componentReason(entry.reason)}
                  </li>
                ))}
              </ul>
              {view.localIssues.some(
                entry =>
                  entry.reason === 'SKILL_SOURCE_CONFLICT' ||
                  entry.reason === 'PROVIDER_SOURCE_CONFLICT',
              ) && <p className="text-text-secondary">{t('presetInstallConflictHint')}</p>}
            </div>
          )}
          {view?.localStatus === 'pending' && (
            <div className="flex flex-wrap gap-1.5 border-t border-border px-2.5 py-2">
              <Button
                type="button"
                size="sm"
                variant="primary"
                className="px-2.5"
                loading={isSubmitting}
                onClick={() => void install(view, true, true)}
              >
                {t('presetInstallLocalRetry')}
              </Button>
              {conflictingSkills.length > 0 && (
                <Button
                  ref={replacementButton}
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="px-2.5"
                  disabled={isSubmitting}
                  onClick={() => setConfirmReplacement(true)}
                >
                  {t('presetInstallReplaceSources')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      {displayPhase === 'done' &&
        view?.localStatus === 'pending' &&
        confirmReplacement &&
        conflictingSkills.length > 0 && (
          <div
            ref={replacementConfirmation}
            tabIndex={-1}
            role="alertdialog"
            aria-labelledby="replace-skill-sources-title"
            className="space-y-2.5 rounded border border-border bg-bg-primary p-3 text-xs"
          >
            <h2 id="replace-skill-sources-title" className="font-medium text-text-primary">
              {t('presetInstallReplaceTitle')}
            </h2>
            <p className="leading-relaxed text-text-secondary">{t('presetInstallReplaceHint')}</p>
            <p className="break-all select-text text-text-secondary">{view.source}</p>
            <ul className="max-h-40 space-y-1 overflow-auto font-mono">
              {conflictingSkills.map(id => (
                <li key={id}>{id}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="danger"
                loading={isSubmitting}
                onClick={() => void install(view, true, true, conflictingSkills)}
                className="px-2.5"
              >
                {t('presetInstallReplaceConfirm')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="px-2.5"
                onClick={() => setConfirmReplacement(false)}
              >
                {t('presetInstallCancel')}
              </Button>
            </div>
          </div>
        )}
      {displayPhase === 'done' && view?.hostUpdateRequired && (
        <p role="status" className="text-xs leading-relaxed text-amber-600 dark:text-amber-400">
          {t('presetInstallHostOutdated')}
        </p>
      )}
      {((displayPhase === 'done' &&
        (pending > 0 || view?.hostUpdateRequired) &&
        !allReady &&
        view?.localStatus !== 'pending') ||
        nativeSync) &&
        view && (
          <div className="space-y-1.5 rounded border border-border bg-bg-primary p-2.5">
            <p className="text-xs text-text-secondary">{t('presetInstallSetupHint')}</p>
            <div className="flex items-start gap-2 rounded border border-border bg-bg-secondary p-2">
              <code className="min-w-0 flex-1 break-all text-xs">
                {setupPresetCommand(view.source, /Win/.test(navigator.platform))}
              </code>
              <CopyButton iconOnly copy={copyCommand} />
            </div>
          </div>
        )}
      {displayPhase === 'done' && !embeddedSession && !confirmReplacement && (
        <AgentPreferencesSection />
      )}
      {error && (
        <p role="alert" className="text-xs leading-relaxed text-red-500">
          {error}
        </p>
      )}
    </div>
  );

  const footer =
    (displayPhase === 'error' || displayPhase === 'done') && !confirmReplacement ? (
      <ModalFooter>
        <div className="flex w-full flex-wrap items-center justify-end gap-1.5 px-1">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={isSubmitting}
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 px-2.5"
          >
            <RefreshCw className="w-3 h-3" />
            {t('presetInstallRefresh')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="px-2.5"
            disabled={isSubmitting}
            onClick={() => {
              if (embeddedSession) {
                void cancel();
                return;
              }
              void chrome.tabs
                .getCurrent()
                .then(tab => {
                  if (tab?.id !== undefined) return chrome.tabs.remove(tab.id);
                  window.close();
                })
                .catch(() => window.close());
            }}
          >
            {t('close')}
          </Button>
        </div>
      </ModalFooter>
    ) : view && (displayPhase === 'source' || displayPhase === 'permission') ? (
      <ModalFooter>
        <div className="flex w-full flex-wrap items-center justify-end gap-1.5 px-1">
          {(embeddedSession ||
            displayPhase === 'source' ||
            view.sourceRequest ||
            presetChoices.length > 0) && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="px-2.5"
              disabled={isSubmitting}
              onClick={() => void cancel()}
              aria-disabled={switchingPreset || undefined}
            >
              {t('presetInstallCancel')}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="primary"
            className="px-2.5"
            loading={isSubmitting}
            onClick={allow}
            aria-disabled={switchingPreset || undefined}
          >
            {displayPhase === 'source'
              ? sourceRequest?.presetUrl
                ? t('presetInstallReadPreset')
                : t('presetInstallReadSource')
              : view.missingOrigins.length
                ? t('presetInstallAllow')
                : t('presetInstallConfirmOnce')}
          </Button>
        </div>
      </ModalFooter>
    ) : null;

  return embeddedSession ? (
    <Modal
      isOpen={!closing}
      size="default"
      topLayer
      ariaLabelledBy="preset-install-title"
      onClose={() => void cancel()}
      onExited={onClose}
    >
      <ModalHeader title={headerTitle} onClose={() => void cancel()} />
      <ModalContent>{body}</ModalContent>
      {footer}
    </Modal>
  ) : (
    <main className="flex min-h-dvh items-center justify-center bg-bg-primary p-4 text-text-primary">
      <section className="flex max-h-[90vh] w-full max-w-xl flex-col border border-border bg-bg-primary shadow-2xl">
        <header className="flex min-h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-toolbar px-2 py-1">
          <h1 className="min-w-0 text-xs font-medium text-text-primary">{headerTitle}</h1>
        </header>
        <ModalContent>{body}</ModalContent>
        {footer}
      </section>
    </main>
  );
}

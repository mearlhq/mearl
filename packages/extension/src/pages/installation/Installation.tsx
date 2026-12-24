import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Loader2,
  PackagePlus,
  Copy,
  RefreshCw,
} from 'lucide-react';
import { clsx } from 'clsx';
import type { PresetComponentSelection } from '@mearl/preset';
import { browserUiText } from '@mearl/preset/bundles';
import { getCurrentLanguage, t } from '../panel/utils/i18n';
import { Modal } from '../panel/components/modal/Modal';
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
  const [copied, setCopied] = useState(false);
  const [nativeSync, setNativeSync] = useState(false);
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const [switchingPreset, setSwitchingPreset] = useState(false);
  const [closing, setClosing] = useState(false);
  const active = useRef(true);
  const generation = useRef(0);
  const busy = useRef(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const replacementConfirmation = useRef<HTMLDivElement>(null);
  const replacementButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmReplacement) replacementConfirmation.current?.focus();
    else replacementButton.current?.focus();
  }, [confirmReplacement]);

  const showInstallationResult = (result: InstallationView) => {
    setView(result);
    const done = result.ready || result.browserReady || result.browserRequired === false;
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
  const refresh = async () => {
    const turn = ++generation.current;
    setPhase('loading');
    setError('');
    setConfirmReplacement(false);
    try {
      const selected = await call('inspect', session);
      if (!active.current || turn !== generation.current) return;
      setView(selected);
      if (selected.needsSourceConfirmation) setPhase('source');
      else if (!selected.needsInstall) {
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
      )
        setPhase('permission');
      else await install(selected, false);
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
      window.clearTimeout(copyTimer.current);
    };
  }, [session]);

  const previewSession =
    view?.needsInstall && !view.needsSourceConfirmation ? view.session : undefined;
  useEffect(() => {
    if (!previewSession) return;
    setPreviews({});
    let current = true;
    void chrome.runtime
      .sendMessage({
        action: INSTALLATION_ACTION,
        operation: 'preview',
        session: previewSession,
      })
      .then(result => {
        if (current && result?.success) setPreviews(result.data ?? {});
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [previewSession]);

  const confirmSource = async (selected: InstallationView) => {
    if (busy.current) return;
    busy.current = true;
    setPhase('loading');
    setError('');
    try {
      const result = await call('confirmSource', selected.session);
      if (active.current) {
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
    if (!view) return;
    try {
      await navigator.clipboard.writeText(
        setupPresetCommand(view.source, /Win/.test(navigator.platform)),
      );
      if (!active.current) return;
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      if (active.current) setError(t('presetInstallCopyFailed'));
    }
  };
  const pending = view?.localComponentCount ?? 0;
  const allReady = view?.ready === true;
  const purposePreviews = previewSession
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
    phase === 'permission' && view
      ? [...new Set([...view.missingOrigins, ...view.missingAuthorization])]
      : [];
  const sourceRequest = view?.sourceRequest;
  const sourceHost =
    sourceRequest && new URL(sourceRequest.requestingPage ?? sourceRequest.presetUrl).host;
  const presetChoices = view?.presetChoices ?? [];
  const showPresetSelector = phase === 'permission' && presetChoices.length > 1;
  let title = t('presetInstallTitle');
  if (view && !view.needsSourceConfirmation && !showPresetSelector)
    title = phase === 'done' ? view.label : t('presetInstallNamedTitle', view.label);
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
  const content = (
    <section
      className={clsx(
        'flex min-h-0 max-h-full w-full flex-col overflow-hidden bg-bg-primary',
        !embeddedSession && 'h-full max-w-xl',
      )}
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
        <header className="flex items-center gap-3">
          <div className="shrink-0 rounded bg-bg-hover p-2 text-accent-blue">
            <PackagePlus aria-hidden="true" className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1
              id="preset-install-title"
              className="break-words text-base font-semibold leading-snug"
            >
              {title}
            </h1>
            {sourceHost && (
              <p className="mt-1 break-all text-xs text-text-secondary">{sourceHost}</p>
            )}
          </div>
        </header>
        {showPresetSelector && view && (
          <div className="space-y-1.5">
            <h2 id="preset-install-choices" className="text-xs font-medium">
              {t('presetInstallChoose')}
            </h2>
            <div
              role="group"
              aria-labelledby="preset-install-choices"
              className="grid grid-cols-2 gap-2"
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
                      'flex min-h-9 min-w-0 cursor-pointer items-center justify-between gap-2 rounded border px-3 py-1.5 text-left text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-accent-blue aria-disabled:cursor-wait',
                      selected
                        ? 'border-accent-blue/60 bg-accent-blue/10 text-accent-blue'
                        : 'border-border bg-bg-secondary text-text-primary hover:bg-bg-hover',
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
          <div className={clsx(showPresetSelector && 'min-h-12')}>
            {purposePreviews.length > 0 && (
              <section
                aria-labelledby="preset-install-purpose"
                className={clsx('space-y-1.5', !showPreview && 'invisible')}
              >
                <h2 id="preset-install-purpose" className="text-xs font-semibold">
                  {t('presetInstallPurposeTitle')}
                </h2>
                <div className="grid text-sm leading-relaxed text-text-secondary">
                  {purposePreviews.map(({ id, purpose, counts }) => {
                    const selected = id === view?.presetId;
                    return (
                      <div
                        key={id}
                        aria-hidden={!selected || undefined}
                        className={clsx(
                          'col-start-1 row-start-1 min-w-0',
                          !selected && 'invisible',
                        )}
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
        {(phase === 'loading' || phase === 'authorizing' || phase === 'installing') && (
          <p role="status" className="flex items-center gap-2 text-xs text-text-secondary">
            <Loader2 aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin" />
            {phase === 'loading'
              ? t('presetInstallLoading')
              : phase === 'authorizing'
                ? t('presetInstallAuthorizing')
                : t('presetInstallWorking')}
          </p>
        )}
        {phase === 'source' && (
          <p className="text-xs leading-relaxed text-text-secondary">
            {sourceRequest?.presetUrl
              ? t('presetInstallReadPresetHint')
              : t('presetInstallReadSourceHint')}
          </p>
        )}
        {phase === 'permission' && view && currentItems.length > 0 && (
          <section aria-labelledby="preset-install-components" className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h2 id="preset-install-components" className="text-xs font-semibold">
                {t('presetInstallComponentsTitle')}
              </h2>
              <span className="text-xs tabular-nums text-text-secondary">
                {t('presetInstallComponentsCount', [
                  String(selectedItemCount),
                  String(currentItems.length),
                ])}
              </span>
            </div>
            <ul className="divide-y divide-border rounded border border-border bg-bg-secondary">
              {currentItems.map(item => {
                const checked = isItemSelected(view.presetId, item);
                const label = item.label ? browserUiText(item.label, language) : item.id;
                const description = item.description && browserUiText(item.description, language);
                return (
                  <li key={`${item.kind}:${item.id}`}>
                    <label
                      className={clsx(
                        'flex items-start gap-2.5 px-3 py-2 text-xs transition-colors',
                        item.required ? 'cursor-default' : 'cursor-pointer hover:bg-bg-hover/60',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={item.required || switchingPreset}
                        onChange={() => toggleItem(view.presetId, item)}
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-border accent-accent-blue focus-visible:ring-2 focus-visible:ring-accent-blue focus-visible:ring-offset-1 focus-visible:ring-offset-bg-secondary disabled:cursor-default"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="break-words font-medium text-text-primary">{label}</span>
                          {item.required && (
                            <span className="rounded bg-bg-hover px-1.5 py-0.5 text-2xs leading-none text-text-secondary">
                              {t('presetInstallComponentRequired')}
                            </span>
                          )}
                          {!item.required && !item.defaultEnabled && (
                            <span className="rounded bg-bg-hover px-1.5 py-0.5 text-2xs leading-none text-text-secondary">
                              {t('presetInstallComponentOptional')}
                            </span>
                          )}
                        </div>
                        {description && (
                          <p className="mt-0.5 break-words leading-snug text-text-secondary">
                            {description}
                          </p>
                        )}
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {phase === 'permission' && view && (
          <>
            <p className="text-xs leading-relaxed text-text-secondary">
              {view.missingOrigins.length
                ? t('presetInstallPermissions')
                : t('presetInstallConfirmHint')}
            </p>
            {permissionOrigins.length > 0 && (
              <details className="group rounded border border-border bg-bg-secondary">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium [&::-webkit-details-marker]:hidden">
                  {t('presetInstallSiteAccess', String(permissionOrigins.length))}
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 group-open:rotate-180"
                  />
                </summary>
                <ul className="max-h-36 space-y-1 overflow-auto border-t border-border px-3 py-2 text-xs">
                  {permissionOrigins.map(origin => (
                    <li className="break-all" key={origin}>
                      {origin}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {view?.sourceRequest && !confirmReplacement && (
          <details className="group text-xs text-text-secondary">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium hover:text-text-primary [&::-webkit-details-marker]:hidden">
              <ChevronDown
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 -rotate-90 group-open:rotate-0"
              />
              {t('presetInstallSourceTitle')}
            </summary>
            <dl className="mt-2 space-y-2 rounded border border-border bg-bg-secondary p-3">
              {view.sourceRequest.catalogUrl && (
                <>
                  <div>
                    <dt>{t('presetInstallRequestingPage')}</dt>
                    <dd className="mt-1 break-all select-text text-text-primary">
                      {view.sourceRequest.requestingPage}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('presetInstallCatalogSource')}</dt>
                    <dd className="mt-1 break-all select-text text-text-primary">
                      {view.sourceRequest.catalogUrl}
                    </dd>
                  </div>
                </>
              )}
              {(view.sourceRequest.presetUrl || !view.needsSourceConfirmation) && (
                <div>
                  <dt>{t('presetInstallPresetSource')}</dt>
                  <dd className="mt-1 break-all select-text text-text-primary">{view.source}</dd>
                </div>
              )}
            </dl>
          </details>
        )}
        {phase === 'done' && !confirmReplacement && (
          <div className="flex items-start gap-2 rounded border border-border bg-bg-secondary p-3">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-green-600" />
            <div>
              <p className="text-xs font-medium">
                {allReady
                  ? t('presetInstallAllReady')
                  : view?.browserRequired === false
                    ? t('presetInstallLocalPendingTitle')
                    : t('presetInstallBrowserReady')}
              </p>
              <p className="mt-1 text-xs text-text-secondary">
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
        )}
        {phase === 'done' && !confirmReplacement && !allReady && !!view?.localIssues?.length && (
          <div className="space-y-2 text-xs">
            <p className="font-medium">{t('presetInstallPendingItems')}</p>
            <ul className="space-y-1 text-text-secondary">
              {view.localIssues.map((entry, index) => (
                <li key={`${entry.id}:${index}`}>
                  <span className="font-mono">{entry.id}</span>：{componentReason(entry.reason)}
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
        {phase === 'done' && view?.localStatus === 'pending' && (
          <>
            {!confirmReplacement && (
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => void install(view, true, true)}
                  className="rounded bg-blue-500 px-3 py-2 text-xs font-medium text-white hover:bg-blue-600"
                >
                  {t('presetInstallLocalRetry')}
                </button>
                {conflictingSkills.length > 0 && (
                  <button
                    ref={replacementButton}
                    onClick={() => setConfirmReplacement(true)}
                    className="rounded border border-border bg-bg-secondary px-3 py-2 text-xs hover:bg-bg-primary"
                  >
                    {t('presetInstallReplaceSources')}
                  </button>
                )}
              </div>
            )}
            {confirmReplacement && conflictingSkills.length > 0 && (
              <div
                ref={replacementConfirmation}
                tabIndex={-1}
                role="alertdialog"
                aria-labelledby="replace-skill-sources-title"
                className="space-y-3 rounded border border-border bg-bg-secondary p-3 text-xs"
              >
                <h2 id="replace-skill-sources-title" className="font-semibold">
                  {t('presetInstallReplaceTitle')}
                </h2>
                <p className="leading-relaxed text-text-secondary">
                  {t('presetInstallReplaceHint')}
                </p>
                <p className="break-all select-text text-text-secondary">{view.source}</p>
                <ul className="max-h-40 space-y-1 overflow-auto font-mono">
                  {conflictingSkills.map(id => (
                    <li key={id}>{id}</li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => void install(view, true, true, conflictingSkills)}
                    className="rounded bg-red-500 px-3 py-2 font-medium text-white hover:bg-red-600"
                  >
                    {t('presetInstallReplaceConfirm')}
                  </button>
                  <button
                    onClick={() => setConfirmReplacement(false)}
                    className="rounded border border-border bg-bg-primary px-3 py-2 hover:bg-bg-secondary"
                  >
                    {t('presetInstallCancel')}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {phase === 'done' && view?.hostUpdateRequired && (
          <p role="status" className="text-xs leading-relaxed text-amber-600">
            {t('presetInstallHostOutdated')}
          </p>
        )}
        {((phase === 'done' &&
          (pending > 0 || view?.hostUpdateRequired) &&
          !allReady &&
          view?.localStatus !== 'pending') ||
          nativeSync) &&
          view && (
            <div className="space-y-2">
              <p className="text-xs text-text-secondary">{t('presetInstallSetupHint')}</p>
              <div className="flex items-start gap-2 rounded border border-border bg-bg-secondary p-2">
                <code className="min-w-0 flex-1 break-all text-xs">
                  {setupPresetCommand(view.source, /Win/.test(navigator.platform))}
                </code>
                <button
                  onClick={() => void copyCommand()}
                  className="shrink-0 rounded border border-border bg-bg-primary p-1.5 text-text-secondary hover:text-text-primary"
                  title={t('presetInstallCopy')}
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
              {copied && (
                <p role="status" className="text-xs text-green-600">
                  {t('presetInstallCopied')}
                </p>
              )}
            </div>
          )}
        {phase === 'done' && !confirmReplacement && <AgentPreferencesSection />}
        {error && (
          <p role="alert" className="text-xs leading-relaxed text-red-500">
            {error}
          </p>
        )}
      </div>
      {(phase === 'error' || phase === 'done') && !confirmReplacement && (
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 sm:px-5">
          <button
            onClick={() => void refresh()}
            className="flex min-h-8 items-center gap-1.5 rounded border border-border px-3 py-1.5 text-xs text-text-secondary hover:bg-bg-hover hover:text-text-primary"
          >
            <RefreshCw className="w-3 h-3" />
            {t('presetInstallRefresh')}
          </button>
          <button
            type="button"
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
            className="min-h-8 rounded border border-border px-3 py-1.5 text-xs hover:bg-bg-hover"
          >
            {t('close')}
          </button>
        </footer>
      )}
      {view && (phase === 'source' || phase === 'permission') && (
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 sm:px-5">
          {(embeddedSession ||
            phase === 'source' ||
            view.sourceRequest ||
            presetChoices.length > 0) && (
            <button
              onClick={() => void cancel()}
              aria-disabled={switchingPreset || undefined}
              className="min-h-8 rounded border border-border px-3 py-1.5 text-xs text-text-secondary hover:bg-bg-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-accent-blue"
            >
              {t('presetInstallCancel')}
            </button>
          )}
          <button
            onClick={allow}
            aria-disabled={switchingPreset || undefined}
            className="min-h-8 rounded border border-transparent bg-accent-blue px-3 py-1.5 text-xs font-medium text-white hover:brightness-90 focus-visible:ring-2 focus-visible:ring-accent-blue dark:border-accent-blue/40 dark:bg-accent-bg dark:text-text-primary dark:hover:brightness-125"
          >
            {phase === 'source'
              ? sourceRequest?.presetUrl
                ? t('presetInstallReadPreset')
                : t('presetInstallReadSource')
              : view.missingOrigins.length
                ? t('presetInstallAllow')
                : t('presetInstallConfirmOnce')}
          </button>
        </footer>
      )}
    </section>
  );
  return embeddedSession ? (
    <Modal
      isOpen={!closing}
      size="compact"
      topLayer
      ariaLabelledBy="preset-install-title"
      onClose={() => void cancel()}
      onExited={onClose}
    >
      {content}
    </Modal>
  ) : (
    <main className="flex h-dvh justify-center overflow-hidden bg-bg-primary text-text-primary">
      {content}
    </main>
  );
}

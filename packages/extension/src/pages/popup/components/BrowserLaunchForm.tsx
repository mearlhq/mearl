import { useEffect, useRef, useState } from 'react';
import { ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react';
import type {
  BrowserJsonValue,
  BrowserLaunchParams,
  BrowserProviderInputSchema,
  BrowserProviderLaunchForm,
  BrowserProviderOpenOperation,
} from '@mearl/browser-core';
import { browserProviderFormOperation, declaresProviderTaskSessions } from '@mearl/browser-core';
import { clsx } from 'clsx';
import { requestBrowserManager, type BrowserProviderSummary } from '../../../shared/browserManager';
import { Modal, ModalContent, ModalFooter, ModalHeader } from '../../panel/components/modal';
import { t } from '../../panel/utils/i18n';
import {
  isLaunchIdentityLoginError,
  resolveLaunchIdentityUrl,
  withLaunchIdentityAutoLogin,
  type LaunchIdentityOption,
} from '../../panel/utils/launchIdentities';
import { persistCookieSyncSelection, requestCookieSyncPermissions } from './CookieSyncScope';
import {
  providerText,
  initialProviderLaunchForm,
  initialProviderOptions,
  visibleProviderFields,
  parseProviderOptions,
  parseProviderQueryOptions,
  providerValueMatchesSchema,
  providerOptionsAreValid,
  selectedCookieSyncSelections,
} from './browserProviderOptions';
import { BrowserOptionSwitch, ProviderFields } from './BrowserProviderFields';
import { AccountPicker } from './BrowserAccountPicker';

type LaunchMode = 'local' | `provider:${string}`;
const LOCAL_INSTANCE_NAME_MAX_LENGTH = 64;
const LOCAL_INSTANCE_NAME_SUFFIX_LENGTH = 6;
const LOCAL_INSTANCE_NAME_CHARACTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomLocalInstanceName(identity?: LaunchIdentityOption): string {
  const suffix = Array.from(
    { length: LOCAL_INSTANCE_NAME_SUFFIX_LENGTH },
    () =>
      LOCAL_INSTANCE_NAME_CHARACTERS[
        Math.floor(Math.random() * LOCAL_INSTANCE_NAME_CHARACTERS.length)
      ],
  ).join('');
  const maxPrefixLength = LOCAL_INSTANCE_NAME_MAX_LENGTH - suffix.length - 1;
  const prefix = (identity?.label.trim() || 'local')
    .replace(/[/\\\0\r\n]+/g, '-')
    .slice(0, maxPrefixLength)
    .replace(/-+$/g, '');
  return `${prefix || 'local'}-${suffix}`;
}

function isMissingProviderConfigurationError(cause: unknown): boolean {
  const message = cause instanceof Error ? cause.message : String(cause);
  return /(?:api[ _-]?key|credential|token|configuration).*(?:missing|not found|required|configure)|(?:missing|not found|required|configure).*(?:api[ _-]?key|credential|token|configuration)/i.test(
    message,
  );
}

interface LaunchFormProps {
  busy: boolean;
  accountsEnabled: boolean;
  accounts: LaunchIdentityOption[];
  accountsInitialized: boolean;
  accountsLoading: boolean;
  accountsError: string;
  requestAccounts: () => Promise<void>;
  retryAccounts: () => Promise<void>;
  providers: BrowserProviderSummary[];
  onCancel: () => void;
  onLaunch: (
    params: BrowserLaunchParams,
    operation?: BrowserProviderOpenOperation,
  ) => Promise<void>;
  onConfigure: (provider: string, options: Record<string, BrowserJsonValue>) => Promise<void>;
}

export function LaunchForm({
  busy,
  accountsEnabled,
  accounts,
  accountsInitialized,
  accountsLoading,
  accountsError,
  requestAccounts,
  retryAccounts,
  providers,
  onCancel,
  onLaunch,
  onConfigure,
}: LaunchFormProps) {
  const [mode, setMode] = useState<LaunchMode>('local');
  const externalProviders = providers.filter(provider => !provider.provider.builtin);
  const localProvider = providers.find(provider => provider.provider.id === 'local');
  const [name, setName] = useState('');
  const [persistent, setPersistent] = useState(false);
  const [headless, setHeadless] = useState(false);
  const [accountId, setAccountId] = useState('');
  const [accountLoginBusy, setAccountLoginBusy] = useState(false);
  const [configurationRequired, setConfigurationRequired] = useState(false);
  const [cookiePermissionError, setCookiePermissionError] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [providerOptions, setProviderOptions] = useState<Record<string, string | undefined>>(() =>
    initialProviderOptions(localProvider?.browserType.inputSchema),
  );
  const [dynamicForm, setDynamicForm] = useState<BrowserProviderLaunchForm | null>(null);
  const [formReady, setFormReady] = useState(false);
  const [formProviderId, setFormProviderId] = useState<string | undefined>();
  const [formLoading, setFormLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const formRequest = useRef(0);
  const [configurationOptions, setConfigurationOptions] = useState<
    Record<string, string | undefined>
  >({});
  const externalProvider = providers.find(provider => mode === `provider:${provider.provider.id}`);
  const effectiveMode: LaunchMode = externalProvider ? mode : 'local';
  const selectedProvider = externalProvider ?? localProvider;
  const launchForm =
    formProviderId === externalProvider?.provider.id
      ? dynamicForm
      : initialProviderLaunchForm(externalProvider);
  const externalSchema = launchForm?.inputSchema ?? externalProvider?.browserType.inputSchema;
  const taskSessions =
    externalProvider !== undefined &&
    externalProvider.browserType.openOperations === undefined &&
    declaresProviderTaskSessions(externalProvider.browserType.inputSchema);
  const externalFields = visibleProviderFields(
    Object.entries(externalSchema?.properties ?? {}) as Array<[string, BrowserProviderInputSchema]>,
    providerOptions,
  );
  const localComponentFields = visibleProviderFields(
    Object.entries(localProvider?.browserType.inputSchema.properties ?? {}) as Array<
      [string, BrowserProviderInputSchema]
    >,
    providerOptions,
  ).filter(([, schema]) => schema.component !== undefined);
  const configurationSchema = externalProvider?.browserType.configuration?.inputSchema;
  const configurationFields = visibleProviderFields(
    Object.entries(configurationSchema?.properties ?? {}) as Array<
      [string, BrowserProviderInputSchema]
    >,
    configurationOptions,
  );

  const loadLaunchForm = async (
    variant?: string,
    values: Record<string, BrowserJsonValue> = {},
  ) => {
    if (!externalProvider?.browserType.dynamicLaunchForm) return;
    const requestId = ++formRequest.current;
    setFormLoading(true);
    setFormReady(false);
    setFormError(null);
    setLaunchError(null);
    try {
      const form = await requestBrowserManager('launchForm', {
        provider: externalProvider.provider.id,
        variant,
        values,
      });
      if (requestId !== formRequest.current) return;
      setDynamicForm(form);
      setFormReady(true);
      setProviderOptions(current => {
        const defaults = initialProviderOptions(form.inputSchema);
        for (const [key, schema] of Object.entries(form.inputSchema.properties)) {
          const raw = current[key];
          if (schema.formHidden) continue;
          if (raw === undefined) {
            if (Object.prototype.hasOwnProperty.call(current, key)) defaults[key] = undefined;
            continue;
          }
          try {
            const value = parseProviderOptions([[key, schema]], { [key]: raw })[key];
            if (
              value === undefined ||
              schema.type !== 'string' ||
              (!schema.options && !schema.enum) ||
              providerValueMatchesSchema(schema, value)
            )
              defaults[key] = raw;
          } catch {
            // Incomplete user input is retained while its field remains in the form.
            if (schema.type !== 'string' || (!schema.options && !schema.enum)) defaults[key] = raw;
          }
        }
        return defaults;
      });
    } catch (cause) {
      if (requestId === formRequest.current)
        setFormError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (requestId === formRequest.current) setFormLoading(false);
    }
  };

  const selectLaunchVariant = (variant: string) => {
    const initialForm = initialProviderLaunchForm(externalProvider, variant);
    const initialValues = initialProviderOptions(initialForm?.inputSchema);
    if (initialForm) {
      setDynamicForm(initialForm);
      setProviderOptions(initialValues);
    } else {
      setProviderOptions({});
    }
    const fields = visibleProviderFields(
      Object.entries(initialForm?.inputSchema.properties ?? {}),
      initialValues,
    );
    void loadLaunchForm(variant, parseProviderQueryOptions(fields, initialValues));
  };

  const updateProviderOption = (key: string, value: string | undefined) => {
    setLaunchError(null);
    const next = { ...providerOptions, [key]: value };
    if (launchForm?.refreshOn?.includes(key)) {
      for (const [field, schema] of externalFields) {
        if (field !== key && schema.type === 'string' && schema.options) delete next[field];
      }
      void loadLaunchForm(launchForm.variant, parseProviderQueryOptions(externalFields, next));
    }
    setProviderOptions(next);
  };

  useEffect(() => {
    setConfigurationRequired(false);
    setCookiePermissionError(false);
    setLaunchError(null);
    const initialForm = initialProviderLaunchForm(externalProvider);
    const initialSchema = initialForm?.inputSchema ?? selectedProvider?.browserType.inputSchema;
    const initialValues = initialProviderOptions(initialSchema);
    setProviderOptions(initialValues);
    setConfigurationOptions(initialProviderOptions(configurationSchema));
    setFormProviderId(externalProvider?.provider.id);
    setDynamicForm(initialForm);
    setFormReady(false);
    setFormError(null);
    setFormLoading(false);
    const fields = visibleProviderFields(
      Object.entries(initialSchema?.properties ?? {}),
      initialValues,
    );
    void loadLaunchForm(initialForm?.variant, parseProviderQueryOptions(fields, initialValues));
    return () => {
      formRequest.current++;
    };
  }, [selectedProvider?.provider.id]);

  useEffect(() => {
    if (accountsEnabled && effectiveMode === 'local') void requestAccounts();
  }, [effectiveMode, requestAccounts, accountsEnabled]);

  useEffect(() => {
    if (!accountsEnabled) setAccountId('');
  }, [accountsEnabled]);

  const submit = async () => {
    const launchFields = externalProvider ? externalFields : localComponentFields;
    const cookieSelections = selectedCookieSyncSelections(launchFields, providerOptions);
    if (!cookieSelections) return;
    for (const selection of cookieSelections) {
      if (!(await requestCookieSyncPermissions(selection))) {
        setCookiePermissionError(true);
        return;
      }
    }
    setCookiePermissionError(false);
    cookieSelections.forEach(persistCookieSyncSelection);
    setLaunchError(null);
    const effectiveAccountId = accountsEnabled ? accountId : '';
    setAccountLoginBusy(Boolean(effectiveAccountId));
    try {
      if (externalProvider) {
        if (configurationRequired && configurationSchema) {
          await onConfigure(
            externalProvider.provider.id,
            parseProviderOptions(configurationFields, configurationOptions),
          );
        }
        await onLaunch(
          {
            provider: externalProvider.provider.id,
            providerOptions: {
              ...parseProviderOptions(externalFields, providerOptions),
              ...launchForm?.values,
            },
          },
          browserProviderFormOperation(externalProvider.browserType, launchForm ?? undefined),
        );
        return;
      }
      const account = effectiveAccountId
        ? accounts.find(item => item.id === effectiveAccountId)
        : undefined;
      if (effectiveAccountId && !account) {
        throw new Error(t('browserManagerAccountUnavailable'));
      }
      const instanceName = name.trim() || randomLocalInstanceName(account);
      let loginUrl: string | undefined;
      if (account) {
        const { result } = await withLaunchIdentityAutoLogin(() =>
          resolveLaunchIdentityUrl(account.id, account.provider),
        );
        if (!result.success || !result.data) {
          throw new Error(
            isLaunchIdentityLoginError(result.error)
              ? t('accountLoginRequired')
              : result.error || t('browserManagerAccountLoginFailed'),
          );
        }
        loginUrl = result.data;
      }
      await onLaunch({
        provider: 'local',
        providerOptions: {
          name: instanceName,
          persistent,
          headless,
          ...(loginUrl ? { url: loginUrl } : {}),
          ...parseProviderOptions(localComponentFields, providerOptions),
        },
      });
    } catch (cause) {
      if (
        externalProvider &&
        configurationSchema &&
        !configurationRequired &&
        isMissingProviderConfigurationError(cause)
      ) {
        setConfigurationRequired(true);
        setLaunchError(cause instanceof Error ? cause.message : String(cause));
      } else {
        setLaunchError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      setAccountLoginBusy(false);
    }
  };

  const launchValid = externalProvider
    ? providerOptionsAreValid(
        externalSchema,
        externalFields,
        providerOptions,
        taskSessions && externalSchema?.properties.taskSession !== undefined,
      ) &&
      (!externalProvider.browserType.dynamicLaunchForm ||
        Boolean(
          launchForm &&
          formReady &&
          !formLoading &&
          !formError &&
          !launchForm.blocked &&
          providerValueMatchesSchema(
            externalProvider.browserType.inputSchema,
            { ...parseProviderOptions(externalFields, providerOptions), ...launchForm.values },
            taskSessions,
          ),
        ))
    : selectedCookieSyncSelections(localComponentFields, providerOptions) !== null;
  const configurationValid =
    !configurationRequired ||
    providerOptionsAreValid(configurationSchema, configurationFields, configurationOptions);
  const valid = launchValid && configurationValid;
  const launchOptions: Array<{
    id: string;
    enabled: boolean;
    label: string;
    hint: string;
    onToggle: () => void;
  }> = [];
  if (!externalProvider) {
    launchOptions.push({
      id: 'persistent',
      enabled: persistent,
      label: t('browserManagerPersistent'),
      hint: t('browserManagerPersistentHint'),
      onToggle: () => setPersistent(value => !value),
    });
  }
  if (effectiveMode === 'local') {
    launchOptions.push({
      id: 'headless',
      enabled: headless,
      label: t('browserManagerHeadless'),
      hint: t('browserManagerHeadlessHint'),
      onToggle: () => setHeadless(value => !value),
    });
  }

  return (
    <Modal
      isOpen={true}
      onClose={onCancel}
      size="default"
      contentStyle={{
        maxWidth: 560,
        maxHeight: 'min(520px, calc(100vh - 24px))',
      }}
    >
      <ModalHeader
        title={t('browserManagerCreate')}
        actions={
          externalProvider?.browserType.documentationUrl ? (
            <a
              href={externalProvider.browserType.documentationUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-3xs font-normal text-blue-600 hover:underline dark:text-blue-400"
            >
              {externalProvider.provider.name}
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : undefined
        }
        onClose={onCancel}
      />
      <ModalContent>
        <div
          className="grid gap-0.5 rounded-lg bg-bg-hover p-px"
          style={{ gridTemplateColumns: `repeat(${1 + externalProviders.length}, minmax(0, 1fr))` }}
        >
          {[
            { id: 'local' as const, label: t('browserManagerLocal') },
            ...externalProviders.map(provider => ({
              id: `provider:${provider.provider.id}` as const,
              label: providerText(provider.browserType, 'name') ?? provider.browserType.name,
            })),
          ].map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className={clsx(
                'cursor-pointer rounded-md px-2 py-1 text-2xs transition-colors',
                effectiveMode === item.id
                  ? 'bg-bg-primary font-medium text-text-primary'
                  : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-2.5 space-y-2.5">
          {!externalProvider && (
            <div className="grid gap-2">
              <label className="block min-w-0">
                <span className="mb-1 flex min-w-0 items-baseline gap-1.5 text-3xs">
                  <span className="shrink-0 font-medium text-text-secondary">
                    {t('browserManagerName')}
                  </span>
                </span>
                <input
                  value={name}
                  onChange={event => setName(event.target.value)}
                  placeholder={t('browserManagerNamePlaceholder')}
                  className="w-full rounded border border-border bg-bg-primary px-2 py-1.5 text-xs text-text-primary outline-none transition-colors placeholder:text-text-secondary/60 focus:border-blue-500"
                />
              </label>
            </div>
          )}

          {externalProvider?.browserType.dynamicLaunchForm && (
            <div className="space-y-2">
              {launchForm?.variants && (
                <fieldset disabled={busy}>
                  <legend className="mb-1 text-3xs font-medium text-text-secondary">
                    {t('browserManagerConnectionMode')}
                  </legend>
                  <div className="grid grid-cols-2 gap-2">
                    {launchForm.variants.map(variant => {
                      const description = providerText(variant, 'description');
                      return (
                        <label
                          key={variant.id}
                          className={clsx(
                            'cursor-pointer rounded border p-2',
                            variant.id === launchForm.variant
                              ? 'border-blue-600 bg-blue-600/5'
                              : 'border-border',
                          )}
                        >
                          <span className="flex items-center gap-1.5 text-2xs text-text-primary">
                            <input
                              type="radio"
                              name="providerLaunchVariant"
                              checked={variant.id === launchForm.variant}
                              onChange={() => selectLaunchVariant(variant.id)}
                            />
                            {providerText(variant, 'title')}
                          </span>
                          {description && (
                            <p className="mt-1 text-3xs text-text-secondary">{description}</p>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              <div className="flex items-start justify-between gap-2">
                <div
                  role="status"
                  aria-live="polite"
                  className={clsx('text-3xs', formError ? 'text-red-500' : 'text-text-secondary')}
                >
                  {formLoading
                    ? t('browserManagerLoadingOptions')
                    : (formError ?? providerText(launchForm, 'message'))}
                </div>
                <button
                  type="button"
                  disabled={formLoading || busy}
                  onClick={() =>
                    void loadLaunchForm(
                      launchForm?.variant,
                      parseProviderQueryOptions(externalFields, providerOptions),
                    )
                  }
                  className="flex shrink-0 items-center gap-1 text-3xs text-blue-600 disabled:opacity-50"
                >
                  <RefreshCw className={clsx('h-3 w-3', formLoading && 'animate-spin')} />
                  {t('browserManagerRefreshOptions')}
                </button>
              </div>
            </div>
          )}
          {externalProvider &&
            externalSchema &&
            externalFields.length > 0 &&
            (!externalProvider.browserType.dynamicLaunchForm || launchForm) && (
              <fieldset disabled={busy || (formLoading && !launchForm?.dynamicFields)}>
                <ProviderFields
                  schema={externalSchema}
                  fields={externalFields}
                  values={providerOptions}
                  onChange={updateProviderOption}
                  loadingFields={formLoading ? launchForm?.dynamicFields : undefined}
                />
              </fieldset>
            )}

          {externalProvider && configurationRequired && configurationSchema && (
            <div className="rounded border border-amber-500/40 bg-amber-500/5 p-2.5">
              <div className="mb-2 text-3xs font-medium text-text-primary">
                {t('browserManagerProviderConfigure')}
              </div>
              <ProviderFields
                schema={configurationSchema}
                fields={configurationFields}
                values={configurationOptions}
                onChange={(key, value) => {
                  setConfigurationOptions(current => ({ ...current, [key]: value }));
                  setLaunchError(null);
                }}
              />
            </div>
          )}

          {launchOptions.length > 0 && (
            <div className="divide-y divide-border rounded border border-border bg-bg-primary px-2.5">
              {launchOptions.map(option => (
                <BrowserOptionSwitch
                  key={option.id}
                  label={option.label}
                  description={option.hint}
                  enabled={option.enabled}
                  onToggle={option.onToggle}
                />
              ))}
            </div>
          )}
          {!externalProvider && localProvider && localComponentFields.length > 0 && (
            <ProviderFields
              schema={localProvider.browserType.inputSchema}
              fields={localComponentFields}
              values={providerOptions}
              onChange={(key, value) =>
                setProviderOptions(current => ({ ...current, [key]: value }))
              }
              cookieSyncFooter={
                accountsEnabled ? (
                  <AccountPicker
                    accounts={accounts}
                    initialized={accountsInitialized}
                    loading={accountsLoading}
                    error={accountsError}
                    value={accountId}
                    onChange={setAccountId}
                    onRetry={() => retryAccounts()}
                  />
                ) : undefined
              }
            />
          )}
          {cookiePermissionError && (
            <div className="text-3xs text-red-500">{t('browserManagerCookiePermissionDenied')}</div>
          )}
          {launchError && <div className="text-3xs text-red-500">{launchError}</div>}
        </div>
      </ModalContent>
      <ModalFooter>
        <div className="flex w-full justify-end gap-1.5 px-1">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded border border-border bg-bg-primary px-2.5 py-1 text-2xs text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
          >
            {t('browserManagerCancel')}
          </button>
          <button
            type="button"
            disabled={!valid || busy || accountLoginBusy}
            onClick={() => void submit()}
            className="flex cursor-pointer items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-2xs font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {(busy || accountLoginBusy) && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            {externalProvider ? t('browserManagerAdd') : t('browserManagerLaunch')}
          </button>
        </div>
      </ModalFooter>
    </Modal>
  );
}

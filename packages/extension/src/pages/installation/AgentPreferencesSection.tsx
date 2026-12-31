import { useEffect, useState } from 'react';
import { AppWindow, BellOff, Globe, PanelRight } from 'lucide-react';
import { clsx } from 'clsx';
import { t } from '../panel/utils/i18n';
import { DEFAULT_CONFIG } from '../panel/utils/config';
import {
  AGENT_ALLOW_ALL_DOMAINS_STORAGE_KEY,
  enableAgentAllDomains,
  getAgentAllowAllDomains,
  setAgentAllowAllDomains,
} from '../../shared/proxyPermissions';

interface SyncPreferences {
  agentPreventForeground: boolean;
  agentDedicatedWindow: boolean;
  agentFloatingButtonEnabled: boolean;
}

const SYNC_DEFAULTS: SyncPreferences = {
  agentPreventForeground: DEFAULT_CONFIG.agentPreventForeground,
  agentDedicatedWindow: DEFAULT_CONFIG.agentDedicatedWindow,
  agentFloatingButtonEnabled: DEFAULT_CONFIG.agentFloatingButtonEnabled,
};

function readSyncPreferences(): Promise<SyncPreferences> {
  return new Promise(resolve => {
    if (!chrome.storage?.sync?.get) {
      resolve(SYNC_DEFAULTS);
      return;
    }
    chrome.storage.sync.get(SYNC_DEFAULTS, stored => {
      resolve({
        agentPreventForeground:
          typeof stored?.agentPreventForeground === 'boolean'
            ? stored.agentPreventForeground
            : SYNC_DEFAULTS.agentPreventForeground,
        agentDedicatedWindow: Boolean(stored?.agentDedicatedWindow),
        agentFloatingButtonEnabled: Boolean(stored?.agentFloatingButtonEnabled),
      });
    });
  });
}

function writeSyncPreference(patch: Partial<SyncPreferences>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!chrome.storage?.sync?.set) {
      reject(new Error('Storage unavailable'));
      return;
    }
    chrome.storage.sync.set(patch, () => {
      if (chrome.runtime?.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

export function AgentPreferencesSection() {
  const [prefs, setPrefs] = useState<SyncPreferences>(SYNC_DEFAULTS);
  const [allowAllDomains, setAllowAllDomains] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [transitionsReady, setTransitionsReady] = useState(false);
  const [allDomainsBusy, setAllDomainsBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!hydrated) return;
    let enableFrame: number | undefined;
    const paintFrame = requestAnimationFrame(() => {
      enableFrame = requestAnimationFrame(() => setTransitionsReady(true));
    });
    return () => {
      cancelAnimationFrame(paintFrame);
      if (enableFrame !== undefined) cancelAnimationFrame(enableFrame);
    };
  }, [hydrated]);

  useEffect(() => {
    let active = true;
    void Promise.all([readSyncPreferences(), getAgentAllowAllDomains()])
      .then(([syncPrefs, allDomains]) => {
        if (!active) return;
        setPrefs(syncPrefs);
        setAllowAllDomains(allDomains);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHydrated(true);
      });

    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName !== 'sync') return;
      if (
        changes.agentPreventForeground !== undefined ||
        changes.agentDedicatedWindow !== undefined ||
        changes.agentFloatingButtonEnabled !== undefined
      ) {
        setPrefs(previous => ({
          agentPreventForeground:
            changes.agentPreventForeground !== undefined
              ? typeof changes.agentPreventForeground.newValue === 'boolean'
                ? changes.agentPreventForeground.newValue
                : SYNC_DEFAULTS.agentPreventForeground
              : previous.agentPreventForeground,
          agentDedicatedWindow:
            changes.agentDedicatedWindow !== undefined
              ? typeof changes.agentDedicatedWindow.newValue === 'boolean'
                ? changes.agentDedicatedWindow.newValue
                : SYNC_DEFAULTS.agentDedicatedWindow
              : previous.agentDedicatedWindow,
          agentFloatingButtonEnabled:
            changes.agentFloatingButtonEnabled !== undefined
              ? typeof changes.agentFloatingButtonEnabled.newValue === 'boolean'
                ? changes.agentFloatingButtonEnabled.newValue
                : SYNC_DEFAULTS.agentFloatingButtonEnabled
              : previous.agentFloatingButtonEnabled,
        }));
      }
      if (changes[AGENT_ALLOW_ALL_DOMAINS_STORAGE_KEY] !== undefined) {
        setAllowAllDomains(changes[AGENT_ALLOW_ALL_DOMAINS_STORAGE_KEY].newValue === true);
      }
    };
    chrome.storage?.onChanged?.addListener(onChanged);
    return () => {
      active = false;
      chrome.storage?.onChanged?.removeListener(onChanged);
    };
  }, []);

  const toggleSyncPreference = async (key: keyof SyncPreferences) => {
    if (!hydrated) return;
    const previous = prefs[key];
    const next = !previous;
    setError('');
    setPrefs(current => ({ ...current, [key]: next }));
    try {
      await writeSyncPreference({ [key]: next });
    } catch {
      setPrefs(current => ({ ...current, [key]: previous }));
      setError(t('settingsSaveFailed'));
    }
  };

  const toggleAllowAllDomains = async () => {
    if (!hydrated || allDomainsBusy) return;
    const next = !allowAllDomains;
    setError('');
    setAllDomainsBusy(true);
    setAllowAllDomains(next);
    try {
      if (next) {
        if (!(await enableAgentAllDomains())) {
          setError(t('agentPermissionsAllDomainsFailed'));
        }
      } else {
        await setAgentAllowAllDomains(false);
      }
    } catch {
      setAllowAllDomains(!next);
      setError(t('agentPermissionsAllDomainsFailed'));
    } finally {
      setAllDomainsBusy(false);
    }
  };

  const items = [
    {
      key: 'agentPreventForeground',
      icon: BellOff,
      label: t('agentPreventForeground'),
      description: t('presetInstallPrefPreventForegroundDesc'),
      tooltip: t('agentPreventForegroundDesc'),
      checked: prefs.agentPreventForeground,
      disabled: !hydrated,
      onToggle: () => void toggleSyncPreference('agentPreventForeground'),
    },
    {
      key: 'agentDedicatedWindow',
      icon: AppWindow,
      label: t('agentDedicatedWindow'),
      description: t('presetInstallPrefDedicatedWindowDesc'),
      tooltip: t('agentDedicatedWindowDesc'),
      checked: prefs.agentDedicatedWindow,
      disabled: !hydrated,
      onToggle: () => void toggleSyncPreference('agentDedicatedWindow'),
    },
    {
      key: 'agentFloatingButtonEnabled',
      icon: PanelRight,
      label: t('agentFloatingButton'),
      description: t('presetInstallPrefFloatingButtonDesc'),
      tooltip: t('agentFloatingButtonDesc'),
      checked: prefs.agentFloatingButtonEnabled,
      disabled: !hydrated,
      onToggle: () => void toggleSyncPreference('agentFloatingButtonEnabled'),
    },
    {
      key: 'agentAllowAllDomains',
      icon: Globe,
      label: t('agentPermissionsAllDomains'),
      description: t('presetInstallPrefAllDomainsDesc'),
      tooltip: t('agentPermissionsAllDomainsDesc'),
      checked: allowAllDomains,
      disabled: !hydrated || allDomainsBusy,
      onToggle: () => void toggleAllowAllDomains(),
    },
  ];

  return (
    <section aria-labelledby="preset-install-preferences" className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="preset-install-preferences" className="text-xs font-medium text-text-primary">
          {t('presetInstallPreferencesTitle')}
        </h2>
        <span className="text-2xs text-text-secondary">{t('presetInstallPreferencesHint')}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {items.map(
          ({ key, icon: Icon, label, description, tooltip, checked, disabled, onToggle }) => (
            <div
              key={key}
              title={tooltip}
              className="flex min-w-0 flex-col gap-1 rounded border border-border bg-bg-primary px-2.5 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                  <span className="truncate font-medium text-text-primary">{label}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  aria-label={label}
                  disabled={disabled}
                  onClick={onToggle}
                  className={clsx(
                    'relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-blue focus-visible:ring-offset-1 focus-visible:ring-offset-bg-primary disabled:cursor-wait disabled:opacity-60',
                    transitionsReady && 'transition-colors',
                    checked ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600',
                  )}
                >
                  <span
                    className={clsx(
                      'inline-block h-3 w-3 transform rounded-full bg-white',
                      transitionsReady && 'transition-transform',
                      checked ? 'translate-x-3.5' : 'translate-x-0.5',
                    )}
                  />
                </button>
              </div>
              <p className="break-words text-2xs leading-snug text-text-secondary">{description}</p>
            </div>
          ),
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs leading-relaxed text-red-500">
          {error}
        </p>
      )}
    </section>
  );
}

import {
  BrowserBundleStore,
  selectCapabilityPrimitives,
  selectRequestUi,
  type BrowserUiText,
  type SelectedRequestUi,
} from '@mearl/preset/bundles';
import {
  BROWSER_REQUEST_UI_ACTION,
  BROWSER_REQUEST_UI_CHANGED,
} from '../../../shared/browserRequestUi';
import { validateRequestUiSetting } from '../../../shared/browserRequestUiValidation';

export interface RequestUiLogin {
  url: string;
  title: BrowserUiText;
  requiredMessage: BrowserUiText;
  errorIncludes: string[];
}

export interface RequestUiState {
  selected: SelectedRequestUi | null;
  revision: string | null;
  settingKey: string | null;
  primaryDetail: SelectedRequestUi['detailSections'][number] | null;
  login: RequestUiLogin | null;
}

let snapshot: RequestUiState = {
  selected: null,
  revision: null,
  settingKey: null,
  primaryDetail: null,
  login: null,
};
const store = new BrowserBundleStore({ mearlApiVersion: '2.0.0' });
let inFlight: Promise<RequestUiState> | undefined;
let listening = false;
let loaded = false;
let dirty = false;
const listeners = new Set<() => void>();

function requestUiRevision(selected: SelectedRequestUi | null): string | null {
  if (!selected || (!selected.apiLink && !selected.detailSections.length && !selected.caseSaver))
    return null;
  return JSON.stringify([
    selected.apiLink ? [selected.apiLink.bundleId, selected.apiLink.revision] : null,
    selected.detailSections.map(section => [section.key, section.bundleId, section.revision]),
    selected.caseSaver ? [selected.caseSaver.bundleId, selected.caseSaver.revision] : null,
  ]);
}

export function getBrowserRequestUiState() {
  return snapshot;
}

export function refreshBrowserRequestUiState(): Promise<RequestUiState> {
  if (inFlight) {
    dirty = true;
    return inFlight;
  }
  const refresh = async () => {
    try {
      const current = await store.list();
      if (
        current.activationError ||
        current.errors.some(error =>
          Object.hasOwn(current.activation?.snapshot.bundleRevisions ?? {}, error.id),
        )
      )
        throw new Error('The selected browser UI is unavailable');
      const raw = validateRequestUiSetting(selectRequestUi(current.bundles));
      const hasAny = Boolean(raw.apiLink || raw.detailSections.length || raw.caseSaver);
      const selected = hasAny ? raw : null;
      const revision = requestUiRevision(selected);
      const primaryDetail = selected?.detailSections[0] ?? null;
      const settingKey = primaryDetail?.settingRef ?? selected?.apiLink?.settingRef ?? null;
      let login: RequestUiLogin | null = null;
      if (primaryDetail?.auth) {
        const authEntry = selectCapabilityPrimitives(current.bundles).auth[
          primaryDetail.auth.authRef
        ];
        if (authEntry) {
          login = {
            url: authEntry.url,
            title: authEntry.title,
            requiredMessage: primaryDetail.auth.requiredMessage,
            errorIncludes: primaryDetail.auth.errorIncludes,
          };
        }
      }
      loaded = true;
      if (revision !== snapshot.revision) {
        snapshot = { selected, revision, settingKey, primaryDetail, login };
        for (const listener of listeners) listener();
      }
    } catch {
      /* A failed refresh retains the currently rendered definition and drafts. */
    }
    return snapshot;
  };
  inFlight = (async () => {
    do {
      dirty = false;
      await refresh();
    } while (dirty);
    return snapshot;
  })().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

export function ensureBrowserRequestUiState() {
  return loaded ? Promise.resolve(snapshot) : (inFlight ?? refreshBrowserRequestUiState());
}

export function subscribeBrowserRequestUi(listener: () => void) {
  listeners.add(listener);
  if (!listening) {
    listening = true;
    chrome.runtime.onMessage?.addListener(message => {
      if (message?.action === BROWSER_REQUEST_UI_CHANGED) void refreshBrowserRequestUiState();
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

export async function updateBrowserRequestUiPreference(enabled: boolean): Promise<void> {
  const response = await chrome.runtime.sendMessage({
    action: BROWSER_REQUEST_UI_ACTION,
    data: { operation: 'preference', revision: snapshot.revision, enabled },
  });
  if (!response?.success) {
    await refreshBrowserRequestUiState();
    throw new Error(response?.error || 'Failed to save service preference');
  }
}

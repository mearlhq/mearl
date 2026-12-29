import type { BrowserUiText, SelectedRequestUi } from '@mearl/preset/bundles';
import { browserCapabilityRegistry } from './browserCapabilityRegistry';
import { isExternalServiceEnabled } from './externalServices';

export interface ResolvedRequestUiLogin {
  url: string;
  title: BrowserUiText;
  requiredMessage: BrowserUiText;
  errorIncludes: string[];
}

export interface BrowserRequestUiSelection {
  selected: SelectedRequestUi | null;
  revision: string | null;
  settingKey: string | null;
  primaryDetail: SelectedRequestUi['detailSections'][number] | null;
  login: ResolvedRequestUiLogin | null;
}

export function hasRequestUiContributions(selected: SelectedRequestUi | null): boolean {
  return Boolean(
    selected && (selected.apiLink || selected.detailSections.length > 0 || selected.caseSaver),
  );
}

export function requestUiRevision(selected: SelectedRequestUi | null): string | null {
  if (!hasRequestUiContributions(selected) || !selected) return null;
  return JSON.stringify([
    selected.apiLink ? [selected.apiLink.bundleId, selected.apiLink.revision] : null,
    selected.detailSections.map(section => [section.key, section.bundleId, section.revision]),
    selected.caseSaver ? [selected.caseSaver.bundleId, selected.caseSaver.revision] : null,
  ]);
}

export async function browserRequestUiSelection(): Promise<BrowserRequestUiSelection> {
  const registry = browserCapabilityRegistry();
  const selection = await registry.captureSelection();
  const raw = await registry.requestUi();
  const selected = hasRequestUiContributions(raw) ? raw : null;
  const primaryDetail = selected?.detailSections[0] ?? null;
  const settingKey = primaryDetail?.settingRef ?? selected?.apiLink?.settingRef ?? null;
  let login: ResolvedRequestUiLogin | null = null;
  if (primaryDetail?.auth) {
    const authEntry = (await registry.settings(selection)).extension?.logins?.[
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
  return {
    selected,
    revision: requestUiRevision(selected),
    settingKey,
    primaryDetail,
    login,
  };
}

export async function browserRequestUiState() {
  const state = await browserRequestUiSelection();
  return {
    ...state,
    enabled: state.settingKey
      ? await isExternalServiceEnabled(state.settingKey)
      : Boolean(state.selected),
  };
}

export const JSON_PAGE_FORMATTER_SCRIPT_ID = 'mearl-json-page-formatter';
const JSON_PAGE_FORMATTER_JS = 'src/pages/content-script/json-page-formatter.js';
const JSON_PAGE_FORMATTER_RUN_AT = 'document_start' as const;
const ALL_URLS_ORIGIN = '<all_urls>';

function filterHttpOrigins(origins: string[] | undefined): string[] {
  if (!origins?.length) return [];
  if (origins.includes(ALL_URLS_ORIGIN)) return ['http://*/*', 'https://*/*'];
  return [
    ...new Set(
      origins.filter(
        origin =>
          origin.startsWith('http://') ||
          origin.startsWith('https://') ||
          origin.startsWith('*://'),
      ),
    ),
  ];
}

async function resolveGrantedMatches(): Promise<string[]> {
  try {
    const hasAll = await chrome.permissions.contains({ origins: [ALL_URLS_ORIGIN] });
    if (hasAll) return ['http://*/*', 'https://*/*'];
    const all = await chrome.permissions.getAll();
    return filterHttpOrigins(all.origins);
  } catch {
    return [];
  }
}

export async function injectJsonPageFormatterIntoTabs(
  origins: string[] | undefined,
): Promise<void> {
  const matches = filterHttpOrigins(origins);
  if (!matches.length || !chrome.tabs?.query || !chrome.scripting?.executeScript) return;
  try {
    const tabs = await chrome.tabs.query({ url: matches });
    await Promise.all(
      tabs
        .filter((tab): tab is chrome.tabs.Tab & { id: number } => typeof tab.id === 'number')
        .map(tab =>
          chrome.scripting
            .executeScript({ target: { tabId: tab.id }, files: [JSON_PAGE_FORMATTER_JS] })
            .catch(() => {}),
        ),
    );
  } catch {
    // 忽略无法查询或无法注入的标签页
  }
}

let pendingSync: Promise<void> = Promise.resolve();

export function syncJsonPageFormatterRegistration(): Promise<void> {
  pendingSync = pendingSync.then(runSync).catch(() => {});
  return pendingSync;
}

async function runSync(): Promise<void> {
  if (!chrome.scripting?.registerContentScripts) return;
  try {
    const matches = await resolveGrantedMatches();
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [JSON_PAGE_FORMATTER_SCRIPT_ID] })
      .catch(() => []);

    if (matches.length > 0) {
      const currentMatches = existing[0]?.matches ?? [];
      const sameRegistration =
        existing.length > 0 &&
        existing[0]?.runAt === JSON_PAGE_FORMATTER_RUN_AT &&
        currentMatches.length === matches.length &&
        matches.every(match => currentMatches.includes(match));
      if (!sameRegistration) {
        if (existing.length > 0) {
          await chrome.scripting.unregisterContentScripts({
            ids: [JSON_PAGE_FORMATTER_SCRIPT_ID],
          });
        }
        await chrome.scripting.registerContentScripts([
          {
            id: JSON_PAGE_FORMATTER_SCRIPT_ID,
            matches,
            js: [JSON_PAGE_FORMATTER_JS],
            runAt: JSON_PAGE_FORMATTER_RUN_AT,
            allFrames: false,
            persistAcrossSessions: true,
          },
        ]);
      }
    } else if (existing.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: [JSON_PAGE_FORMATTER_SCRIPT_ID] });
    }
  } catch (error) {
    console.warn('[JsonPageFormatter] Failed to sync content script registration:', error);
  }
}

export function initializeJsonPageFormatterRegistration(): void {
  const refresh = () => void syncJsonPageFormatterRegistration();
  chrome.runtime.onInstalled.addListener(refresh);
  chrome.runtime.onStartup.addListener(refresh);
  chrome.permissions.onAdded?.addListener(permissions => {
    refresh();
    void injectJsonPageFormatterIntoTabs(permissions.origins);
  });
  chrome.permissions.onRemoved?.addListener(refresh);
  refresh();
}

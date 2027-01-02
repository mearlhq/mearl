import { DEFAULT_CONFIG } from '../panel/utils/config';

export const JSON_PAGE_FORMATTER_SCRIPT_ID = 'mearl-json-page-formatter';
const JSON_PAGE_FORMATTER_JS = 'src/pages/content-script/json-page-formatter.js';
const ALL_URLS_ORIGIN = '<all_urls>';

async function resolveGrantedMatches(): Promise<string[]> {
  try {
    const hasAll = await chrome.permissions.contains({ origins: [ALL_URLS_ORIGIN] });
    if (hasAll) return ['http://*/*', 'https://*/*'];
    const all = await chrome.permissions.getAll();
    const origins = (all.origins ?? []).filter(
      origin => origin.startsWith('http://') || origin.startsWith('https://'),
    );
    return [...new Set(origins)];
  } catch {
    return [];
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
    const { jsonPageAutoFormatEnabled } = await chrome.storage.sync.get({
      jsonPageAutoFormatEnabled: DEFAULT_CONFIG.jsonPageAutoFormatEnabled,
    });
    const matches = jsonPageAutoFormatEnabled ? await resolveGrantedMatches() : [];
    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [JSON_PAGE_FORMATTER_SCRIPT_ID] })
      .catch(() => []);

    if (matches.length > 0) {
      const currentMatches = existing[0]?.matches ?? [];
      const sameMatches =
        existing.length > 0 &&
        currentMatches.length === matches.length &&
        matches.every(match => currentMatches.includes(match));
      if (!sameMatches) {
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
            runAt: 'document_idle',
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
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && 'jsonPageAutoFormatEnabled' in changes) {
      refresh();
    }
  });
  chrome.permissions.onAdded?.addListener(refresh);
  chrome.permissions.onRemoved?.addListener(refresh);
  refresh();
}

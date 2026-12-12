import { stripVTControlCharacters } from 'node:util';
import {
  browserRejectionWarning,
  type PresetBrowserHostStatus,
  type PresetInstallStatus,
} from './preset.js';

function singleLine(value: string | undefined): string {
  return typeof value === 'string'
    ? stripVTControlCharacters(value).replace(/\s+/g, ' ').trim()
    : '';
}

function browserLabel(browser: PresetBrowserHostStatus): string {
  const name = singleLine(browser.browserName) || singleLine(browser.id).slice(0, 8) || 'Browser';
  return [name, singleLine(browser.extensionVersion)].filter(Boolean).join(' ');
}

function syncFailure(browser: PresetBrowserHostStatus): string {
  const error = singleLine(browser.error);
  if (error === 'BROWSER_UNAVAILABLE' || error === 'EXTENSION_NOT_CONNECTED')
    return 'Reconnect the Mearl extension.';
  if (error === 'BUNDLE_INVALID: Unexpected manifest structure')
    return 'Unrecognized manifest. Check for a Mearl extension update.';
  if (
    error.startsWith('BUNDLE_INCOMPATIBLE:') ||
    error.startsWith('BUNDLE_INVALID: Unknown manifest field')
  )
    return `${error.slice(error.indexOf(':') + 1).trim()}. Check for a Mearl extension update.`;
  return error || (browser.state === 'rejected' ? 'sync rejected' : 'sync pending');
}

/** The final probe owns readiness, but it can lose the reason an extension rejected sync. */
export function reportSetupPreset(
  applied: PresetInstallStatus,
  verified: PresetInstallStatus | undefined,
  operation: 'installation' | 'update',
  command?: string,
): number {
  // Later package failures stop verification but must not hide earlier sync errors.
  const actual = verified ?? applied;
  const warnings = new Set([...(applied.warnings ?? []), ...(actual.warnings ?? [])]);
  const browsers = new Map(actual.browsers?.map(browser => [browser.id, browser]));
  const rejections = new Map(applied.browserRejections?.map(browser => [browser.id, browser]));
  for (const rejection of rejections.values()) {
    warnings.delete(browserRejectionWarning(rejection));
    if (!browsers.has(rejection.id)) browsers.set(rejection.id, rejection);
  }
  for (const warning of warnings) console.error(`Warning: ${warning}`);

  const name = actual.id ? `Preset "${actual.id}"` : 'Preset';
  const pending = actual.pending ?? [];
  const browserSync = pending.some(item => item.reason === 'BROWSER_SYNC_REQUIRED');
  const localSync = pending.some(item => item.reason === 'HOST_SYNC_REQUIRED');
  const hasSettings = Object.keys(actual.settings ?? {}).length > 0;
  const rows = [...browsers.values()];
  const active = (browser: PresetBrowserHostStatus) =>
    browser.state === 'active' && (!hasSettings || browser.settingsReady);
  const needsPermission = (browser: PresetBrowserHostStatus) =>
    browser.error?.startsWith('PRESET_DOMAIN_PERMISSION_REQUIRED:');
  const issues = rows.filter(browser => !active(browser));
  const retry = command ? `"${command} preset apply"` : 'this installer with "preset apply"';
  const details = command ? `"${command} preset status"` : 'this installer with "preset status"';
  if (issues.length) {
    console.error('Browser sync');
    const labels = rows.map(browserLabel);
    for (const browser of rows) {
      const label = browserLabel(browser);
      const target =
        labels.indexOf(label) === labels.lastIndexOf(label)
          ? label
          : `${label} (${singleLine(browser.id).slice(0, 8)})`;
      let message: string;
      if (active(browser)) message = 'active';
      else if (needsPermission(browser)) message = 'site access required';
      else if (browser.state === 'active') message = 'settings pending';
      else {
        const rejection = rejections.get(browser.id);
        message = syncFailure(rejection ?? browser);
        if (rejection && browser.error && browser.error !== rejection.error)
          message += `\n    ${syncFailure(browser)}`;
      }
      console.error(`  ${active(browser) ? '✓' : '!'} ${target} — ${message}`);
    }
  }
  if (verified && !actual.ready) console.error(`${name} needs attention before setup can finish.`);
  if (issues.some(needsPermission)) {
    console.error(
      'Select "Authorize preset domains" in the Mearl extension and confirm site access.',
    );
  } else if (browserSync && !rows.length) {
    console.error('Open Chrome with the Mearl extension enabled.');
  }
  if (localSync) console.error('Run "mearl check" to diagnose the local connection.');
  if (!issues.length && pending.some(item => item.reason === 'SETTINGS_APPLY_REQUIRED'))
    console.error('The browser has not applied all preset settings.');
  if (
    browserSync ||
    localSync ||
    issues.some(browser => browser.state !== 'active' && !needsPermission(browser))
  )
    console.error(`Run ${retry} to retry synchronization.`);
  if (!actual.ready || issues.some(browser => browser.state === 'active'))
    console.error(`Run ${details} for details.`);
  if (!verified) return 1;
  if (!actual.ready) return 3;

  const count = warnings.size + issues.length;
  const summary = count ? ` with ${count} preset warning${count === 1 ? '' : 's'}` : '';
  console.error(
    `Mearl ${operation} complete${summary}. ${name} is ready${count || !rows.length ? ' locally' : ''}.`,
  );
  return 0;
}

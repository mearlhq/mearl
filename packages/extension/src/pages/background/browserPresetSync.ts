import { receiveBrowserPreset, type PresetTransferTransport } from '@mearl/preset/bundles';
import type { HostToExtensionActionMap } from '@mearl/browser-core';
import { BROWSER_BUNDLE_API_VERSION, browserCapabilityRegistry } from './browserCapabilityRegistry';
import {
  PERMISSION_REQUEST_PAGE,
  PRESET_PERMISSION_REVISION_PARAM,
} from '../../shared/permissionRequest';
import { openPermissionRequestWindow } from './permissionRequestWindow';
import {
  clearPendingDefaultPreset,
  isPendingDefaultPresetExpired,
  readPendingDefaultPreset,
} from './pendingDefaultPreset';

const openingPresetPrompts = new Set<string>();

function presetPermissionUrl(revision: string) {
  return chrome.runtime.getURL(
    `${PERMISSION_REQUEST_PAGE}?${PRESET_PERMISSION_REVISION_PARAM}=${revision}`,
  );
}

async function findPresetPermissionWindow(url: string) {
  const contexts = await chrome.runtime.getContexts({ documentUrls: [url] }).catch(() => []);
  return contexts.find(context => context.frameId === 0 && context.windowId >= 0);
}

export async function presetPermissionPromptActive(revision: string) {
  return (
    openingPresetPrompts.has(revision) ||
    Boolean(await findPresetPermissionWindow(presetPermissionUrl(revision)))
  );
}

async function openPresetPermissions(revision: string) {
  const url = presetPermissionUrl(revision);
  const existing = await findPresetPermissionWindow(url);
  if (existing) {
    const focused = await chrome.windows
      .update(existing.windowId, { focused: true })
      .catch(() => undefined);
    if (focused) return;
  }
  await openPermissionRequestWindow(url, 440, 440);
}

export async function synchronizeBrowserPreset(
  input: HostToExtensionActionMap['__preset_browser']['request'],
  transport: PresetTransferTransport,
  registry = browserCapabilityRegistry(),
  options?: {
    accepted?: {
      expected: Awaited<ReturnType<typeof registry.captureInstallationSelection>>;
      confirm: () => Promise<void>;
    };
    showPermissionsOnFirstSync?: boolean;
  },
) {
  if (input.operation === 'status') {
    const status = await registry.installationStatus(true);
    if (!status.presetId) {
      const pending = await readPendingDefaultPreset();
      if (
        pending &&
        !isPendingDefaultPresetExpired(pending) &&
        pending.status === 'waiting-native' &&
        pending.presetId &&
        pending.presetSource
      ) {
        return {
          ...status,
          pendingPresetId: pending.presetId,
          pendingPresetSource: pending.presetSource,
        };
      }
    }
    return status;
  }
  if (input.operation === 'uninstall') {
    const isRevision = (value: unknown): value is string =>
      typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
    if (
      !isRevision(input.browserRevision) ||
      (input.installationToken !== null && !isRevision(input.installationToken))
    )
      throw new Error('Expected a browser preset revision and installation token');
    const result = await registry.uninstallPreset(input.browserRevision, input.installationToken);
    await clearPendingDefaultPreset();
    return result;
  }
  if (
    input.operation !== 'sync' ||
    typeof input.installationRevision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(input.installationRevision)
  )
    throw new Error('Expected a preset installation revision');
  const accepted = options?.accepted;
  const previous = accepted?.expected ?? (await registry.captureInstallationSelection());
  const showPermissions =
    input.showPermissions === true ||
    (options?.showPermissionsOnFirstSync &&
      !previous.activeRevision &&
      !previous.installationToken);
  const current = await registry.installationStatus();
  if (current.ready && current.installationRevision === input.installationRevision) {
    await accepted?.confirm();
    return current;
  }
  if (showPermissions) openingPresetPrompts.add(input.installationRevision);
  try {
    const received = await receiveBrowserPreset(input.installationRevision, {
      transport,
      mearlApiVersion: BROWSER_BUNDLE_API_VERSION,
    });
    try {
      const status = await registry.applyPreparedPreset({
        prepared: received.prepared,
        installation: received.installation,
        expected: previous,
        confirm: async () => {
          await received.confirm();
          await accepted?.confirm();
        },
      });
      if (
        showPermissions &&
        status.installationRevision === input.installationRevision &&
        status.permissionPending.length
      ) {
        await openPresetPermissions(input.installationRevision).catch(error =>
          console.warn('[Preset] Could not open domain permissions:', error),
        );
      }
      if (status.ready || status.presetId) {
        await clearPendingDefaultPreset();
      }
      return status;
    } finally {
      await received.release().catch(() => {});
    }
  } catch (error) {
    const current = await registry.installationStatus();
    return {
      ...current,
      ready: false,
      accepted: false,
      error: error instanceof Error ? error.message : 'Browser preset synchronization failed',
    };
  } finally {
    if (showPermissions) openingPresetPrompts.delete(input.installationRevision);
  }
}

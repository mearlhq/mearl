import { resolveInstalledAppProfile } from '../app-profile-catalog.js';
/**
 * CDP tab management handlers.
 */

import {
  captureCheckpoint,
  resolveEmulationConfig,
  buildEnableEmulationCommands,
  selectMatchingTab,
  type CaptureCheckpointResult,
  type ControlSource,
  type TabCloseParams,
  type TabOpenParams,
} from '@mearl/browser-core';
import type { TabMatchCandidate } from '@mearl/browser-core';
import { isImplicitlySelectablePageUrl, type CdpSession, type PageSession } from './cdp-session.js';
import { CdpPageLoadTimeoutError, waitForPageLoad } from './cdp-utils.js';
import { assertBrowserRequestDeadline } from '../control-session.js';
import { activateCdpTarget, readCdpVisibilityState } from './tab-activation.js';
import { registerActions } from './action-registry.js';
import { ensureControlledIndicator } from './controlled-indicator.js';
import {
  applyResolvedCdpAppProfile,
  resolveCdpAppProfile,
  waitForCdpAppProfileLoad,
} from './app-profile-handlers.js';
import { applyCdpDeviceShell, waitForCdpDeviceShellLoad } from './device-shell.js';
import { watchCdpWebMcp } from './webmcp-handlers.js';

interface CdpPageTarget extends TabMatchCandidate {
  targetId: string;
  url: string;
  title?: string;
  type: string;
}

type TabNavigation =
  { status: 'ready' | 'loading' | 'pending' } | { status: 'failed'; error: string };

function currentCapture(pageSession: PageSession): CaptureCheckpointResult {
  return {
    tabId: pageSession.tabId,
    cursor: captureCheckpoint(pageSession.buffers.capture),
    timestampMs: Date.now(),
    captureStatus: pageSession.buffers.capture.currentSequence === 0 ? 'armed' : 'active',
  };
}

async function resolveCreatedPageTargetId(
  browserClient: {
    sendCommand(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<any>;
  },
  createdTargetId: string,
  beforePageIds: Set<string> | undefined,
): Promise<string> {
  if (!beforePageIds) return createdTargetId;
  for (let attempt = 0; attempt < 10; attempt++) {
    const after = await browserClient.sendCommand('Target.getTargets', {}).catch(() => null);
    const infos = Array.isArray(after?.targetInfos)
      ? (after.targetInfos as Array<{ targetId?: string; type?: string; url?: string }>)
      : null;
    if (!infos) return createdTargetId;
    if (infos.some(info => info.targetId === createdTargetId)) return createdTargetId;
    // Android Chrome's Target.createTarget returns the numeric Android Tab ID (matching /json/list)
    // while Target.getTargets exposes the WebContents frame targetId.
    const addedPages = infos.filter(
      info =>
        info.type === 'page' &&
        typeof info.targetId === 'string' &&
        !beforePageIds.has(info.targetId),
    );
    const blankMatch = addedPages.find(info => !info.url || info.url === 'about:blank');
    const resolved = blankMatch?.targetId ?? addedPages[0]?.targetId;
    if (resolved) return resolved;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return createdTargetId;
}

export async function cdpTabOpen(
  session: CdpSession,
  data: TabOpenParams,
  controlSource: ControlSource = 'local',
  deadline?: number,
): Promise<any> {
  // group (tab grouping) is supported in extension mode only: CDP has no tab group API, so it is ignored here
  const { url, active = false, emulation, reuse = 'never', match, appProfile } = data;

  if (!url || typeof url !== 'string') {
    throw new Error('Invalid url: url must be a non-empty string');
  }
  if (!['never', 'prefer', 'require'].includes(reuse)) {
    throw new Error('Invalid reuse: expected "never", "prefer", or "require"');
  }
  if (data.os !== undefined && data.os !== 'ios' && data.os !== 'android') {
    throw new Error('Invalid os: expected "ios" or "android"');
  }
  if (data.os !== undefined && !appProfile) {
    throw new Error('tab_open os requires appProfile.');
  }
  if (data.bridgeConfig !== undefined && !appProfile) {
    throw new Error('tab_open bridgeConfig requires appProfile.');
  }

  // The profile name and device parameters are resolved before the target is created, so invalid input leaves no blank tab.
  const installed = appProfile ? await resolveInstalledAppProfile(appProfile) : undefined;
  const resolvedProfile = appProfile
    ? resolveCdpAppProfile(
        appProfile,
        {
          os: data.os,
          devicePreset: emulation?.preset,
          orientation: emulation?.orientation,
          bridgeConfig: data.bridgeConfig,
        },
        installed?.injected.binding?.definition,
      )
    : undefined;
  const emulationConfig = emulation
    ? resolveEmulationConfig({ ...emulation, enabled: true })
    : undefined;
  const splitScreen =
    emulation?.deviceShell === true &&
    emulation?.splitScreen === true &&
    emulationConfig?.orientation === 'landscape' &&
    Boolean(resolvedProfile);

  const browserClient = await session.getBrowserClient();

  if (reuse !== 'never') {
    const targets = await browserClient.sendCommand('Target.getTargets');
    const pages = await session.publicPageTargets<CdpPageTarget>(targets.targetInfos ?? []);
    const blocked = new Set((data as any).__mearlBlockedTabIds ?? []);
    const available = [];
    for (const page of pages) {
      const tabId = await session.ensureTargetRegistered(page.targetId);
      if (!blocked.has(tabId)) available.push(page);
    }
    const existing = selectMatchingTab(available, url, match);
    if (existing) {
      if (emulation || appProfile) {
        throw new Error(
          'tab_open cannot apply pre-navigation emulation or appProfile to a reused tab.',
        );
      }
      assertBrowserRequestDeadline(deadline);
      const activation = active
        ? await activateCdpTarget(browserClient, existing.targetId)
        : undefined;
      const tabId = await session.ensureTargetRegistered(existing.targetId);
      const pageSession = await session.getPageSession(tabId);
      const webmcp = watchCdpWebMcp(pageSession);
      void webmcp.refreshCatalog();
      if (activation) {
        const visibilityState = await readCdpVisibilityState(pageSession).catch(() => undefined);
        if (visibilityState) activation.visibilityState = visibilityState;
      }
      await ensureControlledIndicator(pageSession, controlSource);
      const capture = currentCapture(pageSession);
      return {
        tabId,
        url: existing.url ?? url,
        title: existing.title ?? '',
        opened: false,
        reused: true,
        capture,
        ...webmcp.fields(existing.url ?? url),
        ...(activation ? { activation } : {}),
      };
    }
    if (reuse === 'require') {
      throw new Error('tab_open did not find a matching existing tab and reuse is "require".');
    }
  }

  // Create a blank tab and send emulation first, then navigate to the target URL, so the first request and first paint are both in mobile mode.
  assertBrowserRequestDeadline(deadline);
  const beforeTargets = await browserClient.sendCommand('Target.getTargets', {}).catch(() => null);
  const beforePageIds = Array.isArray(beforeTargets?.targetInfos)
    ? new Set<string>(
        (beforeTargets.targetInfos as Array<{ targetId?: string; type?: string }>)
          .filter(info => info.type === 'page' && typeof info.targetId === 'string')
          .map(info => info.targetId!),
      )
    : undefined;
  const result = await browserClient.sendCommand('Target.createTarget', {
    url: 'about:blank',
    background: !active,
  });

  const targetId = await resolveCreatedPageTargetId(browserClient, result.targetId, beforePageIds);
  const activation = active ? await activateCdpTarget(browserClient, targetId) : undefined;
  const tabId = await session.registerTarget(targetId);

  // registerTarget already created and attached the page session
  const pageSession = await session.getPageSession(tabId);
  const webmcp = watchCdpWebMcp(pageSession);

  // Register the controlled indicator before navigation so the first document already has the Mearl favicon
  await ensureControlledIndicator(pageSession, controlSource);
  const capture = currentCapture(pageSession);

  if (emulationConfig) {
    for (const { method, params, optional } of buildEnableEmulationCommands(emulationConfig)) {
      await pageSession.client.sendCommand(method, params).catch(error => {
        if (!optional) throw error;
      });
    }
    pageSession.emulation = {
      mobile: emulationConfig.mobile,
      touch: emulationConfig.touch,
      config: emulationConfig,
      deviceShell: emulation?.deviceShell === true,
      splitScreen,
    };
    if (emulation?.deviceShell) {
      await applyCdpDeviceShell(pageSession, emulationConfig, {
        rootContainerManagedByApp: splitScreen,
      });
    }
  }
  if (resolvedProfile) await applyResolvedCdpAppProfile(pageSession, resolvedProfile);

  try {
    assertBrowserRequestDeadline(deadline);
  } catch (error) {
    // The caller will not receive this newly created blank tab.
    await browserClient.sendCommand('Target.closeTarget', { targetId }, 1000).catch(() => {});
    throw error;
  }
  const navigationDeadline = Math.min(Date.now() + 30_000, deadline ?? Infinity);
  const remaining = () => Math.max(1, navigationDeadline - Date.now());
  let navigation: TabNavigation = { status: 'ready' };
  try {
    const result = await pageSession.client.sendCommand('Page.navigate', { url }, remaining());
    if (result.errorText) navigation = { status: 'failed', error: result.errorText };
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'CDP command timeout: Page.navigate')
      throw error;
    // Chrome may still commit the navigation after the acknowledgement times out.
    navigation = { status: 'pending' };
  }
  if (navigation.status === 'ready') {
    try {
      if (emulation?.deviceShell) await waitForCdpDeviceShellLoad(pageSession);
      else if (resolvedProfile) await waitForCdpAppProfileLoad(pageSession);
      else await waitForPageLoad(pageSession, remaining(), { waitUntil: 'domcontentloaded' });
    } catch (error) {
      if (!(error instanceof CdpPageLoadTimeoutError)) throw error;
      navigation = { status: 'loading' };
    }
  }
  const targetInfo = await browserClient
    .sendCommand('Target.getTargetInfo', { targetId }, 1000)
    .then(result => result.targetInfo)
    .catch(() => null);
  const openedUrl = targetInfo?.url ?? url;
  if (navigation.status === 'ready') void webmcp.refreshCatalog();
  if (activation && navigation.status === 'ready') {
    const visibilityState = await readCdpVisibilityState(pageSession).catch(() => undefined);
    if (visibilityState) activation.visibilityState = visibilityState;
  }

  return {
    tabId,
    url: openedUrl,
    title: targetInfo?.title ?? '',
    opened: true,
    reused: false,
    navigation: { requestedUrl: url, ...navigation },
    capture,
    ...webmcp.fields(openedUrl),
    ...(activation ? { activation } : {}),
    ...(!isImplicitlySelectablePageUrl(openedUrl) && {
      note: 'This URL is excluded from implicit CDP target selection. Pass this tabId to subsequent page actions.',
    }),
    ...(emulationConfig && {
      emulation: {
        preset: emulationConfig.presetName,
        viewport: {
          width: emulationConfig.width,
          height: emulationConfig.height,
          deviceScaleFactor: emulationConfig.deviceScaleFactor,
          scale: emulationConfig.scale ?? 1,
        },
        userAgent: emulationConfig.userAgent,
        mobile: emulationConfig.mobile,
        touch: emulationConfig.touch,
        orientation: emulationConfig.orientation,
        deviceShell: emulation?.deviceShell === true,
        splitScreen,
      },
    }),
    ...(resolvedProfile && {
      appProfile: {
        profile: resolvedProfile.profile.profile,
        label: resolvedProfile.profile.label,
        userAgent: resolvedProfile.profile.ua,
        os: resolvedProfile.profile.injected.platform === 'Android' ? 'android' : 'ios',
      },
    }),
  };
}

export async function cdpTabClose(session: CdpSession, data: TabCloseParams): Promise<any> {
  const { tabId } = data;
  if (typeof tabId !== 'number') {
    throw new Error('Invalid tabId: tabId must be a number');
  }

  const browserClient = await session.getBrowserClient();
  const pageSession = await session.getPageSession(tabId);
  const targets = await browserClient.sendCommand('Target.getTargets');
  const pages = await session.publicPageTargets<CdpPageTarget>(targets.targetInfos ?? []);
  const hasTarget = pages.some(page => page.targetId === pageSession.targetId);
  const hasOtherBrowserTab = pages.some(
    page => page.targetId !== pageSession.targetId && !page.url?.startsWith('chrome-extension://'),
  );
  if (hasTarget && !hasOtherBrowserTab) {
    // Open a standalone blank tab so closing the last browser tab does not exit the browser.
    await browserClient.sendCommand('Target.createTarget', { url: 'about:blank' });
  }
  await browserClient.sendCommand('Target.closeTarget', { targetId: pageSession.targetId });

  return { success: true };
}

export async function cdpTabList(session: CdpSession, _data: any): Promise<any> {
  const browserClient = await session.getBrowserClient();
  const result = await browserClient.sendCommand('Target.getTargets');

  const pages = (await session.publicPageTargets(result.targetInfos ?? [])).filter(t =>
    isImplicitlySelectablePageUrl(t.url),
  );
  const tabs = await Promise.all(
    pages.map(async (t: any) => {
      const tabId = await session.ensureTargetRegistered(t.targetId);
      return {
        id: tabId,
        tabId,
        url: t.url,
        title: t.title ?? '',
        active: false,
      };
    }),
  );

  return { tabs, count: tabs.length };
}

// ─── Registration ─────────────────────────────────────────────────────────────

registerActions([
  { name: 'tab_open', session: 'browser', handler: cdpTabOpen },
  { name: 'tab_close', session: 'browser', handler: cdpTabClose },
  { name: 'tab_list', session: 'browser', handler: cdpTabList },
]);

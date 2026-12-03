import type { PageSession } from './cdp-session.js';
import type { CdpClient } from './client.js';

export interface CdpTabActivationResult {
  requested: true;
  tabActive: true;
  windowRestored?: boolean;
  windowState?: string;
  visibilityState?: string;
}

export async function activateCdpTarget(
  browser: Pick<CdpClient, 'sendCommand'>,
  targetId: string,
): Promise<CdpTabActivationResult> {
  let windowRestored = false;
  let windowState: string | undefined;
  try {
    const windowInfo = await browser.sendCommand('Browser.getWindowForTarget', { targetId });
    windowState = windowInfo?.bounds?.windowState;
    if (typeof windowInfo?.windowId === 'number' && windowState === 'minimized') {
      await browser.sendCommand('Browser.setWindowBounds', {
        windowId: windowInfo.windowId,
        bounds: { windowState: 'normal' },
      });
      windowRestored = true;
      windowState = 'normal';
    }
  } catch {
    // Some external CDP providers do not expose the Browser window APIs.
  }
  await browser.sendCommand('Target.activateTarget', { targetId });
  return {
    requested: true,
    tabActive: true,
    ...(windowRestored ? { windowRestored } : {}),
    ...(windowState ? { windowState } : {}),
  };
}

export async function readCdpVisibilityState(
  page: Pick<PageSession, 'client'>,
): Promise<string | undefined> {
  const result = await page.client.sendCommand('Runtime.evaluate', {
    expression: 'document.visibilityState',
    returnByValue: true,
  });
  return typeof result.result?.value === 'string' ? result.result.value : undefined;
}

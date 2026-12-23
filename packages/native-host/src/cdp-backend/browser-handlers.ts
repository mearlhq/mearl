/**
 * CDP browser-level handlers: screenshots.
 */

import { setTimeout as delay } from 'node:timers/promises';
import type { PageScreenshotParams } from '@mearl/browser-core';
import type { PageSession } from './cdp-session.js';
import { registerActions } from './action-registry.js';
import { getCdpDeviceShellInputOffset, sendCdpDeviceShellPageCommand } from './device-shell.js';
import { readCdpVisibilityState } from './tab-activation.js';

const SCREENSHOT_HIDDEN_DISPLAY_PROPERTIES = [
  '--mearl-side-panel-toggle-display',
  '--mearl-device-cutout-display',
] as const;
const SCREENSHOT_STYLE_TIMEOUT_MS = 5000;
const HIDDEN_SCREENSHOT_TIMEOUT_MS = 8000;
const VISIBILITY_CHECKS = 5;
const VISIBILITY_CHECK_INTERVAL_MS = 50;
const screenshotQueueTails = new WeakMap<PageSession, Promise<void>>();

interface ScreenshotHiddenDisplayState {
  property: string;
  value: string;
  priority: string;
}

async function runScreenshotExclusive<T>(
  session: PageSession,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = screenshotQueueTails.get(session) ?? Promise.resolve();
  let unlock!: () => void;
  const tail = new Promise<void>(resolve => {
    unlock = resolve;
  });
  screenshotQueueTails.set(session, tail);

  await previous;
  try {
    return await operation();
  } finally {
    unlock();
    if (screenshotQueueTails.get(session) === tail) screenshotQueueTails.delete(session);
  }
}

async function hideScreenshotArtifacts(
  session: PageSession,
): Promise<ScreenshotHiddenDisplayState[]> {
  const result = await session.client.sendCommand(
    'Runtime.evaluate',
    {
      expression: `
      (() => {
        const root = document.documentElement;
        if (!root) return [];
        const properties = ${JSON.stringify(SCREENSHOT_HIDDEN_DISPLAY_PROPERTIES)};
        return properties.map(property => {
          const value = root.style.getPropertyValue(property);
          const priority = root.style.getPropertyPriority(property);
          root.style.setProperty(property, 'none', 'important');
          return { property, value, priority };
        });
      })()
    `,
      returnByValue: true,
    },
    SCREENSHOT_STYLE_TIMEOUT_MS,
  );
  return result.result?.value ?? [];
}

async function restoreScreenshotArtifacts(
  session: PageSession,
  states: ScreenshotHiddenDisplayState[],
): Promise<void> {
  if (states.length === 0) return;
  await session.client.sendCommand(
    'Runtime.evaluate',
    {
      expression: `
      (() => {
        const root = document.documentElement;
        if (!root) return;
        const states = ${JSON.stringify(states)};
        for (const { property, value, priority } of states) {
          if (
            root.style.getPropertyValue(property) !== 'none' ||
            root.style.getPropertyPriority(property) !== 'important'
          ) continue;
          if (value) root.style.setProperty(property, value, priority);
          else root.style.removeProperty(property);
        }
      })()
    `,
    },
    SCREENSHOT_STYLE_TIMEOUT_MS,
  );
}

async function withHiddenScreenshotArtifacts<T>(
  session: PageSession,
  capture: () => Promise<T>,
): Promise<T> {
  const signal = session.actionSignal?.();
  signal?.throwIfAborted();
  // Keep the original styles available even if the screenshot request expires during this write.
  const hide = () => hideScreenshotArtifacts(session);
  const states = await (session.actionCleanup?.(hide) ?? hide)();
  const restore = () => restoreScreenshotArtifacts(session, states);
  const cleanup = session.actionCleanup?.(restore) ?? restore;
  try {
    signal?.throwIfAborted();
    return await capture();
  } finally {
    await cleanup().catch(() => {});
  }
}

async function ensureVisibleScreenshotTarget(session: PageSession): Promise<void> {
  session.assertRequestDeadline();
  const visibility = await readCdpVisibilityState(session);
  if (visibility === 'visible') return;
  if (visibility !== 'hidden') throw new Error('Could not determine the target tab visibility');

  await session.activate();
  for (let attempt = 0; attempt < VISIBILITY_CHECKS; attempt += 1) {
    session.assertRequestDeadline();
    const state = await readCdpVisibilityState(session);
    if (state === 'visible') return;
    if (state !== 'hidden' || attempt === VISIBILITY_CHECKS - 1) break;
    await delay(VISIBILITY_CHECK_INTERVAL_MS, undefined, { signal: session.actionSignal?.() });
  }
  throw new Error(
    'Visible capture requires a visible target tab. Bring its window into view and retry.',
  );
}

async function captureScreenshot(
  session: PageSession,
  params: Record<string, unknown>,
  captureMode?: PageScreenshotParams['captureMode'],
  visibilityState?: string,
): Promise<string> {
  if (captureMode === 'visible') session.assertRequestDeadline();
  const timeoutMs =
    captureMode !== 'visible' && visibilityState === 'hidden'
      ? HIDDEN_SCREENSHOT_TIMEOUT_MS
      : undefined;
  try {
    return (
      await (timeoutMs !== undefined
        ? session.client.sendCommand('Page.captureScreenshot', params, timeoutMs)
        : session.client.sendCommand('Page.captureScreenshot', params))
    ).data;
  } catch (error) {
    if (
      captureMode !== 'visible' &&
      error instanceof Error &&
      error.message === 'CDP command timeout: Page.captureScreenshot'
    ) {
      const guidance =
        visibilityState === 'hidden'
          ? 'The target tab is in the background; retry with captureMode: "visible" to activate it before capture.'
          : 'If the target tab is in the background, retry with captureMode: "visible" to activate it before capture.';
      throw new Error(`${error.message}. ${guidance}`, { cause: error });
    }
    throw error;
  }
}

async function capturePageScreenshot(
  session: PageSession,
  data: PageScreenshotParams,
): Promise<any> {
  const format = data.format === 'jpeg' ? 'jpeg' : 'png';
  const quality = typeof data.quality === 'number' ? Math.min(Math.max(data.quality, 0), 100) : 80;

  const params: Record<string, any> = { format };
  if (format === 'jpeg') params.quality = quality;

  const pageInfo = await sendCdpDeviceShellPageCommand(session, 'Runtime.evaluate', {
    expression: `JSON.stringify({ url: location.href, title: document.title, w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1, visibilityState: document.visibilityState })`,
    returnByValue: true,
  });
  const info = JSON.parse(pageInfo.result?.value ?? '{}');
  const visibilityState =
    typeof info.visibilityState === 'string' ? info.visibilityState : undefined;

  if (data.selector) {
    if (data.captureMode === 'visible') session.assertRequestDeadline();
    params.captureBeyondViewport = true;
    const selector: string = data.selector;
    const evalResult = await sendCdpDeviceShellPageCommand(session, 'Runtime.evaluate', {
      expression: `(function() {
        var el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { error: 'Element not found: ' + ${JSON.stringify(selector)} };
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        var r = el.getBoundingClientRect();
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          devicePixelRatio: window.devicePixelRatio || 1
        };
      })()`,
      returnByValue: true,
    });

    const rect = evalResult.result?.value;
    if (!rect || rect.error) {
      throw new Error(rect?.error ?? `Element not found: ${selector}`);
    }
    if (rect.width <= 0 || rect.height <= 0) {
      throw new Error(`Element matched by "${selector}" has no visible size`);
    }

    const offset = await getCdpDeviceShellInputOffset(session);
    params.clip = {
      x: rect.x + offset.x,
      y: rect.y + offset.y,
      width: rect.width,
      height: rect.height,
      scale: rect.devicePixelRatio,
    };

    const base64Data = await captureScreenshot(session, params, data.captureMode, visibilityState);
    const width = Math.round(rect.width * rect.devicePixelRatio);
    const height = Math.round(rect.height * rect.devicePixelRatio);
    const viewport =
      typeof info.w === 'number' && info.w > 0 && typeof info.h === 'number' && info.h > 0
        ? {
            width: Math.round(info.w),
            height: Math.round(info.h),
            devicePixelRatio: typeof info.dpr === 'number' && info.dpr > 0 ? info.dpr : 1,
          }
        : undefined;
    return {
      meta: {
        format,
        width,
        height,
        ...(viewport ? { viewport } : {}),
        size: Math.ceil((base64Data.length * 3) / 4),
        url: info.url ?? '',
        title: info.title ?? '',
      },
      data: base64Data,
    };
  }

  const base64Data = await captureScreenshot(session, params, data.captureMode, visibilityState);
  const viewportWidth = typeof info.w === 'number' && info.w > 0 ? Math.round(info.w) : 1920;
  const viewportHeight = typeof info.h === 'number' && info.h > 0 ? Math.round(info.h) : 1080;
  const dpr = typeof info.dpr === 'number' && info.dpr > 0 ? info.dpr : 1;
  const width = Math.round(viewportWidth * dpr);
  const height = Math.round(viewportHeight * dpr);

  return {
    meta: {
      format,
      width,
      height,
      viewport: {
        width: viewportWidth,
        height: viewportHeight,
        devicePixelRatio: dpr,
      },
      size: Math.ceil((base64Data.length * 3) / 4),
      url: info.url ?? '',
      title: info.title ?? '',
    },
    data: base64Data,
  };
}

export async function cdpPageScreenshot(
  session: PageSession,
  data: PageScreenshotParams,
): Promise<any> {
  if (data.captureMode !== undefined && !['cdp', 'visible'].includes(data.captureMode)) {
    throw new Error('Invalid screenshot captureMode');
  }
  return runScreenshotExclusive(session, async () => {
    if (data.captureMode === 'visible') {
      await ensureVisibleScreenshotTarget(session);
      session.assertRequestDeadline();
    }
    return withHiddenScreenshotArtifacts(session, () => capturePageScreenshot(session, data));
  });
}

// ─── Registration ─────────────────────────────────────────────────────────────

registerActions([{ name: 'page_screenshot', session: 'page', handler: cdpPageScreenshot }]);

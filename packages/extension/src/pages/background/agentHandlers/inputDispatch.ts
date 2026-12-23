import { sendPageCommand } from '../pageDialogs';
import {
  buildKeyboardTypeSteps,
  PageActionDispatchUncertainError,
  dispatchPairedPageInputCommands,
  PAGE_CLICK_INPUT_TIMEOUT_MS,
  buildPageDragPath,
  PAGE_PRESS_INPUT_TIMEOUT_MS,
  type PageClickMouseOptions,
  type PageClickPointerType,
  type PageDragPoint,
  type PageDragPointerType,
  type PagePressKeyDescriptor,
} from '@mearl/browser-core';
import { getEmulationConfigForTab } from '../deviceEmulationState';
import { evalInPage } from './interactionFrame';

export async function prefersTouchInput(tabId: number): Promise<boolean> {
  const emulationConfig = getEmulationConfigForTab(tabId);
  if (emulationConfig) return emulationConfig.touch;

  return (
    (await evalInPage<boolean>(
      tabId,
      `navigator.maxTouchPoints > 0 && (
      Boolean(navigator.userAgentData && navigator.userAgentData.mobile) ||
      /Android|Mobi|iPhone|iPad|iPod/i.test(navigator.userAgent)
    )`,
    )) === true
  );
}

/** 把“按 viewport 坐标派发点击事件”封装一下，三个分支共用。 */
export async function dispatchClickAtPoint(
  debugTarget: chrome.debugger.Debuggee,
  x: number,
  y: number,
  pointerType: PageClickPointerType,
  mouseOptions?: PageClickMouseOptions,
): Promise<void> {
  const point = await toCdpInputPoint(debugTarget, x, y);

  if (pointerType === 'touch') {
    await dispatchPairedPageInputCommands(
      () =>
        sendCdpInputCommand(debugTarget, 'Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [point],
        }),
      () =>
        sendCdpInputCommand(debugTarget, 'Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        }),
    );
    return;
  }

  const button = mouseOptions?.button ?? 'left';
  const buttonsMask = mouseOptions?.buttonsMask ?? 1;
  const clickCount = mouseOptions?.clickCount ?? 1;

  await sendCdpInputCommand(debugTarget, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: point.x,
    y: point.y,
  });
  for (let currentClick = 1; currentClick <= clickCount; currentClick += 1) {
    await dispatchPairedPageInputCommands(
      () =>
        sendCdpInputCommand(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: point.x,
          y: point.y,
          button,
          buttons: buttonsMask,
          clickCount: currentClick,
        }),
      () =>
        sendCdpInputCommand(debugTarget, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: point.x,
          y: point.y,
          button,
          buttons: 0,
          clickCount: currentClick,
        }),
    );
  }
}

export async function dispatchKeyDescriptor(
  debugTarget: chrome.debugger.Debuggee,
  descriptor: PagePressKeyDescriptor,
  modifierFlags = 0,
): Promise<void> {
  const baseParams = {
    key: descriptor.key,
    code: descriptor.code,
    windowsVirtualKeyCode: descriptor.keyCode,
    nativeVirtualKeyCode: descriptor.keyCode,
    modifiers: modifierFlags,
  };
  await dispatchPairedPageInputCommands(
    () =>
      sendCdpInputCommand(debugTarget, 'Input.dispatchKeyEvent', {
        type: 'keyDown',
        ...baseParams,
        ...(descriptor.text ? { text: descriptor.text } : {}),
      }),
    () =>
      sendCdpInputCommand(debugTarget, 'Input.dispatchKeyEvent', {
        type: 'keyUp',
        ...baseParams,
      }),
  );
}

export async function dispatchKeyboardText(
  debugTarget: chrome.debugger.Debuggee,
  text: string,
): Promise<void> {
  const steps = buildKeyboardTypeSteps(text);
  for (const step of steps) {
    if (step.kind === 'insertText') {
      await sendCdpInputCommand(debugTarget, 'Input.insertText', { text: step.text });
      continue;
    }
    await dispatchKeyDescriptor(debugTarget, step.descriptor, step.modifierFlags);
  }
}

export async function dispatchDragBetweenPoints(
  debugTarget: chrome.debugger.Debuggee,
  from: PageDragPoint,
  to: PageDragPoint,
  pointerType: PageDragPointerType,
  durationMs: number,
): Promise<{ steps: number }> {
  const [start, end] = await Promise.all([
    toCdpInputPoint(debugTarget, from.x, from.y),
    toCdpInputPoint(debugTarget, to.x, to.y),
  ]);
  const path = buildPageDragPath(start, end, durationMs);
  const waitForNextPoint = async (): Promise<void> => {
    if (path.intervalMs <= 0) return;
    await new Promise(resolve => setTimeout(resolve, path.intervalMs));
  };

  if (pointerType === 'touch') {
    await sendCdpInputCommand(debugTarget, 'Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [start],
    });
    let primaryError: unknown;
    try {
      for (const point of path.points) {
        await waitForNextPoint();
        await sendCdpInputCommand(debugTarget, 'Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [point],
        });
      }
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      await sendCdpInputCommand(debugTarget, 'Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      }).catch(error => {
        if (primaryError === undefined) throw error;
      });
    }
    return { steps: path.points.length };
  }

  await sendCdpInputCommand(debugTarget, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: start.x,
    y: start.y,
  });
  await sendCdpInputCommand(debugTarget, 'Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: start.x,
    y: start.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  let primaryError: unknown;
  let lastPoint = start;
  try {
    for (const point of path.points) {
      await waitForNextPoint();
      await sendCdpInputCommand(
        debugTarget,
        'Input.dispatchMouseEvent',
        {
          type: 'mouseMoved',
          x: point.x,
          y: point.y,
          button: 'left',
          buttons: 1,
        },
        () => {
          lastPoint = point;
        },
      );
    }
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    await sendCdpInputCommand(debugTarget, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: lastPoint.x,
      y: lastPoint.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    }).catch(error => {
      if (primaryError === undefined) throw error;
    });
  }
  return { steps: path.points.length };
}

export async function sendCdpInputCommand(
  debugTarget: chrome.debugger.Debuggee,
  method:
    | 'Input.dispatchTouchEvent'
    | 'Input.dispatchMouseEvent'
    | 'Input.dispatchKeyEvent'
    | 'Input.insertText',
  params: Record<string, unknown>,
  onDispatch?: () => void,
): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutMs =
    method === 'Input.dispatchKeyEvent' || method === 'Input.insertText'
      ? PAGE_PRESS_INPUT_TIMEOUT_MS
      : PAGE_CLICK_INPUT_TIMEOUT_MS;
  const eventType = typeof params.type === 'string' ? ` (${params.type})` : '';
  const targetHint =
    method === 'Input.dispatchTouchEvent'
      ? 'Touch input can stall on a hidden, background, or headless target; use clickMode "auto" or make the target visible. '
      : '';

  try {
    await Promise.race([
      sendPageCommand(debugTarget, method, params, onDispatch),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          const message =
            `CDP ${method}${eventType} timed out after ${timeoutMs}ms. ` +
            targetHint +
            'The page may already have changed; verify its current state before retrying.';
          const inputMayHaveBeenDelivered =
            method === 'Input.dispatchKeyEvent' ||
            method === 'Input.insertText' ||
            /^(mousePressed|mouseReleased|touchStart|touchEnd)$/.test(String(params.type ?? ''));
          reject(
            inputMayHaveBeenDelivered
              ? new PageActionDispatchUncertainError(message, {
                  attempt: {
                    inputCommand: {
                      method,
                      type: String(params.type ?? ''),
                    },
                  },
                })
              : new Error(message),
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

function toCdpInputPoint(
  debugTarget: chrome.debugger.Debuggee,
  x: number,
  y: number,
): Promise<{ x: number; y: number }> {
  void debugTarget;
  // DOM client rects and CDP Input commands both use main-frame CSS viewport pixels. Layout and
  // visual viewport widths may legitimately differ under zoom or emulation and must not rescale input.
  return Promise.resolve({ x, y });
}

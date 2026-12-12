import { sendPageCommand } from '../pageDialogs';
import {
  PageActionPreconditionError,
  type PageClickTargetStrategy,
  type PageClickControlState,
  type PageClickSelectionState,
  type PageClickAncestorCandidate,
  type PageClickCoordinates,
  type PageClickFrameTarget,
  type PageClickHitTarget,
  type PageClickPointerType,
  type PageDragPoint,
} from '@mearl/browser-core';
import {
  acquireDebuggerLease,
  resolveDebuggerFrameExecutionContextId,
} from '../debuggerSessionManager';
import {
  getContainerTopFrame,
  getFrameTarget,
  getFrameViewportTransform,
  frameDebuggee,
  hitsFrameOwner,
  type ContainerFrameTarget,
  type FrameViewportTransform,
} from '../utils/containerFrameTarget';
import { type RefEntry } from './pageRefs';

export async function evalInPage<T>(tabId: number, expression: string): Promise<T> {
  const debugTarget = { tabId };
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-eval' });
  try {
    const evalResult = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { result: { value: T }; exceptionDetails?: any };
    if (evalResult.exceptionDetails) {
      const msg =
        evalResult.exceptionDetails.exception?.description ??
        evalResult.exceptionDetails.text ??
        'Script evaluation failed';
      throw new Error(msg);
    }
    return evalResult.result?.value as T;
  } finally {
    await debuggerLease.release();
  }
}

/**
 * 容器感知的页内 JS 求值：当 tab 处于容器模拟态且存在栈顶 layer 时，
 * 在栈顶 frame 内求值；否则退回主 frame。
 */
export async function evalInActivePage<T>(tabId: number, expression: string): Promise<T> {
  return evaluateInClickFrame<T>(tabId, expression, await getContainerTopFrame(tabId));
}

export async function resolvePageRefFrame(
  tabId: number,
  ref: string,
  entry: RefEntry,
): Promise<ContainerFrameTarget | undefined> {
  const active = await getContainerTopFrame(tabId);
  const frame =
    entry.frameId === active?.frameId
      ? active
      : entry.frameId
        ? await getFrameTarget(
            tabId,
            entry.frameId,
            active?.phoneFrame ? active.frameId : undefined,
          )
        : undefined;
  if (active?.phoneFrame && !frame) {
    throw new PageActionPreconditionError(
      `Ref ${ref} is outside the active preview page. Run page_snapshot again.`,
    );
  }
  return frame && active?.phoneFrame ? { ...frame, phoneFrame: true } : frame;
}

/**
 * Resolve a CDP frameId to its JavaScript execution context ID.
 * This is needed for Runtime.evaluate to target a specific iframe.
 */
export async function getFrameExecutionContextId(
  debugTarget: { tabId: number; sessionId?: string },
  frameId: string,
  refresh = false,
): Promise<number> {
  return debugTarget.sessionId
    ? resolveDebuggerFrameExecutionContextId(
        debugTarget.tabId,
        frameId,
        refresh,
        debugTarget.sessionId,
      )
    : resolveDebuggerFrameExecutionContextId(debugTarget.tabId, frameId, refresh);
}

export interface ClickDispatchResult {
  clicked: boolean;
  tag: string;
  text: string;
  strategy?: PageClickTargetStrategy;
  distance?: number;
  sourceTarget?: { tag: string; text: string };
  actionableAncestorCandidates?: PageClickAncestorCandidate[];
  hitTarget?: PageClickHitTarget;
  frame?: PageClickFrameTarget;
  coordinates?: PageClickCoordinates;
  controlState?: PageClickControlState;
  selectionState?: PageClickSelectionState;
  dispatchMode?: 'trusted-input' | 'dom';
  pointerType?: PageClickPointerType;
}

export interface ElementClickCoords {
  x: number;
  y: number;
  tag: string;
  text: string;
  inputType?: string;
  strategy?: PageClickTargetStrategy;
  distance?: number;
  sourceTarget?: { tag: string; text: string };
  actionableAncestorCandidates?: PageClickAncestorCandidate[];
}

export interface ResolvedClickFrame extends ContainerFrameTarget {
  context: PageClickFrameTarget['context'];
}

export async function resolveClickFrame(
  tabId: number,
  requestedFrameId?: string,
): Promise<ResolvedClickFrame | undefined> {
  const containerTop = await getContainerTopFrame(tabId);
  if (!requestedFrameId) {
    return containerTop ? { ...containerTop, context: 'app-content' } : undefined;
  }
  const target = containerTop?.phoneFrame
    ? await getFrameTarget(tabId, requestedFrameId, containerTop.frameId)
    : await getFrameTarget(tabId, requestedFrameId);
  if (!target) {
    throw new PageActionPreconditionError(
      `page_click: frameId "${requestedFrameId}" is not present in the current page.`,
    );
  }
  return {
    ...target,
    phoneFrame: containerTop?.phoneFrame,
    context: containerTop?.frameId === requestedFrameId ? 'app-content' : 'frame',
  };
}

export async function evaluateInClickFrame<T>(
  tabId: number,
  expression: string,
  frame?: ContainerFrameTarget,
): Promise<T> {
  if (!frame) return evalInPage<T>(tabId, expression);
  const debugTarget = frameDebuggee(tabId, frame);
  const lease = await acquireDebuggerLease(tabId, {
    consumer: 'page-click-frame-eval',
    domains: ['Runtime'],
  });
  try {
    const contextId = await getFrameExecutionContextId(debugTarget, frame.frameId);
    const result = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
      expression,
      contextId,
      returnByValue: true,
      awaitPromise: true,
    })) as { result?: { value?: T }; exceptionDetails?: any };
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          'Frame evaluation failed',
      );
    }
    return result.result?.value as T;
  } finally {
    await lease.release();
  }
}

function buildHitTestExpression(point: { x: number; y: number }): string {
  return `(() => {
    const el = document.elementFromPoint(${JSON.stringify(point.x)}, ${JSON.stringify(point.y)});
    if (!el) return null;
    const escapeCss = value => globalThis.CSS && typeof globalThis.CSS.escape === 'function'
      ? globalThis.CSS.escape(value)
      : value.replace(/[^a-zA-Z0-9_-]/g, character => '\\\\' + character);
    let selector = el.id ? '#' + escapeCss(el.id) : el.tagName.toLowerCase();
    return {
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || '').trim().slice(0, 100),
      selector
    };
  })()`;
}

function normalizeHitTarget(value: PageClickHitTarget | null): PageClickHitTarget | null {
  return value && typeof value.tag === 'string' && typeof value.text === 'string' ? value : null;
}

export async function projectFramePoint(
  tabId: number,
  transform: FrameViewportTransform,
  point: PageDragPoint,
  requirePreviewHit: boolean,
): Promise<PageDragPoint> {
  const outerPoint = {
    x: transform.offset.x + point.x * transform.scale.x,
    y: transform.offset.y + point.y * transform.scale.y,
  };
  if (requirePreviewHit) {
    const inside =
      point.x >= 0 &&
      point.y >= 0 &&
      point.x < transform.viewport.width &&
      point.y < transform.viewport.height;
    const owner = transform.outerOwnerBackendNodeId;
    const businessHit =
      inside &&
      owner !== undefined &&
      (await hitsFrameOwner(tabId, owner, outerPoint.x, outerPoint.y));
    if (!businessHit) {
      throw new PageActionPreconditionError('Point is outside the visible device preview page.');
    }
  }
  return outerPoint;
}

export async function enrichFrameDispatchTarget(
  tabId: number,
  dispatchTarget: ClickDispatchResult,
  frame: ResolvedClickFrame | undefined,
  framePoint: { x: number; y: number },
): Promise<{ dispatchTarget: ClickDispatchResult; outerPoint: { x: number; y: number } }> {
  if (!frame) {
    const hitTarget = normalizeHitTarget(
      await evaluateInClickFrame<PageClickHitTarget | null>(
        tabId,
        buildHitTestExpression(framePoint),
      ).catch(() => null),
    );
    return {
      dispatchTarget: {
        ...dispatchTarget,
        ...(hitTarget ? { hitTarget } : {}),
        coordinates: { coordinateSpace: 'outer-viewport', outerPoint: framePoint },
      },
      outerPoint: framePoint,
    };
  }

  const transform = await getFrameViewportTransform(tabId, frame.frameId);
  const outerPoint = await projectFramePoint(
    tabId,
    transform,
    framePoint,
    frame.phoneFrame === true && dispatchTarget.dispatchMode === 'trusted-input',
  );
  const hitTarget = normalizeHitTarget(
    await evaluateInClickFrame<PageClickHitTarget | null>(
      tabId,
      buildHitTestExpression(framePoint),
      frame,
    ).catch(() => null),
  );
  return {
    dispatchTarget: {
      ...dispatchTarget,
      ...(hitTarget ? { hitTarget } : {}),
      frame: { frameId: frame.frameId, frameUrl: frame.url, context: frame.context },
      coordinates: {
        coordinateSpace: 'active-frame',
        framePoint,
        outerPoint,
        frameOffset: transform.offset,
        frameScale: transform.scale,
      },
    },
    outerPoint,
  };
}

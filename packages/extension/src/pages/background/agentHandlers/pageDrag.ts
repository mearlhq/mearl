import { sendPageCommand } from '../pageDialogs';
import {
  PageActionPreconditionError,
  checkPageActionPrecondition,
  getDragCoordsFromNode,
  buildPageDragPath,
  buildPageDragDomExpression,
  resolvePageDragInput,
  resolvePageDragDispatchPolicy,
  unwrapPageDragDomResult,
  type PageDragElementCoords,
  type PageDragDomExecutionResult,
  type PageDragEndpoint,
  type PageDragParams,
  type PageDragResolvedEndpoint,
  type PageDragResultData,
  validatePageElementSelector,
} from '@mearl/browser-core';
import { acquireDebuggerLease } from '../debuggerSessionManager';
import {
  getContainerTopFrame,
  getFrameViewportTransform,
  frameDebuggee,
  type ContainerFrameTarget,
} from '../utils/containerFrameTarget';
import { deleteRef, resolveRef } from './pageRefs';
import { evalInPage, getFrameExecutionContextId, projectFramePoint } from './interactionFrame';
import { prefersTouchInput, dispatchDragBetweenPoints } from './inputDispatch';

const GET_DRAG_COORDS_FROM_NODE_SRC = getDragCoordsFromNode.toString();

// ─── page_drag ────────────────────────────────────────────────────────────────

async function scrollDragSourceIntoView(
  tabId: number,
  debugTarget: chrome.debugger.Debuggee,
  endpoint: PageDragEndpoint,
  frame?: ContainerFrameTarget,
  contextId?: number,
): Promise<void> {
  if (typeof endpoint !== 'string') return;
  validatePageElementSelector(endpoint, 'page_drag from');

  if (endpoint.startsWith('@e')) {
    const entry = resolveRef(tabId, endpoint);
    if (!entry)
      throw new Error(`Ref ${endpoint} not found. Run page_snapshot first to get fresh refs.`);
    if (frame && entry.frameId !== frame.frameId)
      throw new PageActionPreconditionError(`Ref ${endpoint} is outside the active preview frame.`);
    const resolved = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId: entry.backendNodeId,
    })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) throw new Error(`page_drag: cannot resolve element for ${endpoint}`);
    await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: `function() {
        const el = this.nodeType === Node.TEXT_NODE ? this.parentElement : this;
        if (!el) return false;
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        return true;
      }`,
      returnByValue: true,
    });
    return;
  }

  const result = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
    ...(contextId !== undefined ? { contextId } : {}),
    expression: `(() => {
      const selector = ${JSON.stringify(endpoint)};
      let el;
      try { el = document.querySelector(selector); }
      catch (error) { return { error: 'Invalid selector "' + selector + '": ' + error.message }; }
      if (!el) return { error: 'Element not found: ' + selector };
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      return { scrolled: true };
    })()`,
    returnByValue: true,
  })) as { result?: { value?: { error?: string } } };
  const error = result.result?.value?.error;
  if (error) throw new Error(`page_drag: ${error}`);
}

function unwrapDragElementCoords(
  value: PageDragElementCoords | null | undefined,
  endpoint: string,
): PageDragElementCoords {
  if (!value) throw new Error(`page_drag: cannot resolve element coordinates for "${endpoint}"`);
  if (value.error) throw new Error(`page_drag: ${value.error}: "${endpoint}"`);
  return value;
}

async function resolveDragEndpoint(
  tabId: number,
  debugTarget: chrome.debugger.Debuggee,
  endpoint: PageDragEndpoint,
  frame?: ContainerFrameTarget,
  contextId?: number,
): Promise<PageDragResolvedEndpoint> {
  if (typeof endpoint !== 'string') {
    return { requested: endpoint, point: endpoint };
  }
  validatePageElementSelector(endpoint, 'page_drag endpoint');

  let coords: PageDragElementCoords;
  if (endpoint.startsWith('@e')) {
    const entry = resolveRef(tabId, endpoint);
    if (!entry)
      throw new Error(`Ref ${endpoint} not found. Run page_snapshot first to get fresh refs.`);
    if (frame && entry.frameId !== frame.frameId)
      throw new PageActionPreconditionError(`Ref ${endpoint} is outside the active preview frame.`);
    const resolved = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId: entry.backendNodeId,
    })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) throw new Error(`page_drag: cannot resolve element for ${endpoint}`);
    const result = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: GET_DRAG_COORDS_FROM_NODE_SRC,
      returnByValue: true,
    })) as { result?: { value?: PageDragElementCoords | null } };
    coords = unwrapDragElementCoords(result.result?.value, endpoint);
  } else {
    const result = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
      ...(contextId !== undefined ? { contextId } : {}),
      expression: `(() => {
        const selector = ${JSON.stringify(endpoint)};
        let el;
        try { el = document.querySelector(selector); }
        catch (error) { return { error: 'Invalid selector "' + selector + '": ' + error.message }; }
        if (!el) return { error: 'Element not found: ' + selector };
        return (${GET_DRAG_COORDS_FROM_NODE_SRC}).call(el);
      })()`,
      returnByValue: true,
    })) as { result?: { value?: PageDragElementCoords | null } };
    coords = unwrapDragElementCoords(result.result?.value, endpoint);
  }

  return {
    requested: endpoint,
    point: { x: coords.x, y: coords.y },
    tag: coords.tag,
    text: coords.text,
  };
}

export async function handlePageDrag(
  data: PageDragParams,
  getActiveTabId: () => number | null,
): Promise<PageDragResultData> {
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }

  const input = checkPageActionPrecondition(() => resolvePageDragInput(data));
  const visibilityState =
    input.dragMode === 'auto'
      ? await evalInPage<DocumentVisibilityState>(tabId, 'document.visibilityState')
      : undefined;
  const touchEmulationEnabled =
    input.dragMode === 'auto' || input.dragMode === 'dom'
      ? await prefersTouchInput(tabId)
      : input.dragMode === 'touch';
  const policy = resolvePageDragDispatchPolicy(
    input.dragMode,
    visibilityState,
    touchEmulationEnabled,
  );
  const debugTarget = { tabId };
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-drag' });
  try {
    const container = await getContainerTopFrame(tabId);
    const frame = container?.phoneFrame ? container : undefined;
    const contentTarget = frameDebuggee(tabId, frame);
    const contextId = frame
      ? await getFrameExecutionContextId(contentTarget, frame.frameId)
      : undefined;
    await scrollDragSourceIntoView(tabId, contentTarget, input.from, frame, contextId);
    const from = await resolveDragEndpoint(tabId, contentTarget, input.from, frame, contextId);
    const to = await resolveDragEndpoint(tabId, contentTarget, input.to, frame, contextId);
    if (Math.hypot(to.point.x - from.point.x, to.point.y - from.point.y) < 1) {
      throw new Error('page_drag: resolved endpoints must be at least 1 viewport pixel apart');
    }

    if (policy.dispatchMode === 'dom') {
      if (frame) {
        const transform = await getFrameViewportTransform(tabId, frame.frameId);
        await projectFramePoint(tabId, transform, to.point, true);
      }
      const path = buildPageDragPath(from.point, to.point, input.durationMs);
      const result = (await sendPageCommand(contentTarget, 'Runtime.evaluate', {
        ...(contextId !== undefined ? { contextId } : {}),
        expression: buildPageDragDomExpression(from.point, path.points, policy.pointerType),
        returnByValue: true,
      })) as {
        result?: { value?: PageDragDomExecutionResult };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (result.exceptionDetails) {
        throw new Error(
          result.exceptionDetails.exception?.description ??
            result.exceptionDetails.text ??
            'page_drag: DOM simulation failed',
        );
      }
      const { steps } = unwrapPageDragDomResult(result.result?.value);
      return {
        dragged: true,
        from,
        to,
        dispatchMode: 'dom',
        pointerType: policy.pointerType,
        durationMs: input.durationMs,
        steps,
        ...(policy.fallbackReason ? { fallbackReason: policy.fallbackReason } : {}),
      };
    }

    const transform = frame ? await getFrameViewportTransform(tabId, frame.frameId) : undefined;
    const start = transform
      ? await projectFramePoint(tabId, transform, from.point, true)
      : from.point;
    const end = transform ? await projectFramePoint(tabId, transform, to.point, true) : to.point;
    const { steps } = await dispatchDragBetweenPoints(
      debugTarget,
      start,
      end,
      policy.pointerType,
      input.durationMs,
    );
    return {
      dragged: true,
      from,
      to,
      dispatchMode: 'trusted-input',
      pointerType: policy.pointerType,
      durationMs: input.durationMs,
      steps,
    };
  } catch (error) {
    if (typeof input.from === 'string' && input.from.startsWith('@e')) deleteRef(tabId, input.from);
    if (typeof input.to === 'string' && input.to.startsWith('@e')) deleteRef(tabId, input.to);
    throw error;
  } finally {
    await debuggerLease.release();
  }
}

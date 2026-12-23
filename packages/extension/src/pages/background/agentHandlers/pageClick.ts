import { sendPageCommand, runPageScript } from '../pageDialogs';
import {
  runWithClipboardCapture,
  PageActionPreconditionError,
  checkPageActionPrecondition,
  matchAXNodesByText,
  formatAXTextMatchCandidates,
  clickElementViaJS,
  clickElementBySelector,
  createPageClickResult,
  isStateAwareClickTarget,
  describePageClickDispatchAttempt,
  withPageActionDispatchAttempt,
  PAGE_CLICK_HIDDEN_TOUCH_ERROR,
  resolvePageClickDispatchPolicy,
  resolvePageClickMouseOptions,
  getClickCoordsFromSelector,
  getClickCoordsFromNode,
  showClickIndicator,
  type AXTextMatchNode,
  type PageClickDispatchTarget,
  type PageClickGeometryFailure,
  type PageClickMouseOptions,
  type PageClickParams,
  type PageClickMode,
  type PageClickPointerType,
  type PageClickRequestedTarget,
  type PageClickResultData,
  validatePageElementSelector,
  INVALID_NATIVE_SELECTOR_HINT,
} from '@mearl/browser-core';
import { acquireDebuggerLease } from '../debuggerSessionManager';
import { getFrameViewportTransform, frameDebuggee } from '../utils/containerFrameTarget';
import { deleteRef, resolveRef } from './pageRefs';
import {
  evalInPage,
  getFrameExecutionContextId,
  type ClickDispatchResult,
  type ElementClickCoords,
  type ResolvedClickFrame,
  resolveClickFrame,
  evaluateInClickFrame,
  enrichFrameDispatchTarget,
} from './interactionFrame';
import { prefersTouchInput, dispatchClickAtPoint } from './inputDispatch';

const CLICK_ELEMENT_VIA_JS_SRC = clickElementViaJS.toString();
const GET_CLICK_COORDS_FROM_NODE_SRC = getClickCoordsFromNode.toString();

/** 在页面指定坐标显示点击可视化指示器（非关键，静默失败）。 */
async function emitClickIndicator(
  tabId: number,
  x: number,
  y: number,
  mode: 'js' | 'cdp',
): Promise<void> {
  try {
    await runPageScript(tabId, () =>
      chrome.scripting.executeScript({
        target: { tabId },
        func: showClickIndicator,
        args: [x, y, mode],
      }),
    );
  } catch {
    // Non-critical — skip silently if injection fails (e.g. chrome:// pages)
  }
}

// ─── page_click ───────────────────────────────────────────────────────────────

type PageClickResult = PageClickResultData;

export async function handlePageClick(
  data: PageClickParams,
  getActiveTabId: () => number | null,
): Promise<PageClickResult> {
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }

  const target = checkPageActionPrecondition(() => validateClickTarget(data));
  if (target === 'selector') {
    checkPageActionPrecondition(() => validatePageElementSelector(data.selector, 'page_click'));
  }
  const frame = await resolveClickFrame(tabId, data.frameId);
  const requestedMode = data.clickMode ?? 'auto';
  const mouseOptions = checkPageActionPrecondition(() =>
    resolvePageClickMouseOptions({
      button: data.button,
      clickCount: data.clickCount,
      clickMode: requestedMode,
    }),
  );
  const [visibilityState, touchEmulationEnabled] =
    requestedMode === 'auto' || requestedMode === 'touch'
      ? await Promise.all([
          evalInPage<DocumentVisibilityState>(tabId, 'document.visibilityState'),
          prefersTouchInput(tabId),
        ])
      : [undefined, false];
  if (requestedMode === 'touch' && visibilityState === 'hidden') {
    throw new PageActionPreconditionError(PAGE_CLICK_HIDDEN_TOUCH_ERROR);
  }
  const policy = resolvePageClickDispatchPolicy(
    requestedMode,
    visibilityState,
    touchEmulationEnabled,
    mouseOptions,
  );
  const effectiveClickMode = policy.clickMode;
  const finalize = (result: PageClickResult): PageClickResult =>
    policy.fallbackReason ? { ...result, fallbackReason: policy.fallbackReason } : result;
  const requestedTarget = describeRequestedClickTarget(data, target);

  let captureFrame = frame;
  if (
    data.captureClipboard === true &&
    !data.frameId &&
    target === 'selector' &&
    typeof data.selector === 'string' &&
    data.selector.startsWith('@e')
  ) {
    const refEntry = resolveRef(tabId, data.selector);
    if (refEntry?.frameId) {
      captureFrame = await resolveClickFrame(tabId, refEntry.frameId).catch(() => frame);
    }
  }

  try {
    return await runWithClipboardCapture({
      enabled: data.captureClipboard === true,
      evaluate: expression => evaluateInClickFrame(tabId, expression, captureFrame),
      run: async () => {
        switch (target) {
          case 'selector': {
            const selector = data.selector as string;
            if (selector.startsWith('@e')) {
              return finalize(
                await clickByRef(
                  tabId,
                  selector,
                  effectiveClickMode,
                  policy.stateAwareControls,
                  frame,
                  mouseOptions,
                ),
              );
            }
            if (effectiveClickMode === 'dom') {
              const dispatchTarget = await clickViaJS(tabId, selector, frame);
              return finalize(
                createPageClickResult({ kind: 'selector', selector }, dispatchTarget),
              );
            }
            const dispatchTarget = await clickViaCDP(
              tabId,
              selector,
              effectiveClickMode,
              policy.stateAwareControls,
              frame,
              mouseOptions,
            );
            return finalize(createPageClickResult({ kind: 'selector', selector }, dispatchTarget));
          }
          case 'text': {
            return finalize(
              await clickByText(
                tabId,
                data.text as string,
                data.role,
                data.exact,
                data.scope,
                effectiveClickMode,
                policy.stateAwareControls,
                frame,
                mouseOptions,
              ),
            );
          }
          case 'point':
            return finalize(
              await clickByPoint(
                tabId,
                data.point as { x: number; y: number },
                effectiveClickMode,
                data.coordinateSpace ?? (frame?.phoneFrame ? 'active-frame' : 'outer-viewport'),
                frame,
                mouseOptions,
              ),
            );
        }
      },
    });
  } catch (error) {
    throw withPageActionDispatchAttempt(error, {
      action: 'page_click',
      requestedTarget,
      requestedMode,
      effectiveMode: effectiveClickMode,
      ...(visibilityState ? { visibilityState } : {}),
      ...(policy.fallbackReason ? { fallbackReason: policy.fallbackReason } : {}),
    });
  }
}

/**
 * page_click 接受 selector / text / point 三选一定位。
 * 这里只校验选择器存在且只有一种；具体内容（如 selector 非空字符串）由对应分支再校验。
 */
function validateClickTarget(data: PageClickParams): 'selector' | 'text' | 'point' {
  const hasSelector = typeof data.selector === 'string' && data.selector.length > 0;
  const hasText = typeof data.text === 'string' && data.text.length > 0;
  const hasPoint =
    !!data.point &&
    Number.isFinite(data.point.x) &&
    Number.isFinite(data.point.y) &&
    data.point.x >= 0 &&
    data.point.y >= 0;

  const provided = [hasSelector && 'selector', hasText && 'text', hasPoint && 'point'].filter(
    Boolean,
  ) as string[];

  if (data.clickMode !== undefined && !['auto', 'dom', 'mouse', 'touch'].includes(data.clickMode)) {
    throw new Error('page_click: "clickMode" must be one of auto, dom, mouse, touch');
  }
  if (data.captureClipboard !== undefined && typeof data.captureClipboard !== 'boolean') {
    throw new Error('page_click: "captureClipboard" must be a boolean');
  }
  if (data.scope !== undefined && !hasText) {
    throw new Error('page_click: "scope" is only supported with the "text" target');
  }
  if (
    data.coordinateSpace !== undefined &&
    !['outer-viewport', 'active-frame'].includes(data.coordinateSpace)
  ) {
    throw new Error('page_click: "coordinateSpace" must be one of outer-viewport, active-frame');
  }
  if (data.coordinateSpace !== undefined && !hasPoint) {
    throw new Error('page_click: "coordinateSpace" is only supported with the "point" target');
  }
  if (data.scope !== undefined) {
    validatePageElementSelector(data.scope, 'page_click scope');
  }

  if (provided.length === 1) {
    return provided[0] as 'selector' | 'text' | 'point';
  }

  if (provided.length === 0) {
    throw new Error(
      'page_click: provide exactly one of "selector", "text", or "point". ' +
        'Tip: if you just ran page_snapshot, pass its "@eN" ref as "selector". ' +
        'For text matching, pass "text" (and optionally "role"/"exact" to disambiguate). ' +
        'For coordinate clicks, pass "point": { x, y } in viewport pixels.',
    );
  }

  throw new Error(
    `page_click: provide exactly one of "selector", "text", or "point" — got ${provided.length} (${provided.join(', ')}).`,
  );
}

function describeRequestedClickTarget(
  data: PageClickParams,
  target: 'selector' | 'text' | 'point',
): PageClickRequestedTarget {
  if (target === 'selector') {
    const selector = data.selector as string;
    return { kind: selector.startsWith('@e') ? 'ref' : 'selector', selector };
  }
  if (target === 'text') {
    return {
      kind: 'text',
      name: data.text,
      ...(data.role ? { role: data.role } : {}),
      ...(data.scope ? { scope: data.scope } : {}),
    };
  }
  return { kind: 'point', point: data.point };
}

async function clickByRef(
  tabId: number,
  ref: string,
  clickMode: Exclude<PageClickMode, 'auto'>,
  stateAwareControls: boolean,
  requestedFrame?: ResolvedClickFrame,
  mouseOptions?: PageClickMouseOptions,
): Promise<PageClickResult> {
  const refEntry = resolveRef(tabId, ref);
  if (refEntry === undefined) {
    throw new PageActionPreconditionError(
      `Ref ${ref} not found. Run page_snapshot first to get fresh refs.`,
    );
  }

  if (requestedFrame?.phoneFrame && !refEntry.frameId) {
    throw new PageActionPreconditionError(
      `Ref ${ref} is outside the active preview page. Run page_snapshot again.`,
    );
  }

  const refFrame =
    refEntry.frameId && refEntry.frameId !== requestedFrame?.frameId
      ? await resolveClickFrame(tabId, refEntry.frameId)
      : requestedFrame;
  if (requestedFrame && refEntry.frameId && requestedFrame.frameId !== refEntry.frameId) {
    throw new PageActionPreconditionError(
      `page_click: ref ${ref} belongs to frame ${refEntry.frameId}, not ${requestedFrame.frameId}.`,
    );
  }

  try {
    if (clickMode === 'dom' || (stateAwareControls && /^(checkbox|radio)$/i.test(refEntry.role))) {
      const dispatchTarget = await clickByRefViaJS(
        tabId,
        ref,
        refEntry.backendNodeId,
        undefined,
        refFrame,
        refEntry.name,
      );
      return createPageClickResult(
        { kind: 'ref', selector: ref, role: refEntry.role, name: refEntry.name },
        dispatchTarget,
      );
    }
    const dispatchTarget = await clickAtBackendNode(
      tabId,
      refEntry.backendNodeId,
      clickMode,
      undefined,
      refFrame,
      refEntry.name,
      stateAwareControls,
      mouseOptions,
    );
    return createPageClickResult(
      { kind: 'ref', selector: ref, role: refEntry.role, name: refEntry.name },
      dispatchTarget,
    );
  } catch (error) {
    deleteRef(tabId, ref);
    throw error;
  }
}

function checkClickGeometry({ error, clippedInHiddenPage }: PageClickGeometryFailure): void {
  if (!error) return;
  const hint = clippedInHiddenPage
    ? ' The page is hidden. For an HTTP(S) page with Do not disturb enabled, call tab_open in the same session ' +
      'for the current URL with reuse "require" and active true. ' +
      'If activation.mode is background and activation.visibilityState is visible, re-observe the target before retrying.'
    : '';
  throw new PageActionPreconditionError(error + hint);
}

/** 通过 Runtime.callFunctionOn 调用 `el.click()`，用于显式 JS 点击和原生选择控件。 */
async function clickByRefViaJS(
  tabId: number,
  ref: string,
  backendNodeId: number,
  attachedTarget?: chrome.debugger.Debuggee,
  frame?: ResolvedClickFrame,
  expectedText?: string,
): Promise<ClickDispatchResult> {
  const debugTarget = attachedTarget ?? frameDebuggee(tabId, frame);
  const debuggerLease = attachedTarget
    ? undefined
    : await acquireDebuggerLease(tabId, { consumer: 'page-click' });
  try {
    const resolveResult = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId,
    })) as { object: { objectId: string } };

    const clickResult = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId: resolveResult.object.objectId,
      functionDeclaration: CLICK_ELEMENT_VIA_JS_SRC,
      arguments: [{ value: expectedText }],
      returnByValue: true,
    })) as {
      result: {
        value: ReturnType<typeof clickElementViaJS>;
      };
    };

    if (clickResult.result.value === null) {
      throw new PageActionPreconditionError(`Cannot resolve clickable element for ref ${ref}`);
    }
    if (!clickResult.result.value) {
      throw new Error('page_click evaluation returned no result');
    }
    checkClickGeometry(clickResult.result.value);

    const { tag, text, cx, cy, strategy, distance, controlState, selectionState, sourceTarget } =
      clickResult.result.value;
    emitClickIndicator(tabId, cx, cy, 'js').catch(() => {});
    return {
      clicked: true,
      tag,
      text,
      strategy,
      distance,
      sourceTarget,
      dispatchMode: 'dom',
      ...(frame
        ? { frame: { frameId: frame.frameId, frameUrl: frame.url, context: frame.context } }
        : {}),
      ...(controlState ? { controlState } : {}),
      ...(selectionState ? { selectionState } : {}),
    };
  } finally {
    await debuggerLease?.release();
  }
}

async function clickViaJS(
  tabId: number,
  selector: string,
  frame?: ResolvedClickFrame,
): Promise<ClickDispatchResult> {
  const expression = buildSelectorJsClickExpression(selector);
  const value = await evaluateInClickFrame<
    ClickDispatchResult & PageClickGeometryFailure & { cx: number; cy: number }
  >(tabId, expression, frame);
  if (!value) throw new Error('page_click evaluation returned no result');
  checkClickGeometry(value);
  emitClickIndicator(tabId, value.cx, value.cy, 'js').catch(() => {});
  return {
    ...value,
    dispatchMode: 'dom',
    ...(frame
      ? { frame: { frameId: frame.frameId, frameUrl: frame.url, context: frame.context } }
      : {}),
  };
}

function buildSelectorJsClickExpression(selector: string): string {
  return `(${clickElementBySelector.toString()})(${JSON.stringify(selector)}, ${JSON.stringify(INVALID_NATIVE_SELECTOR_HINT)})`;
}

/**
 * Click via trusted CDP input events.
 *
 * The adaptive path routes hidden pages to the DOM fallback. Explicit mouse/touch
 * modes still reach this function and use bounded Input commands.
 */
async function clickViaCDP(
  tabId: number,
  selector: string,
  pointerType: PageClickPointerType,
  useStateAwareControlPath: boolean,
  frame?: ResolvedClickFrame,
  mouseOptions?: PageClickMouseOptions,
): Promise<ClickDispatchResult> {
  // Coordinate resolution and trusted input dispatch share one debugger lease.
  const debugTarget = frameDebuggee(tabId, frame);
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-click' });
  try {
    const contextId = frame
      ? await getFrameExecutionContextId(debugTarget, frame.frameId)
      : undefined;
    const expression = `(${getClickCoordsFromSelector.toString()})(${JSON.stringify(selector)}, ${JSON.stringify(INVALID_NATIVE_SELECTOR_HINT)})`;

    const result = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
      ...(contextId !== undefined ? { contextId } : {}),
    })) as { result: { value: ElementClickCoords & PageClickGeometryFailure } };

    const coord = result.result?.value;
    if (!coord) {
      throw new Error(`page_click: evaluation returned no result for selector "${selector}".`);
    }
    checkClickGeometry(coord);

    if (useStateAwareControlPath && isStateAwareClickTarget(coord)) {
      const clickResult = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
        expression: buildSelectorJsClickExpression(selector),
        returnByValue: true,
        ...(contextId !== undefined ? { contextId } : {}),
      })) as {
        result?: {
          value?: ClickDispatchResult & PageClickGeometryFailure & { cx: number; cy: number };
        };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (clickResult.exceptionDetails) {
        throw new Error(
          clickResult.exceptionDetails.exception?.description ??
            clickResult.exceptionDetails.text ??
            'page_click evaluation failed',
        );
      }
      const value = clickResult.result?.value;
      if (!value) {
        throw new Error(`page_click: evaluation returned no result for selector "${selector}".`);
      }
      checkClickGeometry(value);
      emitClickIndicator(tabId, value.cx, value.cy, 'js').catch(() => {});
      return {
        ...value,
        dispatchMode: 'dom',
        ...(frame
          ? { frame: { frameId: frame.frameId, frameUrl: frame.url, context: frame.context } }
          : {}),
      };
    }

    const enriched = await enrichFrameDispatchTarget(
      tabId,
      {
        clicked: true,
        tag: coord.tag,
        text: coord.text,
        sourceTarget: coord.sourceTarget,
        strategy: coord.strategy,
        distance: coord.distance,
        actionableAncestorCandidates: coord.actionableAncestorCandidates,
        dispatchMode: 'trusted-input',
        pointerType,
      },
      frame,
      { x: coord.x, y: coord.y },
    );
    try {
      await dispatchClickAtPoint(
        { tabId },
        enriched.outerPoint.x,
        enriched.outerPoint.y,
        pointerType,
        mouseOptions,
      );
    } catch (error) {
      throw withPageActionDispatchAttempt(
        error,
        describePageClickDispatchAttempt(enriched.dispatchTarget),
      );
    }
    emitClickIndicator(tabId, enriched.outerPoint.x, enriched.outerPoint.y, 'cdp').catch(() => {});
    return enriched.dispatchTarget;
  } finally {
    await debuggerLease.release();
  }
}

/** 统一的"按 backendNodeId 派发真实点击事件"路径——给 @ref 和 text 分支共用。 */
async function clickAtBackendNode(
  tabId: number,
  backendNodeId: number,
  pointerType: PageClickPointerType,
  attachedTarget?: chrome.debugger.Debuggee,
  frame?: ResolvedClickFrame,
  expectedText?: string,
  useStateAwareControlPath = false,
  mouseOptions?: PageClickMouseOptions,
): Promise<ClickDispatchResult> {
  const debugTarget = attachedTarget ?? frameDebuggee(tabId, frame);
  const debuggerLease = attachedTarget
    ? undefined
    : await acquireDebuggerLease(tabId, { consumer: 'page-click' });
  try {
    const resolveResult = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId,
    })) as { object: { objectId: string } };

    const coordResult = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId: resolveResult.object.objectId,
      functionDeclaration: GET_CLICK_COORDS_FROM_NODE_SRC,
      arguments: [{ value: expectedText }],
      returnByValue: true,
    })) as {
      result: {
        value: ReturnType<typeof getClickCoordsFromNode>;
      };
    };

    if (coordResult.result.value === null) {
      throw new PageActionPreconditionError(
        `Cannot resolve clickable element for backendNodeId ${backendNodeId}`,
      );
    }
    if (!coordResult.result.value) {
      throw new Error('page_click coordinate evaluation returned no result');
    }
    checkClickGeometry(coordResult.result.value);

    if (useStateAwareControlPath && isStateAwareClickTarget(coordResult.result.value)) {
      return await clickByRefViaJS(
        tabId,
        '@target',
        backendNodeId,
        debugTarget,
        frame,
        expectedText,
      );
    }

    const { x, y, tag, text, strategy, distance, sourceTarget, actionableAncestorCandidates } =
      coordResult.result.value;
    const enriched = await enrichFrameDispatchTarget(
      tabId,
      {
        clicked: true,
        tag,
        text,
        sourceTarget,
        strategy,
        distance,
        actionableAncestorCandidates,
        dispatchMode: 'trusted-input',
        pointerType,
      },
      frame,
      { x, y },
    );
    try {
      await dispatchClickAtPoint(
        { tabId },
        enriched.outerPoint.x,
        enriched.outerPoint.y,
        pointerType,
        mouseOptions,
      );
    } catch (error) {
      throw withPageActionDispatchAttempt(
        error,
        describePageClickDispatchAttempt(enriched.dispatchTarget),
      );
    }
    emitClickIndicator(tabId, enriched.outerPoint.x, enriched.outerPoint.y, 'cdp').catch(() => {});
    return enriched.dispatchTarget;
  } finally {
    await debuggerLease?.release();
  }
}

async function clickByPoint(
  tabId: number,
  point: { x: number; y: number },
  clickMode: Exclude<PageClickMode, 'auto'>,
  coordinateSpace: 'outer-viewport' | 'active-frame',
  frame?: ResolvedClickFrame,
  mouseOptions?: PageClickMouseOptions,
): Promise<PageClickResult> {
  if (coordinateSpace === 'active-frame' && !frame) {
    coordinateSpace = 'outer-viewport';
  }
  const targetFrame = coordinateSpace === 'active-frame' || frame?.phoneFrame ? frame : undefined;
  const originalPoint = point;
  if (frame?.phoneFrame && coordinateSpace === 'outer-viewport') {
    const transform = await getFrameViewportTransform(tabId, frame.frameId);
    point = {
      x: (point.x - transform.offset.x) / transform.scale.x,
      y: (point.y - transform.offset.y) / transform.scale.y,
    };
  }
  if (clickMode === 'dom') {
    const expression = `(() => {
      const element = document.elementFromPoint(${JSON.stringify(point.x)}, ${JSON.stringify(point.y)});
      if (!element) return null;
      return (${CLICK_ELEMENT_VIA_JS_SRC}).call(element);
    })()`;
    const value = await evaluateInClickFrame<
      | (ClickDispatchResult &
          PageClickGeometryFailure & {
            cx: number;
            cy: number;
          })
      | null
    >(tabId, expression, targetFrame);
    if (value === null) {
      throw new PageActionPreconditionError(
        `page_click: no element found at point (${point.x}, ${point.y}) in the current viewport.`,
      );
    }
    if (!value) throw new Error('page_click evaluation returned no result');
    checkClickGeometry(value);
    emitClickIndicator(tabId, value.cx, value.cy, 'js').catch(() => {});
    const enriched = await enrichFrameDispatchTarget(
      tabId,
      { ...value, dispatchMode: 'dom' },
      targetFrame,
      point,
    );
    return createPageClickResult({ kind: 'point', point: originalPoint }, enriched.dispatchTarget);
  }

  const debugTarget = { tabId };
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-click' });
  try {
    const enriched = await enrichFrameDispatchTarget(
      tabId,
      {
        clicked: true,
        tag: '',
        text: '',
        dispatchMode: 'trusted-input',
        pointerType: clickMode,
      },
      targetFrame,
      point,
    );
    try {
      await dispatchClickAtPoint(
        debugTarget,
        enriched.outerPoint.x,
        enriched.outerPoint.y,
        clickMode,
        mouseOptions,
      );
    } catch (error) {
      throw withPageActionDispatchAttempt(
        error,
        describePageClickDispatchAttempt(enriched.dispatchTarget),
      );
    }
    return createPageClickResult({ kind: 'point', point: originalPoint }, enriched.dispatchTarget);
  } finally {
    await debuggerLease.release();
  }
}

async function clickByText(
  tabId: number,
  text: string,
  role: string | undefined,
  exact: boolean | undefined,
  scope: string | undefined,
  clickMode: Exclude<PageClickMode, 'auto'>,
  stateAwareControls: boolean,
  frame?: ResolvedClickFrame,
  mouseOptions?: PageClickMouseOptions,
): Promise<PageClickResult> {
  const debugTarget = frameDebuggee(tabId, frame);
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-click' });
  try {
    const scopeBackendNodeId = scope
      ? await resolveScopeBackendNodeId(tabId, debugTarget, scope, frame)
      : undefined;
    const axResult = (await sendPageCommand(
      debugTarget,
      scopeBackendNodeId === undefined
        ? 'Accessibility.getFullAXTree'
        : 'Accessibility.queryAXTree',
      scopeBackendNodeId === undefined
        ? frame
          ? { frameId: frame.frameId }
          : {}
        : { backendNodeId: scopeBackendNodeId },
    )) as { nodes: AXTextMatchNode[] };

    const { hits } = matchAXNodesByText(axResult.nodes, { text, role, exact });

    if (hits.length === 0) {
      const exactSuffix = exact === false ? ' (substring match)' : '';
      const roleSuffix = role ? ` with role "${role}"` : '';
      throw new PageActionPreconditionError(
        `page_click: text "${text}"${roleSuffix}${exactSuffix}${scope ? ` in scope "${scope}"` : ''} not found. ` +
          `Run page_snapshot to inspect the page, or try exact: false for substring matching.`,
      );
    }

    if (hits.length > 1) {
      const candidates = formatAXTextMatchCandidates(hits);
      throw new PageActionPreconditionError(
        `page_click: text "${text}"${scope ? ` in scope "${scope}"` : ''} matched ${hits.length} elements. ` +
          `Refine with "role" or "exact: true", or run page_snapshot and use an "@eN" ref:\n${candidates}`,
      );
    }

    const hit = hits[0];
    const backendNodeId = hit.backendNodeId;
    const dispatchTarget: PageClickDispatchTarget =
      clickMode === 'dom' || (stateAwareControls && /^(checkbox|radio)$/i.test(hit.role))
        ? await clickByRefViaJS(tabId, '@text', backendNodeId, debugTarget, frame, hit.name)
        : await clickAtBackendNode(
            tabId,
            backendNodeId,
            clickMode,
            debugTarget,
            frame,
            hit.name,
            stateAwareControls,
            mouseOptions,
          );
    return createPageClickResult(
      {
        kind: 'text',
        name: hit.name,
        role: hit.role || undefined,
        ...(scope ? { scope } : {}),
      },
      dispatchTarget,
    );
  } finally {
    await debuggerLease.release();
  }
}

async function resolveScopeBackendNodeId(
  tabId: number,
  debugTarget: chrome.debugger.Debuggee,
  scope: string,
  frame?: ResolvedClickFrame,
): Promise<number> {
  checkPageActionPrecondition(() => validatePageElementSelector(scope, 'page_click scope'));
  if (scope.startsWith('@e')) {
    const entry = resolveRef(tabId, scope);
    if (!entry)
      throw new PageActionPreconditionError(
        `Ref ${scope} not found. Run page_snapshot first to get fresh refs.`,
      );
    if (frame && (entry.frameId || frame.phoneFrame) && frame.frameId !== entry.frameId) {
      throw new PageActionPreconditionError(
        `page_click: scope ${scope} belongs to frame ${entry.frameId}, not ${frame.frameId}.`,
      );
    }
    return entry.backendNodeId;
  }

  const contextId = frame
    ? await getFrameExecutionContextId(frameDebuggee(tabId, frame), frame.frameId)
    : undefined;
  const evaluated = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
    expression: `document.querySelector(${JSON.stringify(scope)})`,
    returnByValue: false,
    ...(contextId !== undefined ? { contextId } : {}),
  })) as {
    result?: { objectId?: string; subtype?: string };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  };
  if (evaluated.exceptionDetails) {
    const message =
      evaluated.exceptionDetails.exception?.description ??
      evaluated.exceptionDetails.text ??
      'invalid selector';
    throw new PageActionPreconditionError(`page_click: invalid scope "${scope}": ${message}`);
  }
  const objectId = evaluated.result?.objectId;
  if (!objectId || evaluated.result?.subtype === 'null') {
    throw new PageActionPreconditionError(`page_click: scope not found: ${scope}`);
  }
  try {
    const described = (await sendPageCommand(debugTarget, 'DOM.describeNode', {
      objectId,
    })) as { node?: { backendNodeId?: number } };
    const backendNodeId = described.node?.backendNodeId;
    if (backendNodeId === undefined) {
      throw new PageActionPreconditionError(`page_click: cannot resolve scope: ${scope}`);
    }
    return backendNodeId;
  } finally {
    await sendPageCommand(debugTarget, 'Runtime.releaseObject', { objectId }).catch(() => {});
  }
}

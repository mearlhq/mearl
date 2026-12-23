import { sendPageCommand } from '../pageDialogs';
import {
  typeIntoElement,
  PageActionPreconditionError,
  checkPageActionPrecondition,
  type PageHoverParams,
  type PageScrollParams,
  type PageTypeParams,
  buildPageScrollExpression,
  FOCUS_ELEMENT_FOR_KEYBOARD_TYPE_SOURCE,
  PAGE_PRESS_KEY_DESCRIPTORS,
  resolvePageScrollInput,
  resolvePageTypeInput,
  SCROLL_ELEMENT_IN_PAGE_SOURCE,
  unwrapPageScrollResult,
  validatePageElementSelector,
  INVALID_NATIVE_SELECTOR_HINT,
  type FocusKeyboardTypeResult,
  type PageScrollExecutionResult,
  type PageScrollResult,
} from '@mearl/browser-core';
import { acquireDebuggerLease } from '../debuggerSessionManager';
import {
  getContainerTopFrame,
  getFrameViewportTransform,
  frameDebuggee,
} from '../utils/containerFrameTarget';
import { deleteRef, resolveRef } from './pageRefs';
import {
  evalInActivePage,
  resolvePageRefFrame,
  evaluateInClickFrame,
  projectFramePoint,
} from './interactionFrame';
import { dispatchKeyDescriptor, dispatchKeyboardText } from './inputDispatch';

const TYPE_INTO_ELEMENT_SRC = typeIntoElement.toString();

// ─── page_type ────────────────────────────────────────────────────────────────

export async function handlePageType(
  data: PageTypeParams,
  getActiveTabId: () => number | null,
): Promise<{ typed: boolean; tag: string; dispatchMode?: 'trusted-input' }> {
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }
  const input = checkPageActionPrecondition(() => resolvePageTypeInput(data));
  const { selector, text, clearFirst, effectiveMode } = input;

  if (effectiveMode === 'keyboard') {
    return typeViaKeyboard(tabId, selector, text, clearFirst);
  }

  // DOM mode requires selector (guaranteed by resolvePageTypeInput).
  const targetSelector = selector!;

  // @ref selector — use CDP to resolve and type
  if (targetSelector.startsWith('@e')) {
    return typeByRef(tabId, targetSelector, text, clearFirst);
  }

  const expression = `(() => {
    const sel = ${JSON.stringify(targetSelector)};
    let el;
    try { el = document.querySelector(sel); }
    catch (e) { return { typed: false, tag: '', error: 'Invalid CSS selector "' + sel + '": ' + e.message + '. ' + ${JSON.stringify(INVALID_NATIVE_SELECTOR_HINT)} }; }
    if (!el) return { typed: false, tag: '', error: 'Element not found: ' + sel };
    const fn = (${TYPE_INTO_ELEMENT_SRC});
    return fn(el, ${JSON.stringify(text)}, ${JSON.stringify(clearFirst)});
  })()`;

  const value = await evalInActivePage<{ typed: boolean; tag: string; error?: string }>(
    tabId,
    expression,
  );
  if (value.error) throw new PageActionPreconditionError(value.error);
  return value;
}

async function typeViaKeyboard(
  tabId: number,
  selector: string | undefined,
  text: string,
  clearFirst: boolean,
): Promise<{ typed: true; tag: string; dispatchMode: 'trusted-input' }> {
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-type' });
  try {
    let tag = '';
    let hasSelection = false;
    if (selector) {
      if (selector.startsWith('@e')) {
        const refEntry = resolveRef(tabId, selector);
        if (refEntry === undefined) {
          throw new PageActionPreconditionError(
            `Ref ${selector} not found. Run page_snapshot first to get fresh refs.`,
          );
        }
        try {
          const debugTarget = frameDebuggee(
            tabId,
            await resolvePageRefFrame(tabId, selector, refEntry),
          );
          const resolveResult = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
            backendNodeId: refEntry.backendNodeId,
          })) as { object: { objectId: string } };
          const result = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
            objectId: resolveResult.object.objectId,
            functionDeclaration: `function(shouldClear) {
              return (${FOCUS_ELEMENT_FOR_KEYBOARD_TYPE_SOURCE})(this, shouldClear);
            }`,
            arguments: [{ value: clearFirst }],
            returnByValue: true,
          })) as { result?: { value?: FocusKeyboardTypeResult } };
          const value = result.result?.value;
          if (!value) throw new Error('page_type focus evaluation returned no result');
          if (value.error) throw new PageActionPreconditionError(value.error);
          tag = value.tag;
          hasSelection = value.hasSelection;
        } catch (error) {
          deleteRef(tabId, selector);
          throw error;
        }
      } else {
        const focused = await evalInActivePage<FocusKeyboardTypeResult>(
          tabId,
          `(() => {
            const sel = ${JSON.stringify(selector)};
            let el;
            try { el = document.querySelector(sel); }
            catch (e) { return { tag: '', hasSelection: false, error: 'Invalid CSS selector "' + sel + '": ' + e.message + '. ' + ${JSON.stringify(INVALID_NATIVE_SELECTOR_HINT)} }; }
            if (!el) return { tag: '', hasSelection: false, error: 'Element not found: ' + sel };
            return (${FOCUS_ELEMENT_FOR_KEYBOARD_TYPE_SOURCE})(el, ${JSON.stringify(clearFirst)});
          })()`,
        );
        if (focused.error) throw new PageActionPreconditionError(focused.error);
        tag = focused.tag;
        hasSelection = focused.hasSelection;
      }

      if (clearFirst && hasSelection) {
        await dispatchKeyDescriptor({ tabId }, PAGE_PRESS_KEY_DESCRIPTORS.Backspace, 0);
      }
    } else {
      const container = await getContainerTopFrame(tabId);
      if (container?.phoneFrame) {
        const focused = await evaluateInClickFrame<boolean>(
          tabId,
          'document.hasFocus() || (window.focus(), document.hasFocus())',
          container,
        );
        if (!focused) {
          throw new PageActionPreconditionError(
            'Focus the device preview page before sending keyboard input.',
          );
        }
      }
    }

    await dispatchKeyboardText({ tabId }, text);
    return { typed: true, tag, dispatchMode: 'trusted-input' };
  } finally {
    await debuggerLease.release();
  }
}

async function typeByRef(
  tabId: number,
  ref: string,
  text: string,
  clearFirst: boolean,
): Promise<{ typed: boolean; tag: string }> {
  const refEntry = resolveRef(tabId, ref);
  if (refEntry === undefined) {
    throw new PageActionPreconditionError(
      `Ref ${ref} not found. Run page_snapshot first to get fresh refs.`,
    );
  }

  const debugTarget = frameDebuggee(tabId, await resolvePageRefFrame(tabId, ref, refEntry));
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-type' });
  try {
    // Resolve backendNodeId to a RemoteObject (works across frames)
    const resolveResult = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId: refEntry.backendNodeId,
    })) as { object: { objectId: string } };

    const objectId = resolveResult.object.objectId;

    // 复用 typeIntoElement，把 this（DOM 元素）作为第一个参数传入。
    const result = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: `function(inputValue, shouldClear) {
          const element = this.nodeType === 1 ? this : this.parentElement;
          return (${TYPE_INTO_ELEMENT_SRC})(element, inputValue, shouldClear);
        }`,
      arguments: [{ value: text }, { value: clearFirst }],
      returnByValue: true,
    })) as {
      result?: { value?: { typed: boolean; tag: string; error?: string } };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };

    const value = result.result?.value;
    if (!value) {
      throw new Error(
        result.exceptionDetails?.exception?.description ??
          result.exceptionDetails?.text ??
          'page_type evaluation returned no result',
      );
    }
    if (value.error) throw new PageActionPreconditionError(value.error);
    return value;
  } catch (error) {
    deleteRef(tabId, ref);
    throw error;
  } finally {
    await debuggerLease.release();
  }
}

// ─── page_scroll ──────────────────────────────────────────────────────────────

export async function handlePageScroll(
  data: PageScrollParams,
  getActiveTabId: () => number | null,
): Promise<PageScrollResult> {
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }

  const input = checkPageActionPrecondition(() => resolvePageScrollInput(data));
  if (input.selector?.startsWith('@e')) {
    return scrollByRef(
      tabId,
      input.selector,
      input.direction,
      input.distance,
      input.containerPolicy,
    );
  }

  const value = await evalInActivePage<PageScrollExecutionResult>(
    tabId,
    buildPageScrollExpression(input),
  );
  return unwrapPageScrollResult(value, 'page_scroll evaluation returned no value');
}

async function scrollByRef(
  tabId: number,
  ref: string,
  direction: 'up' | 'down' | 'top' | 'bottom',
  distance: number,
  containerPolicy: 'self' | 'nearest',
): Promise<PageScrollResult> {
  const refEntry = resolveRef(tabId, ref);
  if (refEntry === undefined) {
    throw new PageActionPreconditionError(
      `Ref ${ref} not found. Run page_snapshot first to get fresh refs.`,
    );
  }

  const debugTarget = frameDebuggee(tabId, await resolvePageRefFrame(tabId, ref, refEntry));
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-scroll' });
  try {
    const resolveResult = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId: refEntry.backendNodeId,
    })) as { object: { objectId: string } };

    const result = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId: resolveResult.object.objectId,
      functionDeclaration: SCROLL_ELEMENT_IN_PAGE_SOURCE,
      arguments: [
        { value: direction },
        { value: distance },
        { value: ref },
        { value: containerPolicy },
      ],
      returnByValue: true,
    })) as {
      result: { value?: PageScrollExecutionResult };
    };

    return unwrapPageScrollResult(
      result.result.value,
      `Cannot resolve scroll container for ref ${ref}`,
    );
  } catch (error) {
    deleteRef(tabId, ref);
    throw error;
  } finally {
    await debuggerLease.release();
  }
}

// ─── page_hover ────────────────────────────────────────────────────────────────

export async function handlePageHover(
  data: PageHoverParams,
  getActiveTabId: () => number | null,
): Promise<{ hovered: boolean; tag: string; text: string }> {
  const { selector } = data;
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }
  checkPageActionPrecondition(() => validatePageElementSelector(selector, 'page_hover'));

  // @ref selector — resolve to element coordinates and dispatch hover event
  if (selector.startsWith('@e')) {
    return hoverByRef(tabId, selector);
  }

  return hoverBySelector(tabId, selector);
}

async function hoverByRef(
  tabId: number,
  ref: string,
): Promise<{ hovered: boolean; tag: string; text: string }> {
  const refEntry = resolveRef(tabId, ref);
  if (refEntry === undefined) {
    throw new PageActionPreconditionError(
      `Ref ${ref} not found. Run page_snapshot first to get fresh refs.`,
    );
  }

  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-hover' });
  try {
    const frame = await resolvePageRefFrame(tabId, ref, refEntry);
    const debugTarget = frameDebuggee(tabId, frame);
    // Resolve backendNodeId to a RemoteObject.
    // CDP DOM.resolveNode with backendNodeId works across frames automatically.
    const resolveResult = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId: refEntry.backendNodeId,
    })) as { object: { objectId: string } };

    const objectId = resolveResult.object.objectId;

    // Get element coordinates and info via JS
    const coordResult = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: `function() {
          var el = this.nodeType === 3 ? this.parentElement : this;
          if (!el) return null;
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          const rect = el.getBoundingClientRect();
          return {
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2,
            tag: el.tagName ? el.tagName.toLowerCase() : '',
            text: (el.textContent || '').trim().slice(0, 100),
          };
        }`,
      returnByValue: true,
    })) as { result: { value: { x: number; y: number; tag: string; text: string } | null } };

    if (coordResult.result.value === null) {
      throw new PageActionPreconditionError(`Cannot resolve element for ref ${ref}`);
    }
    if (!coordResult.result.value) {
      throw new Error('page_hover coordinate evaluation returned no result');
    }

    const { x, y, tag, text } = coordResult.result.value;
    const point = frame?.phoneFrame
      ? await projectFramePoint(
          tabId,
          await getFrameViewportTransform(tabId, frame.frameId),
          { x, y },
          true,
        )
      : { x, y };

    // Dispatch mouseMoved event via CDP to trigger hover effects
    await sendPageCommand({ tabId }, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      ...point,
    });

    return { hovered: true, tag, text };
  } catch (error) {
    deleteRef(tabId, ref);
    throw error;
  } finally {
    await debuggerLease.release();
  }
}

async function hoverBySelector(
  tabId: number,
  selector: string,
): Promise<{ hovered: boolean; tag: string; text: string }> {
  const expression = `(() => {
    const sel = ${JSON.stringify(selector)};
    let el;
    try { el = document.querySelector(sel); }
    catch (e) { return { error: 'Invalid CSS selector "' + sel + '": ' + e.message + '. ' + ${JSON.stringify(INVALID_NATIVE_SELECTOR_HINT)} }; }
    if (!el) return { error: 'Element not found: ' + sel };
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const rect = el.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, tag: el.tagName.toLowerCase(), text: (el.textContent || '').trim().slice(0, 100) };
  })()`;

  const container = await getContainerTopFrame(tabId);
  const coord = await evaluateInClickFrame<{
    x: number;
    y: number;
    tag: string;
    text: string;
    error?: string;
  }>(tabId, expression, container);
  if (coord.error) throw new PageActionPreconditionError(coord.error);

  // Dispatch mouseMoved event via CDP to trigger hover effects
  const debugTarget = { tabId };
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-hover' });
  try {
    const point = container?.phoneFrame
      ? await projectFramePoint(
          tabId,
          await getFrameViewportTransform(tabId, container.frameId),
          coord,
          true,
        )
      : { x: coord.x, y: coord.y };
    await sendPageCommand(debugTarget, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      ...point,
    });
  } finally {
    await debuggerLease.release();
  }

  return { hovered: true, tag: coord.tag, text: coord.text };
}

import { sendPageCommand } from '../pageDialogs';
import {
  PageActionPreconditionError,
  checkPageActionPrecondition,
  type PageInspectParams,
  INVALID_NATIVE_SELECTOR_HINT,
  type PageInspectExecutionResult,
  type PageInspectResult,
  buildPageInspectExpression,
  INSPECT_ELEMENTS_IN_PAGE_SOURCE,
  resolvePageInspectInput,
  unwrapPageInspectResult,
} from '@mearl/browser-core';
import { acquireDebuggerLease } from '../debuggerSessionManager';
import { frameDebuggee } from '../utils/containerFrameTarget';
import { deleteRef, resolveRef } from './pageRefs';
import { evalInActivePage, resolvePageRefFrame } from './interactionFrame';

// ─── page_inspect ─────────────────────────────────────────────────────────────

export async function handlePageInspect(
  data: PageInspectParams,
  getActiveTabId: () => number | null,
): Promise<PageInspectResult> {
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }
  const input = checkPageActionPrecondition(() => resolvePageInspectInput(data));
  if (input.selector === '$0') {
    throw new PageActionPreconditionError(
      'page_inspect selector "$0" requires the browser extension and an element selected in DevTools.',
    );
  }
  if (!input.selector?.startsWith('@e')) {
    const value = await evalInActivePage<PageInspectExecutionResult>(
      tabId,
      buildPageInspectExpression(input),
    );
    return unwrapPageInspectResult(value, 'page_inspect evaluation returned no value');
  }

  const ref = input.selector;
  const refEntry = resolveRef(tabId, ref);
  if (!refEntry) {
    throw new PageActionPreconditionError(
      `Ref ${ref} not found. Run page_snapshot first to get fresh refs.`,
    );
  }

  const debugTarget = frameDebuggee(tabId, await resolvePageRefFrame(tabId, ref, refEntry));
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-inspect' });
  try {
    const resolved = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
      backendNodeId: refEntry.backendNodeId,
    })) as { object: { objectId: string } };
    const result = (await sendPageCommand(debugTarget, 'Runtime.callFunctionOn', {
      objectId: resolved.object.objectId,
      functionDeclaration: `function(filter, styles, maxResults, invalidSelectorHint, includeOuterHTML) {
        return (${INSPECT_ELEMENTS_IN_PAGE_SOURCE}).call(
          this,
          undefined,
          filter,
          styles,
          maxResults,
          invalidSelectorHint,
          includeOuterHTML
        );
      }`,
      arguments: [
        { value: input.filter },
        { value: input.styles },
        { value: input.maxResults },
        { value: INVALID_NATIVE_SELECTOR_HINT },
        { value: input.includeOuterHTML },
      ],
      returnByValue: true,
    })) as { result: { value?: PageInspectExecutionResult } };
    return unwrapPageInspectResult(result.result.value, `Cannot inspect element for ref ${ref}`);
  } catch (error) {
    deleteRef(tabId, ref);
    throw error;
  } finally {
    await debuggerLease.release();
  }
}

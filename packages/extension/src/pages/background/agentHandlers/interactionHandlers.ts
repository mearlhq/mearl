import { resumeFrozenPage } from '../backgroundPageActivity';
import { sendPageCommand } from '../pageDialogs';
import { resolvePageEvalExpression } from '@mearl/browser-core';
import {
  PageActionPreconditionError,
  getBrowserFileUploadContext,
  setBrowserFileInputFiles,
  checkPageActionPrecondition,
  isPageActionPreconditionError,
  isPageActionDispatchUncertainError,
  DomainPermissionError,
  dispatchPairedPageInputCommands,
  buildPagePressDomExpression,
  resolvePagePressDispatchPolicy,
  resolvePagePressInput,
  unwrapPagePressDomResult,
  type PageEvalParams,
  type PagePressParams,
  type PagePressResultData,
  type PageUploadParams,
  type PageUploadTransfer,
  type PageWaitParams,
  resolvePageWaitInput,
  buildPageWaitExpression,
  readPageWaitEvaluationError,
  validatePageElementSelector,
} from '@mearl/browser-core';
import { uploadStagedFiles, type StagedUploadSource } from './stagedPageUpload';
import { acquireDebuggerLease } from '../debuggerSessionManager';
import { getContainerTopFrame, getFrameTarget, frameDebuggee } from '../utils/containerFrameTarget';
import { deleteRef, resolveRef } from './pageRefs';
import {
  evalInActivePage,
  resolvePageRefFrame,
  getFrameExecutionContextId,
  evaluateInClickFrame,
} from './interactionFrame';
import { sendCdpInputCommand } from './inputDispatch';

export {
  type ExtensionPageObservationCheckpoint,
  resolveObservedTargetFrameId,
  detectExtensionContainerNavigation,
  startExtensionPageObservation,
  finishExtensionPageObservation,
  disposeExtensionPageObservation,
} from './pageObservation';
export { handlePageClick } from './pageClick';
export { handlePageDrag } from './pageDrag';
export { handlePageType, handlePageScroll, handlePageHover } from './pageInput';
export { handlePageInspect } from './pageInspect';

// ─── page_eval ────────────────────────────────────────────────────────────────

export async function handlePageEval(
  data: PageEvalParams,
  getActiveTabId: () => number | null,
): Promise<{ result: any }> {
  const { frameId, awaitPromise = true } = data;
  let expression: string;
  try {
    expression = resolvePageEvalExpression(data);
  } catch (error) {
    throw new PageActionPreconditionError(error instanceof Error ? error.message : String(error));
  }
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }

  // Use CDP Runtime.evaluate to bypass page CSP restrictions
  const debuggerLease = await acquireDebuggerLease(tabId, {
    consumer: 'page-eval',
    domains: ['Runtime'],
  });
  try {
    // If frameId is specified, resolve its execution context.
    // When no frameId is given, auto-resolve to container top layer if present.
    let contextId: number | undefined;
    const container = await getContainerTopFrame(tabId);
    const requestedFrame =
      frameId && container && frameId !== container.frameId
        ? await getFrameTarget(tabId, frameId, container.phoneFrame ? container.frameId : undefined)
        : container;
    if (container?.phoneFrame && frameId && !requestedFrame) {
      throw new PageActionPreconditionError(
        'page_eval: frameId is outside the active preview page.',
      );
    }
    const debugTarget = frameDebuggee(tabId, requestedFrame);
    const effectiveFrameId = frameId ?? container?.frameId;
    if (effectiveFrameId) {
      contextId = await getFrameExecutionContextId(debugTarget, effectiveFrameId);
    }

    const evaluate = async (targetContextId: number | undefined) =>
      (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise,
        userGesture: true,
        ...(targetContextId !== undefined ? { contextId: targetContextId } : {}),
      })) as {
        result: { type: string; value?: any; description?: string };
        exceptionDetails?: { text: string; exception?: { description?: string } };
      };

    let evalResult: Awaited<ReturnType<typeof evaluate>>;
    try {
      evalResult = await evaluate(contextId);
    } catch (error) {
      if (!effectiveFrameId || !/Cannot find context with specified id/i.test(String(error))) {
        throw error;
      }
      contextId = await getFrameExecutionContextId(debugTarget, effectiveFrameId, true);
      evalResult = await evaluate(contextId);
    }

    const typedEvalResult = evalResult as {
      result: { type: string; value?: any; description?: string };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    };

    if (typedEvalResult.exceptionDetails) {
      const errorMessage =
        typedEvalResult.exceptionDetails.exception?.description ||
        typedEvalResult.exceptionDetails.text;
      throw new Error(`Eval failed: ${errorMessage}`);
    }

    return {
      result: typedEvalResult.result.value ?? typedEvalResult.result.description ?? null,
    };
  } finally {
    await debuggerLease.release();
  }
}

// ─── page_press ───────────────────────────────────────────────────────────────

export async function handlePagePress(
  data: PagePressParams,
  getActiveTabId: () => number | null,
): Promise<PagePressResultData> {
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }
  const input = checkPageActionPrecondition(() => resolvePagePressInput(data));
  const visibilityState =
    input.pressMode === 'auto'
      ? await evalInActivePage<DocumentVisibilityState>(tabId, 'document.visibilityState')
      : undefined;
  const policy = resolvePagePressDispatchPolicy(input.pressMode, visibilityState);

  if (policy.dispatchMode === 'dom') {
    const value = await evalInActivePage<ReturnType<typeof unwrapPagePressDomResult>>(
      tabId,
      buildPagePressDomExpression(input),
    );
    const result = unwrapPagePressDomResult(value);
    return {
      ...result,
      key: input.key,
      dispatchMode: 'dom',
      ...(policy.fallbackReason ? { fallbackReason: policy.fallbackReason } : {}),
    };
  }

  const debugTarget = { tabId };
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-press' });
  try {
    const container = await getContainerTopFrame(tabId);
    if (container?.phoneFrame) {
      const focused = await evaluateInClickFrame<boolean>(
        tabId,
        'document.hasFocus() || (window.focus(), document.hasFocus())',
        container,
      );
      if (!focused)
        throw new PageActionPreconditionError(
          'Focus the device preview page before sending keyboard input.',
        );
    }
    const baseParams = {
      key: input.descriptor.key,
      code: input.descriptor.code,
      windowsVirtualKeyCode: input.descriptor.keyCode,
      nativeVirtualKeyCode: input.descriptor.keyCode,
      modifiers: input.modifierFlags,
    };

    await dispatchPairedPageInputCommands(
      () =>
        sendCdpInputCommand(debugTarget, 'Input.dispatchKeyEvent', {
          type: 'keyDown',
          ...baseParams,
          ...(input.descriptor.text ? { text: input.descriptor.text } : {}),
        }),
      () =>
        sendCdpInputCommand(debugTarget, 'Input.dispatchKeyEvent', {
          type: 'keyUp',
          ...baseParams,
        }),
    );

    return { pressed: true, key: input.key, dispatchMode: 'trusted-input' };
  } finally {
    await debuggerLease.release();
  }
}

// ─── page_wait ────────────────────────────────────────────────────────────────

export async function handlePageWait(
  data: PageWaitParams,
  getActiveTabId: () => number | null,
): Promise<{ success: true; waited: true; elapsed: number; mode: string; value?: any }> {
  const options = resolvePageWaitInput(data);
  const tabId = data.tabId ?? getActiveTabId();
  const startedAt = Date.now();

  if (options.mode === 'time') {
    await new Promise(resolve => setTimeout(resolve, options.time));
    return { success: true, waited: true, elapsed: options.time!, mode: options.mode };
  }

  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }

  const expression = buildPageWaitExpression(options);
  while (Date.now() - startedAt < options.timeout) {
    await resumeFrozenPage(tabId);
    const value = await evalInActivePage<unknown>(tabId, expression);
    const evaluationError = readPageWaitEvaluationError(value);
    if (evaluationError) throw new PageActionPreconditionError(evaluationError);
    if (value) {
      return {
        success: true,
        waited: true,
        elapsed: Date.now() - startedAt,
        mode: options.mode,
        value,
      };
    }
    await new Promise(resolve => setTimeout(resolve, options.interval));
  }

  const target =
    options.mode === 'selector'
      ? `selector ${JSON.stringify(options.selector)} did not reach state ${JSON.stringify(options.state)}`
      : options.mode === 'text'
        ? `text ${JSON.stringify(options.text)} was not found`
        : 'condition was not met';
  throw new Error(`page_wait ${target} after ${options.timeout}ms.`);
}

// ─── page_upload ──────────────────────────────────────────────────────────────

export async function handlePageUpload(
  data: PageUploadParams & { stagedUpload?: PageUploadTransfer },
  getActiveTabId: () => number | null,
  source?: StagedUploadSource,
): Promise<{ uploaded: boolean; fileCount: number; tag: string }> {
  const { selector, filePaths, stagedUpload } = data;
  const tabId = data.tabId ?? getActiveTabId();
  if (!tabId) {
    throw new Error('No active tab found. Specify tabId or focus a browser tab.');
  }
  checkPageActionPrecondition(() => validatePageElementSelector(selector, 'page_upload'));
  if (stagedUpload && (!source || filePaths || data.files)) {
    throw new PageActionPreconditionError('Invalid staged page upload request');
  }
  if (
    !stagedUpload &&
    (!Array.isArray(filePaths) ||
      filePaths.length === 0 ||
      filePaths.some(filePath => typeof filePath !== 'string' || filePath.length === 0))
  ) {
    throw new PageActionPreconditionError(
      'Invalid filePaths: must be a non-empty array of file path strings',
    );
  }
  if (!stagedUpload && !(await chrome.extension.isAllowedFileSchemeAccess())) {
    throw new PageActionPreconditionError(
      `page_upload with filePaths requires "Allow access to file URLs" for Mearl at chrome://extensions/?id=${chrome.runtime.id}. Use files to upload without this setting.`,
    );
  }

  const isRef = selector.startsWith('@e');
  const refEntry = isRef ? resolveRef(tabId, selector) : undefined;
  if (isRef && !refEntry) {
    throw new PageActionPreconditionError(
      `Ref ${selector} not found. Run page_snapshot first to get fresh refs.`,
    );
  }
  const frame = refEntry
    ? await resolvePageRefFrame(tabId, selector, refEntry)
    : await getContainerTopFrame(tabId);
  const debugTarget = frameDebuggee(tabId, frame);
  const debuggerLease = await acquireDebuggerLease(tabId, {
    consumer: 'page-upload',
    domains: frame && !refEntry ? ['Runtime'] : [],
  });
  let objectId: string | undefined;

  try {
    const send = (method: string, params: Record<string, unknown>) =>
      sendPageCommand(
        debugTarget,
        method,
        params,
        method === 'DOM.setFileInputFiles' ? () => source?.signal?.throwIfAborted() : undefined,
      );
    const contextId = await getBrowserFileUploadContext(send, frame?.frameId);
    let backendNodeId = refEntry?.backendNodeId;
    if (!refEntry && frame) {
      const evaluated = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
        expression: `document.querySelector(${JSON.stringify(selector)})`,
        contextId,
        returnByValue: false,
      })) as {
        result?: { objectId?: string };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (evaluated.exceptionDetails) {
        throw new PageActionPreconditionError(
          evaluated.exceptionDetails.exception?.description ??
            evaluated.exceptionDetails.text ??
            'Invalid selector',
        );
      }
      objectId = evaluated.result?.objectId;
      if (!objectId) throw new PageActionPreconditionError(`Element not found: ${selector}`);
    } else if (!refEntry) {
      // CSS selector — find the element via DOM.querySelector
      const docResult = (await sendPageCommand(debugTarget, 'DOM.getDocument', {
        depth: 0,
      })) as { root: { nodeId: number } };

      const queryResult = (await sendPageCommand(debugTarget, 'DOM.querySelector', {
        nodeId: docResult.root.nodeId,
        selector,
      })) as { nodeId: number };

      if (!queryResult.nodeId) {
        throw new PageActionPreconditionError(`Element not found: ${selector}`);
      }

      // Get backendNodeId from the DOM nodeId
      const descResult = (await sendPageCommand(debugTarget, 'DOM.describeNode', {
        nodeId: queryResult.nodeId,
      })) as { node: { backendNodeId: number; nodeName: string } };

      backendNodeId = descResult.node.backendNodeId;
    }

    // Get element tag name for response
    if (!objectId) {
      const resolved = (await sendPageCommand(debugTarget, 'DOM.resolveNode', {
        backendNodeId,
        executionContextId: contextId,
      })) as { object: { objectId: string } };
      objectId = resolved.object.objectId;
    }

    if (stagedUpload) {
      await uploadStagedFiles(debugTarget, objectId, stagedUpload, source!);
      return { uploaded: true, fileCount: stagedUpload.files.length, tag: 'input' };
    }

    await setBrowserFileInputFiles(send, contextId, objectId, filePaths!);
    return { uploaded: true, fileCount: filePaths!.length, tag: 'input' };
  } catch (error) {
    if (isRef) deleteRef(tabId, selector);
    if (
      stagedUpload &&
      !(error instanceof DomainPermissionError) &&
      !isPageActionPreconditionError(error) &&
      !isPageActionDispatchUncertainError(error)
    ) {
      throw new PageActionPreconditionError(
        error instanceof Error ? error.message : String(error),
        {
          cause: error,
        },
      );
    }
    throw error;
  } finally {
    if (objectId)
      await sendPageCommand(debugTarget, 'Runtime.releaseObject', { objectId }).catch(() => {});
    await debuggerLease.release();
  }
}

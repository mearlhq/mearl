import { sendPageCommand, runPageScript } from '../pageDialogs';
import {
  installPageObserverInPage,
  disposePageObserverInPage,
  type PageChangeSet,
  type PageNavigationChange,
  type PageObservationCheckpoint,
  type PageObservationWaitOptions,
  resolveNavigationWaitOptions,
  resolvePageObservationWaitOptions,
} from '@mearl/browser-core';
import { acquireDebuggerLease, type DebuggerLease } from '../debuggerSessionManager';
import { getContainerTopFrame, getFrameTarget, frameDebuggee } from '../utils/containerFrameTarget';
import { getFrameExecutionContextId } from './interactionFrame';
import { resolveRef } from './pageRefs';

const PAGE_OBSERVER_GLOBAL = '__MEARL_PAGE_OBSERVER__';
const BACKGROUND_PAGE_OBSERVATION_DEADLINE_MS = 1000;
const PAGE_OBSERVER_CLEANUP_DEADLINE_MS = 1000;

/**
 * Race page-context work against a service-worker-side deadline. The target
 * document can become frozen or be replaced while an action is navigating.
 */
function raceWithDeadline<T>(promise: Promise<T>, deadlineMs: number): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timerId = setTimeout(
        () => reject(new Error('Page observation deadline exceeded')),
        deadlineMs,
      );
    }),
  ]).finally(() => {
    if (timerId !== undefined) clearTimeout(timerId);
  });
}

/** 在目标 tab 页面上下文中执行一段表达式并返回结果。 */
type PageObservationWorld = 'scripting' | 'cdp';

export interface ExtensionPageObservationCheckpoint extends PageObservationCheckpoint {
  world: PageObservationWorld;
  containerFrameId?: string;
  containerSessionId?: string;
  containerUrl?: string;
  targetFrameId?: string;
  targetSessionId?: string;
  startedAt?: number;
}

export function resolveObservedTargetFrameId(tabId: number, actionData: any): string | undefined {
  if (!actionData || typeof actionData !== 'object') return undefined;
  if (typeof actionData.frameId === 'string' && actionData.frameId.length > 0) {
    return actionData.frameId;
  }
  const refFrameId = (value: unknown): string | undefined =>
    typeof value === 'string' && value.startsWith('@e')
      ? resolveRef(tabId, value)?.frameId
      : undefined;
  const direct = refFrameId(actionData.selector) ?? refFrameId(actionData.scope);
  if (direct) return direct;
  const fromFrameId = refFrameId(actionData.from);
  const toFrameId = refFrameId(actionData.to);
  if (fromFrameId && (!toFrameId || toFrameId === fromFrameId)) return fromFrameId;
  if (!fromFrameId && toFrameId) return toFrameId;
  return undefined;
}

function createContainerNavigationChange(
  checkpoint: ExtensionPageObservationCheckpoint,
  urlAfter: string,
  title: string,
): PageNavigationChange {
  return {
    mode: 'navigation',
    urlBefore: checkpoint.url,
    urlAfter,
    title,
    elapsed:
      checkpoint.startedAt === undefined
        ? 0
        : Math.round((performance.now() - checkpoint.startedAt) * 1000) / 1000,
    loaded: true,
    ready: true,
    settledBy: 'load',
    pendingRequests: 0,
    fullSnapshotRecommended: true,
    snapshotReasons: ['navigation'],
  };
}

function isCommittedContainerUrl(url: string): boolean {
  return url !== '' && url !== 'about:blank';
}

export async function detectExtensionContainerNavigation(
  tabId: number,
  checkpoint: ExtensionPageObservationCheckpoint,
  timeoutMs: number,
): Promise<PageNavigationChange | null> {
  if (!checkpoint.containerFrameId) return null;
  if (checkpoint.containerUrl) {
    const attempts = Math.max(1, Math.min(50, Math.ceil(Math.max(0, timeoutMs) / 50)));
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const tab = await chrome.tabs?.get(tabId).catch(() => null);
      if (tab?.url && tab.url !== checkpoint.containerUrl) {
        return createContainerNavigationChange(checkpoint, tab.url, tab.title ?? '');
      }
    }
    return null;
  }
  const deadline = performance.now() + Math.max(0, Math.min(timeoutMs, 5000));
  while (true) {
    const tab = await chrome.tabs?.get(tabId).catch(() => null);
    const remainingBeforeFrameQuery = deadline - performance.now();
    if (remainingBeforeFrameQuery <= 0) return null;
    const current = await raceWithDeadline(
      getContainerTopFrame(tabId),
      Math.min(250, remainingBeforeFrameQuery),
    ).catch(() => undefined);
    if (
      current &&
      current.frameId !== checkpoint.containerFrameId &&
      isCommittedContainerUrl(current.url)
    ) {
      return createContainerNavigationChange(checkpoint, current.url, tab?.title ?? '');
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) return null;
    await new Promise(resolve => setTimeout(resolve, Math.min(50, remaining)));
  }
}

async function evaluatePageObserverWithCdp<T>(
  tabId: number,
  expression: string,
  requireValue = true,
  contextId?: number,
  timeoutMs?: number,
  sessionId?: string,
): Promise<T> {
  const debugTarget = frameDebuggee(tabId, { sessionId });
  const debuggerLease = await acquireDebuggerLease(tabId, { consumer: 'page-observer' });
  try {
    const result = (await sendPageCommand(debugTarget, 'Runtime.evaluate', {
      expression,
      contextId,
      returnByValue: true,
      awaitPromise: true,
      ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
    })) as { result: { value: T }; exceptionDetails?: any };
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          'Page observation evaluation failed',
      );
    }
    const value = result.result?.value;
    if (requireValue && (value === null || value === undefined)) {
      throw new Error('Page observation CDP evaluation returned no result');
    }
    return value as T;
  } finally {
    await debuggerLease.release();
  }
}

export async function startExtensionPageObservation(
  tabId: number,
  targetFrameId?: string,
): Promise<ExtensionPageObservationCheckpoint> {
  const startedAt = performance.now();
  const containerTop = await getContainerTopFrame(tabId);
  let explicitMainFrame = false;
  if (targetFrameId && targetFrameId !== containerTop?.frameId) {
    const targetFrame = await getFrameTarget(
      tabId,
      targetFrameId,
      containerTop?.phoneFrame ? containerTop.frameId : undefined,
    ).catch(() => undefined);
    if (targetFrame?.isMainFrame) {
      explicitMainFrame = true;
    } else if (targetFrame) {
      const debugTarget = frameDebuggee(tabId, targetFrame);
      let lease: DebuggerLease | undefined;
      try {
        lease = await acquireDebuggerLease(tabId, {
          consumer: 'page-observer-start',
          domains: ['Runtime'],
        });
        const contextId = await getFrameExecutionContextId(debugTarget, targetFrame.frameId);
        const checkpoint = await evaluatePageObserverWithCdp<PageObservationCheckpoint>(
          tabId,
          `(${installPageObserverInPage.toString()})()`,
          true,
          contextId,
          undefined,
          targetFrame.sessionId,
        );
        assertPageObservationCheckpoint(checkpoint);
        return {
          ...checkpoint,
          world: 'cdp',
          targetFrameId: targetFrame.frameId,
          ...(targetFrame.sessionId && { targetSessionId: targetFrame.sessionId }),
          startedAt,
        };
      } catch {
        // Fall through to the default container or main-document observer when the frame cannot be observed.
      } finally {
        await lease?.release();
      }
    }
  }
  if (containerTop && !explicitMainFrame) {
    const debugTarget = frameDebuggee(tabId, containerTop);
    const lease = await acquireDebuggerLease(tabId, {
      consumer: 'page-observer-start',
      domains: ['Runtime'],
    });
    try {
      const contextId = await getFrameExecutionContextId(debugTarget, containerTop.frameId);
      const checkpoint = await evaluatePageObserverWithCdp<PageObservationCheckpoint>(
        tabId,
        `(${installPageObserverInPage.toString()})()`,
        true,
        contextId,
        undefined,
        containerTop.sessionId,
      );
      assertPageObservationCheckpoint(checkpoint);
      const containerTab = await chrome.tabs?.get(tabId).catch(() => null);
      return {
        ...checkpoint,
        world: 'cdp',
        containerFrameId: containerTop.frameId,
        ...(containerTop.sessionId && { containerSessionId: containerTop.sessionId }),
        containerUrl: containerTab?.url,
        startedAt,
      };
    } finally {
      await lease.release();
    }
  }
  try {
    const [result] = await runPageScript(tabId, () =>
      chrome.scripting.executeScript({
        target: { tabId },
        func: installPageObserverInPage,
      }),
    );
    const checkpoint = result?.result as PageObservationCheckpoint | undefined;
    assertPageObservationCheckpoint(checkpoint);
    return { ...checkpoint, world: 'scripting', startedAt };
  } catch {
    const checkpoint = await evaluatePageObserverWithCdp<PageObservationCheckpoint>(
      tabId,
      `(${installPageObserverInPage.toString()})()`,
    );
    assertPageObservationCheckpoint(checkpoint);
    return { ...checkpoint, world: 'cdp', startedAt };
  }
}

export async function finishExtensionPageObservation(
  tabId: number,
  checkpoint: ExtensionPageObservationCheckpoint,
  options: PageObservationWaitOptions = {},
): Promise<PageChangeSet | PageNavigationChange> {
  const { quietMs, firstChangeTimeoutMs, timeoutMs } = resolvePageObservationWaitOptions(options);
  const tab = await (chrome.tabs?.get(tabId).catch(() => null) ?? Promise.resolve(null));
  const isBackgroundTab = tab !== null && !tab.active;
  const effectiveTimeoutMs = isBackgroundTab ? 0 : timeoutMs;
  const swDeadlineMs = isBackgroundTab ? BACKGROUND_PAGE_OBSERVATION_DEADLINE_MS : timeoutMs + 2000;
  if (checkpoint.containerFrameId) {
    if (checkpoint.containerUrl && tab?.url && tab.url !== checkpoint.containerUrl) {
      return createContainerNavigationChange(checkpoint, tab.url, tab.title ?? '');
    }
    const currentContainerTop = await raceWithDeadline(
      getContainerTopFrame(tabId),
      BACKGROUND_PAGE_OBSERVATION_DEADLINE_MS,
    ).catch(() => undefined);
    if (currentContainerTop && currentContainerTop.frameId !== checkpoint.containerFrameId) {
      if (isCommittedContainerUrl(currentContainerTop.url)) {
        return createContainerNavigationChange(
          checkpoint,
          currentContainerTop.url,
          tab?.title ?? '',
        );
      }
      const navigation = await detectExtensionContainerNavigation(
        tabId,
        checkpoint,
        resolveNavigationWaitOptions(options).graceMs,
      );
      if (navigation) return navigation;
      throw new Error('Container navigation did not commit within the observation grace period');
    }
  }
  let changeSet: PageChangeSet | undefined;
  if (checkpoint.world === 'scripting') {
    const scriptPromise = runPageScript(tabId, () =>
      chrome.scripting.executeScript({
        target: { tabId },
        func: async (
          globalKey: string,
          version: number,
          focus: string | null,
          actionQuietMs: number,
          actionFirstChangeTimeoutMs: number,
          actionTimeoutMs: number,
        ) => {
          const state = (globalThis as any)[globalKey];
          if (!state || typeof state.waitSince !== 'function') {
            throw new Error('Page observer is unavailable after the action');
          }
          return state.waitSince(
            version,
            focus ?? undefined,
            actionQuietMs,
            actionFirstChangeTimeoutMs,
            actionTimeoutMs,
          );
        },
        args: [
          PAGE_OBSERVER_GLOBAL,
          checkpoint.version,
          checkpoint.focus ?? null,
          quietMs,
          firstChangeTimeoutMs,
          effectiveTimeoutMs,
        ],
      }),
    );
    const [result] = await raceWithDeadline(scriptPromise, swDeadlineMs);
    changeSet = result?.result as PageChangeSet | undefined;
  } else {
    const expression = `(() => {
    const state = globalThis[${JSON.stringify(PAGE_OBSERVER_GLOBAL)}];
    if (!state || typeof state.waitSince !== 'function') {
      throw new Error('Page observer is unavailable after the action');
    }
    return state.waitSince(
      ${checkpoint.version},
      ${JSON.stringify(checkpoint.focus)},
      ${quietMs},
      ${firstChangeTimeoutMs},
      ${effectiveTimeoutMs}
    );
  })()`;
    const observedFrameId = checkpoint.targetFrameId ?? checkpoint.containerFrameId;
    const observedSessionId = checkpoint.targetFrameId
      ? checkpoint.targetSessionId
      : checkpoint.containerSessionId;
    const runtimeLease = observedFrameId
      ? await acquireDebuggerLease(tabId, {
          consumer: 'page-observer-wait',
          domains: ['Runtime'],
        })
      : null;
    try {
      const cdpPromise = (async () => {
        let contextId: number | undefined;
        if (observedFrameId) {
          contextId = await getFrameExecutionContextId(
            frameDebuggee(tabId, { sessionId: observedSessionId }),
            observedFrameId,
          );
        }
        return evaluatePageObserverWithCdp<PageChangeSet>(
          tabId,
          expression,
          true,
          contextId,
          swDeadlineMs,
          observedSessionId,
        );
      })();
      changeSet = await raceWithDeadline(cdpPromise, swDeadlineMs);
    } finally {
      await runtimeLease?.release();
    }
  }
  if (!changeSet || changeSet.mode !== 'delta') {
    throw new Error('Page observer did not return a change set');
  }
  if (checkpoint.targetFrameId) {
    return {
      ...changeSet,
      scope: 'target-frame',
      frameId: checkpoint.targetFrameId,
    };
  }
  return changeSet;
}

export type DisposablePageObservationCheckpoint = Pick<
  ExtensionPageObservationCheckpoint,
  | 'world'
  | 'containerFrameId'
  | 'containerSessionId'
  | 'containerUrl'
  | 'targetFrameId'
  | 'targetSessionId'
>;

export async function disposeExtensionPageObservation(
  tabId: number,
  checkpoint: DisposablePageObservationCheckpoint,
): Promise<void> {
  const { world, containerFrameId, containerUrl, targetFrameId, targetSessionId } = checkpoint;
  let sessionId: string | undefined = targetFrameId ? targetSessionId : undefined;
  if (world === 'scripting') {
    await raceWithDeadline(
      runPageScript(tabId, () =>
        chrome.scripting.executeScript({ target: { tabId }, func: disposePageObserverInPage }),
      ),
      PAGE_OBSERVER_CLEANUP_DEADLINE_MS,
    ).catch(() => {});
    return;
  }
  if (targetFrameId) {
    const currentTarget = await raceWithDeadline(
      getFrameTarget(tabId, targetFrameId),
      PAGE_OBSERVER_CLEANUP_DEADLINE_MS,
    ).catch(() => undefined);
    if (!currentTarget) return;
    sessionId = currentTarget.sessionId ?? targetSessionId;
  } else if (containerFrameId) {
    const tab = await chrome.tabs?.get(tabId).catch(() => null);
    if (containerUrl && tab?.url && tab.url !== containerUrl) return;
    const currentContainerTop = await raceWithDeadline(
      getContainerTopFrame(tabId),
      PAGE_OBSERVER_CLEANUP_DEADLINE_MS,
    ).catch(() => undefined);
    if (!currentContainerTop || currentContainerTop.frameId !== containerFrameId) return;
    sessionId = currentContainerTop.sessionId;
  }
  const observedFrameId = targetFrameId ?? containerFrameId;
  const runtimeLease = observedFrameId
    ? await acquireDebuggerLease(tabId, {
        consumer: 'page-observer-dispose',
        domains: ['Runtime'],
      })
    : null;
  try {
    let contextId: number | undefined;
    if (observedFrameId) {
      contextId = await raceWithDeadline(
        getFrameExecutionContextId(frameDebuggee(tabId, { sessionId }), observedFrameId),
        PAGE_OBSERVER_CLEANUP_DEADLINE_MS,
      ).catch(() => undefined);
      if (contextId === undefined) return;
    }
    await raceWithDeadline(
      evaluatePageObserverWithCdp<void>(
        tabId,
        `(${disposePageObserverInPage.toString()})()`,
        false,
        contextId,
        undefined,
        sessionId,
      ),
      PAGE_OBSERVER_CLEANUP_DEADLINE_MS,
    ).catch(() => {});
  } finally {
    await runtimeLease?.release();
  }
}

function assertPageObservationCheckpoint(
  checkpoint: PageObservationCheckpoint | null | undefined,
): asserts checkpoint is PageObservationCheckpoint {
  if (
    !checkpoint ||
    typeof checkpoint.version !== 'number' ||
    typeof checkpoint.url !== 'string' ||
    typeof checkpoint.title !== 'string'
  ) {
    throw new Error('Page observer did not return a checkpoint');
  }
}

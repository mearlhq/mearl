import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import {
  PAGE_UPLOAD_FILE_TRANSFER_TIMEOUT_MS,
  PAGE_UPLOAD_TRANSFER_MAX_BYTES,
  PageActionPreconditionError,
  runActionBatch,
  validateRequiredActionTabId,
  type BrowserReleaseParams,
  type ControlSessionInfo,
  type PageDownloadParams,
  type PageUploadChunkRequest,
  type PageUploadTransfer,
  type RulesResult,
  type SessionManageParams,
  type SetRuleParams,
} from '@mearl/browser-core';
import {
  assertBrowserRequestDeadline,
  ControlSessionRegistry,
  isCdpVisibleCapture,
} from './control-session.js';
import { BrowserArtifactStore } from './browser-artifacts.js';
import { PageRecordings, type OpenRecording } from './page-recordings.js';
import { toTimeoutMs } from './builtin-providers/action-timeout.js';

interface Dependencies {
  browserId: () => string;
  transport: () => ControlSessionInfo['transport'];
  invoke: (
    action: string,
    data: any,
    transport: ControlSessionInfo['transport'],
    deadline?: number,
    trustedUpload?: true,
    assertSessionActive?: () => void,
  ) => Promise<any>;
  deactivate?: (tabs: number[], transport: ControlSessionInfo['transport']) => Promise<void>;
  cleanup: (
    tabs: number[],
    transport: ControlSessionInfo['transport'],
    preserveEnvironment: boolean,
    returningToAgent?: boolean,
  ) => Promise<void>;
  download: (
    data: PageDownloadParams,
    transport: ControlSessionInfo['transport'],
    origin: string,
    assertSessionActive?: () => void,
  ) => Promise<{
    filename: string;
    filePath: string;
    action: unknown;
    owned?: boolean;
    directory?: string;
  }>;
  notify: () => void;
  openRecording?: OpenRecording;
  supportsTabClose?: () => boolean;
  supportsUploadTransfer?: () => boolean;
  supportsSessionRules?: () => boolean;
  sessionRules?: {
    set: (
      sessionId: string,
      tabIds: number[],
      rule: SetRuleParams,
      origin: string,
      deadline?: number,
    ) => Promise<any>;
    get: (sessionId: string, origin: string, deadline?: number) => Promise<RulesResult>;
    sync: (sessionId: string, tabIds: number[], deadline?: number) => Promise<unknown>;
    cleanup: (sessionId: string, preserveTabIds?: number[], deadline?: number) => Promise<unknown>;
  };
  forwardUploadArtifacts?: boolean;
  finishTask?: (closeTabIds: number[]) => Promise<void>;
}

export class ControlSessionManager {
  readonly registry: ControlSessionRegistry;
  readonly artifacts = new BrowserArtifactStore();
  private recordings?: PageRecordings;
  private activityQueues = new Map<string, Promise<unknown>>();
  private closingTabs = new Map<string, { removed: boolean }>();
  private sessionsWithRules = new Set<string>();
  private syncedRuleTabs = new Map<string, number[]>();

  private async syncSessionRules(
    sessionId: string,
    deadline?: number,
    options?: { swallowErrors?: boolean },
  ): Promise<void> {
    if (!this.sessionsWithRules.has(sessionId) || !this.dependencies.sessionRules) return;
    const tabs = [
      ...new Set((this.registry.find(sessionId)?.tabs ?? []).map(tab => tab.tabId)),
    ].sort((a, b) => a - b);
    const previous = this.syncedRuleTabs.get(sessionId);
    if (
      previous &&
      previous.length === tabs.length &&
      previous.every((tabId, index) => tabId === tabs[index])
    )
      return;
    try {
      await this.dependencies.sessionRules.sync(sessionId, tabs, deadline);
      this.syncedRuleTabs.set(sessionId, tabs);
    } catch (error) {
      if (!options?.swallowErrors) throw error;
    }
  }

  private closingTabKey(transport: ControlSessionInfo['transport'], tabId: number): string {
    return `${transport}:${tabId}`;
  }
  private uploads = new Map<
    string,
    {
      tabId: number;
      sessionId?: string;
      artifactIds: string[];
      deadline?: number;
      generation?: number;
    }
  >();

  readUploadChunk({ id, tabId, fileIndex, offset }: PageUploadChunkRequest) {
    const upload = this.uploads.get(id);
    const artifactId = upload && Number.isSafeInteger(fileIndex) && upload.artifactIds[fileIndex];
    if (!upload || upload.tabId !== tabId || !artifactId)
      throw new Error('Unknown page upload transfer');
    assertBrowserRequestDeadline(upload.deadline);
    if (upload.sessionId !== undefined && upload.generation !== undefined)
      this.registry.assertStep(upload.sessionId, upload.generation);
    return this.artifacts.read(artifactId, offset, upload.sessionId);
  }

  private async withUploadTransfer<T>(
    data: { tabId: number },
    artifactIds: string[],
    sessionId: string | undefined,
    deadline: number | undefined,
    invoke: (transfer: PageUploadTransfer) => Promise<T>,
  ): Promise<T> {
    const transfer: PageUploadTransfer = {
      id: randomUUID(),
      deadline: Math.min(
        deadline ?? Infinity,
        Date.now() + toTimeoutMs('page_upload', data) + PAGE_UPLOAD_FILE_TRANSFER_TIMEOUT_MS,
      ),
      files: artifactIds.map(id => {
        const { filename, bytes } = this.artifacts.describe(id, sessionId);
        return { filename, bytes };
      }),
    };
    if (transfer.files.reduce((sum, file) => sum + file.bytes, 0) > PAGE_UPLOAD_TRANSFER_MAX_BYTES)
      throw new PageActionPreconditionError(
        'files exceed the 256 MiB Chrome extension upload limit',
      );
    const generation =
      sessionId === undefined ? undefined : this.registry.info(sessionId).generation;
    if (sessionId !== undefined && generation !== undefined)
      this.registry.assertStep(sessionId, generation);
    this.uploads.set(transfer.id, {
      tabId: data.tabId,
      sessionId,
      artifactIds,
      deadline: transfer.deadline,
      generation,
    });
    try {
      return await invoke(transfer);
    } finally {
      this.uploads.delete(transfer.id);
    }
  }

  async withForwardedUpload<T>(
    data: { tabId: number; filePaths: string[] },
    sessionId: string,
    deadline: number | undefined,
    invoke: (transfer: PageUploadTransfer) => Promise<T>,
  ): Promise<T> {
    if (!this.dependencies.supportsUploadTransfer?.())
      throw new Error('Update the Mearl extension to upload task files');
    const artifacts = [];
    try {
      for (const filePath of data.filePaths) {
        assertBrowserRequestDeadline(deadline);
        const { artifactId } = await this.artifacts.importFile(
          basename(filePath),
          filePath,
          sessionId,
        );
        artifacts.push(artifactId);
      }
      return await this.withUploadTransfer(data, artifacts, sessionId, deadline, invoke);
    } finally {
      for (const id of artifacts) await this.artifacts.remove(id, sessionId);
    }
  }

  private async withActivity<T>(id: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.activityQueues.get(id) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(operation);
    this.activityQueues.set(id, pending);
    try {
      return await pending;
    } finally {
      if (this.activityQueues.get(id) === pending) this.activityQueues.delete(id);
    }
  }

  constructor(private dependencies: Dependencies) {
    this.registry = new ControlSessionRegistry(dependencies.browserId);
    if (dependencies.openRecording)
      this.recordings = new PageRecordings(
        this.artifacts,
        dependencies.openRecording,
        dependencies.browserId,
      );
  }

  private async closeTabs(
    tabs: number[],
    transport: ControlSessionInfo['transport'],
    sessionId: string,
    options?: { keepBrowserOpen?: boolean },
  ): Promise<void> {
    const keepBrowserOpen = options?.keepBrowserOpen === true;
    for (const tabId of tabs) {
      const key = this.closingTabKey(transport, tabId);
      const tracker = { removed: false };
      this.closingTabs.set(key, tracker);
      try {
        const result = await this.dependencies.invoke(
          'tab_close',
          keepBrowserOpen ? { tabId, __mearlKeepBrowserOpen: true } : { tabId },
          transport,
        );
        this.registry.recordResult(sessionId, 'tab_close', result, { tabId });
      } catch (error) {
        if (tracker.removed) {
          this.registry.recordResult(sessionId, 'tab_close', {}, { tabId });
          continue;
        }
        const current = await this.dependencies.invoke('tab_list', {}, transport);
        if (
          !Array.isArray(current.tabs) ||
          current.tabs.some((tab: any) => (tab.tabId ?? tab.id) === tabId)
        )
          throw error;
        this.registry.recordResult(sessionId, 'tab_close', {}, { tabId });
      } finally {
        if (this.closingTabs.get(key) === tracker) this.closingTabs.delete(key);
      }
    }
  }

  async handleTabRemoved(
    tabId: number,
    transport?: ControlSessionInfo['transport'],
  ): Promise<void> {
    if (!Number.isSafeInteger(tabId) || tabId < 0) return;
    if (transport) {
      const closing = this.closingTabs.get(this.closingTabKey(transport, tabId));
      if (closing) {
        closing.removed = true;
        return;
      }
    } else {
      for (const [key, closing] of this.closingTabs) {
        if (key.endsWith(`:${tabId}`)) {
          closing.removed = true;
          return;
        }
      }
    }
    const detached = this.registry.detachRemovedTab(tabId, transport);
    if (!detached) return;
    await this.recordings?.discard(detached.transport, { tabIds: [tabId] }).catch(() => {});
    if (detached.transport === 'extension') {
      await this.syncSessionRules(detached.sessionId, undefined, { swallowErrors: true });
    }
    this.dependencies.notify();
    if (!detached.empty) return;
    while (true) {
      await this.registry.waitForSettled(detached.sessionId);
      const activity = this.activityQueues.get(detached.sessionId);
      if (!activity) break;
      await activity.catch(() => {});
    }
    const current = this.registry.find(detached.sessionId);
    if (!current || current.tabs.length > 0) return;
    if (current.status !== 'active' && current.status !== 'user') return;
    await this.endSession(detached.sessionId, { closeCreatedTabs: false }).catch(() => {});
  }

  async userControl(
    id: string,
    operation: 'handoff' | 'resume' | 'release',
    reason?: string,
  ): Promise<ControlSessionInfo> {
    if (!this.registry.find(id)) throw new Error('CONTROL_SESSION_NOT_FOUND');
    if (operation === 'release') {
      return this.endSession(id);
    }
    if (operation === 'resume') await this.activityQueues.get(id)?.catch(() => {});
    const current = this.registry.info(id);
    const info =
      operation === 'resume'
        ? await this.registry.resume(id, () =>
            this.dependencies.cleanup(
              current.tabs.map(tab => tab.tabId),
              current.transport,
              true,
              true,
            ),
          )
        : current.status === 'user'
          ? current
          : this.registry.handoff(id, reason);
    if (operation === 'handoff') {
      await this.withActivity(id, async () => {
        const tabIds = this.registry.info(id).tabs.map(tab => tab.tabId);
        await this.recordings?.discard(current.transport, { tabIds });
        this.dependencies.notify();
        await this.dependencies.deactivate?.(tabIds, current.transport);
      });
      return this.registry.info(id);
    }
    this.dependencies.notify();
    return info;
  }

  async manageSession(
    data: SessionManageParams,
    sessionId?: string,
    requestedTransport?: ControlSessionInfo['transport'],
    deadline?: number,
  ): Promise<{ session: ControlSessionInfo }> {
    assertBrowserRequestDeadline(deadline);
    if (data.operation === 'new') {
      if (sessionId) throw new Error('session_manage new does not accept a session id');
      if (data.providerOptions !== undefined)
        throw new Error('providerOptions requires a browser with Provider task sessions');
      const session = this.registry.create(requestedTransport ?? this.dependencies.transport());
      this.dependencies.notify();
      return { session };
    }
    if (!sessionId || sessionId === 'new')
      throw new Error('Specify an existing sessionId or --session <id>');
    const session = this.registry.find(sessionId);
    if (!session) throw new Error('CONTROL_SESSION_NOT_FOUND');
    if (requestedTransport && session.transport !== requestedTransport)
      throw new Error('A session cannot change transport');
    if (data.operation === 'end') return { session: await this.endSession(sessionId, data) };
    return {
      session: await this.userControl(
        sessionId,
        data.operation,
        data.operation === 'handoff' ? data.reason : undefined,
      ),
    };
  }

  async releaseBrowser<T>(release: () => Promise<T>): Promise<T> {
    return this.registry.releaseBrowser(async () => {
      await this.recordings?.discard('extension', {});
      await this.recordings?.discard('cdp', {});
      return release();
    });
  }

  private async endSession(
    id: string,
    params: BrowserReleaseParams = {},
  ): Promise<ControlSessionInfo> {
    const { transport } = this.registry.info(id);
    const releaseParams = {
      ...params,
      closeCreatedTabs: params.closeCreatedTabs ?? this.dependencies.supportsTabClose?.(),
    };
    const session = await this.registry.release(id, releaseParams, async (tabs, close) => {
      await this.recordings?.discard(transport, { sessionId: id });
      await this.recordings?.discard(transport, { tabIds: tabs });
      if (tabs.length > 0 || this.dependencies.finishTask) {
        await this.dependencies.cleanup(tabs, transport, params.preserveEnvironment !== false);
      }
      if (
        transport === 'extension' &&
        this.sessionsWithRules.has(id) &&
        this.dependencies.sessionRules
      ) {
        const preserveTabIds =
          params.preserveEnvironment === false ? [] : tabs.filter(tabId => !close.includes(tabId));
        await this.dependencies.sessionRules.cleanup(id, preserveTabIds);
        this.sessionsWithRules.delete(id);
        this.syncedRuleTabs.delete(id);
      }
      if (this.dependencies.finishTask) await this.dependencies.finishTask(close);
      else await this.closeTabs(close, transport, id, { keepBrowserOpen: true });
      await this.artifacts.release(id, params.keepArtifactIds);
    });
    this.dependencies.notify();
    return session;
  }

  async invoke(
    action: string,
    data: any,
    sessionId?: string,
    requestedTransport?: 'cdp',
    origin = 'local',
    deadline?: number,
  ): Promise<any> {
    if (
      data &&
      (Object.keys(data).some(key => key.startsWith('__mearl')) ||
        (data.actions ?? []).some((step: any) =>
          Object.keys(step.data ?? {}).some(key => key.startsWith('__mearl')),
        ))
    )
      throw new Error('Internal session fields are reserved');
    validateRequiredActionTabId(action, data);
    const created = sessionId === 'new';
    if (sessionId === 'new') {
      if (!['tab_open', 'page_snapshot', 'page_screenshot'].includes(action))
        throw new Error('A new session requires tab_open, page_snapshot or page_screenshot');
      sessionId = this.registry.create(
        requestedTransport ?? this.dependencies.transport(),
      ).sessionId;
    }
    const info = sessionId ? this.registry.find(sessionId) : undefined;
    if (sessionId && !info) throw new Error('CONTROL_SESSION_NOT_FOUND');
    const transport = info?.transport ?? requestedTransport ?? this.dependencies.transport();
    if (requestedTransport && transport !== requestedTransport)
      throw new Error('A session cannot change transport');
    let recording: ReturnType<PageRecordings['resolve']> | undefined;
    if (action === 'page_record') {
      if (origin !== 'local' || !this.recordings)
        throw new Error('Page recording is available on local Chrome connections');
      if (data.operation === 'stop' || data.operation === 'status') {
        recording = this.recordings.resolve(data.recordingId, sessionId, transport);
        if (data.operation === 'status') {
          // A status query must be able to observe a stop that's draining the same tab.
          assertBrowserRequestDeadline(deadline);
          const status = await this.recordings.status(recording);
          return sessionId ? { ...status, session: this.registry.state(sessionId) } : status;
        }
        data = { ...data, tabId: recording.tabId };
      } else if (
        data.operation !== 'start' ||
        !Number.isSafeInteger(data.tabId) ||
        data.tabId < 0
      ) {
        throw new Error(
          'page_record requires start with a tabId, or status/stop with a recordingId',
        );
      }
    }
    const assertSessionActive =
      info && transport !== 'provider'
        ? () => this.registry.assertStep(info.sessionId, info.generation)
        : undefined;
    const dispatch = (name: string, payload: any, trustedUpload?: true) => {
      assertBrowserRequestDeadline(deadline);
      if (assertSessionActive || trustedUpload)
        return this.dependencies.invoke(
          name,
          payload,
          transport,
          deadline,
          trustedUpload,
          assertSessionActive,
        );
      return deadline === undefined
        ? this.dependencies.invoke(name, payload, transport)
        : this.dependencies.invoke(name, payload, transport, deadline);
    };
    const useIsolatedSessionRules =
      Boolean(sessionId) &&
      transport === 'extension' &&
      this.dependencies.supportsSessionRules?.() === true &&
      this.dependencies.sessionRules !== undefined;
    const dispatchStep = async (
      name: string,
      payload: any,
      batch: boolean,
      trustedUpload?: true,
    ): Promise<any> => {
      assertBrowserRequestDeadline(deadline);
      if (useIsolatedSessionRules && (name === 'set_rule' || name === 'get_rules')) {
        const currentTabIds = [
          ...new Set(this.registry.info(sessionId!).tabs.map(tab => tab.tabId)),
        ].sort((a, b) => a - b);
        const ruleResult =
          name === 'set_rule'
            ? await this.dependencies.sessionRules!.set(
                sessionId!,
                currentTabIds,
                payload,
                origin,
                deadline,
              )
            : await this.dependencies.sessionRules!.get(sessionId!, origin, deadline);
        if (name === 'set_rule' && payload?.enabled !== false && ruleResult?.success !== false) {
          this.sessionsWithRules.add(sessionId!);
          this.syncedRuleTabs.set(sessionId!, currentTabIds);
        }
        if (batch) {
          if (ruleResult?.success === false) return { ...ruleResult, success: false };
          return { success: true, data: ruleResult };
        }
        return ruleResult;
      }
      if (name === 'tab_open') {
        if (payload.closeExisting && payload.reuse && payload.reuse !== 'never') {
          throw new PageActionPreconditionError(
            'tab_open closeExisting cannot be combined with tab reuse.',
          );
        }
        if (sessionId && payload.closeExisting) {
          await this.closeTabs(
            this.registry
              .info(sessionId)
              .tabs.filter(tab => tab.source === 'created')
              .map(tab => tab.tabId),
            transport,
            sessionId,
          );
          if (useIsolatedSessionRules) await this.syncSessionRules(sessionId, deadline);
          payload = { ...payload, closeExisting: false };
        }
        payload = { ...payload, __mearlBlockedTabIds: this.registry.blockedTabs(sessionId) };
      }
      const closingTabId =
        name === 'tab_close' && typeof payload?.tabId === 'number' ? payload.tabId : undefined;
      const closingKey =
        closingTabId !== undefined ? this.closingTabKey(transport, closingTabId) : undefined;
      const closingTracker = closingKey ? { removed: false } : undefined;
      if (closingKey && closingTracker) this.closingTabs.set(closingKey, closingTracker);
      let recordedClose = false;
      try {
        if (batch) {
          if (transport === 'provider') {
            const result = await dispatch(
              name,
              { ...payload, __mearlControlSource: origin },
              trustedUpload,
            );
            if (sessionId) {
              this.registry.recordResult(sessionId, name, result, payload);
              if (closingTabId !== undefined) recordedClose = true;
            }
            if (result?.action?.success === false) return { ...result.action, success: false };
            if (result?.success === false) return { ...result, success: false };
            return { success: true, data: result };
          }
          const result = await dispatch(
            'run_actions',
            {
              tabId: payload.tabId,
              actions: [{ action: name, data: payload }],
              __mearlControlSource: origin,
            },
            trustedUpload,
          );
          const outcome = result.results?.[0] ?? {
            success: false,
            error: result.error ?? 'Batch step returned no result',
            stage: result.stage,
            attempt: result.attempt,
          };
          if (sessionId && outcome.success) {
            this.registry.recordResult(sessionId, name, outcome.data, payload);
            if (closingTabId !== undefined) recordedClose = true;
            if (useIsolatedSessionRules) await this.syncSessionRules(sessionId, deadline);
          }
          return outcome;
        }
        const result = await dispatch(
          name,
          { ...payload, __mearlControlSource: origin },
          trustedUpload,
        );
        if (name === 'tab_close' && typeof payload.tabId === 'number')
          await this.recordings?.discard(transport, { tabIds: [payload.tabId] });
        if (sessionId) {
          this.registry.recordResult(sessionId, name, result, payload);
          if (closingTabId !== undefined) recordedClose = true;
          if (useIsolatedSessionRules) await this.syncSessionRules(sessionId, deadline);
        }
        return result;
      } finally {
        if (closingKey && this.closingTabs.get(closingKey) === closingTracker) {
          this.closingTabs.delete(closingKey);
        }
        if (closingTracker?.removed && !recordedClose && closingTabId !== undefined) {
          const detached = this.registry.detachRemovedTab(closingTabId, transport);
          if (detached) {
            await this.recordings
              ?.discard(detached.transport, { tabIds: [closingTabId] })
              .catch(() => {});
            this.dependencies.notify();
          }
        }
      }
    };
    const performStep = async (name: string, payload: any, batch = false): Promise<any> => {
      if (name !== 'page_upload') return dispatchStep(name, payload, batch);
      if (Object.hasOwn(payload, 'stagedUpload'))
        throw new PageActionPreconditionError('Page upload references are internal to native-host');
      if (payload.files === undefined) return dispatchStep(name, payload, batch);
      if (payload.filePaths !== undefined)
        throw new PageActionPreconditionError('Use files or filePaths, not both');
      if (!Array.isArray(payload.files) || !payload.files.length)
        throw new PageActionPreconditionError('files must contain at least one file');
      const { files, ...request } = payload;
      const artifactIds: string[] = files.map((file: any) => file?.artifactId);
      if (transport !== 'extension' || !this.dependencies.supportsUploadTransfer?.()) {
        const forward = this.dependencies.forwardUploadArtifacts;
        if (
          forward &&
          artifactIds.reduce(
            (total, id) => total + this.artifacts.describe(id, sessionId).bytes,
            0,
          ) > PAGE_UPLOAD_TRANSFER_MAX_BYTES
        )
          throw new PageActionPreconditionError(
            'files exceed the 256 MiB Chrome extension upload limit',
          );
        return dispatchStep(
          name,
          { ...request, filePaths: artifactIds.map(id => this.artifacts.resolve(id, sessionId)) },
          batch,
          forward ? true : undefined,
        );
      }
      return this.withUploadTransfer(request, artifactIds, sessionId, deadline, stagedUpload =>
        dispatchStep(name, { ...request, stagedUpload }, batch, true),
      );
    };
    const invokeStep = (name: string, payload: any, batch = false): Promise<any> => {
      if (sessionId && (name === 'tab_open' || isCdpVisibleCapture(name, payload, transport))) {
        // Handoff waits for operations that can activate a tab or create an owned page.
        return this.withActivity(sessionId, async () => {
          this.registry.assertStep(sessionId, info!.generation);
          return performStep(name, payload, batch);
        });
      }
      return performStep(name, payload, batch);
    };
    let result: any;
    try {
      result = await this.registry.run(
        sessionId,
        action,
        data,
        async () => {
          if (transport === 'extension' && this.dependencies.transport() !== 'extension') {
            throw new Error('CONTROL_SESSION_TRANSPORT_UNAVAILABLE: extension is disconnected');
          }
          // Sync any tabs newly attached by registry.run() before dispatching page actions.
          if (sessionId && useIsolatedSessionRules && action !== 'set_rule') {
            await this.syncSessionRules(sessionId, deadline);
          }
          if (action.startsWith('__artifact_')) {
            const store = this.artifacts;
            switch (action) {
              case '__artifact_init':
                return {
                  artifact: await store.create(data.filename, sessionId),
                  browserId: this.dependencies.browserId(),
                };
              case '__artifact_write':
                return store.write(data.artifactId, data.offset, data.base64, sessionId);
              case '__artifact_complete':
                return store.complete(data.artifactId, data.bytes, sessionId);
              case '__artifact_read':
                return store.read(data.artifactId, data.offset, sessionId);
              case '__artifact_remove':
                await store.remove(data.artifactId, sessionId);
                return { removed: true };
              default:
                throw new Error('Unknown artifact operation');
            }
          }
          if (action === 'page_download') {
            const downloaded = await this.dependencies.download(
              data,
              transport,
              origin,
              assertSessionActive,
            );
            try {
              if (sessionId) {
                this.registry.recordResult(sessionId, 'page_click', downloaded.action, data);
                if (useIsolatedSessionRules) await this.syncSessionRules(sessionId, deadline);
              }
              const artifact = await this.artifacts.importFile(
                downloaded.filename,
                downloaded.filePath,
                sessionId,
              );
              return {
                download: { ...artifact, browserId: this.dependencies.browserId() },
                action: downloaded.action,
              };
            } finally {
              if (downloaded.owned) {
                const { rm, rmdir } = await import('node:fs/promises');
                await rm(downloaded.filePath, { force: true });
                if (downloaded.directory) await rmdir(downloaded.directory).catch(() => {});
              }
            }
          }
          if (action === 'page_record') {
            const recordings = this.recordings!;
            if (recording)
              return recordings.stop(recordings.resolve(recording.id, sessionId, transport));
            const start = () => recordings.start(data.tabId, transport, sessionId, data, deadline);
            return sessionId
              ? this.withActivity(sessionId, () => {
                  this.registry.assertStep(sessionId, info!.generation);
                  return start();
                })
              : start();
          }
          if (action === 'run_actions' && sessionId) {
            return runActionBatch(data, (name, payload) => invokeStep(name, payload, true), {
              beforeStep: () => this.registry.assertStep(sessionId!, info!.generation),
            });
          }
          return invokeStep(action, data);
        },
        transport,
        deadline,
        useIsolatedSessionRules ? { sessionRulesIsolated: true } : undefined,
      );
      if (created && deadline !== undefined && Date.now() >= deadline) {
        throw new Error('Browser request deadline exceeded before returning the control session');
      }
    } catch (error) {
      if (created && sessionId)
        await this.registry.release(sessionId, { closeCreatedTabs: false }, async tabs => {
          await this.dependencies.cleanup(tabs, transport, true);
          await this.artifacts.release(sessionId!);
        });
      this.dependencies.notify();
      throw error;
    }
    if (action === 'tab_list' && Array.isArray(result.tabs)) {
      const blocked = new Set(
        sessionId ? this.registry.blockedTabs(sessionId) : this.registry.internalTabs(),
      );
      if (blocked.size) {
        const tabs = result.tabs.filter((tab: any) => !blocked.has(tab.tabId ?? tab.id));
        result = { ...result, tabs, count: tabs.length };
      }
    }
    if (sessionId) {
      this.dependencies.notify();
      return { ...result, session: this.registry.state(sessionId) };
    }
    return result;
  }
}

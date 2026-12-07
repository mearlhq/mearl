import { AsyncLocalStorage } from 'node:async_hooks';
import {
  asPageActionPreconditionError,
  needsPageInteractionFocus,
  type ControlSource,
} from '@mearl/browser-core';
import { assertBrowserRequestDeadline } from '../control-session.js';
import { NodePageRuntimeStore, type PageRuntimeOwner } from '../page-runtime-store.js';
import { executeCdpPageAction, type PageAction } from './action-registry.js';
import { clearCdpAppProfile, isCdpAppProfileActive } from './app-profile-handlers.js';
import { createBuffers, setupBufferListeners } from './buffers.js';
import type { PageSession } from './cdp-session.js';
import type { CdpClient } from './client.js';
import { releaseControlledIndicator } from './controlled-indicator.js';
import { clearCdpDeviceShell } from './device-shell.js';
import { clearCdpFetchInterceptionState } from './fetch-interceptor.js';
import { clearCdpPageMocks } from './mock-handlers.js';
import { clearCdpNetworkControlState } from './network-control.js';
import { getCdpPageDialogs, monitorCdpPageDialogs } from './page-dialogs.js';
import { initializePageSession } from './page-session-initializers.js';
import { cdpSetDeviceEmulation } from './interaction-handlers.js';
import { activateCdpTarget } from './tab-activation.js';
import { cdpSetTimezone } from './timezone-handlers.js';

interface PageOptions {
  tabId: number;
  targetId: string;
  url: string;
  runtimeOwner: PageRuntimeOwner;
  consoleDomain?: 'Runtime' | 'Console';
  assertControl?(): Promise<void>;
  onHostActivity?(active: boolean): void;
  initializers?: Iterable<(page: PageSession) => Promise<void>>;
  onClose?(): void;
}

const ownedTargets = new Map<string, Set<string>>();
const FOCUS_EMULATION_COMMAND = 'Emulation.setFocusEmulationEnabled';
const FOCUS_COMMAND_TIMEOUT_MS = 2000;

export class CdpTargetAlreadyOwnedError extends Error {}

interface PageOperation {
  signal: AbortSignal;
  lease: AbortSignal;
  deadline?: number;
}

function untilAborted<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return run();
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Owns the page's attachment, capture and execution state. Its connection belongs to the host. */
export class CdpPageRuntime {
  readonly page: PageSession;
  private lease = new AbortController();
  private lastRevocation?: { reason: unknown };
  private readonly operations = new AsyncLocalStorage<PageOperation>();
  private readonly listeners = new Set<() => void>();
  private monitor?: Promise<void>;
  private capture?: Promise<void>;
  private initializing?: Promise<void>;
  private ready = false;
  private ended = false;
  private disposal?: Promise<void>;
  private readonly cleanup = new AbortController();
  private uncertain = false;
  private timezoneChanged = false;
  private backgroundFocus: 'off' | 'on' | 'unconfirmed' = 'off';
  private backgroundFocusChange?: Promise<void>;

  static async attach(
    connection: CdpClient,
    options: PageOptions,
    direct = false,
  ): Promise<CdpPageRuntime> {
    const { browser, target } = options.runtimeOwner;
    const targets = ownedTargets.get(browser) ?? new Set();
    if (targets.has(target))
      throw new CdpTargetAlreadyOwnedError(`A PageRuntime already owns target ${target}`);
    ownedTargets.set(browser, targets);
    targets.add(target);
    const release = () => {
      targets.delete(target);
      if (!targets.size) ownedTargets.delete(browser);
    };
    try {
      await options.assertControl?.();
      let sessionId: string | undefined;
      if (!direct) {
        const attached = await connection.sendCommand(
          'Target.attachToTarget',
          {
            targetId: options.targetId,
            flatten: true,
          },
          5000,
        );
        if (typeof attached.sessionId !== 'string' || !attached.sessionId)
          throw new Error('CDP attachment did not return a session ID');
        sessionId = attached.sessionId;
      }
      return new CdpPageRuntime(connection, options, release, sessionId);
    } catch (error) {
      release();
      throw error;
    }
  }

  private constructor(
    private readonly connection: CdpClient,
    private readonly options: PageOptions,
    private readonly releaseTarget: () => void,
    private readonly sessionId?: string,
  ) {
    const actionSignal = () => this.operations.getStore()?.signal ?? this.lease.signal;
    const assertRequestDeadline = () =>
      assertBrowserRequestDeadline(this.operations.getStore()?.deadline);
    const scope = {
      signal: actionSignal,
      listen: (remove: () => void) => this.trackListener(remove),
    };
    const client = connection.createChildSession(sessionId, scope);
    this.page = {
      tabId: options.tabId,
      targetId: options.targetId,
      url: options.url,
      runtimeOwner: options.runtimeOwner,
      client,
      buffers: createBuffers(options.tabId),
      assertHostControl: options.assertControl ? () => this.checkControl() : undefined,
      hostSignal: this.lease.signal,
      actionSignal,
      assertRequestDeadline,
      activate: async () => {
        assertRequestDeadline();
        if (sessionId) {
          const browser = connection.createChildSession(undefined, scope);
          await activateCdpTarget(
            {
              sendCommand(method, params, timeoutMs) {
                assertRequestDeadline();
                return browser.sendCommand(method, params, timeoutMs);
              },
            },
            options.targetId,
          );
        } else {
          await client.sendCommand('Page.bringToFront');
        }
        assertRequestDeadline();
      },
      actionCleanup: run => {
        const lease = this.operations.getStore()?.lease ?? this.lease.signal;
        return () => this.operations.run({ signal: lease, lease }, run);
      },
      onHostRequestActivity: options.onHostActivity,
    };
    this.trackListener(connection.onClosed(() => this.abandon()));
    if (sessionId) {
      this.trackListener(
        connection.on('Target.detachedFromTarget', params => {
          if (params.sessionId === sessionId) this.abandon();
        }),
      );
    }
    this.trackListener(monitorCdpPageDialogs(this.page));
    client.on('Inspector.detached', () => this.abandon());
  }

  get closed(): boolean {
    return this.ended || this.disposal !== undefined;
  }

  private trackListener(remove: () => void): () => void {
    const dispose = () => {
      this.listeners.delete(dispose);
      remove();
    };
    if (this.ended) remove();
    else this.listeners.add(dispose);
    return dispose;
  }

  private async checkControl(): Promise<void> {
    const observed = this.lastRevocation;
    try {
      await this.options.assertControl?.();
    } catch (error) {
      if (observed === this.lastRevocation) this.revoke(error);
      throw error;
    }
    if (this.lastRevocation && observed !== this.lastRevocation) throw this.lastRevocation.reason;
  }

  suspend(): void {
    this.revoke(new Error('Page runtime control ended'));
  }

  private revoke(reason: unknown): void {
    this.lastRevocation = { reason };
    this.lease.abort(reason);
    if (this.disposal) this.cleanup.abort(reason);
  }

  private async changeBackgroundFocus(operation: () => Promise<void>): Promise<void> {
    const pending = (this.backgroundFocusChange ?? Promise.resolve())
      .catch(() => {})
      .then(operation);
    this.backgroundFocusChange = pending;
    try {
      await pending;
    } finally {
      if (this.backgroundFocusChange === pending) this.backgroundFocusChange = undefined;
    }
  }

  private async ensureBackgroundFocus(assertCanStart: () => void): Promise<void> {
    if (this.backgroundFocus === 'on' && !this.backgroundFocusChange) {
      assertCanStart();
      return;
    }
    await this.changeBackgroundFocus(async () => {
      assertCanStart();
      if (this.backgroundFocus === 'on') return;
      const background = await this.page.client
        .sendCommand(
          'Runtime.evaluate',
          {
            expression: `['http:', 'https:'].includes(location.protocol) && (document.hidden || !document.hasFocus())`,
            returnByValue: true,
          },
          FOCUS_COMMAND_TIMEOUT_MS,
        )
        .catch(error => {
          console.warn('[cdp] Could not check background page focus:', error);
          return undefined;
        });
      if (background?.result?.value !== true) return;
      assertCanStart();
      try {
        // Track the actual command acknowledgement even if the input receipt returns early.
        await this.connection.sendCommandInSession(
          this.sessionId,
          FOCUS_EMULATION_COMMAND,
          { enabled: true },
          FOCUS_COMMAND_TIMEOUT_MS,
        );
        this.backgroundFocus = 'on';
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === `CDP command timeout: ${FOCUS_EMULATION_COMMAND}`
        )
          this.backgroundFocus = 'unconfirmed';
        console.warn('[cdp] Could not silently activate session page:', error);
      }
    });
    assertCanStart();
  }

  async clearBackgroundFocus(): Promise<void> {
    if (this.backgroundFocus === 'off' && !this.backgroundFocusChange) return;
    await this.changeBackgroundFocus(async () => {
      if (this.backgroundFocus === 'off' || this.ended || this.connection.closed) return;
      try {
        await this.connection.sendCommandInSession(
          this.sessionId,
          FOCUS_EMULATION_COMMAND,
          { enabled: false },
          FOCUS_COMMAND_TIMEOUT_MS,
        );
        this.backgroundFocus = 'off';
      } catch (error) {
        if (!this.ended && !this.connection.closed) throw error;
      }
    });
  }

  async prepare(): Promise<PageSession> {
    const page = this.page;
    const dialogs = getCdpPageDialogs(page);
    const lease = this.lease.signal;
    lease.throwIfAborted();
    if (this.ready || dialogs.pending) return page;
    try {
      this.monitor ??= page.client.sendCommand('Page.enable', {}, 5000);
      await dialogs.command(() => this.monitor!);
      lease.throwIfAborted();
      if (dialogs.pending) return page;
      if (!this.initializing) {
        const pending = dialogs
          .execute(async () => {
            this.capture ??= setupBufferListeners(
              page.client,
              page.buffers,
              this.options.consoleDomain,
              lease,
            );
            await dialogs.command(() => this.capture!);
            dialogs.assertCanDispatch();
            await initializePageSession(page);
            lease.throwIfAborted();
            dialogs.assertCanDispatch();
            for (const initialize of this.options.initializers ?? []) {
              dialogs.assertCanDispatch();
              await initialize(page);
            }
            lease.throwIfAborted();
            dialogs.assertCanDispatch();
            this.ready = true;
          }, false)
          .finally(() => {
            if (this.initializing === pending) this.initializing = undefined;
          });
        this.initializing = pending;
      }
      await dialogs.command(() => this.initializing!);
    } catch (error) {
      if (!dialogs.pending) {
        if (!dialogs.busy && (error as { code?: string })?.code === 'DIALOG_PENDING')
          return this.prepare();
        if (error instanceof Error && error.message === 'CDP command timeout: Page.enable') {
          throw new Error(
            'Page monitoring could not start. A native dialog opened before attachment may block Chrome; close it manually, then retry.',
            { cause: error },
          );
        }
        throw error;
      }
    }
    return page;
  }

  async invoke(
    entry: PageAction,
    data: Record<string, unknown>,
    source: ControlSource,
    options: {
      decorate?: boolean;
      deadline?: number;
      signal?: AbortSignal;
      assertSessionActive?: () => void;
    } = {},
  ): Promise<any> {
    if (this.closed) throw new Error('Page runtime is closed');
    if (this.uncertain)
      throw new Error('ENVIRONMENT_UNCONFIRMED: close this task page before continuing');
    const observed = this.lastRevocation;
    const previous = this.lease.signal;
    const renewing = previous.aborted;
    const invocation =
      options.signal && !renewing
        ? AbortSignal.any([previous, options.signal])
        : (options.signal ?? (renewing ? undefined : previous));
    if (invocation) await untilAborted(invocation, () => this.checkControl());
    else await this.checkControl();
    if (this.closed) throw new Error('Page runtime is closed');
    invocation?.throwIfAborted();
    if (this.lastRevocation && observed !== this.lastRevocation) throw this.lastRevocation.reason;
    if (this.lease.signal.aborted) {
      this.lease = new AbortController();
      this.page.hostSignal = this.lease.signal;
      this.page.buffers = createBuffers(this.page.tabId);
      this.capture = undefined;
      this.monitor = undefined;
      this.initializing = undefined;
      this.ready = false;
    }
    const lease = this.lease.signal;
    const signal = options.signal ? AbortSignal.any([lease, options.signal]) : lease;
    const { assertSessionActive } = options;
    const beforeInput =
      assertSessionActive && needsPageInteractionFocus(entry.name, data)
        ? () =>
            this.ensureBackgroundFocus(() => {
              try {
                signal.throwIfAborted();
                assertSessionActive();
                assertBrowserRequestDeadline(options.deadline);
              } catch (error) {
                throw asPageActionPreconditionError(error);
              }
              getCdpPageDialogs(this.page).assertCanDispatch();
            })
        : undefined;
    const environmentChange =
      entry.name === 'set_app_profile' || entry.name === 'set_device_emulation';
    let started = false;
    try {
      return await untilAborted(signal, async () => {
        // Preparation belongs to the lease so a caller's cancellation cannot poison it for other actions.
        await this.operations.run({ signal: lease, lease }, () => this.prepare());
        signal.throwIfAborted();
        return this.operations.run({ signal, lease, deadline: options.deadline }, async () => {
          started = true;
          const result = await executeCdpPageAction(this.page, entry, data, source, {
            ...options,
            beforeInput,
          });
          if (entry.name === 'set_timezone') this.timezoneChanged = result.enabled;
          return result;
        });
      });
    } catch (error) {
      if (this.options.assertControl && started && environmentChange) this.uncertain = true;
      throw error;
    }
  }

  dispose(cleanEnvironment = false): Promise<void> {
    if (this.disposal) return this.disposal;
    if (this.ended) return Promise.resolve();
    const controlled = !this.lease.signal.aborted;
    this.lease.abort(new Error('Page runtime disposed'));
    this.disposal = this.finish(controlled, cleanEnvironment);
    return this.disposal;
  }

  private async finish(controlled: boolean, cleanEnvironment: boolean): Promise<void> {
    try {
      if (!controlled || this.connection.closed) return;
      await this.options.assertControl?.();
      this.cleanup.signal.throwIfAborted();
      if (this.ended) return;
      await this.clearBackgroundFocus().catch(error => {
        console.warn('[cdp] Could not clear background page focus before detaching:', error);
      });
      if (cleanEnvironment) {
        const cleanup = AbortSignal.any([this.cleanup.signal, AbortSignal.timeout(5000)]);
        await this.operations.run({ signal: cleanup, lease: cleanup }, async () => {
          const page = this.page;
          const hadApp = isCdpAppProfileActive(page);
          await clearCdpAppProfile(page, false).catch(() => {});
          const hadShell = await clearCdpDeviceShell(page).catch(() => false);
          await releaseControlledIndicator(page).catch(() => {});
          if (page.emulation)
            await cdpSetDeviceEmulation(page, {
              tabId: page.tabId,
              enabled: false,
              reload: false,
            }).catch(() => {});
          if (this.timezoneChanged)
            await cdpSetTimezone(page, { tabId: page.tabId, timezone: '' }).catch(() => {});
          if (hadApp || hadShell) await page.client.sendCommand('Page.reload', {}).catch(() => {});
        });
        await this.options.assertControl?.();
      }
      this.cleanup.signal.throwIfAborted();
      if (this.sessionId && !this.ended) {
        await this.connection.sendCommand(
          'Target.detachFromTarget',
          { sessionId: this.sessionId },
          2000,
        );
      }
    } catch {
      // An owner can revoke access or close the target while cleanup is running.
    } finally {
      this.abandon();
    }
  }

  /** Drop local state immediately after target/connection loss without sending CDP commands. */
  abandon(): void {
    if (this.ended) return;
    this.ended = true;
    this.lease.abort(new Error('Page runtime closed'));
    this.cleanup.abort(this.lease.signal.reason);
    getCdpPageDialogs(this.page).invalidate();
    for (const remove of this.listeners) remove();
    clearCdpPageMocks(this.page);
    clearCdpNetworkControlState([this.page]);
    clearCdpFetchInterceptionState([this.page]);
    this.releaseTarget();
    try {
      if (this.options.assertControl) new NodePageRuntimeStore().release(this.options.runtimeOwner);
    } catch (error) {
      console.warn('[cdp] Could not release page runtime reference', error);
    } finally {
      try {
        this.options.onHostActivity?.(false);
      } finally {
        this.options.onClose?.();
      }
    }
  }
}

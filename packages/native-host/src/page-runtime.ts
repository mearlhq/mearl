import './cdp-backend/handlers.js';
import type { BrowserCapabilityAction } from '@mearl/browser-core';
import { getAction } from './cdp-backend/action-registry.js';
import { CdpClient, type CdpTransport } from './cdp-backend/client.js';
import { CdpPageRuntime } from './cdp-backend/page-runtime.js';
import { nativeCapabilities } from './native-capability-services.js';

export type { CdpTransport } from './cdp-backend/client.js';

export interface CdpPageRuntimeOptions {
  protocol: 'cdp';
  transport: CdpTransport;
  targetId: string;
  tabId: number;
  url: string;
  /** Use Console.messageAdded when the transport filters Runtime console events. */
  consoleDomain?: 'Runtime' | 'Console';
  assertControl(): Promise<void>;
  onHostActivity?(active: boolean): void;
}

export interface PageRuntime {
  readonly closed: boolean;
  invoke(
    action: string,
    data?: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<any>;
  suspend(): void;
  dispose(): Promise<void>;
}

export const CDP_PAGE_CAPTURE_ACTIONS = [
  'tab_checkpoint',
  'capture_checkpoint',
  'get_requests',
  'get_logs',
  'get_events',
] as const satisfies readonly BrowserCapabilityAction[];

export const CDP_PAGE_RUNTIME_ACTIONS = [
  ...CDP_PAGE_CAPTURE_ACTIONS,
  'page_snapshot',
  'page_frames',
  'page_eval',
  'page_call_tool',
  'page_click',
  'page_type',
  'page_press',
  'page_scroll',
  'page_hover',
  'page_drag',
  'page_wait',
  'page_navigate',
  'page_upload',
  'page_screenshot',
  'page_inspect',
  'set_device_emulation',
  'set_app_profile',
  'set_timezone',
] as const satisfies readonly BrowserCapabilityAction[];
const actions = new Set<string>(CDP_PAGE_RUNTIME_ACTIONS);

// One protocol reader and request-ID sequence per borrowed connection.
const connections = new WeakMap<
  CdpTransport,
  { client?: CdpClient; users: number; nextId: number }
>();

export async function createPageRuntime(options: CdpPageRuntimeOptions): Promise<PageRuntime> {
  if (options.protocol !== 'cdp') throw new Error('PageRuntime requires protocol "cdp"');
  if (!options.targetId || !Number.isSafeInteger(options.tabId) || options.tabId < 1)
    throw new Error('PageRuntime requires an authorized CDP target and a positive tabId');
  await options.assertControl();
  await nativeCapabilities.refresh();

  const connection = connections.get(options.transport) ?? { users: 0, nextId: 1 };
  connections.set(options.transport, connection);
  const client = (connection.client ??= CdpClient.fromTransport(
    options.transport,
    () => connection.nextId++,
  ));
  connection.users++;
  const release = () => {
    if (--connection.users === 0) {
      connection.client = undefined;
      client.close();
    }
  };
  let runtime: CdpPageRuntime | undefined;
  try {
    runtime = await CdpPageRuntime.attach(client, {
      ...options,
      runtimeOwner: { browser: client.identity, target: options.targetId, pid: process.pid },
      onClose: release,
    });
    await runtime.prepare();
  } catch (error) {
    if (runtime) await runtime.dispose(true);
    else release();
    throw error;
  }

  const page = runtime;
  return {
    get closed() {
      return page.closed;
    },
    async invoke(action, data = {}, invokeOptions) {
      if (!actions.has(action)) throw new Error(`Unsupported page runtime action: ${action}`);
      if (data.tabId !== undefined && data.tabId !== options.tabId)
        throw new Error('Page runtime target mismatch');
      const entry = getAction(action);
      if (entry?.session !== 'page') throw new Error(`Page handler unavailable: ${action}`);
      return page.invoke(entry, { ...data, tabId: options.tabId }, 'local', invokeOptions);
    },
    suspend: () => page.suspend(),
    dispose: () => page.dispose(true),
  };
}

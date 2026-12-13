import {
  isBrowserInstanceInvokeAction,
  type ToolboxJsonReply,
  type ToolboxResultChunk,
} from '@mearl/browser-core';
import { decodeBrowserTarget, encodeBrowserTarget, UnifiedClient } from '@mearl/client';
import { pluginPageResults, type PluginPageResults } from './plugin-page-results.js';

const BROWSER_INSTANCE_RESULT_SCOPE = 'browser_instances';

export interface BrowserInstanceInvokeClient {
  invoke: UnifiedClient['invoke'];
  disconnect: UnifiedClient['disconnect'];
}

export interface BrowserInstanceInvokeDependencies {
  createClient?: () => BrowserInstanceInvokeClient;
  results?: PluginPageResults;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export async function handleBrowserInstanceInvoke(
  data: Record<string, unknown>,
  dependencies: BrowserInstanceInvokeDependencies = {},
): Promise<ToolboxJsonReply | ToolboxResultChunk | { released: true }> {
  const results = dependencies.results ?? pluginPageResults;
  if (data.operation === 'result_chunk' || data.operation === 'result_release') {
    return results.read(BROWSER_INSTANCE_RESULT_SCOPE, data.operation, data);
  }
  if (data.operation !== 'invoke') {
    throw new Error('Invalid browser instance operation');
  }

  const browser = typeof data.browser === 'string' ? data.browser.trim() : '';
  if (!browser) throw new Error('browser is required');

  const action = data.action;
  if (!isBrowserInstanceInvokeAction(action)) {
    throw new Error(`Unsupported browser action: ${String(action ?? '')}`);
  }

  if (data.payload !== undefined && !isPlainRecord(data.payload)) {
    throw new Error('payload must be a JSON object');
  }
  const payload = (data.payload ?? {}) as Record<string, unknown>;

  if (action === 'browser_manage' && payload.operation !== 'release') {
    throw new Error('browser_manage in browser console only supports operation "release"');
  }

  const target = decodeBrowserTarget(browser);
  if (target?.connector) {
    throw new Error('Browser console only targets local browsers');
  }
  const pinnedBrowser = target ? browser : encodeBrowserTarget({ browser });

  const client = dependencies.createClient?.() ?? new UnifiedClient();
  try {
    const result = await client.invoke(action, payload, {
      browser: pinnedBrowser,
      local: true,
    });
    return results.wrap(BROWSER_INSTANCE_RESULT_SCOPE, result);
  } finally {
    client.disconnect();
  }
}

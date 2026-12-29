import { BundleError } from './bundle.js';
import type { JsonObject } from './types.js';

export type BuiltinBrowserViewSlot =
  'requestImport' | 'requestCases' | 'captureLauncher' | 'captureController';
export type BrowserViewSlot = BuiltinBrowserViewSlot | (string & {});
export const ALLOWED_BROWSER_VIEW_URL_SCHEMES = ['itms-services:'] as const;
export type BrowserViewAllowedUrlScheme = (typeof ALLOWED_BROWSER_VIEW_URL_SCHEMES)[number];
export interface BrowserViewTransport {
  kind: 'websocket' | 'eventSource';
  setting: string;
}
export interface BrowserViewBootstrap {
  locale: string;
  context: JsonObject;
  preferences: JsonObject;
}

function invalid(message: string): never {
  throw new BundleError('BUNDLE_INVALID', message);
}
export function isResidentBrowserView(slot: string, definition?: { resident?: boolean }): boolean {
  return definition?.resident ?? slot === 'captureController';
}
export function validateBrowserViewOpenUrl(
  value: unknown,
  allowedSchemes: readonly string[] = [],
): string {
  if (typeof value !== 'string') throw new Error('Expected an HTTP(S) link');
  const url = new URL(value);
  if (url.protocol === 'https:' || url.protocol === 'http:') {
    if (url.username || url.password)
      throw new Error('Expected an HTTP(S) link without credentials');
    return url.href;
  }
  if (url.protocol === 'itms-services:' && allowedSchemes.includes('itms-services:')) {
    const manifestUrl = url.searchParams.get('url');
    let parsedManifest: URL;
    try {
      parsedManifest = new URL(manifestUrl ?? '');
    } catch {
      throw new Error('Invalid installer URL');
    }
    let paramCount = 0;
    url.searchParams.forEach(() => {
      paramCount++;
    });
    if (
      !url.href.startsWith('itms-services://?') ||
      url.hostname ||
      url.pathname ||
      url.hash ||
      paramCount !== 2 ||
      url.searchParams.get('action') !== 'download-manifest' ||
      parsedManifest.protocol !== 'https:' ||
      parsedManifest.username ||
      parsedManifest.password
    )
      throw new Error('Invalid installer URL');
    return url.href;
  }
  throw new Error('Expected an HTTP(S) link without credentials');
}

/** Serialized before the view bundle; only its parent receives this private port. */
function installBrowserViewBridge() {
  let connected = false;
  let closed = false;
  let serial = 0;
  let port: MessagePort;
  let resolveReady: (value: unknown) => void;
  let rejectReady: (error: Error) => void;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  void ready.catch(() => {});
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const listeners = new Set<(value: unknown) => void>();
  const eventListeners = new Set<(value: unknown) => void>();
  const handlers = new Map<string, (input: unknown) => unknown>();
  const call = async (method: string, input: unknown = {}) => {
    await ready;
    if (!connected) throw new Error('Browser view is closed');
    const value = JSON.parse(JSON.stringify(input));
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        port.postMessage({ type: 'view-call', id, method, input: value });
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  };
  Object.defineProperty(window, 'mearlView', {
    value: Object.freeze({
      ready: () => ready,
      call,
      handle: (method: string, handler: (input: unknown) => unknown) => {
        if (
          typeof method !== 'string' ||
          !/^[a-z][a-zA-Z0-9_.-]{0,79}$/.test(method) ||
          typeof handler !== 'function' ||
          handlers.has(method)
        )
          throw new Error('Invalid or duplicate browser view command');
        handlers.set(method, handler);
        return () => {
          if (handlers.get(method) === handler) handlers.delete(method);
        };
      },
      onEvent: (listener: (value: unknown) => void) => {
        eventListeners.add(listener);
        return () => eventListeners.delete(listener);
      },
      onContext: (listener: (value: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }),
  });
  window.addEventListener('message', event => {
    if (
      event.source !== window.parent ||
      event.data?.type !== 'mearl-plugin-connect' ||
      !event.ports[0] ||
      connected ||
      closed
    )
      return;
    connected = true;
    port = event.ports[0];
    port.onmessage = event => {
      const value = event.data;
      if (value?.type === 'view-command' && Number.isSafeInteger(value.id) && value.id > 0) {
        const handler = handlers.get(value.method);
        void Promise.resolve()
          .then(() => {
            if (!handler) throw new Error('Unknown browser view command');
            return handler(value.input);
          })
          .then(
            result => {
              if (connected)
                port.postMessage({
                  type: 'view-command-result',
                  id: value.id,
                  success: true,
                  value: result,
                });
            },
            error => {
              if (connected)
                port.postMessage({
                  type: 'view-command-result',
                  id: value.id,
                  success: false,
                  error: error instanceof Error ? error.message : String(error),
                });
            },
          );
        return;
      }
      if (value?.type === 'view-init') {
        resolveReady(value.bootstrap);
        return;
      }
      if (value?.type === 'view-event') {
        for (const listener of eventListeners) listener(value.event);
        return;
      }
      if (value?.type === 'view-context') {
        for (const listener of listeners) listener(value.context);
        return;
      }
      if (value?.type === 'view-key' && value.key === 'Escape') {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
        return;
      }
      if (value?.type === 'view-close') {
        connected = false;
        closed = true;
        rejectReady(new Error('Browser view is closed'));
        for (const request of pending.values()) request.reject(new Error('Browser view is closed'));
        pending.clear();
        port.close();
        return;
      }
      if (value?.type !== 'view-result' || !Number.isSafeInteger(value.id)) return;
      const request = pending.get(value.id);
      if (!request) return;
      pending.delete(value.id);
      if (value.success === true) request.resolve(value.value);
      else
        request.reject(
          new Error(typeof value.error === 'string' ? value.error : 'Browser view request failed'),
        );
    };
    port.start();
    port.postMessage({ type: 'view-ready' });
  });
  window.parent.postMessage({ type: 'mearl-plugin-ready' }, '*');
}

export function buildBrowserViewPage(html: string): string {
  if (typeof html !== 'string' || !html.trim()) invalid('Browser view entry must not be empty');
  const policy =
    "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><script>(${installBrowserViewBridge.toString()})();</script>${html}<style data-mearl-view-surface>html,body{background:transparent!important}</style>`;
}

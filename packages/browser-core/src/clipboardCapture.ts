export type PageClickClipboardSource =
  'clipboard-writeText' | 'clipboard-write' | 'execCommand-copy';

export interface PageClickClipboardCapture {
  text: string;
  source: PageClickClipboardSource;
}

export const PAGE_CLICK_CLIPBOARD_WAIT_MS = 300;

const CAPTURE_STORE_KEY = '__mearlClipboardCapture';

/**
 * Build a main-world expression that intercepts clipboard writes during a click
 * without mutating the OS clipboard or requiring document focus.
 */
export function buildClipboardCaptureInstallExpression(captureId: string): string {
  const idLiteral = JSON.stringify(captureId);
  const storeKeyLiteral = JSON.stringify(CAPTURE_STORE_KEY);
  return `(() => {
    const storeKey = ${storeKeyLiteral};
    const captureId = ${idLiteral};
    let store = globalThis[storeKey];
    if (!store || typeof store !== 'object') {
      store = Object.create(null);
      Object.defineProperty(globalThis, storeKey, {
        value: store,
        configurable: true,
        writable: true,
        enumerable: false,
      });
    }

    let captured = null;
    let resolveFirst = null;
    const firstCapture = new Promise(resolve => {
      resolveFirst = resolve;
    });
    const pendingReads = [];
    const restores = [];

    const record = (text, source) => {
      if (captured !== null) return;
      captured = { text: String(text ?? ''), source };
      if (resolveFirst) {
        const done = resolveFirst;
        resolveFirst = null;
        done(captured);
      }
    };

    const patchProperty = (target, prop, value) => {
      if (!target) return;
      const ownDesc = Object.getOwnPropertyDescriptor(target, prop);
      try {
        Object.defineProperty(target, prop, {
          value,
          configurable: true,
          writable: true,
        });
        restores.push(() => {
          try {
            if (ownDesc) {
              Object.defineProperty(target, prop, ownDesc);
            } else {
              delete target[prop];
            }
          } catch {}
        });
      } catch {}
    };

    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
    if (clipboard) {
      patchProperty(clipboard, 'writeText', function (text) {
        record(String(text ?? ''), 'clipboard-writeText');
        return Promise.resolve();
      });
      patchProperty(clipboard, 'write', function (items) {
        const list = Array.isArray(items) ? items : items ? Array.from(items) : [];
        const pending = (async () => {
          for (const item of list) {
            if (!item || typeof item.getType !== 'function') continue;
            const types = Array.isArray(item.types) ? item.types : [];
            if (!types.includes('text/plain')) continue;
            const blob = await item.getType('text/plain');
            if (blob && typeof blob.text === 'function') {
              record(await blob.text(), 'clipboard-write');
              return;
            }
          }
        })().catch(() => {});
        pendingReads.push(pending);
        return Promise.resolve();
      });
    }

    if (typeof document !== 'undefined') {
      const origExecCommand =
        typeof document.execCommand === 'function' ? document.execCommand.bind(document) : null;
      patchProperty(document, 'execCommand', function (commandId, showUI, value) {
        if (typeof commandId === 'string' && commandId.toLowerCase() === 'copy') {
          let eventText = null;
          const dataMap = Object.create(null);
          const clipboardData = {
            setData(type, val) {
              const key = String(type || '').toLowerCase();
              const str = String(val ?? '');
              dataMap[key] = str;
              if (key === 'text/plain' || key === 'text') eventText = str;
            },
            getData(type) {
              const key = String(type || '').toLowerCase();
              return dataMap[key] ?? '';
            },
            clearData(type) {
              if (!type) {
                for (const key of Object.keys(dataMap)) delete dataMap[key];
                eventText = null;
              } else {
                const key = String(type).toLowerCase();
                delete dataMap[key];
                if (key === 'text/plain' || key === 'text') eventText = null;
              }
            },
          };
          const copyEvent = new Event('copy', { bubbles: true, cancelable: true });
          try {
            Object.defineProperty(copyEvent, 'clipboardData', { value: clipboardData });
          } catch {}
          const target = document.activeElement || document.body || document;
          target.dispatchEvent(copyEvent);
          if (eventText !== null) {
            record(eventText, 'execCommand-copy');
            return true;
          }
          const active = document.activeElement;
          let selected = '';
          if (
            active &&
            (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') &&
            typeof active.value === 'string' &&
            typeof active.selectionStart === 'number' &&
            typeof active.selectionEnd === 'number'
          ) {
            selected = active.value.slice(active.selectionStart, active.selectionEnd);
          }
          if (selected.length === 0) {
            const selection =
              typeof window !== 'undefined' && window.getSelection ? window.getSelection() : null;
            selected = selection ? selection.toString() : '';
          }
          if (selected.length > 0) {
            record(selected, 'execCommand-copy');
            return true;
          }
          return false;
        }
        return origExecCommand ? origExecCommand(commandId, showUI, value) : false;
      });
    }

    store[captureId] = {
      getCaptured: () => captured,
      firstCapture,
      pendingReads,
      cleanup: () => {
        for (let i = restores.length - 1; i >= 0; i--) {
          restores[i]();
        }
        restores.length = 0;
        delete store[captureId];
        if (Object.keys(store).length === 0) {
          try {
            delete globalThis[storeKey];
          } catch {}
        }
      },
    };
    return true;
  })()`;
}

/**
 * Build a main-world expression that waits briefly for an async clipboard write,
 * restores all patched APIs, and returns the captured clipboard text if any.
 */
export function buildClipboardCaptureFinishExpression(
  captureId: string,
  waitMs = PAGE_CLICK_CLIPBOARD_WAIT_MS,
): string {
  const idLiteral = JSON.stringify(captureId);
  const storeKeyLiteral = JSON.stringify(CAPTURE_STORE_KEY);
  const clampedWaitMs = Math.max(0, Math.min(2000, Math.floor(waitMs)));
  return `(async () => {
    const store = globalThis[${storeKeyLiteral}];
    const state = store && store[${idLiteral}];
    if (!state) return null;
    const waitMs = ${clampedWaitMs};
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    try {
      if (!state.getCaptured() && waitMs > 0) {
        await Promise.race([state.firstCapture, sleep(waitMs)]);
      }
      if (!state.getCaptured() && state.pendingReads.length > 0) {
        await Promise.race([Promise.allSettled(state.pendingReads), sleep(Math.max(waitMs, 100))]);
      }
      return state.getCaptured();
    } finally {
      state.cleanup();
    }
  })()`;
}

const VALID_CLIPBOARD_SOURCES = new Set<PageClickClipboardSource>([
  'clipboard-writeText',
  'clipboard-write',
  'execCommand-copy',
]);

export function normalizePageClickClipboardCapture(
  value: unknown,
): PageClickClipboardCapture | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as { text?: unknown; source?: unknown };
  if (
    typeof candidate.text === 'string' &&
    typeof candidate.source === 'string' &&
    VALID_CLIPBOARD_SOURCES.has(candidate.source as PageClickClipboardSource)
  ) {
    return {
      text: candidate.text,
      source: candidate.source as PageClickClipboardSource,
    };
  }
  return undefined;
}

/**
 * Shared install → click → collect/cleanup lifecycle for Extension and CDP backends.
 */
export async function runWithClipboardCapture<T extends Record<string, any>>(options: {
  enabled: boolean;
  evaluate: (expression: string) => Promise<unknown>;
  run: () => Promise<T>;
}): Promise<T> {
  if (!options.enabled) return options.run();
  const captureId = `cc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let installed = false;
  try {
    installed =
      (await options.evaluate(buildClipboardCaptureInstallExpression(captureId))) === true;
  } catch {
    installed = false;
  }
  let clickResult: T;
  try {
    clickResult = await options.run();
  } catch (error) {
    if (installed) {
      await options.evaluate(buildClipboardCaptureFinishExpression(captureId, 0)).catch(() => {});
    }
    throw error;
  }
  if (!installed) return clickResult;
  const rawClipboard = await options
    .evaluate(buildClipboardCaptureFinishExpression(captureId))
    .catch(() => null);
  const clipboard = normalizePageClickClipboardCapture(rawClipboard);
  return clipboard ? { ...clickResult, clipboard } : clickResult;
}

/**
 * Visual indicator for controlled pages in CDP mode.
 *
 * Shares the same Mearl favicon variants as extension mode: local operations show a green dot badge and cloud operations
 * show a purple cloud badge. Icons are inlined into the new-document script as data URLs, so no extension resources or network are needed.
 *
 * Injection uses Page.addScriptToEvaluateOnNewDocument + runImmediately: the script stays
 * active across navigations for the PageSession's lifetime; when the control source changes, the script is replaced and the current document updated immediately.
 */

import { createControlledFaviconDataUrl, type ControlSource } from '@mearl/browser-core';
import type { PageSession } from './cdp-session.js';
import { ensureCdpDomain } from './domain-manager.js';

interface InjectedIndicator {
  identifier: string | null;
  controlSource: ControlSource;
}

/** page session → current cross-navigation script and its control source */
const injectedSessions = new WeakMap<PageSession, InjectedIndicator>();
/** Switching and releasing are serialized per session so every cross-navigation script identifier is reclaimed. */
const indicatorQueues = new WeakMap<PageSession, Promise<void>>();

function enqueueIndicatorOperation(
  session: PageSession,
  operation: () => Promise<void>,
): Promise<void> {
  const queued = (indicatorQueues.get(session) ?? Promise.resolve())
    .catch(() => {})
    .then(operation);
  indicatorQueues.set(session, queued);
  return queued.finally(() => {
    if (indicatorQueues.get(session) === queued) {
      indicatorQueues.delete(session);
    }
  });
}

function createFaviconScript(controlSource: ControlSource): string {
  const iconDataUrl = createControlledFaviconDataUrl(controlSource);
  return `(() => {
  if (window !== window.top) return;
  const ICON = ${JSON.stringify(iconDataUrl)};
  const existing = window.__mearlControlledFavicon__;
  if (existing && typeof existing === 'object') {
    existing.iconHref = ICON;
    document.querySelectorAll('link[data-mearl-favicon]').forEach(link => {
      link.href = ICON;
    });
    if (typeof existing.apply === 'function') {
      existing.apply();
      return;
    }
    if (existing.observer) existing.observer.disconnect();
  }
  const state = {
    originalIcons: [],
    capturedIcons: false,
    iconHref: ICON,
    apply: null,
    observer: null,
    onReady: null,
  };
  window.__mearlControlledFavicon__ = state;
  const apply = () => {
    const head = document.head;
    if (!head) return;
    const pageIcons = Array.from(
      document.querySelectorAll('link[rel~="icon"]:not([data-mearl-favicon])')
    );
    if (!state.capturedIcons && pageIcons.length > 0) {
      state.originalIcons = pageIcons.map(link => link.cloneNode(true));
      state.capturedIcons = true;
    }
    for (const link of pageIcons) {
      link.remove();
    }
    if (!head.querySelector('link[data-mearl-favicon]')) {
      const link = document.createElement('link');
      link.rel = 'icon';
      link.href = state.iconHref;
      link.setAttribute('data-mearl-favicon', '');
      head.appendChild(link);
    }
  };
  state.apply = apply;
  const start = () => {
    apply();
    state.observer = new MutationObserver(apply);
    state.observer.observe(document, { childList: true, subtree: true });
  };
  if (document.head) {
    start();
  } else {
    state.onReady = start;
    document.addEventListener('DOMContentLoaded', start, { once: true });
  }
})();`;
}

const RESTORE_FAVICON_SCRIPT = `(() => {
  if (window !== window.top) return;
  const state = window.__mearlControlledFavicon__;
  if (state && typeof state === 'object' && state.observer) {
    state.observer.disconnect();
  }
  if (state && typeof state === 'object' && state.onReady) {
    document.removeEventListener('DOMContentLoaded', state.onReady);
  }
  document.querySelectorAll('link[data-mearl-favicon]').forEach(link => link.remove());
  if (state && typeof state === 'object' && document.head) {
    for (const icon of state.originalIcons || []) document.head.appendChild(icon);
  }
  delete window.__mearlControlledFavicon__;
})();`;

/**
 * Ensures the controlled indicator is injected into this page session. Idempotent for the same source; when the source changes the cross-navigation script is replaced and
 * runImmediately updates the current document synchronously. Any error never blocks the agent action itself.
 */
export async function ensureControlledIndicator(
  session: PageSession,
  controlSource: ControlSource = 'local',
): Promise<void> {
  return enqueueIndicatorOperation(session, async () => {
    const current = injectedSessions.get(session);
    if (current?.controlSource === controlSource) return;

    injectedSessions.set(session, { identifier: null, controlSource });
    try {
      await ensureCdpDomain(session.client, 'Page');
      if (current?.identifier) {
        await session.client
          .sendCommand('Page.removeScriptToEvaluateOnNewDocument', {
            identifier: current.identifier,
          })
          .catch(() => {});
      }
      const result = await session.client.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source: createFaviconScript(controlSource),
        runImmediately: true,
      });
      injectedSessions.set(session, {
        identifier: result?.identifier ?? null,
        controlSource,
      });
    } catch {
      injectedSessions.delete(session);
    }
  });
}

/** Used when releasing browser control: stops cross-navigation injection and restores the current document's favicon. */
export async function releaseControlledIndicator(session: PageSession): Promise<void> {
  return enqueueIndicatorOperation(session, async () => {
    const current = injectedSessions.get(session);
    injectedSessions.delete(session);

    if (current?.identifier) {
      await session.client
        .sendCommand('Page.removeScriptToEvaluateOnNewDocument', {
          identifier: current.identifier,
        })
        .catch(() => {});
    }
    await session.client
      .sendCommand('Runtime.evaluate', { expression: RESTORE_FAVICON_SCRIPT })
      .catch(() => {});
  });
}

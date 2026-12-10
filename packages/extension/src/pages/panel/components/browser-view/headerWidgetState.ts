import {
  BrowserBundleStore,
  selectHeaderWidgets,
  type SelectedHeaderWidget,
} from '@mearl/preset/bundles';
import { useEffect, useState } from 'react';
import { BROWSER_REQUEST_UI_CHANGED } from '../../../../shared/browserRequestUi';

export interface HeaderWidgetState {
  loaded: boolean;
  widgets: SelectedHeaderWidget[];
  presetRevision: string | null;
}

let current: HeaderWidgetState = { loaded: false, widgets: [], presetRevision: null };
let inFlight: Promise<void> | undefined;
const listeners = new Set<() => void>();
let listening = false;
let dirty = false;

export async function refreshHeaderWidgets(): Promise<void> {
  if (inFlight) {
    dirty = true;
    return inFlight;
  }
  inFlight = (async () => {
    do {
      dirty = false;
      try {
        const stored = await new BrowserBundleStore({ mearlApiVersion: '1.0.0' }).list();
        if (
          stored.activationError ||
          stored.errors.some(error =>
            Object.hasOwn(stored.activation?.snapshot.bundleRevisions ?? {}, error.id),
          )
        )
          throw new Error('The header widget graph is unavailable');
        current = {
          loaded: true,
          widgets: selectHeaderWidgets(stored.bundles, '1.0.0'),
          presetRevision: stored.activeRevision,
        };
      } catch {
        current = { ...current, loaded: true };
      }
      for (const listener of listeners) listener();
    } while (dirty);
  })().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

export function useHeaderWidgets(): HeaderWidgetState {
  const [snapshot, setSnapshot] = useState(current);
  useEffect(() => {
    const listener = () => setSnapshot(current);
    listeners.add(listener);
    if (!listening) {
      listening = true;
      chrome.runtime.onMessage?.addListener(message => {
        if (message?.action === BROWSER_REQUEST_UI_CHANGED) void refreshHeaderWidgets();
      });
    }
    listener();
    if (!current.loaded) void refreshHeaderWidgets();
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return snapshot;
}

export function resetHeaderWidgetsForTest(): void {
  current = { loaded: false, widgets: [], presetRevision: null };
  inFlight = undefined;
  dirty = false;
}

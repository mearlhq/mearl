import { createHash } from 'node:crypto';
import { statSync, utimesSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname } from 'node:path';
import {
  claimRecord,
  keyedConfigFile,
  pruneStaleRecords,
  readRecord,
  type DaemonRecord,
} from '@mearl/daemon-core';
import type { BrowserSource } from '@mearl/browser-core';
import { decodeBrowserTarget, GLOBAL_BROWSER_PREFIX, type BrowserTarget } from './browserTarget.js';

const BROWSER_ROUTE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const BROWSER_ROUTE_MAX_ENTRIES = 500;
const BROWSER_ROUTE_TOUCH_INTERVAL_MS = 24 * 60 * 60 * 1000;
let routesPrunedThisProcess = false;

function touchRouteIfOld(file: string): void {
  try {
    const now = Date.now();
    if (now - statSync(file).mtimeMs >= BROWSER_ROUTE_TOUCH_INTERVAL_MS) {
      const current = new Date(now);
      utimesSync(file, current, current);
    }
  } catch {
    // Best-effort LRU refresh; lookup still succeeds if mtime cannot be updated.
  }
}

interface BrowserRouteRecord extends DaemonRecord {
  scope: string;
  target: BrowserTarget;
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function isShortBrowserId(id: string | undefined): id is `b_${string}` {
  return typeof id === 'string' && /^b_[0-9a-f]{15}$/.test(id);
}

export interface BrowserSelectorCandidate {
  browserId: string;
  name: string;
  source?: BrowserSource;
  status: string;
}

export function findBrowserMatches<T extends BrowserSelectorCandidate>(
  browsers: readonly T[],
  selector: string,
  routes?: Pick<BrowserRoutes, 'get'>,
  exactOnly = false,
): T[] {
  const query = selector.trim();
  const normalized = query.toLowerCase();
  if (isShortBrowserId(normalized))
    return browsers.filter(browser => browser.browserId === normalized);
  const targetFor = (browser: T) =>
    routes?.get(browser.browserId) ?? decodeBrowserTarget(browser.browserId);
  if (normalized.startsWith(GLOBAL_BROWSER_PREFIX)) {
    const target = decodeBrowserTarget(query);
    if (!target) return [];
    return browsers.filter(browser => {
      const route = targetFor(browser);
      return route?.browser === target.browser && route.connector === target.connector;
    });
  }
  const candidates = browsers.map(browser => {
    const prefix =
      browser.source?.kind === 'local'
        ? '[this machine] '
        : browser.source?.kind === 'remote'
          ? `[${browser.source.connectorName}] `
          : '';
    const selectors = [
      browser.browserId,
      targetFor(browser)?.browser,
      browser.name,
      prefix + browser.name,
    ].map(value => value?.toLowerCase());
    return { browser, selectors };
  });
  const exact = candidates.filter(({ selectors }) => selectors.includes(normalized));
  return (
    exact.length || exactOnly
      ? exact
      : candidates.filter(({ selectors }) => selectors.some(value => value?.includes(normalized)))
  ).map(({ browser }) => browser);
}

function routeId(scope: string, { browser, connector }: BrowserTarget): string {
  return `b_${hash([scope, connector ?? null, browser]).slice(0, 15)}`;
}

function localRouteScope(): string {
  return hash(['local', hostname(), process.env.MEARL_SOCKET_PATH ?? '']);
}

/** Deterministic global short ID (`b_...`) for a local browserId, matching `browser_list`. */
export function localBrowserShortId(browserId: string): string {
  return routeId(localRouteScope(), { browser: browserId });
}

/** The index stores routing coordinates only. Browser liveness is checked by the target host. */
export class BrowserRoutes {
  private readonly localScope = localRouteScope();
  private readonly remoteScope: string | undefined;
  private readonly targets = new Map<string, BrowserTarget>();

  constructor(serverUrl?: string) {
    this.remoteScope = serverUrl ? hash(['remote', serverUrl]) : undefined;
  }

  get(id: string): BrowserTarget | undefined {
    const cached = this.targets.get(id);
    if (cached) return cached;
    const file = keyedConfigFile('browser-routes', id);
    const record = readRecord<BrowserRouteRecord>(file);
    const target = record?.target;
    if (
      !target ||
      typeof target.browser !== 'string' ||
      !target.browser ||
      (target.connector !== undefined &&
        (typeof target.connector !== 'string' || !target.connector)) ||
      record.scope !== (target.connector ? this.remoteScope : this.localScope) ||
      routeId(record.scope, target) !== id
    ) {
      return undefined;
    }
    touchRouteIfOld(file);
    this.targets.set(id, target);
    return target;
  }

  remember(target: BrowserTarget): string {
    const scope = target.connector ? this.remoteScope : this.localScope;
    if (!scope) throw new Error('A remote browser route requires a cloud server');
    const id = routeId(scope, target);
    let existing = this.get(id);
    if (!existing) {
      try {
        const file = keyedConfigFile('browser-routes', id);
        if (!claimRecord(file, { pid: process.pid, scope, target })) {
          existing = this.get(id);
        } else if (!routesPrunedThisProcess) {
          routesPrunedThisProcess = true;
          pruneStaleRecords(dirname(file), {
            maxAgeMs: BROWSER_ROUTE_MAX_AGE_MS,
            maxEntries: BROWSER_ROUTE_MAX_ENTRIES,
            isLive: () => false,
            exclude: [file],
          });
        }
      } catch {
        // Discovery can still resolve the target when the index cannot be written.
      }
    }
    if (
      existing &&
      (existing.browser !== target.browser || existing.connector !== target.connector)
    )
      throw new Error(`Browser ID collision: ${id}`);
    this.targets.set(id, target);
    return id;
  }
}

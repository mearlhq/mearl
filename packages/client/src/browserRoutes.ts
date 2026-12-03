import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { claimRecord, keyedConfigFile, readRecord, type DaemonRecord } from '@mearl/daemon-core';
import type { BrowserSource } from '@mearl/browser-core';
import { decodeBrowserTarget, GLOBAL_BROWSER_PREFIX, type BrowserTarget } from './browserTarget.js';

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

/** The index stores routing coordinates only. Browser liveness is checked by the target host. */
export class BrowserRoutes {
  private readonly localScope = hash(['local', hostname(), process.env.MEARL_SOCKET_PATH ?? '']);
  private readonly remoteScope: string | undefined;
  private readonly targets = new Map<string, BrowserTarget>();

  constructor(serverUrl?: string) {
    this.remoteScope = serverUrl ? hash(['remote', serverUrl]) : undefined;
  }

  get(id: string): BrowserTarget | undefined {
    const cached = this.targets.get(id);
    if (cached) return cached;
    const record = readRecord<BrowserRouteRecord>(keyedConfigFile('browser-routes', id));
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
        if (!claimRecord(file, { pid: process.pid, scope, target })) existing = this.get(id);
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

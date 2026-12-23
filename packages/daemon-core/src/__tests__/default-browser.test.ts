import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearDefaultBrowser,
  compareBrowserPriority,
  readDefaultBrowser,
  writeDefaultBrowser,
} from '../default-browser.js';

describe('default browser persistence', () => {
  let homeDir: string;

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), 'mearl-default-browser-'));
    vi.stubEnv('HOME', homeDir);
    vi.stubEnv('USERPROFILE', homeDir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(homeDir, { recursive: true, force: true });
  });

  it('persists, updates, and clears the default browser id', () => {
    expect(readDefaultBrowser()).toBeUndefined();

    writeDefaultBrowser('  chrome-work  ');
    expect(readDefaultBrowser()).toBe('chrome-work');

    writeDefaultBrowser('edge-personal');
    expect(readDefaultBrowser()).toBe('edge-personal');

    clearDefaultBrowser();
    expect(readDefaultBrowser()).toBeUndefined();
  });

  it('clears the persisted file when writing an empty selector', () => {
    writeDefaultBrowser('chrome-work');
    writeDefaultBrowser('   ');
    expect(readDefaultBrowser()).toBeUndefined();
  });
});

describe('compareBrowserPriority', () => {
  it('ranks regular browsers ahead of managed, provider, and attached CDP browsers', () => {
    const candidates = [
      {
        browserId: 'cdp',
        transport: 'cdp',
        ownership: 'attached',
        startedAt: '2026-01-01T00:00:01.000Z',
        lastFocusedAt: -1,
      },
      {
        browserId: 'provider:ego:space-1',
        transport: 'provider',
        startedAt: '2026-01-01T00:00:02.000Z',
        lastFocusedAt: 999999,
      },
      {
        browserId: 'managed:local-1',
        transport: 'cdp',
        startedAt: '2026-01-01T00:00:03.000Z',
        lastFocusedAt: 888888,
      },
      {
        browserId: 'chrome-b',
        transport: 'extension',
        startedAt: '2026-01-01T00:00:05.000Z',
        lastFocusedAt: 9999999,
      },
      {
        browserId: 'chrome-a',
        transport: 'extension',
        startedAt: '2026-01-01T00:00:04.000Z',
        lastFocusedAt: 1,
      },
    ];

    expect([...candidates].sort(compareBrowserPriority).map(item => item.browserId)).toEqual([
      'chrome-a',
      'chrome-b',
      'managed:local-1',
      'provider:ego:space-1',
      'cdp',
    ]);
  });

  it('breaks ties deterministically by browserId when startedAt is absent', () => {
    const a = { browserId: 'chrome-b', transport: 'extension' };
    const b = { browserId: 'chrome-a', transport: 'extension' };
    expect(compareBrowserPriority(a, b)).toBeGreaterThan(0);
    expect(compareBrowserPriority(b, a)).toBeLessThan(0);
    expect([a, b].sort(compareBrowserPriority).map(item => item.browserId)).toEqual([
      'chrome-a',
      'chrome-b',
    ]);
  });
});

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizePluginToolboxContribution } from '../pluginRegistry.js';
import { buildPluginPageBundle } from '../pluginPageBundle.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('toolbox.page.components contract', () => {
  it('validates opt-in host-overlay components with or without runtime: preact', () => {
    const plainHtml = normalizePluginToolboxContribution({
      version: 1,
      title: 'Capture',
      page: {
        type: 'sandbox',
        components: ['request-inspector'],
        entry: 'assets/toolbox/index.html',
        commands: ['status'],
      },
    });
    expect(plainHtml?.page.components).toEqual(['request-inspector']);
    expect(plainHtml?.page.runtime).toBeUndefined();

    const withPreact = normalizePluginToolboxContribution({
      version: 1,
      title: 'Capture',
      page: {
        type: 'sandbox',
        runtime: 'preact',
        components: ['json-tree', 'code-editor', 'request-inspector'],
        entry: 'assets/toolbox/index.html',
        commands: ['status'],
      },
    });
    expect(withPreact?.page.components).toEqual(['json-tree', 'code-editor', 'request-inspector']);

    expect(() =>
      normalizePluginToolboxContribution({
        version: 1,
        title: 'Capture',
        page: {
          type: 'sandbox',
          components: [],
          entry: 'assets/toolbox/index.html',
          commands: ['status'],
        },
      }),
    ).toThrow('non-empty array');

    expect(() =>
      normalizePluginToolboxContribution({
        version: 1,
        title: 'Capture',
        page: {
          type: 'sandbox',
          components: ['json-tree', 'json-tree'],
          entry: 'assets/toolbox/index.html',
          commands: ['status'],
        },
      }),
    ).toThrow('must not contain duplicates');

    expect(() =>
      normalizePluginToolboxContribution({
        version: 1,
        title: 'Capture',
        page: {
          type: 'sandbox',
          components: ['unknown-widget'],
          entry: 'assets/toolbox/index.html',
          commands: ['status'],
        },
      }),
    ).toThrow('unsupported component');
  });

  it('exposes host-overlay mountComponent bridge in PAGE_BRIDGE_SCRIPT without sandbox bundle injection', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mearl-toolbox-components-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'assets/toolbox'), { recursive: true });
    const entry = join(dir, 'scripts/main.mjs');
    writeFileSync(entry, 'export default function register() {}');
    writeFileSync(
      join(dir, 'assets/toolbox/index.html'),
      '<!doctype html><html><head><title>Test</title></head><body></body></html>',
    );

    const bundle = buildPluginPageBundle(entry, 'assets/toolbox/index.html');
    expect(bundle.content).toContain('mountComponent');
    expect(bundle.content).toContain('host-component-mount');
    expect(bundle.content).toContain('host-component-position');
    expect(bundle.content).toContain('host-component-event-result');
    expect(bundle.content).toContain('componentPositions');
    expect(bundle.content).not.toContain('__mearlToolboxComponents');
  });
});

import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getPluginPermissions,
  hasPluginPermission,
  registerPlugin,
  setPluginGrantedPermissions,
  unregisterPlugin,
} from '../pluginRegistry.js';

const tempDirs: string[] = [];
const originalHome = process.env.HOME;

function createTempPlugin(root: string, name: string, permissions?: string[]): string {
  const skillDir = join(root, name);
  mkdirSync(join(skillDir, 'scripts'), { recursive: true });
  mkdirSync(join(skillDir, 'assets', 'toolbox'), { recursive: true });
  writeFileSync(join(skillDir, 'assets', 'toolbox', 'index.html'), '<html><body>ok</body></html>');
  const entry = join(skillDir, 'scripts', 'main.mjs');
  writeFileSync(
    entry,
    `export const name = ${JSON.stringify(name)};\nexport const toolbox = ${JSON.stringify({
      version: 1,
      title: 'Demo',
      ...(permissions ? { permissions } : {}),
      page: { type: 'sandbox', entry: 'assets/toolbox/index.html', commands: ['ping'] },
    })};\nexport default app => { app.command('ping', () => ({ ok: true })); };\n`,
  );
  return entry;
}

afterEach(() => {
  process.env.HOME = originalHome;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('host-managed plugin permissions', () => {
  it('stores grants bound to plugin entry, enforces declared scope, and clears on uninstall or rebind', () => {
    const home = mkdtempSync(join(tmpdir(), 'mearl-plugin-perms-'));
    tempDirs.push(home);
    process.env.HOME = home;

    const entryA = createTempPlugin(home, 'demo-tool', ['cookies.read']);
    registerPlugin('demo', entryA, 'Demo', {
      toolbox: {
        version: 1,
        title: 'Demo',
        permissions: ['cookies.read'],
        page: { type: 'sandbox', entry: 'assets/toolbox/index.html', commands: ['ping'] },
      },
    });

    expect(getPluginPermissions('demo')).toEqual({
      requested: ['cookies.read'],
      granted: [],
    });
    expect(hasPluginPermission('demo', 'cookies.read')).toBe(false);

    expect(setPluginGrantedPermissions('demo', ['cookies.read'])).toEqual({
      requested: ['cookies.read'],
      granted: ['cookies.read'],
    });
    expect(hasPluginPermission('demo', 'cookies.read')).toBe(true);

    // Rebinding to a different source entry invalidates prior grants.
    const entryB = createTempPlugin(home, 'demo-tool-v2', ['cookies.read']);
    registerPlugin('demo', entryB, 'Demo v2', {
      toolbox: {
        version: 1,
        title: 'Demo',
        permissions: ['cookies.read'],
        page: { type: 'sandbox', entry: 'assets/toolbox/index.html', commands: ['ping'] },
      },
    });
    expect(getPluginPermissions('demo')).toEqual({
      requested: ['cookies.read'],
      granted: [],
    });
    expect(hasPluginPermission('demo', 'cookies.read')).toBe(false);

    // Granting again and revoking works cleanly.
    setPluginGrantedPermissions('demo', ['cookies.read']);
    expect(hasPluginPermission('demo', 'cookies.read')).toBe(true);
    setPluginGrantedPermissions('demo', []);
    expect(hasPluginPermission('demo', 'cookies.read')).toBe(false);

    // Uninstalling clears stored permissions.
    setPluginGrantedPermissions('demo', ['cookies.read']);
    unregisterPlugin('demo');
    expect(hasPluginPermission('demo', 'cookies.read')).toBe(false);
  });

  it('rejects granting permissions that a plugin did not declare', () => {
    const home = mkdtempSync(join(tmpdir(), 'mearl-plugin-perms-undeclared-'));
    tempDirs.push(home);
    process.env.HOME = home;

    const entry = createTempPlugin(home, 'plain-tool');
    registerPlugin('plain', entry, 'Plain', {
      toolbox: {
        version: 1,
        title: 'Plain',
        page: { type: 'sandbox', entry: 'assets/toolbox/index.html', commands: ['ping'] },
      },
    });

    expect(() => setPluginGrantedPermissions('plain', ['cookies.read'])).toThrow(
      'did not declare permission: cookies.read',
    );
  });
});

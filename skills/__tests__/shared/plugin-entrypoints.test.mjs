import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { loadPlugin } from '@mearl/client/plugin';

const version = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;

it.each([
  ['bbrowser', 'mearl-bbrowser', ['[tokens...]'], ['catalog', 'execute'], []],
  ['opencli', 'mearl-opencli', ['[tokens...]', 'probe', 'keepalive'], ['catalog', 'execute'], []],
  ['translate', 'immersive-translate', [], ['preferences', 'settings', 'start', 'state', 'stop', 'display', 'retry'], []],
  ['overlay', 'design-overlay', ['tabs', 'state', 'update', 'apply', 'clear', 'compare', 'import'], ['pick', 'cancel-pick', 'capture', 'begin-import', 'import-chunk', 'resource-chunk'], ['initialize', 'sync']],
  ['monkey', 'agent-monkey', ['list', 'get', 'validate', 'create', 'update', 'delete', 'status', 'run', 'logs', 'storage'], ['page-list', 'tabs', 'check-user-scripts', 'global-toggle', 'permissions-list', 'permissions-update', 'restore', 'purge', 'empty-trash', 'check-update', 'apply-update', 'export-begin', 'export-chunk', 'import-begin', 'import-chunk', 'import-cancel'], ['initialize-monkey', 'ingest-log', 'sync-menu', 'handle-gm-call']],
  ['hosts', 'host-manager', ['list', 'show', 'create', 'edit', 'delete', 'enable', 'disable', 'toggle', 'sync', 'apply', 'flush', 'permission'], ['state-get', 'system-read', 'profile-create', 'profile-update', 'profile-delete', 'profile-toggle', 'profile-sync', 'permission-grant', 'permission-revoke', 'dns-flush'], []],
])('registers %s without browser activity and preserves command access', async (name, skill, publicCommands, pageCommands, runtimeCommands) => {
  const invoke = vi.fn();
  const entry = fileURLToPath(new URL(`../../${skill}/scripts/main.mjs`, import.meta.url));
  const runtime = await loadPlugin(entry, { options: {}, invoke, progress: () => {} });
  expect(runtime.name).toBe(name);
  expect(runtime.version).toBe(version);
  const help = runtime.commandHelp(`mearl ${name}`);
  expect(help.split('\n').filter(Boolean).map(line => line.trim().split(/\s+/)[2])).toEqual(publicCommands);
  for (const command of pageCommands) {
    await expect(runtime.run([], { command, input: {} })).rejects.toThrow('PLUGIN_COMMAND_TOOLBOX_ONLY');
  }
  for (const command of runtimeCommands) {
    await expect(runtime.run([], { command, input: {} })).rejects.toThrow('PLUGIN_COMMAND_RUNTIME_ONLY');
    await expect(runtime.runToolbox({ command, input: {} })).rejects.toThrow('PLUGIN_COMMAND_RUNTIME_ONLY');
  }
  expect(invoke).not.toHaveBeenCalled();
});

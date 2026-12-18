import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  explainScriptMatch,
  parseUserScriptMetadata,
  validateUserScript,
} from '../../agent-monkey/scripts/userscript.mjs';
import {
  createScript,
  deleteScript,
  emptyTrash,
  getActiveScriptsForSync,
  getScript,
  handleScriptStorage,
  importScriptsFromText,
  listScripts,
  purgeScript,
  restoreScript,
  updatePermissions,
  updateScript,
} from '../../agent-monkey/scripts/store.mjs';
import { compileUserScript } from '../../agent-monkey/scripts/runtime.mjs';
import register, { name as pluginName, pageRuntime, toolbox } from '../../agent-monkey/scripts/main.mjs';

const SAMPLE_SCRIPT = `// ==UserScript==
// @name         Example Helper
// @namespace    https://example.test/userscripts
// @version      1.2.0
// @description  Enhances example.test pages
// @author       Tester
// @match        https://example.test/*
// @exclude      https://example.test/admin/*
// @run-at       document-start
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

GM_addStyle('body { color: #111; }');
const count = GM_getValue('count', 0);
GM_setValue('count', count + 1);
`;

const HIGH_RISK_SCRIPT = `// ==UserScript==
// @name         Cross Origin Fetcher
// @namespace    https://example.test/userscripts
// @version      1.0.0
// @match        https://example.test/*
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @connect      api.example.test
// ==/UserScript==

unsafeWindow.__monkeyActive = true;
`;

describe('agent-monkey userscript parser, matcher and validator', () => {
  it('parses standard Tampermonkey metadata and explains match/exclude rules', () => {
    const meta = parseUserScriptMetadata(SAMPLE_SCRIPT);
    expect(meta.hasBlock).toBe(true);
    expect(meta.name).toBe('Example Helper');
    expect(meta.version).toBe('1.2.0');
    expect(meta.runAt).toBe('document-start');
    expect(meta.matches).toEqual(['https://example.test/*']);
    expect(meta.excludes).toEqual(['https://example.test/admin/*']);
    expect(meta.grants).toEqual(['GM_addStyle', 'GM_getValue', 'GM_setValue']);

    expect(explainScriptMatch(meta, 'https://example.test/docs/1')).toEqual({
      matched: true,
      reason: 'matched',
      rule: '@match https://example.test/*',
    });
    expect(explainScriptMatch(meta, 'https://example.test/admin/users')).toEqual({
      matched: false,
      reason: 'excluded',
      rule: '@exclude https://example.test/admin/*',
    });
    expect(explainScriptMatch(meta, 'https://other.test/')).toEqual({
      matched: false,
      reason: 'no_match_rule',
      rule: null,
    });
  });

  it('detects syntax errors with line numbers and extracts high-risk permissions', () => {
    const broken = `// ==UserScript==
// @name Broken
// @match https://example.test/*
// ==/UserScript==

const x = (1 + ;
`;
    const bad = validateUserScript(broken);
    expect(bad.valid).toBe(false);
    expect(bad.syntaxErrors.length).toBeGreaterThan(0);
    expect(bad.syntaxErrors[0].line).toBeGreaterThanOrEqual(5);

    const risky = validateUserScript(HIGH_RISK_SCRIPT);
    expect(risky.valid).toBe(true);
    expect(risky.world).toBe('MAIN');
    expect(risky.requiredPermissions).toEqual({
      mainWorld: true,
      sensitiveGrants: ['GM_xmlhttpRequest'],
      connectHosts: ['api.example.test'],
    });
  });
});

describe('agent-monkey store, optimistic locking, permissions and compiler', () => {
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mearl-agent-monkey-test-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('supports create, list, get, revision-checked update, soft-delete, restore and purge', async () => {
    const created = await createScript(dir, { code: SAMPLE_SCRIPT });
    expect(created.script.revision).toBe(1);
    expect(created.script.enabled).toBe(true);
    expect(created.pendingPermissions).toEqual([]);

    const listed = listScripts(dir, { url: 'https://example.test/home' });
    expect(listed.total).toBe(1);
    expect(listed.scripts[0].id).toBe(created.script.id);
    expect(listed.scripts[0].code).toBeUndefined();

    // Stale revision conflict
    await expect(
      updateScript(dir, { id: created.script.id, revision: 99, enabled: false }),
    ).rejects.toThrow(/SCRIPT_CONFLICT/);

    // Valid partial update (disable)
    const disabled = await updateScript(dir, {
      id: created.script.id,
      revision: 1,
      enabled: false,
    });
    expect(disabled.script.enabled).toBe(false);
    expect(disabled.script.revision).toBe(2);

    // Soft delete -> hidden from default list -> restore -> purge
    const del = deleteScript(dir, { id: created.script.id, revision: 2 });
    expect(del.deleted).toBe(true);
    expect(listScripts(dir).total).toBe(0);

    const restored = restoreScript(dir, { id: created.script.id });
    expect(restored.script.deletedAt).toBeNull();
    expect(listScripts(dir).total).toBe(1);

    deleteScript(dir, { id: created.script.id, revision: restored.script.revision });
    expect(emptyTrash(dir).purgedCount).toBe(1);
    expect(() => getScript(dir, { id: created.script.id })).toThrow(/SCRIPT_NOT_FOUND/);
  });

  it('holds high-risk permissions pending until explicitly approved and compiles into USER_SCRIPT until approved', async () => {
    const dry = await createScript(dir, { code: HIGH_RISK_SCRIPT, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.pendingPermissions.length).toBe(3);
    expect(listScripts(dir).total).toBe(0);

    const created = await createScript(dir, { code: HIGH_RISK_SCRIPT });
    expect(created.pendingPermissions.length).toBe(3);

    const loaded = getScript(dir, { id: created.script.id }, { fullCode: true }).script;
    const unapprovedCompiled = compileUserScript(dir, loaded);
    expect(unapprovedCompiled.requestedWorld).toBe('MAIN');
    expect(unapprovedCompiled.world).toBe('USER_SCRIPT');
    // Pending-permission scripts must not be registered to run before human approval.
    expect(getActiveScriptsForSync(dir)).toEqual([]);

    const approved = updatePermissions(dir, {
      id: created.script.id,
      mainWorld: true,
      sensitiveGrants: ['GM_xmlhttpRequest'],
      connectHosts: ['api.example.test'],
    });
    expect(approved.script.pendingPermissions).toEqual([]);
    expect(getActiveScriptsForSync(dir).map(s => s.id)).toEqual([created.script.id]);

    const reloaded = getScript(dir, { id: created.script.id }, { fullCode: true }).script;
    const approvedCompiled = compileUserScript(dir, reloaded);
    expect(approvedCompiled.world).toBe('MAIN');
    expect(approvedCompiled.lineOffset).toBeGreaterThan(10);
  });

  it('manages isolated script KV storage and imports Tampermonkey JSON backups', async () => {
    const created = await createScript(dir, { code: SAMPLE_SCRIPT });
    const id = created.script.id;

    handleScriptStorage(dir, { id, action: 'set', key: 'theme', value: { dark: true } });
    expect(handleScriptStorage(dir, { id, action: 'get', key: 'theme' }).value).toEqual({
      dark: true,
    });
    expect(handleScriptStorage(dir, { id, action: 'list' }).total).toBe(1);
    handleScriptStorage(dir, { id, action: 'delete', key: 'theme' });
    expect(handleScriptStorage(dir, { id, action: 'list' }).total).toBe(0);

    const backup = JSON.stringify({
      scripts: [
        {
          name: 'Imported One',
          source: Buffer.from(SAMPLE_SCRIPT, 'utf8').toString('base64'),
          storage: { data: { importedKey: 'yes' } },
        },
      ],
    });
    const res = await importScriptsFromText(dir, backup);
    expect(res.imported).toHaveLength(1);
    expect(
      handleScriptStorage(dir, { id: res.imported[0], action: 'get', key: 'importedKey' }).value,
    ).toBe('yes');
    purgeScript(dir, { id: res.imported[0] });
  });
});

describe('agent-monkey plugin registration and CLI/runtime integration', () => {
  let dir;
  let prevEnv;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mearl-agent-monkey-plugin-'));
    prevEnv = process.env.MEARL_AGENT_MONKEY_DIR;
    process.env.MEARL_AGENT_MONKEY_DIR = dir;
  });

  afterEach(() => {
    if (prevEnv === undefined) delete process.env.MEARL_AGENT_MONKEY_DIR;
    else process.env.MEARL_AGENT_MONKEY_DIR = prevEnv;
    rmSync(dir, { recursive: true, force: true });
  });

  function createMockApp() {
    const commands = new Map();
    const toolboxCommands = new Map();
    const runtimeCommands = new Map();
    const registeredScripts = [];

    const app = {
      command(signature, handler) {
        commands.set(signature.split(/\s+/)[0], handler);
      },
      toolboxCommand(cmd, handler) {
        toolboxCommands.set(cmd, handler);
      },
      runtimeCommand(cmd, handler) {
        runtimeCommands.set(cmd, handler);
      },
      invoke: vi.fn(async action => {
        if (action === 'tab_list') {
          return {
            tabs: [{ id: 7, title: 'Example', url: 'https://example.test/page', active: true }],
          };
        }
        return { ok: true };
      }),
      page: vi.fn(async (op, input) => {
        if (op === 'user_scripts') {
          if (input?.scripts) {
            registeredScripts.length = 0;
            registeredScripts.push(...input.scripts);
          }
          return { scripts: registeredScripts.map(s => ({ id: s.id, matches: s.matches })) };
        }
        if (op === 'activation') return { activation: input };
        if (op === 'list') {
          return {
            instances: [
              {
                instanceId: 'pi_11111111-1111-4111-8111-111111111111',
                state: 'active',
                target: { tabId: 7, url: 'https://example.test/page' },
              },
            ],
          };
        }
        if (op === 'send') return { url: 'https://example.test/page', menuCommands: [] };
        if (op === 'execute_script') return { ok: true };
        return {};
      }),
    };

    register(app);
    return { app, commands, toolboxCommands, runtimeCommands, registeredScripts };
  }

  it('registers exactly 10 public CLI commands and enforces security boundaries', async () => {
    expect(pluginName).toBe('monkey');
    expect(pageRuntime.version).toBe(1);
    expect(toolbox.icon).toContain('<svg');
    expect(toolbox.icon).toContain('currentColor');

    const { app, commands, toolboxCommands, runtimeCommands } = createMockApp();
    expect([...commands.keys()].sort()).toEqual([
      'create',
      'delete',
      'get',
      'list',
      'logs',
      'run',
      'status',
      'storage',
      'update',
      'validate',
    ]);
    expect(commands.has('permissions')).toBe(false);
    expect(toolboxCommands.has('permissions-update')).toBe(true);

    // Create via filePath
    const scriptFile = join(dir, 'draft.user.js');
    writeFileSync(scriptFile, SAMPLE_SCRIPT, 'utf8');
    const created = await commands.get('create')({ filePath: scriptFile });
    expect(created.script.name).toBe('Example Helper');
    expect(created.sync.synced).toBe(true);

    // Status diagnoses tab match & registration
    const status = await commands.get('status')({ tabId: 7 });
    expect(status.injectable).toBe(true);
    expect(status.runtimeReady).toBe(true);
    expect(status.scripts[0].state).toBe('registered');

    // Run executes on tab
    const runRes = await commands.get('run')({ id: created.script.id, tabId: 7 });
    expect(runRes.success).toBe(true);
    expect(app.page).toHaveBeenCalledWith(
      'execute_script',
      expect.objectContaining({ world: 'USER_SCRIPT' }),
    );

    // Unapproved GM_xmlhttpRequest is rejected by runtime handler
    const sent = [];
    const risky = await commands.get('create')({ code: HIGH_RISK_SCRIPT });
    await runtimeCommands.get('handle-gm-call')(
      {
        event: {
          payload: {
            callId: 'c1',
            scriptId: risky.script.id,
            action: 'xhr',
            payload: { url: 'https://api.example.test/data' },
          },
        },
      },
      {
        page: {
          send: async msg => {
            sent.push(msg);
          },
        },
      },
    );
    expect(sent[0].ok).toBe(false);
    expect(sent[0].error).toMatch(/PERMISSION_REQUIRED/);
  });
});

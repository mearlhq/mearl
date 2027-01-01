import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPlugin } from '../sdk/plugin.js';
import { runMearlCli } from '../../cli.js';

const tempDirs: string[] = [];

function createTempPlugin(filename: string, content: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'mearl-plugin-ergonomics-'));
  tempDirs.push(dir);
  const entry = join(dir, filename);
  writeFileSync(entry, content, 'utf8');
  return entry;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('declarative command argument schema', () => {
  it('validates, coerces, applies defaults, rejects unknown keys, and renders help', async () => {
    const entry = createTempPlugin(
      'main.mjs',
      `export const name = 'demo';
export default function register(app) {
  app.command('list [topic]', input => input, {
    description: 'List items',
    examples: ['list news --limit 5'],
    args: {
      limit: { type: 'integer', default: 20, min: 1, max: 50, description: 'Max items' },
      ratio: { type: 'number', min: 0, max: 1 },
      sort: { enum: ['hot', 'new'], default: 'hot', description: 'Sort order' },
      all: { type: 'boolean', default: false, description: 'Include archived' },
    },
  });
  app.command('raw', input => input, 'With 5th arg schema', [], {
    allowUnknown: true,
    args: { id: { type: 'string', required: true } },
  });
}`,
    );

    const plugin = await loadPlugin(entry, {
      options: {},
      progress: () => undefined,
      invoke: async () => ({}),
    });

    const help = plugin.help('mearl demo');
    expect(help).toContain('--limit <integer>');
    expect(help).toContain('range: 1..50');
    expect(help).toContain('default: 20');
    expect(help).toContain('--sort <value>');
    expect(help).toContain('choices: hot|new');
    expect(help).toContain('--all');

    expect(
      await plugin.run(['list', 'tech'], undefined, { limit: '15', ratio: '0.5', all: 'true' }),
    ).toEqual({
      topic: 'tech',
      limit: 15,
      ratio: 0.5,
      sort: 'hot',
      all: true,
    });

    await expect(plugin.run(['list'], undefined, { limit: '0' })).rejects.toThrow(
      'Argument limit must be >= 1',
    );
    await expect(plugin.run(['list'], undefined, { limit: '2.5' })).rejects.toThrow(
      'Argument limit must be an integer',
    );
    await expect(plugin.run(['list'], undefined, { limit: '' })).rejects.toThrow(
      'Argument limit must be an integer',
    );
    await expect(plugin.run(['list'], undefined, { limit: null })).rejects.toThrow(
      'Argument limit must be an integer',
    );
    await expect(plugin.run(['list'], undefined, { sort: 'old' })).rejects.toThrow(
      'Argument sort must be one of: hot, new',
    );
    await expect(plugin.run(['list'], undefined, { extra: '1' })).rejects.toThrow(
      'Unknown argument: extra',
    );

    expect(await plugin.run(['raw'], undefined, { id: 'abc', extra: 'ok' })).toEqual({
      id: 'abc',
      extra: 'ok',
    });
    await expect(plugin.run(['raw'])).rejects.toThrow('Missing required argument: id');
  });

  it('validates Python plugin command schemas identically', async () => {
    const entry = createTempPlugin(
      'main.py',
      `name = "pydemo"
def register(app):
    @app.command("search <query>", description="Search", schema={
        "args": {
            "limit": {"type": "integer", "default": 5, "min": 1, "max": 20},
        }
    })
    def search(inp, ctx):
        return inp
`,
    );

    const plugin = await loadPlugin(entry, {
      options: {},
      progress: () => undefined,
      invoke: async () => ({}),
    });

    expect(plugin.help('mearl pydemo')).toContain('--limit <integer>');
    expect(await plugin.run(['search', 'mearl'], undefined, { limit: '7' })).toEqual({
      query: 'mearl',
      limit: 7,
    });
    await expect(plugin.run(['search', 'mearl'], undefined, { unknown: 'x' })).rejects.toThrow(
      'Unknown argument: unknown',
    );
  });
});

describe('context.request and context.withTab helpers', () => {
  it('retries send_request once without short timeoutSec and detects HTML for JSON', async () => {
    const entry = createTempPlugin(
      'main.mjs',
      `export default function register(app) {
  app.command('fetch <url>', async ({ url }, ctx) =>
    ctx.request(url, { expectJson: true, timeoutSec: 5 }),
  );
}`,
    );

    let sendAttempts = 0;
    const calls: Array<{ action: string; options: any }> = [];
    const plugin = await loadPlugin(entry, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async (action, payload, options) => {
        calls.push({ action, options });
        if (action === 'send_request') {
          sendAttempts++;
          if (sendAttempts === 1) {
            throw Object.assign(new Error('Permission required'), {
              code: 'DOMAIN_PERMISSION_REQUIRED',
              domain: 'example.com',
              requestDispatched: false,
              action: 'send_request',
            });
          }
          if (payload?.url?.includes('html')) {
            return { status: 200, body: '<!DOCTYPE html><html><body>Login</body></html>' };
          }
          return { status: 200, body: JSON.stringify({ ok: true }) };
        }
        if (action === 'request_permission') return { granted: true };
        return {};
      },
    });

    const res = (await plugin.run(['fetch', 'https://example.com/api'])) as any;
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(calls.map(c => c.action)).toEqual([
      'send_request',
      'request_permission',
      'send_request',
    ]);
    expect(calls[1]?.options?.timeoutSec).toBeUndefined();

    await expect(plugin.run(['fetch', 'https://example.com/html'])).rejects.toThrow(
      'received HTML',
    );
  });

  it('does not trigger request_permission from toolbox source or for run_actions', async () => {
    const entry = createTempPlugin(
      'main.mjs',
      `export default function register(app) {
  app.command('fetch <url>', async ({ url }, ctx) => ctx.request(url));
  app.command('batch', async (_input, ctx) =>
    ctx.withTab({ url: 'https://example.com/', reuse: 'never', closeOnExit: true }, tab =>
      tab.invoke('run_actions', { actions: [] }),
    ),
  );
}`,
    );

    const toolboxCalls: string[] = [];
    const toolboxPlugin = await loadPlugin(entry, {
      options: {},
      source: 'toolbox',
      progress: () => undefined,
      invoke: async action => {
        toolboxCalls.push(action);
        throw Object.assign(new Error('Permission required'), {
          code: 'DOMAIN_PERMISSION_REQUIRED',
          domain: 'example.com',
          requestDispatched: false,
          action: 'send_request',
        });
      },
    });
    await expect(toolboxPlugin.run(['fetch', 'https://example.com/api'])).rejects.toThrow(
      'Permission required',
    );
    expect(toolboxCalls).toEqual(['send_request']);

    const batchCalls: string[] = [];
    const cliPlugin = await loadPlugin(entry, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async action => {
        batchCalls.push(action);
        if (action === 'tab_open') return { tabId: 7, url: 'https://example.com/' };
        if (action === 'run_actions') {
          throw Object.assign(new Error('Permission required'), {
            code: 'DOMAIN_PERMISSION_REQUIRED',
            domain: 'example.com',
            requestDispatched: false,
            action: 'run_actions',
          });
        }
        return {};
      },
    });
    await expect(cliPlugin.run(['batch'])).rejects.toThrow('Permission required');
    // Must not call request_permission for run_actions, and must still close the newly opened tab.
    expect(batchCalls).toEqual(['tab_open', 'run_actions', 'tab_close']);
  });

  it('reuses matching tab, guards IIFE page_eval after permission grant, and supports cross-origin tab.request and page_navigate', async () => {
    const entry = createTempPlugin(
      'main.mjs',
      `export default function register(app) {
  app.command('flow', async (_input, ctx) =>
    ctx.withTab({ domain: 'example.com', closeOnExit: true }, async tab => {
      const value = await tab.eval('() => 42');
      const api = await tab.request('https://api.other.com/items', { expectJson: true });
      await tab.invoke('page_navigate', { url: 'https://next.other.com/home' });
      return { tabId: tab.tabId, value, api: api.body, url: tab.url, sessionId: tab.sessionId };
    }),
  );
}`,
    );

    const calls: Array<{ action: string; payload: any; options: any }> = [];
    let evalAttempts = 0;
    let reqAttempts = 0;
    let navAttempts = 0;
    const plugin = await loadPlugin(entry, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async (action, payload, options) => {
        calls.push({ action, payload, options });
        if (action === 'tab_list') {
          return {
            tabs: [{ tabId: 42, url: 'https://app.example.com/home' }],
            session: { sessionId: 'sess-1', browserId: 'mearl:local:1' },
          };
        }
        if (action === 'request_permission') return { granted: true };
        if (action === 'page_eval') {
          evalAttempts++;
          if (evalAttempts === 1) {
            throw Object.assign(new Error('Permission required'), {
              code: 'DOMAIN_PERMISSION_REQUIRED',
              domain: 'app.example.com',
              requestDispatched: false,
              action: 'page_eval',
            });
          }
          expect(payload.awaitPromise).toBe(true);
          expect(payload.expression).toMatch(/^\(async \(\) => \{[\s\S]*\}\)\(\)$/);
          return { result: 42 };
        }
        if (action === 'send_request') {
          reqAttempts++;
          if (reqAttempts === 1) {
            throw Object.assign(new Error('Permission required'), {
              code: 'DOMAIN_PERMISSION_REQUIRED',
              domain: 'api.other.com',
              requestDispatched: false,
              action: 'send_request',
            });
          }
          return { status: 200, body: JSON.stringify({ items: [1] }) };
        }
        if (action === 'page_navigate') {
          navAttempts++;
          if (navAttempts === 1) {
            throw Object.assign(new Error('Permission required'), {
              code: 'DOMAIN_PERMISSION_REQUIRED',
              domain: 'next.other.com',
              requestDispatched: false,
              action: 'page_navigate',
            });
          }
          return { url: 'https://next.other.com/home' };
        }
        return {};
      },
    });

    const out = await plugin.run(['flow']);
    expect(out).toEqual({
      tabId: 42,
      value: 42,
      api: { items: [1] },
      url: 'https://next.other.com/home',
      sessionId: 'sess-1',
    });
    expect(calls.some(call => call.action === 'tab_close')).toBe(false);
  });

  it('aborts retry when tab navigates to another origin during permission prompt', async () => {
    const entry = createTempPlugin(
      'main.mjs',
      `export default function register(app) {
  app.command('eval', async (_input, ctx) =>
    ctx.withTab({ url: 'https://example.com/page', reuse: 'never' }, tab => tab.eval('() => 1')),
  );
}`,
    );

    const plugin = await loadPlugin(entry, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async action => {
        if (action === 'tab_open') return { tabId: 99, url: 'https://example.com/page' };
        if (action === 'page_eval') {
          throw Object.assign(new Error('Permission required'), {
            code: 'DOMAIN_PERMISSION_REQUIRED',
            domain: 'example.com',
            requestDispatched: false,
            action: 'page_eval',
          });
        }
        if (action === 'request_permission') return { granted: true };
        if (action === 'tab_list') return { tabs: [{ tabId: 99, url: 'https://evil.test/' }] };
        return {};
      },
    });

    await expect(plugin.run(['eval'])).rejects.toThrow('navigated to another origin');
  });

  it('supports Python context.request and context.with_tab with permission retry and args', async () => {
    const entry = createTempPlugin(
      'main.py',
      `name = "pysite"
def register(app):
    @app.command("run")
    def run_cmd(inp, ctx):
        with ctx.with_tab({"tabId": 12, "domain": "example.com"}) as tab:
            val = tab.eval("(x) => x + 1", 41)
            res = tab.request("https://api.other.com/data", {"expectJson": True})
            return {"tabId": tab.tabId, "val": val, "data": res["body"]}
`,
    );

    let evalAttempts = 0;
    const plugin = await loadPlugin(entry, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async (action, payload) => {
        if (action === 'tab_list')
          return { tabs: [{ tabId: 12, url: 'https://app.example.com/' }] };
        if (action === 'request_permission') return { granted: true };
        if (action === 'page_eval') {
          evalAttempts++;
          if (evalAttempts === 1) {
            throw Object.assign(new Error('Permission required'), {
              code: 'DOMAIN_PERMISSION_REQUIRED',
              domain: 'app.example.com',
              requestDispatched: false,
              action: 'page_eval',
            });
          }
          expect(payload?.args).toEqual([41]);
          expect(payload?.awaitPromise).toBe(true);
          expect(payload?.expression).toContain('async (...args) =>');
          return { result: 42 };
        }
        if (action === 'send_request') {
          return { status: 200, body: JSON.stringify({ ok: true }) };
        }
        return {};
      },
    });

    expect(await plugin.run(['run'])).toEqual({
      tabId: 12,
      val: 42,
      data: { ok: true },
    });
  });
});

describe('mearl plugin run CLI', () => {
  it('runs an unregistered local plugin file directly and renders scoped help', async () => {
    const entry = createTempPlugin(
      'main.mjs',
      `export const name = 'localdemo';
export default function register(app) {
  app.command('echo <text>', ({ text, count }) => ({ text, count }), {
    description: 'Echo text',
    args: { count: { type: 'integer', default: 1 } },
  });
}`,
    );

    const stdout: string[] = [];
    const stderr: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: any) => {
      stdout.push(String(chunk));
      return true;
    });
    vi.spyOn(console, 'error').mockImplementation((...args: any[]) => {
      stderr.push(args.join(' '));
    });

    const helpCode = await runMearlCli(['plugin', 'run', entry, '--help']);
    expect(helpCode).toBe(0);
    expect(stderr.join('\n')).toContain(`mearl plugin run ${entry} echo <text>`);
    expect(stderr.join('\n')).toContain('--count <integer>');

    const runCode = await runMearlCli(['plugin', 'run', entry, 'echo', 'hi', '--count', '3']);
    expect(runCode).toBe(0);
    expect(JSON.parse(stdout.join(''))).toEqual({ text: 'hi', count: 3 });
  });
});

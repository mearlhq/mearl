import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPlugin } from '@mearl/client/plugin';

const ENTRY = resolve('skills/mearl-opencli/scripts/main.mjs');
const tempDirs = [];
const originalHome = process.env.HOME;

function createTempHome() {
  const dir = mkdtempSync(join(tmpdir(), 'mearl-opencli-test-'));
  tempDirs.push(dir);
  process.env.HOME = dir;
  return dir;
}

function writeAdapter(home, relPath, content) {
  const full = join(home, '.mearl', 'opencli', 'clis', relPath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

afterEach(() => {
  process.env.HOME = originalHome;
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('mearl-opencli skill plugin', () => {
  it('discovers, inspects, and runs a TypeScript PUBLIC adapter without touching the browser', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'hackernews/top.ts',
      `import { cli, Strategy } from '@jackwener/opencli/registry';
import type { IPage } from '@jackwener/opencli/types';

interface Item {
  rank: number;
  title: string;
}

export default cli({
  site: 'hackernews',
  name: 'top',
  description: 'Fetch top Hacker News items',
  domain: 'news.ycombinator.com',
  strategy: Strategy.PUBLIC,
  args: [
    { name: 'limit', type: 'int', default: 2, help: 'Number of items' },
    { name: 'kind', choices: ['top', 'new'], default: 'top' },
  ],
  columns: ['rank', 'title'],
  func: async (_page: IPage | null, args: { limit: number; kind: string }): Promise<Item[]> => {
    return Array.from({ length: args.limit }, (_, i) => ({
      rank: i + 1,
      title: args.kind + '-' + (i + 1),
    }));
  },
});
`,
    );

    const invoke = vi.fn(async () => ({}));
    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke,
    });

    const list = await plugin.run(['site', 'list']);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: 'hackernews/top',
      strategy: 'PUBLIC',
      supported: true,
    });

    const search = await plugin.run(['site', 'search', 'hacker']);
    expect(search).toHaveLength(1);

    const info = await plugin.run(['site', 'info', 'hackernews/top']);
    expect(info.args).toHaveLength(2);
    expect(info.columns).toEqual(['rank', 'title']);

    const out = await plugin.run(['site', 'hackernews/top', '3'], undefined, { kind: 'new' });
    expect(out).toEqual({
      result: [
        { rank: 1, title: 'new-1' },
        { rank: 2, title: 'new-2' },
        { rank: 3, title: 'new-3' },
      ],
    });
    await expect(
      plugin.run(['site', 'hackernews/top'], undefined, { limit: '' }),
    ).rejects.toThrow('必须是整数');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('reuses cached definition for side-effect-only cli() adapters across repeated calls', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'sideeffect/ping.ts',
      `import { cli, Strategy } from '@jackwener/opencli';
cli({
  site: 'sideeffect',
  name: 'ping',
  strategy: Strategy.PUBLIC,
  func: async () => 'pong-side-effect',
});`,
    );

    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    const info = await plugin.run(['site', 'info', 'sideeffect/ping']);
    expect(info.id).toBe('sideeffect/ping');
    expect(await plugin.run(['site', 'sideeffect/ping'])).toEqual({ result: 'pong-side-effect' });
  });

  it('runs a COOKIE/INTERCEPT adapter with real cursor checkpoint, IIFE evaluate, title/content, and press', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'example/feed.ts',
      `import { cli, Strategy } from '../../registry.js';

export default cli({
  site: 'example',
  name: 'feed',
  description: 'Read feed via interceptor and DOM',
  domain: 'example.com',
  strategy: Strategy.INTERCEPT,
  func: async (page: any) => {
    await page.installInterceptor('/api/feed');
    await page.goto('https://example.com/feed');
    await page.waitForSelector('.item');
    await page.press('#search', 'Enter');
    const title = await page.title();
    const html = await page.content();
    const zeroArgEval = await page.evaluate(() => 'evaluated');
    const items = await page.locator('.item').evaluateAll((nodes: any[]) => nodes.length);
    const reqs = await page.getInterceptedRequests();
    const payload = await reqs[0].response.json();
    return { title, html, zeroArgEval, items, payload, url: page.url() };
  },
});
`,
    );

    const calls = [];
    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async (action, payload) => {
        calls.push({ action, payload });
        if (action === 'tab_list') {
          return {
            tabs: [{ tabId: 10, url: 'https://example.com/home' }],
            session: { sessionId: 'sess-opencli', browserId: 'mearl:local:1' },
          };
        }
        if (action === 'tab_checkpoint') return { tabId: 10, cursor: 'cur-123', timestampMs: 1 };
        if (action === 'page_navigate') return { url: payload.url };
        if (action === 'page_wait' || action === 'page_click' || action === 'page_press') {
          return { ok: true };
        }
        if (action === 'page_eval') {
          if (payload.expression === 'document.title') return { result: 'Feed Title' };
          if (payload.expression === 'document.documentElement.outerHTML') return { result: '<html></html>' };
          if (payload.expression.endsWith('()')) return { result: 'evaluated' };
          return { result: 3 };
        }
        if (action === 'get_requests') {
          return {
            requests: [
              { url: 'https://example.com/static/app.js', method: 'GET', status: 200, responseBody: '' },
              {
                url: 'https://example.com/api/feed?page=1',
                method: 'GET',
                status: 200,
                responseBody: JSON.stringify({ ok: true, count: 3 }),
              },
            ],
          };
        }
        return {};
      },
    });

    const out = await plugin.run(['site', 'example/feed']);
    expect(out).toEqual({
      result: {
        title: 'Feed Title',
        html: '<html></html>',
        zeroArgEval: 'evaluated',
        items: 3,
        payload: { ok: true, count: 3 },
        url: 'https://example.com/feed',
      },
      session: { sessionId: 'sess-opencli', browserId: 'mearl:local:1' },
    });
    expect(
      calls.some(c => c.action === 'get_requests' && c.payload.after === 'cur-123' && c.payload.count === 100),
    ).toBe(true);
    const pressCall = calls.find(c => c.action === 'page_press');
    expect(pressCall?.payload).toEqual({ tabId: 10, key: 'Enter' });
    expect(calls.some(c => c.action === 'page_click' && c.payload.selector === '#search')).toBe(true);
  });

  it('fails fast on unsupported LOCAL/DESKTOP strategies and unsupported Playwright selectors', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'desktop/app.ts',
      `import { cli, Strategy } from '@jackwener/opencli';
export default cli({
  site: 'desktop',
  name: 'app',
  strategy: Strategy.LOCAL,
  func: async () => ({}),
});`,
    );
    writeAdapter(
      home,
      'example/badselector.ts',
      `import { cli, Strategy } from '@jackwener/opencli';
export default cli({
  site: 'example',
  name: 'badselector',
  domain: 'example.com',
  strategy: Strategy.UI,
  func: async (page: any) => page.click('button:has-text("Submit")'),
});`,
    );

    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async action => {
        if (action === 'tab_list') return { tabs: [{ tabId: 5, url: 'https://example.com/' }] };
        return {};
      },
    });

    await expect(plugin.run(['site', 'desktop/app'])).rejects.toThrow('不支持 strategy=LOCAL');
    await expect(plugin.run(['site', 'example/badselector'])).rejects.toThrow(
      'Unsupported Playwright selector syntax',
    );
  });

  it('blocks arbitrary local file paths from non-CLI sources and symlink escape outside trusted root', async () => {
    const home = createTempHome();
    const standalone = join(home, 'adhoc.ts');
    writeFileSync(
      standalone,
      `import { cli, Strategy } from '@jackwener/opencli';
export default cli({ site: 'adhoc', name: 'ping', strategy: Strategy.PUBLIC, func: async () => 'pong' });`,
      'utf8',
    );

    const cliPlugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });
    expect(await cliPlugin.run(['site', standalone])).toEqual({ result: 'pong' });

    const mcpPlugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'mcp',
      progress: () => undefined,
      invoke: async () => ({}),
    });
    await expect(mcpPlugin.run(['site', standalone])).rejects.toThrow('非 CLI 来源禁止');

    // Symlink inside trusted clis directory pointing outside must be rejected.
    const clisDir = join(home, '.mearl', 'opencli', 'clis', 'escaped');
    mkdirSync(clisDir, { recursive: true });
    symlinkSync(standalone, join(clisDir, 'link.ts'));
    await expect(cliPlugin.run(['site', 'escaped/link'])).rejects.toThrow('未找到适配器');
  });

  it('guards site update against non-official origin, dirty worktree, and lock conflicts', async () => {
    const home = createTempHome();
    const repo = join(home, '.mearl', 'opencli', 'opencli');
    mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', 'https://example.com/evil/opencli.git'], {
      cwd: repo,
      stdio: 'ignore',
    });

    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    await expect(plugin.run(['site', 'update'])).rejects.toThrow('origin 不是官方 jackwener/opencli');

    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/jackwener/opencli.git'], {
      cwd: repo,
      stdio: 'ignore',
    });
    writeFileSync(join(repo, 'dirty.txt'), 'untracked', 'utf8');
    await expect(plugin.run(['site', 'update'])).rejects.toThrow('本地修改');

    const lockDir = join(home, '.mearl', 'opencli', '.update-lock');
    mkdirSync(lockDir, { recursive: true });
    await expect(plugin.run(['site', 'update'])).rejects.toThrow('正在更新');
    rmSync(lockDir, { recursive: true, force: true });
  });

  it('probes read-only endpoint strategy (PUBLIC -> COOKIE)', async () => {
    createTempHome();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>Login</html>', { status: 401, headers: { 'content-type': 'text/html' } }),
    );
    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async action => {
        if (action === 'send_request') {
          return { status: 200, body: JSON.stringify({ items: [] }) };
        }
        return {};
      },
    });

    const report = await plugin.run(['probe', 'https://api.example.com/v1/items']);
    expect(report.recommendedStrategy).toBe('COOKIE');
    expect(report.checks.public.ok).toBe(false);
    expect(report.checks.cookie.ok).toBe(true);
  });

  it('executes declarative pipeline adapters and loads multi-command manifests', async () => {
    const home = createTempHome();
    const repo = join(home, '.mearl', 'opencli', 'opencli');
    mkdirSync(join(repo, 'clis', 'news'), { recursive: true });
    writeFileSync(
      join(repo, 'clis', 'news', 'top.js'),
      `import { cli, Strategy } from '@jackwener/opencli/registry';
import { AuthRequiredError } from '@jackwener/opencli/errors';
cli({
  site: 'news',
  name: 'top',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [{ name: 'limit', type: 'int', default: 2 }],
  pipeline: [
    { fetch: { url: 'https://api.example.test/ids.json' } },
    { map: { id: '\${{ item }}' } },
    { filter: 'item.id > 1' },
    { map: { rank: '\${{ index + 1 }}', id: '\${{ item.id }}' } },
    { limit: '\${{ args.limit }}' },
  ],
});
void AuthRequiredError;
`,
      'utf8',
    );
    writeFileSync(
      join(repo, 'cli-manifest.json'),
      JSON.stringify([
        {
          site: 'news',
          name: 'top',
          description: 'Top news',
          domain: 'example.test',
          strategy: 'public',
          browser: false,
          sourceFile: 'news/top.js',
        },
      ]),
      'utf8',
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([1, 2, 3, 4]), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    const list = await plugin.run(['site', 'list']);
    expect(list.some(item => item.id === 'news/top')).toBe(true);
    const out = await plugin.run(['site', 'news/top'], undefined, { limit: '2' });
    expect(out).toEqual({
      result: [
        { rank: 1, id: 2 },
        { rank: 2, id: 3 },
      ],
    });
  });

  it('guides download-module adapters to video-downloader and supports named cli exports', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'media/dl.js',
      `import { downloadMedia } from '@jackwener/opencli/download/media-download';
import { cli, Strategy } from '@jackwener/opencli/registry';
export const dlCommand = cli({ site: 'media', name: 'dl', strategy: Strategy.PUBLIC, func: async () => downloadMedia() });`,
    );
    writeAdapter(
      home,
      'named/models.js',
      `import { cli, Strategy } from '@jackwener/opencli/registry';
export const modelsCommand = cli({
  site: 'named',
  name: 'models',
  strategy: Strategy.PUBLIC,
  func: async () => ['m1', 'm2'],
});`,
    );

    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    await expect(plugin.run(['site', 'media/dl'])).rejects.toThrow('video-downloader');
    expect(await plugin.run(['site', 'named/models'])).toEqual({ result: ['m1', 'm2'] });
  });

  it('passes args as first parameter for single-arg non-browser PUBLIC func(args) adapters', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'pkg/info.js',
      `import { cli, Strategy } from '@jackwener/opencli/registry';
cli({
  site: 'pkg',
  name: 'info',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [{ name: 'name', type: 'string', required: true }],
  func: async (args) => ({ pkg: args.name }),
});`,
    );

    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    expect(await plugin.run(['site', 'pkg/info', 'vitest'])).toEqual({
      result: { pkg: 'vitest' },
    });
    // Also supports official OpenCLI style omitting `site` and using space-separated `<site> <command>`.
    expect(await plugin.run(['pkg', 'info', 'vitest'])).toEqual({
      result: { pkg: 'vitest' },
    });
    expect(await plugin.run(['info', 'pkg', 'info'])).toMatchObject({ id: 'pkg/info' });
  });

  it('manages session keep-alive rules via context.schedules (plugin_schedules)', async () => {
    const calls = [];
    const jobs = [
      {
        id: 'job_1',
        owner: 'plugin:opencli',
        key: 'https://example.com/api/me',
        tag: 'keepalive',
        name: 'Example',
        kind: 'http',
        intervalMinutes: 30,
        enabled: true,
        http: {
          url: 'https://example.com/api/me',
          origin: 'https://example.com',
          method: 'GET',
          credentials: 'include',
          timeoutMs: 10000,
          pauseOnAuthError: true,
          maxConsecutiveErrors: 5,
        },
        state: {
          status: 'ok',
          lastRunAt: 1000,
          lastHttpStatus: 200,
          consecutiveErrors: 0,
        },
        createdAt: 1,
        updatedAt: 1000,
      },
    ];
    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async (action, data) => {
        calls.push({ action, data });
        if (action === 'plugin_schedules') {
          if (data.operation === 'upsert') return { operation: 'upsert', job: jobs[0], jobs };
          if (data.operation === 'run') return { operation: 'run', job: jobs[0], ran: jobs, jobs };
          if (data.operation === 'update')
            return { operation: 'update', job: { ...jobs[0], enabled: data.enabled }, jobs };
          if (data.operation === 'remove') return { operation: 'remove', removed: 1, jobs: [] };
          return { operation: 'list', jobs };
        }
        return {};
      },
    });

    const listRes = await plugin.run(['keepalive', 'list']);
    expect(listRes.rules).toHaveLength(1);
    expect(listRes.rules[0]).toMatchObject({ id: 'job_1', url: 'https://example.com/api/me', status: 'ok' });

    await plugin.run(['keepalive', 'add', 'https://example.com/api/me'], undefined, {
      interval: '15',
      name: 'Example',
    });
    expect(
      calls.some(
        c =>
          c.action === 'plugin_schedules' &&
          c.data.plugin === 'opencli' &&
          c.data.operation === 'upsert' &&
          c.data.tag === 'keepalive' &&
          c.data.intervalMinutes === 15 &&
          c.data.http?.credentials === 'include' &&
          c.data.http?.pauseOnAuthError === true,
      ),
    ).toBe(true);
    expect(
      calls.some(c => c.action === 'plugin_schedules' && c.data.operation === 'run' && c.data.id === 'job_1'),
    ).toBe(true);

    await plugin.run(['keepalive', 'pause', 'Example']);
    expect(
      calls.some(
        c =>
          c.action === 'plugin_schedules' &&
          c.data.operation === 'update' &&
          c.data.id === 'job_1' &&
          c.data.enabled === false,
      ),
    ).toBe(true);

    await plugin.run(['keepalive', 'remove', 'Example']);
    expect(
      calls.some(c => c.action === 'plugin_schedules' && c.data.operation === 'remove' && c.data.id === 'job_1'),
    ).toBe(true);
  });

  it('supports Jinja-style pipeline pipe filters without breaking JS || operators', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'pipes/demo.js',
      `import { cli, Strategy } from '@jackwener/opencli/registry';
export default cli({
  site: 'pipes',
  name: 'demo',
  strategy: Strategy.PUBLIC,
  browser: false,
  args: [{ name: 'q', type: 'string', default: 'hello world' }],
  pipeline: [
    { fetch: 'https://api.example.test/search?q=\${{ args.q | urlencode }}' },
    {
      map: {
        title: '\${{ item.title || item.fallback }}',
        tags: "\${{ item.tags | join(', ') }}",
        raw: '\${{ item.meta | json }}',
        trimmed: '\${{ item.note | trim | upper }}',
      },
    },
  ],
});
`,
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          {
            title: '',
            fallback: 'Fallback Title',
            tags: ['js', 'cli'],
            meta: { ok: true },
            note: '  hi  ',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    const out = await plugin.run(['site', 'pipes/demo']);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.example.test/search?q=hello%20world',
      expect.any(Object),
    );
    expect(out).toEqual({
      result: [
        {
          title: 'Fallback Title',
          tags: 'js, cli',
          raw: '{"ok":true}',
          trimmed: 'HI',
        },
      ],
    });
  });

  it('supports OpenCLI CliError(code, message, hint), AuthRequiredError(site, hint), and browser/page Page import', async () => {
    const home = createTempHome();
    writeAdapter(
      home,
      'compat/errors.ts',
      `import { cli, Strategy } from '@jackwener/opencli/registry';
import { CliError, AuthRequiredError } from '@jackwener/opencli/errors';
import { Page as BrowserPage } from '@jackwener/opencli/browser/page';

export default cli({
  site: 'compat',
  name: 'errors',
  strategy: Strategy.PUBLIC,
  args: [{ name: 'mode', default: 'page' }],
  func: async (_page: unknown, args: { mode: string }) => {
    if (args.mode === 'cli') {
      throw new CliError('FETCH_ERROR', 'Upstream returned HTTP 503', 'Try again later');
    }
    if (args.mode === 'auth') {
      throw new AuthRequiredError('example.com', 'Set EXAMPLE_API_KEY first');
    }
    return { hasPageClass: typeof BrowserPage === 'function' };
  },
});
`,
    );

    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    expect(await plugin.run(['site', 'compat/errors'])).toEqual({
      result: { hasPageClass: true },
    });
    await expect(
      plugin.run(['site', 'compat/errors'], undefined, { mode: 'cli' }),
    ).rejects.toMatchObject({
      code: 'FETCH_ERROR',
      message: 'Upstream returned HTTP 503',
      hint: 'Try again later',
    });
    await expect(
      plugin.run(['site', 'compat/errors'], undefined, { mode: 'auth' }),
    ).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
      message: 'example.com: Set EXAMPLE_API_KEY first',
      hint: 'Set EXAMPLE_API_KEY first',
    });
  });

  it('hints to run update when an adapter is missing and the community repo is not installed', async () => {
    const home = createTempHome();
    const plugin = await loadPlugin(ENTRY, {
      options: {},
      source: 'cli',
      progress: () => undefined,
      invoke: async () => ({}),
    });

    await expect(plugin.run(['site', 'hackernews', 'top'])).rejects.toThrow(
      '未找到适配器: hackernews/top（尚未下载 OpenCLI 社区适配器库，请先运行 mearl opencli update）',
    );
    await expect(plugin.run(['site', 'info', 'hackernews', 'top'])).rejects.toThrow(
      '尚未下载 OpenCLI 社区适配器库，请先运行 mearl opencli update',
    );

    mkdirSync(join(home, '.mearl', 'opencli', 'opencli'), { recursive: true });
    await expect(plugin.run(['site', 'hackernews', 'top'])).rejects.toThrow(
      '未找到适配器: hackernews/top；请用 mearl opencli search <关键词> 查找，或运行 mearl opencli update 更新',
    );
  });
});

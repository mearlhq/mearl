// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const require = createRequire(join(process.cwd(), 'package.json'));
const preact = require('preact');
const hooks = require('preact/hooks');
const htm = require('htm');
const root = join(process.cwd(), 'skills/mearl-opencli/assets/toolbox');

const hnAdapter = {
  id: 'hackernews/top',
  site: 'hackernews',
  command: 'top',
  domain: 'news.ycombinator.com',
  strategy: 'PUBLIC',
  supported: true,
  source: 'community',
  description: 'Top stories',
  args: [
    { name: 'limit', type: 'int', default: 20, help: 'Story limit' },
    { name: 'kind', choices: ['top', 'new'], default: 'top', help: 'Story kind' },
  ],
};

const cookieAdapter = {
  id: 'bilibili/hot',
  site: 'bilibili',
  command: 'hot',
  domain: 'www.bilibili.com',
  strategy: 'COOKIE',
  supported: true,
  source: 'community',
  description: 'B站热门视频',
  args: [],
};

const button = text => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === text);

afterEach(() => {
  preact.render(null, document.getElementById('app'));
  document.body.innerHTML = '';
  delete window.mearl;
  delete window.opencliCommand;
  delete window.opencliIcons;
});

async function mount(adapters = [hnAdapter, cookieAdapter], { deferCatalog = false } = {}) {
  document.body.innerHTML = '<div id="app"></div>';
  let resolveCatalog;
  const invoke = vi.fn(async command => {
    if (command === 'catalog') {
      if (deferCatalog) return new Promise(resolve => { resolveCatalog = () => resolve({ installed: true, adapters }); });
      return { installed: true, adapters };
    }
    if (command === 'execute') return { result: [{ rank: 1, title: 'Story 1' }] };
    if (command === 'keepalive') return { operation: 'list', rules: [] };
    if (command === 'host.task.start') return { taskId: 'update-1' };
    return {};
  });
  window.mearl = {
    ready: async () => ({ locale: 'zh_CN' }),
    invoke,
    waitTask: vi.fn(async () => ({})),
    ui: { ...preact, ...hooks, html: htm.bind(preact.h) },
    onContextChange: () => () => {},
  };
  for (const file of ['icons.js', 'command.js', 'app.js']) {
    await import(`data:text/javascript;base64,${Buffer.from(await readFile(join(root, file))).toString('base64')}#${Math.random()}`);
  }
  return { invoke, resolveCatalog: () => resolveCatalog?.() };
}

it('delays loading indicator by 300ms before initial catalog arrives without flashing empty install prompt', async () => {
  const { invoke, resolveCatalog } = await mount([hnAdapter], { deferCatalog: true });
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('catalog', {}));
  // Before 300ms: neither empty prompt nor loading spinner flashes.
  expect(document.body.textContent).not.toContain('尚无 OpenCLI 适配器');
  expect(document.body.textContent).not.toContain('加载中…');
  expect(document.querySelector('.primary-cta')).toBeNull();
  // After 300ms: loading indicator appears while catalog is still pending.
  await vi.waitFor(() => expect(document.body.textContent).toContain('加载中…'), { timeout: 1000 });
  resolveCatalog();
  await vi.waitFor(() => expect(document.querySelector('.adapter')).not.toBeNull());
});

it('groups by site, filters by search query, renders choices select, copies CLI command, and displays JSON tree', async () => {
  const { invoke } = await mount();
  await vi.waitFor(() => expect(document.querySelectorAll('.group')).toHaveLength(2));

  // Filter via search box (matches strategy too)
  const search = document.querySelector('.search-box input');
  search.value = 'public';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.waitFor(() => expect(document.querySelectorAll('.group')).toHaveLength(1));
  expect(document.querySelector('.group-name').textContent).toBe('hackernews');

  // Select adapter and test choices select + command generation
  document.querySelector('.adapter').click();
  await vi.waitFor(() => expect(document.querySelector('.field-select')).not.toBeNull());
  const select = document.querySelector('.field-select');
  select.value = 'new';
  select.dispatchEvent(new Event('change', { bubbles: true }));

  await vi.waitFor(() =>
    expect(document.querySelector('.command-code').textContent.trim()).toBe('mearl opencli hackernews top --kind new'),
  );

  document.querySelector('.command-copy').click();
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('host.clipboard.writeText', {
      text: 'mearl opencli hackernews top --kind new',
    }),
  );

  // Execute and verify JSON tree auto-expands
  button('执行').click();
  await vi.waitFor(() => expect(document.querySelector('.result-drawer.expanded')).not.toBeNull());
  expect(document.querySelector('.json-tree')).not.toBeNull();
});

it('opens keep-alive modal from site group hover button, prefills domain, and adds a rule', async () => {
  const rules = [];
  const { invoke } = await mount();
  invoke.mockImplementation(async (command, input) => {
    if (command === 'catalog') return { installed: true, adapters: [hnAdapter, cookieAdapter] };
    if (command === 'keepalive') {
      if (input?.operation === 'add') {
        const rule = {
          id: 'ka_1',
          name: input.name || 'www.bilibili.com',
          url: input.url,
          origin: new URL(input.url).origin,
          intervalMinutes: input.intervalMinutes || 30,
          enabled: true,
          status: 'ok',
          lastHttpStatus: 200,
          lastCheckedAt: Date.now(),
          consecutiveErrors: 0,
          createdAt: Date.now(),
        };
        rules.splice(0, rules.length, rule);
        return { operation: 'add', rule, rules: [...rules] };
      }
      return { operation: input?.operation || 'list', rules: [...rules] };
    }
    return {};
  });

  await vi.waitFor(() => expect(document.querySelector('.group-keepalive-btn')).not.toBeNull());
  document.querySelector('.group-keepalive-btn').click();
  await vi.waitFor(() => expect(document.querySelector('.modal-dialog')).not.toBeNull());

  const urlInput = document.querySelector('.keepalive-url-input');
  expect(urlInput.value).toBe('https://www.bilibili.com/');
  await vi.waitFor(() => expect(button('添加').disabled).toBe(false));
  button('添加').click();

  await vi.waitFor(() => expect(document.querySelector('.keepalive-row-name')?.textContent).toBe('bilibili'));
  expect(invoke).toHaveBeenCalledWith(
    'keepalive',
    expect.objectContaining({
      operation: 'add',
      url: 'https://www.bilibili.com/',
      name: 'bilibili',
      intervalMinutes: 30,
    }),
  );
});

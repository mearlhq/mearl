// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';

const require = createRequire(join(process.cwd(), 'package.json'));
const preact = require('preact'), hooks = require('preact/hooks'), htm = require('htm');
const root = join(process.cwd(), 'skills/mearl-bbrowser/assets/toolbox');
const adapter = { name: 'demo/search', file: "/tmp/site's/search.js", domain: 'example.test', source: 'local', description: 'Search demo', readOnly: true, args: { query: { required: true }, count: 'Result count' } };
const secondAdapter = { name: 'zhihu/hot', file: '/tmp/zhihu/hot.js', domain: 'zhihu.com', source: 'community', description: 'Hot topics', readOnly: true, args: {} };
const button = text => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === text);
const type = (index, value) => { const node = document.querySelectorAll('.fields textarea')[index]; node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); };
afterEach(() => { preact.render(null, document.getElementById('app')); document.body.innerHTML = ''; delete window.mearl; delete window.bbrowserCommand; delete window.bbrowserIcons; });
async function mount(adapters = [adapter]) {
  document.body.innerHTML = '<div id="app"></div>';
  const invoke = vi.fn(async command => {
    if (command === 'catalog') return { installed: false, adapters };
    if (command === 'execute') return { result: { ok: true, items: [{ title: 'Alpha' }] } };
    if (command === 'host.task.start') return { taskId: 'install' };
  });
  let changeLocale;
  window.mearl = { ready: async () => ({ locale: 'zh_CN' }), invoke, waitTask: vi.fn(async () => ({})), ui: { ...preact, ...hooks, html: htm.bind(preact.h) }, onContextChange(callback) { changeLocale = callback; return () => {}; } };
  for (const file of ['icons.js', 'command.js', 'app.js']) {
    await import(`data:text/javascript;base64,${Buffer.from(await readFile(join(root, file))).toString('base64')}#${Math.random()}`);
  }
  await vi.waitFor(() => expect(document.querySelector('.adapter')).not.toBeNull());
  document.querySelector('.adapter').click();
  await vi.waitFor(() => expect(document.querySelector('.fields')).not.toBeNull());
  return { invoke, changeLocale: value => changeLocale({ locale: value }) };
}
it('copies shell-safe arguments and executes exactly the selected file, retaining drafts across locale changes', async () => {
  const { invoke, changeLocale } = await mount();
  expect(document.querySelectorAll('.fields input, .fields textarea')).toHaveLength(Object.keys(adapter.args).length);
  expect(button('执行').disabled).toBe(true);
  const query = 'a\'b "x" $(echo unsafe) `whoami`\n中文';
  type(0, query); type(1, '0');
  await vi.waitFor(() => expect(button('执行').disabled).toBe(false));
  document.querySelector('.command-copy').click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('host.clipboard.writeText', expect.anything()));
  const copied = invoke.mock.calls.find(([command]) => command === 'host.clipboard.writeText')[1].text;
  const argv = execFileSync('/bin/sh', ['-c', copied.replace('mearl bbrowser site ', "printf '%s\\0' ")], { encoding: 'utf8' }).split('\0').slice(0, -1);
  expect(argv).toEqual([adapter.name, query, '0']);
  const input = { tokens: ['run', adapter.file], args: { query, count: '0' } };
  await vi.waitFor(() => expect(button('执行').disabled).toBe(false));
  changeLocale('en');
  await vi.waitFor(() => expect(button('Execute')).toBeDefined());
  expect(document.querySelector('.fields textarea').value).toBe(query);
  button('Execute').click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('execute', input));
});
it('uses short names and keeps sparse or option-like arguments unambiguous', async () => {
  await mount();
  expect(window.bbrowserCommand({ ...adapter, name: 'zhihu/me', args: {} }, {}).text).toBe('mearl bbrowser site zhihu/me');
  expect(window.bbrowserCommand(adapter, { query: 'topic', count: '10' }).text).toBe('mearl bbrowser site demo/search topic 10');
  for (const args of [{ count: '10' }, { query: '--help' }]) {
    const command = window.bbrowserCommand(adapter, args);
    const payload = execFileSync('/bin/sh', ['-c', command.text.replace('mearl bbrowser --payload ', "printf '%s' ")], { encoding: 'utf8' });
    expect(JSON.parse(payload)).toEqual({ command: 'site', input: { tokens: ['run', adapter.name], args } });
  }
});
it('retains arguments on business errors and does not retry execution', async () => {
  const { invoke } = await mount();
  type(0, 'topic');
  await vi.waitFor(() => expect(button('执行').disabled).toBe(false));
  invoke.mockImplementation(async () => ({ success: false, error: { message: 'Please log in' }, result: { error: 'Please log in' } }));
  button('执行').click();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('host.toast', { message: 'Please log in', type: 'error' }));
  expect(document.querySelector('.fields textarea').value).toBe('topic');
  expect(invoke.mock.calls.filter(([command]) => command === 'execute')).toHaveLength(1);
});
it('installs through a background task and reloads the catalog after completion', async () => {
  const { invoke } = await mount();
  button('安装社区库').click();
  await vi.waitFor(() => expect(window.mearl.waitTask).toHaveBeenCalledWith('install', expect.anything()));
  await vi.waitFor(() => expect(invoke.mock.calls.filter(([command]) => command === 'catalog')).toHaveLength(2));
  expect(invoke).toHaveBeenCalledWith('host.task.start', expect.objectContaining({ command: 'site', input: { tokens: ['update'] } }));
});

it('shows loading on the trigger and reports transport failures through the host toast without inserting layout rows', async () => {
  const { invoke } = await mount();
  type(0, 'topic');
  await vi.waitFor(() => expect(button('执行').disabled).toBe(false));
  let reject;
  invoke.mockImplementation(command => command === 'execute' ? new Promise((_, fail) => { reject = fail; }) : Promise.resolve());
  button('执行').click();
  await vi.waitFor(() => expect(button('执行').getAttribute('aria-busy')).toBe('true'));
  expect(button('执行').querySelector('.spinning')).not.toBeNull();
  reject(new Error('Transport unavailable'));
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('host.toast', { message: 'Transport unavailable', type: 'error' }));
  await vi.waitFor(() => expect(button('执行').getAttribute('aria-busy')).toBe('false'));
  expect(document.querySelector('[role=status], [role=alert]')).toBeNull();
  expect(button('执行').disabled).toBe(false);
});

it('scopes results per adapter, defaults result drawer collapsed, and toggles tree/raw with result copy', async () => {
  const { invoke } = await mount([adapter, secondAdapter]);
  expect(document.querySelector('.result-drawer.collapsed')).not.toBeNull();

  type(0, 'topic');
  await vi.waitFor(() => expect(button('执行').disabled).toBe(false));
  button('执行').click();

  // Auto-expands into interactive JSON tree after execution
  await vi.waitFor(() => expect(document.querySelector('.result-drawer.expanded')).not.toBeNull());
  expect(document.querySelector('.json-tree')).not.toBeNull();

  // Switch to Raw JSON view and copy result JSON
  button('原文').click();
  await vi.waitFor(() => expect(document.querySelector('.result-pre')).not.toBeNull());
  expect(document.querySelector('.result-pre').textContent).toContain('"Alpha"');

  document.querySelector('button[aria-label="复制 JSON"]').click();
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenCalledWith('host.clipboard.writeText', {
      text: JSON.stringify({ ok: true, items: [{ title: 'Alpha' }] }, null, 2),
    }),
  );

  // Switching to an unrun adapter collapses the result bar and hides the previous result
  document.querySelectorAll('.adapter')[1].click();
  await vi.waitFor(() => expect(document.querySelector('.result-drawer.collapsed')).not.toBeNull());
  expect(document.querySelector('.result-pre')).toBeNull();

  // Switching back restores the draft and previous result
  document.querySelectorAll('.adapter')[0].click();
  await vi.waitFor(() => expect(document.querySelector('.result-drawer.expanded')).not.toBeNull());
  expect(document.querySelector('.fields textarea').value).toBe('topic');

  // Reset button clears the current adapter draft
  document.querySelector('button[aria-label="重置参数"]').click();
  await vi.waitFor(() => expect(document.querySelector('.fields textarea').value).toBe(''));
});

it('unwraps null results without leaking session metadata and paginates large JSON trees', async () => {
  const { invoke } = await mount([adapter]);
  type(0, 'topic');
  await vi.waitFor(() => expect(button('执行').disabled).toBe(false));

  invoke.mockImplementationOnce(async () => ({ result: null, session: { sessionId: 'secret' } }));
  button('执行').click();
  await vi.waitFor(() => expect(document.querySelector('.result-pre')).not.toBeNull());
  expect(document.querySelector('.result-pre').textContent).toBe('null');
  expect(document.querySelector('.result-pre').textContent).not.toContain('secret');

  invoke.mockImplementationOnce(async () => ({
    result: Array.from({ length: 65 }, (_, index) => ({ index })),
  }));
  button('执行').click();
  await vi.waitFor(() => expect(document.querySelector('.jt-more')).not.toBeNull());
  expect(document.querySelector('.jt-more').textContent).toContain('15');
  document.querySelector('.jt-more').click();
  await vi.waitFor(() => expect(document.querySelector('.jt-more')).toBeNull());
});

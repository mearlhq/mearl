// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

describe('tab manager toolbox language', () => {
  it('updates labels and a pending confirmation without fetching or closing tabs', async () => {
    const root = join(process.cwd(), 'skills/browser-tab-manager/assets/toolbox');
    document.body.innerHTML = (await readFile(join(root, 'index.html'), 'utf8'))
      .replace(/<link\b[^>]*>/gi, '')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    const invoke = vi.fn(async () => ({ count: 2, mearlCount: 2, groups: [
      { groupId: 1, windowId: 1, title: 'Project', color: 'blue', tabIds: [1, 2] },
    ] }));
    let changeContext;
    window.mearl = {
      ready: async () => ({ locale: 'zh_CN' }), invoke,
      onContextChange: listener => { changeContext = listener; return () => {}; },
    };
    await new Function(`return ${await readFile(join(root, 'app.js'), 'utf8')}`)();
    document.querySelector('[aria-label="关闭「Project」分组及全部标签页"]').click();
    expect(document.querySelector('.group-confirm').textContent).toContain('关闭 2 个标签页？');
    changeContext({ locale: 'en' });
    expect(document.querySelector('.group-confirm').textContent).toContain('Close 2 tabs?');
    expect(document.querySelector('#group-title').textContent).toBe('Smart group');
    expect(document.querySelector('#tab-count').textContent).toBe('2');
    expect(invoke).toHaveBeenCalledOnce();
    changeContext({ locale: 'zh_CN' });
    expect(document.querySelector('.group-confirm').textContent).toContain('关闭 2 个标签页？');
    delete window.mearl;
    document.body.replaceChildren();
  });

  it('keeps close disabled and avoids flashing loading status on fast open, revealing slow loads progressively', async () => {
    vi.useFakeTimers();
    try {
      const root = join(process.cwd(), 'skills/browser-tab-manager/assets/toolbox');
      document.body.innerHTML = (await readFile(join(root, 'index.html'), 'utf8'))
        .replace(/<link\b[^>]*>/gi, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

      expect(document.querySelector('main').hasAttribute('data-pending')).toBe(true);
      expect(document.querySelector('#close').disabled).toBe(true);

      let resolveSummary;
      const invoke = vi.fn(() => new Promise(resolve => { resolveSummary = resolve; }));
      window.mearl = {
        ready: async () => ({ locale: 'zh_CN' }),
        invoke,
        onContextChange: () => () => {},
      };

      const bootPromise = new Function(`return ${await readFile(join(root, 'app.js'), 'utf8')}`)();
      await Promise.resolve();
      await Promise.resolve();

      expect(document.querySelector('main').hasAttribute('data-pending')).toBe(true);
      expect(document.querySelector('#status').textContent).toBe('');

      vi.advanceTimersByTime(180);
      expect(document.querySelector('main').hasAttribute('data-pending')).toBe(false);
      expect(document.querySelector('#status').textContent).toBe('');

      vi.advanceTimersByTime(120);
      expect(document.querySelector('#status').textContent).toBe('正在读取标签页…');

      resolveSummary({ count: 3, mearlCount: 0, groups: [] });
      await bootPromise;

      expect(document.querySelector('#tab-count').textContent).toBe('3');
      expect(document.querySelector('#mearl-count').textContent).toBe('0');
      expect(document.querySelector('#close').disabled).toBe(true);
      expect(document.querySelector('#status').textContent).toBe('');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      delete window.mearl;
      document.body.replaceChildren();
    }
  });

  it('reveals main even when window.mearl.ready rejects', async () => {
    vi.useFakeTimers();
    try {
      const root = join(process.cwd(), 'skills/browser-tab-manager/assets/toolbox');
      document.body.innerHTML = (await readFile(join(root, 'index.html'), 'utf8'))
        .replace(/<link\b[^>]*>/gi, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

      window.mearl = {
        ready: async () => {
          throw new Error('bridge unavailable');
        },
        invoke: vi.fn(),
      };

      await expect(
        new Function(`return ${await readFile(join(root, 'app.js'), 'utf8')}`)(),
      ).rejects.toThrow('bridge unavailable');
      expect(document.querySelector('main').hasAttribute('data-pending')).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      delete window.mearl;
      document.body.replaceChildren();
    }
  });
});

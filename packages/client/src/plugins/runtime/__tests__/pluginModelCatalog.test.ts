import { expect, it, vi } from 'vitest';
import { PluginModelCatalog } from '../pluginModelCatalog.js';

it('coalesces discovery, caches successful results and isolates caller mutations', async () => {
  let resolve!: (value: any) => void;
  const discover = vi.fn(
    () =>
      new Promise<any>(done => {
        resolve = done;
      }),
  );
  const catalog = new PluginModelCatalog(discover);
  const first = catalog.list(),
    second = catalog.list();
  expect(discover).toHaveBeenCalledOnce();
  resolve([{ id: 'local-model', displayName: 'Local model' }]);
  const value = await first;
  value.models[0].id = 'mutated';
  expect((await second).models[0].id).toBe('local-model');
  expect((await catalog.list()).models[0].id).toBe('local-model');
  expect(discover).toHaveBeenCalledOnce();
  await catalog.close();
});
it('does not cache failures and cancels pending discovery on close', async () => {
  const discover = vi
    .fn()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockImplementation(
      signal =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        ),
    );
  const catalog = new PluginModelCatalog(discover);
  await expect(catalog.list()).rejects.toThrow('Unavailable');
  const pending = catalog.list();
  const assertion = expect(pending).rejects.toBeDefined();
  await catalog.close();
  await assertion;
  expect(discover).toHaveBeenCalledTimes(2);
  expect(() => catalog.list('other')).toThrow();
});

it('returns the last catalog immediately while coalescing an expired refresh', async () => {
  let now = 0,
    resolve!: (value: any) => void;
  const discover = vi
    .fn()
    .mockResolvedValueOnce([{ id: 'old', displayName: 'Old' }])
    .mockImplementation(
      () =>
        new Promise(done => {
          resolve = done;
        }),
    );
  const catalog = new PluginModelCatalog(discover, () => now);
  await catalog.list();
  now = 120001;
  expect((await catalog.list()).models[0].id).toBe('old');
  expect((await catalog.list()).models[0].id).toBe('old');
  expect(discover).toHaveBeenCalledTimes(2);
  resolve([{ id: 'new', displayName: 'New' }]);
  await vi.waitFor(async () => expect((await catalog.list()).models[0].id).toBe('new'));
  await catalog.close();
});
it('preserves a usable catalog after refresh failure and backs off repeated discovery', async () => {
  let now = 0;
  const discover = vi
    .fn()
    .mockResolvedValueOnce([{ id: 'saved', displayName: 'Saved' }])
    .mockRejectedValue(new Error('Offline'));
  const catalog = new PluginModelCatalog(discover, () => now);
  await catalog.list();
  now = 120001;
  expect((await catalog.list()).models[0].id).toBe('saved');
  await Promise.resolve();
  await Promise.resolve();
  expect((await catalog.list()).models[0].id).toBe('saved');
  expect(discover).toHaveBeenCalledTimes(2);
  now += 30001;
  expect((await catalog.list()).models[0].id).toBe('saved');
  expect(discover).toHaveBeenCalledTimes(3);
  await catalog.close();
});
it('caches model lists independently per provider and caches capabilities', async () => {
  const discover = vi.fn(async (_signal: AbortSignal, provider = 'codex') => [
    { id: `${provider}-model`, displayName: provider },
  ]);
  const discoverCapabilities = vi.fn(async () => ({
    providers: [
      {
        provider: 'codex',
        displayName: 'Codex',
        available: true,
        modes: ['agent' as const],
        permissions: ['read-only' as const],
        structuredOutput: true,
        streaming: true,
        cancellation: true,
        listModels: true,
        customModel: true,
        reasoningEffort: true,
      },
      {
        provider: 'antigravity',
        displayName: 'Antigravity',
        available: true,
        modes: ['agent' as const],
        permissions: ['read-only' as const],
        structuredOutput: false,
        streaming: true,
        cancellation: true,
        listModels: false,
        customModel: false,
        reasoningEffort: false,
      },
    ],
  }));
  const catalog = new PluginModelCatalog(discover, Date.now, discoverCapabilities);
  expect((await catalog.list('codex')).models[0].id).toBe('codex-model');
  expect((await catalog.list('antigravity')).models[0].id).toBe('antigravity-model');
  expect(discover).toHaveBeenCalledTimes(2);
  const [caps1, caps2] = await Promise.all([catalog.capabilities(), catalog.capabilities()]);
  expect(caps1.providers.map(p => p.provider)).toEqual(['codex', 'antigravity']);
  expect(caps2.providers).toHaveLength(2);
  expect(discoverCapabilities).toHaveBeenCalledTimes(1);
  await catalog.close();
});

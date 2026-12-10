import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCapabilityStorage } from '../browserCapabilities';

describe('createCapabilityStorage', () => {
  let local: Record<string, unknown>;

  beforeEach(() => {
    local = {};
    (globalThis as any).chrome = {
      storage: {
        local: {
          get: vi.fn(async (key: string) =>
            Object.hasOwn(local, key) ? { [key]: local[key] } : {},
          ),
          set: vi.fn(async (values: Record<string, unknown>) => {
            Object.assign(local, structuredClone(values));
          }),
          remove: vi.fn(async (key: string) => {
            delete local[key];
          }),
        },
      },
    };
  });

  it('isolates data per bundleId, serializes concurrent writes, and removes empty storage maps', async () => {
    const a = createCapabilityStorage('bundle-a');
    const b = createCapabilityStorage('bundle-b');

    await Promise.all([a.set('k1', 1), a.set('k2', 2), b.set('k1', 'other')]);
    expect(await a.get('k1')).toBe(1);
    expect(await a.get('k2')).toBe(2);
    expect(await b.get('k1')).toBe('other');

    await a.delete('k1');
    await a.delete('k2');
    expect(local['capability-storage:bundle-a']).toBeUndefined();
    expect(local['capability-storage:bundle-b']).toEqual({ k1: 'other' });
  });

  it('rejects invalid and prototype-polluting keys', async () => {
    const store = createCapabilityStorage('bundle-a');
    for (const badKey of ['', '__proto__', 'constructor', 'prototype', 'bad key', 'a'.repeat(81)]) {
      await expect(store.set(badKey, 1)).rejects.toThrow('Invalid capability storage key');
      await expect(store.get(badKey)).rejects.toThrow('Invalid capability storage key');
    }
  });

  it('enforces the 32-key and 256 KiB quotas', async () => {
    const store = createCapabilityStorage('bundle-quota');
    for (let i = 0; i < 32; i++) {
      await store.set(`k${i}`, i);
    }
    await expect(store.set('k32', 32)).rejects.toThrow('key limit exceeded');

    const big = createCapabilityStorage('bundle-big');
    await expect(big.set('payload', 'x'.repeat(262_144))).rejects.toThrow('quota exceeded');
  });
});

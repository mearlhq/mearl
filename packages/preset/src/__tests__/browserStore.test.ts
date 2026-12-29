import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowserBundleStore, bundleDigest, prepareBrowserPreset } from '../bundles.js';

vi.stubGlobal('crypto', webcrypto);

const encoder = new TextEncoder();
const stores: BrowserBundleStore[] = [];

afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.close()));
  vi.restoreAllMocks();
});

describe('BrowserBundleStore activation and legacy upgrade', () => {
  it('activates, restores offline, and upgrades from a legacy preset in one IndexedDB transaction', async () => {
    const indexedDB = new IDBFactory();
    const store = new BrowserBundleStore({ indexedDB, mearlApiVersion: '2.0.0' });
    stores.push(store);

    // 1. Seed a legacy v1 browser preset + installation overrides directly in IndexedDB
    const legacyRev = '9'.repeat(64);
    const v1InstallRev = '1'.repeat(64);
    await store.list(); // ensures DB is initialized
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('mearl-capabilities-v3');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['preset', 'bundles'], 'readwrite');
      tx.objectStore('preset').put(
        {
          schemaVersion: 1,
          source: 'https://cdn.example.com/v1/preset.json',
          revision: legacyRev,
          bundleRevisions: { sim: '8'.repeat(64) },
        },
        'active',
      );
      tx.objectStore('preset').put(
        {
          revision: v1InstallRev,
          browserRevision: legacyRev,
          overrides: {
            services: { accountsEnabled: false },
            capabilities: { sim: { theme: 'dark' } },
          },
        },
        'installation',
      );
      tx.objectStore('preset').put('a'.repeat(64), 'installationToken');
      tx.objectStore('bundles').put({
        id: 'sim',
        revision: '8'.repeat(64),
        byteLength: 10,
        bundle: {
          source: 'https://cdn.example.com/v1/sim/bundle.json',
          revision: '8'.repeat(64),
          manifest: { schemaVersion: 1, id: 'sim', version: '1.0.0', resources: {} },
        },
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    // 2. list() detects legacy state and surfaces legacySource + migrated overrides
    const beforeUpgrade = await store.list();
    expect(beforeUpgrade.legacyActiveRevision).toBe(legacyRev);
    expect(beforeUpgrade.legacySource).toBe('https://cdn.example.com/v1/preset.json');
    expect(beforeUpgrade.legacyOverrides).toEqual({
      host: { services: { accountsEnabled: false } },
      packages: { sim: { theme: 'dark' } },
    });
    expect(await store.activePreset()).toBeUndefined();

    // 3. Atomically upgrade to v2 using expectedRevision + expectedInstallationToken
    const v2Profile = encoder.encode(JSON.stringify({ name: 'sim/v2' }));
    const v2Docs: Record<string, Uint8Array> = {
      'https://cdn.example.com/v2/preset.json': encoder.encode(
        JSON.stringify({
          schemaVersion: 2,
          id: 'team',
          version: '2.0.0',
          packages: { sim: { source: './sim/bundle.json', targets: ['browser'] } },
          bindings: { appProfiles: { sample: 'sim/v2' } },
        }),
      ),
      'https://cdn.example.com/v2/sim/bundle.json': encoder.encode(
        JSON.stringify({
          schemaVersion: 2,
          id: 'sim',
          version: '2.0.0',
          permissions: { origins: ['https://api.example.com/*'] },
          resources: {
            'v2.json': { sha256: await bundleDigest(v2Profile), byteLength: v2Profile.byteLength },
          },
          contributions: { appProfiles: ['v2.json'] },
        }),
      ),
      'https://cdn.example.com/v2/sim/v2.json': v2Profile,
    };

    const prepared = await prepareBrowserPreset('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => v2Docs[url],
    });
    const v2InstallRev = '2'.repeat(64);
    await store.activatePreset(
      prepared.snapshot,
      prepared.bundles.map(bundle => ({
        bundle,
        expectedRevision: beforeUpgrade.revisions[bundle.manifest.id] ?? null,
      })),
      beforeUpgrade.activeRevision,
      {
        installation: {
          revision: v2InstallRev,
          browserRevision: prepared.snapshot.revision,
          overrides: beforeUpgrade.legacyOverrides ?? {},
        },
        expectedInstallationToken: beforeUpgrade.installationToken,
      },
    );

    // 4. Offline restore verifies v2 snapshot, bundles, and migrated overrides
    const active = await store.activePreset();
    expect(active?.snapshot.revision).toBe(prepared.snapshot.revision);
    expect(active?.preset.bindings.appProfiles).toEqual({ sample: 'sim/v2' });

    const afterUpgrade = await store.list();
    expect(afterUpgrade.legacyActiveRevision).toBeNull();
    expect(afterUpgrade.errors).toEqual([]);
    expect(afterUpgrade.bundles).toHaveLength(1);
    expect(afterUpgrade.bundles[0].manifest.schemaVersion).toBe(2);
    expect(afterUpgrade.installation?.revision).toBe(v2InstallRev);
    expect(afterUpgrade.installation?.overrides).toEqual({
      host: { services: { accountsEnabled: false } },
      packages: { sim: { theme: 'dark' } },
    });
  });
});

import { webcrypto } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserBundleStore,
  bundleDigest,
  prepareBrowserPreset,
  prepareBrowserPresetV2,
} from '../bundles.js';

vi.stubGlobal('crypto', webcrypto);

const encoder = new TextEncoder();
const stores: BrowserBundleStore[] = [];

afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.close()));
  vi.restoreAllMocks();
});

describe('BrowserBundleStore v2 activation and v1 -> v2 upgrade', () => {
  it('activates, restores offline, and upgrades from a legacy v1 preset in one IndexedDB transaction', async () => {
    const indexedDB = new IDBFactory();
    const storeV1 = new BrowserBundleStore({ indexedDB, mearlApiVersion: '1.0.0' });
    const storeV2 = new BrowserBundleStore({ indexedDB, mearlApiVersion: '2.0.0' });
    stores.push(storeV1, storeV2);

    // 1. Seed a legacy v1 browser preset + installation overrides
    const v1Profile = encoder.encode(JSON.stringify({ name: 'sim/v1' }));
    const v1Docs: Record<string, Uint8Array> = {
      'https://cdn.example.com/v1/preset.json': encoder.encode(
        JSON.stringify({
          schemaVersion: 1,
          id: 'team',
          version: '1.0.0',
          packages: { sim: { source: './sim/bundle.json', targets: ['browser'] } },
          appProfiles: { sample: 'sim/v1' },
        }),
      ),
      'https://cdn.example.com/v1/sim/bundle.json': encoder.encode(
        JSON.stringify({
          schemaVersion: 1,
          id: 'sim',
          version: '1.0.0',
          resources: {
            'v1.json': { sha256: await bundleDigest(v1Profile), byteLength: v1Profile.byteLength },
          },
          contributions: { appProfiles: ['v1.json'] },
        }),
      ),
      'https://cdn.example.com/v1/sim/v1.json': v1Profile,
    };

    const preparedV1 = await prepareBrowserPreset('https://cdn.example.com/v1/preset.json', {
      mearlApiVersion: '1.0.0',
      load: async url => v1Docs[url],
    });
    const v1InstallRev = '1'.repeat(64);
    await storeV1.activatePreset(
      preparedV1.snapshot,
      preparedV1.bundles.map(bundle => ({ bundle, expectedRevision: null })),
      null,
      {
        installation: {
          revision: v1InstallRev,
          browserRevision: preparedV1.snapshot.revision,
          overrides: {
            services: { accountsEnabled: false },
            capabilities: { sim: { theme: 'dark' } },
          },
        },
        expectedInstallationToken: null,
      },
    );

    // 2. listV2() detects legacy v1 state and surfaces migrated overrides (Scheme A)
    const beforeUpgrade = await storeV2.listV2();
    expect(beforeUpgrade.legacyV1ActiveRevision).toBe(preparedV1.snapshot.revision);
    expect(beforeUpgrade.legacyV1Overrides).toEqual({
      host: { services: { accountsEnabled: false } },
      packages: { sim: { theme: 'dark' } },
    });
    expect(await storeV2.activePresetV2()).toBeUndefined();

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

    const preparedV2 = await prepareBrowserPresetV2('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => v2Docs[url],
    });
    const v2InstallRev = '2'.repeat(64);
    await storeV2.activatePresetV2(
      preparedV2.snapshot,
      preparedV2.bundles.map(bundle => ({
        bundle,
        expectedRevision: beforeUpgrade.revisions[bundle.manifest.id] ?? null,
      })),
      beforeUpgrade.activeRevision,
      {
        installation: {
          revision: v2InstallRev,
          browserRevision: preparedV2.snapshot.revision,
          overrides: beforeUpgrade.legacyV1Overrides ?? {},
        },
        expectedInstallationToken: beforeUpgrade.installationToken,
      },
    );

    // 4. Offline restore verifies v2 snapshot, bundles, and migrated overrides
    const active = await storeV2.activePresetV2();
    expect(active?.snapshot.revision).toBe(preparedV2.snapshot.revision);
    expect(active?.preset.bindings.appProfiles).toEqual({ sample: 'sim/v2' });

    const afterUpgrade = await storeV2.listV2();
    expect(afterUpgrade.legacyV1ActiveRevision).toBeNull();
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

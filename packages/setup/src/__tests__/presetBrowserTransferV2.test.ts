import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PresetManifestV2 } from '@mearl/preset';
import { bundleDigest, preparePresetV2, receiveBrowserPresetV2 } from '@mearl/preset/bundles';
import type { BundleManifestV2 } from '@mearl/preset/capabilities';
import { PresetInstallationStore } from '../presetStore.js';
import { PresetBrowserTransfer } from '../presetBrowserTransfer.js';
import { MEARL_INSTALLATION_V2_CONFIG_URL, resolveInstallationV2ConfigUrl } from '../preset.js';

const encoder = new TextEncoder();
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('PresetBrowserTransfer v2 end-to-end', () => {
  it('streams a v2 browser projection from PresetInstallationStore to receiveBrowserPresetV2', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mearl-transfer-v2-'));
    tempDirs.push(dir);

    const profileBytes = encoder.encode(JSON.stringify({ name: 'app-sim/shop' }));
    const nodeBytes = encoder.encode('module.exports = () => ({});');

    const browserBundle: BundleManifestV2 = {
      schemaVersion: 2,
      id: 'app-sim',
      version: '2.0.0',
      permissions: { origins: ['https://api.example.com/*'] },
      resources: {
        'shop.json': {
          sha256: await bundleDigest(profileBytes),
          byteLength: profileBytes.byteLength,
        },
      },
      contributions: { appProfiles: ['shop.json'] },
    };

    const nodeBundle: BundleManifestV2 = {
      schemaVersion: 2,
      id: 'node-ext',
      version: '2.0.0',
      resources: {
        'runtime.cjs': { sha256: await bundleDigest(nodeBytes), byteLength: nodeBytes.byteLength },
      },
      contributions: {
        runtimes: { node: { 'native-host': { entry: 'runtime.cjs', bindings: { 'x.y': 'y' } } } },
      },
    };

    const presetDoc: PresetManifestV2 = {
      schemaVersion: 2,
      id: 'team',
      version: '2.0.0',
      packages: {
        'app-sim': { source: './app-sim/bundle.json' },
        'node-ext': { source: './node-ext/bundle.json' },
      },
      bindings: { appProfiles: { shop: 'app-sim/shop' } },
    };

    const files: Record<string, Uint8Array> = {
      'https://cdn.example.com/v2/preset.json': encoder.encode(JSON.stringify(presetDoc)),
      'https://cdn.example.com/v2/app-sim/bundle.json': encoder.encode(
        JSON.stringify(browserBundle),
      ),
      'https://cdn.example.com/v2/app-sim/shop.json': profileBytes,
      'https://cdn.example.com/v2/node-ext/bundle.json': encoder.encode(JSON.stringify(nodeBundle)),
      'https://cdn.example.com/v2/node-ext/runtime.cjs': nodeBytes,
    };

    const store = new PresetInstallationStore({ directory: dir, mearlApiVersion: '2.0.0' });
    const prepared = await preparePresetV2('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => files[url],
    });
    const receipt = await store.applyV2(prepared, {
      expectedRevision: null,
      overrides: { host: { services: { accountsEnabled: false } } },
    });

    const transfer = new PresetBrowserTransfer(store);
    expect(await transfer.selectedRevision(receipt.revision)).toBe(receipt.revision);

    const received = await receiveBrowserPresetV2(receipt.revision, {
      mearlApiVersion: '2.0.0',
      transport: req => transfer.handle(req),
    });
    expect(received.prepared.snapshot.scope).toBe('browser');
    expect(Object.keys(received.prepared.snapshot.bundleRevisions)).toEqual(['app-sim']);
    expect(received.installation.overrides).toEqual({
      host: { services: { accountsEnabled: false } },
    });
    await received.release();

    expect(MEARL_INSTALLATION_V2_CONFIG_URL).toMatch(/\/installation-v2\.json$/);
    expect(
      resolveInstallationV2ConfigUrl('http://127.0.0.1:8080/installation-v2.json', true).href,
    ).toBe('http://127.0.0.1:8080/installation-v2.json');
  });
});

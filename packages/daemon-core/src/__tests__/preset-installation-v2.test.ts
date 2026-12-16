import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bundleDigest,
  preparePreset,
  preparePresetV2,
  type BundleManifest,
} from '@mearl/preset/bundles';
import type { BundleManifestV2 } from '@mearl/preset/capabilities';
import type { PresetManifest, PresetManifestV2 } from '@mearl/preset';
import {
  PresetInstallationStore,
  presetSelectionRevision,
  readInstallationManagement,
} from '../preset-installation.js';

const encoder = new TextEncoder();
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mearl-preset-v2-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PresetInstallationStore v2 & Scheme A migration', () => {
  it('persists, verifies, reads management metadata, and garbage-collects v2 presets', async () => {
    const dir = makeTempDir();
    const store = new PresetInstallationStore({ directory: dir, mearlApiVersion: '2.0.0' });

    const profileBytes = encoder.encode(JSON.stringify({ name: 'app-sim/shop' }));
    const nodeBytes = encoder.encode('module.exports = () => ({ ping: () => "pong" });');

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
      id: 'node-core',
      version: '2.0.0',
      defaults: { timeout: 15 },
      resources: {
        'runtime.cjs': { sha256: await bundleDigest(nodeBytes), byteLength: nodeBytes.byteLength },
      },
      contributions: {
        runtimes: {
          node: { 'native-host': { entry: 'runtime.cjs', bindings: { 'x.ping': 'ping' } } },
        },
      },
    };

    const presetDoc: PresetManifestV2 = {
      schemaVersion: 2,
      id: 'team',
      version: '2.0.0',
      management: {
        setup: { package: '@example/setup', version: 'latest', runtime: '>=2.0.0' },
      },
      packages: {
        'app-sim': { source: './app-sim/bundle.json' },
        'node-core': { source: './node-core/bundle.json' },
      },
      bindings: { appProfiles: { shop: 'app-sim/shop' } },
      defaults: {
        host: {
          links: { agentDocs: 'https://docs.example.com/agent' },
          skillCatalog: { demo: { description: 'Demo skill' } },
          skillCatalogSource: 'https://github.com/example/skills',
        },
        packages: {
          'node-core': { timeout: 30 },
        },
      },
      permissions: { origins: ['https://cdn.example.com/*'] },
    };

    const files: Record<string, Uint8Array> = {
      'https://cdn.example.com/v2/preset.json': encoder.encode(JSON.stringify(presetDoc)),
      'https://cdn.example.com/v2/app-sim/bundle.json': encoder.encode(
        JSON.stringify(browserBundle),
      ),
      'https://cdn.example.com/v2/app-sim/shop.json': profileBytes,
      'https://cdn.example.com/v2/node-core/bundle.json': encoder.encode(
        JSON.stringify(nodeBundle),
      ),
      'https://cdn.example.com/v2/node-core/runtime.cjs': nodeBytes,
    };

    const prepared = await preparePresetV2('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => files[url],
    });

    const receipt = await store.applyV2(prepared, { expectedRevision: null });
    expect(receipt.schemaVersion).toBe(2);
    expect(receipt.resolvedOrigins).toEqual([
      'https://cdn.example.com/*',
      'https://api.example.com/*',
    ]);

    const current = await store.currentV2({ verifyResources: true });
    expect(current.receipt?.revision).toBe(receipt.revision);
    expect(current.activation?.modules['node-core'].config).toEqual({ timeout: 30 });
    expect(presetSelectionRevision(current)).toBe(receipt.revision);

    const mgmt = await readInstallationManagement({ directory: dir });
    expect(mgmt.setup?.package).toBe('@example/setup');
    expect(mgmt.agentDocs).toBe('https://docs.example.com/agent');
    expect(mgmt.skillCatalog?.demo.description).toBe('Demo skill');

    await store.collectGarbage();
    const afterGc = await store.currentV2({ verifyResources: true });
    expect(afterGc.receipt?.revision).toBe(receipt.revision);
  });

  it('detects legacy v1 receipt and migrates flat user overrides automatically in applyV2 (Scheme A)', async () => {
    const dir = makeTempDir();
    const storeV1 = new PresetInstallationStore({ directory: dir, mearlApiVersion: '1.0.0' });
    const storeV2 = new PresetInstallationStore({ directory: dir, mearlApiVersion: '2.0.0' });

    const nodeBytesV1 = encoder.encode('module.exports = () => ({ old: () => 1 });');
    const v1Bundle: BundleManifest = {
      schemaVersion: 1,
      id: 'node-core',
      version: '1.0.0',
      resources: {
        'runtime.cjs': {
          sha256: await bundleDigest(nodeBytesV1),
          byteLength: nodeBytesV1.byteLength,
        },
      },
      contributions: {
        nodeRuntimes: { 'native-host': { entry: 'runtime.cjs', bindings: { 'x.old': 'old' } } },
      },
    };
    const v1Preset: PresetManifest = {
      schemaVersion: 1,
      id: 'team',
      version: '1.0.0',
      packages: { 'node-core': { source: './node-core/bundle.json', targets: ['node'] } },
    };
    const v1Files: Record<string, Uint8Array> = {
      'https://cdn.example.com/v1/preset.json': encoder.encode(JSON.stringify(v1Preset)),
      'https://cdn.example.com/v1/node-core/bundle.json': encoder.encode(JSON.stringify(v1Bundle)),
      'https://cdn.example.com/v1/node-core/runtime.cjs': nodeBytesV1,
    };
    const preparedV1 = await preparePreset('https://cdn.example.com/v1/preset.json', {
      mearlApiVersion: '1.0.0',
      load: async url => v1Files[url],
    });
    const receiptV1 = await storeV1.apply(preparedV1, {
      expectedRevision: null,
      overrides: {
        services: { accountsEnabled: false },
        capabilities: { 'node-core': { timeout: 99 } },
      },
    });

    const detected = await storeV2.currentV2({ verifyResources: false });
    expect(detected.legacyV1?.revision).toBe(receiptV1.revision);
    expect(detected.receipt).toBeUndefined();

    const nodeBytesV2 = encoder.encode('module.exports = () => ({ next: () => 2 });');
    const v2Bundle: BundleManifestV2 = {
      schemaVersion: 2,
      id: 'node-core',
      version: '2.0.0',
      defaults: { timeout: 10 },
      resources: {
        'runtime.cjs': {
          sha256: await bundleDigest(nodeBytesV2),
          byteLength: nodeBytesV2.byteLength,
        },
      },
      contributions: {
        runtimes: {
          node: { 'native-host': { entry: 'runtime.cjs', bindings: { 'x.next': 'next' } } },
        },
      },
    };
    const v2Preset: PresetManifestV2 = {
      schemaVersion: 2,
      id: 'team',
      version: '2.0.0',
      packages: { 'node-core': { source: './node-core/bundle.json', targets: ['node'] } },
    };
    const v2Files: Record<string, Uint8Array> = {
      'https://cdn.example.com/v2/preset.json': encoder.encode(JSON.stringify(v2Preset)),
      'https://cdn.example.com/v2/node-core/bundle.json': encoder.encode(JSON.stringify(v2Bundle)),
      'https://cdn.example.com/v2/node-core/runtime.cjs': nodeBytesV2,
    };
    const preparedV2 = await preparePresetV2('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => v2Files[url],
    });

    const receiptV2 = await storeV2.applyV2(preparedV2, {
      expectedRevision: presetSelectionRevision(detected),
    });
    expect(receiptV2.schemaVersion).toBe(2);
    expect(receiptV2.overrides).toEqual({
      host: { services: { accountsEnabled: false } },
      packages: { 'node-core': { timeout: 99 } },
    });

    const verified = await storeV2.currentV2({ verifyResources: true });
    expect(verified.legacyV1).toBeUndefined();
    expect(verified.activation?.modules['node-core'].config).toEqual({ timeout: 99 });
  });
});

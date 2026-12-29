import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bundleDigest, preparePreset } from '@mearl/preset/bundles';
import type { BundleManifest } from '@mearl/preset/capabilities';
import { prepareCapabilitySnapshot, type PresetManifest } from '@mearl/preset';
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

    const browserBundle: BundleManifest = {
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

    const nodeBundle: BundleManifest = {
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

    const presetDoc: PresetManifest = {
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

    const prepared = await preparePreset('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => files[url],
    });

    const receipt = await store.apply(prepared, { expectedRevision: null });
    expect(receipt.schemaVersion).toBe(2);
    expect(receipt.resolvedOrigins).toEqual([
      'https://cdn.example.com/*',
      'https://api.example.com/*',
    ]);

    const current = await store.current({ verifyResources: true });
    expect(current.receipt?.revision).toBe(receipt.revision);
    expect(current.activation?.modules['node-core'].config).toEqual({ timeout: 30 });
    expect(presetSelectionRevision(current)).toBe(receipt.revision);

    const mgmt = await readInstallationManagement({ directory: dir });
    expect(mgmt.setup?.package).toBe('@example/setup');
    expect(mgmt.agentDocs).toBe('https://docs.example.com/agent');
    expect(mgmt.skillCatalog?.demo.description).toBe('Demo skill');

    await store.collectGarbage();
    const afterGc = await store.current({ verifyResources: true });
    expect(afterGc.receipt?.revision).toBe(receipt.revision);
  });

  it('detects legacy v1 receipt and migrates flat user overrides automatically in apply', async () => {
    const dir = makeTempDir();
    const store = new PresetInstallationStore({ directory: dir, mearlApiVersion: '2.0.0' });

    const nodeBytesV1 = encoder.encode('module.exports = () => ({ old: () => 1 });');
    const nodeSha = await bundleDigest(nodeBytesV1);
    const nodeSnapshot = await prepareCapabilitySnapshot({
      schemaVersion: 1,
      modules: { 'node-core': { sha256: nodeSha, byteLength: nodeBytesV1.byteLength } },
      bindings: { 'x.old': { module: 'node-core', handler: 'old' } },
    });
    const legacyData = {
      schemaVersion: 1,
      snapshot: { source: 'https://cdn.example.com/v1/preset.json' },
      bundles: [],
      browserRevision: '0'.repeat(64),
      nodeRevision: nodeSnapshot.revision,
      managedModules: ['node-core'],
      nodeSyncRequired: true,
      browserSyncRequired: false,
      overrides: {
        services: { accountsEnabled: false },
        capabilities: { 'node-core': { timeout: 99 } },
      },
    };
    const legacyRevision = createHash('sha256').update(JSON.stringify(legacyData)).digest('hex');
    mkdirSync(join(dir, 'installations'), { recursive: true });
    mkdirSync(join(dir, 'objects'), { recursive: true });
    writeFileSync(join(dir, 'objects', `${nodeSha}.cjs`), nodeBytesV1);
    writeFileSync(
      join(dir, 'installations', `${legacyRevision}.json`),
      JSON.stringify({ ...legacyData, revision: legacyRevision }),
    );
    writeFileSync(
      join(dir, 'active-node.json'),
      JSON.stringify({ ...nodeSnapshot, installationRevision: legacyRevision }),
    );

    const detected = await store.current({ verifyResources: false });
    expect(detected.legacy?.revision).toBe(legacyRevision);
    expect(detected.legacy?.source).toBe('https://cdn.example.com/v1/preset.json');
    expect(detected.receipt).toBeUndefined();

    const nodeBytes = encoder.encode('module.exports = () => ({ next: () => 2 });');
    const v2Bundle: BundleManifest = {
      schemaVersion: 2,
      id: 'node-core',
      version: '2.0.0',
      defaults: { timeout: 10 },
      resources: {
        'runtime.cjs': {
          sha256: await bundleDigest(nodeBytes),
          byteLength: nodeBytes.byteLength,
        },
      },
      contributions: {
        runtimes: {
          node: { 'native-host': { entry: 'runtime.cjs', bindings: { 'x.next': 'next' } } },
        },
      },
    };
    const v2Preset: PresetManifest = {
      schemaVersion: 2,
      id: 'team',
      version: '2.0.0',
      packages: { 'node-core': { source: './node-core/bundle.json', targets: ['node'] } },
    };
    const v2Files: Record<string, Uint8Array> = {
      'https://cdn.example.com/v2/preset.json': encoder.encode(JSON.stringify(v2Preset)),
      'https://cdn.example.com/v2/node-core/bundle.json': encoder.encode(JSON.stringify(v2Bundle)),
      'https://cdn.example.com/v2/node-core/runtime.cjs': nodeBytes,
    };
    const prepared = await preparePreset('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => v2Files[url],
    });

    const receipt = await store.apply(prepared, {
      expectedRevision: presetSelectionRevision(detected),
    });
    expect(receipt.schemaVersion).toBe(2);
    expect(receipt.overrides).toEqual({
      host: { services: { accountsEnabled: false } },
      packages: { 'node-core': { timeout: 99 } },
    });

    const verified = await store.current({ verifyResources: true });
    expect(verified.legacy).toBeUndefined();
    expect(verified.activation?.modules['node-core'].config).toEqual({ timeout: 99 });
  });
});

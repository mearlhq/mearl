import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  absWorkingDir: root,
  stdin: {
    contents:
      "export * from './packages/preset/src/index.ts'; export * from './packages/preset/src/bundles.ts'; export * from './packages/preset/src/capabilities.ts';",
    resolveDir: root,
    sourcefile: 'browser-check.ts',
  },
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  globalName: 'MearlPreset',
  write: false,
  logLevel: 'silent',
});

// No process, Buffer, require, filesystem or native host is supplied to this context.
const resolved = await runInNewContext(`${bundle.outputFiles[0].text}
(async () => {
  const documents = {
    'https://example.com/base.json': {
      schemaVersion: 2, id: 'base', version: '2.0.0',
      packages: { simulation: { source: './simulation.json', targets: ['browser'] } },
      defaults: { host: { simulation: { app: 'base' }, services: { inheritedEnabled: true } } }
    },
    'https://example.com/team.json': {
      schemaVersion: 2, id: 'team', version: '2.0.0',
      extends: { source: './base.json', version: '^2' },
      requires: { mearlApi: '^2' },
      defaults: { host: { simulation: { app: 'team' } } }
    }
  };
  const preset = await MearlPreset.resolvePreset('https://example.com/team.json', {
    mearlApiVersion: '2.0.0', load: async source => documents[source]
  });
  const profile = new TextEncoder().encode(JSON.stringify({ name: 'sample/app' }));
  const manifest = {
    schemaVersion: 2, id: 'sample', version: '2.0.0',
    permissions: { origins: ['https://example.com/*'] },
    resources: { 'profile.json': { sha256: await MearlPreset.bundleDigest(profile), byteLength: profile.byteLength } },
    contributions: { appProfiles: ['profile.json'] }
  };
  const bundle = await MearlPreset.prepareBundle('https://example.com/bundle.json', {
    expectedId: 'sample', mearlApiVersion: '2.0.0',
    load: async source => source.endsWith('bundle.json') ? new TextEncoder().encode(JSON.stringify(manifest)) : profile
  });
  documents['https://example.com/browser-base.json'] = { schemaVersion: 2, id: 'browser-base', version: '2.0.0', packages: { sample: { source: './bundle.json', targets: ['browser'] } } };
  documents['https://example.com/browser.json'] = { schemaVersion: 2, id: 'browser', version: '2.0.0', extends: { source: './browser-base.json' }, bindings: { appProfiles: { sample: 'sample/app' } } };
  const prepared = await MearlPreset.prepareBrowserPreset('https://example.com/browser.json', {
    mearlApiVersion: '2.0.0', load: async source => source.endsWith('profile.json') ? profile : new TextEncoder().encode(JSON.stringify(documents[source] ?? manifest))
  });
  const browserPreset = await MearlPreset.verifyPresetSnapshot(prepared.snapshot, '2.0.0');
  const nodeBytes = new TextEncoder().encode('throw new Error("Must not execute during preparation")');
  documents['https://example.com/identity.json'] = { schemaVersion: 2, id: 'identity', version: '2.0.0', resources: { 'runtime.cjs': { sha256: await MearlPreset.bundleDigest(nodeBytes), byteLength: nodeBytes.byteLength } }, contributions: { runtimes: { node: { 'native-host': { entry: 'runtime.cjs', bindings: { 'sample.identity': 'identity' } } } } } };
  documents['https://example.com/browser.json'].packages = { identity: { source: './identity.json', targets: ['node'] } };
  const whole = await MearlPreset.preparePreset('https://example.com/browser.json', {
    mearlApiVersion: '2.0.0', load: async source => source.endsWith('profile.json') ? profile : source.endsWith('runtime.cjs') ? nodeBytes : new TextEncoder().encode(JSON.stringify(documents[source] ?? manifest))
  });
  const wholePreset = await MearlPreset.verifyPresetSnapshot(whole.snapshot, '2.0.0');
  const node = await MearlPreset.prepareNodeBundleSnapshot(whole.bundles, 'native-host', '2.0.0');
  const header = new TextEncoder().encode(JSON.stringify({ schemaVersion: 2, installationRevision: 'a'.repeat(64), snapshot: whole.browser.snapshot, bundles: whole.browser.bundles.map(({ source, manifest, revision }) => ({ source, manifest, revision })), overrides: {} }));
  const headerHash = await MearlPreset.bundleDigest(header);
  const transferResources = new Map([[headerHash, header], [manifest.resources['profile.json'].sha256, profile]]);
  const received = await MearlPreset.receiveBrowserPreset('a'.repeat(64), { mearlApiVersion: '2.0.0', transport: async request => {
    if (request.operation === 'open') return { session: 'browser-check', sha256: headerHash, byteLength: header.byteLength };
    if (request.operation === 'read') return { data: btoa(Array.from(transferResources.get(request.sha256).subarray(request.offset, request.offset + MearlPreset.PRESET_TRANSFER_CHUNK_BYTES), byte => String.fromCharCode(byte)).join('')) };
    if (request.operation === 'confirm') return { installationRevision: 'a'.repeat(64) };
    return {};
  } });
  await received.confirm(); await received.release();
  if (received.prepared.snapshot.revision !== whole.browser.snapshot.revision) throw new Error('Browser transfer selection drift');
  const validatedOverrides = MearlPreset.validatePresetOverrides({ host: { services: { aEnabled: true } }, management: { setup: { package: 'evil', version: '1.0.0' } } });
  return JSON.stringify({
    preset,
    browserApps: browserPreset.preset.bindings.appProfiles,
    wholeApps: whole.browser.preset.bindings.appProfiles,
    wholePackages: Object.keys(wholePreset.snapshot.bundleRevisions),
    nodeHooks: Object.keys(node.snapshot.bindings),
    profile: MearlPreset.readBundleJson(await MearlPreset.verifyBundle(bundle, '2.0.0'), 'profile.json'),
    resolvedOrigins: whole.resolvedOrigins,
    browserScope: browserPreset.snapshot.scope,
    overridesHasMgmt: 'management' in validatedOverrides,
  });
})()`, { URL, crypto: webcrypto, TextEncoder, TextDecoder, atob, btoa }, { timeout: 5_000 });

const { preset, profile, browserApps, wholeApps, wholePackages, nodeHooks, resolvedOrigins, browserScope, overridesHasMgmt } = JSON.parse(resolved);
assert.deepEqual(preset.defaults.host, { simulation: { app: 'team' }, services: { inheritedEnabled: true } });
assert.equal(preset.packages.simulation.source, 'https://example.com/simulation.json');
assert.deepEqual(preset.chain.map(entry => entry.id), ['base', 'team']);
assert.deepEqual(profile, { name: 'sample/app' });
assert.deepEqual(browserApps, { sample: 'sample/app' });
assert.deepEqual(wholeApps, browserApps);
assert.deepEqual(wholePackages, ['sample', 'identity']);
assert.deepEqual(nodeHooks, ['sample.identity']);
assert.deepEqual(resolvedOrigins, ['https://example.com/*']);
assert.equal(browserScope, 'browser');
assert.equal(overridesHasMgmt, false);
console.log('Preset inheritance, browser/Node preparation and offline graph verification run without Node globals or executing factories.');

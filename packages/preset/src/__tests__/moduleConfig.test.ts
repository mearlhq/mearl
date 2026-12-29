import { expect, it } from 'vitest';
import {
  mergePresetDefaults,
  validateCapabilityConfig,
  prepareNodeBundleSnapshot,
} from '../index.js';
import { prepareBrowserBundleSnapshot, prepareBundle, bundleDigest } from '../bundles.js';

it('applies package, preset and user configuration identically in both hosts', async () => {
  const code = new TextEncoder().encode(
    'module.exports = (_, config) => ({ value: () => config })',
  );
  const manifest = {
    schemaVersion: 2,
    id: 'sample',
    version: '2.0.0',
    defaults: { nested: { inherited: true, choice: 'package' }, values: [1] },
    resources: { 'main.cjs': { sha256: await bundleDigest(code), byteLength: code.length } },
    contributions: {
      runtimes: {
        node: { 'native-host': { entry: 'main.cjs', bindings: { 'sample.value': 'value' } } },
        browser: { extension: { entry: 'main.cjs', bindings: { 'sample.value': 'value' } } },
      },
    },
  };
  const bundle = await prepareBundle('https://example.com/bundle.json', {
    expectedId: 'sample',
    mearlApiVersion: '2.0.0',
    load: async url =>
      url.endsWith('bundle.json') ? new TextEncoder().encode(JSON.stringify(manifest)) : code,
  });
  const config = validateCapabilityConfig(
    mergePresetDefaults(
      { sample: { nested: { choice: 'preset' } } },
      { sample: { nested: { choice: 'user' }, values: [] } },
    ) as Record<string, import('../types.js').JsonObject>,
  );
  const browser = await prepareBrowserBundleSnapshot([bundle], 'extension', '2.0.0', config);
  const node = await prepareNodeBundleSnapshot([bundle], 'native-host', '2.0.0', config);
  expect(browser.snapshot.modules.sample.config).toEqual({
    nested: { inherited: true, choice: 'user' },
    values: [],
  });
  expect(node.snapshot.modules.sample.config).toEqual(browser.snapshot.modules.sample.config);
  expect(manifest.defaults.nested.choice).toBe('package');
});

it.each([null, [], 'invalid', { sample: true }, { 'invalid/id': {} }])(
  'rejects malformed module configs %#',
  capabilities => {
    expect(() => validateCapabilityConfig(capabilities as never)).toThrow();
  },
);

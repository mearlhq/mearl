import { describe, expect, it } from 'vitest';
import { resolvePresetV2, type PresetManifestV2 } from '@mearl/preset';
import { bundleDigest, prepareBundleV2, type BundleManifestV2 } from '@mearl/preset/capabilities';
import { resolveBrowserPresetSettingsV2 } from '../browserPresetSettings';
import {
  browserPresetStatus,
  presetSettingsV2,
} from '../../pages/background/browserCapabilityCatalog';

const encoder = new TextEncoder();

describe('Extension v2 preset settings and capability catalog', () => {
  it('resolves partitioned v2 defaults + overrides cleanly and builds extension capability projection', async () => {
    const presetDoc: PresetManifestV2 = {
      schemaVersion: 2,
      id: 'team',
      version: '2.0.0',
      management: {
        setup: { package: '@example/setup', version: 'latest' },
      },
      packages: {
        'ui-pack': { source: './ui-pack/bundle.json', targets: ['browser'] },
      },
      bindings: { appProfiles: { sample: 'ui-pack/h5' } },
      defaults: {
        host: {
          services: { accountsEnabled: true },
          toolCatalogs: { team: { url: 'https://tools.example.com/toolbox.json', label: 'Team' } },
          links: { manual: 'https://docs.example.com/manual' },
          skillCatalog: { demo: { description: 'CLI only skill' } },
        },
        packages: {
          'ui-pack': { timeout: 30 },
        },
      },
    };

    const resolved = await resolvePresetV2('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async () => presetDoc,
    });

    const settings = resolveBrowserPresetSettingsV2(
      resolved,
      { host: { services: { accountsEnabled: false } } },
      new Set(['sample']),
    );
    expect(settings.setup?.package).toBe('@example/setup');
    expect(settings.services).toEqual({ accountsEnabled: false });
    expect(settings.extension?.toolCatalogs?.team.label).toBe('Team');
    expect(settings.extension?.links?.manual).toBe('https://docs.example.com/manual');
    expect(settings.pending).toEqual([]);

    const browserBytes = encoder.encode('module.exports = () => ({});');
    const manifest: BundleManifestV2 = {
      schemaVersion: 2,
      id: 'ui-pack',
      version: '2.0.0',
      resources: {
        'browser.cjs': {
          sha256: await bundleDigest(browserBytes),
          byteLength: browserBytes.byteLength,
        },
      },
      contributions: {
        runtimes: {
          browser: { extension: { entry: 'browser.cjs', bindings: { 'accounts.login': 'login' } } },
        },
        settings: {
          accountsEnabled: { type: 'boolean', label: { en: 'Accounts' }, default: true },
          extraEnabled: { type: 'boolean', label: { en: 'Extra' }, default: true },
        },
        operations: {
          loginAssist: { hook: 'accounts.login', settingRef: 'accountsEnabled' },
        },
      },
    };

    const manifestBytes = encoder.encode(JSON.stringify(manifest));
    const bundle = await prepareBundleV2('https://cdn.example.com/v2/ui-pack/bundle.json', {
      expectedId: 'ui-pack',
      mearlApiVersion: '2.0.0',
      load: async url => (url.endsWith('bundle.json') ? manifestBytes : browserBytes),
    });

    const projected = presetSettingsV2(
      resolved,
      { host: { services: { accountsEnabled: false } } },
      [bundle],
    );
    expect(projected.services).toEqual({ extraEnabled: true, accountsEnabled: false });
    expect(projected.primitives.operations.loginAssist.hook).toBe('accounts.login');

    const status = browserPresetStatus(resolved, 'a'.repeat(64));
    expect(status.ready).toBe(true);
    expect(status.pending).toEqual([]);
  });
});

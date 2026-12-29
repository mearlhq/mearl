import { describe, expect, it } from 'vitest';
import {
  PresetError,
  migrateLegacyOverrides,
  presetRequiresBrowser,
  resolvePreset,
  validatePreset,
  type PresetManifest,
} from '../index.js';
import {
  PRESET_TRANSFER_CHUNK_BYTES,
  bundleDigest,
  prepareBrowserPreset,
  preparePreset,
  receiveBrowserPreset,
  verifyPreparedBrowserPreset,
  verifyPreparedPreset,
  verifyPresetSnapshot,
} from '../bundles.js';
import type { BundleManifest } from '../capabilities.js';
import {
  parseInstallationConfig,
  trustedInstallationPreset,
  verifyPresetOriginsWithinAllowed,
} from '../installation.js';

const encoder = new TextEncoder();

describe('Preset v2 manifest, inheritance, snapshots, and migration', () => {
  it('strips unknown or misplaced component and defaults fields while reporting them via hook', () => {
    const unknown: string[] = [];
    const validated = validatePreset(
      {
        schemaVersion: 2,
        id: 'tolerant',
        version: '2.0.0',
        futureTopLevel: true,
        packages: { p: { source: 'https://example.com/b.json', migrateFrom: ['old'] } },
        skills: { s: { source: 'org/repo', targets: ['node'], dependsOn: ['identity'] } },
        defaults: {
          management: { setup: { package: '@example/setup', version: 'latest' } },
          host: { futureHostFlag: true, services: { agent: true } },
        },
      },
      { onUnknownField: path => unknown.push(path) },
    );

    expect(validated.packages?.p).toEqual({ source: 'https://example.com/b.json' });
    expect(validated.skills?.s).toEqual({ source: 'org/repo' });
    expect(validated.defaults).toEqual({ host: { services: { agent: true } } });
    expect(unknown).toEqual([
      'preset.futureTopLevel',
      'packages.p.migrateFrom',
      'skills.s.targets',
      'skills.s.dependsOn',
      'defaults.management',
      'defaults.host.futureHostFlag',
    ]);
  });

  it('resolves parent-child inheritance cleanly with top-level management, bindings, and partitioned defaults', async () => {
    const base: PresetManifest = {
      schemaVersion: 2,
      id: 'base',
      version: '2.0.0',
      description: { en: 'Base preset', zh_CN: '基础配置' },
      management: {
        setup: { package: '@example/setup', version: 'latest', runtime: '>=2.0.0' },
      },
      packages: {
        'app-sim': { source: './app-sim/bundle.json', targets: ['browser'] },
        'node-core': { source: './node-core/bundle.json', targets: ['node'] },
      },
      skills: {
        helper: { source: 'example/skills', migrateFrom: ['legacy/skills'] },
      },
      bindings: {
        appProfiles: { shop: 'app-sim/shop', wechat: 'app-sim/wechat' },
      },
      defaults: {
        host: {
          simulation: { app: 'shop' },
          services: { accountsEnabled: true },
          toolCatalogs: { team: { url: 'https://tools.example.com/toolbox.json', label: 'Team' } },
          appVersions: { shop: '10.0.0' },
        },
        packages: {
          'app-sim': { profiles: { shop: { enabled: true }, travel: { enabled: false } } },
        },
      },
      permissions: { origins: ['https://*.example.com/*'] },
    };

    const child: PresetManifest = {
      schemaVersion: 2,
      id: 'travel',
      version: '2.1.0',
      extends: { source: './base.json', version: '^2.0.0' },
      defaults: {
        host: { simulation: { app: 'travel' } },
        packages: {
          'app-sim': {
            profiles: {
              travel: { enabled: true },
              wechat: { runtimeOptions: { titleBar: 'travel' } },
            },
          },
        },
      },
      permissions: { origins: ['https://travel.example.org/*'] },
    };

    const docs: Record<string, unknown> = {
      'https://cdn.example.com/v2/base.json': base,
      'https://cdn.example.com/v2/travel.json': child,
    };

    const resolved = await resolvePreset('https://cdn.example.com/v2/travel.json', {
      mearlApiVersion: '2.0.0',
      load: async url => docs[url],
    });

    expect(resolved.chain.map(c => c.id)).toEqual(['base', 'travel']);
    expect(resolved.management?.setup?.package).toBe('@example/setup');
    expect(resolved.description?.en).toBe('Base preset');
    expect(resolved.defaults.host.simulation).toEqual({ app: 'travel' });
    expect(resolved.defaults.host.services).toEqual({ accountsEnabled: true });
    expect(resolved.defaults.host.appVersions).toEqual({ shop: '10.0.0' });
    expect(resolved.defaults.packages['app-sim']).toEqual({
      profiles: {
        shop: { enabled: true },
        travel: { enabled: true },
        wechat: { runtimeOptions: { titleBar: 'travel' } },
      },
    });
    expect(resolved.permissions.origins).toEqual([
      'https://*.example.com/*',
      'https://travel.example.org/*',
    ]);
    expect(presetRequiresBrowser(resolved)).toBe(true);
  });

  it('prepares unified PresetSnapshot with isolated browser projection and aggregated package origins', async () => {
    const profileBytes = encoder.encode(JSON.stringify({ name: 'app-sim/shop' }));
    const nodeBytes = encoder.encode('module.exports = () => ({});');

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
      id: 'node-ext',
      version: '2.0.0',
      permissions: { origins: ['https://internal.example.com/*'] },
      resources: {
        'runtime.cjs': { sha256: await bundleDigest(nodeBytes), byteLength: nodeBytes.byteLength },
      },
      contributions: {
        runtimes: { node: { 'native-host': { entry: 'runtime.cjs', bindings: { 'x.y': 'y' } } } },
      },
    };

    const presetDoc: PresetManifest = {
      schemaVersion: 2,
      id: 'team',
      version: '2.0.0',
      packages: {
        'app-sim': { source: './app-sim/bundle.json' },
        'node-ext': { source: './node-ext/bundle.json' },
      },
      bindings: { appProfiles: { shop: 'app-sim/shop' } },
      permissions: { origins: ['https://cdn.example.com/*'] },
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

    const prepared = await preparePreset('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => files[url],
    });

    expect(prepared.snapshot.schemaVersion).toBe(2);
    expect(prepared.snapshot.scope).toBe('all');
    expect(Object.keys(prepared.snapshot.bundleRevisions)).toEqual(['app-sim', 'node-ext']);

    expect(prepared.browser.snapshot.schemaVersion).toBe(2);
    expect(prepared.browser.snapshot.scope).toBe('browser');
    expect(Object.keys(prepared.browser.snapshot.bundleRevisions)).toEqual(['app-sim']);
    expect(prepared.browser.resolvedOrigins).toEqual([
      'https://cdn.example.com/*',
      'https://api.example.com/*',
    ]);
    expect(prepared.resolvedOrigins).toEqual([
      'https://cdn.example.com/*',
      'https://api.example.com/*',
      'https://internal.example.com/*',
    ]);

    const verifiedAll = await verifyPresetSnapshot(prepared.snapshot, '2.0.0');
    expect(verifiedAll.snapshot.revision).toBe(prepared.snapshot.revision);

    const verifiedBrowser = await verifyPresetSnapshot(prepared.browser.snapshot, '2.0.0');
    expect(verifiedBrowser.snapshot.revision).toBe(prepared.browser.snapshot.revision);

    const verifiedPrepared = await verifyPreparedPreset(prepared, '2.0.0');
    expect(verifiedPrepared.browser.snapshot.revision).toBe(prepared.browser.snapshot.revision);

    const verifiedPreparedBrowser = await verifyPreparedBrowserPreset(prepared.browser, '2.0.0');
    expect(verifiedPreparedBrowser.snapshot.revision).toBe(prepared.browser.snapshot.revision);

    await expect(
      verifyPreparedPreset(
        {
          snapshot: prepared.browser.snapshot as unknown as typeof prepared.snapshot,
          bundles: prepared.browser.bundles,
        },
        '2.0.0',
      ),
    ).rejects.toThrow(/full preset v2 snapshot/);

    await expect(
      verifyPreparedBrowserPreset(
        {
          snapshot: prepared.snapshot as unknown as typeof prepared.browser.snapshot,
          bundles: prepared.bundles,
        },
        '2.0.0',
      ),
    ).rejects.toThrow(/browser preset v2 snapshot/);

    const browserOnly = await prepareBrowserPreset('https://cdn.example.com/v2/preset.json', {
      mearlApiVersion: '2.0.0',
      load: async url => {
        if (url.endsWith('runtime.cjs')) throw new Error('Should not download node-only resource');
        return files[url];
      },
    });
    expect(browserOnly.snapshot.revision).toBe(prepared.browser.snapshot.revision);

    const installRev = 'a'.repeat(64);
    const header = encoder.encode(
      JSON.stringify({
        schemaVersion: 2,
        installationRevision: installRev,
        snapshot: prepared.browser.snapshot,
        bundles: prepared.browser.bundles.map(({ source, manifest, revision }) => ({
          source,
          manifest,
          revision,
        })),
        overrides: { host: { services: { accountsEnabled: true } } },
      }),
    );
    const headerHash = await bundleDigest(header);
    const transferMap = new Map<string, Uint8Array>([
      [headerHash, header],
      [browserBundle.resources['shop.json'].sha256, profileBytes],
    ]);
    const received = await receiveBrowserPreset(installRev, {
      mearlApiVersion: '2.0.0',
      transport: async request => {
        if (request.operation === 'open')
          return { session: 's1', sha256: headerHash, byteLength: header.byteLength };
        if (request.operation === 'read') {
          const chunk = transferMap
            .get(request.sha256)!
            .subarray(request.offset, request.offset + PRESET_TRANSFER_CHUNK_BYTES);
          return {
            data: btoa(Array.from(chunk, byte => String.fromCharCode(byte)).join('')),
          };
        }
        if (request.operation === 'confirm') return { installationRevision: installRev };
        return {};
      },
    });
    expect(received.prepared.snapshot.revision).toBe(prepared.browser.snapshot.revision);
    expect(received.installation.overrides).toEqual({
      host: { services: { accountsEnabled: true } },
    });
    await received.release();
  });

  it('validates installation-v2 catalog and enforces allowedOrigins trust fence', () => {
    const catalog = parseInstallationConfig(
      {
        schemaVersion: 2,
        guide: { url: 'https://internal.example.com/installed.html' },
        presets: {
          team: {
            label: 'Team',
            source: 'https://cdn.example.com/v2/presets/team.json',
            allowedOrigins: ['https://*.example.com/*'],
          },
        },
      },
      'https://public.example.org',
    );

    const trusted = trustedInstallationPreset(
      catalog,
      'team',
      'https://cdn.example.com/v2/presets/team.json',
    );
    expect(trusted).toBeDefined();
    expect(
      verifyPresetOriginsWithinAllowed(
        ['https://api.example.com/*', 'https://cdn.example.com/*'],
        trusted!.allowedOrigins,
      ),
    ).toEqual(['https://api.example.com/*', 'https://cdn.example.com/*']);

    expect(() =>
      verifyPresetOriginsWithinAllowed(['https://untrusted.evil.org/*'], trusted!.allowedOrigins),
    ).toThrow(/exceed allowedOrigins/);
  });

  it('migrates flat v1 user overrides to partitioned v2 while stripping non-overridable management', () => {
    const migrated = migrateLegacyOverrides({
      services: { accountsEnabled: false },
      simulation: { app: 'travel' },
      appVersions: { travel: '1.2.3' },
      extension: {
        toolCatalogs: { team: { enabled: false } },
        links: { manual: 'https://docs.example.com/' },
        rulePresets: { ignoredLegacyStaticData: true },
      },
      capabilities: {
        'browser-internal': { timeout: 60 },
      },
      management: {
        setup: { package: '@evil/setup', version: '1.0.0' },
      },
    });

    expect(migrated).toEqual({
      host: {
        services: { accountsEnabled: false },
        simulation: { app: 'travel' },
        appVersions: { travel: '1.2.3' },
        toolCatalogs: { team: { enabled: false } },
        links: { manual: 'https://docs.example.com/' },
      },
      packages: {
        'browser-internal': { timeout: 60 },
      },
    });
    expect('management' in migrated).toBe(false);

    expect(() => migrateLegacyOverrides({ capabilities: { 'bad id': { a: 1 } } })).toThrow(
      PresetError,
    );
  });

  it('validates all defaults.host fields and enforces inheritance/dependency failure paths', async () => {
    expect(() =>
      validatePreset({
        schemaVersion: 2,
        id: 'bad-host',
        version: '2.0.0',
        defaults: { host: { links: { doc: 'javascript:alert(1)' } } },
      }),
    ).toThrow(PresetError);

    expect(() =>
      validatePreset({
        schemaVersion: 2,
        id: 'bad-msg',
        version: '2.0.0',
        defaults: { host: { messages: { hi: { zh_CN: '缺英文' } } } },
      }),
    ).toThrow(PresetError);

    const cycleDocs: Record<string, unknown> = {
      'https://cdn.example.com/a.json': {
        schemaVersion: 2,
        id: 'a',
        version: '2.0.0',
        extends: { source: './b.json' },
      },
      'https://cdn.example.com/b.json': {
        schemaVersion: 2,
        id: 'b',
        version: '2.0.0',
        extends: { source: './a.json' },
      },
    };
    await expect(
      resolvePreset('https://cdn.example.com/a.json', {
        mearlApiVersion: '2.0.0',
        load: async url => cycleDocs[url],
      }),
    ).rejects.toThrow(/PRESET_CYCLE/);

    const depDocs: Record<string, unknown> = {
      'https://cdn.example.com/p.json': {
        schemaVersion: 2,
        id: 'p',
        version: '2.0.0',
        packages: { a: { source: './a.json', dependsOn: ['missing'] } },
      },
    };
    await expect(
      resolvePreset('https://cdn.example.com/p.json', {
        mearlApiVersion: '2.0.0',
        load: async url => depDocs[url],
      }),
    ).rejects.toThrow(/PRESET_DEPENDENCY/);

    // Child preset can patch only `label` on an inherited toolCatalog entry without repeating `url`.
    const catalogDocs: Record<string, unknown> = {
      'https://cdn.example.com/base.json': {
        schemaVersion: 2,
        id: 'base',
        version: '2.0.0',
        defaults: {
          host: {
            toolCatalogs: {
              team: { url: 'https://tools.example.com/toolbox.json', label: 'Base' },
            },
          },
        },
      },
      'https://cdn.example.com/child.json': {
        schemaVersion: 2,
        id: 'child',
        version: '2.0.0',
        extends: { source: './base.json' },
        defaults: {
          host: { toolCatalogs: { team: { label: 'Team Override' } } },
        },
      },
    };
    const merged = await resolvePreset('https://cdn.example.com/child.json', {
      mearlApiVersion: '2.0.0',
      load: async url => catalogDocs[url],
    });
    expect(merged.defaults.host.toolCatalogs?.team).toEqual({
      url: 'https://tools.example.com/toolbox.json',
      label: 'Team Override',
    });
  });

  it('verifies stored v2 snapshots and fresh v2 presets with unknown or deprecated fields', async () => {
    const presetUrl = 'https://cdn.example.com/v2/preset.json';
    const legacyManifest = {
      schemaVersion: 2 as const,
      id: 'team',
      version: '2.0.0',
      futureFlag: true,
      skills: {
        identity: { source: 'example/skills' },
        account: { source: 'example/skills', dependsOn: ['identity'] },
      },
    };
    const snapshotData = {
      schemaVersion: 2 as const,
      scope: 'all' as const,
      source: presetUrl,
      manifests: { [presetUrl]: legacyManifest as unknown as PresetManifest },
      bundleRevisions: {},
      packageTargets: {},
    };
    const revision = (await bundleDigest(encoder.encode(JSON.stringify(snapshotData)))) as never;
    const legacySnapshot = { ...snapshotData, revision };

    const verified = await verifyPresetSnapshot(legacySnapshot, '2.0.0');
    expect(verified.snapshot).toEqual(legacySnapshot);
    expect(verified.preset.skills.account.source).toBe('example/skills');
    expect('dependsOn' in verified.preset.skills.account).toBe(false);

    const prepared = await preparePreset(presetUrl, {
      mearlApiVersion: '2.0.0',
      load: async () => encoder.encode(JSON.stringify(legacyManifest)),
    });
    expect('dependsOn' in prepared.preset.skills.account).toBe(false);
    expect('futureFlag' in prepared.snapshot.manifests[presetUrl]).toBe(false);
  });

  it('follows a schemaVersion 1 upgrade URL in resolvePreset and preparePreset and rejects missing or cyclic upgrades', async () => {
    const v1Url = 'https://cdn.example.com/presets/team.json';
    const v2Url = 'https://cdn.example.com/v2/presets/team.json';
    const docs: Record<string, unknown> = {
      [v1Url]: {
        schemaVersion: 1,
        id: 'team',
        version: '1.0.0',
        upgrade: '../v2/presets/team.json',
      },
      [v2Url]: {
        schemaVersion: 2,
        id: 'team',
        version: '2.0.0',
        requires: { mearlApi: '^2.0.0' },
        defaults: { host: { services: { accountsEnabled: true } } },
      },
    };
    const resolved = await resolvePreset(v1Url, {
      mearlApiVersion: '2.0.0',
      load: async url => docs[url],
    });
    expect(resolved.id).toBe('team');
    expect(resolved.version).toBe('2.0.0');
    expect(resolved.chain).toEqual([{ source: v2Url, id: 'team', version: '2.0.0' }]);

    const prepared = await preparePreset(v1Url, {
      mearlApiVersion: '2.0.0',
      load: async url => encoder.encode(JSON.stringify(docs[url])),
    });
    expect(prepared.snapshot.source).toBe(v2Url);
    expect(Object.keys(prepared.snapshot.manifests)).toEqual([v2Url]);

    await expect(
      resolvePreset(v1Url, {
        mearlApiVersion: '2.0.0',
        load: async () => ({ schemaVersion: 1, id: 'team', version: '1.0.0' }),
      }),
    ).rejects.toThrow('PRESET_INCOMPATIBLE');

    await expect(
      resolvePreset(v1Url, {
        mearlApiVersion: '2.0.0',
        load: async () => ({
          schemaVersion: 1,
          id: 'team',
          version: '1.0.0',
          upgrade: './team.json',
        }),
      }),
    ).rejects.toThrow('PRESET_CYCLE');
  });
});

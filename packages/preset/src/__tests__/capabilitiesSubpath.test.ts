import { describe, expect, it } from 'vitest';
import * as capabilities from '../capabilities.js';
import type {
  BrowserProjectionRevision,
  BundleRevision,
  InstallationRevision,
  NodeCapabilityRevision,
  PackageComponent,
  PresetGraphRevision,
  ProviderComponent,
  SkillComponent,
} from '../types.js';

describe('@mearl/preset/capabilities subpath boundary', () => {
  it('exposes capability primitives, UI validators, and runtime snapshots', () => {
    expect(typeof capabilities.validateBundleManifest).toBe('function');
    expect(typeof capabilities.prepareBundle).toBe('function');
    expect(typeof capabilities.verifyBundle).toBe('function');
    expect(typeof capabilities.prepareNodeBundleSnapshot).toBe('function');
    expect(typeof capabilities.prepareBrowserBundleSnapshot).toBe('function');
    expect(typeof capabilities.validateExtensionContributions).toBe('function');
    expect(typeof capabilities.validateBrowserRequestUi).toBe('function');
    expect(typeof capabilities.validateBrowserView).toBe('function');
    expect(typeof capabilities.validateBrowserControl).toBe('function');
    expect(typeof capabilities.validateHeaderWidget).toBe('function');
    expect(typeof capabilities.parseToolboxCatalogs).toBe('function');
    expect(typeof capabilities.parseNetworkRoutePlan).toBe('function');
  });

  it('keeps preset assembly and persistence helpers out of the capabilities subpath', () => {
    expect('resolvePreset' in capabilities).toBe(false);
    expect('preparePreset' in capabilities).toBe(false);
    expect('prepareBrowserPreset' in capabilities).toBe(false);
    expect('BrowserBundleStore' in capabilities).toBe(false);
    expect('receiveBrowserPreset' in capabilities).toBe(false);
  });

  it('supports distinct branded revisions and specialized component types', () => {
    const bundleRev: BundleRevision = 'a'.repeat(64);
    const graphRev: PresetGraphRevision = 'b'.repeat(64);
    const browserRev: BrowserProjectionRevision = 'c'.repeat(64);
    const nodeRev: NodeCapabilityRevision = 'd'.repeat(64);
    const installRev: InstallationRevision = `node:${nodeRev}`;
    const pkg: PackageComponent = { source: './bundle.json', targets: ['browser'] };
    const skill: SkillComponent = { source: 'example/skills', migrateFrom: ['old/skills'] };
    const provider: ProviderComponent = { source: '@mearl/provider-example' };

    expect([bundleRev, graphRev, browserRev, nodeRev, installRev]).toHaveLength(5);
    expect(pkg.targets).toEqual(['browser']);
    expect(skill.migrateFrom).toEqual(['old/skills']);
    expect(provider.source).toBe('@mearl/provider-example');
  });
});

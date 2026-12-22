import {
  BundleError,
  MAX_BROWSER_STORAGE_BYTES,
  MAX_BUNDLE_MANIFEST_BYTES,
  bundleDigest,
  bundleSourceUrl,
  type BundleLoader,
} from './bundle.js';
import {
  selectControllersV2,
  selectControlsV2,
  selectHeaderWidgetsV2,
  selectRequestUiV2,
  selectViewsV2,
} from './capabilityUiV2.js';
import {
  bundleTargetsV2,
  loadBundleResourcesV2,
  selectCapabilityPrimitivesV2,
  validateBundleManifestV2,
  verifyBundleV2,
  type BundleManifestV2,
  type PreparedBundleV2,
} from './capabilityV2.js';
import { clonePresetDefaults } from './manifest.js';
import type { PreparePresetOptions } from './prepare.js';
import {
  resolvePresetV2,
  validatePresetV2,
  type PresetManifestV2,
  type ResolvedPresetV2,
} from './presetV2.js';
import { satisfies } from './semverLite.js';
import type {
  BrowserProjectionRevision,
  BundleRevision,
  PresetGraphRevision,
  PresetRuntime,
  ResolvedPackageComponent,
} from './types.js';

export type PresetSnapshotScope = 'all' | 'browser';

export interface PresetSnapshotV2<Scope extends PresetSnapshotScope = PresetSnapshotScope> {
  schemaVersion: 2;
  scope: Scope;
  source: string;
  manifests: Record<string, PresetManifestV2>;
  /** For `scope: 'browser'`, contains only browser-targeted bundles to isolate browser sync from Node-only updates. */
  bundleRevisions: Record<string, BundleRevision>;
  packageTargets: Record<string, PresetRuntime[]>;
  revision: Scope extends 'browser' ? BrowserProjectionRevision : PresetGraphRevision;
}

export interface PreparedBrowserPresetV2 {
  snapshot: PresetSnapshotV2<'browser'>;
  preset: ResolvedPresetV2;
  bundles: PreparedBundleV2[];
  /** Union of preset-declared origins and all selected browser bundle origins. */
  resolvedOrigins: string[];
}

export interface PreparedPresetV2 {
  snapshot: PresetSnapshotV2<'all'>;
  preset: ResolvedPresetV2;
  bundles: PreparedBundleV2[];
  browser: PreparedBrowserPresetV2;
  /** Union of preset-declared origins and all selected bundle origins. */
  resolvedOrigins: string[];
}

async function snapshotRevisionV2<Scope extends PresetSnapshotScope>(
  value: Omit<PresetSnapshotV2<Scope>, 'revision'>,
): Promise<PresetSnapshotV2<Scope>['revision']> {
  return (await bundleDigest(
    new TextEncoder().encode(JSON.stringify(value)),
  )) as PresetSnapshotV2<Scope>['revision'];
}

function selectPresetPackagesV2(
  preset: ResolvedPresetV2,
  runtimes: PresetRuntime[],
): Array<[string, ResolvedPackageComponent]> {
  const entries = Object.entries(preset.packages).filter(
    ([, entry]) =>
      entry.enabled !== false &&
      (entry.targets ?? ['browser', 'node']).some(runtime => runtimes.includes(runtime)),
  );
  if (entries.length > 64)
    throw new BundleError('BUNDLE_QUOTA', 'A preset can activate at most 64 packages');
  return entries;
}

function presetPackagesV2(
  preset: ResolvedPresetV2,
  runtimes: PresetRuntime[],
): Array<[string, ResolvedPackageComponent]> {
  for (const runtime of runtimes) {
    const entries = Object.entries(preset.packages).filter(
      ([, entry]) =>
        entry.enabled !== false && (entry.targets ?? ['browser', 'node']).includes(runtime),
    );
    const ids = new Set(entries.map(([id]) => id));
    for (const [id, entry] of entries) {
      if (entry.dependsOn?.some(dependency => !ids.has(dependency))) {
        throw new BundleError(
          'BUNDLE_INCOMPATIBLE',
          `${runtime === 'browser' ? 'Browser' : 'Node'} package ${id} requires a package unavailable in ${runtime}`,
        );
      }
    }
    if (runtime === 'browser') {
      for (const target of Object.values(preset.bindings.appProfiles)) {
        if (!/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(target) || !ids.has(target.split('/')[0])) {
          throw new BundleError(
            'BUNDLE_INVALID',
            'App implementations must belong to an enabled browser package',
          );
        }
      }
    }
  }
  return selectPresetPackagesV2(preset, runtimes);
}

function applyPackageTargetsV2(
  preset: ResolvedPresetV2,
  targets: Record<string, PresetRuntime[]>,
): ResolvedPresetV2 {
  const enabled = Object.entries(preset.packages).filter(([, entry]) => entry.enabled !== false);
  if (enabled.length !== Object.keys(targets).length)
    throw new BundleError('BUNDLE_INTEGRITY', 'Package target selection does not match the preset');
  const packages = { ...preset.packages };
  for (const [id, entry] of enabled) {
    const selected = targets[id];
    if (
      !Array.isArray(selected) ||
      !selected.length ||
      selected.length > 2 ||
      new Set(selected).size !== selected.length ||
      selected.some(target => target !== 'browser' && target !== 'node') ||
      (entry.targets && JSON.stringify(entry.targets) !== JSON.stringify(selected))
    )
      throw new BundleError('BUNDLE_INTEGRITY', 'Invalid package target selection');
    packages[id] = { ...entry, targets: [...selected] };
  }
  return { ...preset, packages };
}

function verifyPackageTargetsV2(preset: ResolvedPresetV2, bundles: PreparedBundleV2[]): void {
  for (const bundle of bundles) {
    const available = bundleTargetsV2(bundle);
    const entry = Object.hasOwn(preset.packages, bundle.manifest.id)
      ? preset.packages[bundle.manifest.id]
      : undefined;
    if (entry?.targets?.some(target => !available.includes(target)))
      throw new BundleError('BUNDLE_INCOMPATIBLE', 'Package does not support the selected target');
  }
}

function aggregateOrigins(preset: ResolvedPresetV2, bundles: PreparedBundleV2[]): string[] {
  const primitives = selectCapabilityPrimitivesV2(bundles);
  return [...new Set([...preset.permissions.origins, ...primitives.origins])];
}

function validateBrowserBundlesV2(bundles: PreparedBundleV2[]): void {
  selectCapabilityPrimitivesV2(bundles);
  selectControllersV2(bundles);
  selectViewsV2(bundles);
  selectHeaderWidgetsV2(bundles);
  selectControlsV2(bundles);
  selectRequestUiV2(bundles);
}

async function preparePresetPackagesV2(
  source: string,
  options: PreparePresetOptions,
  runtimes: PresetRuntime[],
): Promise<{
  source: string;
  manifests: Record<string, PresetManifestV2>;
  preset: ResolvedPresetV2;
  bundles: PreparedBundleV2[];
  packageTargets: Record<string, PresetRuntime[]>;
}> {
  source = bundleSourceUrl(source);
  let remaining = options.maxDownloadBytes ?? MAX_BROWSER_STORAGE_BYTES;
  if (!Number.isSafeInteger(remaining) || remaining <= 0 || remaining > MAX_BROWSER_STORAGE_BYTES)
    throw new BundleError('BUNDLE_QUOTA', 'Invalid preset download budget');

  const load: BundleLoader = async (url, request) => {
    if (remaining <= 0)
      throw new BundleError('BUNDLE_QUOTA', 'Preset downloads exceed the shared budget');
    const limit = Math.min(request.maxBytes, remaining);
    const bytes = await options.load(url, { ...request, maxBytes: limit });
    if (bytes.byteLength > limit)
      throw new BundleError('BUNDLE_QUOTA', 'Preset download exceeds its size limit');
    remaining -= bytes.byteLength;
    return bytes;
  };

  const manifests: Record<string, PresetManifestV2> = {};
  let preset = await resolvePresetV2(source, {
    mearlApiVersion: options.mearlApiVersion,
    signal: options.signal,
    load: async url => {
      const bytes = Uint8Array.from(await load(url, { maxBytes: 262_144, signal: options.signal }));
      let manifest: PresetManifestV2;
      try {
        manifest = validatePresetV2(
          JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        );
      } catch (error) {
        throw new BundleError(
          'BUNDLE_INVALID',
          error instanceof Error ? error.message : 'Invalid preset manifest',
        );
      }
      manifests[url] = manifest;
      return manifest;
    },
  });

  const targetsKnown = Object.values(preset.packages).every(
    entry => entry.enabled === false || Boolean(entry.targets?.length),
  );
  const entries = targetsKnown
    ? presetPackagesV2(preset, runtimes)
    : selectPresetPackagesV2(preset, runtimes);

  const bundles: PreparedBundleV2[] = [];
  const pending: Array<{ source: string; manifest: BundleManifestV2; bytes: Uint8Array }> = [];
  const packageTargets: Record<string, PresetRuntime[]> = Object.fromEntries(
    Object.entries(preset.packages)
      .filter(([, entry]) => entry.enabled !== false)
      .map(([id, entry]) => [id, entry.targets ?? []]),
  );

  for (const [id, entry] of entries) {
    const manifestSource = bundleSourceUrl(entry.source!);
    const bytes = Uint8Array.from(
      await load(manifestSource, { maxBytes: MAX_BUNDLE_MANIFEST_BYTES, signal: options.signal }),
    );
    let manifest: BundleManifestV2;
    try {
      manifest = validateBundleManifestV2(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
        options.mearlApiVersion,
      );
    } catch (error) {
      if (error instanceof BundleError) throw error;
      throw new BundleError(
        'BUNDLE_INVALID',
        error instanceof Error ? error.message : 'Invalid package manifest',
      );
    }
    if (manifest.id !== id)
      throw new BundleError('BUNDLE_INVALID', 'Package identity does not match the preset');
    if (entry.version && !satisfies(manifest.version, entry.version))
      throw new BundleError('BUNDLE_INCOMPATIBLE', 'Package version does not satisfy the preset');
    const available = bundleTargetsV2({ manifest });
    const targets = entry.targets ?? available;
    if (targets.some(target => !available.includes(target)))
      throw new BundleError('BUNDLE_INCOMPATIBLE', 'Package does not support the selected target');
    packageTargets[id] = targets;
    pending.push({ source: manifestSource, manifest, bytes });
  }

  preset = applyPackageTargetsV2(preset, packageTargets);
  const selected = new Set(presetPackagesV2(preset, runtimes).map(([id]) => id));
  for (const { source: manifestSource, manifest, bytes } of pending) {
    if (!selected.has(manifest.id)) continue;
    bundles.push(
      await loadBundleResourcesV2(manifestSource, manifest, {
        load: (url, request) =>
          url === manifestSource ? Promise.resolve(bytes) : load(url, request),
        signal: options.signal,
      }),
    );
  }
  options.signal?.throwIfAborted();
  return { source, manifests, preset, bundles, packageTargets };
}

async function buildBrowserProjectionV2(
  source: string,
  manifests: Record<string, PresetManifestV2>,
  preset: ResolvedPresetV2,
  bundles: PreparedBundleV2[],
): Promise<PreparedBrowserPresetV2> {
  const ids = new Set(presetPackagesV2(preset, ['browser']).map(([id]) => id));
  const selected = bundles.filter(bundle => ids.has(bundle.manifest.id));
  validateBrowserBundlesV2(selected);
  const packageTargets = Object.fromEntries(
    Object.entries(preset.packages)
      .filter(([, entry]) => entry.enabled !== false)
      .map(([id, entry]) => [id, entry.targets!]),
  );
  const data: Omit<PresetSnapshotV2<'browser'>, 'revision'> = {
    schemaVersion: 2,
    scope: 'browser',
    source,
    manifests,
    bundleRevisions: Object.fromEntries(
      selected.map(bundle => [bundle.manifest.id, bundle.revision]),
    ),
    packageTargets,
  };
  return {
    snapshot: { ...data, revision: await snapshotRevisionV2(data) },
    preset,
    bundles: selected,
    resolvedOrigins: aggregateOrigins(preset, selected),
  };
}

export async function prepareBrowserPresetV2(
  source: string,
  options: PreparePresetOptions,
): Promise<PreparedBrowserPresetV2> {
  const prepared = await preparePresetPackagesV2(source, options, ['browser']);
  return buildBrowserProjectionV2(
    prepared.source,
    prepared.manifests,
    prepared.preset,
    prepared.bundles,
  );
}

export async function preparePresetV2(
  source: string,
  options: PreparePresetOptions,
): Promise<PreparedPresetV2> {
  const prepared = await preparePresetPackagesV2(source, options, ['browser', 'node']);
  const data: Omit<PresetSnapshotV2<'all'>, 'revision'> = {
    schemaVersion: 2,
    scope: 'all',
    source: prepared.source,
    manifests: prepared.manifests,
    bundleRevisions: Object.fromEntries(
      prepared.bundles.map(bundle => [bundle.manifest.id, bundle.revision]),
    ),
    packageTargets: prepared.packageTargets,
  };
  const snapshot: PresetSnapshotV2<'all'> = {
    ...data,
    revision: await snapshotRevisionV2(data),
  };
  const browser = await buildBrowserProjectionV2(
    prepared.source,
    prepared.manifests,
    prepared.preset,
    prepared.bundles,
  );
  options.signal?.throwIfAborted();
  return {
    snapshot,
    preset: prepared.preset,
    bundles: prepared.bundles,
    browser,
    resolvedOrigins: aggregateOrigins(prepared.preset, prepared.bundles),
  };
}

/** Verifies a v2 snapshot offline using its explicit `scope` ('all' | 'browser'). */
export async function verifyPresetSnapshotV2<Scope extends PresetSnapshotScope>(
  value: PresetSnapshotV2<Scope>,
  mearlApiVersion: string,
): Promise<{ snapshot: PresetSnapshotV2<Scope>; preset: ResolvedPresetV2 }> {
  const json = clonePresetDefaults(value);
  const allowed = [
    'schemaVersion',
    'scope',
    'source',
    'manifests',
    'bundleRevisions',
    'packageTargets',
    'revision',
  ];
  if (
    Object.keys(json).some(key => !allowed.includes(key)) ||
    json.schemaVersion !== 2 ||
    (json.scope !== 'all' && json.scope !== 'browser') ||
    typeof json.source !== 'string' ||
    typeof json.revision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(json.revision)
  ) {
    throw new BundleError('BUNDLE_INTEGRITY', 'Invalid stored preset v2 identity');
  }

  const scope = json.scope as Scope;
  const runtimes: PresetRuntime[] = scope === 'all' ? ['browser', 'node'] : ['browser'];
  const source = bundleSourceUrl(json.source);
  const manifests = clonePresetDefaults(json.manifests);
  if (Object.keys(manifests).length > 32)
    throw new BundleError('BUNDLE_QUOTA', 'Stored preset inheritance exceeds 32 manifests');

  const bundleRevisions = clonePresetDefaults(json.bundleRevisions) as Record<
    string,
    BundleRevision
  >;
  if (
    Object.keys(bundleRevisions).length > 64 ||
    Object.values(bundleRevisions).some(
      revision => typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision),
    )
  ) {
    throw new BundleError('BUNDLE_INTEGRITY', 'Invalid stored package revisions');
  }

  for (const url of Object.keys(manifests)) {
    if (url !== bundleSourceUrl(url))
      throw new BundleError('BUNDLE_INTEGRITY', 'Invalid stored preset source');
  }

  const packageTargets = clonePresetDefaults(json.packageTargets) as Record<
    string,
    PresetRuntime[]
  >;
  // Verify the revision against the raw safe-cloned manifests before schema projection.
  const rawData: Omit<PresetSnapshotV2<Scope>, 'revision'> = {
    schemaVersion: 2,
    scope,
    source,
    manifests: manifests as unknown as Record<string, PresetManifestV2>,
    bundleRevisions,
    packageTargets,
  };
  if ((await snapshotRevisionV2(rawData)) !== json.revision)
    throw new BundleError('BUNDLE_INTEGRITY', 'Stored preset v2 revision does not match');

  const validated: Record<string, PresetManifestV2> = {};
  for (const [url, manifest] of Object.entries(manifests)) {
    validated[url] = validatePresetV2(manifest);
  }

  let preset = await resolvePresetV2(source, {
    mearlApiVersion,
    load: async url => {
      if (!Object.hasOwn(validated, url))
        throw new BundleError('BUNDLE_INTEGRITY', 'Stored parent preset is missing');
      return validated[url];
    },
  });
  preset = applyPackageTargetsV2(preset, packageTargets);
  const entries = presetPackagesV2(preset, runtimes);
  if (
    preset.chain.length !== Object.keys(validated).length ||
    entries.length !== Object.keys(bundleRevisions).length ||
    entries.some(([id]) => !Object.hasOwn(bundleRevisions, id))
  ) {
    throw new BundleError('BUNDLE_INTEGRITY', 'Stored preset package graph does not match');
  }
  return {
    snapshot: { ...rawData, revision: json.revision as PresetSnapshotV2<Scope>['revision'] },
    preset,
  };
}

function checkBundleBatchQuota(bundles: PreparedBundleV2[]): void {
  if (!Array.isArray(bundles) || bundles.length > 64)
    throw new BundleError('BUNDLE_QUOTA', 'Preset package count exceeds 64');
  let total = 0;
  for (const bundle of bundles) {
    if (
      !bundle?.resources ||
      typeof bundle.resources !== 'object' ||
      Array.isArray(bundle.resources)
    )
      throw new BundleError('BUNDLE_INVALID', 'Expected package resource buffers');
    const resources = Object.values(bundle.resources);
    if (resources.length > 64)
      throw new BundleError('BUNDLE_QUOTA', 'Preset package resource count exceeds 64');
    for (const bytes of resources) {
      if (!(bytes instanceof Uint8Array))
        throw new BundleError('BUNDLE_INVALID', 'Expected package resource buffers');
      total += bytes.byteLength;
      if (total > MAX_BROWSER_STORAGE_BYTES)
        throw new BundleError('BUNDLE_QUOTA', 'Preset packages exceed the storage budget');
    }
  }
}

function assertExactBundleSet(
  snapshot: PresetSnapshotV2,
  preset: ResolvedPresetV2,
  bundles: PreparedBundleV2[],
): void {
  if (
    bundles.length !== Object.keys(snapshot.bundleRevisions).length ||
    new Set(bundles.map(bundle => bundle.manifest.id)).size !== bundles.length ||
    bundles.some(bundle => {
      const entry = Object.hasOwn(preset.packages, bundle.manifest.id)
        ? preset.packages[bundle.manifest.id]
        : undefined;
      return (
        snapshot.bundleRevisions[bundle.manifest.id] !== bundle.revision ||
        entry?.source !== bundle.source ||
        (entry.version && !satisfies(bundle.manifest.version, entry.version))
      );
    })
  ) {
    throw new BundleError('BUNDLE_INTEGRITY', 'Preset installation requires every exact package');
  }
}

export async function verifyPreparedPresetV2(
  value: Pick<PreparedPresetV2, 'snapshot' | 'bundles'>,
  mearlApiVersion: string,
): Promise<PreparedPresetV2> {
  checkBundleBatchQuota(value.bundles);
  const [graph, bundles] = await Promise.all([
    verifyPresetSnapshotV2(value.snapshot, mearlApiVersion),
    Promise.all(value.bundles.map(bundle => verifyBundleV2(bundle, mearlApiVersion))),
  ]);
  const { snapshot, preset } = graph;
  if (snapshot.scope !== 'all')
    throw new BundleError('BUNDLE_INTEGRITY', 'Expected a full preset v2 snapshot');
  verifyPackageTargetsV2(preset, bundles);
  assertExactBundleSet(snapshot, preset, bundles);
  const browser = await buildBrowserProjectionV2(
    snapshot.source,
    snapshot.manifests,
    preset,
    bundles,
  );
  return {
    snapshot,
    preset,
    bundles,
    browser,
    resolvedOrigins: aggregateOrigins(preset, bundles),
  };
}

export async function verifyPreparedBrowserPresetV2(
  value: Pick<PreparedBrowserPresetV2, 'snapshot' | 'bundles'>,
  mearlApiVersion: string,
): Promise<PreparedBrowserPresetV2> {
  checkBundleBatchQuota(value.bundles);
  const [graph, bundles] = await Promise.all([
    verifyPresetSnapshotV2(value.snapshot, mearlApiVersion),
    Promise.all(value.bundles.map(bundle => verifyBundleV2(bundle, mearlApiVersion))),
  ]);
  const { snapshot, preset } = graph;
  if (snapshot.scope !== 'browser')
    throw new BundleError('BUNDLE_INTEGRITY', 'Expected a browser preset v2 snapshot');
  verifyPackageTargetsV2(preset, bundles);
  assertExactBundleSet(snapshot, preset, bundles);
  validateBrowserBundlesV2(bundles);
  return {
    snapshot,
    preset,
    bundles,
    resolvedOrigins: aggregateOrigins(preset, bundles),
  };
}

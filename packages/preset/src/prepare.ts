import {
  BundleError,
  MAX_BROWSER_STORAGE_BYTES,
  MAX_BUNDLE_MANIFEST_BYTES,
  bundleDigest,
  bundleSourceUrl,
  type BundleLoader,
} from './bundle.js';
import {
  selectControllers,
  selectControls,
  selectHeaderWidgets,
  selectRequestUi,
  selectViews,
} from './capabilityUi.js';
import {
  bundleTargets,
  loadBundleResources,
  selectCapabilityPrimitives,
  validateBundleManifest,
  verifyBundle,
  type BundleManifest,
  type PreparedBundle,
} from './capability.js';
import { clonePresetDefaults } from './manifest.js';
import {
  resolvePreset,
  validatePreset,
  type PresetManifest,
  type ResolvedPreset,
} from './preset.js';
import { satisfies } from './semverLite.js';
import type {
  BrowserProjectionRevision,
  BundleRevision,
  PresetGraphRevision,
  PresetRuntime,
  ResolvedPackageComponent,
} from './types.js';

export interface PreparePresetOptions {
  load: BundleLoader;
  mearlApiVersion: string;
  signal?: AbortSignal;
  /** One budget covers inheritance manifests, package manifests and resource bytes. */
  maxDownloadBytes?: number;
}

export type PresetSnapshotScope = 'all' | 'browser';

export interface PresetSnapshot<Scope extends PresetSnapshotScope = PresetSnapshotScope> {
  schemaVersion: 2;
  scope: Scope;
  source: string;
  manifests: Record<string, PresetManifest>;
  /** For `scope: 'browser'`, contains only browser-targeted bundles to isolate browser sync from Node-only updates. */
  bundleRevisions: Record<string, BundleRevision>;
  packageTargets: Record<string, PresetRuntime[]>;
  revision: Scope extends 'browser' ? BrowserProjectionRevision : PresetGraphRevision;
}

export interface PreparedBrowserPreset {
  snapshot: PresetSnapshot<'browser'>;
  preset: ResolvedPreset;
  bundles: PreparedBundle[];
  /** Union of preset-declared origins and all selected browser bundle origins. */
  resolvedOrigins: string[];
}

export interface PreparedPreset {
  snapshot: PresetSnapshot<'all'>;
  preset: ResolvedPreset;
  bundles: PreparedBundle[];
  browser: PreparedBrowserPreset;
  /** Union of preset-declared origins and all selected bundle origins. */
  resolvedOrigins: string[];
}

async function snapshotRevision<Scope extends PresetSnapshotScope>(
  value: Omit<PresetSnapshot<Scope>, 'revision'>,
): Promise<PresetSnapshot<Scope>['revision']> {
  return (await bundleDigest(
    new TextEncoder().encode(JSON.stringify(value)),
  )) as PresetSnapshot<Scope>['revision'];
}

function selectPresetPackages(
  preset: ResolvedPreset,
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

function presetPackages(
  preset: ResolvedPreset,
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
  return selectPresetPackages(preset, runtimes);
}

function applyPackageTargets(
  preset: ResolvedPreset,
  targets: Record<string, PresetRuntime[]>,
): ResolvedPreset {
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

function verifyPackageTargets(preset: ResolvedPreset, bundles: PreparedBundle[]): void {
  for (const bundle of bundles) {
    const available = bundleTargets(bundle);
    const entry = Object.hasOwn(preset.packages, bundle.manifest.id)
      ? preset.packages[bundle.manifest.id]
      : undefined;
    if (entry?.targets?.some(target => !available.includes(target)))
      throw new BundleError('BUNDLE_INCOMPATIBLE', 'Package does not support the selected target');
  }
}

function aggregateOrigins(preset: ResolvedPreset, bundles: PreparedBundle[]): string[] {
  const primitives = selectCapabilityPrimitives(bundles);
  return [...new Set([...preset.permissions.origins, ...primitives.origins])];
}

function validateBrowserBundles(bundles: PreparedBundle[]): void {
  selectCapabilityPrimitives(bundles);
  selectControllers(bundles);
  selectViews(bundles);
  selectHeaderWidgets(bundles);
  selectControls(bundles);
  selectRequestUi(bundles);
}

async function preparePresetPackages(
  source: string,
  options: PreparePresetOptions,
  runtimes: PresetRuntime[],
): Promise<{
  source: string;
  manifests: Record<string, PresetManifest>;
  preset: ResolvedPreset;
  bundles: PreparedBundle[];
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

  const manifests: Record<string, PresetManifest> = {};
  let preset = await resolvePreset(source, {
    mearlApiVersion: options.mearlApiVersion,
    signal: options.signal,
    load: async url => {
      const bytes = Uint8Array.from(await load(url, { maxBytes: 262_144, signal: options.signal }));
      try {
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      } catch (error) {
        throw new BundleError(
          'BUNDLE_INVALID',
          error instanceof Error ? error.message : 'Invalid preset manifest',
        );
      }
    },
    onManifest: (url, manifest) => {
      manifests[url] = manifest;
    },
  });
  const resolvedSource = preset.chain.at(-1)?.source ?? source;

  const targetsKnown = Object.values(preset.packages).every(
    entry => entry.enabled === false || Boolean(entry.targets?.length),
  );
  const entries = targetsKnown
    ? presetPackages(preset, runtimes)
    : selectPresetPackages(preset, runtimes);

  const bundles: PreparedBundle[] = [];
  const pending: Array<{ source: string; manifest: BundleManifest; bytes: Uint8Array }> = [];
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
    let manifest: BundleManifest;
    try {
      manifest = validateBundleManifest(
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
    const available = bundleTargets({ manifest });
    const targets = entry.targets ?? available;
    if (targets.some(target => !available.includes(target)))
      throw new BundleError('BUNDLE_INCOMPATIBLE', 'Package does not support the selected target');
    packageTargets[id] = targets;
    pending.push({ source: manifestSource, manifest, bytes });
  }

  preset = applyPackageTargets(preset, packageTargets);
  const selected = new Set(presetPackages(preset, runtimes).map(([id]) => id));
  for (const { source: manifestSource, manifest, bytes } of pending) {
    if (!selected.has(manifest.id)) continue;
    bundles.push(
      await loadBundleResources(manifestSource, manifest, {
        load: (url, request) =>
          url === manifestSource ? Promise.resolve(bytes) : load(url, request),
        signal: options.signal,
      }),
    );
  }
  options.signal?.throwIfAborted();
  return { source: resolvedSource, manifests, preset, bundles, packageTargets };
}

async function buildBrowserProjection(
  source: string,
  manifests: Record<string, PresetManifest>,
  preset: ResolvedPreset,
  bundles: PreparedBundle[],
): Promise<PreparedBrowserPreset> {
  const ids = new Set(presetPackages(preset, ['browser']).map(([id]) => id));
  const selected = bundles.filter(bundle => ids.has(bundle.manifest.id));
  validateBrowserBundles(selected);
  const packageTargets = Object.fromEntries(
    Object.entries(preset.packages)
      .filter(([, entry]) => entry.enabled !== false)
      .map(([id, entry]) => [id, entry.targets!]),
  );
  const data: Omit<PresetSnapshot<'browser'>, 'revision'> = {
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
    snapshot: { ...data, revision: await snapshotRevision(data) },
    preset,
    bundles: selected,
    resolvedOrigins: aggregateOrigins(preset, selected),
  };
}

export async function prepareBrowserPreset(
  source: string,
  options: PreparePresetOptions,
): Promise<PreparedBrowserPreset> {
  const prepared = await preparePresetPackages(source, options, ['browser']);
  return buildBrowserProjection(
    prepared.source,
    prepared.manifests,
    prepared.preset,
    prepared.bundles,
  );
}

export async function preparePreset(
  source: string,
  options: PreparePresetOptions,
): Promise<PreparedPreset> {
  const prepared = await preparePresetPackages(source, options, ['browser', 'node']);
  const data: Omit<PresetSnapshot<'all'>, 'revision'> = {
    schemaVersion: 2,
    scope: 'all',
    source: prepared.source,
    manifests: prepared.manifests,
    bundleRevisions: Object.fromEntries(
      prepared.bundles.map(bundle => [bundle.manifest.id, bundle.revision]),
    ),
    packageTargets: prepared.packageTargets,
  };
  const snapshot: PresetSnapshot<'all'> = {
    ...data,
    revision: await snapshotRevision(data),
  };
  const browser = await buildBrowserProjection(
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
export async function verifyPresetSnapshot<Scope extends PresetSnapshotScope>(
  value: PresetSnapshot<Scope>,
  mearlApiVersion: string,
): Promise<{ snapshot: PresetSnapshot<Scope>; preset: ResolvedPreset }> {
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
  const rawData: Omit<PresetSnapshot<Scope>, 'revision'> = {
    schemaVersion: 2,
    scope,
    source,
    manifests: manifests as unknown as Record<string, PresetManifest>,
    bundleRevisions,
    packageTargets,
  };
  if ((await snapshotRevision(rawData)) !== json.revision)
    throw new BundleError('BUNDLE_INTEGRITY', 'Stored preset v2 revision does not match');

  const validated: Record<string, PresetManifest> = {};
  for (const [url, manifest] of Object.entries(manifests)) {
    validated[url] = validatePreset(manifest);
  }

  let preset = await resolvePreset(source, {
    mearlApiVersion,
    load: async url => {
      if (!Object.hasOwn(validated, url))
        throw new BundleError('BUNDLE_INTEGRITY', 'Stored parent preset is missing');
      return validated[url];
    },
  });
  preset = applyPackageTargets(preset, packageTargets);
  const entries = presetPackages(preset, runtimes);
  if (
    preset.chain.length !== Object.keys(validated).length ||
    entries.length !== Object.keys(bundleRevisions).length ||
    entries.some(([id]) => !Object.hasOwn(bundleRevisions, id))
  ) {
    throw new BundleError('BUNDLE_INTEGRITY', 'Stored preset package graph does not match');
  }
  return {
    snapshot: { ...rawData, revision: json.revision as PresetSnapshot<Scope>['revision'] },
    preset,
  };
}

function checkBundleBatchQuota(bundles: PreparedBundle[]): void {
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
  snapshot: PresetSnapshot,
  preset: ResolvedPreset,
  bundles: PreparedBundle[],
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

export async function verifyPreparedPreset(
  value: Pick<PreparedPreset, 'snapshot' | 'bundles'>,
  mearlApiVersion: string,
): Promise<PreparedPreset> {
  checkBundleBatchQuota(value.bundles);
  const [graph, bundles] = await Promise.all([
    verifyPresetSnapshot(value.snapshot, mearlApiVersion),
    Promise.all(value.bundles.map(bundle => verifyBundle(bundle, mearlApiVersion))),
  ]);
  const { snapshot, preset } = graph;
  if (snapshot.scope !== 'all')
    throw new BundleError('BUNDLE_INTEGRITY', 'Expected a full preset v2 snapshot');
  verifyPackageTargets(preset, bundles);
  assertExactBundleSet(snapshot, preset, bundles);
  const browser = await buildBrowserProjection(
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

export async function verifyPreparedBrowserPreset(
  value: Pick<PreparedBrowserPreset, 'snapshot' | 'bundles'>,
  mearlApiVersion: string,
): Promise<PreparedBrowserPreset> {
  checkBundleBatchQuota(value.bundles);
  const [graph, bundles] = await Promise.all([
    verifyPresetSnapshot(value.snapshot, mearlApiVersion),
    Promise.all(value.bundles.map(bundle => verifyBundle(bundle, mearlApiVersion))),
  ]);
  const { snapshot, preset } = graph;
  if (snapshot.scope !== 'browser')
    throw new BundleError('BUNDLE_INTEGRITY', 'Expected a browser preset v2 snapshot');
  verifyPackageTargets(preset, bundles);
  assertExactBundleSet(snapshot, preset, bundles);
  validateBrowserBundles(bundles);
  return {
    snapshot,
    preset,
    bundles,
    resolvedOrigins: aggregateOrigins(preset, bundles),
  };
}

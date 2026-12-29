import {
  appProfileRevision,
  validateAppProfileDefinition,
  type AppProfileCatalogEntry,
  type AppProfileDefinition,
} from '@mearl/browser-core';
import { PresetInstallationStore } from '@mearl/daemon-core/installation';
import { mergePresetDefaults, type JsonObject } from '@mearl/preset';
import {
  readBundleJson,
  readBundleText,
  type PageRuntimeBinding,
  type PreparedBundle,
} from '@mearl/preset/bundles';

export interface PresetAppResources {
  installationRevision: string | null;
  profiles: AppProfileCatalogEntry[];
  resolvePageRuntime: (binding: PageRuntimeBinding) => string | undefined;
  defaultPageRuntime?: () => PageRuntimeBinding;
}

const EMPTY_RESOURCES: PresetAppResources = {
  installationRevision: null,
  profiles: [],
  resolvePageRuntime: () => undefined,
};

function readBundleProfiles(bundle: PreparedBundle): AppProfileCatalogEntry[] {
  const files = bundle.manifest.contributions?.appProfiles ?? [];
  const ids = new Set<string>();
  return files.map(file => {
    const definition = validateAppProfileDefinition(readBundleJson(bundle, file));
    if (!definition.name.startsWith(`${bundle.manifest.id}/`) || ids.has(definition.name)) {
      throw new Error(
        'App Profile IDs must be unique and start with the source ID followed by a slash',
      );
    }
    ids.add(definition.name);
    return {
      id: definition.name,
      label: definition.label,
      source: 'plugin',
      plugin: bundle.manifest.id,
      available: true,
      revision: appProfileRevision(definition),
      definition,
    };
  });
}

/** Loads declarative App Profiles and page runtimes directly from the installed Preset bundles. */
export async function loadPresetAppResources(directory: string): Promise<PresetAppResources> {
  try {
    const current = await new PresetInstallationStore({ directory }).current({
      verifyResources: true,
    });
    const prepared = current.prepared;
    const preset = current.preset;
    if (!prepared || !preset) return EMPTY_RESOURCES;

    const installationRevision = current.receipt?.revision ?? null;
    const hostDefaults = mergePresetDefaults(
      preset.defaults.host as unknown as JsonObject,
      (current.receipt?.overrides?.host ?? {}) as unknown as JsonObject,
    );
    const appVersions =
      hostDefaults.appVersions &&
      typeof hostDefaults.appVersions === 'object' &&
      !Array.isArray(hostDefaults.appVersions)
        ? (hostDefaults.appVersions as Record<string, unknown>)
        : undefined;

    const runtimeSources = new Map<string, string>();
    let firstRuntime: PageRuntimeBinding | undefined;
    const rawProfiles: AppProfileCatalogEntry[] = [];

    for (const bundle of prepared.bundles) {
      const pageRuntimes = bundle.manifest.contributions?.runtimes?.page ?? {};
      for (const [runtimeKey, resourceName] of Object.entries(pageRuntimes)) {
        const sha256 = bundle.manifest.resources[resourceName]?.sha256;
        if (!sha256) continue;
        const source = readBundleText(bundle, resourceName);
        if (!source.trim()) continue;
        const id = `${bundle.manifest.id}/${runtimeKey}`;
        runtimeSources.set(`${id}@${sha256}`, source);
        firstRuntime ??= { id, sha256 };
      }
      if (bundle.manifest.contributions?.appProfiles?.length) {
        rawProfiles.push(...readBundleProfiles(bundle));
      }
    }

    const byId = new Map(rawProfiles.map(entry => [entry.id, entry]));
    const boundTargets = new Set<string>();
    const profiles: AppProfileCatalogEntry[] = [];

    for (const [id, target] of Object.entries(preset.bindings.appProfiles ?? {})) {
      const entry = byId.get(target);
      if (!entry) continue;
      boundTargets.add(target);
      const overrideVersion =
        appVersions && typeof appVersions[id] === 'string' && appVersions[id]
          ? (appVersions[id] as string)
          : undefined;
      const definition: AppProfileDefinition = validateAppProfileDefinition({
        ...entry.definition,
        name: id,
        ...(overrideVersion ? { defaultAppVersion: overrideVersion } : {}),
      });
      profiles.push({
        ...entry,
        id,
        label: definition.label,
        definition,
        revision: appProfileRevision(definition),
      });
    }

    for (const entry of rawProfiles) {
      if (!boundTargets.has(entry.id)) profiles.push(entry);
    }

    return {
      installationRevision,
      profiles,
      resolvePageRuntime: (binding: PageRuntimeBinding) =>
        runtimeSources.get(`${binding.id}@${binding.sha256}`),
      ...(firstRuntime ? { defaultPageRuntime: () => firstRuntime! } : {}),
    };
  } catch {
    return EMPTY_RESOURCES;
  }
}

import { nativeCapabilityDirectory } from './page-runtime-store.js';
import type {
  NodeCapabilityRegistry,
  NodeCapabilityHost,
  NodeCapabilityHandler,
} from './node-capabilities.js';
import type { NativeCapabilityHooks, AgentCapabilityFactory } from './capability-hooks.js';
import { loadPresetAppResources, type PresetAppResources } from './preset-app-resources.js';

let registry: NodeCapabilityRegistry<NodeCapabilityHost> | undefined;
let initializing: Promise<NodeCapabilityRegistry<NodeCapabilityHost>> | undefined;
let presetResources: PresetAppResources | undefined;
let presetResourcesSeq = 0;
async function initialize(): Promise<NodeCapabilityRegistry<NodeCapabilityHost>> {
  if (registry) return registry;
  initializing ??= (async () => {
    const [
      core,
      providerHost,
      providerRuntime,
      provider,
      setup,
      daemon,
      browsers,
      transport,
      version,
    ] = await Promise.all([
      import('./node-capabilities.js'),
      import('@mearl/provider/host'),
      import('@mearl/provider/runtime'),
      import('@mearl/provider'),
      import('@mearl/setup'),
      import('@mearl/daemon-core'),
      import('./browser-provider.js'),
      import('./browser-socket-request.js'),
      import('./version.js'),
    ]);
    return (registry = new core.NodeCapabilityRegistry<NodeCapabilityHost>(
      {
        version: version.NATIVE_HOST_VERSION,
        env: Object.freeze({ ...process.env }),
        fetch: globalThis.fetch,
        providers: Object.freeze({
          listInstalled: providerHost.listInstalledProviders,
          readLive: providerRuntime.readLiveProvider,
          assertProtocol: provider.assertProviderProtocolVersion,
          install: setup.installProviderPackage,
          launch: browsers.launchProviderBrowser,
          find: browsers.findProviderBrowser,
          close: browsers.closeProviderBrowser,
          request: transport.requestBrowserSocket,
        }),
        runCommand: daemon.runCommand,
      },
      nativeCapabilityDirectory(),
    ));
  })();
  try {
    return await initializing;
  } catch (error) {
    initializing = undefined;
    throw error;
  }
}

/** Pure consumers can inspect optional hooks without starting any local services. */
export const nativeCapabilities = {
  get<K extends keyof NativeCapabilityHooks>(name: K): NativeCapabilityHooks[K] | undefined {
    return registry?.get<NativeCapabilityHooks[K]>(name);
  },
  getAll<K extends keyof NativeCapabilityHooks>(name: K): Array<NativeCapabilityHooks[K]> {
    return registry?.getAll<NativeCapabilityHooks[K]>(name) ?? [];
  },
  entries(prefix: 'agent.provider.'): Array<[string, AgentCapabilityFactory]> {
    return (registry?.entries(prefix) ?? []) as Array<[string, AgentCapabilityFactory]>;
  },
  require<K extends keyof NativeCapabilityHooks>(name: K): NativeCapabilityHooks[K] {
    const handler = registry?.get<NativeCapabilityHooks[K]>(name);
    if (!handler)
      throw new Error(
        `Required capability is not installed: ${name}. Enable the preset that provides it.`,
      );
    return handler;
  },
  requireCustom<T extends NodeCapabilityHandler>(name: string): T {
    if (!registry) throw new Error(`Required capability is not installed: ${name}`);
    return registry.require<T>(name);
  },
  presetAppProfiles() {
    return presetResources?.profiles ?? [];
  },
  presetPageRuntime() {
    return presetResources?.resolvePageRuntime;
  },
  presetDefaultPageRuntime() {
    return presetResources?.defaultPageRuntime;
  },
  async refresh(): Promise<string | undefined> {
    const rev = await (await initialize()).refresh();
    const currentInstallRev = registry?.installationRevision ?? null;
    if (!presetResources || presetResources.installationRevision !== currentInstallRev) {
      const seq = ++presetResourcesSeq;
      const loaded = await loadPresetAppResources(nativeCapabilityDirectory());
      if (seq === presetResourcesSeq) presetResources = loaded;
    }
    return rev;
  },
  status() {
    return {
      revision: registry?.revision ?? null,
      installationRevision: registry?.installationRevision ?? null,
    };
  },
  async synchronize() {
    try {
      await nativeCapabilities.refresh();
      return { ...nativeCapabilities.status(), accepted: true };
    } catch (error) {
      return {
        ...nativeCapabilities.status(),
        accepted: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
};

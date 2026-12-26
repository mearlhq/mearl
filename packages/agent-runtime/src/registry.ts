import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  PluginModelCapability,
  PluginModelOption,
  PluginModelRequest,
  PluginModelResult,
} from '@mearl/browser-core/pluginModels';
import { keyedDir } from '@mearl/daemon-core';
import { NodeCapabilityRegistry } from '@mearl/daemon-core/capabilities';
import { capabilityDirectory } from '@mearl/daemon-core/page-runtimes';
import { AntigravityAgentProvider } from './antigravity-provider.js';
import { resolveAgentModelCapability } from './capabilities.js';
import { CodexAgentProvider } from './codex-provider.js';
import { runProviderModel, type ModelExecutionContext } from './model.js';
import type { AgentProvider } from './provider.js';

const require = createRequire(import.meta.url);

export const MANAGED_AGENT_PROGRAM_IDS = ['codex', 'qoder'] as const;
export const QODER_ADAPTER_RUNTIME_RELATIVE =
  'node_modules/@mearl/plugin-qoder/dist/capability/runtime.cjs';

export interface AgentProviderFactoryContext {
  log?: (...args: unknown[]) => void;
  version?: string;
}

export interface AgentProviderEntry {
  id: string;
  load: (context?: AgentProviderFactoryContext) => Promise<AgentProvider>;
}

function runtimePackageVersion(): string {
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}

export function managedAgentProgramsDirectory(): string {
  return keyedDir('agent-programs');
}

export function addManagedAgentProgramsToPath(
  env: NodeJS.ProcessEnv = process.env,
  directory = managedAgentProgramsDirectory(),
): void {
  const key = Object.keys(env).find(name => name.toLowerCase() === 'path') ?? 'PATH';
  const current = (env[key] || '').split(path.delimiter).filter(Boolean);
  const managed = MANAGED_AGENT_PROGRAM_IDS.map(id =>
    path.join(directory, id, 'node_modules', '.bin'),
  );
  env[key] = [...new Set([...current, ...managed])].join(path.delimiter);
}

export function managedQoderRuntimePath(directory = managedAgentProgramsDirectory()): string {
  return path.join(directory, 'qoder-adapter', QODER_ADAPTER_RUNTIME_RELATIVE);
}

export async function loadManagedQoderProvider(
  context: AgentProviderFactoryContext = {},
  directory = managedAgentProgramsDirectory(),
): Promise<AgentProvider | undefined> {
  const runtime = managedQoderRuntimePath(directory);
  if (!existsSync(runtime)) return undefined;
  const factory = require(runtime) as () => {
    agent: (ctx: {
      log: (...args: unknown[]) => void;
      version: string;
    }) => AgentProvider | Promise<AgentProvider>;
  };
  return factory().agent({
    log: context.log ?? (() => {}),
    version: context.version ?? runtimePackageVersion(),
  });
}

function presetAgentProviderEntries(capabilityDir = capabilityDirectory()): AgentProviderEntry[] {
  try {
    const registry = new NodeCapabilityRegistry({
      directory: capabilityDir,
      host: {
        log: () => {},
        version: runtimePackageVersion(),
      },
    });
    return registry.entries('agent.provider.').map(([name, create]) => ({
      id: name.slice('agent.provider.'.length),
      load: async (context = {}) =>
        create({
          log: context.log ?? (() => {}),
          version: context.version ?? runtimePackageVersion(),
        }),
    }));
  } catch {
    return [];
  }
}

export function listAgentProviderEntries(
  options: {
    managedDirectory?: string;
    capabilityDir?: string;
  } = {},
): AgentProviderEntry[] {
  const managedDirectory = options.managedDirectory ?? managedAgentProgramsDirectory();
  addManagedAgentProgramsToPath(process.env, managedDirectory);

  const entries: AgentProviderEntry[] = [
    {
      id: 'codex',
      load: async (context = {}) =>
        new CodexAgentProvider(
          context.log ?? (() => {}),
          context.version ?? runtimePackageVersion(),
        ),
    },
    {
      id: 'antigravity',
      load: async (context = {}) =>
        new AntigravityAgentProvider(
          context.log ?? (() => {}),
          context.version ?? runtimePackageVersion(),
        ),
    },
  ];
  const seen = new Set(entries.map(entry => entry.id));

  for (const presetEntry of presetAgentProviderEntries(options.capabilityDir)) {
    if (!presetEntry.id || seen.has(presetEntry.id)) continue;
    seen.add(presetEntry.id);
    entries.push(presetEntry);
  }

  if (!seen.has('qoder') && existsSync(managedQoderRuntimePath(managedDirectory))) {
    entries.push({
      id: 'qoder',
      load: async (context = {}) => {
        const provider = await loadManagedQoderProvider(context, managedDirectory);
        if (!provider) throw new Error('Managed Qoder provider runtime is unavailable');
        return provider;
      },
    });
  }

  return entries;
}

export async function createAgentProvider(
  providerId: string,
  context: AgentProviderFactoryContext = {},
  options: { managedDirectory?: string; capabilityDir?: string } = {},
): Promise<AgentProvider> {
  const entry = listAgentProviderEntries(options).find(item => item.id === providerId);
  if (!entry) {
    throw Object.assign(new Error(`Unsupported model provider: ${providerId}`), {
      code: 'PLUGIN_MODEL_CAPABILITY_UNSUPPORTED',
    });
  }
  return entry.load(context);
}

export async function listAgentModelCapabilities(
  signal?: AbortSignal,
  options: {
    context?: AgentProviderFactoryContext;
    entries?: AgentProviderEntry[];
    managedDirectory?: string;
    capabilityDir?: string;
  } = {},
): Promise<{ providers: PluginModelCapability[] }> {
  signal?.throwIfAborted();
  const entries = options.entries ?? listAgentProviderEntries(options);
  const results = await Promise.all(
    entries.map(async (entry): Promise<PluginModelCapability | null> => {
      let provider: AgentProvider | undefined;
      try {
        provider = await entry.load(options.context);
        return await resolveAgentModelCapability(provider);
      } catch {
        return null;
      } finally {
        try {
          provider?.dispose();
        } catch {}
      }
    }),
  );
  signal?.throwIfAborted();
  return {
    providers: results.filter((item): item is PluginModelCapability => item !== null),
  };
}

export async function listProviderModels(
  providerId: string,
  signal: AbortSignal,
  options: {
    provider?: AgentProvider;
    context?: AgentProviderFactoryContext;
    managedDirectory?: string;
    capabilityDir?: string;
  } = {},
): Promise<PluginModelOption[]> {
  signal.throwIfAborted();
  const provider =
    options.provider ?? (await createAgentProvider(providerId, options.context, options));
  if (!provider.listModels) {
    provider.dispose();
    return [];
  }
  let abort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => {
      provider.dispose();
      reject(signal.reason ?? new Error('Model discovery cancelled'));
    };
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([provider.listModels(), cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
    provider.dispose();
  }
}

export async function runAgentModel(
  request: PluginModelRequest,
  context: ModelExecutionContext,
  options: {
    provider?: AgentProvider;
    capability?: PluginModelCapability;
    factoryContext?: AgentProviderFactoryContext;
    managedDirectory?: string;
    capabilityDir?: string;
  } = {},
): Promise<PluginModelResult> {
  const ownsProvider = !options.provider;
  const provider =
    options.provider ??
    (await createAgentProvider(request.provider, options.factoryContext, options));
  try {
    const capability = options.capability ?? (await resolveAgentModelCapability(provider));
    return await runProviderModel(provider, request, context, capability);
  } catch (error) {
    if (ownsProvider && !context.conversation) {
      try {
        provider.dispose();
      } catch {}
    }
    throw error;
  }
}

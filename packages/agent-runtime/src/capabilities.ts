import type { AgentChatProviderDescriptor } from '@mearl/browser-core/agentChat';
import type { PluginModelCapability } from '@mearl/browser-core/pluginModels';
import type { AgentProvider } from './provider.js';

export const CODEX_MODEL_CAPABILITY: PluginModelCapability = {
  provider: 'codex',
  displayName: 'Codex',
  modes: ['agent'],
  permissions: ['read-only'],
  structuredOutput: true,
  streaming: true,
  cancellation: true,
  listModels: true,
  customModel: true,
  reasoningEffort: true,
};

export function defaultAgentModelCapability(
  descriptor: AgentChatProviderDescriptor,
): PluginModelCapability {
  return {
    provider: descriptor.id,
    displayName: descriptor.name,
    available: descriptor.available,
    ...(descriptor.error ? { error: descriptor.error } : {}),
    modes: ['agent'],
    permissions: ['read-only'],
    structuredOutput: false,
    streaming: descriptor.capabilities.streaming,
    cancellation: descriptor.capabilities.interrupt,
    listModels: false,
    customModel: false,
    reasoningEffort: false,
  };
}

export async function resolveAgentModelCapability(
  provider: AgentProvider,
): Promise<PluginModelCapability> {
  if (provider.getModelCapability) {
    const capability = await provider.getModelCapability();
    if (capability.available !== undefined && capability.displayName) return capability;
    const descriptor = await provider.getDescriptor();
    return {
      ...capability,
      displayName: capability.displayName ?? descriptor.name,
      available: capability.available ?? descriptor.available,
      ...((capability.error ?? descriptor.error)
        ? { error: capability.error ?? descriptor.error }
        : {}),
    };
  }
  return defaultAgentModelCapability(await provider.getDescriptor());
}

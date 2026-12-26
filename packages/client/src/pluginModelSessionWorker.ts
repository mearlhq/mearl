import type {
  PluginExecutionError,
  PluginModelDiagnostic,
  PluginModelRequest,
  PluginModelResult,
} from '@mearl/browser-core';
import type { AgentProvider } from '@mearl/agent-runtime';
import { CLIENT_VERSION } from './runtimePaths.js';
import { serializePluginExecutionError } from './plugins/runtime/pluginExecutorProtocol.js';
import { supervisePluginExecutor } from './plugins/runtime/pluginExecutorSupervisor.js';

export type ModelSessionRequest = { request: PluginModelRequest };
export type ModelSessionEvent =
  | { type: 'diagnostic'; metadata: PluginModelDiagnostic }
  | { type: 'delta'; delta: string; index: number; metadata?: { itemId?: string; phase?: string } }
  | { type: 'result'; result: PluginModelResult }
  | { type: 'error'; error: PluginExecutionError };

if (process.argv[2] !== '--command') {
  supervisePluginExecutor<ModelSessionRequest, ModelSessionEvent>(import.meta.url);
} else {
  const runtimePromise = import('@mearl/agent-runtime/registry');
  let activeProviderId: string | undefined;
  let activeProviderPromise: Promise<AgentProvider> | undefined;
  const conversation: { threadId?: string } = {};
  let busy = false;
  let turns = 0;
  const diagnostic: PluginModelDiagnostic = {};
  const send = (value: ModelSessionEvent) => {
    if (process.connected) process.send?.(value);
  };
  process.on('disconnect', () => process.exit(1));
  process.on('message', (message: ModelSessionRequest) => {
    if (busy) {
      process.exit(1);
      return;
    }
    busy = true;
    const providerId = message.request.provider;
    void runtimePromise
      .then(async runtime => {
        if (activeProviderId && activeProviderId !== providerId) {
          throw new Error(
            `Model session worker is bound to provider "${activeProviderId}", cannot switch to "${providerId}"`,
          );
        }
        if (!activeProviderPromise) {
          activeProviderId = providerId;
          activeProviderPromise = runtime.createAgentProvider(providerId, {
            version: CLIENT_VERSION,
          });
        }
        const provider = await activeProviderPromise;
        send({ type: 'diagnostic', metadata: diagnostic });
        if (turns >= 32) {
          if (conversation.threadId) await provider.closeSession(conversation.threadId);
          delete conversation.threadId;
          turns = 0;
        }
        const result = await runtime.runAgentModel(
          message.request,
          {
            cwd: process.cwd(),
            conversation,
            signal: new AbortController().signal,
            onDiagnostic: metadata => {
              for (const [key, value] of Object.entries(metadata)) {
                if (!['retryCount', 'activeModel'].includes(key))
                  Object.assign(diagnostic, { [key]: value });
              }
              send({ type: 'diagnostic', metadata });
            },
            onDelta: (delta, index, metadata) => send({ type: 'delta', delta, index, metadata }),
          },
          { provider },
        );
        turns++;
        return result;
      })
      .then(
        result => {
          busy = false;
          send({ type: 'result', result });
        },
        error => {
          busy = false;
          send({ type: 'error', error: serializePluginExecutionError(error) });
        },
      );
  });
}

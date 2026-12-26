import type {
  PluginModelCapability,
  PluginModelList,
  PluginModelOption,
} from '@mearl/browser-core';

const PROVIDER_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

/** A bounded shared lookup avoids starting a discovery process for each open tool. */
export class PluginModelCatalog {
  private readonly controller = new AbortController();
  private readonly cached = new Map<string, { value: PluginModelList; expires: number }>();
  private readonly pending = new Map<string, Promise<PluginModelList>>();
  private cachedCapabilities?: {
    value: { providers: PluginModelCapability[] };
    expires: number;
  };
  private pendingCapabilities?: Promise<{ providers: PluginModelCapability[] }>;

  constructor(
    private readonly discover: (
      signal: AbortSignal,
      provider?: string,
    ) => Promise<PluginModelOption[]> = async (signal, provider = 'codex') => {
      const { listProviderModels } = await import('@mearl/agent-runtime/registry');
      return listProviderModels(provider, signal);
    },
    private readonly now = Date.now,
    private readonly discoverCapabilities: (
      signal: AbortSignal,
    ) => Promise<{ providers: PluginModelCapability[] }> = async signal => {
      const { listAgentModelCapabilities } = await import('@mearl/agent-runtime/registry');
      return listAgentModelCapabilities(signal);
    },
  ) {}

  capabilities(): Promise<{ providers: PluginModelCapability[] }> {
    this.controller.signal.throwIfAborted();
    if (this.cachedCapabilities) {
      if (this.cachedCapabilities.expires <= this.now())
        void this.refreshCapabilities().catch(() => {});
      return Promise.resolve(structuredClone(this.cachedCapabilities.value));
    }
    return this.refreshCapabilities().then(value => structuredClone(value));
  }

  list(provider: unknown = 'codex'): Promise<PluginModelList> {
    this.controller.signal.throwIfAborted();
    if (typeof provider !== 'string' || !PROVIDER_PATTERN.test(provider)) {
      throw new Error('Unsupported model provider');
    }
    const existing = this.cached.get(provider);
    if (existing) {
      if (existing.expires <= this.now()) void this.refresh(provider).catch(() => {});
      return Promise.resolve(structuredClone(existing.value));
    }
    return this.refresh(provider).then(value => structuredClone(value));
  }

  private refreshCapabilities(): Promise<{ providers: PluginModelCapability[] }> {
    this.pendingCapabilities ??= this.loadCapabilities()
      .catch(error => {
        if (this.cachedCapabilities) this.cachedCapabilities.expires = this.now() + 15000;
        throw error;
      })
      .finally(() => {
        this.pendingCapabilities = undefined;
      });
    return this.pendingCapabilities;
  }

  private async loadCapabilities(): Promise<{ providers: PluginModelCapability[] }> {
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(15000)]);
    const value = await this.discoverCapabilities(signal);
    signal.throwIfAborted();
    this.cachedCapabilities = { value, expires: this.now() + 30000 };
    return value;
  }

  private refresh(provider: string): Promise<PluginModelList> {
    let inflight = this.pending.get(provider);
    if (!inflight) {
      inflight = this.load(provider)
        .catch(error => {
          // A failed refresh keeps the last usable catalog and bounds repeat discovery.
          const existing = this.cached.get(provider);
          if (existing) existing.expires = this.now() + 30000;
          throw error;
        })
        .finally(() => {
          this.pending.delete(provider);
        });
      this.pending.set(provider, inflight);
    }
    return inflight;
  }

  private async load(provider: string): Promise<PluginModelList> {
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(15000)]);
    const value: PluginModelList = { provider, models: await this.discover(signal, provider) };
    signal.throwIfAborted();
    this.cached.set(provider, { value, expires: this.now() + 120000 });
    return value;
  }

  async close(): Promise<void> {
    this.controller.abort();
    await Promise.allSettled([
      ...[...this.pending.values()],
      ...(this.pendingCapabilities ? [this.pendingCapabilities] : []),
    ]);
    this.cached.clear();
    this.cachedCapabilities = undefined;
  }
}

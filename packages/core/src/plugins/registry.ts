import type {
  AidePlugin,
  AssistantPolicyGate,
  AssistantToolAdapter,
  CompletionProviderAdapter,
  ContextProviderAdapter,
  EventBusProviderAdapter,
  McpTransportAdapter,
  ModelConfig,
  ModelProviderAdapter,
} from "../types.js";

/**
 * Public Plugin Registry for AIDE.
 * All native lifecycle modules (discover, build, evaluate, harden, deploy, operate),
 * built-in evaluators, and connectors register through this exact API.
 */
export class PluginRegistry {
  private readonly plugins = new Map<string, AidePlugin>();

  register(plugin: AidePlugin): void {
    this.plugins.set(plugin.id, plugin);
  }

  unregister(pluginId: string): boolean {
    return this.plugins.delete(pluginId);
  }

  get(pluginId: string): AidePlugin | undefined {
    return this.plugins.get(pluginId);
  }

  list(): AidePlugin[] {
    return Array.from(this.plugins.values());
  }

  getEvaluator(type: string) {
    for (const plugin of this.plugins.values()) {
      if (plugin.evaluators && plugin.evaluators[type]) {
        return plugin.evaluators[type];
      }
    }
    return undefined;
  }

  getHookAction(type: string) {
    for (const plugin of this.plugins.values()) {
      if (plugin.hookActions && plugin.hookActions[type]) {
        return plugin.hookActions[type];
      }
    }
    return undefined;
  }

  getModelProvider(provider: ModelConfig["provider"]): ModelProviderAdapter | undefined {
    for (const plugin of this.plugins.values()) {
      if (!plugin.modelProviders) continue;
      for (const adapter of Object.values(plugin.modelProviders)) {
        if (adapter.supports(provider)) return adapter;
      }
    }
    return undefined;
  }

  listModelProviders(): ModelProviderAdapter[] {
    const out: ModelProviderAdapter[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.modelProviders) out.push(...Object.values(plugin.modelProviders));
    }
    return out;
  }

  getContextProvider(kind: string): ContextProviderAdapter | undefined {
    for (const plugin of this.plugins.values()) {
      if (plugin.contextProviders && plugin.contextProviders[kind]) {
        return plugin.contextProviders[kind];
      }
    }
    return undefined;
  }

  listContextProviders(): ContextProviderAdapter[] {
    const out: ContextProviderAdapter[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.contextProviders) out.push(...Object.values(plugin.contextProviders));
    }
    return out;
  }

  getAssistantTool(name: string): AssistantToolAdapter | undefined {
    for (const plugin of this.plugins.values()) {
      if (plugin.assistantTools && plugin.assistantTools[name]) {
        return plugin.assistantTools[name];
      }
    }
    return undefined;
  }

  listAssistantTools(): AssistantToolAdapter[] {
    const out: AssistantToolAdapter[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.assistantTools) out.push(...Object.values(plugin.assistantTools));
    }
    return out;
  }

  listPolicyGates(): AssistantPolicyGate[] {
    const out: AssistantPolicyGate[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.policyGates) out.push(...Object.values(plugin.policyGates));
    }
    return out;
  }

  getMcpTransport(transport: string): McpTransportAdapter | undefined {
    for (const plugin of this.plugins.values()) {
      if (plugin.mcpTransports && plugin.mcpTransports[transport]) {
        return plugin.mcpTransports[transport];
      }
    }
    return undefined;
  }

  listMcpTransports(): McpTransportAdapter[] {
    const out: McpTransportAdapter[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.mcpTransports) out.push(...Object.values(plugin.mcpTransports));
    }
    return out;
  }

  getCompletionProvider(id?: string): CompletionProviderAdapter | undefined {
    for (const plugin of this.plugins.values()) {
      if (!plugin.completionProviders) continue;
      if (id && plugin.completionProviders[id]) return plugin.completionProviders[id];
      if (!id) {
        const first = Object.values(plugin.completionProviders)[0];
        if (first) return first;
      }
    }
    return undefined;
  }

  listCompletionProviders(): CompletionProviderAdapter[] {
    const out: CompletionProviderAdapter[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.completionProviders) out.push(...Object.values(plugin.completionProviders));
    }
    return out;
  }

  getEventBusProvider(id?: string): EventBusProviderAdapter | undefined {
    for (const plugin of this.plugins.values()) {
      if (!plugin.eventBusProviders) continue;
      if (id && plugin.eventBusProviders[id]) return plugin.eventBusProviders[id];
      if (!id) {
        const first = Object.values(plugin.eventBusProviders)[0];
        if (first) return first;
      }
    }
    return undefined;
  }

  listEventBusProviders(): EventBusProviderAdapter[] {
    const out: EventBusProviderAdapter[] = [];
    for (const plugin of this.plugins.values()) {
      if (plugin.eventBusProviders) out.push(...Object.values(plugin.eventBusProviders));
    }
    return out;
  }
}

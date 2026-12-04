import type { AidePlugin } from "../types.js";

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
}

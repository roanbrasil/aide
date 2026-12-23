import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import YAML from "yaml";
import type { AidePlugin, LoadedAideProject } from "../types.js";
import type { PluginRegistry } from "./registry.js";

export interface LoadedProjectPluginsReport {
  loaded: Array<{ id: string; spec: string; version: string; evaluators: string[]; hookActions: string[] }>;
  errors: Array<{ spec: string; error: string }>;
}

function isValidPluginShape(candidate: unknown): candidate is AidePlugin {
  if (!candidate || typeof candidate !== "object") return false;
  const p = candidate as Record<string, unknown>;
  return typeof p.id === "string" && p.id.length > 0 && typeof p.name === "string" && typeof p.version === "string";
}

/**
 * Dynamically loads third-party plugins declared in `aide.yaml` under `plugins:`
 * from local relative paths (offline-safe) or installed package names, and registers
 * them into `registry`.
 */
export async function loadProjectPlugins(
  project: LoadedAideProject,
  registry: PluginRegistry,
  options: { strict?: boolean } = {}
): Promise<LoadedProjectPluginsReport> {
  const specs = project.manifest.plugins ?? [];
  const loaded: LoadedProjectPluginsReport["loaded"] = [];
  const errors: LoadedProjectPluginsReport["errors"] = [];

  for (const rawSpec of specs) {
    const spec = typeof rawSpec === "string" ? rawSpec.trim() : "";
    if (!spec) continue;
    try {
      const isLocal = spec.startsWith(".") || spec.startsWith("/") || /\.(?:mjs|js|cjs)$/i.test(spec);
      let modUrl: string;
      if (isLocal) {
        const abs = path.resolve(project.rootDir, spec);
        if (!fs.existsSync(abs)) {
          throw new Error(`Plugin file not found: ${abs}`);
        }
        modUrl = pathToFileURL(abs).href;
      } else {
        modUrl = spec;
      }
      const mod = (await import(modUrl)) as Record<string, unknown>;
      const candidate = mod.default ?? mod.plugin;
      if (!isValidPluginShape(candidate)) {
        throw new Error(`Module "${spec}" must export a valid AidePlugin (default or named "plugin" with id, name, version)`);
      }
      registry.register(candidate);
      loaded.push({
        id: candidate.id,
        spec,
        version: candidate.version,
        evaluators: Object.keys(candidate.evaluators ?? {}),
        hookActions: Object.keys(candidate.hookActions ?? {}),
      });
    } catch (err) {
      const message = (err as Error).message;
      errors.push({ spec, error: message });
      if (options.strict) {
        throw new Error(`Failed to load plugin "${spec}": ${message}`);
      }
    }
  }

  return { loaded, errors };
}

/**
 * Adds a plugin spec (local path or package name) to `aide.yaml` `plugins:`.
 */
export function addPluginToManifest(rootDir: string, spec: string): string[] {
  const cleanSpec = spec.trim();
  if (!cleanSpec) throw new Error("Plugin spec cannot be empty");
  const manifestPath = path.join(path.resolve(rootDir), "aide.yaml");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No aide.yaml found in ${rootDir}`);
  }
  const doc = YAML.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  const existing = Array.isArray(doc.plugins) ? doc.plugins.map(String) : [];
  if (!existing.includes(cleanSpec)) {
    existing.push(cleanSpec);
    doc.plugins = existing;
    fs.writeFileSync(manifestPath, YAML.stringify(doc), "utf8");
  }
  return existing;
}

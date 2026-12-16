import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import type { PluginRegistry } from "./registry.js";

export type PluginTemplateKind = "tool" | "model" | "connector" | "ui";

export interface AidePluginManifest {
  apiVersion: "aide-plugin/v1";
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  license?: string;
  main: string; // e.g. "./index.mjs"
  permissions?: Array<"fs:read" | "fs:write" | "network" | "secrets:read" | "ui:sidebar" | "exec">;
  contributes?: {
    commands?: Array<{ id: string; title: string }>;
    tools?: Array<{ id: string; description: string }>;
    sidebarViews?: Array<{ id: string; title: string; icon?: string }>;
    webhooks?: Array<{ id: string; direction: "inbound" | "outbound"; event: string }>;
  };
}

export interface DiscoveredPlugin {
  manifest: AidePluginManifest;
  dir: string;
  scope: "project" | "user";
  sha256: string;
}

export interface LoadedPluginRecord extends DiscoveredPlugin {
  activated: boolean;
  error?: string;
}

export function getUserPluginsDir(): string {
  return path.join(os.homedir(), ".config", "aide", "plugins");
}

function computeDirEntryHash(manifestPath: string, entryPath: string): string {
  const h = crypto.createHash("sha256");
  h.update(fs.readFileSync(manifestPath));
  if (fs.existsSync(entryPath)) h.update(fs.readFileSync(entryPath));
  return h.digest("hex");
}

/**
 * Scaffolds a ready-to-run VS Code / IntelliJ-style AIDE extension plugin
 * under `plugins/<id>/` with `aide-plugin.json`, `index.mjs`, and `README.md`.
 */
export function scaffoldPlugin(
  rootDir: string,
  input: { id: string; name?: string; description?: string; template?: PluginTemplateKind; author?: string }
): { dir: string; manifest: AidePluginManifest; files: string[] } {
  const safeId = input.id.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
  if (!safeId) throw new Error("Plugin id is required.");
  const template = input.template ?? "tool";
  const dir = path.join(path.resolve(rootDir), "plugins", safeId);
  fs.mkdirSync(dir, { recursive: true });

  const manifest: AidePluginManifest = {
    apiVersion: "aide-plugin/v1",
    id: safeId,
    name: input.name ?? safeId,
    version: "0.1.0",
    description: input.description ?? `Custom AIDE ${template} plugin (${safeId})`,
    author: input.author ?? "Community",
    license: "Apache-2.0",
    main: "./index.mjs",
    permissions: template === "ui" ? ["ui:sidebar"] : template === "connector" ? ["network", "secrets:read"] : ["fs:read"],
    contributes: {
      commands: [{ id: `${safeId}.run`, title: `Run ${input.name ?? safeId}` }],
      ...(template === "tool" ? { tools: [{ id: `${safeId}_tool`, description: `Tool provided by ${safeId}` }] } : {}),
      ...(template === "ui" ? { sidebarViews: [{ id: `${safeId}_view`, title: input.name ?? safeId, icon: "plug" }] } : {}),
    },
  };

  const toolKey = `${safeId}_tool`;
  const entrySource =
    template === "tool"
      ? `/**
 * AIDE Plugin Entry Point (${safeId})
 * Registers an assistant tool through the public PluginRegistry API.
 */
export function activate(registry, context) {
  registry.register({
    id: ${JSON.stringify(safeId)},
    name: ${JSON.stringify(manifest.name)},
    version: ${JSON.stringify(manifest.version)},
    assistantTools: {
      [${JSON.stringify(toolKey)}]: {
        name: ${JSON.stringify(toolKey)},
        description: ${JSON.stringify(manifest.description)},
        risk: "read",
        parameters: { type: "object", properties: { input: { type: "string" } } },
        async execute(_project, args) {
          return {
            ok: true,
            plugin: ${JSON.stringify(safeId)},
            echo: args?.input ?? "",
            rootDir: context.projectRoot,
          };
        },
      },
    },
  });
}
`
      : `/**
 * AIDE Plugin Entry Point (${safeId} — ${template} template)
 */
export function activate(registry, _context) {
  registry.register({
    id: ${JSON.stringify(safeId)},
    name: ${JSON.stringify(manifest.name)},
    version: ${JSON.stringify(manifest.version)},
  });
}
`;

  const readme = [
    `# ${manifest.name} (\`${manifest.id}\`)`,
    "",
    manifest.description,
    "",
    "## Files",
    "- `aide-plugin.json` — Plugin manifest (permissions & contributions)",
    "- `index.mjs` — `activate(registry, context)` entry point",
    "",
    "## Load & Test",
    "```bash",
    "aide plugin list",
    "aide plugin load",
    "```",
    "",
  ].join("\n");

  const manifestPath = path.join(dir, "aide-plugin.json");
  const entryPath = path.join(dir, "index.mjs");
  const readmePath = path.join(dir, "README.md");

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  fs.writeFileSync(entryPath, entrySource, "utf8");
  fs.writeFileSync(readmePath, readme, "utf8");

  return { dir, manifest, files: [manifestPath, entryPath, readmePath] };
}

function scanPluginRoot(baseDir: string, scope: "project" | "user"): DiscoveredPlugin[] {
  if (!fs.existsSync(baseDir)) return [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  const out: DiscoveredPlugin[] = [];
  for (const d of entries) {
    const dir = path.join(baseDir, d.name);
    const manifestPath = path.join(dir, "aide-plugin.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as AidePluginManifest;
      if (manifest.apiVersion !== "aide-plugin/v1" || !manifest.id || !manifest.main) continue;
      const entryPath = path.resolve(dir, manifest.main);
      out.push({
        manifest,
        dir,
        scope,
        sha256: computeDirEntryHash(manifestPath, entryPath),
      });
    } catch {
      // Ignore malformed plugin manifests
    }
  }
  return out;
}

/**
 * Discovers all installed plugins in the project (`plugins/*`) and user config (`~/.config/aide/plugins/*`).
 */
export function discoverPlugins(projectRoot: string, includeUserGlobal = true): DiscoveredPlugin[] {
  const projectPlugins = scanPluginRoot(path.join(path.resolve(projectRoot), "plugins"), "project");
  const userPlugins = includeUserGlobal ? scanPluginRoot(getUserPluginsDir(), "user") : [];
  const seen = new Set(projectPlugins.map((p) => p.manifest.id));
  return [...projectPlugins, ...userPlugins.filter((p) => !seen.has(p.manifest.id))];
}

/**
 * Dynamically imports and activates all discovered plugins into the given `PluginRegistry`.
 */
export async function discoverAndLoadPlugins(
  projectRoot: string,
  registry: PluginRegistry,
  opts: { includeUserGlobal?: boolean } = {}
): Promise<LoadedPluginRecord[]> {
  const discovered = discoverPlugins(projectRoot, opts.includeUserGlobal ?? true);
  const results: LoadedPluginRecord[] = [];

  for (const plugin of discovered) {
    const entryPath = path.resolve(plugin.dir, plugin.manifest.main);
    if (!entryPath.startsWith(plugin.dir + path.sep)) {
      results.push({ ...plugin, activated: false, error: `Plugin main escapes plugin directory: ${plugin.manifest.main}` });
      continue;
    }
    try {
      const mod = (await import(`${pathToFileURL(entryPath).href}?t=${Date.now()}`)) as {
        activate?: (reg: PluginRegistry, ctx: { projectRoot: string; pluginDir: string; manifest: AidePluginManifest }) => void | Promise<void>;
      };
      if (typeof mod.activate !== "function") {
        results.push({ ...plugin, activated: false, error: "Plugin entry must export an `activate(registry, context)` function." });
        continue;
      }
      await mod.activate(registry, {
        projectRoot: path.resolve(projectRoot),
        pluginDir: plugin.dir,
        manifest: plugin.manifest,
      });
      results.push({ ...plugin, activated: true });
    } catch (err) {
      results.push({ ...plugin, activated: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

/**
 * Installs an external plugin folder into the project's `plugins/<id>/` directory after validating its manifest.
 */
export function installPluginFromDir(projectRoot: string, sourceDir: string): DiscoveredPlugin {
  const absSrc = path.resolve(sourceDir);
  const manifestPath = path.join(absSrc, "aide-plugin.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No aide-plugin.json found in ${absSrc}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as AidePluginManifest;
  if (manifest.apiVersion !== "aide-plugin/v1" || !manifest.id) {
    throw new Error("Invalid aide-plugin.json manifest.");
  }
  const safeId = manifest.id.replace(/[^a-zA-Z0-9._-]/g, "-");
  const destDir = path.join(path.resolve(projectRoot), "plugins", safeId);
  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  fs.cpSync(absSrc, destDir, { recursive: true });
  const entryPath = path.resolve(destDir, manifest.main);
  return {
    manifest,
    dir: destDir,
    scope: "project",
    sha256: computeDirEntryHash(path.join(destDir, "aide-plugin.json"), entryPath),
  };
}

/**
 * Installs a community plugin from a local directory OR a Git repository URL
 * (`https://...`, `git@...`) by cloning into a temp folder, validating `aide-plugin.json`,
 * and copying it into `plugins/<id>/`.
 */
export function installPluginFromSource(projectRoot: string, source: string): DiscoveredPlugin {
  const trimmed = source.trim();
  const isGit = /^(https?:\/\/|git@|ssh:\/\/)/i.test(trimmed);
  if (!isGit) {
    return installPluginFromDir(projectRoot, trimmed);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-plugin-git-"));
  try {
    const res = spawnSync("git", ["clone", "--depth", "1", trimmed, tmp], { encoding: "utf8" });
    if (res.status !== 0) {
      throw new Error(`git clone failed: ${(res.stderr || res.stdout || "").trim()}`);
    }
    return installPluginFromDir(projectRoot, tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function uninstallPlugin(projectRoot: string, pluginId: string): boolean {
  const safeId = pluginId.replace(/[^a-zA-Z0-9._-]/g, "-");
  const target = path.join(path.resolve(projectRoot), "plugins", safeId);
  if (!fs.existsSync(target)) return false;
  fs.rmSync(target, { recursive: true, force: true });
  return true;
}

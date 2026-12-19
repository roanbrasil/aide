import { execFileSync } from "node:child_process";
import type { AidePlugin } from "../types.js";
import { graphifyEnabled, graphifyPlugin, locateGraphifyGraph } from "./graphify.js";
import { SCANNER_INSTALL_HINTS, scannerBinary, scannerPlugins, type ScannerId } from "./security-scanners.js";
import { vectorStorePlugins } from "./vector-stores.js";
import { isEnabled } from "./plugin-output.js";

/** Plugins of the developer pack that the current environment enables. */
export function pluginPackPlugins(env: NodeJS.ProcessEnv = process.env): AidePlugin[] {
  return [
    ...(graphifyEnabled(env) ? [graphifyPlugin(env)] : []),
    ...scannerPlugins(env),
    ...vectorStorePlugins(env),
  ];
}

export interface PluginPackStatusRow {
  id: string;
  name: string;
  enabled: boolean;
  enableWith: string;
  tools: string[];
  ready: boolean;
  detail: string;
}

function binaryVersion(bin: string): string | undefined {
  try {
    const out = execFileSync(bin, ["--version"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
    return out.trim().split("\n")[0].slice(0, 120) || "installed";
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    return "installed";
  }
}

/**
 * Reports, for every plugin in the pack, whether it is enabled and whether its prerequisite
 * (graph file, scanner binary, service URL) is in place. Makes no network request.
 */
export function pluginPackStatus(projectRoot: string, env: NodeJS.ProcessEnv = process.env): PluginPackStatusRow[] {
  const rows: PluginPackStatusRow[] = [];

  const gEnabled = graphifyEnabled(env);
  let graph: string | undefined;
  try { graph = locateGraphifyGraph(projectRoot, env); } catch { graph = undefined; }
  rows.push({
    id: "graphify",
    name: "Graphify Knowledge Graph",
    enabled: gEnabled,
    enableWith: "AIDE_GRAPHIFY=1 (or AIDE_GRAPHIFY_GRAPH=<path to graph.json>)",
    tools: ["graphify_status", "graphify_query", "graphify_neighbors", "graphify_path", "graphify_impact", "graphify_report"],
    ready: Boolean(graph),
    detail: graph ? `graph: ${graph}` : "no graph yet: pip install graphifyy && graphify install, then run /graphify . in your coding agent",
  });

  const scannerTools: Record<ScannerId, string> = { gitleaks: "gitleaks_scan", semgrep: "semgrep_scan", trivy: "trivy_scan" };
  for (const id of Object.keys(scannerTools) as ScannerId[]) {
    const enabled = isEnabled(env[`AIDE_${id.toUpperCase()}`]);
    const bin = scannerBinary(id, env);
    const version = binaryVersion(bin);
    rows.push({
      id,
      name: id[0].toUpperCase() + id.slice(1),
      enabled,
      enableWith: `AIDE_${id.toUpperCase()}=1 (optional AIDE_${id.toUpperCase()}_BIN)`,
      tools: [scannerTools[id]],
      ready: Boolean(version),
      detail: version ? `${bin}: ${version}` : SCANNER_INSTALL_HINTS[id],
    });
  }

  for (const [id, name, tools, extra] of [
    ["qdrant", "Qdrant Vector Store", ["qdrant_collections", "qdrant_collection_info"], "optional AIDE_QDRANT_TOKEN"],
    ["chroma", "Chroma Vector Store", ["chroma_collections"], "optional AIDE_CHROMA_TOKEN, AIDE_CHROMA_TENANT, AIDE_CHROMA_DATABASE"],
  ] as const) {
    const url = env[`AIDE_${id.toUpperCase()}_URL`]?.trim();
    rows.push({
      id,
      name,
      enabled: Boolean(url),
      enableWith: `AIDE_${id.toUpperCase()}_URL=<origin> (${extra})`,
      tools: [...tools],
      ready: Boolean(url),
      detail: url ? `origin: ${url}` : "not configured",
    });
  }
  return rows;
}

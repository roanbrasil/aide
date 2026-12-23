import fs from "node:fs";
import path from "node:path";
import type { AidePlugin, AssistantToolAdapter, LoadedAideProject } from "../types.js";
import { boundedInt, isEnabled, resolveInside, wrapPluginOutput } from "./plugin-output.js";

/**
 * Graphify plugin: read-only access to the knowledge graph that
 * Graphify (https://github.com/safishamsi/graphify) writes to `graphify-out/graph.json`.
 *
 * The plugin never builds the graph and never runs Graphify. Building happens in the
 * user's coding agent (`/graphify .`) or through Graphify's own git hook. AIDE only reads
 * the NetworkX node-link JSON, so no Python, network or model call is needed.
 */

export const GRAPHIFY_DEFAULT_LOCATIONS = ["graphify-out/graph.json", ".graphify/graph.json"];
const MAX_GRAPH_BYTES = 64 * 1024 * 1024;

export interface GraphifyNode {
  id: string;
  label?: string;
  file_type?: string;
  source_file?: string;
  source_location?: string;
  community?: number | string | null;
  [key: string]: unknown;
}

export interface GraphifyLink {
  source: string;
  target: string;
  relation?: string;
  confidence?: string;
  confidence_score?: number;
}

export interface GraphifyGraph {
  file: string;
  directed: boolean;
  nodes: Map<string, GraphifyNode>;
  links: GraphifyLink[];
  out: Map<string, GraphifyLink[]>;
  in: Map<string, GraphifyLink[]>;
}

const cache = new Map<string, { mtimeMs: number; size: number; graph: GraphifyGraph }>();

function projectRoot(project: LoadedAideProject | undefined): string {
  const root = (project as { rootDir?: string } | undefined)?.rootDir;
  return typeof root === "string" && root ? root : process.cwd();
}

/** Finds the graph file for a project, honouring AIDE_GRAPHIFY_GRAPH when set. */
export function locateGraphifyGraph(root: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const configured = env.AIDE_GRAPHIFY_GRAPH?.trim();
  if (configured && !isEnabled(configured)) {
    const candidate = path.isAbsolute(configured) ? configured : resolveInside(root, configured);
    return fs.existsSync(candidate) ? candidate : undefined;
  }
  for (const rel of GRAPHIFY_DEFAULT_LOCATIONS) {
    const candidate = path.join(root, rel);
    if (fs.existsSync(candidate)) return resolveInside(root, rel);
  }
  return undefined;
}

function endpointId(value: unknown): string {
  if (value && typeof value === "object" && "id" in (value as Record<string, unknown>)) {
    return String((value as Record<string, unknown>).id);
  }
  return String(value);
}

/** Parses Graphify's node-link JSON (NetworkX `node_link_data(G, edges="links")`). */
export function parseGraphifyGraph(raw: string, file = "graph.json"): GraphifyGraph {
  const data = JSON.parse(raw) as { directed?: boolean; nodes?: unknown[]; links?: unknown[]; edges?: unknown[] };
  if (!data || !Array.isArray(data.nodes)) throw new Error("Not a Graphify graph: missing nodes array");
  const nodes = new Map<string, GraphifyNode>();
  for (const n of data.nodes) {
    if (!n || typeof n !== "object") continue;
    const node = n as GraphifyNode;
    if (node.id === undefined || node.id === null) continue;
    nodes.set(String(node.id), { ...node, id: String(node.id) });
  }
  const links: GraphifyLink[] = [];
  const out = new Map<string, GraphifyLink[]>();
  const inc = new Map<string, GraphifyLink[]>();
  for (const l of data.links ?? data.edges ?? []) {
    if (!l || typeof l !== "object") continue;
    const rec = l as Record<string, unknown>;
    const link: GraphifyLink = {
      source: endpointId(rec.source),
      target: endpointId(rec.target),
      relation: typeof rec.relation === "string" ? rec.relation : undefined,
      confidence: typeof rec.confidence === "string" ? rec.confidence : undefined,
      confidence_score: typeof rec.confidence_score === "number" ? rec.confidence_score : undefined,
    };
    if (!nodes.has(link.source) || !nodes.has(link.target)) continue;
    links.push(link);
    (out.get(link.source) ?? out.set(link.source, []).get(link.source)!).push(link);
    (inc.get(link.target) ?? inc.set(link.target, []).get(link.target)!).push(link);
  }
  return { file, directed: data.directed === true, nodes, links, out, in: inc };
}

export function loadGraphifyGraph(file: string): GraphifyGraph {
  const stat = fs.statSync(file);
  if (stat.size > MAX_GRAPH_BYTES) {
    throw new Error(`Graph file is ${Math.round(stat.size / 1048576)} MiB; the limit is 64 MiB`);
  }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.graph;
  const graph = parseGraphifyGraph(fs.readFileSync(file, "utf8"), file);
  cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, graph });
  return graph;
}

function requireGraph(project: LoadedAideProject | undefined, env: NodeJS.ProcessEnv): GraphifyGraph {
  const file = locateGraphifyGraph(projectRoot(project), env);
  if (!file) {
    throw new Error(
      "No Graphify graph found. Build one with `/graphify .` in your coding agent " +
        "(pip install graphifyy && graphify install), then retry. Looked for " +
        GRAPHIFY_DEFAULT_LOCATIONS.join(" and ") + " or AIDE_GRAPHIFY_GRAPH."
    );
  }
  return loadGraphifyGraph(file);
}

function label(n: GraphifyNode): string {
  return typeof n.label === "string" && n.label ? n.label : n.id;
}

function degree(g: GraphifyGraph, id: string): number {
  return (g.out.get(id)?.length ?? 0) + (g.in.get(id)?.length ?? 0);
}

function describe(g: GraphifyGraph, n: GraphifyNode) {
  return {
    id: n.id,
    label: label(n),
    type: n.file_type,
    file: n.source_file,
    location: n.source_location,
    community: n.community ?? undefined,
    degree: degree(g, n.id),
  };
}

/** Same scoring idea as Graphify's MCP server: label hits weigh 1, source-file hits 0.5. */
export function searchGraph(g: GraphifyGraph, query: string, limit: number) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const scored: Array<[number, GraphifyNode]> = [];
  for (const n of g.nodes.values()) {
    const l = label(n).toLowerCase();
    const src = String(n.source_file ?? "").toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (l.includes(t)) score += 1;
      if (src.includes(t)) score += 0.5;
    }
    if (l === query.toLowerCase() || n.id.toLowerCase() === query.toLowerCase()) score += 2;
    if (score > 0) scored.push([score, n]);
  }
  scored.sort((a, b) => b[0] - a[0] || degree(g, b[1].id) - degree(g, a[1].id));
  return scored.slice(0, limit).map(([score, n]) => ({ score, ...describe(g, n) }));
}

/** Resolves a node by exact id, exact label, then unique substring match. */
export function findNode(g: GraphifyGraph, term: unknown): { node?: GraphifyNode; candidates: GraphifyNode[] } {
  if (typeof term !== "string" || !term.trim() || term.length > 300) {
    throw new Error("node must be a non-empty string of at most 300 characters");
  }
  const t = term.trim();
  const byId = g.nodes.get(t);
  if (byId) return { node: byId, candidates: [] };
  const lower = t.toLowerCase();
  const exact = [...g.nodes.values()].filter((n) => label(n).toLowerCase() === lower);
  if (exact.length === 1) return { node: exact[0], candidates: [] };
  if (exact.length > 1) return { candidates: exact.slice(0, 10) };
  const partial = [...g.nodes.values()].filter((n) => label(n).toLowerCase().includes(lower));
  if (partial.length === 1) return { node: partial[0], candidates: [] };
  partial.sort((a, b) => degree(g, b.id) - degree(g, a.id));
  return { candidates: partial.slice(0, 10) };
}

function ambiguity(g: GraphifyGraph, term: string, candidates: GraphifyNode[]) {
  return {
    found: false,
    message: candidates.length
      ? `"${term}" matches several nodes; call again with one of these ids.`
      : `No node matches "${term}". Try graphify_query first.`,
    candidates: candidates.map((n) => describe(g, n)),
  };
}

function neighbours(g: GraphifyGraph, id: string, direction: "in" | "out" | "both") {
  const res: Array<{ id: string; relation?: string; confidence?: string; direction: "in" | "out" }> = [];
  if (direction !== "in") for (const l of g.out.get(id) ?? []) res.push({ id: l.target, relation: l.relation, confidence: l.confidence, direction: "out" });
  if (direction !== "out") for (const l of g.in.get(id) ?? []) res.push({ id: l.source, relation: l.relation, confidence: l.confidence, direction: "in" });
  return res;
}

/** Shortest path ignoring edge direction (Graphify graphs are usually undirected). */
export function shortestPath(g: GraphifyGraph, from: string, to: string, maxDepth: number): string[] | undefined {
  if (from === to) return [from];
  const prev = new Map<string, string>([[from, from]]);
  let frontier = [from];
  for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
    const next: string[] = [];
    for (const cur of frontier) {
      for (const nb of neighbours(g, cur, "both")) {
        if (prev.has(nb.id)) continue;
        prev.set(nb.id, cur);
        if (nb.id === to) {
          const pathIds = [to];
          let p = cur;
          while (p !== from) { pathIds.push(p); p = prev.get(p)!; }
          pathIds.push(from);
          return pathIds.reverse();
        }
        next.push(nb.id);
      }
    }
    frontier = next;
  }
  return undefined;
}

function edgeBetween(g: GraphifyGraph, a: string, b: string): GraphifyLink | undefined {
  return (g.out.get(a) ?? []).find((l) => l.target === b) ?? (g.out.get(b) ?? []).find((l) => l.target === a);
}

/**
 * Nodes that depend on `id`, up to `depth` hops. In a directed graph this follows incoming
 * edges; in an undirected graph every neighbour counts, which over-approximates impact.
 */
export function impactOf(g: GraphifyGraph, id: string, depth: number) {
  const seen = new Map<string, number>([[id, 0]]);
  let frontier = [id];
  for (let d = 1; d <= depth && frontier.length; d++) {
    const next: string[] = [];
    for (const cur of frontier) {
      for (const nb of neighbours(g, cur, g.directed ? "in" : "both")) {
        if (seen.has(nb.id)) continue;
        seen.set(nb.id, d);
        next.push(nb.id);
      }
    }
    frontier = next;
  }
  seen.delete(id);
  const files = new Map<string, number>();
  for (const nid of seen.keys()) {
    const f = String(g.nodes.get(nid)?.source_file ?? "(no file)");
    files.set(f, (files.get(f) ?? 0) + 1);
  }
  return { seen, files };
}

function stringArg(args: Record<string, unknown>, key: string, max = 300): string {
  const v = args[key];
  if (typeof v !== "string" || !v.trim() || v.length > max) {
    throw new Error(`${key} must be a non-empty string of at most ${max} characters`);
  }
  return v.trim();
}

export function graphifyPlugin(env: NodeJS.ProcessEnv = process.env): AidePlugin {
  const P = "graphify";
  const tools: AssistantToolAdapter[] = [
    {
      name: "graphify_status",
      category: "read",
      description: "Show whether a Graphify knowledge graph exists for this project and its size (nodes, edges, communities, age).",
      parameters: { type: "object", additionalProperties: false, properties: {} },
      execute(project) {
        const root = projectRoot(project);
        const file = locateGraphifyGraph(root, env);
        if (!file) {
          return wrapPluginOutput(P, "graphify_status", {
            ready: false,
            lookedFor: GRAPHIFY_DEFAULT_LOCATIONS,
            howToBuild: [
              "pip install graphifyy && graphify install",
              "In Claude Code or another supported agent, run: /graphify .",
              "Optional: graphify hook install (rebuilds the code graph after each commit)",
            ],
          });
        }
        const g = loadGraphifyGraph(file);
        const communities = new Set([...g.nodes.values()].map((n) => n.community).filter((c) => c !== undefined && c !== null));
        const types: Record<string, number> = {};
        for (const n of g.nodes.values()) types[String(n.file_type ?? "unknown")] = (types[String(n.file_type ?? "unknown")] ?? 0) + 1;
        const report = path.join(path.dirname(file), "GRAPH_REPORT.md");
        // `file` is a real path (symlinks resolved), so relate it to the real root: on macOS the
        // temp directory /var is a link to /private/var and a plain relative() climbs out of it.
        const realRoot = fs.realpathSync(root);
        return wrapPluginOutput(P, "graphify_status", {
          ready: true,
          graph: path.relative(realRoot, file) || file,
          nodes: g.nodes.size,
          edges: g.links.length,
          directed: g.directed,
          communities: communities.size,
          nodeTypes: types,
          updatedAt: fs.statSync(file).mtime.toISOString(),
          report: fs.existsSync(report) ? path.relative(realRoot, report) : null,
        });
      },
    },
    {
      name: "graphify_query",
      category: "read",
      description: "Search the Graphify knowledge graph for functions, classes, files or concepts matching keywords. Use before grepping the codebase.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", maxLength: 300, description: "Keywords, e.g. 'auth token refresh'" },
          limit: { type: "integer", minimum: 1, maximum: 25 },
        },
        required: ["query"],
      },
      execute(project, args) {
        const g = requireGraph(project, env);
        const query = stringArg(args, "query");
        return wrapPluginOutput(P, "graphify_query", { query, results: searchGraph(g, query, boundedInt(args.limit, 10, 1, 25)) });
      },
    },
    {
      name: "graphify_neighbors",
      category: "read",
      description: "List what a node uses and what uses it (direct edges with relation and confidence) in the Graphify graph.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          node: { type: "string", maxLength: 300, description: "Node id or label" },
          direction: { type: "string", enum: ["in", "out", "both"] },
          relation: { type: "string", maxLength: 80, description: "Only edges with this relation, e.g. calls" },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["node"],
      },
      execute(project, args) {
        const g = requireGraph(project, env);
        const term = stringArg(args, "node");
        const { node, candidates } = findNode(g, term);
        if (!node) return wrapPluginOutput(P, "graphify_neighbors", ambiguity(g, term, candidates));
        const direction = args.direction === "in" || args.direction === "out" ? args.direction : "both";
        const relation = typeof args.relation === "string" && args.relation ? args.relation.toLowerCase() : undefined;
        const limit = boundedInt(args.limit, 40, 1, 100);
        const all = neighbours(g, node.id, direction).filter((e) => !relation || (e.relation ?? "").toLowerCase() === relation);
        return wrapPluginOutput(P, "graphify_neighbors", {
          node: describe(g, node),
          total: all.length,
          edges: all.slice(0, limit).map((e) => ({ ...e, node: describe(g, g.nodes.get(e.id)!) })),
        });
      },
    },
    {
      name: "graphify_path",
      category: "read",
      description: "Find the shortest connection between two nodes in the Graphify graph, with the relation on each hop.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          source: { type: "string", maxLength: 300 },
          target: { type: "string", maxLength: 300 },
          maxDepth: { type: "integer", minimum: 1, maximum: 8 },
        },
        required: ["source", "target"],
      },
      execute(project, args) {
        const g = requireGraph(project, env);
        const s = findNode(g, stringArg(args, "source"));
        if (!s.node) return wrapPluginOutput(P, "graphify_path", ambiguity(g, String(args.source), s.candidates));
        const t = findNode(g, stringArg(args, "target"));
        if (!t.node) return wrapPluginOutput(P, "graphify_path", ambiguity(g, String(args.target), t.candidates));
        const ids = shortestPath(g, s.node.id, t.node.id, boundedInt(args.maxDepth, 6, 1, 8));
        if (!ids) {
          return wrapPluginOutput(P, "graphify_path", { found: false, message: "No path within the depth limit." });
        }
        const hops = ids.slice(1).map((id, i) => {
          const e = edgeBetween(g, ids[i], id);
          return { from: label(g.nodes.get(ids[i])!), relation: e?.relation, confidence: e?.confidence, to: label(g.nodes.get(id)!) };
        });
        return wrapPluginOutput(P, "graphify_path", { found: true, length: hops.length, nodes: ids.map((id) => describe(g, g.nodes.get(id)!)), hops });
      },
    },
    {
      name: "graphify_impact",
      category: "read",
      description: "Estimate what is affected if a node changes: dependants up to N hops, grouped by file. Undirected graphs over-approximate.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          node: { type: "string", maxLength: 300 },
          depth: { type: "integer", minimum: 1, maximum: 4 },
        },
        required: ["node"],
      },
      execute(project, args) {
        const g = requireGraph(project, env);
        const term = stringArg(args, "node");
        const { node, candidates } = findNode(g, term);
        if (!node) return wrapPluginOutput(P, "graphify_impact", ambiguity(g, term, candidates));
        const depth = boundedInt(args.depth, 2, 1, 4);
        const { seen, files } = impactOf(g, node.id, depth);
        const byDistance = [...seen.entries()].sort((a, b) => a[1] - b[1] || degree(g, b[0]) - degree(g, a[0]));
        return wrapPluginOutput(P, "graphify_impact", {
          node: describe(g, node),
          depth,
          mode: g.directed ? "incoming edges" : "all neighbours (undirected graph, over-approximation)",
          affectedNodes: seen.size,
          affectedFiles: [...files.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([file, count]) => ({ file, nodes: count })),
          nearest: byDistance.slice(0, 30).map(([id, distance]) => ({ distance, ...describe(g, g.nodes.get(id)!) })),
        });
      },
    },
    {
      name: "graphify_report",
      category: "read",
      description: "Read Graphify's GRAPH_REPORT.md (god nodes, communities, surprising connections, suggested questions).",
      parameters: { type: "object", additionalProperties: false, properties: {} },
      execute(project) {
        const root = projectRoot(project);
        const file = locateGraphifyGraph(root, env);
        const report = file ? path.join(path.dirname(file), "GRAPH_REPORT.md") : undefined;
        if (!report || !fs.existsSync(report)) {
          return wrapPluginOutput(P, "graphify_report", { found: false, message: "GRAPH_REPORT.md not found next to graph.json." });
        }
        return wrapPluginOutput(P, "graphify_report", fs.readFileSync(report, "utf8").slice(0, 10_000));
      },
    },
  ];
  return {
    id: "@aide-ide/plugin-graphify-explorer",
    name: "Graphify Knowledge Graph",
    version: "0.1.0",
    description: "Read-only queries over the Graphify code and document knowledge graph.",
    lifecyclePhase: "build",
    assistantTools: Object.fromEntries(tools.map((t) => [t.name, t])),
  };
}

/** Enabled with AIDE_GRAPHIFY=1 or by pointing AIDE_GRAPHIFY_GRAPH at a graph file. */
export function graphifyEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isEnabled(env.AIDE_GRAPHIFY) || Boolean(env.AIDE_GRAPHIFY_GRAPH?.trim());
}

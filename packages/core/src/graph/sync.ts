import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, AgentGraph, AgentGraphEdge, AgentGraphNode, AgentNodeKind } from "../types.js";

const VALID_KINDS = new Set<AgentNodeKind>([
  "model",
  "tool",
  "router",
  "memory",
  "human_in_loop",
  "loop",
  "parallel",
  "condition",
  "subagent",
  "harness",
  "planner",
  "supervisor",
  "retriever",
  "schema",
  "transform",
  "guardrail",
  "judge",
  "pii_redact",
]);

function parseAttrMap(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  const attrRegex = /(\w+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(-?\d+(?:\.\d+)?))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(raw)) !== null) {
    const quoted = match[2] ?? match[3];
    result[match[1]] = quoted !== undefined ? quoted.replace(/\\(["'\\])/g, "$1") : match[4] ?? "";
  }
  return result;
}

/** Parses `key: value` pairs of a TypeScript object literal without touching colons inside strings. */
function parseObjectAttrMap(raw: string): Record<string, string> {
  return parseAttrMap(raw.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|:/g, (_m, str) => str ?? "="));
}

function quote(value: string): string {
  return JSON.stringify(value);
}

/**
 * Parses an agent source file (Python or TypeScript) into a canonical AgentGraph.
 * Recognizes:
 * - Python: @aide.node(id="...", kind="...", label="...", x=..., y=...) followed by def handler(...)
 *           agent.connect("from", "to", condition="...")
 * - TypeScript: aide.node({ id: "...", kind: "...", label: "...", x: ..., y: ... }, function handler(...) { ... })
 *               agent.connect("from", "to", "...")
 */
export function parseAgentGraphFromSource(
  agent: AgentConfig,
  source: string
): AgentGraph {
  const lines = source.split(/\r?\n/);
  const nodes: AgentGraphNode[] = [];
  const edges: AgentGraphEdge[] = [];

  if (agent.runtime === "python") {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const decMatch = line.match(/@aide\.node\((.*)\)/);
      if (decMatch) {
        const attrs = parseAttrMap(decMatch[1]);
        let handler = attrs.id || `node_${nodes.length + 1}`;
        let defLine = i + 1;
        for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
          const defMatch = lines[j].match(/^\s*(?:async\s+)?def\s+(\w+)\s*\(/);
          if (defMatch) {
            handler = defMatch[1];
            defLine = j + 1;
            break;
          }
        }
        const kind = VALID_KINDS.has(attrs.kind as AgentNodeKind)
          ? (attrs.kind as AgentNodeKind)
          : "model";
        nodes.push({
          id: attrs.id || handler,
          label: attrs.label || handler,
          kind,
          handler,
          description: attrs.description,
          model: attrs.model,
          tool: attrs.tool,
          line: defLine,
          position: {
            x: attrs.x ? Number(attrs.x) : 80 + nodes.length * 240,
            y: attrs.y ? Number(attrs.y) : 120,
          },
        });
      }

      const edgeMatch = line.match(
        /agent\.connect\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["'](?:\s*,\s*(?:condition\s*=\s*)?["']([^"']+)["'])?\s*\)/
      );
      if (edgeMatch) {
        edges.push({
          from: edgeMatch[1],
          to: edgeMatch[2],
          condition: edgeMatch[3],
        });
      }
    }
  } else {
    // TypeScript parser
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const nodeMatch = line.match(/aide\.node\(\s*\{([^}]+)\}/);
      if (nodeMatch) {
        const attrs = parseObjectAttrMap(nodeMatch[1]);
        const kind = VALID_KINDS.has(attrs.kind as AgentNodeKind)
          ? (attrs.kind as AgentNodeKind)
          : "model";
        const handler = attrs.handler || attrs.id || `node_${nodes.length + 1}`;
        nodes.push({
          id: attrs.id || handler,
          label: attrs.label || handler,
          kind,
          handler,
          description: attrs.description,
          model: attrs.model,
          tool: attrs.tool,
          line: i + 1,
          position: {
            x: attrs.x ? Number(attrs.x) : 80 + nodes.length * 240,
            y: attrs.y ? Number(attrs.y) : 120,
          },
        });
      }
      const edgeMatch = line.match(
        /agent\.connect\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?\s*\)/
      );
      if (edgeMatch) {
        edges.push({
          from: edgeMatch[1],
          to: edgeMatch[2],
          condition: edgeMatch[3],
        });
      }
    }
  }

  return {
    agentId: agent.id,
    entryFile: agent.entry,
    runtime: agent.runtime,
    nodes,
    edges,
  };
}

export function loadAgentGraph(rootDir: string, agent: AgentConfig): AgentGraph {
  const absPath = path.resolve(rootDir, agent.entry);
  if (!fs.existsSync(absPath)) {
    return {
      agentId: agent.id,
      entryFile: agent.entry,
      runtime: agent.runtime,
      nodes: [],
      edges: [],
    };
  }
  const source = fs.readFileSync(absPath, "utf8");
  return parseAgentGraphFromSource(agent, source);
}

/**
 * Losslessly syncs canvas changes (node additions, label/kind/position edits, edge updates)
 * back into the Python or TypeScript source file while preserving all user implementation code.
 */
export function syncAgentGraphToSource(
  graph: AgentGraph,
  existingSource: string
): string {
  if (graph.runtime === "python") {
    return syncPythonGraph(graph, existingSource);
  }
  return syncTypeScriptGraph(graph, existingSource);
}

function nodeAttrs(node: AgentGraphNode, previous: Record<string, string> = {}): Array<[string, string | number]> {
  // Start from what was already in the source so unknown arguments survive the round trip.
  const attrs: Record<string, string | number | undefined> = {
    ...previous,
    id: node.id,
    kind: node.kind,
    label: node.label,
    tool: node.tool,
    model: node.model,
    description: node.description,
    x: Math.round(node.position.x),
    y: Math.round(node.position.y),
  };
  return Object.entries(attrs).filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== "");
}

const STRING_ATTRS = new Set(["id", "kind", "label", "tool", "model", "description"]);

function formatValue(key: string, value: string | number): string {
  if (key === "x" || key === "y") return String(Number(value));
  if (!STRING_ATTRS.has(key) && /^-?\d+(?:\.\d+)?$/.test(String(value))) return String(value);
  return quote(String(value));
}

function buildPythonDecorator(node: AgentGraphNode, previous?: Record<string, string>): string {
  const parts = nodeAttrs(node, previous).map(([k, v]) => `${k}=${formatValue(k, v)}`);
  return `@aide.node(${parts.join(", ")})`;
}

function buildTypeScriptAttrs(node: AgentGraphNode, previous?: Record<string, string>): string {
  const parts = nodeAttrs(node, previous).map(([k, v]) => `${k}: ${formatValue(k, v)}`);
  return `{ ${parts.join(", ")} }`;
}

const EDGE_MARKER = "# --- AIDE Graph Edges ---";

/**
 * Replaces the managed (top-level) `agent.connect` lines in place. Indented calls
 * belong to user code and are left untouched.
 */
function syncEdges(lines: string[], edgeLines: string[], marker?: string): string[] {
  const isManaged = (l: string) => /^agent\.connect\(/.test(l);
  const first = lines.findIndex((l) => isManaged(l) || (marker !== undefined && l.trim() === marker));
  const kept: string[] = [];
  let insertAt = -1;
  lines.forEach((line, i) => {
    if (i === first) insertAt = kept.length;
    if (isManaged(line) || (marker !== undefined && line.trim() === marker)) return;
    kept.push(line);
  });
  const block = marker !== undefined ? [marker, ...edgeLines] : edgeLines;
  if (insertAt === -1) {
    while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
    return [...kept, "", ...block, ""];
  }
  kept.splice(insertAt, 0, ...block);
  return kept;
}

/** Inserts newly scaffolded node blocks before the edge block. */
function insertBeforeEdges(lines: string[], added: string[]): string[] {
  if (added.length === 0) return lines;
  let idx = lines.findIndex((l) => l.trim() === EDGE_MARKER || /^agent\.connect\(/.test(l));
  if (idx === -1) idx = lines.length;
  const head = lines.slice(0, idx);
  while (head.length > 0 && head[head.length - 1].trim() === "") head.pop();
  return [...head, ...added, "", ...lines.slice(idx)];
}

const pendingReview = (id: string) =>
  `Human review "${id}" is not implemented: replace this block with a step that waits for a person's decision`;

function syncPythonGraph(graph: AgentGraph, existingSource: string): string {
  const existingNodeIds = new Set<string>();
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  // 1. Update existing decorators in place (preserving handler bodies & comments)
  const lines = existingSource.split(/\r?\n/).map((line) => {
    const decMatch = line.match(/^(\s*)@aide\.node\((.*)\)(.*)$/);
    if (!decMatch) return line;
    const attrs = parseAttrMap(decMatch[2]);
    const node = attrs.id ? nodeById.get(attrs.id) : undefined;
    if (!node) return line;
    existingNodeIds.add(node.id);
    return `${decMatch[1]}${buildPythonDecorator(node, attrs)}${decMatch[3]}`;
  });

  // 2. Scaffold nodes added on the canvas
  const added: string[] = [];
  for (const node of graph.nodes.filter((n) => !existingNodeIds.has(n.id))) {
    const fnName = node.handler.replace(/[^a-zA-Z0-9_]/g, "_");
    // A human review must never approve by itself: the scaffold stops the run until someone implements the wait.
    const body =
      node.kind === "human_in_loop"
        ? `    raise NotImplementedError(${quote(pendingReview(node.id))})`
        : `    return {**state, ${quote(`${node.id}_status`)}: "ok"}`;
    added.push(
      "",
      "",
      buildPythonDecorator(node),
      `def ${fnName}(state: dict) -> dict:`,
      `    """Auto-scaffolded from AIDE Canvas (${node.kind})."""`,
      body
    );
  }

  // 3. Rewrite edge connections where they already are
  const edgeLines = graph.edges.map((e) => {
    const cond = e.condition ? `, condition=${quote(e.condition)}` : "";
    return `agent.connect(${quote(e.from)}, ${quote(e.to)}${cond})`;
  });
  return syncEdges(insertBeforeEdges(lines, added), edgeLines, EDGE_MARKER).join("\n");
}

function syncTypeScriptGraph(graph: AgentGraph, existingSource: string): string {
  const existingNodeIds = new Set<string>();
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  const lines = existingSource.split(/\r?\n/).map((line) => {
    const nodeMatch = line.match(/^(\s*)aide\.node\(\s*\{([^}]+)\}(.*)$/);
    if (!nodeMatch) return line;
    const attrs = parseObjectAttrMap(nodeMatch[2]);
    const node = attrs.id ? nodeById.get(attrs.id) : undefined;
    if (!node) return line;
    existingNodeIds.add(node.id);
    return `${nodeMatch[1]}aide.node(${buildTypeScriptAttrs(node, attrs)}${nodeMatch[3]}`;
  });

  const added: string[] = [];
  for (const n of graph.nodes.filter((x) => !existingNodeIds.has(x.id))) {
    const handler =
      n.kind === "human_in_loop"
        ? `async () => { throw new Error(${quote(pendingReview(n.id))}); }`
        : `async (state) => ({ ...state, ${quote(n.id)}: "ok" })`;
    added.push("", `aide.node(${buildTypeScriptAttrs(n)}, ${handler});`);
  }

  const edgeLines = graph.edges.map((e) => {
    const cond = e.condition ? `, ${quote(e.condition)}` : "";
    return `agent.connect(${quote(e.from)}, ${quote(e.to)}${cond});`;
  });
  return syncEdges(insertBeforeEdges(lines, added), edgeLines).join("\n");
}

export function writeAgentGraphToDisk(rootDir: string, graph: AgentGraph): string {
  const absPath = path.resolve(rootDir, graph.entryFile);
  const existing = fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : "";
  const updated = syncAgentGraphToSource(graph, existing);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, updated, "utf8");
  return updated;
}

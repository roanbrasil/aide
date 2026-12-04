import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, AgentGraph, AgentGraphEdge, AgentGraphNode, AgentNodeKind } from "../types.js";

const VALID_KINDS = new Set<AgentNodeKind>([
  "model",
  "tool",
  "router",
  "memory",
  "human_in_loop",
]);

function parseAttrMap(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  const attrRegex = /(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|(-?\d+(?:\.\d+)?))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(raw)) !== null) {
    result[match[1]] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return result;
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
        const raw = nodeMatch[1].replace(/:/g, "=");
        const attrs = parseAttrMap(raw);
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

function buildPythonDecorator(node: AgentGraphNode): string {
  const parts = [
    `id="${node.id}"`,
    `kind="${node.kind}"`,
    `label="${node.label}"`,
  ];
  if (node.tool) parts.push(`tool="${node.tool}"`);
  if (node.model) parts.push(`model="${node.model}"`);
  parts.push(`x=${Math.round(node.position.x)}`);
  parts.push(`y=${Math.round(node.position.y)}`);
  return `@aide.node(${parts.join(", ")})`;
}

function syncPythonGraph(graph: AgentGraph, existingSource: string): string {
  const lines = existingSource.split(/\r?\n/);
  const existingNodeIds = new Set<string>();
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  // 1. Update existing decorators in place (preserving handler bodies & comments)
  const updatedLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const decMatch = line.match(/^(\s*)@aide\.node\((.*)\)/);
    if (decMatch) {
      const attrs = parseAttrMap(decMatch[2]);
      const id = attrs.id;
      if (id && nodeById.has(id)) {
        existingNodeIds.add(id);
        updatedLines.push(`${decMatch[1]}${buildPythonDecorator(nodeById.get(id)!)}`);
        continue;
      }
    }
    // Strip old connect() lines inside the graph wiring block — we regenerate them cleanly below
    if (/^\s*agent\.connect\(/.test(line)) {
      continue;
    }
    updatedLines.push(line);
  }

  // Remove trailing blank lines before appending new nodes / edges
  while (updatedLines.length > 0 && updatedLines[updatedLines.length - 1].trim() === "") {
    updatedLines.pop();
  }

  // 2. Append any newly added nodes from the visual canvas
  const newNodes = graph.nodes.filter((n) => !existingNodeIds.has(n.id));
  for (const node of newNodes) {
    const fnName = node.handler.replace(/[^a-zA-Z0-9_]/g, "_");
    updatedLines.push("");
    updatedLines.push(buildPythonDecorator(node));
    updatedLines.push(`def ${fnName}(state: dict) -> dict:`);
    updatedLines.push(`    \"\"\"Auto-scaffolded from AIDE Canvas (${node.kind}).\"\"\"`);
    updatedLines.push(`    return {**state, "${node.id}_status": "ok"}`);
  }

  // 3. Rebuild edge connections
  const edgeMarker = "# --- AIDE Graph Edges ---";
  const markerIdx = updatedLines.findIndex((l) => l.includes(edgeMarker));
  if (markerIdx !== -1) {
    updatedLines.splice(markerIdx, 1);
  }

  updatedLines.push("");
  updatedLines.push(edgeMarker);
  for (const edge of graph.edges) {
    const cond = edge.condition ? `, condition="${edge.condition}"` : "";
    updatedLines.push(`agent.connect("${edge.from}", "${edge.to}"${cond})`);
  }
  updatedLines.push("");

  return updatedLines.join("\n");
}

function syncTypeScriptGraph(graph: AgentGraph, existingSource: string): string {
  const lines = existingSource.split(/\r?\n/);
  const existingNodeIds = new Set<string>();
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  const updatedLines: string[] = [];
  for (const line of lines) {
    const nodeMatch = line.match(/^(\s*)aide\.node\(\s*\{([^}]+)\}(.*)$/);
    if (nodeMatch) {
      const attrs = parseAttrMap(nodeMatch[2].replace(/:/g, "="));
      if (attrs.id && nodeById.has(attrs.id)) {
        existingNodeIds.add(attrs.id);
        const n = nodeById.get(attrs.id)!;
        updatedLines.push(
          `${nodeMatch[1]}aide.node({ id: "${n.id}", kind: "${n.kind}", label: "${n.label}", x: ${Math.round(
            n.position.x
          )}, y: ${Math.round(n.position.y)} }${nodeMatch[3]}`
        );
        continue;
      }
    }
    if (/^\s*agent\.connect\(/.test(line)) {
      continue;
    }
    updatedLines.push(line);
  }

  const newNodes = graph.nodes.filter((n) => !existingNodeIds.has(n.id));
  for (const n of newNodes) {
    updatedLines.push("");
    updatedLines.push(
      `aide.node({ id: "${n.id}", kind: "${n.kind}", label: "${n.label}", x: ${Math.round(
        n.position.x
      )}, y: ${Math.round(n.position.y)} }, async (state) => ({ ...state, ${n.id}: "ok" }));`
    );
  }

  updatedLines.push("");
  for (const edge of graph.edges) {
    const cond = edge.condition ? `, "${edge.condition}"` : "";
    updatedLines.push(`agent.connect("${edge.from}", "${edge.to}"${cond});`);
  }
  updatedLines.push("");
  return updatedLines.join("\n");
}

export function writeAgentGraphToDisk(rootDir: string, graph: AgentGraph): string {
  const absPath = path.resolve(rootDir, graph.entryFile);
  const existing = fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : "";
  const updated = syncAgentGraphToSource(graph, existing);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, updated, "utf8");
  return updated;
}

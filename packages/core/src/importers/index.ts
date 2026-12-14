import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { FlowEdge, FlowNode, FlowSpec } from "../types.js";

export type ImportFormat = "n8n" | "flowise" | "unknown";

export interface ImportMappingItem {
  sourceId: string;
  sourceType: string;
  targetId?: string;
  targetType?: string;
  note?: string;
}

export interface ImportReport {
  format: ImportFormat;
  sourceName: string;
  converted: ImportMappingItem[];
  approximated: ImportMappingItem[];
  unsupported: ImportMappingItem[];
  requiredCredentials: string[];
  reviewRequired: boolean;
  generatedFiles: Array<{ path: string; content: string }>;
}

function slugify(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "imported-workflow"
  );
}

function pyId(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^[0-9]/, "n_$&") || "node"
  );
}

export function detectImportFormat(raw: unknown): ImportFormat {
  if (!raw || typeof raw !== "object") return "unknown";
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.nodes) && obj.connections && typeof obj.connections === "object") {
    return "n8n";
  }
  if (Array.isArray(obj.nodes) && Array.isArray(obj.edges)) {
    const first = obj.nodes[0] as Record<string, unknown> | undefined;
    if (first && typeof first.data === "object") return "flowise";
  }
  return "unknown";
}

function mapN8nNodeType(n8nType: string): {
  type: FlowNode["type"] | null;
  triggerType?: FlowSpec["trigger"]["type"];
  approximated?: string;
} {
  const t = n8nType.toLowerCase();
  if (t.includes("webhook")) return { type: "trigger", triggerType: "webhook" };
  if (t.includes("cron") || t.includes("scheduletrigger")) return { type: "trigger", triggerType: "cron" };
  if (t.includes("manualtrigger") || t.includes("trigger")) return { type: "trigger", triggerType: "manual" };
  if (t.includes(".if") || t.includes("switch")) return { type: "condition" };
  if (t.includes("splitinbatches") || t.includes("loop")) return { type: "loop" };
  if (t.includes("langchain") || t.includes("agent") || t.includes("openai")) return { type: "agent" };
  if (t.includes("errortrigger")) return { type: "error_handler" };
  if (t.includes("httprequest") || t.includes("slack") || t.includes("jira") || t.includes("set")) {
    return { type: "action" };
  }
  if (t.includes("code") || t.includes("function")) {
    return { type: "action", approximated: "Custom code node mapped to action; review logic before running" };
  }
  return { type: null };
}

/**
 * Converts an n8n exported JSON workflow into an AIDE `flows/<id>.yaml`
 * while stripping all credentials and producing a full mapping report (#130).
 */
export function convertN8nWorkflow(raw: Record<string, unknown>, idOverride?: string): ImportReport {
  const sourceName = String(raw.name ?? "n8n-workflow");
  const flowId = slugify(idOverride ?? sourceName);
  const rawNodes = Array.isArray(raw.nodes) ? (raw.nodes as Array<Record<string, unknown>>) : [];
  const rawConnections = (raw.connections ?? {}) as Record<string, Record<string, Array<Array<{ node: string }>>>>;

  const converted: ImportMappingItem[] = [];
  const approximated: ImportMappingItem[] = [];
  const unsupported: ImportMappingItem[] = [];
  const credSet = new Set<string>();
  const flowNodes: FlowNode[] = [];
  const nameToId = new Map<string, string>();
  let triggerType: FlowSpec["trigger"]["type"] = "manual";
  let reviewRequired = false;

  for (let i = 0; i < rawNodes.length; i++) {
    const n = rawNodes[i];
    const sourceNameNode = String(n.name ?? `node-${i + 1}`);
    const sourceId = String(n.id ?? sourceNameNode);
    const sourceType = String(n.type ?? "unknown");
    const nodeId = slugify(sourceNameNode);
    nameToId.set(sourceNameNode, nodeId);

    // Strip credentials — never import raw secrets
    if (n.credentials && typeof n.credentials === "object") {
      for (const credKey of Object.keys(n.credentials as Record<string, unknown>)) {
        credSet.add(`n8n:${credKey}`);
      }
    }

    const pos = Array.isArray(n.position) ? n.position : [80 + i * 240, 120];
    const mapped = mapN8nNodeType(sourceType);
    if (!mapped.type) {
      unsupported.push({
        sourceId,
        sourceType,
        note: `Unsupported n8n node type "${sourceType}"; skipped`,
      });
      continue;
    }

    if (mapped.triggerType) triggerType = mapped.triggerType;
    if (mapped.approximated) {
      reviewRequired = true;
      approximated.push({
        sourceId,
        sourceType,
        targetId: nodeId,
        targetType: mapped.type,
        note: mapped.approximated,
      });
    } else {
      converted.push({
        sourceId,
        sourceType,
        targetId: nodeId,
        targetType: mapped.type,
      });
    }

    flowNodes.push({
      id: nodeId,
      type: mapped.type,
      label: sourceNameNode,
      action: mapped.type === "action" ? sourceType.split(".").pop() : undefined,
      position: { x: Number(pos[0] ?? 80 + i * 240), y: Number(pos[1] ?? 120) },
    });
  }

  const edges: FlowEdge[] = [];
  const validNodeIds = new Set(flowNodes.map((n) => n.id));
  for (const [fromName, outputs] of Object.entries(rawConnections)) {
    const fromId = nameToId.get(fromName);
    if (!fromId || !validNodeIds.has(fromId)) continue;
    const mainOutputs = outputs?.main ?? [];
    for (let branchIdx = 0; branchIdx < mainOutputs.length; branchIdx++) {
      for (const conn of mainOutputs[branchIdx] ?? []) {
        const toId = nameToId.get(conn.node);
        if (!toId || !validNodeIds.has(toId)) continue;
        edges.push({
          from: fromId,
          to: toId,
          ...(mainOutputs.length > 1 ? { condition: branchIdx === 0 ? "true" : "false" } : {}),
        });
      }
    }
  }

  const flowSpec: FlowSpec = {
    apiVersion: "aide/v1",
    id: flowId,
    name: sourceName,
    description: `Imported from n8n (${converted.length} converted, ${approximated.length} approximated, ${unsupported.length} unsupported)`,
    trigger: { type: triggerType },
    nodes: flowNodes,
    edges,
  };

  return {
    format: "n8n",
    sourceName,
    converted,
    approximated,
    unsupported,
    requiredCredentials: Array.from(credSet).sort(),
    reviewRequired,
    generatedFiles: [
      {
        path: `flows/${flowId}.yaml`,
        content: YAML.stringify(flowSpec),
      },
    ],
  };
}

/**
 * Converts a Flowise exported JSON chatflow/agentflow into an AIDE Python
 * Agent Graph (`agents/<id>.py`) with `@aide.node(...)` decorators, stripping all
 * credentials and marking custom code nodes `# REVIEW REQUIRED` (#130).
 */
export function convertFlowiseWorkflow(raw: Record<string, unknown>, idOverride?: string): ImportReport {
  const sourceName = String(raw.name ?? "flowise-agent");
  const agentSlug = pyId(idOverride ?? sourceName);
  const rawNodes = Array.isArray(raw.nodes) ? (raw.nodes as Array<Record<string, unknown>>) : [];
  const rawEdges = Array.isArray(raw.edges) ? (raw.edges as Array<Record<string, unknown>>) : [];

  const converted: ImportMappingItem[] = [];
  const approximated: ImportMappingItem[] = [];
  const unsupported: ImportMappingItem[] = [];
  const credSet = new Set<string>();
  const idMap = new Map<string, string>();
  const pyBlocks: string[] = [
    `"""Imported from Flowise: ${sourceName}. Review generated handlers before executing."""`,
    "",
  ];
  let reviewRequired = false;

  for (let i = 0; i < rawNodes.length; i++) {
    const n = rawNodes[i];
    const sourceId = String(n.id ?? `node_${i + 1}`);
    const data = (n.data ?? {}) as Record<string, unknown>;
    const label = String(data.label ?? data.name ?? sourceId);
    const category = String(data.category ?? data.name ?? "unknown").toLowerCase();
    const targetId = pyId(sourceId);
    idMap.set(sourceId, targetId);

    // Strip credentials / API keys — never copy secrets into generated code
    if (data.credential) credSet.add(`flowise:${String(data.credential)}`);
    const inputs = (data.inputs ?? {}) as Record<string, unknown>;
    for (const k of Object.keys(inputs)) {
      if (/(api.?key|token|secret|password|credential)/i.test(k)) {
        credSet.add(`flowise:${label}:${k}`);
      }
    }

    const pos = (n.position ?? { x: 80 + i * 260, y: 100 }) as { x?: number; y?: number };
    const x = Math.round(Number(pos.x ?? 80 + i * 260));
    const y = Math.round(Number(pos.y ?? 100));

    let kind: string | null = null;
    let approxNote: string | undefined;
    if (category.includes("chat model") || category.includes("llm")) kind = "model";
    else if (category.includes("retriever") || category.includes("vector")) kind = "retriever";
    else if (category.includes("memory")) kind = "memory";
    else if (category.includes("agent")) kind = "harness";
    else if (category.includes("condition") || category.includes("router")) kind = "router";
    else if (category.includes("tool") || category.includes("custom")) {
      kind = "tool";
      if (category.includes("custom") || inputs.func || inputs.code) {
        approxNote = "Custom code node generated as stub; manual review required before running";
        reviewRequired = true;
      }
    } else if (category.includes("guard") || category.includes("moderation")) kind = "guardrail";

    if (!kind) {
      unsupported.push({ sourceId, sourceType: category, note: `Unsupported Flowise category "${category}"` });
      continue;
    }

    if (approxNote) {
      approximated.push({ sourceId, sourceType: category, targetId, targetType: kind, note: approxNote });
    } else {
      converted.push({ sourceId, sourceType: category, targetId, targetType: kind });
    }

    pyBlocks.push(
      `@aide.node(id="${targetId}", kind="${kind}", label="${label.replace(/"/g, '\\"')}", x=${x}, y=${y})`,
      `def ${targetId}(state: dict) -> dict:`,
      approxNote
        ? `    # REVIEW REQUIRED: ${approxNote}`
        : `    """Imported Flowise ${category} block (${label})."""`,
      `    return {**state, "${targetId}_done": True}`,
      ""
    );
  }

  pyBlocks.push("# --- AIDE Graph Edges ---");
  for (const e of rawEdges) {
    const from = idMap.get(String(e.source ?? ""));
    const to = idMap.get(String(e.target ?? ""));
    if (from && to) {
      pyBlocks.push(`agent.connect("${from}", "${to}")`);
    }
  }
  pyBlocks.push("");

  return {
    format: "flowise",
    sourceName,
    converted,
    approximated,
    unsupported,
    requiredCredentials: Array.from(credSet).sort(),
    reviewRequired,
    generatedFiles: [
      {
        path: `agents/${agentSlug}.py`,
        content: pyBlocks.join("\n"),
      },
    ],
  };
}

/**
 * Imports an exported n8n or Flowise JSON workflow, returning a full gap/mapping
 * report and optionally writing the generated files into the AIDE project (#130).
 */
export function importWorkflowJson(
  projectDir: string,
  rawJson: Record<string, unknown>,
  options: { format?: ImportFormat; id?: string; write?: boolean } = {}
): ImportReport {
  const format = options.format && options.format !== "unknown" ? options.format : detectImportFormat(rawJson);
  let report: ImportReport;

  if (format === "n8n") {
    report = convertN8nWorkflow(rawJson, options.id);
  } else if (format === "flowise") {
    report = convertFlowiseWorkflow(rawJson, options.id);
  } else {
    throw new Error("Unrecognized workflow format. Supported formats: n8n, flowise.");
  }

  if (options.write) {
    for (const file of report.generatedFiles) {
      const abs = path.join(projectDir, file.path);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, file.content, "utf8");
    }
  }

  return report;
}

export function importWorkflowFile(
  projectDir: string,
  sourcePath: string,
  options: { format?: ImportFormat; id?: string; write?: boolean } = {}
): ImportReport {
  const parsed = JSON.parse(fs.readFileSync(path.resolve(sourcePath), "utf8")) as Record<string, unknown>;
  return importWorkflowJson(projectDir, parsed, options);
}

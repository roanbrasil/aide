import { normalizeBpmnXml } from "./bpmn-xml.js";
import type { AgentGraph, FlowNode, FlowNodeType, FlowSpec } from "../types.js";

function xmlEscape(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeId(raw: string): string {
  const cleaned = String(raw ?? "node").replace(/[^A-Za-z0-9_.-]/g, "_");
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

interface DiagramNode {
  id: string;
  name: string;
  tag:
    | "startEvent"
    | "endEvent"
    | "serviceTask"
    | "userTask"
    | "scriptTask"
    | "sendTask"
    | "receiveTask"
    | "task"
    | "exclusiveGateway"
    | "parallelGateway"
    | "inclusiveGateway"
    | "intermediateThrowEvent"
    | "intermediateCatchEvent"
    | "boundaryEvent"
    | "subProcess"
    | "adHocSubProcess"
    | "callActivity";
  x: number;
  y: number;
  width: number;
  height: number;
  attrs?: Record<string, string>;
  childXml?: string;
}

interface DiagramEdge {
  id: string;
  source: string;
  target: string;
  name?: string;
  onError?: boolean;
}

export interface BpmnLane {
  id: string;
  name: string;
  nodeIds: string[];
}

const ROUNDTRIP_AIDE_KEYS = [
  "endpoint",
  "method",
  "topic",
  "eventType",
  "dlq",
  "correlationKey",
  "runtime",
  "command",
  "maxRetries",
  "backoffMs",
  "timeoutMs",
  "fallbackRef",
  "piiPolicy",
  "approvalRole",
  "slaMs",
  "inputSchema",
  "outputSchema",
] as const;

function renderBpmnXml(
  processId: string,
  processName: string,
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  lanes?: BpmnLane[]
): string {
  const pid = safeId(processId);
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`,
    `  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"`,
    `  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"`,
    `  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"`,
    `  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"`,
    `  xmlns:aide="urn:aide:bpmn:v1"`,
    `  id="Definitions_${pid}"`,
    `  targetNamespace="https://aide-ide.dev/bpmn">`,
    `  <bpmn:process id="Process_${pid}" name="${xmlEscape(processName)}" isExecutable="true">`,
  ];

  if (lanes && lanes.length > 0) {
    lines.push(`    <bpmn:laneSet id="LaneSet_${pid}">`);
    for (const lane of lanes) {
      lines.push(`      <bpmn:lane id="${safeId(lane.id)}" name="${xmlEscape(lane.name)}">`);
      for (const nid of lane.nodeIds) {
        lines.push(`        <bpmn:flowNodeRef>${safeId(nid)}</bpmn:flowNodeRef>`);
      }
      lines.push(`      </bpmn:lane>`);
    }
    lines.push(`    </bpmn:laneSet>`);
  }

  for (const n of nodes) {
    const extra = n.attrs
      ? " " +
        Object.entries(n.attrs)
          .map(([k, v]) => `${k}="${xmlEscape(v)}"`)
          .join(" ")
      : "";
    if (n.childXml) {
      lines.push(`    <bpmn:${n.tag} id="${n.id}" name="${xmlEscape(n.name)}"${extra}>${n.childXml}</bpmn:${n.tag}>`);
    } else {
      lines.push(`    <bpmn:${n.tag} id="${n.id}" name="${xmlEscape(n.name)}"${extra} />`);
    }
  }

  for (const e of edges) {
    const nameAttr = e.name ? ` name="${xmlEscape(e.name)}"` : "";
    const errAttr = e.onError ? ` aide:onError="true"` : "";
    lines.push(`    <bpmn:sequenceFlow id="${e.id}" sourceRef="${e.source}" targetRef="${e.target}"${nameAttr}${errAttr} />`);
  }

  lines.push(
    `  </bpmn:process>`,
    `  <bpmndi:BPMNDiagram id="BPMNDiagram_${pid}">`,
    `    <bpmndi:BPMNPlane id="BPMNPlane_${pid}" bpmnElement="Process_${pid}">`
  );

  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (lanes && lanes.length > 0 && nodes.length > 0) {
    const minX = Math.min(...nodes.map((n) => n.x)) - 60;
    const maxX = Math.max(...nodes.map((n) => n.x + n.width)) + 40;
    const width = Math.max(400, maxX - minX);
    for (const lane of lanes) {
      const laneNodes = lane.nodeIds.map((id) => byId.get(id)).filter((n): n is DiagramNode => Boolean(n));
      if (!laneNodes.length) continue;
      const top = Math.min(...laneNodes.map((n) => n.y)) - 25;
      const bottom = Math.max(...laneNodes.map((n) => n.y + n.height)) + 25;
      lines.push(
        `      <bpmndi:BPMNShape id="${safeId(lane.id)}_di" bpmnElement="${safeId(lane.id)}" isHorizontal="true">`,
        `        <dc:Bounds x="${minX}" y="${top}" width="${width}" height="${Math.max(120, bottom - top)}" />`,
        `      </bpmndi:BPMNShape>`
      );
    }
  }
  for (const n of nodes) {
    lines.push(
      `      <bpmndi:BPMNShape id="${n.id}_di" bpmnElement="${n.id}">`,
      `        <dc:Bounds x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" />`,
      `      </bpmndi:BPMNShape>`
    );
  }
  for (const e of edges) {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t) continue;
    if (s.tag === "boundaryEvent") {
      const x1 = Math.round(s.x + s.width / 2);
      const y1 = s.y + s.height;
      const x2 = t.x;
      const y2 = Math.round(t.y + t.height / 2);
      lines.push(
        `      <bpmndi:BPMNEdge id="${e.id}_di" bpmnElement="${e.id}">`,
        `        <di:waypoint x="${x1}" y="${y1}" />`,
        `        <di:waypoint x="${x1}" y="${y2}" />`,
        `        <di:waypoint x="${x2}" y="${y2}" />`,
        `      </bpmndi:BPMNEdge>`
      );
      continue;
    }
    const x1 = s.x + s.width;
    const y1 = Math.round(s.y + s.height / 2);
    const x2 = t.x;
    const y2 = Math.round(t.y + t.height / 2);
    if (Math.abs(y1 - y2) <= 4 || x2 < x1) {
      lines.push(
        `      <bpmndi:BPMNEdge id="${e.id}_di" bpmnElement="${e.id}">`,
        `        <di:waypoint x="${x1}" y="${y1}" />`,
        `        <di:waypoint x="${x2}" y="${y2}" />`,
        `      </bpmndi:BPMNEdge>`
      );
    } else {
      const midX = Math.round((x1 + x2) / 2);
      lines.push(
        `      <bpmndi:BPMNEdge id="${e.id}_di" bpmnElement="${e.id}">`,
        `        <di:waypoint x="${x1}" y="${y1}" />`,
        `        <di:waypoint x="${midX}" y="${y1}" />`,
        `        <di:waypoint x="${midX}" y="${y2}" />`,
        `        <di:waypoint x="${x2}" y="${y2}" />`,
        `      </bpmndi:BPMNEdge>`
      );
    }
  }

  lines.push(`    </bpmndi:BPMNPlane>`, `  </bpmndi:BPMNDiagram>`, `</bpmn:definitions>`, "");
  return lines.join("\n");
}

function flowTag(type: FlowNodeType): DiagramNode["tag"] {
  switch (type) {
    case "trigger":
      return "startEvent";
    case "condition":
      return "exclusiveGateway";
    case "human_approval":
      return "userTask";
    case "error_handler":
      return "intermediateThrowEvent";
    default:
      return "serviceTask";
  }
}

function nodeSize(tag: DiagramNode["tag"]): { width: number; height: number } {
  if (
    tag === "startEvent" ||
    tag === "endEvent" ||
    tag === "intermediateThrowEvent" ||
    tag === "intermediateCatchEvent" ||
    tag === "boundaryEvent"
  ) {
    return { width: 36, height: 36 };
  }
  if (tag === "exclusiveGateway" || tag === "parallelGateway" || tag === "inclusiveGateway") {
    return { width: 50, height: 50 };
  }
  return { width: 120, height: 80 };
}

/**
 * Simple deterministic layered auto-layout helper for BPMN diagrams.
 * Places nodes in topological columns with centered rows so forks/joins never overlap.
 */
export function layoutBpmnNodes(
  nodes: Array<Omit<DiagramNode, "x" | "y" | "width" | "height">>,
  edges: DiagramEdge[]
): DiagramNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of nodes) {
    incoming.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    outgoing.get(e.source)!.push(e.target);
    incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  }
  const layer = new Map<string, number>();
  const queue = nodes
    .filter((n) => n.tag !== "boundaryEvent" && (incoming.get(n.id) ?? 0) === 0)
    .map((n) => n.id);
  for (const id of queue) layer.set(id, 0);
  while (queue.length > 0) {
    const id = queue.shift()!;
    const cur = layer.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      const nextLayer = Math.max(layer.get(next) ?? 0, cur + 1);
      layer.set(next, nextLayer);
      const deg = (incoming.get(next) ?? 1) - 1;
      incoming.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }
  const buckets = new Map<number, Array<Omit<DiagramNode, "x" | "y" | "width" | "height">>>();
  for (const n of nodes) {
    if (n.tag === "boundaryEvent") continue;
    const col = layer.get(n.id) ?? 0;
    const list = buckets.get(col) ?? [];
    list.push(n);
    buckets.set(col, list);
  }
  const placed = new Map<string, DiagramNode>();
  const colSpacing = 175;
  const rowSpacing = 130;
  const centerY = 200;
  for (const [col, list] of buckets.entries()) {
    const totalH = (list.length - 1) * rowSpacing;
    list.forEach((n, rowIdx) => {
      const sz = nodeSize(n.tag);
      const cx = 120 + col * colSpacing;
      const cy = Math.round(centerY - totalH / 2 + rowIdx * rowSpacing);
      placed.set(n.id, {
        ...n,
        x: Math.round(cx - sz.width / 2),
        y: Math.round(cy - sz.height / 2),
        width: sz.width,
        height: sz.height,
      });
    });
  }
  // Attach boundary events cleanly on the bottom edge of their host element
  for (const n of nodes) {
    if (n.tag !== "boundaryEvent") continue;
    const hostId = n.attrs?.attachedToRef;
    const host = hostId ? placed.get(hostId) : undefined;
    const sz = nodeSize(n.tag);
    placed.set(n.id, {
      ...n,
      x: host ? Math.round(host.x + host.width / 2 - sz.width / 2) : 120,
      y: host ? Math.round(host.y + host.height - sz.height / 2) : 280,
      width: sz.width,
      height: sz.height,
    });
  }
  return nodes.map((n) => placed.get(n.id)!);
}

/**
 * Converts an AIDE FlowSpec (`flows/*.yaml`) into a valid BPMN 2.0 XML diagram
 * compatible with `bpmn-js` and preserving `aide:*` round-trip metadata.
 */
export function flowToBpmnXml(flow: FlowSpec): string {
  const idMap = new Map<string, string>();
  const nodes: DiagramNode[] = flow.nodes.map((n, idx) => {
    const bid = safeId(n.id);
    idMap.set(n.id, bid);
    const tag = flowTag(n.type);
    const { width, height } = nodeSize(tag);
    const attrs: Record<string, string> = { "aide:nodeType": n.type };
    if (n.action) attrs["aide:action"] = n.action;
    if (n.expression) attrs["aide:expression"] = n.expression;
    if (n.config && typeof n.config === "object") {
      for (const k of ROUNDTRIP_AIDE_KEYS) {
        const val = n.config[k];
        if (val !== undefined && val !== null && val !== "") {
          attrs[`aide:${k}`] = String(val);
        }
      }
    }
    const x = n.position?.x ?? 120 + idx * 180;
    const y = n.position?.y ?? 160 + (n.type === "error_handler" ? 130 : 0);
    return {
      id: bid,
      name: n.label || n.id,
      tag,
      x: Math.round(x),
      y: Math.round(y),
      width,
      height,
      attrs,
      childXml: tag === "intermediateThrowEvent" ? `<bpmn:errorEventDefinition />` : undefined,
    };
  });

  const edges: DiagramEdge[] = flow.edges.map((e, idx) => ({
    id: `Flow_${idx + 1}`,
    source: idMap.get(e.from) ?? safeId(e.from),
    target: idMap.get(e.to) ?? safeId(e.to),
    name: e.condition ?? (e.onError ? "onError" : undefined),
    onError: e.onError,
  }));

  return renderBpmnXml(flow.id, flow.name || flow.id, nodes, edges);
}

/**
 * Converts an AIDE AgentGraph (`agents/*.py` or `*.ts`) into a valid BPMN 2.0 XML diagram.
 */
export function agentGraphToBpmnXml(graph: AgentGraph): string {
  const idMap = new Map<string, string>();
  const nodes: DiagramNode[] = graph.nodes.map((n, idx) => {
    const bid = safeId(n.id);
    idMap.set(n.id, bid);
    let tag: DiagramNode["tag"] = "serviceTask";
    if (idx === 0) tag = "startEvent";
    else if (idx === graph.nodes.length - 1 && graph.nodes.length > 1) tag = "endEvent";
    else if (n.kind === "router" || n.kind === "condition") tag = "exclusiveGateway";
    else if (n.kind === "human_in_loop") tag = "userTask";
    const { width, height } = nodeSize(tag);
    const attrs: Record<string, string> = { "aide:nodeKind": n.kind };
    if (n.tool) attrs["aide:tool"] = n.tool;
    if (n.model) attrs["aide:model"] = n.model;
    return {
      id: bid,
      name: n.label || n.id,
      tag,
      x: Math.round(n.position?.x ?? 120 + idx * 180),
      y: Math.round(n.position?.y ?? 160),
      width,
      height,
      attrs,
    };
  });

  const edges: DiagramEdge[] = graph.edges.map((e, idx) => ({
    id: `Flow_${idx + 1}`,
    source: idMap.get(e.from) ?? safeId(e.from),
    target: idMap.get(e.to) ?? safeId(e.to),
    name: e.condition,
  }));

  return renderBpmnXml(graph.agentId, `Agent: ${graph.agentId}`, nodes, edges);
}

function xmlUnescape(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseAttrs(attrText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText))) out[m[1]] = xmlUnescape(m[2]);
  return out;
}

/**
 * Imports a BPMN 2.0 XML file into an executable AIDE `FlowSpec` skeleton (`flows/*.yaml`).
 */
export function bpmnXmlToFlow(xml: string, flowId = "imported-process", flowName?: string): FlowSpec {
  xml = normalizeBpmnXml(xml);
  const tagMap: Record<string, FlowNodeType> = {
    startEvent: "trigger",
    serviceTask: "action",
    task: "action",
    scriptTask: "action",
    sendTask: "action",
    receiveTask: "action",
    callActivity: "action",
    subProcess: "action",
    userTask: "human_approval",
    exclusiveGateway: "condition",
    inclusiveGateway: "condition",
    parallelGateway: "condition",
    intermediateThrowEvent: "error_handler",
    intermediateCatchEvent: "action",
    boundaryEvent: "error_handler",
  };

  const nodes: FlowNode[] = [];
  const nodeRe = /<bpmn:(startEvent|serviceTask|task|scriptTask|sendTask|receiveTask|callActivity|subProcess|userTask|exclusiveGateway|inclusiveGateway|parallelGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent)\b([^>]*?)(?:\/>|>)/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id) continue;
    const explicitType = attrs["aide:nodeType"] as FlowNodeType | undefined;
    const type: FlowNodeType = explicitType ?? tagMap[tag] ?? "action";
    const config: Record<string, unknown> = {};
    for (const k of ROUNDTRIP_AIDE_KEYS) {
      const val = attrs[`aide:${k}`];
      if (val !== undefined && val !== "") {
        config[k] = val;
      }
    }
    nodes.push({
      id: attrs.id,
      type,
      label: attrs.name || attrs.id,
      ...(attrs["aide:action"] ? { action: attrs["aide:action"] } : type === "action" ? { action: "log" } : {}),
      ...(attrs["aide:expression"] ? { expression: attrs["aide:expression"] } : {}),
      ...(Object.keys(config).length > 0 ? { config } : {}),
      position: { x: 120 + idx * 180, y: 160 },
    });
    idx++;
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: FlowSpec["edges"] = [];
  const edgeRe = /<bpmn:sequenceFlow\b([^>]*?)(?:\/>|>)/g;
  while ((m = edgeRe.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.sourceRef || !attrs.targetRef) continue;
    if (!nodeIds.has(attrs.sourceRef) || !nodeIds.has(attrs.targetRef)) continue;
    edges.push({
      from: attrs.sourceRef,
      to: attrs.targetRef,
      ...(attrs["aide:onError"] === "true" || attrs.name === "onError" ? { onError: true } : {}),
      ...(attrs.name && attrs.name !== "onError" ? { condition: attrs.name } : {}),
    });
  }

  return {
    apiVersion: "aide/v1",
    id: safeId(flowId),
    name: flowName || flowId,
    trigger: { type: "manual" },
    nodes,
    edges,
  };
}

export interface BpmnLintIssue {
  elementId: string | null;
  severity: "error" | "warning";
  rule: string;
  message: string;
}

export interface BpmnLintResult {
  valid: boolean;
  errors: number;
  warnings: number;
  issues: BpmnLintIssue[];
}

/**
 * Headless static linter for BPMN 2.0 XML files combining bpmnlint structural checks
 * with Camunda 8 AI-agent governance rules. Never evaluates expressions or runs agents.
 */
export function lintBpmnXml(xml: string, knownAgents: string[] = []): BpmnLintResult {
  xml = normalizeBpmnXml(xml);
  const issues: BpmnLintIssue[] = [];
  if (!/<bpmn:process\b/i.test(xml)) {
    return {
      valid: false,
      errors: 1,
      warnings: 0,
      issues: [
        {
          elementId: null,
          severity: "error",
          rule: "missing-process",
          message: "Diagram must contain a <bpmn:process> element.",
        },
      ],
    };
  }

  const innerToolIds = new Set<string>();
  const containerRe = /<bpmn:(adHocSubProcess|subProcess)\b[^>]*>([\s\S]*?)<\/bpmn:\1>/gi;
  let adHocMatch: RegExpExecArray | null;
  while ((adHocMatch = containerRe.exec(xml))) {
    const body = adHocMatch[2];
    const innerRe = /<bpmn:(serviceTask|userTask|task|scriptTask|sendTask|receiveTask)\b([^>]*?)(?:\/>|>)/g;
    let inner: RegExpExecArray | null;
    while ((inner = innerRe.exec(body))) {
      const attrs = parseAttrs(inner[2]);
      if (attrs.id) innerToolIds.add(attrs.id);
    }
  }

  const nodeRe =
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|sendTask|receiveTask|exclusiveGateway|parallelGateway|inclusiveGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|subProcess|adHocSubProcess|callActivity)\b([^>]*?)(?:\/>|>)/g;
  const nodes = new Map<
    string,
    { id: string; tag: string; name: string; attrs: Record<string, string>; incoming: number; outgoing: string[] }
  >();
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id) continue;
    const isAdHocTool = innerToolIds.has(attrs.id);
    const name = (attrs.name ?? "").trim();
    if (!isAdHocTool) {
      nodes.set(attrs.id, { id: attrs.id, tag, name, attrs, incoming: 0, outgoing: [] });
    }

    if (
      [
        "serviceTask",
        "userTask",
        "task",
        "scriptTask",
        "sendTask",
        "receiveTask",
        "exclusiveGateway",
        "parallelGateway",
        "inclusiveGateway",
        "adHocSubProcess",
        "subProcess",
        "callActivity",
      ].includes(tag) &&
      !name
    ) {
      issues.push({
        elementId: attrs.id,
        severity: "warning",
        rule: "missing-label",
        message: `${tag} "${attrs.id}" has no label (explicit names improve LLM & human auditability).`,
      });
    }

    if (tag === "serviceTask" && !isAdHocTool) {
      const agentRef = (attrs["aide:agentRef"] ?? "").trim();
      const prompt = (attrs["aide:prompt"] ?? "").trim();
      const endpoint = (attrs["aide:endpoint"] ?? "").trim();
      if (agentRef && prompt) {
        issues.push({
          elementId: attrs.id,
          severity: "error",
          rule: "ambiguous-agent-binding",
          message: `"${name || attrs.id}" sets both aide:agentRef and aide:prompt; keep only one.`,
        });
      } else if (!agentRef && !prompt && !endpoint) {
        issues.push({
          elementId: attrs.id,
          severity: "error",
          rule: "unassigned-agent-task",
          message: `ServiceTask "${name || attrs.id}" needs aide:agentRef, aide:prompt, or aide:endpoint.`,
        });
      } else if (agentRef && knownAgents.length > 0 && !knownAgents.includes(agentRef)) {
        issues.push({
          elementId: attrs.id,
          severity: "error",
          rule: "unknown-agent-ref",
          message: `Agent "${agentRef}" on "${name || attrs.id}" is not declared in aide.yaml.`,
        });
      } else if (prompt && prompt.length > 4096) {
        issues.push({
          elementId: attrs.id,
          severity: "error",
          rule: "prompt-too-long",
          message: `Prompt on "${name || attrs.id}" exceeds 4096 characters.`,
        });
      }
    }
  }

  const edgeRe = /<bpmn:sequenceFlow\b([^>]*?)(?:\/>|>)/g;
  const edgeMeta: Array<{ id: string; source: string; target: string; name: string }> = [];
  while ((m = edgeRe.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    const src = attrs.sourceRef ? nodes.get(attrs.sourceRef) : undefined;
    const tgt = attrs.targetRef ? nodes.get(attrs.targetRef) : undefined;
    if (!src || !tgt) {
      issues.push({
        elementId: attrs.id ?? null,
        severity: "error",
        rule: "broken-sequence-flow",
        message: `SequenceFlow "${attrs.id ?? "?"}" is missing a valid sourceRef or targetRef.`,
      });
      continue;
    }
    src.outgoing.push(tgt.id);
    tgt.incoming++;
    edgeMeta.push({ id: attrs.id ?? "", source: src.id, target: tgt.id, name: (attrs.name ?? "").trim() });
  }

  const starts = [...nodes.values()].filter((n) => n.tag === "startEvent");
  const ends = [...nodes.values()].filter((n) => n.tag === "endEvent");
  if (starts.length === 0) {
    issues.push({
      elementId: null,
      severity: "error",
      rule: "no-start-event",
      message: "Add a StartEvent to define where the process begins.",
    });
  } else if (starts.length > 1) {
    issues.push({
      elementId: starts[1].id,
      severity: "error",
      rule: "multiple-start-events",
      message: `Found ${starts.length} StartEvents; keep exactly one for deterministic execution.`,
    });
  }
  if (ends.length === 0) {
    issues.push({
      elementId: null,
      severity: "warning",
      rule: "missing-end-event",
      message: "Add an EndEvent so the process terminates explicitly.",
    });
  }

  let serviceTasks = 0;
  let userTasks = 0;
  for (const n of nodes.values()) {
    if (n.tag === "serviceTask") serviceTasks++;
    if (n.tag === "userTask") userTasks++;
    if (n.tag === "boundaryEvent") {
      const attachedTo = n.attrs.attachedToRef ?? "";
      if (!attachedTo || !nodes.has(attachedTo)) {
        issues.push({
          elementId: n.id,
          severity: "error",
          rule: "unattached-boundary-event",
          message: `BoundaryEvent "${n.name || n.id}" must attach to an existing task or subprocess.`,
        });
      }
    } else if (n.tag !== "startEvent" && n.incoming === 0) {
      issues.push({
        elementId: n.id,
        severity: "error",
        rule: "disconnected-element",
        message: `"${n.name || n.id}" has no incoming sequence flow.`,
      });
    }
    if (n.tag !== "endEvent" && n.outgoing.length === 0) {
      issues.push({
        elementId: n.id,
        severity: "error",
        rule: "dead-end-element",
        message: `"${n.name || n.id}" has no outgoing sequence flow.`,
      });
    }
    if (n.tag === "exclusiveGateway") {
      if (n.outgoing.length < 2) {
        issues.push({
          elementId: n.id,
          severity: "warning",
          rule: "gateway-needs-branch",
          message: `Gateway "${n.name || n.id}" has fewer than 2 outgoing branches.`,
        });
      }
      for (const e of edgeMeta.filter((x) => x.source === n.id)) {
        if (!e.name) {
          issues.push({
            elementId: e.id || n.id,
            severity: "warning",
            rule: "unlabeled-gateway-flow",
            message: `Branch "${e.id}" from "${n.name || n.id}" has no condition label.`,
          });
        }
      }
    }
  }

  if (serviceTasks >= 2 && userTasks === 0) {
    issues.push({
      elementId: null,
      severity: "warning",
      rule: "hitl-recommended",
      message: `Process chains ${serviceTasks} agent tasks with no UserTask approval gate (HITL recommended).`,
    });
  }

  // Kahn's algorithm cycle detection
  const inDegree = new Map<string, number>();
  for (const [id, n] of nodes.entries()) inDegree.set(id, n.incoming);
  const queue = [...nodes.values()].filter((n) => n.incoming === 0).map((n) => n.id);
  let visited = 0;
  while (queue.length > 0) {
    const id = queue.shift()!;
    visited++;
    const n = nodes.get(id)!;
    for (const tgtId of n.outgoing) {
      const nextDeg = (inDegree.get(tgtId) ?? 0) - 1;
      inDegree.set(tgtId, nextDeg);
      if (nextDeg === 0) queue.push(tgtId);
    }
  }
  if (nodes.size > 0 && visited < nodes.size) {
    issues.push({
      elementId: null,
      severity: "error",
      rule: "cycle-detected",
      message: "Process graph contains a cycle; add explicit loop bounds or remove the back-edge.",
    });
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  return { valid: errors === 0, errors, warnings, issues };
}

export type BpmnTemplateId =
  | "hitl-review"
  | "model-compare"
  | "error-fallback"
  | "agent-toolbox"
  | "saga-compensation"
  | "event-driven-dlq"
  | "cicd-release-gate"
  | "ml-pipeline"
  | "rag-multi-agent"
  | "sre-runbook"
  | "compliance-audit"
  | "swimlanes-fullstack"
  | "factory-delivery";

export type BpmnTemplateCategory =
  | "AI / Agents"
  | "Backend / Microservices"
  | "Event-Driven / Kafka"
  | "CI/CD & DevOps"
  | "Data / ML / MLOps"
  | "SRE / Incidents"
  | "Compliance / LGPD";

export interface BpmnTemplateInfo {
  id: BpmnTemplateId;
  category: BpmnTemplateCategory;
  name: string;
  description: string;
}

export const BPMN_TEMPLATES: BpmnTemplateInfo[] = [
  {
    id: "hitl-review",
    category: "AI / Agents",
    name: "HITL Agent Review",
    description: "Agent analysis gated by ExclusiveGateway confidence check and Human UserTask approval",
  },
  {
    id: "model-compare",
    category: "AI / Agents",
    name: "Multi-Model A/B Compare",
    description: "Prompt comparison ServiceTask across 1–4 models followed by human selection gate",
  },
  {
    id: "error-fallback",
    category: "AI / Agents",
    name: "Primary + Escalation Agent",
    description: "Two-agent orchestration with ExclusiveGateway escalation and human review",
  },
  {
    id: "agent-toolbox",
    category: "AI / Agents",
    name: "Agent Toolbox (Ad-hoc Subprocess)",
    description: "Camunda 8-style adHocSubProcess (~) bounding the tools an AI agent may invoke before HITL review",
  },
  {
    id: "rag-multi-agent",
    category: "AI / Agents",
    name: "RAG + Parallel Multi-Agent",
    description: "Retrieval step fanning out to parallel specialist agents, judge merge, and HITL review",
  },
  {
    id: "saga-compensation",
    category: "Backend / Microservices",
    name: "Saga Transaction + Compensation",
    description: "HTTP microservice call with BoundaryEvent error rollback/compensation and human ops review",
  },
  {
    id: "event-driven-dlq",
    category: "Event-Driven / Kafka",
    name: "Event-Driven Kafka + DLQ",
    description: "Send/Receive tasks with parallel consumers, retry policy, and dead-letter queue escalation",
  },
  {
    id: "cicd-release-gate",
    category: "CI/CD & DevOps",
    name: "CI/CD Release Gate",
    description: "Build script fanning out to parallel test and SAST/SBOM checks, approval gate, and deploy",
  },
  {
    id: "ml-pipeline",
    category: "Data / ML / MLOps",
    name: "ML / MLOps Pipeline",
    description: "Data ingest, profiling/DQ script, model training, eval threshold gate, and release approval",
  },
  {
    id: "sre-runbook",
    category: "SRE / Incidents",
    name: "SRE Incident Runbook",
    description: "Alert triage, diagnostic agent, risk-gated mitigation approval, and postmortem script",
  },
  {
    id: "compliance-audit",
    category: "Compliance / LGPD",
    name: "Compliance / LGPD Audit",
    description: "PII redaction, policy guardrail scan, dual human sign-off, and signed audit log",
  },
  {
    id: "swimlanes-fullstack",
    category: "Backend / Microservices",
    name: "Multi-Lane Fullstack + AI + Ops",
    description: "Three horizontal swimlanes separating API Gateway, AI/Messaging, and Human Ops review",
  },
  {
    id: "factory-delivery",
    category: "AI / Agents",
    name: "Agentic Software Factory (4/4 Gate)",
    description: "4-stage delivery pipeline: Isolar (Worktree) → Construir (TDD) → Provar (4 parallel gates) → Entregar (PR)",
  },
];

/**
 * Generates a bpmn-js-ready BPMN 2.0 XML starter template using `urn:aide:bpmn:v1` bindings
 * so it opens cleanly with zero import warnings in Process Studio.
 */
export function createBpmnTemplateXml(
  templateId: BpmnTemplateId,
  agentId = "primary-agent"
): string {
  const safeAgent = xmlEscape(agentId);
  let nodes: DiagramNode[];
  let edges: DiagramEdge[];
  let lanes: BpmnLane[] | undefined;
  let name: string;

  if (templateId === "model-compare") {
    name = "Multi-Model A/B Compare";
    nodes = [
      { id: "Start_1", name: "Request", tag: "startEvent", x: 120, y: 182, width: 36, height: 36 },
      {
        id: "Task_Compare",
        name: "Compare Models",
        tag: "serviceTask",
        x: 220,
        y: 160,
        width: 120,
        height: 80,
        attrs: { "aide:prompt": "Classify the request priority and summarize the key risk." },
      },
      { id: "Task_Review", name: "Human Sign-Off", tag: "userTask", x: 410, y: 160, width: 120, height: 80 },
      { id: "End_1", name: "Done", tag: "endEvent", x: 600, y: 182, width: 36, height: 36 },
    ];
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Compare" },
      { id: "Flow_2", source: "Task_Compare", target: "Task_Review" },
      { id: "Flow_3", source: "Task_Review", target: "End_1" },
    ];
  } else if (templateId === "error-fallback") {
    name = "Primary + Escalation Agent";
    nodes = [
      { id: "Start_1", name: "Trigger", tag: "startEvent", x: 100, y: 182, width: 36, height: 36 },
      {
        id: "Task_Primary",
        name: "Primary Agent",
        tag: "serviceTask",
        x: 190,
        y: 160,
        width: 120,
        height: 80,
        attrs: { "aide:agentRef": safeAgent },
      },
      { id: "Gw_Check", name: "Resolved?", tag: "exclusiveGateway", x: 370, y: 175, width: 50, height: 50 },
      {
        id: "Task_Escalate",
        name: "Human Escalation",
        tag: "userTask",
        x: 490,
        y: 260,
        width: 120,
        height: 80,
      },
      { id: "End_1", name: "Complete", tag: "endEvent", x: 670, y: 182, width: 36, height: 36 },
    ];
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Primary" },
      { id: "Flow_2", source: "Task_Primary", target: "Gw_Check" },
      { id: "Flow_3", source: "Gw_Check", target: "End_1", name: "yes" },
      { id: "Flow_4", source: "Gw_Check", target: "Task_Escalate", name: "needs review" },
      { id: "Flow_5", source: "Task_Escalate", target: "End_1" },
    ];
  } else if (templateId === "agent-toolbox") {
    name = "Agent Toolbox (Ad-hoc Subprocess)";
    nodes = [
      { id: "Start_1", name: "User Request", tag: "startEvent", x: 100, y: 202, width: 36, height: 36 },
      {
        id: "Sub_Toolbox",
        name: `Agent Toolbox (${safeAgent})`,
        tag: "adHocSubProcess",
        x: 190,
        y: 120,
        width: 340,
        height: 200,
        attrs: { "aide:agentRef": safeAgent },
        childXml: [
          `<bpmn:serviceTask id="Tool_Lookup" name="Lookup Policy Record" />`,
          `<bpmn:serviceTask id="Tool_Fraud" name="Check Fraud Signals" />`,
        ].join(""),
      },
      { id: "Task_Review", name: "Approve Final Action", tag: "userTask", x: 590, y: 180, width: 120, height: 80 },
      { id: "End_1", name: "Done", tag: "endEvent", x: 770, y: 202, width: 36, height: 36 },
    ];
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Sub_Toolbox" },
      { id: "Flow_2", source: "Sub_Toolbox", target: "Task_Review" },
      { id: "Flow_3", source: "Task_Review", target: "End_1" },
    ];
  } else if (templateId === "saga-compensation") {
    name = "Saga Transaction + Compensation";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Reserve" },
      { id: "Flow_2", source: "Task_Reserve", target: "Task_Charge" },
      { id: "Flow_3", source: "Task_Charge", target: "End_Ok" },
      { id: "Flow_4", source: "Bound_Err", target: "Task_Compensate", name: "onError", onError: true },
      { id: "Flow_5", source: "Task_Compensate", target: "Task_OpsReview" },
      { id: "Flow_6", source: "Task_OpsReview", target: "End_Failed" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "Order Created", tag: "startEvent" },
        {
          id: "Task_Reserve",
          name: "Reserve Inventory",
          tag: "serviceTask",
          attrs: { "aide:endpoint": "POST /inventory/reserve", "aide:method": "POST", "aide:maxRetries": "2" },
        },
        {
          id: "Task_Charge",
          name: "Charge Payment",
          tag: "serviceTask",
          attrs: { "aide:endpoint": "POST /payments/charge", "aide:method": "POST", "aide:timeoutMs": "5000" },
        },
        {
          id: "Bound_Err",
          name: "Payment Error",
          tag: "boundaryEvent",
          attrs: { attachedToRef: "Task_Charge" },
          childXml: `<bpmn:errorEventDefinition />`,
        },
        {
          id: "Task_Compensate",
          name: "Release Inventory",
          tag: "serviceTask",
          attrs: { "aide:endpoint": "POST /inventory/release", "aide:method": "POST" },
        },
        {
          id: "Task_OpsReview",
          name: "Ops Review",
          tag: "userTask",
          attrs: { "aide:approvalRole": "on-call-ops" },
        },
        { id: "End_Ok", name: "Confirmed", tag: "endEvent" },
        { id: "End_Failed", name: "Rolled Back", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "event-driven-dlq") {
    name = "Event-Driven Kafka + DLQ";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Publish" },
      { id: "Flow_2", source: "Task_Publish", target: "Gw_FanOut" },
      { id: "Flow_3", source: "Gw_FanOut", target: "Task_ConsumerA" },
      { id: "Flow_4", source: "Gw_FanOut", target: "Task_ConsumerB" },
      { id: "Flow_5", source: "Task_ConsumerA", target: "Gw_Join" },
      { id: "Flow_6", source: "Task_ConsumerB", target: "Gw_Join" },
      { id: "Flow_7", source: "Gw_Join", target: "End_1" },
      { id: "Flow_8", source: "Bound_Dlq", target: "Task_DlqReview", name: "retry exhausted", onError: true },
      { id: "Flow_9", source: "Task_DlqReview", target: "End_Dlq" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "Domain Event", tag: "startEvent" },
        {
          id: "Task_Publish",
          name: "Publish Event",
          tag: "sendTask",
          attrs: { "aide:topic": "orders.created", "aide:eventType": "OrderCreated.v1", "aide:dlq": "orders.dlq" },
        },
        { id: "Gw_FanOut", name: "Fan Out", tag: "parallelGateway" },
        {
          id: "Task_ConsumerA",
          name: "Fraud Consumer",
          tag: "receiveTask",
          attrs: { "aide:topic": "orders.created", "aide:maxRetries": "3", "aide:backoffMs": "500" },
        },
        {
          id: "Bound_Dlq",
          name: "DLQ Error",
          tag: "boundaryEvent",
          attrs: { attachedToRef: "Task_ConsumerA" },
          childXml: `<bpmn:errorEventDefinition />`,
        },
        {
          id: "Task_ConsumerB",
          name: "Analytics Consumer",
          tag: "receiveTask",
          attrs: { "aide:topic": "orders.created", "aide:maxRetries": "3" },
        },
        { id: "Gw_Join", name: "Sync", tag: "parallelGateway" },
        {
          id: "Task_DlqReview",
          name: "Inspect DLQ Replay",
          tag: "userTask",
          attrs: { "aide:approvalRole": "platform-sre" },
        },
        { id: "End_1", name: "Processed", tag: "endEvent" },
        { id: "End_Dlq", name: "DLQ Handled", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "cicd-release-gate") {
    name = "CI/CD Release Gate";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Build" },
      { id: "Flow_2", source: "Task_Build", target: "Gw_Checks" },
      { id: "Flow_3", source: "Gw_Checks", target: "Task_Tests" },
      { id: "Flow_4", source: "Gw_Checks", target: "Task_Security" },
      { id: "Flow_5", source: "Task_Tests", target: "Gw_Join" },
      { id: "Flow_6", source: "Task_Security", target: "Gw_Join" },
      { id: "Flow_7", source: "Gw_Join", target: "Task_Approve" },
      { id: "Flow_8", source: "Task_Approve", target: "Task_Deploy" },
      { id: "Flow_9", source: "Task_Deploy", target: "End_1" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "Git Push / Tag", tag: "startEvent" },
        {
          id: "Task_Build",
          name: "Build Artifacts",
          tag: "scriptTask",
          attrs: { "aide:runtime": "bash", "aide:command": "npm run build" },
        },
        { id: "Gw_Checks", name: "Parallel Checks", tag: "parallelGateway" },
        {
          id: "Task_Tests",
          name: "Unit & Eval Tests",
          tag: "scriptTask",
          attrs: { "aide:runtime": "node", "aide:command": "npm test" },
        },
        {
          id: "Task_Security",
          name: "SAST & SBOM Scan",
          tag: "scriptTask",
          attrs: { "aide:runtime": "bash", "aide:command": "aide policy check --sarif out.sarif" },
        },
        { id: "Gw_Join", name: "All Green", tag: "parallelGateway" },
        {
          id: "Task_Approve",
          name: "Release Approval",
          tag: "userTask",
          attrs: { "aide:approvalRole": "release-manager" },
        },
        {
          id: "Task_Deploy",
          name: "Deploy Release",
          tag: "scriptTask",
          attrs: { "aide:runtime": "bash", "aide:command": "aide deploy pack" },
        },
        { id: "End_1", name: "Released", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "ml-pipeline") {
    name = "ML / MLOps Pipeline";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Ingest" },
      { id: "Flow_2", source: "Task_Ingest", target: "Task_Profile" },
      { id: "Flow_3", source: "Task_Profile", target: "Task_Train" },
      { id: "Flow_4", source: "Task_Train", target: "Gw_Eval" },
      { id: "Flow_5", source: "Gw_Eval", target: "Task_Approve", name: "meets threshold" },
      { id: "Flow_6", source: "Gw_Eval", target: "End_Reject", name: "below threshold" },
      { id: "Flow_7", source: "Task_Approve", target: "Task_Register" },
      { id: "Flow_8", source: "Task_Register", target: "End_Prod" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "Dataset Ready", tag: "startEvent" },
        {
          id: "Task_Ingest",
          name: "Ingest Dataset",
          tag: "scriptTask",
          attrs: { "aide:runtime": "python", "aide:command": "python ingest.py" },
        },
        {
          id: "Task_Profile",
          name: "Data Quality Profile",
          tag: "scriptTask",
          attrs: { "aide:runtime": "python", "aide:command": "python profile_dq.py" },
        },
        {
          id: "Task_Train",
          name: "Train & Evaluate",
          tag: "scriptTask",
          attrs: { "aide:runtime": "python", "aide:command": "python train.py" },
        },
        { id: "Gw_Eval", name: "Eval Gate?", tag: "exclusiveGateway" },
        {
          id: "Task_Approve",
          name: "Model Promotion Sign-Off",
          tag: "userTask",
          attrs: { "aide:approvalRole": "ml-lead" },
        },
        {
          id: "Task_Register",
          name: "Register Model",
          tag: "serviceTask",
          attrs: { "aide:endpoint": "POST /registry/models", "aide:method": "POST" },
        },
        { id: "End_Prod", name: "Registered", tag: "endEvent" },
        { id: "End_Reject", name: "Retrain Needed", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "rag-multi-agent") {
    name = "RAG + Parallel Multi-Agent";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Retrieve" },
      { id: "Flow_2", source: "Task_Retrieve", target: "Gw_Split" },
      { id: "Flow_3", source: "Gw_Split", target: "Task_Specialist1" },
      { id: "Flow_4", source: "Gw_Split", target: "Task_Specialist2" },
      { id: "Flow_5", source: "Task_Specialist1", target: "Gw_Merge" },
      { id: "Flow_6", source: "Task_Specialist2", target: "Gw_Merge" },
      { id: "Flow_7", source: "Gw_Merge", target: "Task_Judge" },
      { id: "Flow_8", source: "Task_Judge", target: "Task_Review" },
      { id: "Flow_9", source: "Task_Review", target: "End_1" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "User Query", tag: "startEvent" },
        {
          id: "Task_Retrieve",
          name: "Vector Retrieve",
          tag: "serviceTask",
          attrs: { "aide:endpoint": "POST /rag/retrieve", "aide:method": "POST" },
        },
        { id: "Gw_Split", name: "Parallel Agents", tag: "parallelGateway" },
        {
          id: "Task_Specialist1",
          name: "Domain Agent",
          tag: "serviceTask",
          attrs: { "aide:agentRef": safeAgent },
        },
        {
          id: "Task_Specialist2",
          name: "Policy Checker Prompt",
          tag: "serviceTask",
          attrs: { "aide:prompt": "Verify the draft answer against compliance rules and cite sources." },
        },
        { id: "Gw_Merge", name: "Merge", tag: "parallelGateway" },
        {
          id: "Task_Judge",
          name: "Synthesize & Score",
          tag: "serviceTask",
          attrs: { "aide:prompt": "Combine specialist outputs and flag low-confidence claims." },
        },
        {
          id: "Task_Review",
          name: "Human Review",
          tag: "userTask",
          attrs: { "aide:approvalRole": "domain-reviewer" },
        },
        { id: "End_1", name: "Response Sent", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "sre-runbook") {
    name = "SRE Incident Runbook";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Diagnose" },
      { id: "Flow_2", source: "Task_Diagnose", target: "Gw_Sev" },
      { id: "Flow_3", source: "Gw_Sev", target: "Task_ApproveMit", name: "sev1 / sev2" },
      { id: "Flow_4", source: "Gw_Sev", target: "Task_Postmortem", name: "low sev" },
      { id: "Flow_5", source: "Task_ApproveMit", target: "Task_Mitigate" },
      { id: "Flow_6", source: "Task_Mitigate", target: "Task_Postmortem" },
      { id: "Flow_7", source: "Task_Postmortem", target: "End_1" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "Alert Fired", tag: "startEvent" },
        {
          id: "Task_Diagnose",
          name: "Diagnose Agent",
          tag: "serviceTask",
          attrs: { "aide:agentRef": safeAgent },
        },
        { id: "Gw_Sev", name: "Severity?", tag: "exclusiveGateway" },
        {
          id: "Task_ApproveMit",
          name: "Approve Mitigation",
          tag: "userTask",
          attrs: { "aide:approvalRole": "incident-commander", "aide:slaMs": "300000" },
        },
        {
          id: "Task_Mitigate",
          name: "Run Mitigation",
          tag: "scriptTask",
          attrs: { "aide:runtime": "bash", "aide:command": "kubectl rollout undo deployment/api" },
        },
        {
          id: "Task_Postmortem",
          name: "Draft Postmortem",
          tag: "scriptTask",
          attrs: { "aide:runtime": "node", "aide:command": "aide report postmortem" },
        },
        { id: "End_1", name: "Resolved", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "compliance-audit") {
    name = "Compliance / LGPD Audit";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_MaskPii" },
      { id: "Flow_2", source: "Task_MaskPii", target: "Task_PolicyCheck" },
      { id: "Flow_3", source: "Task_PolicyCheck", target: "Task_DpoReview" },
      { id: "Flow_4", source: "Task_DpoReview", target: "Task_SecReview" },
      { id: "Flow_5", source: "Task_SecReview", target: "Task_AuditLog" },
      { id: "Flow_6", source: "Task_AuditLog", target: "End_1" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "Submission", tag: "startEvent" },
        {
          id: "Task_MaskPii",
          name: "Redact PII (CPF/CNPJ)",
          tag: "scriptTask",
          attrs: { "aide:runtime": "node", "aide:command": "aide policy check --mask", "aide:piiPolicy": "strict" },
        },
        {
          id: "Task_PolicyCheck",
          name: "Policy Guardrail Scan",
          tag: "serviceTask",
          attrs: { "aide:endpoint": "POST /compliance/scan", "aide:piiPolicy": "strict" },
        },
        {
          id: "Task_DpoReview",
          name: "DPO Sign-Off",
          tag: "userTask",
          attrs: { "aide:approvalRole": "dpo" },
        },
        {
          id: "Task_SecReview",
          name: "AppSec Sign-Off",
          tag: "userTask",
          attrs: { "aide:approvalRole": "appsec-lead" },
        },
        {
          id: "Task_AuditLog",
          name: "Signed Audit Evidence",
          tag: "callActivity",
          attrs: { "aide:outputSchema": "schemas/audit-bundle.json" },
        },
        { id: "End_1", name: "Compliant", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "factory-delivery") {
    name = "Agentic Software Factory (4/4 Gate)";
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Worktree" },
      { id: "Flow_2", source: "Task_Worktree", target: "Task_Implement" },
      { id: "Flow_3", source: "Task_Implement", target: "Gw_ProveSplit" },
      { id: "Flow_4", source: "Gw_ProveSplit", target: "Task_Verify" },
      { id: "Flow_5", source: "Gw_ProveSplit", target: "Task_Code" },
      { id: "Flow_6", source: "Gw_ProveSplit", target: "Task_Security" },
      { id: "Flow_7", source: "Gw_ProveSplit", target: "Task_Clean" },
      { id: "Flow_8", source: "Task_Verify", target: "Gw_ProveJoin" },
      { id: "Flow_9", source: "Task_Code", target: "Gw_ProveJoin" },
      { id: "Flow_10", source: "Task_Security", target: "Gw_ProveJoin" },
      { id: "Flow_11", source: "Task_Clean", target: "Gw_ProveJoin" },
      { id: "Flow_12", source: "Gw_ProveJoin", target: "Task_Deliver" },
      { id: "Flow_13", source: "Task_Deliver", target: "End_1" },
    ];
    nodes = layoutBpmnNodes(
      [
        { id: "Start_1", name: "Task Claimed", tag: "startEvent" },
        {
          id: "Task_Worktree",
          name: "01 Isolar · Worktree",
          tag: "scriptTask",
          attrs: { "aide:runtime": "bash", "aide:command": "git worktree add -b feat/task .worktrees/task" },
        },
        {
          id: "Task_Implement",
          name: "02 Construir · TDD",
          tag: "serviceTask",
          attrs: { "aide:agentRef": safeAgent },
        },
        { id: "Gw_ProveSplit", name: "Prove Split", tag: "parallelGateway" },
        {
          id: "Task_Verify",
          name: "Verificação",
          tag: "scriptTask",
          attrs: { "aide:runtime": "node", "aide:command": "npm test" },
        },
        {
          id: "Task_Code",
          name: "Código",
          tag: "scriptTask",
          attrs: { "aide:runtime": "node", "aide:command": "npm run build" },
        },
        {
          id: "Task_Security",
          name: "Segurança",
          tag: "scriptTask",
          attrs: { "aide:runtime": "bash", "aide:command": "aide policy check" },
        },
        {
          id: "Task_Clean",
          name: "Clean Code",
          tag: "scriptTask",
          attrs: { "aide:runtime": "bash", "aide:command": "aide eval" },
        },
        { id: "Gw_ProveJoin", name: "4/4 A FAVOR", tag: "parallelGateway" },
        {
          id: "Task_Deliver",
          name: "04 Entregar · PR",
          tag: "userTask",
          attrs: { "aide:approvalRole": "maintainer" },
        },
        { id: "End_1", name: "Merged", tag: "endEvent" },
      ],
      edges
    );
  } else if (templateId === "swimlanes-fullstack") {
    name = "Multi-Lane Fullstack + AI + Ops";
    nodes = [
      { id: "Start_1", name: "HTTP Request", tag: "startEvent", x: 140, y: 92, width: 36, height: 36 },
      {
        id: "Task_Api",
        name: "Validate API Request",
        tag: "serviceTask",
        x: 230,
        y: 70,
        width: 120,
        height: 80,
        attrs: { "aide:endpoint": "POST /api/cases", "aide:method": "POST" },
      },
      {
        id: "Task_Publish",
        name: "Emit Case Event",
        tag: "sendTask",
        x: 410,
        y: 220,
        width: 120,
        height: 80,
        attrs: { "aide:topic": "cases.submitted", "aide:eventType": "CaseSubmitted.v1" },
      },
      {
        id: "Task_Agent",
        name: "AI Analysis",
        tag: "serviceTask",
        x: 590,
        y: 220,
        width: 120,
        height: 80,
        attrs: { "aide:agentRef": safeAgent },
      },
      {
        id: "Task_Ops",
        name: "Ops Approval",
        tag: "userTask",
        x: 770,
        y: 370,
        width: 120,
        height: 80,
        attrs: { "aide:approvalRole": "ops-lead" },
      },
      { id: "End_1", name: "Closed", tag: "endEvent", x: 950, y: 392, width: 36, height: 36 },
    ];
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Api" },
      { id: "Flow_2", source: "Task_Api", target: "Task_Publish" },
      { id: "Flow_3", source: "Task_Publish", target: "Task_Agent" },
      { id: "Flow_4", source: "Task_Agent", target: "Task_Ops" },
      { id: "Flow_5", source: "Task_Ops", target: "End_1" },
    ];
    lanes = [
      { id: "Lane_Api", name: "API & Gateway", nodeIds: ["Start_1", "Task_Api"] },
      { id: "Lane_Ai", name: "AI & Messaging", nodeIds: ["Task_Publish", "Task_Agent"] },
      { id: "Lane_Ops", name: "Human Ops", nodeIds: ["Task_Ops", "End_1"] },
    ];
  } else {
    name = "HITL Agent Review";
    nodes = [
      { id: "Start_1", name: "Incoming Case", tag: "startEvent", x: 100, y: 182, width: 36, height: 36 },
      {
        id: "Task_Analyze",
        name: "Analyze with Agent",
        tag: "serviceTask",
        x: 190,
        y: 160,
        width: 120,
        height: 80,
        attrs: { "aide:agentRef": safeAgent },
      },
      { id: "Gw_Risk", name: "High Risk?", tag: "exclusiveGateway", x: 370, y: 175, width: 50, height: 50 },
      { id: "Task_Approve", name: "Approve Decision", tag: "userTask", x: 480, y: 260, width: 120, height: 80 },
      { id: "End_1", name: "Closed", tag: "endEvent", x: 660, y: 182, width: 36, height: 36 },
    ];
    edges = [
      { id: "Flow_1", source: "Start_1", target: "Task_Analyze" },
      { id: "Flow_2", source: "Task_Analyze", target: "Gw_Risk" },
      { id: "Flow_3", source: "Gw_Risk", target: "End_1", name: "low risk" },
      { id: "Flow_4", source: "Gw_Risk", target: "Task_Approve", name: "high risk" },
      { id: "Flow_5", source: "Task_Approve", target: "End_1" },
    ];
  }

  return renderBpmnXml(templateId, name, nodes, edges, lanes);
}

function mermaidLabel(raw: string): string {
  return String(raw ?? "")
    .replace(/"/g, "'")
    .replace(/\r?\n/g, " ")
    .trim();
}

/**
 * Converts a BPMN 2.0 XML diagram into a GitHub/MkDocs-ready Mermaid `flowchart LR` snippet.
 * Preserves `adHocSubProcess` boundaries as subgraphs and `exclusiveGateway` diamonds.
 */
export function bpmnXmlToMermaid(xml: string): string {
  xml = normalizeBpmnXml(xml);
  const lines: string[] = ["flowchart LR"];
  const innerIds = new Set<string>();
  const subgraphs: Array<{ id: string; name: string; inner: Array<{ id: string; label: string }> }> = [];

  const adHocRe = /<bpmn:adHocSubProcess\b([^>]*)>([\s\S]*?)<\/bpmn:adHocSubProcess>/gi;
  let sg: RegExpExecArray | null;
  while ((sg = adHocRe.exec(xml))) {
    const sgAttrs = parseAttrs(sg[1]);
    if (!sgAttrs.id) continue;
    const items: Array<{ id: string; label: string }> = [];
    const innerRe = /<bpmn:(serviceTask|userTask|task|scriptTask)\b([^>]*?)(?:\/>|>)/g;
    let inn: RegExpExecArray | null;
    while ((inn = innerRe.exec(sg[2]))) {
      const a = parseAttrs(inn[2]);
      if (!a.id) continue;
      innerIds.add(a.id);
      items.push({ id: safeId(a.id), label: mermaidLabel(a.name || a.id) });
    }
    subgraphs.push({
      id: safeId(sgAttrs.id),
      name: mermaidLabel(sgAttrs.name || sgAttrs.id),
      inner: items,
    });
  }

  const nodeRe =
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|sendTask|receiveTask|exclusiveGateway|parallelGateway|inclusiveGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|callActivity|subProcess)\b([^>]*?)(?:\/>|>)/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id || innerIds.has(attrs.id)) continue;
    const id = safeId(attrs.id);
    const label = mermaidLabel(attrs.name || attrs.id);
    const agentRef = attrs["aide:agentRef"] ? ` (${mermaidLabel(attrs["aide:agentRef"])})` : "";
    if (tag === "startEvent" || tag === "endEvent" || tag === "intermediateThrowEvent" || tag === "intermediateCatchEvent" || tag === "boundaryEvent") {
      lines.push(`  ${id}(("${label}"))`);
    } else if (tag === "exclusiveGateway" || tag === "inclusiveGateway" || tag === "parallelGateway") {
      const sym = tag === "parallelGateway" ? "+" : "?";
      lines.push(`  ${id}{"${label || sym}"}`);
    } else if (tag === "userTask") {
      lines.push(`  ${id}[/"${label} (HITL)"/]`);
    } else if (tag === "scriptTask") {
      const rt = attrs["aide:runtime"] ? ` [${mermaidLabel(attrs["aide:runtime"])}]` : "";
      lines.push(`  ${id}[["${label}${rt}"]]`);
    } else if (tag === "sendTask" || tag === "receiveTask") {
      const topic = attrs["aide:topic"] ? ` (${mermaidLabel(attrs["aide:topic"])})` : "";
      lines.push(`  ${id}>"${label}${topic}"]`);
    } else {
      lines.push(`  ${id}["${label}${agentRef}"]`);
    }
  }

  const laneGroups: Array<{ id: string; name: string; refs: string[] }> = [];
  const laneRe = /<bpmn:lane\b([^>]*)>([\s\S]*?)<\/bpmn:lane>/gi;
  let ln: RegExpExecArray | null;
  while ((ln = laneRe.exec(xml))) {
    const la = parseAttrs(ln[1]);
    if (!la.id) continue;
    const refs: string[] = [];
    const refRe = /<bpmn:flowNodeRef>([^<]+)<\/bpmn:flowNodeRef>/g;
    let rf: RegExpExecArray | null;
    while ((rf = refRe.exec(ln[2]))) refs.push(rf[1].trim());
    if (refs.length > 0) {
      laneGroups.push({ id: safeId(la.id), name: mermaidLabel(la.name || la.id), refs });
    }
  }

  for (const s of subgraphs) {
    lines.push(`  subgraph ${s.id}["${s.name} (~)"]`);
    if (s.inner.length === 0) {
      lines.push(`    ${s.id}_empty["(no tools)"]`);
    } else {
      for (const item of s.inner) lines.push(`    ${item.id}["${item.label}"]`);
    }
    lines.push(`  end`);
  }

  for (const lane of laneGroups) {
    lines.push(`  subgraph ${lane.id}["${lane.name}"]`);
    for (const r of lane.refs) lines.push(`    ${safeId(r)}`);
    lines.push(`  end`);
  }

  const edgeRe = /<bpmn:sequenceFlow\b([^>]*?)(?:\/>|>)/g;
  while ((m = edgeRe.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.sourceRef || !attrs.targetRef) continue;
    const s = safeId(attrs.sourceRef);
    const t = safeId(attrs.targetRef);
    const lbl = mermaidLabel(attrs.name ?? "");
    lines.push(lbl ? `  ${s} -->|"${lbl}"| ${t}` : `  ${s} --> ${t}`);
  }

  return `${lines.join("\n")}\n`;
}

export interface BpmnDiffNodeChange {
  id: string;
  change: "added" | "removed" | "modified";
  tag: string;
  name: string;
  details?: string[];
}

export interface BpmnDiffEdgeChange {
  id: string;
  change: "added" | "removed" | "modified";
  source: string;
  target: string;
  name: string;
  details?: string[];
}

export interface BpmnDiffResult {
  equal: boolean;
  summary: {
    addedNodes: number;
    removedNodes: number;
    modifiedNodes: number;
    addedEdges: number;
    removedEdges: number;
    modifiedEdges: number;
  };
  nodes: BpmnDiffNodeChange[];
  edges: BpmnDiffEdgeChange[];
}

interface ParsedBpmnSnapshotNode {
  id: string;
  tag: string;
  name: string;
  agentRef: string;
  prompt: string;
  parent: string;
}

interface ParsedBpmnSnapshotEdge {
  id: string;
  source: string;
  target: string;
  name: string;
}

function parseBpmnSnapshot(xml: string): {
  nodes: Map<string, ParsedBpmnSnapshotNode>;
  edges: Map<string, ParsedBpmnSnapshotEdge>;
} {
  xml = normalizeBpmnXml(xml);
  const nodes = new Map<string, ParsedBpmnSnapshotNode>();
  const edges = new Map<string, ParsedBpmnSnapshotEdge>();
  const innerParents = new Map<string, string>();

  const adHocRe = /<bpmn:adHocSubProcess\b([^>]*)>([\s\S]*?)<\/bpmn:adHocSubProcess>/gi;
  let sg: RegExpExecArray | null;
  while ((sg = adHocRe.exec(xml))) {
    const sgAttrs = parseAttrs(sg[1]);
    if (!sgAttrs.id) continue;
    nodes.set(sgAttrs.id, {
      id: sgAttrs.id,
      tag: "adHocSubProcess",
      name: sgAttrs.name ?? "",
      agentRef: sgAttrs["aide:agentRef"] ?? "",
      prompt: sgAttrs["aide:prompt"] ?? "",
      parent: "",
    });
    const innerRe = /<bpmn:(serviceTask|userTask|task|scriptTask)\b([^>]*?)(?:\/>|>)/g;
    let inn: RegExpExecArray | null;
    while ((inn = innerRe.exec(sg[2]))) {
      const a = parseAttrs(inn[2]);
      if (!a.id) continue;
      innerParents.set(a.id, sgAttrs.id);
    }
  }

  const nodeRe =
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|sendTask|receiveTask|exclusiveGateway|inclusiveGateway|parallelGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|subProcess|callActivity)\b([^>]*?)(?:\/>|>)/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id) continue;
    nodes.set(attrs.id, {
      id: attrs.id,
      tag,
      name: attrs.name ?? "",
      agentRef: attrs["aide:agentRef"] ?? "",
      prompt: attrs["aide:prompt"] ?? "",
      parent: innerParents.get(attrs.id) ?? "",
    });
  }

  const edgeRe = /<bpmn:sequenceFlow\b([^>]*?)(?:\/>|>)/g;
  while ((m = edgeRe.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.id) continue;
    edges.set(attrs.id, {
      id: attrs.id,
      source: attrs.sourceRef ?? "",
      target: attrs.targetRef ?? "",
      name: attrs.name ?? "",
    });
  }

  return { nodes, edges };
}

/**
 * Computes a semantic diff between two BPMN 2.0 XML documents (ignoring DI coordinates/formatting).
 * Reports added, removed, and modified nodes (including `aide:agentRef`, `aide:prompt`, and
 * `adHocSubProcess` membership) and sequence flows.
 */
export function diffBpmnXml(baseXml: string, targetXml: string): BpmnDiffResult {
  const base = parseBpmnSnapshot(baseXml);
  const target = parseBpmnSnapshot(targetXml);
  const nodes: BpmnDiffNodeChange[] = [];
  const edges: BpmnDiffEdgeChange[] = [];

  for (const [id, t] of target.nodes.entries()) {
    const b = base.nodes.get(id);
    if (!b) {
      nodes.push({ id, change: "added", tag: t.tag, name: t.name });
      continue;
    }
    const details: string[] = [];
    if (b.tag !== t.tag) details.push(`type: ${b.tag} → ${t.tag}`);
    if (b.name !== t.name) details.push(`name: "${b.name}" → "${t.name}"`);
    if (b.agentRef !== t.agentRef) details.push(`agentRef: "${b.agentRef}" → "${t.agentRef}"`);
    if (b.prompt !== t.prompt) details.push(`prompt changed`);
    if (b.parent !== t.parent) details.push(`parent: "${b.parent}" → "${t.parent}"`);
    if (details.length > 0) {
      nodes.push({ id, change: "modified", tag: t.tag, name: t.name, details });
    }
  }
  for (const [id, b] of base.nodes.entries()) {
    if (!target.nodes.has(id)) {
      nodes.push({ id, change: "removed", tag: b.tag, name: b.name });
    }
  }

  for (const [id, t] of target.edges.entries()) {
    const b = base.edges.get(id);
    if (!b) {
      edges.push({ id, change: "added", source: t.source, target: t.target, name: t.name });
      continue;
    }
    const details: string[] = [];
    if (b.source !== t.source) details.push(`source: ${b.source} → ${t.source}`);
    if (b.target !== t.target) details.push(`target: ${b.target} → ${t.target}`);
    if (b.name !== t.name) details.push(`label: "${b.name}" → "${t.name}"`);
    if (details.length > 0) {
      edges.push({ id, change: "modified", source: t.source, target: t.target, name: t.name, details });
    }
  }
  for (const [id, b] of base.edges.entries()) {
    if (!target.edges.has(id)) {
      edges.push({ id, change: "removed", source: b.source, target: b.target, name: b.name });
    }
  }

  const summary = {
    addedNodes: nodes.filter((n) => n.change === "added").length,
    removedNodes: nodes.filter((n) => n.change === "removed").length,
    modifiedNodes: nodes.filter((n) => n.change === "modified").length,
    addedEdges: edges.filter((e) => e.change === "added").length,
    removedEdges: edges.filter((e) => e.change === "removed").length,
    modifiedEdges: edges.filter((e) => e.change === "modified").length,
  };
  const equal =
    summary.addedNodes === 0 &&
    summary.removedNodes === 0 &&
    summary.modifiedNodes === 0 &&
    summary.addedEdges === 0 &&
    summary.removedEdges === 0 &&
    summary.modifiedEdges === 0;
  return { equal, summary, nodes, edges };
}

export interface BpmnSimulationOptions {
  branchIndex?: number;
  triggerError?: boolean;
  maxSteps?: number;
}

export interface BpmnSimulationResult {
  completed: boolean;
  steps: number;
  visited: string[];
  active: string[];
  endEvents: string[];
  trace: string[];
}

/**
 * Headless deterministic token simulation for BPMN 2.0 XML (dry-run only; never runs agents).
 */
export function simulateBpmnXml(
  xml: string,
  options: BpmnSimulationOptions = {}
): BpmnSimulationResult {
  xml = normalizeBpmnXml(xml);
  const maxSteps = Math.max(1, Math.min(200, options.maxSteps ?? 50));
  const branchIndex = options.branchIndex ?? 0;
  let errorConsumed = false;

  const nodes = new Map<string, { id: string; tag: string; name: string; attachedTo?: string }>();
  const outgoing = new Map<string, Array<{ target: string; name: string }>>();
  const boundaryByHost = new Map<string, string[]>();

  const innerIds = new Set<string>();
  const containerRe = /<bpmn:(adHocSubProcess|subProcess)\b[^>]*>([\s\S]*?)<\/bpmn:\1>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = containerRe.exec(xml))) {
    const innerRe = /<bpmn:(serviceTask|userTask|task|scriptTask|sendTask|receiveTask)\b([^>]*?)(?:\/>|>)/g;
    let inn: RegExpExecArray | null;
    while ((inn = innerRe.exec(cm[2]))) {
      const a = parseAttrs(inn[2]);
      if (a.id) innerIds.add(a.id);
    }
  }

  const nodeRe =
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|sendTask|receiveTask|exclusiveGateway|parallelGateway|inclusiveGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|subProcess|adHocSubProcess|callActivity)\b([^>]*?)(?:\/>|>)/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id || innerIds.has(attrs.id)) continue;
    nodes.set(attrs.id, {
      id: attrs.id,
      tag,
      name: attrs.name || attrs.id,
      attachedTo: attrs.attachedToRef,
    });
    outgoing.set(attrs.id, []);
    if (tag === "boundaryEvent" && attrs.attachedToRef) {
      const list = boundaryByHost.get(attrs.attachedToRef) ?? [];
      list.push(attrs.id);
      boundaryByHost.set(attrs.attachedToRef, list);
    }
  }

  const edgeRe = /<bpmn:sequenceFlow\b([^>]*?)(?:\/>|>)/g;
  while ((m = edgeRe.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.sourceRef || !attrs.targetRef) continue;
    if (!nodes.has(attrs.sourceRef) || !nodes.has(attrs.targetRef)) continue;
    outgoing.get(attrs.sourceRef)!.push({
      target: attrs.targetRef,
      name: attrs.name || attrs.targetRef,
    });
  }

  const start = [...nodes.values()].find((n) => n.tag === "startEvent");
  if (!start) {
    return {
      completed: false,
      steps: 0,
      visited: [],
      active: [],
      endEvents: [],
      trace: ["No startEvent found in BPMN diagram."],
    };
  }

  const active: string[] = [start.id];
  const visited: string[] = [];
  const endEvents: string[] = [];
  const trace: string[] = [`Start token at "${start.name}" (${start.id})`];
  let steps = 0;

  while (active.length > 0 && steps < maxSteps) {
    const curId = active.shift()!;
    const node = nodes.get(curId);
    if (!node) continue;
    if (!visited.includes(curId)) visited.push(curId);
    steps++;

    const boundaries = boundaryByHost.get(curId) ?? [];
    if (options.triggerError && !errorConsumed && boundaries.length > 0) {
      errorConsumed = true;
      const bId = boundaries[0];
      active.unshift(bId);
      trace.push(`Error triggered on "${node.name}" -> boundaryEvent "${nodes.get(bId)?.name || bId}"`);
      continue;
    }

    const outs = outgoing.get(curId) ?? [];
    if (node.tag === "endEvent" || outs.length === 0) {
      if (node.tag === "endEvent" && !endEvents.includes(curId)) endEvents.push(curId);
      trace.push(`Finished at ${node.tag} "${node.name}"`);
      continue;
    }

    if (node.tag === "parallelGateway" || node.tag === "inclusiveGateway") {
      for (const e of outs) {
        if (!active.includes(e.target)) active.push(e.target);
      }
      trace.push(`${node.tag} "${node.name}" -> [${outs.map((e) => e.target).join(", ")}]`);
    } else if (node.tag === "exclusiveGateway" && outs.length > 1) {
      const idx = Math.max(0, Math.min(outs.length - 1, branchIndex));
      const chosen = outs[idx];
      if (!active.includes(chosen.target)) active.unshift(chosen.target);
      trace.push(`Gateway "${node.name}" chose "${chosen.name}" -> ${chosen.target}`);
    } else {
      const next = outs[0];
      if (!active.includes(next.target)) active.push(next.target);
      trace.push(`${node.tag} "${node.name}" -> ${next.target}`);
    }
  }

  return {
    completed: active.length === 0,
    steps,
    visited,
    active,
    endEvents,
    trace,
  };
}

function mdCell(raw: string): string {
  return String(raw ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

/**
 * Generates an engineering Markdown runbook from a BPMN 2.0 XML diagram,
 * embedding a Mermaid flowchart, swimlane ownership, step specifications, and lint status.
 */
export function bpmnXmlToRunbookMarkdown(
  xml: string,
  title?: string,
  knownAgents: string[] = []
): string {
  xml = normalizeBpmnXml(xml);
  const procMatch = /<bpmn:process\b([^>]*)/i.exec(xml);
  const procAttrs = procMatch ? parseAttrs(procMatch[1]) : {};
  const docTitle = title || procAttrs.name || procAttrs.id || "BPMN Process Runbook";
  const lint = lintBpmnXml(xml, knownAgents);
  const mermaid = bpmnXmlToMermaid(xml).trimEnd();

  const lines: string[] = [
    `# ${docTitle}`,
    "",
    `- **Process ID**: \`${procAttrs.id || "unknown"}\``,
    `- **Lint Status**: ${lint.valid ? "PASS" : "FAIL"} (${lint.errors} error(s), ${lint.warnings} warning(s))`,
    "",
    "## Flow Diagram",
    "",
    "```mermaid",
    mermaid,
    "```",
    "",
  ];

  const laneRe = /<bpmn:lane\b([^>]*)>([\s\S]*?)<\/bpmn:lane>/gi;
  const lanes: Array<{ name: string; refs: string[] }> = [];
  let lm: RegExpExecArray | null;
  while ((lm = laneRe.exec(xml))) {
    const la = parseAttrs(lm[1]);
    const refs: string[] = [];
    const rfRe = /<bpmn:flowNodeRef>([^<]+)<\/bpmn:flowNodeRef>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rfRe.exec(lm[2]))) refs.push(rm[1].trim());
    lanes.push({ name: la.name || la.id || "Lane", refs });
  }
  if (lanes.length > 0) {
    lines.push("## Swimlanes / Ownership", "", "| Lane | Steps |", "| --- | --- |");
    for (const lane of lanes) {
      lines.push(`| ${mdCell(lane.name)} | ${lane.refs.map((r) => `\`${mdCell(r)}\``).join(", ")} |`);
    }
    lines.push("");
  }

  lines.push(
    "## Step Specifications",
    "",
    "| ID | Type | Name | Binding / Target | Resilience & Governance |",
    "| --- | --- | --- | --- | --- |"
  );

  const nodeRe =
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|sendTask|receiveTask|exclusiveGateway|parallelGateway|inclusiveGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|subProcess|adHocSubProcess|callActivity)\b([^>]*?)(?:\/>|>)/g;
  let nm: RegExpExecArray | null;
  while ((nm = nodeRe.exec(xml))) {
    const tag = nm[1];
    const attrs = parseAttrs(nm[2]);
    if (!attrs.id) continue;
    const bindingParts: string[] = [];
    if (attrs["aide:agentRef"]) bindingParts.push(`agent=\`${attrs["aide:agentRef"]}\``);
    if (attrs["aide:prompt"]) bindingParts.push(`prompt (${attrs["aide:prompt"].length} chars)`);
    if (attrs["aide:endpoint"]) bindingParts.push(`endpoint=\`${attrs["aide:endpoint"]}\``);
    if (attrs["aide:topic"]) bindingParts.push(`topic=\`${attrs["aide:topic"]}\``);
    if (attrs["aide:command"]) bindingParts.push(`cmd=\`${attrs["aide:command"]}\``);
    if (attrs["aide:runtime"]) bindingParts.push(`runtime=\`${attrs["aide:runtime"]}\``);
    if (attrs.attachedToRef) bindingParts.push(`attachedTo=\`${attrs.attachedToRef}\``);

    const govParts: string[] = [];
    if (attrs["aide:maxRetries"]) govParts.push(`retries=${attrs["aide:maxRetries"]}`);
    if (attrs["aide:timeoutMs"]) govParts.push(`timeout=${attrs["aide:timeoutMs"]}ms`);
    if (attrs["aide:dlq"]) govParts.push(`dlq=\`${attrs["aide:dlq"]}\``);
    if (attrs["aide:piiPolicy"]) govParts.push(`pii=${attrs["aide:piiPolicy"]}`);
    if (attrs["aide:approvalRole"]) govParts.push(`role=\`${attrs["aide:approvalRole"]}\``);
    if (attrs["aide:slaMs"]) govParts.push(`sla=${attrs["aide:slaMs"]}ms`);
    if (attrs["aide:outputSchema"]) govParts.push(`schema=\`${attrs["aide:outputSchema"]}\``);

    lines.push(
      `| \`${mdCell(attrs.id)}\` | ${tag} | ${mdCell(attrs.name || "")} | ${mdCell(bindingParts.join(", ") || "—")} | ${mdCell(govParts.join(", ") || "—")} |`
    );
  }
  lines.push("");

  if (lint.issues.length > 0) {
    lines.push("## Lint Findings", "");
    for (const i of lint.issues) {
      lines.push(`- **${i.severity.toUpperCase()}** \`${i.rule}\`${i.elementId ? ` (\`${i.elementId}\`)` : ""}: ${i.message}`);
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

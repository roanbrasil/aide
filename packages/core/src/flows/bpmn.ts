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
  tag: "startEvent" | "endEvent" | "serviceTask" | "userTask" | "exclusiveGateway" | "intermediateThrowEvent";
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

function renderBpmnXml(processId: string, processName: string, nodes: DiagramNode[], edges: DiagramEdge[]): string {
  const pid = safeId(processId);
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<bpmn:definitions xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"`,
    `  xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"`,
    `  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"`,
    `  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC"`,
    `  xmlns:di="http://www.omg.org/spec/DD/20100524/DI"`,
    `  xmlns:aide="https://aide-ide.dev/schema/bpmn"`,
    `  id="Definitions_${pid}"`,
    `  targetNamespace="https://aide-ide.dev/bpmn">`,
    `  <bpmn:process id="Process_${pid}" name="${xmlEscape(processName)}" isExecutable="true">`,
  ];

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
    const x1 = s.x + s.width;
    const y1 = Math.round(s.y + s.height / 2);
    const x2 = t.x;
    const y2 = Math.round(t.y + t.height / 2);
    lines.push(
      `      <bpmndi:BPMNEdge id="${e.id}_di" bpmnElement="${e.id}">`,
      `        <di:waypoint x="${x1}" y="${y1}" />`,
      `        <di:waypoint x="${x2}" y="${y2}" />`,
      `      </bpmndi:BPMNEdge>`
    );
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
  if (tag === "startEvent" || tag === "endEvent" || tag === "intermediateThrowEvent") return { width: 36, height: 36 };
  if (tag === "exclusiveGateway") return { width: 50, height: 50 };
  return { width: 120, height: 80 };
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
  const tagMap: Record<string, FlowNodeType> = {
    startEvent: "trigger",
    serviceTask: "action",
    task: "action",
    scriptTask: "action",
    userTask: "human_approval",
    exclusiveGateway: "condition",
    inclusiveGateway: "condition",
    intermediateThrowEvent: "error_handler",
  };

  const nodes: FlowNode[] = [];
  const nodeRe = /<bpmn:(startEvent|serviceTask|task|scriptTask|userTask|exclusiveGateway|inclusiveGateway|intermediateThrowEvent)\b([^>]*?)(?:\/>|>)/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id) continue;
    const explicitType = attrs["aide:nodeType"] as FlowNodeType | undefined;
    const type: FlowNodeType = explicitType ?? tagMap[tag] ?? "action";
    nodes.push({
      id: attrs.id,
      type,
      label: attrs.name || attrs.id,
      ...(attrs["aide:action"] ? { action: attrs["aide:action"] } : type === "action" ? { action: "log" } : {}),
      ...(attrs["aide:expression"] ? { expression: attrs["aide:expression"] } : {}),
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

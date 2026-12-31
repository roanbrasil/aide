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
    | "exclusiveGateway"
    | "intermediateThrowEvent"
    | "adHocSubProcess";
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
  const adHocRe = /<bpmn:adHocSubProcess\b[^>]*>([\s\S]*?)<\/bpmn:adHocSubProcess>/gi;
  let adHocMatch: RegExpExecArray | null;
  while ((adHocMatch = adHocRe.exec(xml))) {
    const body = adHocMatch[1];
    const innerRe = /<bpmn:(serviceTask|userTask|task|scriptTask)\b([^>]*?)(?:\/>|>)/g;
    let inner: RegExpExecArray | null;
    while ((inner = innerRe.exec(body))) {
      const attrs = parseAttrs(inner[2]);
      if (attrs.id) innerToolIds.add(attrs.id);
    }
  }

  const nodeRe =
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|exclusiveGateway|inclusiveGateway|intermediateThrowEvent|adHocSubProcess)\b([^>]*?)(?:\/>|>)/g;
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

    if (["serviceTask", "userTask", "task", "exclusiveGateway", "adHocSubProcess"].includes(tag) && !name) {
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
      if (agentRef && prompt) {
        issues.push({
          elementId: attrs.id,
          severity: "error",
          rule: "ambiguous-agent-binding",
          message: `"${name || attrs.id}" sets both aide:agentRef and aide:prompt; keep only one.`,
        });
      } else if (!agentRef && !prompt) {
        issues.push({
          elementId: attrs.id,
          severity: "error",
          rule: "unassigned-agent-task",
          message: `ServiceTask "${name || attrs.id}" needs aide:agentRef or aide:prompt.`,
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
    if (n.tag !== "startEvent" && n.incoming === 0) {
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

export interface BpmnTemplateInfo {
  id: "hitl-review" | "model-compare" | "error-fallback" | "agent-toolbox";
  name: string;
  description: string;
}

export const BPMN_TEMPLATES: BpmnTemplateInfo[] = [
  {
    id: "hitl-review",
    name: "HITL Agent Review",
    description: "Agent analysis gated by ExclusiveGateway confidence check and Human UserTask approval",
  },
  {
    id: "model-compare",
    name: "Multi-Model A/B Compare",
    description: "Prompt comparison ServiceTask across 1–4 models followed by human selection gate",
  },
  {
    id: "error-fallback",
    name: "Primary + Escalation Agent",
    description: "Two-agent orchestration with ExclusiveGateway escalation and human review",
  },
  {
    id: "agent-toolbox",
    name: "Agent Toolbox (Ad-hoc Subprocess)",
    description: "Camunda 8-style adHocSubProcess (~) bounding the tools an AI agent may invoke before HITL review",
  },
];

/**
 * Generates a bpmn-js-ready BPMN 2.0 XML starter template using `urn:aide:bpmn:v1` bindings
 * so it opens cleanly with zero import warnings in Process Studio.
 */
export function createBpmnTemplateXml(
  templateId: BpmnTemplateInfo["id"],
  agentId = "primary-agent"
): string {
  const safeAgent = xmlEscape(agentId);
  let nodes: DiagramNode[];
  let edges: DiagramEdge[];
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

  return renderBpmnXml(templateId, name, nodes, edges).replace(
    'xmlns:aide="https://aide-ide.dev/schema/bpmn"',
    'xmlns:aide="urn:aide:bpmn:v1"'
  );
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
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|exclusiveGateway|inclusiveGateway|intermediateThrowEvent)\b([^>]*?)(?:\/>|>)/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id || innerIds.has(attrs.id)) continue;
    const id = safeId(attrs.id);
    const label = mermaidLabel(attrs.name || attrs.id);
    const agentRef = attrs["aide:agentRef"] ? ` (${mermaidLabel(attrs["aide:agentRef"])})` : "";
    if (tag === "startEvent" || tag === "endEvent" || tag === "intermediateThrowEvent") {
      lines.push(`  ${id}(("${label}"))`);
    } else if (tag === "exclusiveGateway" || tag === "inclusiveGateway") {
      lines.push(`  ${id}{"${label}"}`);
    } else if (tag === "userTask") {
      lines.push(`  ${id}[/"${label} (HITL)"/]`);
    } else {
      lines.push(`  ${id}["${label}${agentRef}"]`);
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
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|exclusiveGateway|inclusiveGateway|parallelGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|subProcess)\b([^>]*?)(?:\/>|>)/g;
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

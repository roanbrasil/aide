import { parse as parseYaml } from "yaml";
import { createBpmnTemplateXml, layoutBpmnNodes, lintBpmnXml } from "./bpmn.js";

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

interface RawNode {
  id: string;
  name: string;
  tag:
    | "startEvent"
    | "endEvent"
    | "serviceTask"
    | "userTask"
    | "sendTask"
    | "receiveTask"
    | "parallelGateway"
    | "exclusiveGateway";
  attrs?: Record<string, string>;
}

interface RawEdge {
  id: string;
  source: string;
  target: string;
  name?: string;
}

function serializeImportedBpmn(processId: string, processName: string, rawNodes: RawNode[], edges: RawEdge[]): string {
  const pid = safeId(processId);
  const laidOut = layoutBpmnNodes(rawNodes, edges);
  const byId = new Map(laidOut.map((n) => [n.id, n]));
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
  for (const n of laidOut) {
    const extra = n.attrs
      ? " " +
        Object.entries(n.attrs)
          .map(([k, v]) => `${k}="${xmlEscape(v)}"`)
          .join(" ")
      : "";
    lines.push(`    <bpmn:${n.tag} id="${n.id}" name="${xmlEscape(n.name)}"${extra} />`);
  }
  for (const e of edges) {
    const nm = e.name ? ` name="${xmlEscape(e.name)}"` : "";
    lines.push(`    <bpmn:sequenceFlow id="${e.id}" sourceRef="${e.source}" targetRef="${e.target}"${nm} />`);
  }
  lines.push(
    `  </bpmn:process>`,
    `  <bpmndi:BPMNDiagram id="BPMNDiagram_${pid}">`,
    `    <bpmndi:BPMNPlane id="BPMNPlane_${pid}" bpmnElement="Process_${pid}">`
  );
  for (const n of laidOut) {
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

/**
 * Converts an OpenAPI 3.x YAML/JSON specification into a lint-clean BPMN 2.0 XML diagram (`urn:aide:bpmn:v1`).
 */
export function openApiToBpmnXml(rawSpec: string): string {
  const doc = parseYaml(rawSpec) as Record<string, unknown> | null;
  if (!doc || typeof doc !== "object" || !doc.paths || typeof doc.paths !== "object") {
    throw new Error("Invalid OpenAPI spec: missing `paths` object.");
  }
  const info = (doc.info ?? {}) as Record<string, unknown>;
  const title = typeof info.title === "string" && info.title.trim() ? info.title.trim() : "OpenAPI Process";
  const paths = doc.paths as Record<string, Record<string, unknown>>;

  const ops: RawNode[] = [];
  for (const [route, methods] of Object.entries(paths)) {
    if (!methods || typeof methods !== "object") continue;
    for (const [method, meta] of Object.entries(methods)) {
      const m = method.toUpperCase();
      if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(m)) continue;
      const op = (meta ?? {}) as Record<string, unknown>;
      const id = safeId(typeof op.operationId === "string" ? op.operationId : `${m}_${route}`);
      const label = typeof op.summary === "string" && op.summary.trim() ? op.summary.trim() : `${m} ${route}`;
      const attrs: Record<string, string> = {
        "aide:endpoint": `${m} ${route}`,
        "aide:method": m,
      };
      if (op["x-aide-timeout-ms"] !== undefined) attrs["aide:timeoutMs"] = String(op["x-aide-timeout-ms"]);
      if (op["x-aide-max-retries"] !== undefined) attrs["aide:maxRetries"] = String(op["x-aide-max-retries"]);
      if (typeof op["x-aide-pii-policy"] === "string") attrs["aide:piiPolicy"] = op["x-aide-pii-policy"];
      if (typeof op["x-aide-output-schema"] === "string") attrs["aide:outputSchema"] = op["x-aide-output-schema"];
      ops.push({ id, name: label, tag: "serviceTask", attrs });
    }
  }
  if (ops.length === 0) {
    throw new Error("OpenAPI spec contains no HTTP operations under `paths`.");
  }

  const nodes: RawNode[] = [{ id: "Start_1", name: "API Trigger", tag: "startEvent" }, ...ops];
  if (ops.length >= 2) {
    nodes.push({ id: "Task_Review", name: "API Owner Review", tag: "userTask", attrs: { "aide:approvalRole": "api-owner" } });
  }
  nodes.push({ id: "End_1", name: "Done", tag: "endEvent" });

  const edges: RawEdge[] = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    edges.push({ id: `Flow_${i + 1}`, source: nodes[i].id, target: nodes[i + 1].id });
  }
  return serializeImportedBpmn(safeId(title), title, nodes, edges);
}

/**
 * Converts an AsyncAPI 2.x/3.x YAML/JSON specification into a lint-clean BPMN 2.0 XML diagram (`urn:aide:bpmn:v1`).
 */
export function asyncApiToBpmnXml(rawSpec: string): string {
  const doc = parseYaml(rawSpec) as Record<string, unknown> | null;
  if (!doc || typeof doc !== "object" || !doc.channels || typeof doc.channels !== "object") {
    throw new Error("Invalid AsyncAPI spec: missing `channels` object.");
  }
  const info = (doc.info ?? {}) as Record<string, unknown>;
  const title = typeof info.title === "string" && info.title.trim() ? info.title.trim() : "AsyncAPI Process";
  const channels = doc.channels as Record<string, Record<string, unknown>>;
  const operations = (doc.operations ?? {}) as Record<string, Record<string, unknown>>;

  const taskNodes: RawNode[] = [];
  if (Object.keys(operations).length > 0) {
    for (const [opId, op] of Object.entries(operations)) {
      const action = op?.action === "send" || op?.action === "publish" ? "sendTask" : "receiveTask";
      const ref = (op?.channel as { $ref?: string } | undefined)?.$ref ?? "";
      const chKey = ref.split("/").pop() ?? "";
      const ch = channels[chKey] ?? {};
      const topic = typeof ch.address === "string" ? ch.address : chKey || opId;
      const attrs: Record<string, string> = { "aide:topic": topic };
      if (typeof ch["x-aide-dlq"] === "string") attrs["aide:dlq"] = ch["x-aide-dlq"];
      if (op["x-aide-max-retries"] !== undefined) attrs["aide:maxRetries"] = String(op["x-aide-max-retries"]);
      if (op["x-aide-backoff-ms"] !== undefined) attrs["aide:backoffMs"] = String(op["x-aide-backoff-ms"]);
      taskNodes.push({
        id: safeId(opId),
        name: typeof op?.summary === "string" && op.summary.trim() ? op.summary.trim() : opId,
        tag: action,
        attrs,
      });
    }
  } else {
    for (const [chName, ch] of Object.entries(channels)) {
      const topic = typeof ch?.address === "string" ? ch.address : chName;
      const attrs: Record<string, string> = { "aide:topic": topic };
      if (typeof ch?.["x-aide-dlq"] === "string") attrs["aide:dlq"] = ch["x-aide-dlq"];
      taskNodes.push({
        id: safeId(chName),
        name: typeof ch?.description === "string" && ch.description.trim() ? ch.description.trim() : `Channel ${topic}`,
        tag: ch?.publish ? "sendTask" : "receiveTask",
        attrs,
      });
    }
  }

  if (taskNodes.length === 0) {
    throw new Error("AsyncAPI spec contains no channels or operations.");
  }

  const nodes: RawNode[] = [{ id: "Start_1", name: "Event Trigger", tag: "startEvent" }];
  const edges: RawEdge[] = [];
  if (taskNodes.length === 1) {
    nodes.push(taskNodes[0], { id: "End_1", name: "Done", tag: "endEvent" });
    edges.push(
      { id: "Flow_1", source: "Start_1", target: taskNodes[0].id },
      { id: "Flow_2", source: taskNodes[0].id, target: "End_1" }
    );
  } else {
    nodes.push(
      { id: "Gw_FanOut", name: "Dispatch", tag: "parallelGateway" },
      ...taskNodes,
      { id: "Gw_Join", name: "Sync", tag: "parallelGateway" },
      { id: "End_1", name: "Processed", tag: "endEvent" }
    );
    edges.push({ id: "Flow_1", source: "Start_1", target: "Gw_FanOut" });
    let idx = 2;
    for (const t of taskNodes) {
      edges.push({ id: `Flow_${idx++}`, source: "Gw_FanOut", target: t.id });
      edges.push({ id: `Flow_${idx++}`, source: t.id, target: "Gw_Join" });
    }
    edges.push({ id: `Flow_${idx}`, source: "Gw_Join", target: "End_1" });
  }
  return serializeImportedBpmn(safeId(title), title, nodes, edges);
}

/** Auto-detects OpenAPI vs AsyncAPI YAML/JSON and imports it into BPMN 2.0 XML. */
export function specToBpmnXml(rawSpec: string): { kind: "openapi" | "asyncapi"; xml: string; lint: ReturnType<typeof lintBpmnXml> } {
  const doc = parseYaml(rawSpec) as Record<string, unknown> | null;
  if (!doc || typeof doc !== "object") {
    throw new Error("Invalid spec: expected YAML or JSON object.");
  }
  const kind: "openapi" | "asyncapi" = doc.asyncapi ? "asyncapi" : "openapi";
  const xml = kind === "asyncapi" ? asyncApiToBpmnXml(rawSpec) : openApiToBpmnXml(rawSpec);
  return { kind, xml, lint: lintBpmnXml(xml) };
}

export { createBpmnTemplateXml };

import { stringify as stringifyYaml } from "yaml";

export type BpmnCodegenTarget = "gha" | "asyncapi" | "openapi" | "langgraph" | "k8s" | "chaski";

interface ParsedEl {
  id: string;
  tag: string;
  name: string;
  attrs: Record<string, string>;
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

function slugId(raw: string): string {
  return String(raw || "job")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^[^A-Za-z_]+/, "j_")
    .toLowerCase();
}

function parseBpmnGraph(xml: string): {
  processId: string;
  processName: string;
  nodes: Map<string, ParsedEl>;
  incoming: Map<string, string[]>;
  outgoing: Map<string, string[]>;
} {
  const procMatch = /<bpmn:process\b([^>]*)/i.exec(xml);
  const procAttrs = procMatch ? parseAttrs(procMatch[1]) : {};
  const nodes = new Map<string, ParsedEl>();
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();

  const nodeRe =
    /<bpmn:(startEvent|endEvent|serviceTask|userTask|task|scriptTask|sendTask|receiveTask|exclusiveGateway|parallelGateway|inclusiveGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|subProcess|adHocSubProcess|callActivity)\b([^>]*?)(?:\/>|>)/g;
  let m: RegExpExecArray | null;
  while ((m = nodeRe.exec(xml))) {
    const tag = m[1];
    const attrs = parseAttrs(m[2]);
    if (!attrs.id) continue;
    nodes.set(attrs.id, { id: attrs.id, tag, name: attrs.name || attrs.id, attrs });
    incoming.set(attrs.id, []);
    outgoing.set(attrs.id, []);
  }

  const edgeRe = /<bpmn:sequenceFlow\b([^>]*?)(?:\/>|>)/g;
  while ((m = edgeRe.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (!attrs.sourceRef || !attrs.targetRef) continue;
    if (!nodes.has(attrs.sourceRef) || !nodes.has(attrs.targetRef)) continue;
    outgoing.get(attrs.sourceRef)!.push(attrs.targetRef);
    incoming.get(attrs.targetRef)!.push(attrs.sourceRef);
  }

  return {
    processId: procAttrs.id || "bpmn-process",
    processName: procAttrs.name || procAttrs.id || "BPMN Process",
    nodes,
    incoming,
    outgoing,
  };
}

/** Resolves upstream task job IDs across transparent gateways/events. */
function upstreamJobIds(
  nodeId: string,
  taskIds: Set<string>,
  incoming: Map<string, string[]>
): string[] {
  const result = new Set<string>();
  const seen = new Set<string>();
  const stack = [...(incoming.get(nodeId) ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    if (taskIds.has(cur)) {
      result.add(slugId(cur));
    } else {
      for (const prev of incoming.get(cur) ?? []) stack.push(prev);
    }
  }
  return [...result];
}

/**
 * Generates a real, runnable GitHub Actions workflow YAML from a BPMN 2.0 XML diagram.
 * Maps `parallelGateway` fan-out/join into `needs:` dependencies, `userTask` into
 * protected `environment:` approval gates, and `scriptTask` into shell steps.
 */
export function bpmnXmlToGitHubActionsYaml(xml: string): string {
  const { processName, nodes, incoming } = parseBpmnGraph(xml);
  const taskTags = new Set([
    "serviceTask",
    "scriptTask",
    "userTask",
    "sendTask",
    "receiveTask",
    "callActivity",
    "task",
  ]);
  const taskNodes = [...nodes.values()].filter((n) => taskTags.has(n.tag));
  const taskIds = new Set(taskNodes.map((n) => n.id));
  const jobs: Record<string, Record<string, unknown>> = {};

  for (const n of taskNodes) {
    const jobKey = slugId(n.id);
    const needs = upstreamJobIds(n.id, taskIds, incoming).filter((k) => k !== jobKey);
    const steps: Array<Record<string, unknown>> = [{ uses: "actions/checkout@v4" }];

    if (n.tag === "scriptTask") {
      const cmd = n.attrs["aide:command"] || `echo "Run ${n.name}"`;
      const rt = n.attrs["aide:runtime"];
      if (rt === "node") steps.push({ uses: "actions/setup-node@v4", with: { "node-version": 20 } });
      if (rt === "python") steps.push({ uses: "actions/setup-python@v5", with: { "python-version": "3.11" } });
      steps.push({ name: n.name, run: cmd });
    } else if (n.tag === "serviceTask" && n.attrs["aide:endpoint"]) {
      steps.push({
        name: n.name,
        run: `echo "Invoke ${n.attrs["aide:endpoint"]}"`,
      });
    } else if (n.tag === "serviceTask" && n.attrs["aide:agentRef"]) {
      steps.push({
        name: n.name,
        run: `aide run ${n.attrs["aide:agentRef"]}`,
      });
    } else if (n.tag === "userTask") {
      steps.push({
        name: `Approved: ${n.name}`,
        run: `echo "Human approval granted (${n.attrs["aide:approvalRole"] || "reviewer"})"`,
      });
    } else {
      steps.push({
        name: n.name,
        run: `echo "Step ${n.id}: ${n.name}"`,
      });
    }

    const job: Record<string, unknown> = {
      name: n.name,
      "runs-on": "ubuntu-latest",
      ...(needs.length > 0 ? { needs } : {}),
      ...(n.tag === "userTask"
        ? { environment: n.attrs["aide:approvalRole"] || "production-approval" }
        : {}),
      ...(n.attrs["aide:timeoutMs"]
        ? { "timeout-minutes": Math.max(1, Math.ceil(Number(n.attrs["aide:timeoutMs"]) / 60000)) }
        : {}),
      steps,
    };
    jobs[jobKey] = job;
  }

  return stringifyYaml({
    name: processName,
    on: {
      workflow_dispatch: null,
      push: { branches: ["main"] },
    },
    jobs,
  });
}

/**
 * Generates an AsyncAPI 3.0 YAML specification from BPMN `sendTask`/`receiveTask` nodes
 * carrying `aide:topic` / `aide:eventType` / `aide:dlq` metadata.
 */
export function bpmnXmlToAsyncApiYaml(xml: string): string {
  const { processId, processName, nodes } = parseBpmnGraph(xml);
  const channels: Record<string, Record<string, unknown>> = {};
  const operations: Record<string, Record<string, unknown>> = {};

  for (const n of nodes.values()) {
    if (n.tag !== "sendTask" && n.tag !== "receiveTask") continue;
    const topic = n.attrs["aide:topic"] || `${slugId(n.id)}.events`;
    const chKey = slugId(topic);
    const eventType = n.attrs["aide:eventType"] || `${n.id}Event`;
    if (!channels[chKey]) {
      channels[chKey] = {
        address: topic,
        messages: {
          [eventType]: {
            name: eventType,
            summary: n.name,
          },
        },
        ...(n.attrs["aide:dlq"] ? { "x-aide-dlq": n.attrs["aide:dlq"] } : {}),
      };
    }
    operations[slugId(n.id)] = {
      action: n.tag === "sendTask" ? "send" : "receive",
      channel: { $ref: `#/channels/${chKey}` },
      summary: n.name,
      ...(n.attrs["aide:maxRetries"] ? { "x-aide-max-retries": Number(n.attrs["aide:maxRetries"]) } : {}),
      ...(n.attrs["aide:backoffMs"] ? { "x-aide-backoff-ms": Number(n.attrs["aide:backoffMs"]) } : {}),
    };
  }

  return stringifyYaml({
    asyncapi: "3.0.0",
    info: {
      title: processName,
      version: "1.0.0",
      description: `Generated from BPMN process ${processId} by AIDE`,
    },
    channels,
    operations,
  });
}

/**
 * Generates an OpenAPI 3.1 YAML specification from BPMN `serviceTask` nodes
 * carrying `aide:endpoint` metadata (e.g. `POST /payments/charge`).
 */
export function bpmnXmlToOpenApiYaml(xml: string): string {
  const { processId, processName, nodes } = parseBpmnGraph(xml);
  const paths: Record<string, Record<string, unknown>> = {};

  for (const n of nodes.values()) {
    const endpoint = n.attrs["aide:endpoint"];
    if (!endpoint) continue;
    const match = /^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)$/i.exec(endpoint.trim());
    const method = (match ? match[1] : n.attrs["aide:method"] || "POST").toLowerCase();
    const route = match ? match[2] : endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
    if (!paths[route]) paths[route] = {};
    paths[route][method] = {
      operationId: slugId(n.id),
      summary: n.name,
      responses: {
        "200": { description: "OK" },
      },
      ...(n.attrs["aide:timeoutMs"] ? { "x-aide-timeout-ms": Number(n.attrs["aide:timeoutMs"]) } : {}),
      ...(n.attrs["aide:maxRetries"] ? { "x-aide-max-retries": Number(n.attrs["aide:maxRetries"]) } : {}),
      ...(n.attrs["aide:piiPolicy"] ? { "x-aide-pii-policy": n.attrs["aide:piiPolicy"] } : {}),
      ...(n.attrs["aide:outputSchema"] ? { "x-aide-output-schema": n.attrs["aide:outputSchema"] } : {}),
    };
  }

  return stringifyYaml({
    openapi: "3.1.0",
    info: {
      title: processName,
      version: "1.0.0",
      description: `Generated from BPMN process ${processId} by AIDE`,
    },
    paths,
  });
}

/**
 * Generates a runnable Python LangGraph `StateGraph` skeleton from a BPMN 2.0 XML diagram.
 * Maps `exclusiveGateway` to `add_conditional_edges` and `userTask` to `interrupt_before` HITL gates.
 */
export function bpmnXmlToLangGraphPython(xml: string): string {
  const { processId, processName, nodes, outgoing } = parseBpmnGraph(xml);
  const taskTags = new Set([
    "serviceTask",
    "scriptTask",
    "userTask",
    "sendTask",
    "receiveTask",
    "callActivity",
    "task",
  ]);
  const taskNodes = [...nodes.values()].filter((n) => taskTags.has(n.tag));
  const hitlNodes: string[] = [];

  const pyLines: string[] = [
    `"""Generated LangGraph workflow for: ${processName} (${processId})."""`,
    `from typing import Any, TypedDict`,
    `from langgraph.graph import END, StateGraph`,
    ``,
    ``,
    `class WorkflowState(TypedDict, total=False):`,
    `    payload: dict[str, Any]`,
    `    last_step: str`,
    `    error: str`,
    ``,
  ];

  for (const n of taskNodes) {
    const fn = slugId(n.id);
    if (n.tag === "userTask") hitlNodes.push(fn);
    const meta = n.attrs["aide:agentRef"]
      ? `agent=${n.attrs["aide:agentRef"]}`
      : n.attrs["aide:endpoint"]
      ? `endpoint=${n.attrs["aide:endpoint"]}`
      : n.attrs["aide:topic"]
      ? `topic=${n.attrs["aide:topic"]}`
      : n.attrs["aide:command"]
      ? `cmd=${n.attrs["aide:command"]}`
      : n.tag;
    const safeMeta = meta.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const safeName = n.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    pyLines.push(
      ``,
      `def ${fn}(state: WorkflowState) -> WorkflowState:`,
      `    """${safeName} (${safeMeta})."""`,
      `    return {**state, "last_step": "${fn}"}`,
      ``
    );
  }

  // Router functions for ExclusiveGateways with >1 outgoing edges
  const routers = [...nodes.values()].filter(
    (n) => n.tag === "exclusiveGateway" && (outgoing.get(n.id) ?? []).length > 1
  );
  for (const gw of routers) {
    const fn = `route_${slugId(gw.id)}`;
    const outs = outgoing.get(gw.id) ?? [];
    const safeGwName = gw.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    pyLines.push(``, `def ${fn}(state: WorkflowState) -> str:`, `    """Branch router for ${safeGwName}."""`);
    for (const tgtId of outs) {
      const tgtNode = nodes.get(tgtId);
      const targetSym = tgtNode?.tag === "endEvent" ? "END" : `"${slugId(tgtId)}"`;
      pyLines.push(`    if state.get("route") == "${slugId(tgtId)}":`, `        return ${targetSym}`);
    }
    const fallbackNode = nodes.get(outs[0]);
    const fallbackSym = fallbackNode?.tag === "endEvent" ? "END" : `"${slugId(outs[0])}"`;
    pyLines.push(`    return ${fallbackSym}`, ``);
  }

  pyLines.push(``, `def build_graph(checkpointer: Any = None):`, `    builder = StateGraph(WorkflowState)`);
  for (const n of taskNodes) {
    const fn = slugId(n.id);
    pyLines.push(`    builder.add_node("${fn}", ${fn})`);
  }

  const startNode = [...nodes.values()].find((n) => n.tag === "startEvent");
  if (startNode) {
    const firstTargets = (outgoing.get(startNode.id) ?? []).filter((id) => nodes.has(id));
    if (firstTargets[0]) {
      pyLines.push(`    builder.set_entry_point("${slugId(firstTargets[0])}")`);
    }
  }

  const routerSet = new Set(routers.map((r) => r.id));
  for (const n of taskNodes) {
    const src = slugId(n.id);
    for (const tgtId of outgoing.get(n.id) ?? []) {
      const tgt = nodes.get(tgtId);
      if (!tgt) continue;
      if (tgt.tag === "endEvent") {
        pyLines.push(`    builder.add_edge("${src}", END)`);
      } else if (routerSet.has(tgtId)) {
        const dests = (outgoing.get(tgtId) ?? []).map((d) =>
          nodes.get(d)?.tag === "endEvent" ? "END" : `"${slugId(d)}"`
        );
        pyLines.push(`    builder.add_conditional_edges("${src}", route_${slugId(tgtId)}, [${dests.join(", ")}])`);
      } else if (taskNodes.some((t) => t.id === tgtId)) {
        pyLines.push(`    builder.add_edge("${src}", "${slugId(tgtId)}")`);
      }
    }
  }

  if (hitlNodes.length > 0) {
    pyLines.push(
      `    return builder.compile(checkpointer=checkpointer, interrupt_before=[${hitlNodes.map((h) => `"${h}"`).join(", ")}])`
    );
  } else {
    pyLines.push(`    return builder.compile(checkpointer=checkpointer)`);
  }
  pyLines.push(``);
  return pyLines.join("\n");
}

/**
 * Generates a hardened Kubernetes `Job` YAML manifest from a BPMN 2.0 XML diagram.
 * Derives `backoffLimit` from `aide:maxRetries` and `activeDeadlineSeconds` from `aide:timeoutMs`.
 */
export function bpmnXmlToKubernetesManifestYaml(xml: string): string {
  const { processId, processName, nodes } = parseBpmnGraph(xml);
  const nameSlug = slugId(processId).replace(/_/g, "-").slice(0, 48);
  const scriptTasks = [...nodes.values()].filter((n) => n.tag === "scriptTask");
  const maxRetries = Math.max(
    0,
    ...[...nodes.values()].map((n) => Number(n.attrs["aide:maxRetries"] ?? 0)).filter((v) => Number.isFinite(v))
  );
  const maxTimeoutMs = Math.max(
    60000,
    ...[...nodes.values()].map((n) => Number(n.attrs["aide:timeoutMs"] ?? 0)).filter((v) => Number.isFinite(v))
  );

  const containers = (scriptTasks.length > 0 ? scriptTasks : [...nodes.values()].filter((n) => n.tag === "serviceTask")).slice(0, 8).map((n) => ({
    name: slugId(n.id).replace(/_/g, "-").slice(0, 48),
    image:
      n.attrs["aide:runtime"] === "python"
        ? "python:3.11-slim"
        : n.attrs["aide:runtime"] === "node"
        ? "node:20-alpine"
        : "alpine:3.20",
    command: ["/bin/sh", "-c", n.attrs["aide:command"] || `echo "Run ${n.name}"`],
    securityContext: {
      runAsNonRoot: true,
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
    },
  }));

  return stringifyYaml({
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: {
      name: nameSlug,
      annotations: {
        "aide.dev/process-name": processName,
        "aide.dev/bpmn-namespace": "urn:aide:bpmn:v1",
      },
    },
    spec: {
      backoffLimit: maxRetries || 3,
      activeDeadlineSeconds: Math.ceil(maxTimeoutMs / 1000),
      template: {
        spec: {
          restartPolicy: "Never",
          automountServiceAccountToken: false,
          containers:
            containers.length > 0
              ? containers
              : [
                  {
                    name: "runner",
                    image: "alpine:3.20",
                    command: ["/bin/sh", "-c", `echo "Execute ${processName}"`],
                    securityContext: {
                      runAsNonRoot: true,
                      allowPrivilegeEscalation: false,
                      readOnlyRootFilesystem: true,
                    },
                  },
                ],
        },
      },
    },
  });
}

/**
 * Generates a Chaski event-driven topology YAML specification from BPMN `sendTask`/`receiveTask` nodes.
 */
export function bpmnXmlToChaskiSpecYaml(xml: string): string {
  const { processId, processName, nodes } = parseBpmnGraph(xml);
  const topicsMap = new Map<string, { name: string; dlq?: string; eventTypes: string[] }>();
  const producers: Array<Record<string, unknown>> = [];
  const consumers: Array<Record<string, unknown>> = [];

  for (const n of nodes.values()) {
    if (n.tag !== "sendTask" && n.tag !== "receiveTask") continue;
    const topic = n.attrs["aide:topic"] || `${slugId(n.id)}.events`;
    const cur = topicsMap.get(topic) ?? { name: topic, dlq: n.attrs["aide:dlq"], eventTypes: [] };
    if (n.attrs["aide:dlq"] && !cur.dlq) cur.dlq = n.attrs["aide:dlq"];
    if (n.attrs["aide:eventType"] && !cur.eventTypes.includes(n.attrs["aide:eventType"])) {
      cur.eventTypes.push(n.attrs["aide:eventType"]);
    }
    topicsMap.set(topic, cur);

    if (n.tag === "sendTask") {
      producers.push({ id: n.id, name: n.name, topic, ...(n.attrs["aide:eventType"] ? { eventType: n.attrs["aide:eventType"] } : {}) });
    } else {
      consumers.push({
        id: n.id,
        name: n.name,
        topic,
        retries: n.attrs["aide:maxRetries"] ? Number(n.attrs["aide:maxRetries"]) : 3,
        backoffMs: n.attrs["aide:backoffMs"] ? Number(n.attrs["aide:backoffMs"]) : 500,
        ...(cur.dlq ? { dlq: cur.dlq } : {}),
      });
    }
  }

  return stringifyYaml({
    apiVersion: "chaski/v1",
    kind: "EventTopology",
    metadata: {
      name: slugId(processId),
      title: processName,
    },
    spec: {
      topics: [...topicsMap.values()],
      producers,
      consumers,
    },
  });
}

export function bpmnCodegen(
  xml: string,
  target: BpmnCodegenTarget
): { target: BpmnCodegenTarget; filename: string; yaml: string } {
  if (target === "gha") {
    return { target, filename: "workflow.yml", yaml: bpmnXmlToGitHubActionsYaml(xml) };
  }
  if (target === "asyncapi") {
    return { target, filename: "asyncapi.yaml", yaml: bpmnXmlToAsyncApiYaml(xml) };
  }
  if (target === "langgraph") {
    return { target, filename: "graph.py", yaml: bpmnXmlToLangGraphPython(xml) };
  }
  if (target === "k8s") {
    return { target, filename: "job.yaml", yaml: bpmnXmlToKubernetesManifestYaml(xml) };
  }
  if (target === "chaski") {
    return { target, filename: "chaski-topology.yaml", yaml: bpmnXmlToChaskiSpecYaml(xml) };
  }
  return { target, filename: "openapi.yaml", yaml: bpmnXmlToOpenApiYaml(xml) };
}

import { stringify as stringifyYaml } from "yaml";

export type BpmnCodegenTarget = "gha" | "asyncapi" | "openapi";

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
  return { target, filename: "openapi.yaml", yaml: bpmnXmlToOpenApiYaml(xml) };
}

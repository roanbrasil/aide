// Real-time BPMN + AI-governance linter modeled on bpmnlint and Camunda 8 best practices.
// Pure static analysis: never executes agents, expressions, or external calls.

const SUPPORTED_NODE_TYPES = new Set([
  "StartEvent",
  "EndEvent",
  "ServiceTask",
  "UserTask",
  "ScriptTask",
  "SendTask",
  "ReceiveTask",
  "ExclusiveGateway",
  "ParallelGateway",
  "InclusiveGateway",
  "IntermediateThrowEvent",
  "IntermediateCatchEvent",
  "BoundaryEvent",
  "SubProcess",
  "AdHocSubProcess",
  "CallActivity",
]);

/**
 * Analyses a bpmn-js definitions object and returns structured lint issues.
 * @param {any} definitions
 * @param {string[]} agents
 * @returns {Array<{ elementId: string | null, severity: "error" | "warning", rule: string, message: string }>}
 */
export function lintProcessDefinitions(definitions, agents = []) {
  const issues = [];
  const roots = definitions?.rootElements ?? [];
  const process = roots.find((r) => r.$type === "bpmn:Process");
  if (!process) {
    return [
      {
        elementId: null,
        severity: "error",
        rule: "missing-process",
        message: "Diagram must contain a BPMN process element.",
      },
    ];
  }

  const elements = process.flowElements ?? [];
  const nodes = new Map();
  const edges = [];

  for (const el of elements) {
    const type = el.$type?.slice(5) ?? "Unknown";
    if (type === "SequenceFlow") {
      edges.push(el);
      continue;
    }
    nodes.set(el.id, { el, type, incoming: 0, outgoing: [] });

    if (!SUPPORTED_NODE_TYPES.has(type)) {
      issues.push({
        elementId: el.id,
        severity: "warning",
        rule: "unsupported-element",
        message: `${el.id} (${type}) is not supported by the local path runner.`,
      });
    }

    if (
      [
        "ServiceTask",
        "UserTask",
        "Task",
        "ScriptTask",
        "SendTask",
        "ReceiveTask",
        "ExclusiveGateway",
        "ParallelGateway",
        "InclusiveGateway",
        "AdHocSubProcess",
        "SubProcess",
        "CallActivity",
      ].includes(type) &&
      !String(el.name ?? "").trim()
    ) {
      issues.push({
        elementId: el.id,
        severity: "warning",
        rule: "missing-label",
        message: `${type} "${el.id}" has no label (explicit names improve LLM & human auditability).`,
      });
    }

    if (type === "AdHocSubProcess") {
      for (const inner of el.flowElements ?? []) {
        const innerType = inner.$type?.slice(5) ?? "";
        if (["ServiceTask", "UserTask", "Task", "ScriptTask"].includes(innerType) && !String(inner.name ?? "").trim()) {
          issues.push({
            elementId: inner.id,
            severity: "warning",
            rule: "missing-label",
            message: `Tool "${inner.id}" inside "${el.name || el.id}" has no label (explicit descriptions guide the LLM).`,
          });
        }
      }
    }

    if (type === "ServiceTask") {
      const agentRef = String(el.get?.("aide:agentRef") ?? "").trim();
      const prompt = String(el.get?.("aide:prompt") ?? "").trim();
      const endpoint = String(el.get?.("aide:endpoint") ?? "").trim();
      if (agentRef && prompt) {
        issues.push({
          elementId: el.id,
          severity: "error",
          rule: "ambiguous-agent-binding",
          message: `"${el.name || el.id}" sets both aide:agentRef and aide:prompt; keep only one.`,
        });
      } else if (!agentRef && !prompt && !endpoint) {
        issues.push({
          elementId: el.id,
          severity: "error",
          rule: "unassigned-agent-task",
          message: `Agent task "${el.name || el.id}" needs a project agent, model prompt, or HTTP endpoint.`,
        });
      } else if (agentRef && agents.length > 0 && !agents.includes(agentRef)) {
        issues.push({
          elementId: el.id,
          severity: "error",
          rule: "unknown-agent-ref",
          message: `Agent "${agentRef}" on "${el.name || el.id}" is not declared in aide.yaml.`,
        });
      } else if (prompt && prompt.length > 4096) {
        issues.push({
          elementId: el.id,
          severity: "error",
          rule: "prompt-too-long",
          message: `Prompt on "${el.name || el.id}" exceeds 4096 characters.`,
        });
      }
    }
  }

  for (const edge of edges) {
    const src = nodes.get(edge.sourceRef?.id);
    const tgt = nodes.get(edge.targetRef?.id);
    if (!src || !tgt) {
      issues.push({
        elementId: edge.id ?? null,
        severity: "error",
        rule: "broken-sequence-flow",
        message: `Sequence flow "${edge.id}" is missing a source or target node.`,
      });
      continue;
    }
    src.outgoing.push({ edge, target: tgt });
    tgt.incoming++;
  }

  const starts = [...nodes.values()].filter((n) => n.type === "StartEvent");
  const ends = [...nodes.values()].filter((n) => n.type === "EndEvent");
  if (starts.length === 0) {
    issues.push({
      elementId: null,
      severity: "error",
      rule: "no-start-event",
      message: "Add a StartEvent to define where the process begins.",
    });
  } else if (starts.length > 1) {
    issues.push({
      elementId: starts[1].el.id,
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
    if (n.type === "ServiceTask") serviceTasks++;
    if (n.type === "UserTask") userTasks++;

    if (n.type === "BoundaryEvent") {
      const attachedId = n.el.attachedToRef?.id ?? n.el.attachedToRef ?? "";
      if (!attachedId || !nodes.has(attachedId)) {
        issues.push({
          elementId: n.el.id,
          severity: "error",
          rule: "unattached-boundary-event",
          message: `BoundaryEvent "${n.el.name || n.el.id}" must attach to an existing task or subprocess.`,
        });
      }
    } else if (n.type !== "StartEvent" && n.incoming === 0) {
      issues.push({
        elementId: n.el.id,
        severity: "error",
        rule: "disconnected-element",
        message: `"${n.el.name || n.el.id}" has no incoming sequence flow.`,
      });
    }
    if (n.type !== "EndEvent" && n.outgoing.length === 0) {
      issues.push({
        elementId: n.el.id,
        severity: "error",
        rule: "dead-end-element",
        message: `"${n.el.name || n.el.id}" has no outgoing sequence flow.`,
      });
    }
    if (n.type === "ExclusiveGateway") {
      if (n.outgoing.length < 2) {
        issues.push({
          elementId: n.el.id,
          severity: "warning",
          rule: "gateway-needs-branch",
          message: `Gateway "${n.el.name || n.el.id}" has fewer than 2 outgoing branches.`,
        });
      }
      for (const { edge } of n.outgoing) {
        if (!String(edge.name ?? "").trim()) {
          issues.push({
            elementId: edge.id ?? n.el.id,
            severity: "warning",
            rule: "unlabeled-gateway-flow",
            message: `Branch "${edge.id}" from "${n.el.name || n.el.id}" has no condition label.`,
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
  const inDegree = new Map();
  for (const [id, n] of nodes.entries()) inDegree.set(id, n.incoming);
  const queue = [...nodes.entries()].filter(([, n]) => n.incoming === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift();
    visited++;
    const n = nodes.get(id);
    for (const { target } of n.outgoing) {
      const nextDeg = inDegree.get(target.el.id) - 1;
      inDegree.set(target.el.id, nextDeg);
      if (nextDeg === 0) queue.push(target.el.id);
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

  return issues;
}

import { checkProcess } from "./process-check.js";

function requireState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Process state must be a JSON object.");
}

// Snapshot supported fields before asking for consent. Never interpret BPMN expressions.
export function prepareRun(definitions, agents) {
  checkProcess(definitions, agents);
  const nodes = new Map();
  const edges = [];
  let start;
  for (const el of definitions.rootElements[0].flowElements) {
    if (
      el.conditionExpression ||
      el.extensionElements ||
      el.isForCompensation ||
      el.ioSpecification ||
      el.dataInputAssociations?.length ||
      el.dataOutputAssociations?.length
    )
      throw Error("Unsupported execution semantics on " + el.id);
    if (el.$type === "bpmn:SequenceFlow") {
      edges.push(el);
      continue;
    }
    if (!el.id || nodes.has(el.id))
      throw Error("Missing or duplicate BPMN ID.");
    const type = el.$type.slice(5);
    const agent = type === "ServiceTask" ? el.get("aide:agentRef") : undefined;
    if (type === "ServiceTask" && !agent?.trim())
      throw Error("Missing agent binding.");
    const node = { id: el.id, label: el.name || type, type, agent, next: [] };
    if (type === "StartEvent") start = node;
    nodes.set(el.id, node);
  }
  for (const edge of edges) {
    const target = nodes.get(edge.targetRef.id);
    nodes
      .get(edge.sourceRef.id)
      .next.push({ label: edge.name || target.label, target });
  }
  return { start, tasks: [...nodes.values()].filter((n) => n.agent) };
}

export async function runProcess(
  plan,
  input,
  { invoke, choose, report, step, stopped },
) {
  requireState(input);
  let state = input;
  let node = plan.start;
  while (node) {
    if (stopped()) return "Stopped";
    report(node, "Active", state);
    let branch = 0;
    if (node.agent) {
      if (step && (await choose("Run " + node.agent + "?", ["Run task"])) !== 0)
        return "Stopped";
      if (stopped()) return "Stopped";
      const result = await invoke(node.agent, state);
      report(node, result.status, result);
      if (result.status !== "completed" || result.agentId !== node.agent)
        throw Error(result.error || "Unexpected agent response.");
      requireState(result.state);
      state = result.state;
    } else if (node.type === "UserTask") {
      const choice = await choose(node.label, ["Approve", "Reject"]);
      if (choice !== 0) {
        const outcome = stopped() ? "Stopped" : "Rejected";
        report(node, outcome, state);
        return outcome;
      }
      report(node, "Approved", state);
    } else if (node.next.length > 1) {
      branch = await choose(
        "Select one branch",
        node.next.map((edge) => edge.label + " · " + edge.target.id),
      );
      if (!Number.isInteger(branch) || !node.next[branch]) return "Stopped";
      report(node, "Selected " + node.next[branch].target.id, state);
    }
    if (stopped()) return "Stopped";
    if (!node.agent && node.type !== "UserTask" && node.next.length <= 1)
      report(node, "completed", state);
    if (node.type === "EndEvent") return "Completed";
    node = node.next[branch].target;
  }
  throw Error("Missing end event.");
}

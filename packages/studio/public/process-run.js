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
    const prompt =
      type === "ServiceTask" ? el.get("aide:prompt")?.trim() : undefined;
    if (type === "ServiceTask" && !agent?.trim() && !prompt)
      throw Error("Missing agent binding.");
    const node = {
      id: el.id,
      label: el.name || type,
      type,
      agent,
      prompt,
      next: [],
    };
    if (type === "StartEvent") start = node;
    nodes.set(el.id, node);
  }
  for (const edge of edges) {
    const target = nodes.get(edge.targetRef.id);
    nodes
      .get(edge.sourceRef.id)
      .next.push({ label: edge.name || target.label, target });
  }
  return {
    start,
    nodes,
    tasks: [...nodes.values()].filter((n) => n.agent || n.prompt),
  };
}

export async function runProcess(
  plan,
  input,
  {
    invoke,
    choose,
    report,
    step,
    stopped,
    models = [],
    infer,
    resumeId,
    checkpoint,
  },
) {
  requireState(input);
  if (
    plan.tasks.some((n) => n.prompt) &&
    (!models.length ||
      models.length > 4 ||
      new Set(models.map((m) => m.id)).size !== models.length ||
      !infer)
  )
    throw Error("Choose one to four distinct chat models.");
  let state = input;
  let node = resumeId ? plan.nodes.get(resumeId) : plan.start;
  if (!node) throw Error("Saved step missing from diagram.");
  while (node) {
    if (stopped()) return "Stopped";
    if (checkpoint) await checkpoint(node.id, state, "ready");
    if (stopped()) return "Stopped";
    report(node, "Active", state);
    let branch = 0;
    if (node.prompt) {
      if (
        (await choose(
          "Send the current state and prompt to " +
            models.map((m) => m.id).join(", ") +
            "? " +
            node.prompt,
          ["Send to models"],
        )) !== 0
      )
        return "Stopped";
      if (checkpoint) await checkpoint(node.id, state, "dispatching");
      const successes = [];
      for (const model of models) {
        if (stopped()) return "Stopped";
        let result;
        try {
          result = await infer(model, node.prompt, state);
          if (result.modelId !== model.id || !result.content?.trim())
            throw Error("Invalid model response");
        } catch (error) {
          report(node, "Model failed", {
            modelId: model.id,
            error: error.message,
          });
          continue;
        }
        successes.push(result);
        report(node, "Model response", result);
      }
      if (stopped()) return "Stopped";
      if (!successes.length)
        throw Error("No model returned a usable response.");
      const choice = await choose(
        "Review the responses and select one to continue.",
        successes.map((r) => "Use " + r.modelId),
      );
      if (!successes[choice] || stopped()) return "Stopped";
      const { modelId, content } = successes[choice];
      state = {
        ...state,
        modelResults: {
          ...state.modelResults,
          [node.id]: { modelId, content },
        },
      };
      report(node, "Selected " + modelId, state);
    } else if (node.agent) {
      if (step && (await choose("Run " + node.agent + "?", ["Run task"])) !== 0)
        return "Stopped";
      if (stopped()) return "Stopped";
      if (checkpoint) await checkpoint(node.id, state, "dispatching");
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
    if (
      !node.prompt &&
      !node.agent &&
      node.type !== "UserTask" &&
      node.next.length <= 1
    )
      report(node, "completed", state);
    if (node.type === "EndEvent") return "Completed";
    node = node.next[branch].target;
  }
  throw Error("Missing end event.");
}

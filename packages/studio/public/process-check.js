// Structural check only. Never evaluate expressions or invoke project code.
export function checkProcess(definitions, agents) {
  const roots = definitions.rootElements;
  if (roots.length !== 1 || roots[0].$type !== "bpmn:Process")
    throw Error("Check requires one process.");
  const elements = roots[0].flowElements ?? [];
  const nodes = new Map();
  const edges = [];
  for (const element of elements) {
    const type = element.$type.slice(5);
    if (type === "SequenceFlow") {
      edges.push(element);
      continue;
    }
    if (
      ![
        "StartEvent",
        "EndEvent",
        "ServiceTask",
        "UserTask",
        "ExclusiveGateway",
      ].includes(type) ||
      element.eventDefinitions?.length ||
      element.loopCharacteristics
    )
      throw Error(
        "Unsupported for path checks: " + element.id + " (" + type + ").",
      );
    if (
      type === "ServiceTask" &&
      (element.get("aide:prompt")?.trim()
        ? !!element.get("aide:agentRef") ||
          element.get("aide:prompt").length > 4096
        : !agents.includes(element.get("aide:agentRef")))
    )
      throw Error(
        "Choose a project agent or a single model prompt for " +
          (element.name || element.id) +
          ".",
      );
    nodes.set(element.id, { element, type, incoming: 0, next: [] });
  }
  const starts = [...nodes.values()].filter(
    (node) => node.type === "StartEvent",
  );
  if (starts.length !== 1) throw Error("Add exactly one start event.");
  for (const edge of edges) {
    const source = nodes.get(edge.sourceRef?.id);
    const target = nodes.get(edge.targetRef?.id);
    if (!source || !target) throw Error("Missing endpoint on " + edge.id);
    source.next.push(target);
    target.incoming++;
  }
  const queue = [starts[0]];
  const steps = [];
  while (queue.length) {
    const { element, type, next, incoming } = queue.shift();
    if (
      incoming ||
      (type === "EndEvent" ? next.length !== 0 : !next.length) ||
      (type !== "ExclusiveGateway" && next.length > 1)
    )
      throw Error("Check connections at " + (element.name || element.id) + ".");
    const label = element.name || type;
    steps.push(
      type === "ServiceTask"
        ? label + " → " + (element.get("aide:agentRef") || "model comparison")
        : label,
    );
    for (const node of next) if (--node.incoming === 0) queue.push(node);
  }
  if (steps.length !== nodes.size)
    throw Error("A cycle or disconnected step prevents checking all paths.");
  return steps;
}

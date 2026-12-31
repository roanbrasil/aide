// Pure, deterministic BPMN Token Simulation (dry-run only; never executes agents or expressions).

const EVENT_TAGS = new Set([
  "StartEvent",
  "EndEvent",
  "IntermediateThrowEvent",
  "IntermediateCatchEvent",
  "BoundaryEvent",
]);

/**
 * Builds an immutable graph snapshot from bpmn-js definitions for token simulation.
 */
export function buildSimGraph(definitions) {
  const roots = definitions?.rootElements ?? [];
  const process = roots.find((r) => r.$type === "bpmn:Process");
  if (!process) throw Error("Diagram must contain a BPMN process.");

  const nodes = new Map();
  const outgoing = new Map();
  const boundaryByHost = new Map();
  const elements = process.flowElements ?? [];

  for (const el of elements) {
    const type = el.$type?.slice(5) ?? "Unknown";
    if (type === "SequenceFlow") continue;
    nodes.set(el.id, { id: el.id, type, name: el.name || el.id, el });
    outgoing.set(el.id, []);
    if (type === "BoundaryEvent") {
      const hostId = el.attachedToRef?.id ?? el.attachedToRef;
      if (hostId) {
        const list = boundaryByHost.get(hostId) ?? [];
        list.push(el.id);
        boundaryByHost.set(hostId, list);
      }
    }
  }

  for (const el of elements) {
    if (el.$type !== "bpmn:SequenceFlow") continue;
    const src = el.sourceRef?.id ?? el.sourceRef;
    const tgt = el.targetRef?.id ?? el.targetRef;
    if (!nodes.has(src) || !nodes.has(tgt)) continue;
    outgoing.get(src).push({ id: el.id, target: tgt, label: el.name || tgt });
  }

  const starts = [...nodes.values()].filter((n) => n.type === "StartEvent");
  if (!starts.length) throw Error("Add a StartEvent to run token simulation.");
  return { nodes, outgoing, boundaryByHost, startId: starts[0].id };
}

/**
 * Creates initial simulation state at the StartEvent.
 */
export function createTokenSimulation(definitions) {
  const graph = buildSimGraph(definitions);
  return {
    graph,
    active: [graph.startId],
    visited: [],
    steps: 0,
    done: false,
    log: [`Token placed at StartEvent "${graph.nodes.get(graph.startId).name}".`],
  };
}

/**
 * Advances simulation by one step.
 * - `choiceIndex`: branch index for ExclusiveGateway when >1 outgoing edges exist.
 * - `triggerError`: when true and the current node has an attached BoundaryEvent, routes token there.
 */
export function stepSimulation(state, options = {}) {
  if (state.done || state.active.length === 0) {
    return { ...state, done: true };
  }
  const { choiceIndex = 0, triggerError = false } = options;
  const { graph } = state;
  const currentId = state.active[0];
  const rest = state.active.slice(1);
  const node = graph.nodes.get(currentId);
  const visited = state.visited.includes(currentId) ? state.visited : [...state.visited, currentId];
  const nextLog = [...state.log];
  const nextActive = [...rest];

  if (!node) {
    return { ...state, active: nextActive, visited, done: nextActive.length === 0 };
  }

  const boundaries = graph.boundaryByHost.get(currentId) ?? [];
  if (triggerError && boundaries.length > 0) {
    const bId = boundaries[0];
    const bNode = graph.nodes.get(bId);
    nextActive.unshift(bId);
    nextLog.push(`Error triggered on "${node.name}" → BoundaryEvent "${bNode?.name || bId}".`);
    return { ...state, active: nextActive, visited, steps: state.steps + 1, done: false, log: nextLog };
  }

  const outs = graph.outgoing.get(currentId) ?? [];
  if (node.type === "EndEvent" || outs.length === 0) {
    nextLog.push(`Token finished at ${node.type} "${node.name}".`);
    return {
      ...state,
      active: nextActive,
      visited,
      steps: state.steps + 1,
      done: nextActive.length === 0,
      log: nextLog,
    };
  }

  if (node.type === "ParallelGateway" || node.type === "InclusiveGateway") {
    for (const edge of outs) {
      if (!nextActive.includes(edge.target)) nextActive.push(edge.target);
    }
    const targets = outs.map((e) => graph.nodes.get(e.target)?.name || e.target).join(", ");
    nextLog.push(`${node.type} "${node.name}" dispatched token(s) → ${targets}.`);
  } else if (node.type === "ExclusiveGateway" && outs.length > 1) {
    const idx = Math.max(0, Math.min(outs.length - 1, choiceIndex));
    const chosen = outs[idx];
    if (!nextActive.includes(chosen.target)) nextActive.unshift(chosen.target);
    nextLog.push(`Gateway "${node.name}" took branch "${chosen.label}".`);
  } else {
    const first = outs[0];
    const tag = EVENT_TAGS.has(node.type) ? node.type : `${node.type} (dry-run)`;
    if (!nextActive.includes(first.target)) nextActive.push(first.target);
    nextLog.push(`Completed ${tag} "${node.name}" → "${graph.nodes.get(first.target)?.name || first.target}".`);
  }

  return {
    ...state,
    active: nextActive,
    visited,
    steps: state.steps + 1,
    done: nextActive.length === 0,
    log: nextLog,
  };
}

/**
 * Describes available interactive controls for the current frontmost token.
 */
export function inspectActiveToken(state) {
  if (state.done || state.active.length === 0) {
    return { node: null, branches: [], canTriggerError: false };
  }
  const id = state.active[0];
  const node = state.graph.nodes.get(id) ?? null;
  const outs = state.graph.outgoing.get(id) ?? [];
  const branches =
    node?.type === "ExclusiveGateway" && outs.length > 1
      ? outs.map((o, index) => ({ index, label: o.label, target: o.target }))
      : [];
  const canTriggerError = (state.graph.boundaryByHost.get(id) ?? []).length > 0;
  return { node, branches, canTriggerError };
}

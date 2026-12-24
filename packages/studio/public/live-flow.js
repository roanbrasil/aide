// Flow graph for the Agent Live Studio: one node per agent step, one edge per handoff.
// `flowModel` is pure (no DOM) so it can be tested; `renderFlow` draws it as SVG.

const NAMES = { ollama: "Ollama", codex: "Codex", antigravity: "Antigravity" };
const LABELS = {
  pending: "Pending",
  running: "Running",
  waiting: "Review output",
  approval: "Needs approval",
  done: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

// What the run's status means for the step that is current.
const CURRENT_STATE = {
  started: "running",
  waiting: "waiting",
  approval_required: "approval",
  completed: "done",
  failed: "failed",
  cancelled: "cancelled",
};

/**
 * Turns a run snapshot into nodes and edges.
 * An edge `i` goes from step i-1 to step i. It is "moving" while step i runs (data is going
 * in), "held" while step i-1 waits for the human to release its output, "sent" once the
 * handoff happened, and "idle" before that. A pending action approval blocks the step itself,
 * not the handoff, so it is shown on the node and the edge stays idle.
 */
export function flowModel(run, selected = 0) {
  const steps = run.steps ?? [];
  const events = run.events ?? [];
  const nodes = steps.map((s, i) => {
    let state = "pending";
    if (i < run.step) state = "done";
    else if (i === run.step) state = CURRENT_STATE[run.status] ?? "running";
    const mine = events.filter((e) => e.step === i);
    const last = mine.length ? mine[mine.length - 1] : undefined;
    return {
      index: i,
      agent: s.agent,
      title: `${i + 1} · ${NAMES[s.agent] ?? s.agent}`,
      model: s.model || "default",
      state,
      label: LABELS[state],
      tools: mine.filter((e) => e.kind === "tool").length,
      tokens: Number.isInteger(s.tokens) ? s.tokens : undefined,
      lastKind: last?.kind,
      selected: i === selected,
      current: i === run.step,
    };
  });
  const edges = steps.slice(1).map((_, k) => {
    const to = k + 1;
    let state = "idle";
    if (to <= run.step) state = "sent";
    if (to === run.step && run.status === "started") state = "moving";
    if (to === run.step + 1 && run.status === "waiting") state = "held";
    return { from: k, to, state };
  });
  return { nodes, edges };
}

const SVG = "http://www.w3.org/2000/svg";
const NODE_W = 172;
const NODE_H = 84;
const GAP = 92;
const PAD = 24;

const svg = (tag, attrs = {}, text) => {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
};

function describe(n) {
  const parts = [`Step ${n.index + 1}`, NAMES[n.agent] ?? n.agent, n.label];
  if (n.tools) parts.push(`${n.tools} tool calls`);
  return parts.join(", ");
}

/** Draws the model into `container` (replacing what was there). */
export function renderFlow(container, model, onSelect, reduceMotion = false) {
  const width = PAD * 2 + model.nodes.length * NODE_W + (model.nodes.length - 1) * GAP;
  const height = NODE_H + PAD * 2;
  const root = svg("svg", {
    class: "flow-graph",
    role: "group",
    "aria-label": "Agent flow",
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
  });
  const defs = svg("defs");
  const arrow = svg("marker", {
    id: "flow-arrow",
    viewBox: "0 0 10 10",
    refX: 9,
    refY: 5,
    markerWidth: 7,
    markerHeight: 7,
    orient: "auto-start-reverse",
  });
  arrow.append(svg("path", { d: "M0 0 L10 5 L0 10 z", class: "arrow" }));
  defs.append(arrow);
  root.append(defs);

  const x = (i) => PAD + i * (NODE_W + GAP);
  const y = PAD + NODE_H / 2;
  for (const edge of model.edges) {
    const x1 = x(edge.from) + NODE_W;
    const x2 = x(edge.to);
    const group = svg("g", { class: "edge " + edge.state });
    group.append(svg("line", { x1, y1: y, x2: x2 - 2, y2: y, "marker-end": "url(#flow-arrow)" }));
    if (edge.state === "moving") {
      const packet = svg("circle", { r: 5, class: "packet", cx: x1, cy: y });
      if (reduceMotion) packet.setAttribute("cx", (x1 + x2) / 2);
      else
        packet.append(
          svg("animate", { attributeName: "cx", from: x1, to: x2 - 8, dur: "1.1s", repeatCount: "indefinite" }),
        );
      group.append(packet);
    } else if (edge.state === "held") {
      group.append(svg("rect", { x: (x1 + x2) / 2 - 7, y: y - 7, width: 14, height: 14, rx: 3, class: "gate" }));
      group.append(svg("text", { x: (x1 + x2) / 2, y: y - 14, "text-anchor": "middle", class: "edge-label" }, "held"));
    }
    root.append(group);
  }

  for (const n of model.nodes) {
    const group = svg("g", {
      class: `node ${n.state}${n.selected ? " selected" : ""}${n.current ? " current" : ""}`,
      transform: `translate(${x(n.index)} ${PAD})`,
      role: "button",
      tabindex: 0,
      "aria-pressed": n.selected,
      "aria-label": describe(n),
    });
    group.append(svg("rect", { width: NODE_W, height: NODE_H, rx: 10 }));
    group.append(svg("text", { x: 14, y: 26, class: "title" }, n.title));
    group.append(svg("text", { x: 14, y: 48, class: "state" }, n.label));
    const detail = [n.tools ? `${n.tools} tool calls` : "", n.tokens !== undefined ? `${n.tokens} tokens` : ""]
      .filter(Boolean)
      .join(" · ");
    group.append(svg("text", { x: 14, y: 68, class: "detail" }, detail || n.model));
    const pick = () => onSelect(n.index);
    group.addEventListener("click", pick);
    group.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pick();
      }
    });
    root.append(group);
  }
  container.replaceChildren(root);
}

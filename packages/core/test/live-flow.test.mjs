import test from "node:test";
import assert from "node:assert/strict";
import { flowModel } from "../../studio/public/live-flow.js";

const steps = [
  { agent: "codex", model: "", task: "a", output: "x", tokens: 12 },
  { agent: "antigravity", model: "m", task: "b", output: "" },
  { agent: "ollama", model: "q", task: "c", output: "" },
];
const run = (step, status, events = []) => ({ run: "r", steps, step, status, events });

test("flow graph: the current step follows the run status and earlier ones are done", () => {
  const m = flowModel(run(1, "started"));
  assert.deepEqual(m.nodes.map((n) => n.state), ["done", "running", "pending"]);
  assert.equal(m.nodes[1].current, true);
  assert.equal(m.nodes[0].tokens, 12);
  assert.equal(m.nodes[1].tokens, undefined);
});

test("flow graph: data moves into a running step and is held while its source waits for review", () => {
  const edges = (r) => flowModel(r).edges.map((e) => e.state);
  assert.deepEqual(edges(run(0, "started")), ["idle", "idle"]);
  assert.deepEqual(edges(run(1, "started")), ["moving", "idle"]);
  assert.deepEqual(edges(run(2, "started")), ["sent", "moving"]);
  assert.deepEqual(edges(run(0, "waiting")), ["held", "idle"]);
  assert.deepEqual(edges(run(1, "completed")), ["sent", "idle"]);
  const approval = flowModel(run(0, "approval_required"));
  assert.equal(approval.nodes[0].state, "approval");
  assert.equal(approval.edges[0].state, "idle", "an action approval blocks the step, not the handoff");
});

test("flow graph: tool calls are counted per step and terminal states are kept", () => {
  const events = [
    { step: 0, kind: "started" },
    { step: 0, kind: "tool" },
    { step: 0, kind: "tool" },
    { step: 1, kind: "tool" },
    { step: 1, kind: "failed" },
  ];
  const m = flowModel(run(1, "failed", events), 1);
  assert.deepEqual(m.nodes.map((n) => n.tools), [2, 1, 0]);
  assert.equal(m.nodes[1].state, "failed");
  assert.equal(m.nodes[1].lastKind, "failed");
  assert.equal(m.nodes[1].selected, true);
  assert.equal(flowModel(run(2, "cancelled")).nodes[2].state, "cancelled");
  assert.equal(flowModel(run(2, "completed")).nodes[2].state, "done");
});

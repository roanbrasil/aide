import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadAideProject,
  streamAgentGraphExecution,
  validateFlowGraphDag,
  addFlowStep,
  removeFlowStep,
  PROJECT_TYPE_CATALOG,
  runTabularAutoMl,
} from "../dist/index.js";

test("v1.0.0 (#59/#74/#97/#98): Live Canvas SSE Stream, Flow YAML DAG Editor, Project Catalog & Classical ML AutoML", async () => {
  // 1. Live Canvas Execution Streaming (#59) on real insurance-claims-agent
  const sampleDir = path.resolve("..", "..", "examples", "insurance-claims-agent");
  const project = loadAideProject(sampleDir);
  const events = [];
  const run = await streamAgentGraphExecution(project, {
    input: { claim_id: "CLM-1", policy_id: "POL-1001", amount: 500 },
    onEvent: (ev) => events.push(ev),
  });
  assert.equal(run.status, "completed");
  assert.equal(events[0].type, "run.start");
  assert.ok(events.some((e) => e.type === "node.start"));
  assert.ok(events.some((e) => e.type === "node.finish" && e.status === "ok"));
  assert.equal(events[events.length - 1].type, "run.complete");

  // 2. Visual Automation Flow Editor & DAG Cycle Detection (#74)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-flow-ed-"));
  try {
    const cycleCheck = validateFlowGraphDag([
      { id: "a", type: "http", next: "b" },
      { id: "b", type: "script", next: "a" },
    ]);
    assert.equal(cycleCheck.valid, false);
    assert.ok(cycleCheck.errors.some((e) => e.includes("Cycle")));

    fs.mkdirSync(path.join(tmp, "flows"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, "flows", "demo.yaml"),
      "apiVersion: aide/v1\nkind: Flow\nid: demo\nsteps:\n  - id: start\n    type: trigger\n    next: finish\n  - id: finish\n    type: log\n",
      "utf8"
    );
    const added = addFlowStep(tmp, "flows/demo.yaml", { id: "notify", type: "webhook" }, "start");
    assert.equal(added.validation.valid, true);
    assert.equal(added.doc.steps.length, 3);

    const removed = removeFlowStep(tmp, "flows/demo.yaml", "notify");
    assert.equal(removed.doc.steps.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 3. Project Type Catalog (#97)
  assert.ok(PROJECT_TYPE_CATALOG.length >= 7);
  assert.ok(PROJECT_TYPE_CATALOG.some((p) => p.category === "ml"));

  // 4. Classical ML AutoML Evaluator (#98)
  const csv = [
    "f1,f2,label",
    "1.0,1.1,low",
    "1.2,0.9,low",
    "0.8,1.0,low",
    "1.1,1.2,low",
    "9.0,9.1,high",
    "8.8,9.2,high",
    "9.2,8.9,high",
    "9.1,9.0,high",
    "1.0,1.0,low",
    "9.0,9.0,high",
    "1.3,1.1,low",
    "8.9,9.1,high",
  ].join("\n");
  const automl = runTabularAutoMl({ csvText: csv, labelColumn: "label", testRatio: 0.33 });
  assert.equal(automl.datasetRows, 12);
  assert.equal(automl.leaderboard.length, 3);
  assert.ok(automl.leaderboard[0].accuracy >= 90);
});

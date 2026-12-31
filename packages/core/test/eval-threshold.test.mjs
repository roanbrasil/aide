import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadAideProject, packDeployBundle } from "../dist/index.js";
import { meetsEvalThreshold } from "../dist/evals/threshold.js";

test("a rounded perfect score still fails a strict threshold", () => {
  assert.equal(meetsEvalThreshold(29999, 30000, 1), false);
  assert.equal(meetsEvalThreshold(0, 0, 0), false);
  assert.equal(meetsEvalThreshold(19, 20, 0.95), true);
});

test("deploy enforces the stricter of the suite and target thresholds", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-threshold-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(new URL("../../../examples/insurance-claims-agent/", import.meta.url), dir, {recursive: true});
  const project = loadAideProject(dir);
  const suite = project.evals.find(s => s.id === "claims-edge");
  project.evals = [suite];
  const file = path.join(dir, suite.dataset);
  const valid = JSON.parse(fs.readFileSync(file, "utf8"));
  const failing = structuredClone(valid);
  failing.id = "has-policy";
  failing.input.policy_id = "POL-20001";
  fs.writeFileSync(file, [valid, failing].map(row => JSON.stringify(row)).join("\n"));
  for (const [suiteMin, targetMin, expected] of [[1, 0.5, false], [0.5, 1, false], [0.5, 0.5, true]]) {
    suite.passThreshold = suiteMin;
    project.deployTargets[0].gates.minEvalPassRate = targetMin;
    const result = await packDeployBundle(project);
    const gate = result.gates.find(g => g.name === "evals");
    assert.match(gate.detail, /1\/2 passed/);
    assert.equal(gate.passed, expected);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { diffEvalRuns, loadAideProject, runEvalSuite, packDeployBundle } from "../dist/index.js";

test("case identity controls coverage and regression gates", () => {
  const run = (...ids) => ({ cases: ids.map(id => ({ caseId: id, passed: true })) });
  const base = run("a", "b");
  const diff = diffEvalRuns(base, run("a", "c"));
  assert.deepEqual(diff.removedCases, ["b"]);
  assert.deepEqual(diff.addedCases, ["c"]);
  assert.equal(diff.unchangedCases, 1);
  assert.equal(diff.passedGate, false);
  assert.equal(diffEvalRuns(base, run("a"), { failOnRemoval: false }).passedGate, true);
  assert.equal(diffEvalRuns(base, run("b", "a")).passedGate, true);
  assert.throws(() => diffEvalRuns(base, run("a", "a")), /Duplicate/);
});

test("invalid datasets cannot produce passing runs or bundles", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-coverage-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(new URL("../../../examples/insurance-claims-agent/", import.meta.url), dir, { recursive: true });
  const project = loadAideProject(dir);
  project.evals = project.evals.filter(s => s.id === "claims-edge");
  project.deployTargets[0].gates.minEvalPassRate = 0;
  const file = path.join(dir, project.evals[0].dataset);
  const row = fs.readFileSync(file, "utf8").trim();
  for (const text of ["", "  \n", "{}", '{"id":" "}', row + "\n" + row]) {
    fs.writeFileSync(file, text);
    await assert.rejects(runEvalSuite(project), /claims-edge.*jsonl.*(empty|missing|duplicate)/);
    await assert.rejects(packDeployBundle(project), /claims-edge.*jsonl/);
  }
  fs.writeFileSync(file, row);
  assert.equal((await runEvalSuite(project)).status, "passed");
});

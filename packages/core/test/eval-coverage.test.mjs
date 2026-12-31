import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadAideProject, runEvalSuite, packDeployBundle } from "../dist/index.js";

test("invalid datasets cannot produce passing runs or bundles", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-coverage-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(new URL("../../../examples/insurance-claims-agent/", import.meta.url), dir, { recursive: true });
  const project = loadAideProject(dir);
  project.evals = project.evals.filter(s => s.id === "claims-edge");
  project.deployTargets[0].gates.minEvalPassRate = 0;
  const file = path.join(dir, project.evals[0].dataset);
  const row = fs.readFileSync(file, "utf8").trim();
  for (const text of ["{}", '{"id":" "}', row + "\n" + row]) {
    fs.writeFileSync(file, text);
    await assert.rejects(runEvalSuite(project), /claims-edge.*jsonl.*(missing|duplicate)/);
    // The packager can propagate the validation error or record it as a failed gate.
    await packDeployBundle(project).then(result => {
      const gate = result.gates.find(g => g.name === "evals");
      assert.equal(gate.passed, false);
      assert.match(gate.detail, /claims-edge.*jsonl/);
    }, error => assert.match(error.message, /claims-edge.*jsonl/));
  }
  fs.writeFileSync(file, row);
  assert.equal((await runEvalSuite(project)).status, "passed");
});

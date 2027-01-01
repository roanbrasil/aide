import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const CLI_BIN = path.join(REPO_ROOT, "packages/cli/dist/index.js");
const SAMPLE = path.join(REPO_ROOT, "examples/harness-squared-edg");

test("aide bpmn bundle generates all 13 verified artifacts from one BPMN file", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-bpmn-bundle-"));
  try {
    const out = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "bundle", "processes/harness-mm-squared.bpmn", "--out", tmp, "--project", SAMPLE, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(out.status, 0, out.stderr);
    const data = JSON.parse(out.stdout);
    assert.equal(data.count, 13);
    assert.equal(data.lintValid, true);
    assert.equal(data.simCompleted, true);
    for (const rel of [
      "diagram.mmd",
      "runbook.md",
      "lint.json",
      "simulation.json",
      "specs/workflow.yml",
      "specs/job.yaml",
      "specs/main.tf",
      "specs/openapi.yaml",
      "specs/asyncapi.yaml",
      "specs/chaski-topology.yaml",
      "specs/graph.py",
      "specs/crew.py",
      "specs/temporal_workflow.py",
    ]) {
      assert.ok(fs.existsSync(path.join(tmp, rel)), `Missing bundle file: ${rel}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("aide factory init scaffolds board.yaml + factory-delivery.bpmn idempotently without overwriting", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-factory-init-"));
  fs.writeFileSync(
    path.join(tmp, "aide.yaml"),
    `apiVersion: aide/v1\nname: finit\nversion: 1.0.0\nagents:\n  - id: demo\n    name: Demo\n    entry: demo.py\n`,
    "utf8"
  );
  try {
    const first = spawnSync(
      process.execPath,
      [CLI_BIN, "factory", "init", "--project", tmp, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(first.status, 0, first.stderr);
    const d1 = JSON.parse(first.stdout);
    assert.deepEqual(d1.created.sort(), ["board.yaml", "processes/factory-delivery.bpmn"]);
    assert.deepEqual(d1.skipped, []);

    const second = spawnSync(
      process.execPath,
      [CLI_BIN, "factory", "init", "--project", tmp, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(second.status, 0, second.stderr);
    const d2 = JSON.parse(second.stdout);
    assert.deepEqual(d2.created, []);
    assert.deepEqual(d2.skipped.sort(), ["board.yaml", "processes/factory-delivery.bpmn"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("examples/harness-squared-edg/scripts/benchmark_gdr.py reports real measured savings", () => {
  const script = path.join(SAMPLE, "scripts/benchmark_gdr.py");
  const out = spawnSync("python3", [script], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.total_cases, 6);
  assert.equal(report.gdr_hits, 2);
  assert.equal(report.guard_misses, 4);
  assert.equal(report.llm_calls_saved, 2);
  assert.equal(report.llm_calls_used, 4);
  assert.equal(report.calls_avoided_pct, 33.3);
  assert.deepEqual(report.mismatches, []);
});

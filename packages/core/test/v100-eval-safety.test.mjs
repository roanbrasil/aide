import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadAideProject, runEvalSuite, packDeployBundle } from "../dist/index.js";

function makeTempProject(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-eval-safe-"));
  fs.mkdirSync(path.join(dir, "agents"), { recursive: true });
  fs.mkdirSync(path.join(dir, "evals/datasets"), { recursive: true });
  fs.mkdirSync(path.join(dir, "deploy"), { recursive: true });

  fs.writeFileSync(
    path.join(dir, "aide.yaml"),
    `apiVersion: aide/v1
name: eval-safe
version: 1.0.0
agents:
  - id: demo
    name: Demo
    entry: agents/demo.py
`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "agents/demo.py"),
    `import aide

@aide.node(id="run", kind="tool", label="Run", tool="demo_tool", x=0, y=0)
def run_node(state: dict) -> dict:
    return {"ok": bool(state.get("case_ok", True)), "score": state.get("score", 0)}
`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "evals/suite.yaml"),
    `apiVersion: aide/v1
id: suite
name: Safety Suite
agent: demo
dataset: evals/datasets/cases.jsonl
passThreshold: ${opts.suiteThreshold ?? 0.95}
assertions:
  - id: ok-true
    type: exact_field
    field: ok
    value: true
`,
    "utf8"
  );
  fs.writeFileSync(path.join(dir, "evals/datasets/cases.jsonl"), opts.jsonl, "utf8");
  fs.writeFileSync(
    path.join(dir, "deploy/target.yaml"),
    `apiVersion: aide/v1
id: prod
name: Prod
environment: production
gates:
  requirePoliciesPass: false
  requireEvalsPass: true
  requireHumanApproval: false
  minEvalPassRate: ${opts.deployThreshold ?? 0.8}
`,
    "utf8"
  );
  return dir;
}

test("#317 rejects missing, blank, and duplicate JSONL case IDs naming suite and dataset", async () => {
  for (const [label, jsonl, pattern] of [
    ["missing id", '{"input":{},"expected":{"ok":true}}\n', /missing or blank case "id"/],
    ["blank id", '{"id":"   ","input":{},"expected":{"ok":true}}\n', /missing or blank case "id"/],
    [
      "duplicate id",
      '{"id":"c1","input":{},"expected":{"ok":true}}\n{"id":"c1","input":{},"expected":{"ok":true}}\n',
      /duplicate case id "c1"/,
    ],
  ]) {
    const dir = makeTempProject({ jsonl });
    try {
      const project = loadAideProject(dir);
      await assert.rejects(
        () => runEvalSuite(project, "suite", undefined, { simulate: true }),
        (err) => {
          assert.match(err.message, /suite/);
          assert.match(err.message, /evals\/datasets\/cases\.jsonl/);
          assert.match(err.message, pattern);
          return true;
        },
        label
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("#315 rejects whitespace-only dataset even when thresholds are 0", async () => {
  const dir = makeTempProject({ jsonl: "   \n\t\n", suiteThreshold: 0, deployThreshold: 0 });
  try {
    const project = loadAideProject(dir);
    const res = await runEvalSuite(project, "suite", undefined, { simulate: true });
    assert.equal(res.total, 0);
    assert.equal(res.status, "failed");
    assert.match(res.statusReason ?? "", /cases\.jsonl/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#329 compares raw pass rate without rounding up and enforces stricter of suite/deploy thresholds", async () => {
  // 19 / 20 = 0.95 — with suiteThreshold 0.95001, raw 0.95 must FAIL (not round up).
  const cases = Array.from({ length: 20 }, (_, i) =>
    JSON.stringify({ id: `c${i + 1}`, input: { case_ok: i < 19 }, expected: { ok: i < 19 } })
  ).join("\n");

  const dir = makeTempProject({ jsonl: cases, suiteThreshold: 0.95001, deployThreshold: 0.8 });
  try {
    const project = loadAideProject(dir);
    const sim = await runEvalSuite(project, "suite", undefined, { simulate: true });
    assert.equal(sim.passed, 19);
    assert.equal(sim.total, 20);
    assert.equal(sim.status, "failed");

    // In packDeployBundle, stricter suiteThreshold (0.95001) beats lower minEvalPassRate (0.8)
    const packed = await packDeployBundle(project, "prod", { force: false });
    assert.equal(packed.status, "blocked_by_gates");
    const evalGate = packed.gates.find((g) => g.name.startsWith("evals"));
    assert.equal(evalGate?.passed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Reverse ordering: stricter deployThreshold (0.96) beats lower suiteThreshold (0.8)
  const dir2 = makeTempProject({ jsonl: cases, suiteThreshold: 0.8, deployThreshold: 0.96 });
  try {
    const project2 = loadAideProject(dir2);
    const packed2 = await packDeployBundle(project2, "prod", { force: false });
    assert.equal(packed2.status, "blocked_by_gates");
    const evalGate2 = packed2.gates.find((g) => g.name.startsWith("evals"));
    assert.equal(evalGate2?.passed, false);
  } finally {
    fs.rmSync(dir2, { recursive: true, force: true });
  }
});

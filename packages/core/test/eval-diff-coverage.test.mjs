import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkAgainstEvalBaseline,
  diffEvalRuns,
  evalRunToMarkdown,
  saveEvalBaseline,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const CLI_BIN = path.join(REPO_ROOT, "packages", "cli", "dist", "index.js");

function makeEvalRun(runId, cases) {
  const passed = cases.filter((c) => c.passed).length;
  const total = cases.length;
  return {
    simulated: false,
    runId,
    suiteId: "demo-suite",
    suiteName: "Demo Suite",
    agentId: "demo",
    timestamp: new Date().toISOString(),
    total,
    passed,
    failed: total - passed,
    passRate: total > 0 ? Number((passed / total).toFixed(4)) : 0,
    passThreshold: 0.9,
    status: passed === total && total > 0 ? "passed" : "failed",
    totalLatencyMs: total * 50,
    totalCostUsd: 0,
    failuresByNode: {},
    cases: cases.map((c) => ({
      caseId: c.caseId ?? c.id,
      passed: c.passed,
      latencyMs: 50,
      costUsd: 0,
      input: {},
      output: {},
      trace: [],
      assertions: [],
    })),
  };
}

test("#316 reports removed baseline cases separately and fails gate by default", () => {
  const baseline = {
    cases: [
      { id: "A", passed: true },
      { id: "B", passed: true },
    ],
  };
  const candidate = {
    cases: [{ id: "A", passed: true }],
  };

  const diff = diffEvalRuns(baseline, candidate);
  assert.equal(diff.unchangedCases, 1);
  assert.deepEqual(diff.removedCases, ["B"]);
  assert.deepEqual(diff.addedCases, []);
  assert.deepEqual(diff.regressedCases, []);
  assert.deepEqual(diff.improvedCases, []);
  assert.equal(diff.baselineCases, 2);
  assert.equal(diff.candidateCases, 1);
  assert.equal(diff.passedGate, false);

  // Explicit opt-out allows missing baseline cases while still reporting them
  const allowed = diffEvalRuns(baseline, candidate, { failOnMissing: false });
  assert.equal(allowed.unchangedCases, 1);
  assert.deepEqual(allowed.removedCases, ["B"]);
  assert.equal(allowed.passedGate, true);

  // Disabling failOnRegression alone does not bypass failOnMissing default
  const stillBlocked = diffEvalRuns(baseline, candidate, { failOnRegression: false });
  assert.equal(stillBlocked.passedGate, false);
});

test("#316 reports added cases separately without treating them as unchanged", () => {
  const baseline = {
    cases: [{ id: "A", passed: true }],
  };
  const candidate = {
    cases: [
      { id: "A", passed: true },
      { id: "C", passed: true },
      { id: "D", passed: false },
    ],
  };

  const diff = diffEvalRuns(baseline, candidate);
  assert.equal(diff.unchangedCases, 1);
  assert.deepEqual(diff.removedCases, []);
  assert.deepEqual(diff.addedCases, ["C", "D"]);
  assert.deepEqual(diff.regressedCases, []);
  assert.deepEqual(diff.improvedCases, []);
  assert.equal(diff.baselineCases, 1);
  assert.equal(diff.candidateCases, 3);
  assert.equal(diff.passedGate, true);
});

test("#316 handles reordered inputs deterministically", () => {
  const baseline = {
    cases: [
      { id: "A", passed: true },
      { id: "B", passed: false },
      { id: "C", passed: true },
    ],
  };
  const candidate = {
    cases: [
      { id: "C", passed: true },
      { id: "A", passed: true },
      { id: "B", passed: false },
    ],
  };

  const diff = diffEvalRuns(baseline, candidate);
  assert.equal(diff.unchangedCases, 3);
  assert.deepEqual(diff.removedCases, []);
  assert.deepEqual(diff.addedCases, []);
  assert.deepEqual(diff.regressedCases, []);
  assert.deepEqual(diff.improvedCases, []);
  assert.equal(diff.baselineCases, 3);
  assert.equal(diff.candidateCases, 3);
  assert.equal(diff.passedGate, true);
});

test("#316 rejects duplicate case IDs in baseline or candidate", () => {
  assert.throws(
    () =>
      diffEvalRuns(
        {
          cases: [
            { id: "A", passed: true },
            { id: "A", passed: false },
          ],
        },
        { cases: [{ id: "A", passed: true }] }
      ),
    /Duplicate case ID\(s\) in baseline eval run: A/
  );

  assert.throws(
    () =>
      diffEvalRuns(
        { cases: [{ caseId: "A", passed: true }] },
        {
          cases: [
            { caseId: "A", passed: false },
            { caseId: "A", passed: true },
            { caseId: "B", passed: true },
            { caseId: "B", passed: true },
          ],
        }
      ),
    /Duplicate case ID\(s\) in candidate eval run: A, B/
  );
});

test("#316 exposes coverage changes in JSON, Markdown, and CLI eval diff / baseline check", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-316-cli-"));
  try {
    const runsDir = path.join(dir, ".aide", "runs");
    fs.mkdirSync(runsDir, { recursive: true });

    const runA = makeEvalRun("eval_base", [
      { caseId: "A", passed: true },
      { caseId: "B", passed: true },
    ]);
    const runB = makeEvalRun("eval_cand", [
      { caseId: "A", passed: true },
      { caseId: "C", passed: true },
    ]);

    const runAPath = path.join(runsDir, "eval_base.json");
    const runBPath = path.join(runsDir, "eval_cand.json");
    fs.writeFileSync(runAPath, JSON.stringify(runA, null, 2), "utf8");
    fs.writeFileSync(runBPath, JSON.stringify(runB, null, 2), "utf8");

    // 1. CLI `eval diff --json` fails gate by default and exposes removedCases & addedCases
    const cliJson = spawnSync(
      process.execPath,
      [CLI_BIN, "eval", "diff", "eval_base", "eval_cand", "--json", "--project", dir],
      { encoding: "utf8" }
    );
    assert.equal(cliJson.status, 1, `Expected exit 1, got ${cliJson.status}: ${cliJson.stderr}`);
    const parsed = JSON.parse(cliJson.stdout);
    assert.equal(parsed.unchangedCases, 1);
    assert.deepEqual(parsed.removedCases, ["B"]);
    assert.deepEqual(parsed.addedCases, ["C"]);
    assert.equal(parsed.baselineCases, 2);
    assert.equal(parsed.candidateCases, 2);
    assert.equal(parsed.passedGate, false);

    // 2. CLI `eval diff` human-readable output prints coverage summary, Removed, and Added
    const cliText = spawnSync(
      process.execPath,
      [CLI_BIN, "eval", "diff", "eval_base", "eval_cand", "--project", dir],
      { encoding: "utf8" }
    );
    assert.equal(cliText.status, 1);
    assert.match(cliText.stdout, /Coverage: 2 -> 2 cases/);
    assert.match(cliText.stdout, /MISSING COVERAGE/);
    assert.match(cliText.stdout, /unchanged=1/);
    assert.match(cliText.stdout, /Removed:\s+B/);
    assert.match(cliText.stdout, /Added:\s+C/);

    // 3. CLI `eval diff --allow-missing` passes gate while still reporting removed & added cases
    const cliAllow = spawnSync(
      process.execPath,
      [CLI_BIN, "eval", "diff", "eval_base", "eval_cand", "--allow-missing", "--project", dir],
      { encoding: "utf8" }
    );
    assert.equal(cliAllow.status, 0, `Expected exit 0 with --allow-missing: ${cliAllow.stderr}`);
    assert.match(cliAllow.stdout, /PASS/);
    assert.match(cliAllow.stdout, /Removed:\s+B/);
    assert.match(cliAllow.stdout, /Added:\s+C/);

    // 4. Baseline check & Markdown report
    saveEvalBaseline(dir, "demo-suite", runA);
    const { diff: baseDiff } = checkAgainstEvalBaseline(dir, "demo-suite", runB);
    assert.equal(baseDiff.passedGate, false);
    assert.deepEqual(baseDiff.removedCases, ["B"]);
    assert.deepEqual(baseDiff.addedCases, ["C"]);

    const md = evalRunToMarkdown(runB, baseDiff);
    assert.match(md, /Removed cases \(1\): `B`/);
    assert.match(md, /Added cases \(1\): `C`/);

    const cliBaseline = spawnSync(
      process.execPath,
      [CLI_BIN, "eval", "baseline", "check", "--suite", "demo-suite", "--run", "eval_cand", "--project", dir],
      { encoding: "utf8" }
    );
    assert.equal(cliBaseline.status, 1);
    assert.match(cliBaseline.stdout, /Removed:\s+B/);
    assert.match(cliBaseline.stdout, /Added:\s+C/);

    // 5. `aide eval-diff` trace-file command supports --allow-missing
    const traceFail = spawnSync(process.execPath, [CLI_BIN, "eval-diff", runAPath, runBPath], {
      encoding: "utf8",
    });
    assert.equal(traceFail.status, 1);
    assert.deepEqual(JSON.parse(traceFail.stdout).removedCases, ["B"]);

    const traceAllow = spawnSync(
      process.execPath,
      [CLI_BIN, "eval-diff", runAPath, runBPath, "--allow-missing"],
      { encoding: "utf8" }
    );
    assert.equal(traceAllow.status, 0);
    assert.equal(JSON.parse(traceAllow.stdout).passedGate, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

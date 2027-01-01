import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkAgainstEvalBaseline,
  diffEvalRuns,
  diffReplayRuns,
  evalRunToJUnit,
  evalRunToMarkdown,
  evalRunToSarif,
  loadAideProject,
  packDeployBundle,
  replayEventsThroughEval,
  runEvalSuite,
  runValidation,
  saveEvalBaseline,
} from "../dist/index.js";

const EXAMPLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../examples/insurance-claims-agent");

/** Copies the example project, empties every eval dataset and lets `edit` change the deploy target. */
function emptyProject(t, edit = (yaml) => yaml) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-eval-gates-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(EXAMPLE, dir, { recursive: true, filter: (p) => path.basename(p) !== ".aide" });
  const datasets = path.join(dir, "evals", "datasets");
  for (const f of fs.readdirSync(datasets)) fs.writeFileSync(path.join(datasets, f), "\n");
  const target = path.join(dir, "deploy", "client-vpc.yaml");
  fs.writeFileSync(target, edit(fs.readFileSync(target, "utf8")));
  return loadAideProject(dir);
}

const run = (...cases) => ({ cases: cases.map(([id, passed]) => ({ id, passed })) });

test("a suite with no cases fails and says why", async (t) => {
  const res = await runEvalSuite(emptyProject(t), "claims");
  assert.equal(res.total, 0);
  assert.equal(res.passRate, 0);
  assert.equal(res.status, "failed");
  assert.match(res.statusReason, /no cases/);
});

test("a suite with no cases fails even with a threshold of zero", async (t) => {
  const project = emptyProject(t);
  for (const suite of project.evals) suite.passThreshold = 0;
  assert.equal((await runEvalSuite(project, "claims")).status, "failed");
  const evals = (await runValidation(project)).checks.filter((c) => c.id.startsWith("evals:"));
  assert.ok(evals.length > 0);
  for (const c of evals) assert.equal(c.status, "failed", c.id);
});

test("empty suites block a deploy, also when the target accepts a pass rate of zero", async (t) => {
  const project = emptyProject(t, (y) => y.replace(/minEvalPassRate: [\d.]+/, "minEvalPassRate: 0"));
  const res = await packDeployBundle(project, "client-vpc");
  const evals = res.gates.filter((g) => g.name.startsWith("evals"));
  assert.ok(evals.length > 0);
  for (const g of evals) {
    assert.equal(g.passed, false, g.name);
    assert.match(g.detail, /no cases/);
  }
  assert.equal(res.status, "blocked_by_gates");
});

test("CI reports show a suite with no cases as a failure", async (t) => {
  const res = await runEvalSuite(emptyProject(t), "claims");
  const junit = evalRunToJUnit(res);
  assert.match(junit, /tests="1" failures="1"/);
  assert.match(junit, /<failure message="[^"]*no cases/);
  assert.equal(evalRunToSarif(res).runs[0].results.length, 1);
  assert.match(evalRunToMarkdown(res), /no cases/);
});

test("replaying no events is not a full pass", async (t) => {
  const project = emptyProject(t);
  const file = path.join(project.rootDir, "none.jsonl");
  fs.writeFileSync(file, "");
  const res = await replayEventsThroughEval(project, file);
  assert.equal(res.total, 0);
  assert.equal(res.passRate, 0);
});

test("a case removed from the candidate fails the comparison", () => {
  const diff = diffEvalRuns(run(["A", true], ["B", true]), run(["B", true]));
  assert.deepEqual(diff.removedCases, ["A"]);
  assert.equal(diff.unchangedCases, 1);
  assert.equal(diff.coverageDelta, -1);
  assert.equal(diff.passedGate, false);
});

test("a removed case can be accepted on purpose, a regression still fails", () => {
  const base = run(["A", true], ["B", true]);
  assert.equal(diffEvalRuns(base, run(["B", true]), { allowRemovedCases: true }).passedGate, true);
  assert.equal(diffEvalRuns(base, run(["B", false]), { allowRemovedCases: true }).passedGate, false);
});

test("an added case is listed and does not hide a removed one", () => {
  const added = diffEvalRuns(run(["A", true]), run(["A", true], ["B", true]));
  assert.deepEqual(added.addedCases, ["B"]);
  assert.equal(added.unchangedCases, 1);
  assert.equal(added.passedGate, true);
  const swapped = diffEvalRuns(run(["A", true]), run(["B", true]));
  assert.equal(swapped.coverageDelta, 0);
  assert.deepEqual(swapped.removedCases, ["A"]);
  assert.equal(swapped.passedGate, false);
});

test("a repeated case ID is reported and cannot hide a failure", () => {
  const diff = diffEvalRuns(run(["A", true]), run(["A", false], ["A", true]));
  assert.deepEqual(diff.duplicateCaseIds, ["A"]);
  assert.deepEqual(diff.regressedCases, ["A"]);
  assert.equal(diff.passedGate, false);
  assert.equal(diffEvalRuns(run(["A", true], ["A", true]), run(["A", true])).passedGate, false);
});

test("a comparison without cases does not pass", () => {
  assert.equal(diffEvalRuns({}, {}).passedGate, false);
  assert.equal(diffEvalRuns(run(), run()).passedGate, false);
});

test("the baseline check and its reports name the removed case", (t) => {
  const project = emptyProject(t);
  const kase = (caseId) => ({ caseId, passed: true, latencyMs: 1, costUsd: 0, input: {}, output: {}, trace: [], assertions: [] });
  const make = (...ids) => ({
    simulated: false, runId: "eval_x", suiteId: "claims", suiteName: "Claims", agentId: "a", timestamp: "", total: ids.length, passed: ids.length,
    failed: 0, passRate: 1, passThreshold: 1, status: "passed", totalLatencyMs: 1, totalCostUsd: 0, failuresByNode: {}, cases: ids.map(kase),
  });
  saveEvalBaseline(project.rootDir, "claims", make("A", "B"));
  const candidate = make("B");
  const { diff } = checkAgainstEvalBaseline(project.rootDir, "claims", candidate);
  assert.equal(diff.passedGate, false);
  assert.equal(checkAgainstEvalBaseline(project.rootDir, "claims", candidate, { allowRemovedCases: true }).diff.passedGate, true);
  assert.match(evalRunToJUnit(candidate, diff), /tests="2" failures="1"[\s\S]*name="A"[\s\S]*<failure/);
  assert.equal(evalRunToSarif(candidate, diff).runs[0].results[0].ruleId, "eval_case_removed");
  assert.match(evalRunToMarkdown(candidate, diff), /Removed cases \(1\): `A`/);
});

test("a replay comparison names the events that the candidate never replayed", () => {
  const replay = (...ids) => ({ replayId: "r", passRate: 1, avgLatencyMs: 1, outcomes: ids.map((eventId) => ({ eventId, passed: true })) });
  assert.deepEqual(diffReplayRuns(replay("e1", "e2"), replay("e2")).missingEvents, ["e1"]);
  assert.deepEqual(diffReplayRuns(replay("e1"), replay("e1", "e2")).missingEvents, []);
});

test("diffEvalRuns computes P95 latency delta from case latencies and traces, defaulting to 0", () => {
  const absent = diffEvalRuns(run(["A", true]), run(["A", true]));
  assert.equal(absent.baselineP95LatencyMs, 0);
  assert.equal(absent.candidateP95LatencyMs, 0);
  assert.equal(absent.p95LatencyDeltaPct, 0);

  const baseline = {
    cases: [
      { id: "c1", passed: true, latencyMs: 100 },
      { id: "c2", passed: true, latencyMs: 200 },
      { id: "c3", passed: true, latencyMs: 300 },
      { id: "c4", passed: true, latencyMs: 400 },
      { id: "c5", passed: true, latencyMs: 500 },
    ],
  };
  const slower = {
    cases: [
      { id: "c1", passed: true, latencyMs: 120 },
      { id: "c2", passed: true, latencyMs: 240 },
      { id: "c3", passed: true, latencyMs: 360 },
      { id: "c4", passed: true, latencyMs: 480 },
      { id: "c5", passed: true, latencyMs: 600 },
    ],
  };
  const diff = diffEvalRuns(baseline, slower);
  assert.equal(diff.baselineP95LatencyMs, 480);
  assert.equal(diff.candidateP95LatencyMs, 576);
  assert.equal(diff.p95LatencyDeltaPct, 20);
  assert.equal(diff.passedGate, true);

  const fromTraces = diffEvalRuns(
    { cases: [{ id: "t1", passed: true, trace: [{ durationMs: 40 }, { durationMs: 60 }] }] },
    { cases: [{ id: "t1", passed: true, trace: [{ durationMs: 25 }, { durationMs: 50 }] }] }
  );
  assert.equal(fromTraces.baselineP95LatencyMs, 100);
  assert.equal(fromTraces.candidateP95LatencyMs, 75);
  assert.equal(fromTraces.p95LatencyDeltaPct, -25);
});

test("diffEvalRuns computes cost delta from case costs and summary fallback", () => {
  const fromCases = diffEvalRuns(
    {
      cases: [
        { id: "c1", passed: true, costUsd: 0.04 },
        { id: "c2", passed: true, costUsd: 0.06 },
      ],
    },
    {
      cases: [
        { id: "c1", passed: true, costUsd: 0.05 },
        { id: "c2", passed: true, costUsd: 0.1 },
      ],
    }
  );
  assert.equal(fromCases.baselineCostUsd, 0.1);
  assert.equal(fromCases.candidateCostUsd, 0.15);
  assert.equal(fromCases.costDeltaPct, 50);

  const fromSummary = diffEvalRuns(
    { totalCostUsd: 0.2, cases: [{ id: "c1", passed: true }] },
    { totalCostUsd: 0.16, cases: [{ id: "c1", passed: true }] }
  );
  assert.equal(fromSummary.baselineCostUsd, 0.2);
  assert.equal(fromSummary.candidateCostUsd, 0.16);
  assert.equal(fromSummary.costDeltaPct, -20);

  const fromZero = diffEvalRuns(
    { cases: [{ id: "c1", passed: true }] },
    { cases: [{ id: "c1", passed: true, costUsd: 0.02 }] }
  );
  assert.equal(fromZero.baselineCostUsd, 0);
  assert.equal(fromZero.candidateCostUsd, 0.02);
  assert.equal(fromZero.costDeltaPct, 100);
});

test("diffEvalRuns enforces minCoverageRatio gating", () => {
  const base = run(["A", true], ["B", true], ["C", true], ["D", true]);
  const threeCases = run(["A", true], ["B", true], ["C", true]);

  // 3 < 4 * 0.8 (3.2) -> blocked even when allowRemovedCases is true
  assert.equal(
    diffEvalRuns(base, threeCases, { allowRemovedCases: true, minCoverageRatio: 0.8 }).passedGate,
    false
  );
  // 3 >= 4 * 0.75 (3.0) -> allowed when allowRemovedCases is true
  assert.equal(
    diffEvalRuns(base, threeCases, { allowRemovedCases: true, minCoverageRatio: 0.75 }).passedGate,
    true
  );
  // Without allowRemovedCases, removed cases still fail even if minCoverageRatio is met
  assert.equal(
    diffEvalRuns(base, threeCases, { minCoverageRatio: 0.5 }).passedGate,
    false
  );
  // Expanding coverage passes minCoverageRatio = 1.0
  const fiveCases = run(["A", true], ["B", true], ["C", true], ["D", true], ["E", true]);
  assert.equal(
    diffEvalRuns(base, fiveCases, { minCoverageRatio: 1.0 }).passedGate,
    true
  );
});

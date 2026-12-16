import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAutoMlCsv,
  runAutoMlSearch,
  explainAutoMlRow,
  exportWinningPipelineCode,
} from "../dist/index.js";

function makeClassificationRows() {
  const rows = [];
  for (let i = 0; i < 40; i++) {
    const amount = i < 20 ? 100 + i * 10 : 1200 + i * 25;
    const tenureMonths = i < 20 ? 48 + (i % 12) : 2 + (i % 6);
    const group = i % 2 === 0 ? "region_a" : "region_b";
    const approved = i < 20 ? 1 : 0;
    rows.push({ amount, tenureMonths, group, approved });
  }
  return rows;
}

test("AutoML produces leaderboard, feature importance, per-row explanation, fairness report, and readable exported code", () => {
  const rows = makeClassificationRows();
  const res = runAutoMlSearch({
    name: "claims-approval-baseline",
    task: "classification",
    rows,
    targetColumn: "approved",
    groupColumn: "group",
    seed: 42,
    timeBudgetMs: 5000,
  });

  assert.ok(res.leaderboard.length >= 4);
  assert.ok(res.winner.primaryScore >= 0.85, `Expected winner score >= 0.85, got ${res.winner.primaryScore}`);
  assert.equal(res.featureImportance.length, 2);
  assert.ok(res.fairness, "Expected fairness report across group column");
  assert.equal(res.fairness.groups.length, 2);

  // Per-row explanation
  const exp = explainAutoMlRow(res, { amount: 150, tenureMonths: 50 });
  assert.equal(exp.prediction, 1);
  assert.equal(exp.contributions.length, 2);

  // Exported Python and TypeScript pipelines
  const pyCode = exportWinningPipelineCode(res, "python");
  assert.match(pyCode, /def predict\(row: dict\)/);
  assert.match(pyCode, /FEATURES = \["amount","tenureMonths"\]/);

  const tsCode = exportWinningPipelineCode(res, "typescript");
  assert.match(tsCode, /export function predict\(row: Record<string, number>\)/);
});

test("AutoML fixed seed guarantees 100% deterministic reproducibility", () => {
  const rows = makeClassificationRows();
  const r1 = runAutoMlSearch({ task: "classification", rows, targetColumn: "approved", seed: 1337 });
  const r2 = runAutoMlSearch({ task: "classification", rows, targetColumn: "approved", seed: 1337 });

  assert.equal(r1.runId, r2.runId);
  assert.deepEqual(
    r1.leaderboard.map((t) => ({ alg: t.algorithm, score: t.primaryScore, hp: t.hyperparams })),
    r2.leaderboard.map((t) => ({ alg: t.algorithm, score: t.primaryScore, hp: t.hyperparams }))
  );
  assert.equal(exportWinningPipelineCode(r1, "python"), exportWinningPipelineCode(r2, "python"));
});

test("AutoML supports CSV parsing and regression tasks", () => {
  const csv = [
    "x1,x2,y",
    "1,2,7",
    "2,1,7",
    "3,4,17",
    "4,3,17",
    "5,2,17",
    "6,5,27",
    "7,1,19",
    "8,4,28",
    "9,3,27",
    "10,2,26",
    "11,5,37",
    "12,4,36",
  ].join("\n");

  const rows = parseAutoMlCsv(csv);
  assert.equal(rows.length, 12);

  const res = runAutoMlSearch({
    task: "regression",
    rows,
    targetColumn: "y",
    seed: 7,
  });

  assert.ok(res.leaderboard.length >= 3);
  assert.ok(res.winner.metrics.r2 > 0.8, `Expected r2 > 0.8, got ${res.winner.metrics.r2}`);
});

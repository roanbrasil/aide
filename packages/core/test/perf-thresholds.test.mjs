import test from "node:test";
import assert from "node:assert/strict";
import { comparePerfRuns } from "../dist/perf/load-test.js";

function makeReport(runId, p95Ms, avgCostPerRequestUsd) {
  return {
    runId,
    timestamp: new Date().toISOString(),
    config: {
      targetType: "agent",
      targetId: "claims",
      totalRequests: 10,
      concurrency: 2,
      simulate: true,
    },
    totals: {
      requests: 10,
      succeeded: 10,
      failed: 0,
      errorRate: 0,
      durationMs: 100,
      throughputRps: 100,
      totalCostUsd: avgCostPerRequestUsd * 10,
      avgCostPerRequestUsd,
      totalTokens: 1000,
    },
    latency: {
      minMs: p95Ms,
      avgMs: p95Ms,
      p50Ms: p95Ms,
      p95Ms,
      p99Ms: p95Ms,
      maxMs: p95Ms,
    },
    errorsByMessage: {},
    samples: [],
  };
}

test("comparePerfRuns rejects 10.001% cost regression when limit is 10%", () => {
  const baseline = makeReport("base", 100, 1.0);
  const candidate = makeReport("cand", 100, 1.10001);

  const cmp = comparePerfRuns(baseline, candidate, { maxCostRegressionPct: 10 });
  assert.equal(cmp.passed, false);
  assert.ok(cmp.reasons.some((r) => r.includes("avg cost/request regressed")));
});

test("comparePerfRuns rejects 20.001% p95 latency regression when limit is 20%", () => {
  const baseline = makeReport("base", 100, 1.0);
  const candidate = makeReport("cand", 120.001, 1.0);

  const cmp = comparePerfRuns(baseline, candidate, { maxP95RegressionPct: 20 });
  assert.equal(cmp.passed, false);
  assert.ok(cmp.reasons.some((r) => r.includes("p95 latency regressed")));
});

test("comparePerfRuns allows exact boundary 10% cost and 20% latency", () => {
  const baseline = makeReport("base", 100, 1.0);
  const candidate = makeReport("cand", 120, 1.1);

  const cmp = comparePerfRuns(baseline, candidate, {
    maxP95RegressionPct: 20,
    maxCostRegressionPct: 10,
  });
  assert.equal(cmp.passed, true);
  assert.deepEqual(cmp.reasons, []);
});

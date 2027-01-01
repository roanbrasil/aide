import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  computePercentile,
  computeLatencyStats,
  runPerfLoadTest,
  comparePerfRuns,
  listPerfReports,
} from "../dist/index.js";

function makeTempProject(networkMode = "open") {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-perf-test-"));
  const project = {
    rootDir,
    manifest: {
      name: "perf-test",
      version: "0.1.0",
      network: { mode: networkMode, allowedEndpoints: [] },
      models: [],
      agents: [],
      tools: [],
      connectors: [],
      plugins: [],
    },
    agents: [],
    flows: [],
    evals: [],
    policies: [],
    hooks: [],
  };
  return {
    project,
    cleanup: () => fs.rmSync(rootDir, { recursive: true, force: true }),
  };
}

test("Perf percentile math computes exact p50, p90, p95, p99", () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(computePercentile(values, 50), 55);
  assert.equal(computePercentile(values, 90), 91);
  assert.equal(computePercentile(values, 95), 95.5);
  assert.equal(computePercentile(values, 99), 99.1);

  const stats = computeLatencyStats([50, 10, 100, 20]);
  assert.equal(stats.minMs, 10);
  assert.equal(stats.maxMs, 100);
  assert.equal(stats.meanMs, 45);
});

test("Perf load test runs against a fake slow HTTP endpoint and enforces p95 regression gate", async () => {
  let delayMs = 5;
  const server = http.createServer((_req, res) => {
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    }, delayMs);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/invoke`;

  // Warm up undici connection pool so baseline p95 reflects steady-state latency
  await fetch(url, { method: "POST", body: "{}" });

  const { project, cleanup } = makeTempProject("closed"); // loopback allowed even in closed mode
  try {
    const baseline = await runPerfLoadTest(project, {
      name: "fast-baseline",
      targetUrl: url,
      concurrency: 3,
      totalRequests: 6,
    });
    assert.equal(baseline.totals.succeeded, 6);
    assert.equal(baseline.totals.errorRate, 0);
    assert.ok(baseline.latency.p95Ms >= 4);

    // Slow down endpoint so p95 clearly regresses
    // The gap is wide so that a busy machine slowing the baseline cannot hide it.
    delayMs = 600;
    const slower = await runPerfLoadTest(project, {
      name: "slow-candidate",
      targetUrl: url,
      concurrency: 3,
      totalRequests: 6,
    });

    const cmp = comparePerfRuns(baseline, slower, { maxP95RegressionPct: 20 });
    assert.equal(cmp.passed, false);
    assert.ok(cmp.p95DeltaMs > 50);
    assert.ok(cmp.reasons.some((r) => /p95 latency regressed/i.test(r)));

    assert.equal(listPerfReports(project.rootDir).length, 2);
  } finally {
    await new Promise((r) => server.close(r));
    cleanup();
  }
});

test("Perf load test aggregates block & model breakdowns and enforces remote safety cap", async () => {
  const { project, cleanup } = makeTempProject("open");
  try {
    // Hard cap against remote endpoint
    await assert.rejects(
      () =>
        runPerfLoadTest(project, {
          targetUrl: "https://example.client.internal/api",
          concurrency: 50,
          totalRequests: 500,
        }),
      /Remote load cap exceeded/i
    );

    // In-process executor with block + model breakdown
    const report = await runPerfLoadTest(project, {
      name: "breakdown",
      concurrency: 2,
      totalRequests: 4,
      executor: async () => ({
        ok: true,
        durationMs: 25,
        tokens: 120,
        costUsd: 0.002,
        blocks: [
          { blockId: "triage", durationMs: 10 },
          { blockId: "lookup_policy", durationMs: 15 },
        ],
        modelCalls: [{ modelId: "local-llama", durationMs: 18, tokens: 120, costUsd: 0.002 }],
      }),
    });

    assert.equal(report.totals.totalTokens, 480);
    assert.equal(report.byBlock.triage.count, 4);
    assert.equal(report.byBlock.lookup_policy.meanMs, 15);
    assert.equal(report.byModel["local-llama"].calls, 4);
  } finally {
    cleanup();
  }
});

const perfRun = (p95Ms, cost, totals = {}) => ({
  runId: `${p95Ms}-${cost}`,
  latency: { p95Ms },
  totals: { errorRate: 0, throughputRps: 10, avgCostPerRequestUsd: cost, ...totals },
});

test("Perf gate compares measured values with the limits before rounding", () => {
  const limits = { maxP95RegressionPct: 20, maxCostRegressionPct: 10 };
  const compare = (p95, cost) => comparePerfRuns(perfRun(100000, 1), perfRun(p95, cost), limits);
  assert.equal(compare(120000, 1.1).passed, true, "exactly at both limits");

  const latency = compare(120001, 1.1);
  assert.equal(latency.passed, false);
  assert.equal(latency.p95DeltaPct, 20);
  assert.match(latency.reasons.join(), /p95 latency regressed by \+20\.001%/);

  const cost = compare(120000, 1.10001);
  assert.equal(cost.passed, false);
  assert.match(cost.reasons.join(), /cost\/request regressed by \+10\.001%/);

  // Decimal values have no exact binary form. Reaching the limit is still allowed.
  for (const baseline of [0.1, 0.3, 0.7, 1.1, 2.3]) {
    const candidate = Number((baseline * 1.1).toFixed(4));
    const result = comparePerfRuns(perfRun(10, baseline), perfRun(10, candidate), limits);
    assert.equal(result.passed, true, `${baseline} -> ${candidate}`);
  }
});

test("Perf gate does not use the rounded averages of a report", () => {
  const cheap = (totalCostUsd) => perfRun(10, 0, { requests: 1000, failed: 0, totalCostUsd });
  const cost = comparePerfRuns(cheap(0.0001), cheap(0.0004), { maxCostRegressionPct: 10 });
  assert.equal(cost.costDeltaPct, 300);
  assert.equal(cost.passed, false);

  const failing = perfRun(10, 0, { requests: 100000, failed: 5004, errorRate: 0.05 });
  assert.equal(comparePerfRuns(perfRun(10, 0), failing, { maxErrorRate: 0.05 }).passed, false);
});

test("Perf gate detects a cost that starts from zero", () => {
  const limit = { maxCostRegressionPct: 10 };
  const result = comparePerfRuns(perfRun(10, 0), perfRun(10, 0.01), limit);
  assert.equal(result.costDeltaPct, null);
  assert.equal(result.passed, false);
  assert.equal(comparePerfRuns(perfRun(10, 0), perfRun(10, 0.01)).passed, true);
  assert.equal(comparePerfRuns(perfRun(10, 0), perfRun(10, 0), limit).passed, true);
});

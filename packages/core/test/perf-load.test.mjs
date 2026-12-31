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

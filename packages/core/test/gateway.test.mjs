import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  callThroughGateway,
  resolveGatewayRoute,
  summarizeGatewayUsage,
  clearGatewayCache,
  getGatewayCacheStats,
  saveGatewayConfig,
  loadGatewayConfig,
  GatewayBudgetError,
} from "../dist/index.js";

function makeTempProject(models, networkMode = "closed") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aide-gateway-test-"));
  const project = {
    root,
    rootDir: root,
    manifest: {
      name: "gateway-test",
      version: "0.1.0",
      network: { mode: networkMode, allowedEndpoints: [] },
      models,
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
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

function startFakeLlmServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}/v1`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test("Gateway integration: primary endpoint fails (500) -> fallback answers (200) and trace records it", async () => {
  const primarySrv = await startFakeLlmServer((_req, res) => {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "primary overloaded" }));
  });
  const fallbackSrv = await startFakeLlmServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: "assistant", content: "fallback-ok" } }],
        usage: { prompt_tokens: 12, completion_tokens: 6 },
      })
    );
  });

  const { project, cleanup } = makeTempProject([
    { id: "primary-local", provider: "local", model: "llama-3", endpoint: primarySrv.url },
    { id: "fallback-local", provider: "local", model: "qwen-2.5", endpoint: fallbackSrv.url },
  ]);

  try {
    const res = await callThroughGateway(
      project,
      {
        taskType: "chat",
        agentId: "triage",
        runId: "run-1",
        messages: [{ role: "user", content: "Hello" }],
      },
      {
        version: "1",
        routes: [{ id: "default", taskType: "*", primary: "primary-local", fallbacks: ["fallback-local"], maxRetries: 0 }],
        cache: { enabled: false },
      }
    );

    assert.equal(res.response.content, "fallback-ok");
    assert.equal(res.modelId, "fallback-local");
    assert.equal(res.fallbackUsed, true);
    assert.equal(res.attempts.length, 2);
    assert.equal(res.attempts[0].modelId, "primary-local");
    assert.equal(res.attempts[0].ok, false);
    assert.equal(res.attempts[1].modelId, "fallback-local");
    assert.equal(res.attempts[1].ok, true);
  } finally {
    await primarySrv.close();
    await fallbackSrv.close();
    cleanup();
  }
});

test("Gateway sensitivity rule keeps restricted requests on local models only", () => {
  const { project, cleanup } = makeTempProject(
    [
      { id: "cloud-gpt", provider: "openai", model: "gpt-4o", endpoint: "https://api.openai.com/v1" },
      { id: "local-llama", provider: "local", model: "llama3.1", endpoint: "http://127.0.0.1:11434/v1" },
    ],
    "open"
  );
  try {
    const cfg = {
      version: "1",
      routes: [
        {
          id: "restricted",
          sensitivity: "restricted",
          primary: "cloud-gpt",
          fallbacks: ["local-llama"],
          localOnly: true,
        },
      ],
    };
    const resolved = resolveGatewayRoute(project, cfg, { sensitivity: "restricted" });
    assert.deepEqual(
      resolved.candidates.map((m) => m.id),
      ["local-llama"]
    );
  } finally {
    cleanup();
  }
});

test("Gateway budget hard-stop throws GatewayBudgetError with exact amount", async () => {
  const { project, cleanup } = makeTempProject(
    [{ id: "paid-model", provider: "local", model: "paid", endpoint: "http://127.0.0.1:11434/v1" }],
    "closed"
  );
  try {
    const cfg = {
      version: "1",
      routes: [{ id: "default", taskType: "*", primary: "paid-model" }],
      budgets: { perRunUsd: 0.05 },
      costTable: { "paid-model": { inputPer1kUsd: 0.04, outputPer1kUsd: 0.04 } },
      cache: { enabled: false },
    };
    const fakeInvoker = async () => ({
      content: "ok",
      toolCalls: [],
      inputTokens: 1000,
      outputTokens: 1000,
      latencyMs: 5,
    });

    // First call spends $0.08 (> $0.05 limit)
    const first = await callThroughGateway(
      project,
      { runId: "run-budget", agentId: "claims", messages: [{ role: "user", content: "hi" }], invoker: fakeInvoker },
      cfg
    );
    assert.equal(first.costUsd, 0.08);

    // Second call in same run must hard-stop
    await assert.rejects(
      () =>
        callThroughGateway(
          project,
          { runId: "run-budget", agentId: "claims", messages: [{ role: "user", content: "again" }], invoker: fakeInvoker },
          cfg
        ),
      (err) => {
        assert.ok(err instanceof GatewayBudgetError);
        assert.equal(err.scope, "run");
        assert.equal(err.currentUsd, 0.08);
        assert.equal(err.limitUsd, 0.05);
        return true;
      }
    );

    const summary = summarizeGatewayUsage(project.root);
    assert.equal(summary.totalCalls, 1);
    assert.equal(summary.totalCostUsd, 0.08);
    assert.equal(summary.byAgent.claims.calls, 1);
  } finally {
    cleanup();
  }
});

test("Gateway response cache, record/replay cassette, and structured output repair retries", async () => {
  const { project, cleanup } = makeTempProject([
    { id: "local-m", provider: "local", model: "qwen", endpoint: "http://127.0.0.1:11434/v1" },
  ]);
  try {
    let calls = 0;
    const cfg = {
      version: "1",
      routes: [{ id: "default", taskType: "*", primary: "local-m" }],
      cache: { enabled: true, ttlSeconds: 60 },
      recordReplay: { mode: "record", cassette: "ci-suite" },
    };
    saveGatewayConfig(project.root, cfg);
    assert.equal(loadGatewayConfig(project).routes[0].primary, "local-m");

    const schema = {
      type: "object",
      properties: { verdict: { type: "string" } },
      required: ["verdict"],
    };

    // First call returns invalid JSON, repair retry fixes it
    const repairInvoker = async () => {
      calls += 1;
      if (calls === 1) return { content: "not valid json", toolCalls: [] };
      return { content: '{"verdict":"approve"}', toolCalls: [] };
    };

    const r1 = await callThroughGateway(
      project,
      {
        messages: [{ role: "user", content: "decide" }],
        jsonSchema: schema,
        maxRepairRetries: 2,
        invoker: repairInvoker,
      },
      cfg
    );
    assert.equal(r1.cacheStatus, "miss");
    assert.equal(r1.repairAttempts, 1);
    assert.deepEqual(r1.parsedJson, { verdict: "approve" });
    assert.equal(calls, 2);

    // Second identical call hits cache (no invoker call)
    const r2 = await callThroughGateway(
      project,
      {
        messages: [{ role: "user", content: "decide" }],
        jsonSchema: schema,
        invoker: async () => {
          throw new Error("should not invoke on cache hit");
        },
      },
      cfg
    );
    assert.equal(r2.cacheStatus, "hit");
    assert.deepEqual(r2.parsedJson, { verdict: "approve" });
    assert.equal(getGatewayCacheStats(project.root).entries, 1);
    assert.equal(clearGatewayCache(project.root), 1);

    // Replay mode serves directly from recorded cassette offline
    const r3 = await callThroughGateway(
      project,
      {
        messages: [{ role: "user", content: "decide" }],
        jsonSchema: schema,
        invoker: async () => {
          throw new Error("should not invoke in replay mode");
        },
      },
      { ...cfg, recordReplay: { mode: "replay", cassette: "ci-suite" } }
    );
    assert.equal(r3.cacheStatus, "replay");
    assert.deepEqual(r3.parsedJson, { verdict: "approve" });
  } finally {
    cleanup();
  }
});

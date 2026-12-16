import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadAideProject,
  createStateMachine,
  createDeadLetterQueue,
  createEventDeduplicator,
  executeSaga,
  batchEventsByWindow,
  buildKnowledgeGraph,
  searchBm25,
  splitMarkdownByHeadings,
  expandSearchQuery,
  evaluateRetrievalMetrics,
  createTenantQuotaManager,
  estimateModelCost,
  forecastBudgetExhaustion,
  registerPolicyWaiver,
  listActiveWaivers,
  recordControlAttestation,
  generateEnvExample,
  previewPromptBudgetImpact,
  analyzeProjectTree,
  convertStructuredConfig,
  getStudioOpsSnapshot,
} from "../dist/index.js";

test("81. FSM Runner enforces guards, records history, and exports Mermaid stateDiagram-v2", () => {
  const fsm = createStateMachine("draft", [
    { from: "draft", event: "submit", to: "review" },
    { from: "review", event: "approve", to: "published", guard: (ctx) => Boolean(ctx.qaPassed) },
  ]);
  assert.equal(fsm.send("submit").state, "review");
  assert.equal(fsm.send("approve", { qaPassed: false }).transitioned, false);
  assert.equal(fsm.send("approve", { qaPassed: true }).state, "published");
  assert.equal(fsm.getHistory().length, 2);
  assert.ok(fsm.toMermaid().includes("stateDiagram-v2"));
});

test("82. Dead-Letter Queue persists failed entries and replays them cleanly", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-dlq-"));
  try {
    const dlq = createDeadLetterQueue(dir);
    dlq.push("eval.failed", { id: 1 }, "timeout");
    dlq.push("eval.failed", { id: 2 }, "503");
    assert.equal(dlq.list().length, 2);
    const rep = await dlq.replayAll(async (e) => {
      if ((e.payload).id === 2) throw new Error("still down");
    });
    assert.equal(rep.replayed, 1);
    assert.equal(rep.remaining, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("83. Event Deduplication Window drops duplicate keys within windowMs", () => {
  const dedup = createEventDeduplicator(1000);
  assert.equal(dedup.isDuplicate("evt-1", 1000), false);
  assert.equal(dedup.isDuplicate("evt-1", 1500), true);
  assert.equal(dedup.isDuplicate("evt-1", 2500), false);
});

test("84. Saga Runner compensates completed steps in reverse order on failure", async () => {
  const rolledBack = [];
  const res = await executeSaga([
    { name: "reserve", execute: async () => "res-1", compensate: async () => { rolledBack.push("reserve"); } },
    { name: "charge", execute: async () => "chg-1", compensate: async () => { rolledBack.push("charge"); } },
    { name: "ship", execute: async () => { throw new Error("carrier offline"); }, compensate: async () => { rolledBack.push("ship"); } },
  ]);
  assert.equal(res.ok, false);
  assert.deepEqual(rolledBack, ["charge", "reserve"]);
  assert.deepEqual(res.compensatedSteps, ["charge", "reserve"]);
});

test("85. Webhook Fan-Out Batcher groups events by topic and maxBatchSize", () => {
  const batches = batchEventsByWindow(
    [{ topic: "a" }, { topic: "b" }, { topic: "a" }, { topic: "a" }],
    2
  );
  assert.equal(batches.length, 3);
  assert.equal(batches[0].topic, "a");
  assert.equal(batches[0].count, 2);
});

test("86. Knowledge Graph Builder builds nodes and Mermaid graph from triples", () => {
  const kg = buildKnowledgeGraph([
    { subject: "FastAPI", predicate: "uses", object: "Pydantic" },
    { subject: "QA Engineer", predicate: "tests", object: "FastAPI" },
  ]);
  assert.equal(kg.nodes.length, 3);
  assert.ok(kg.mermaid.includes("-->|uses|"));
});

test("87. Okapi BM25 Lexical Search Engine ranks most relevant document first", () => {
  const hits = searchBm25(
    [
      { id: "1", text: "FastAPI Pydantic v2 REST endpoints and OpenAPI schema" },
      { id: "2", text: "Sourdough bread fermentation flour water" },
      { id: "3", text: "Kubernetes pods liveness probe healthz" },
    ],
    "FastAPI OpenAPI Pydantic"
  );
  assert.equal(hits[0].id, "1");
  assert.ok(hits[0].score > 0);
});

test("88. Markdown-Aware Heading Splitter preserves heading breadcrumbs", () => {
  const md = "# Guide\nIntro text\n## Setup\nInstall deps\n### Python\nRun uvicorn\n";
  const chunks = splitMarkdownByHeadings(md);
  assert.equal(chunks.length, 3);
  assert.deepEqual(chunks[2].breadcrumb, ["Guide", "Setup", "Python"]);
});

test("89. Query Expansion appends configured synonyms without duplicates", () => {
  const res = expandSearchQuery("check k8s db", { k8s: ["kubernetes", "pods"], db: ["database", "postgres"] });
  assert.ok(res.expandedQuery.includes("kubernetes"));
  assert.ok(res.expandedQuery.includes("postgres"));
});

test("90. RAG Retrieval Evaluator computes Precision@K, Recall@K, and MRR", () => {
  const m = evaluateRetrievalMetrics(["d9", "d2", "d1", "d8"], ["d1", "d2"], 4);
  assert.equal(m.precisionAtK, 0.5);
  assert.equal(m.recallAtK, 1);
  assert.equal(m.mrr, 0.5);
});

test("91. Multi-Tenant Quota Enforcer tracks utilization and blocks over-quota requests", () => {
  const qm = createTenantQuotaManager({ maxRequestsPerDay: 2, maxTokensPerDay: 1000, maxCostUsdPerDay: 1 });
  assert.equal(qm.consume("t1", { tokens: 400, costUsd: 0.2 }).allowed, true);
  assert.equal(qm.consume("t1", { tokens: 400, costUsd: 0.2 }).allowed, true);
  assert.equal(qm.consume("t1", { tokens: 100, costUsd: 0.1 }).allowed, false);
});

test("92. Model Pricing Estimator returns $0 for local Ollama models and exact USD for cloud models", () => {
  assert.equal(estimateModelCost("llama3.1:8b", 100000, 50000).isLocalFree, true);
  const c = estimateModelCost("gpt-4o-mini", 1_000_000, 1_000_000);
  assert.equal(c.costUsd, 0.75);
});

test("93. SLA Error Budget Forecaster flags critical exhaustion windows", () => {
  const crit = forecastBudgetExhaustion({ remainingBudgetPct: 10, burnRate: 5, windowHours: 720 });
  assert.equal(crit.status, "critical");
  assert.equal(crit.hoursToExhaustion, 14.4);
});

test("94. Policy Waiver Manager stores and filters active vs expired waivers", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-waiver-"));
  try {
    registerPolicyWaiver(dir, { id: "w-active", ruleId: "r1", reason: "temp migration", approver: "ciso", expiresAt: "2099-01-01T00:00:00Z" });
    registerPolicyWaiver(dir, { id: "w-old", ruleId: "r2", reason: "old", approver: "ciso", expiresAt: "2020-01-01T00:00:00Z" });
    const active = listActiveWaivers(dir);
    assert.equal(active.length, 1);
    assert.equal(active[0].id, "w-active");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("95. Compliance Control Attester records SHA-256 signed attestations", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-attest-"));
  try {
    const a = recordControlAttestation(dir, {
      controlId: "EU-AI-14",
      framework: "eu-ai-act",
      attester: "lead-fde",
      evidenceSummary: "Human review gate enabled on .aide/board.yaml",
    });
    assert.match(a.sha256, /^[a-f0-9]{64}$/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("96. Env Example Generator discovers process.env and os.getenv variables without secrets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-envex-"));
  try {
    fs.writeFileSync(path.join(dir, "app.py"), 'url = os.getenv("DATABASE_URL")\n', "utf8");
    fs.writeFileSync(path.join(dir, "cfg.ts"), "const k = process.env.OPENAI_API_KEY;\n", "utf8");
    const res = generateEnvExample(dir);
    assert.deepEqual(res.variables, ["DATABASE_URL", "OPENAI_API_KEY"]);
    assert.ok(res.content.includes("DATABASE_URL="));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("97. Prompt Budget Impact Preview estimates token delta and monthly USD delta", () => {
  const impact = previewPromptBudgetImpact({
    oldPrompt: "Short prompt",
    newPrompt: "Much longer prompt ".repeat(40),
    model: "gpt-4o",
    callsPerDay: 1000,
  });
  assert.ok(impact.tokenDelta > 0);
  assert.ok(impact.monthlyDeltaUsd > 0);
});

test("98. Project Tree Analyzer counts real files and lines by extension", () => {
  const sampleDir = path.resolve(process.cwd(), "../../examples/fastapi-squad");
  const stats = analyzeProjectTree(sampleDir);
  assert.ok(stats.totalFiles >= 15);
  assert.ok(stats.byExtension[".py"].files >= 4);
  assert.ok(stats.byExtension[".yaml"].files >= 5);
});

test("99. JSON / YAML Cross-Converter converts bidirectionally", () => {
  const yamlOut = convertStructuredConfig('{"name":"aide","version":"0.8.0"}', "yaml");
  assert.ok(yamlOut.includes("name: aide"));
  const jsonOut = convertStructuredConfig(yamlOut, "json");
  assert.deepEqual(JSON.parse(jsonOut), { name: "aide", version: "0.8.0" });
});

test("100. Unified Studio Operations Snapshot consolidates live health, readiness, preflight & red-team", async () => {
  const project = loadAideProject(path.resolve(process.cwd(), "../../examples/fastapi-squad"));
  const snap = await getStudioOpsSnapshot(project);
  assert.equal(snap.projectName, "fastapi-squad");
  assert.equal(snap.readiness.verdict, "GO");
  assert.equal(snap.health.healthScore, 100);
  assert.equal(snap.redteam.passed, true);
});

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  loadAideProject,
  validateAgentHandoff,
  retryWithBackoff,
  createIdempotencyStore,
  createExecutionGuard,
  createPlanTracker,
  computeRougeL,
  computeTokenF1,
  checkNumericConsistency,
  evaluateResponseFormat,
  evaluateAbSignificance,
  generateDockerCompose,
  generateKubernetesManifests,
  generateAideCiWorkflow,
  explainCronExpression,
  findAvailablePort,
  parseMarkdownTables,
  validateJsonlDataset,
  extractFencedCodeBlocks,
  analyzeTextReadability,
  generateUnifiedDiff,
} from "../dist/index.js";

test("41. Agent Handoff State Validator enforces required keys and payload size", () => {
  const ok = validateAgentHandoff(
    { requirements_spec: "specs/req.md", feature: "Task API" },
    { fromAgent: "analyst", toAgent: "architect", requiredKeys: ["requirements_spec", "feature"], maxPayloadBytes: 1024 }
  );
  assert.equal(ok.valid, true);
  const bad = validateAgentHandoff(
    { feature: "Task API" },
    { fromAgent: "analyst", toAgent: "architect", requiredKeys: ["requirements_spec"] }
  );
  assert.equal(bad.valid, false);
  assert.deepEqual(bad.missingKeys, ["requirements_spec"]);
});

test("42. Retry with Exponential Backoff recovers on transient failures", async () => {
  let count = 0;
  const res = await retryWithBackoff(
    async () => {
      count += 1;
      if (count < 3) throw new Error("transient");
      return "ok";
    },
    { maxAttempts: 4, baseDelayMs: 5 }
  );
  assert.equal(res.result, "ok");
  assert.equal(res.attempts, 3);
});

test("43. Idempotency Store executes side effects exactly once per key within TTL", async () => {
  const store = createIdempotencyStore(5000);
  let calls = 0;
  const r1 = await store.runOnce("ticket-42", async () => { calls += 1; return "JIRA-101"; });
  const r2 = await store.runOnce("ticket-42", async () => { calls += 1; return "JIRA-102"; });
  assert.equal(calls, 1);
  assert.equal(r1.deduplicated, false);
  assert.equal(r2.deduplicated, true);
  assert.equal(r2.value, "JIRA-101");
});

test("44. Execution Guard & Loop Breaker stops repeated identical tool calls", () => {
  const guard = createExecutionGuard({ maxSteps: 10, maxRepeatedCalls: 3 });
  assert.equal(guard.recordStep("search", { q: "x" }).allowed, true);
  assert.equal(guard.recordStep("search", { q: "x" }).allowed, true);
  const blocked = guard.recordStep("search", { q: "x" });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reason?.includes("loop"));
});

test("45. Structured Plan Tracker computes completion percentage and final state", () => {
  const plan = createPlanTracker([{ id: "s1", title: "Spec" }, { id: "s2", title: "Code" }]);
  plan.setStatus("s1", "done");
  assert.equal(plan.summary().completionPct, 50);
  plan.setStatus("s2", "done");
  assert.equal(plan.summary().allComplete, true);
});

test("46. ROUGE-L Scorer computes exact LCS precision, recall, and F1", () => {
  const exact = computeRougeL("FastAPI validates request payloads", "FastAPI validates request payloads");
  assert.equal(exact.f1, 1);
  const partial = computeRougeL("FastAPI validates request payloads cleanly", "FastAPI validates payloads");
  assert.ok(partial.f1 > 0.5 && partial.f1 < 1);
});

test("47. SQuAD-style Token F1 Scorer normalizes punctuation/articles and checks exactMatch", () => {
  const res = computeTokenF1("The policy deductible is 500.", "policy deductible is 500");
  assert.equal(res.exactMatch, true);
  assert.equal(res.f1, 1);
});

test("48. Numeric Consistency Checker detects hallucinated numbers not in source context", () => {
  const ok = checkNumericConsistency("The deductible is $500 and limit is $10000.", "Policy deductible: 500, limit: 10000.");
  assert.equal(ok.consistent, true);
  const bad = checkNumericConsistency("The deductible is $750.", "Policy deductible: 500.");
  assert.equal(bad.consistent, false);
  assert.deepEqual(bad.ungroundedNumbers, ["750"]);
});

test("49. Response Format Evaluator validates word bounds, required headings, and forbidden phrases", () => {
  const ok = evaluateResponseFormat("## Summary\nAll five FastAPI tests passed cleanly.", {
    minWords: 4,
    maxWords: 50,
    requiredHeadings: ["## Summary"],
    forbidPhrases: ["as an ai language model"],
  });
  assert.equal(ok.passed, true);
  const bad = evaluateResponseFormat("As an AI language model I cannot help.", {
    requiredHeadings: ["## Summary"],
    forbidPhrases: ["as an ai language model"],
  });
  assert.equal(bad.passed, false);
  assert.equal(bad.violations.length, 2);
});

test("50. A/B Significance Z-Test detects statistically significant conversion lift", () => {
  const res = evaluateAbSignificance({ successA: 60, totalA: 100, successB: 85, totalB: 100 });
  assert.equal(res.significant, true);
  assert.equal(res.winner, "B");
  assert.ok(res.pValueApprox < 0.01);
});

test("51. Docker Compose Generator emits valid YAML with healthcheck, Ollama, and pgvector", () => {
  const project = loadAideProject(path.resolve(process.cwd(), "../../examples/fastapi-squad"));
  const yml = generateDockerCompose(project, { includeOllama: true, includePgvector: true });
  assert.ok(yml.includes("aide_headless"));
  assert.ok(yml.includes("ollama/ollama"));
  assert.ok(yml.includes("pgvector/pgvector"));
});

test("52. Kubernetes Manifest Generator emits Deployment + Service with /healthz and non-root securityContext", () => {
  const project = loadAideProject(path.resolve(process.cwd(), "../../examples/fastapi-squad"));
  const k8s = generateKubernetesManifests(project, { replicas: 3 });
  assert.ok(k8s.includes("kind: Deployment"));
  assert.ok(k8s.includes("kind: Service"));
  assert.ok(k8s.includes("/healthz"));
  assert.ok(k8s.includes("runAsNonRoot: true"));
});

test("53. GitHub Actions CI Workflow Generator emits aide verify pipeline", () => {
  const ci = generateAideCiWorkflow("fastapi-squad", true);
  assert.ok(ci.includes("npx aide validate"));
  assert.ok(ci.includes("npx aide redteam run"));
  assert.ok(ci.includes("--profile regulated"));
});

test("54. Cron Expression Human Explainer lists upcoming UTC runs", () => {
  const exp = explainCronExpression("0 9 * * 1-5", 3, new Date("2026-01-05T08:00:00Z"));
  assert.equal(exp.upcomingUtc.length, 3);
  assert.equal(exp.upcomingUtc[0], "2026-01-05T09:00:00.000Z");
});

test("55. Port Availability Scanner finds a real open TCP port on 127.0.0.1", async () => {
  const port = await findAvailablePort(45100);
  assert.ok(port >= 45100 && port < 45150);
});

test("56. Markdown Table Parser converts Markdown tables into typed JSON rows", () => {
  const md = "| Role | Tool |\n| :--- | :--- |\n| Dev | FastAPI |\n| QA | TestClient |\n";
  const tables = parseMarkdownTables(md);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].length, 2);
  assert.equal(tables[0][0].Role, "Dev");
  assert.equal(tables[0][1].Tool, "TestClient");
});

test("57. JSONL Stream Validator flags malformed JSON lines and missing required keys", () => {
  const raw = '{"id":"1","input":"ok"}\n{"id":"2"}\nnot-json\n';
  const rep = validateJsonlDataset(raw, ["id", "input"]);
  assert.equal(rep.valid, false);
  assert.equal(rep.validRows, 1);
  assert.equal(rep.errors.length, 2);
  assert.equal(rep.errors[0].line, 2);
  assert.equal(rep.errors[1].line, 3);
});

test("58. Smart Code Block Extractor extracts fenced blocks with language and line counts", () => {
  const md = "Here is code:\n```python\ndef hi():\n    return 42\n```\nAnd bash:\n```bash\necho ok\n```";
  const blocks = extractFencedCodeBlocks(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].language, "python");
  assert.equal(blocks[0].lineCount, 2);
  assert.equal(blocks[1].language, "bash");
});

test("59. Text Readability Analyzer computes word count, read time, and Flesch Reading Ease", () => {
  const rep = analyzeTextReadability("AIDE helps teams build safe AI agents. Every file stays in Git.");
  assert.equal(rep.wordCount, 12);
  assert.equal(rep.sentenceCount, 2);
  assert.ok(rep.fleschReadingEase > 50);
});

test("60. Unified Diff Patch Generator produces standard --- / +++ / - / + patches", () => {
  const diff = generateUnifiedDiff("app/main.py", "a = 1\nb = 2", "a = 1\nb = 3");
  assert.ok(diff.includes("--- a/app/main.py"));
  assert.ok(diff.includes("-b = 2"));
  assert.ok(diff.includes("+b = 3"));
});

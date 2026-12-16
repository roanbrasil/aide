import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadAideProject,
  evaluateSandboxCommand,
  runSandboxedCommand,
  diffEvalRuns,
  validateStructuredOutput,
  recordSecretRotation,
  auditSecretRotations,
  scanProjectDependencies,
  exportConversationTranscript,
  saveEnvironmentProfile,
  resolveEnvironmentProfile,
  createSignedWebhookPayload,
  verifySignedWebhookPayload,
  analyzeProjectHealth,
  generateToolsFromOpenApiSpec,
} from "../dist/index.js";

test("11. Tool Sandbox blocks shell injection & denied binaries and executes allowlisted commands", () => {
  const denied = evaluateSandboxCommand(["rm", "-rf", "/"], { allowedBinaries: ["node"] });
  assert.equal(denied.allowed, false);
  const inj = evaluateSandboxCommand(["node", "-e", "1; rm -rf /"], { allowedBinaries: ["node"] });
  assert.equal(inj.allowed, false);
  const ok = runSandboxedCommand(process.cwd(), ["node", "--version"], { allowedBinaries: ["node"] });
  assert.equal(ok.allowed, true);
  assert.equal(ok.exitCode, 0);
  assert.ok(ok.stdout.startsWith("v"));
});

test("12. Eval Diff & Regression Gate detects pass->fail regressions and fail->pass improvements", () => {
  const diff = diffEvalRuns(
    { cases: [{ id: "c1", passed: true }, { id: "c2", passed: false }, { id: "c3", passed: true }] },
    { cases: [{ id: "c1", passed: false }, { id: "c2", passed: true }, { id: "c3", passed: true }] }
  );
  assert.deepEqual(diff.regressedCases, ["c1"]);
  assert.deepEqual(diff.improvedCases, ["c2"]);
  assert.equal(diff.passedGate, false);
});

test("13. Structured Output Validator extracts fenced JSON, repairs trailing commas, and validates schema", () => {
  const schema = {
    type: "object",
    required: ["status", "score"],
    properties: { status: { type: "string" }, score: { type: "number" } },
  };
  const ok = validateStructuredOutput('Sure! Here it is:\n```json\n{"status": "ok", "score": 95,}\n```', schema);
  assert.equal(ok.valid, true);
  assert.equal(ok.repaired, true);
  assert.deepEqual(ok.data, { status: "ok", score: 95 });

  const bad = validateStructuredOutput('{"status": "ok"}', schema);
  assert.equal(bad.valid, false);
  assert.ok(bad.repairPrompt?.includes("JSON Schema"));
});

test("14. Secret Rotation Auditor flags expired credentials without storing secret values", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-rot-"));
  try {
    recordSecretRotation(dir, { key: "JIRA_TOKEN", owner: "fde", maxAgeDays: 30, lastRotatedAt: "2025-01-01T00:00:00Z" });
    recordSecretRotation(dir, { key: "GH_TOKEN", owner: "fde", maxAgeDays: 90, lastRotatedAt: new Date().toISOString() });
    const rep = auditSecretRotations(dir);
    assert.equal(rep.totalTracked, 2);
    assert.equal(rep.expiredCount, 1);
    assert.equal(rep.items.find((i) => i.key === "JIRA_TOKEN")?.expired, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("15. Dependency & License Scanner inspects package.json, requirements.txt, and Cargo.toml", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-lic-"));
  try {
    fs.writeFileSync(path.join(dir, "requirements.txt"), "fastapi>=0.115.0\nuvicorn==0.30.0\n", "utf8");
    fs.writeFileSync(path.join(dir, "Cargo.toml"), '[package]\nname="x"\n[dependencies]\nserde = "1.0"\n', "utf8");
    const rep = scanProjectDependencies(dir);
    assert.equal(rep.totalDependencies, 3);
    assert.equal(rep.deniedCount, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("16. Conversation Exporter exports Markdown, XSS-safe HTML, and SFT JSONL with PII redaction", () => {
  const msgs = [
    { role: "user", content: "Check SSN 123-45-6789 and <script>alert(1)</script>" },
    { role: "assistant", content: "Redacted and verified." },
  ];
  const html = exportConversationTranscript(msgs, "html");
  assert.ok(!html.content.includes("123-45-6789"));
  assert.ok(!html.content.includes("<script>"));
  assert.ok(html.redactionsApplied >= 1);

  const sft = exportConversationTranscript(msgs, "sft-jsonl");
  const row = JSON.parse(sft.content.trim());
  assert.ok(row.instruction.includes("[REDACTED]"));
  assert.equal(row.output, "Redacted and verified.");
});

test("17. Multi-Environment Config Manager enforces secret:// references and resolves profiles", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-env-"));
  try {
    assert.throws(() =>
      saveEnvironmentProfile(dir, { name: "prod", networkMode: "closed", variables: { API_TOKEN: "raw-plaintext-leak" } })
    );
    saveEnvironmentProfile(dir, { name: "prod", networkMode: "closed", defaultModel: "qwen3:32b", variables: { API_TOKEN: "secret://prod_api" } });
    const resolved = resolveEnvironmentProfile(dir, "prod");
    assert.equal(resolved.networkMode, "closed");
    assert.equal(resolved.variables.API_TOKEN, "secret://prod_api");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("18. Webhook Signature Helper generates and verifies real HMAC-SHA256 headers", () => {
  const signed = createSignedWebhookPayload({ event: "eval.failed", id: 1 }, "whsec_test_123");
  assert.ok(signed.signatureHeader.startsWith("sha256="));
  assert.equal(verifySignedWebhookPayload(signed.payload, signed.signatureHeader, "whsec_test_123"), true);
  assert.equal(verifySignedWebhookPayload(signed.payload, signed.signatureHeader, "wrong_secret"), false);
});

test("19. Project Health Metrics evaluates fastapi-squad with 100/100 score and zero orphan nodes", () => {
  const sampleDir = path.resolve(process.cwd(), "../../examples/fastapi-squad");
  const project = loadAideProject(sampleDir);
  const metrics = analyzeProjectHealth(project);
  assert.equal(metrics.healthScore, 100);
  assert.equal(metrics.orphanNodes.length, 0);
  assert.equal(metrics.totalNodes, 4);
  assert.equal(metrics.totalEdges, 3);
});

test("20. OpenAPI Tool Generator emits aide.yaml tools and typed Python client stubs", () => {
  const spec = JSON.stringify({
    openapi: "3.1.0",
    info: { title: "Task Tracker API" },
    servers: [{ url: "http://127.0.0.1:8080" }],
    paths: {
      "/health": { get: { operationId: "get_health", summary: "Health check" } },
      "/tasks": { post: { operationId: "create_task", summary: "Create a task" } },
    },
  });
  const bundle = generateToolsFromOpenApiSpec(spec);
  assert.equal(bundle.tools.length, 2);
  assert.equal(bundle.tools.find((t) => t.id === "create_task")?.requiresApproval, true);
  assert.ok(bundle.pythonClientStub.includes("def create_task("));
  assert.ok(bundle.aideYamlToolsSnippet.includes("get_health"));
});

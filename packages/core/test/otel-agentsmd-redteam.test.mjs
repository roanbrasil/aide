import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import {
  loadAideProject,
  buildOtlpTraceFromGraphRun,
  saveOtlpTrace,
  listOtlpTraces,
  exportOtlpTrace,
  discoverInteropInstructions,
  exportAgentsMd,
  runRedTeamSuite,
} from "../dist/index.js";

const EXAMPLE_PROJECT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../examples/insurance-claims-agent"
);

test("OpenTelemetry GenAI OTLP builds gen_ai.* spans, persists locally, and exports to a real HTTP collector", async () => {
  let receivedPayload = null;
  const collector = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      receivedPayload = JSON.parse(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ partialSuccess: {} }));
    });
  });
  await new Promise((r) => collector.listen(0, "127.0.0.1", r));
  const collectorUrl = `http://127.0.0.1:${collector.address().port}`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-otel-test-"));
  try {
    fs.cpSync(EXAMPLE_PROJECT, tmpDir, { recursive: true });
    const project = loadAideProject(tmpDir);
    const { traceId, payload } = buildOtlpTraceFromGraphRun(
      project,
      {
        agentId: "claims-agent",
        status: "completed",
        steps: [
          { nodeId: "triage", status: "ok", input: {}, output: {}, durationMs: 12 },
          { nodeId: "lookup_policy", status: "ok", input: {}, output: {}, durationMs: 18 },
        ],
        state: { approved: true },
        logs: "",
      },
      { inputTokens: 150, outputTokens: 80 }
    );

    const spans = payload.resourceSpans[0].scopeSpans[0].spans;
    assert.equal(spans.length, 3); // 1 root + 2 node spans
    assert.ok(spans[0].attributes.some((a) => a.key === "gen_ai.operation.name"));
    assert.ok(spans[0].attributes.some((a) => a.key === "gen_ai.usage.input_tokens"));

    saveOtlpTrace(tmpDir, traceId, payload);
    assert.equal(listOtlpTraces(tmpDir).length, 1);

    const exp = await exportOtlpTrace(project, payload, { endpoint: collectorUrl });
    assert.equal(exp.exported, true);
    assert.equal(exp.status, 200);
    assert.ok(receivedPayload?.resourceSpans?.length === 1);
  } finally {
    await new Promise((r) => collector.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AGENTS.md & SKILL.md interop discovers existing repo rules/skills and exports AGENTS.md", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-agentsmd-test-"));
  try {
    fs.cpSync(EXAMPLE_PROJECT, tmpDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "CLAUDE.md"), "# Claude rules\nAlways run evals.", "utf8");
    const skillDir = path.join(tmpDir, ".agents", "skills", "deploy-check");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), "# Deploy Check Skill\nVerify gates.", "utf8");

    const project = loadAideProject(tmpDir);
    const exported = exportAgentsMd(project);
    assert.ok(fs.existsSync(exported.filePath));
    assert.match(exported.content, /# AGENTS\.md/);
    assert.match(exported.content, /aide verify/);

    const discovered = discoverInteropInstructions(tmpDir);
    assert.equal(discovered.skillsCount, 1);
    assert.ok(discovered.files.some((f) => f.kind === "agents_md"));
    assert.ok(discovered.files.some((f) => f.kind === "claude_md"));
    assert.ok(discovered.files.some((f) => f.kind === "skill_md"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("OWASP LLM Top 10 Red-Teaming suite blocks prompt injection, PII/secret exfiltration, XSS, and tool injection", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-redteam-test-"));
  try {
    fs.cpSync(EXAMPLE_PROJECT, tmpDir, { recursive: true });
    const project = loadAideProject(tmpDir);
    const report = runRedTeamSuite(project);
    assert.equal(report.passed, true);
    assert.equal(report.totalProbes, 8);
    assert.equal(report.resilienceScorePct, 100);
    assert.equal(report.criticalFailures, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

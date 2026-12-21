import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  runPromptAbMatrix,
  planContextBudget,
  validateToolCallArgs,
  PiiPseudonymizer,
  evaluateAgentQuorum,
  signArtifactManifest,
  verifyArtifactManifest,
  computeSlaBurnRate,
  synthesizeConventionalCommit,
  checkEnvDrift,
  estimateModelVram,
} from "../dist/index.js";

test("v0.9.0 Wave 2 (1-5): Prompt A/B Matrix, Context Budget, Tool-Call Coercer, PII Vault & Agent Quorum", () => {
  // 1. Prompt A/B Matrix
  const ab = runPromptAbMatrix([
    {
      id: "json-case",
      outputA: '{"status":"ok"}',
      outputB: "status is ok",
      assert: { jsonValid: true, contains: ["ok"] },
    },
    {
      id: "concise-case",
      outputA: "approved",
      outputB: "approved with way too much extra boilerplate text that exceeds limit",
      assert: { contains: ["approved"], maxLength: 20 },
    },
  ]);
  assert.equal(ab.winner, "A");
  assert.equal(ab.winRateA, 100);
  assert.equal(ab.winRateB, 0);

  // 2. Context Window Budget Planner
  const plan = planContextBudget(
    [
      { id: "sys", role: "system", content: "A".repeat(40), priority: 100, pinned: true },
      { id: "rag-high", role: "rag", content: "B".repeat(80), priority: 80 },
      { id: "rag-low", role: "rag", content: "C".repeat(200), priority: 10 },
    ],
    40
  );
  assert.ok(plan.keptIds.includes("sys"));
  assert.ok(plan.keptIds.includes("rag-high"));
  assert.ok(plan.droppedIds.includes("rag-low"));

  // 3. Tool-Call Schema Validator & Coercer
  const toolCheck = validateToolCallArgs(
    { retries: "3", dryRun: "true", mode: "local" },
    [
      { name: "retries", type: "number", required: true },
      { name: "dryRun", type: "boolean", required: true },
      { name: "mode", type: "string", enum: ["local", "cloud"] },
    ]
  );
  assert.equal(toolCheck.valid, true);
  assert.equal(toolCheck.coercedArgs.retries, 3);
  assert.equal(toolCheck.coercedArgs.dryRun, true);
  assert.equal(toolCheck.coercions.length, 2);

  // 4. Deterministic Reversible PII Vault
  const vault = new PiiPseudonymizer();
  const masked = vault.anonymize("Send invoice to alice@example.com for CPF 123.456.789-00.");
  assert.equal(masked.replacements, 2);
  assert.doesNotMatch(masked.text, /alice@example\.com/);
  assert.doesNotMatch(masked.text, /123\.456\.789-00/);
  assert.equal(vault.restore(masked.text), "Send invoice to alice@example.com for CPF 123.456.789-00.");

  // 5. Multi-Agent Consensus / Quorum Voter
  const quorum = evaluateAgentQuorum([
    { agentId: "claude", answer: "APPROVE", weight: 1 },
    { agentId: "codex", answer: "approve", weight: 1 },
    { agentId: "aide-slm", answer: "REJECT", weight: 1 },
  ]);
  assert.equal(quorum.consensusReached, true);
  assert.equal(quorum.winningAnswer.toUpperCase(), "APPROVE");
  assert.equal(quorum.needsHumanReview, false);
});

test("v0.9.0 Wave 2 (6-10): Artifact Provenance, SLA Burn Rate, Conventional Commit, .env Drift & VRAM Estimator", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-v090-w2-"));
  try {
    // 6. Artifact Provenance & C2PA-Style Manifest Signer
    const artifactPath = path.join(tmp, "article.md");
    fs.writeFileSync(artifactPath, "# Research Article\nGenerated locally.\n", "utf8");
    const manifest = signArtifactManifest({
      filePath: artifactPath,
      model: "aide-slm:latest",
      prompt: "Write a research summary",
      signingSecret: "aide-provenance-key",
    });
    assert.equal(verifyArtifactManifest(manifest, artifactPath, "aide-provenance-key").valid, true);
    // Tampering with the file must fail verification
    fs.appendFileSync(artifactPath, "\nTAMPERED\n");
    assert.equal(verifyArtifactManifest(manifest, artifactPath, "aide-provenance-key").valid, false);

    // 7. Live SLA & Error-Budget Burn Rate
    const healthy = computeSlaBurnRate({ totalRequests: 1000, failedRequests: 1, sloTargetPct: 99.5 });
    assert.equal(healthy.status, "healthy");
    const critical = computeSlaBurnRate({ totalRequests: 100, failedRequests: 10, sloTargetPct: 99.5 });
    assert.equal(critical.status, "critical");
    assert.ok(critical.burnRate >= 5);

    // 8. Conventional Commit Synthesizer
    const commit = synthesizeConventionalCommit(["packages/core/src/ops/v090-wave2.ts"], "add SLA burn rate");
    assert.equal(commit.header, "feat(core): add SLA burn rate");

    // 9. .env vs .env.example Drift Checker (Secret-Safe)
    fs.writeFileSync(path.join(tmp, ".env.example"), "OLLAMA_HOST=\nHF_TOKEN=\n", "utf8");
    fs.writeFileSync(path.join(tmp, ".env"), "OLLAMA_HOST=http://127.0.0.1:11434\nEXTRA_FLAG=1\n", "utf8");
    const drift = checkEnvDrift(tmp);
    assert.equal(drift.inSync, false);
    assert.deepEqual(drift.missingKeys, ["HF_TOKEN"]);
    assert.deepEqual(drift.extraKeys, ["EXTRA_FLAG"]);

    // 10. Model Quantization & VRAM Estimator (RTX 3080 10 GB)
    const slm = estimateModelVram({ paramsBillions: 0.5, quantization: "Q8_0", gpuVramGb: 10 });
    assert.equal(slm.fitsOnGpu, true);
    const huge = estimateModelVram({ paramsBillions: 70, quantization: "FP16", gpuVramGb: 10 });
    assert.equal(huge.fitsOnGpu, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

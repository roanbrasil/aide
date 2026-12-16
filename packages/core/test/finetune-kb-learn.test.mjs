import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  auditFineTuneDataset,
  parseSftJsonl,
  scaffoldFineTuneJob,
  saveKnowledgeArticle,
  listKnowledgeArticles,
  searchKnowledgeArticles,
  syncKnowledgeBaseToRag,
  BUILTIN_FDE_PLAYBOOKS,
  listPlaybookProgress,
  markPlaybookStepComplete,
} from "../dist/index.js";

test("Fine-tuning Pipeline audits SFT JSONL (duplicates & PII) and scaffolds train_lora.py, axolotl.yaml & Modelfile", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-ft-test-"));
  try {
    const dsPath = path.join(dir, "train.jsonl");
    const lines = [
      JSON.stringify({ instruction: "Summarize claim CLM-1", output: "Claim CLM-1 is under review." }),
      JSON.stringify({ instruction: "Summarize claim CLM-1", output: "Claim CLM-1 is under review." }), // duplicate
      JSON.stringify({ instruction: "Contact alice@example.com", output: "Reached out." }), // PII
      JSON.stringify({ messages: [{ role: "user", content: "Check policy" }, { role: "assistant", content: "Policy valid." }] }),
    ];
    fs.writeFileSync(dsPath, lines.join("\n"), "utf8");

    const parsed = parseSftJsonl(fs.readFileSync(dsPath, "utf8"));
    assert.equal(parsed.length, 4);
    const audit = auditFineTuneDataset(parsed);
    assert.equal(audit.duplicateRows, 1);
    assert.equal(audit.piiFlaggedRows, 1);
    assert.equal(audit.readyForTraining, false);

    const job = scaffoldFineTuneJob(dir, {
      jobId: "claims-qlora-v1",
      baseModel: "qwen2.5-coder:7b",
      datasetPath: "train.jsonl",
      method: "qlora",
    });
    assert.ok(fs.existsSync(job.files.trainScriptPath));
    assert.ok(fs.existsSync(job.files.axolotlConfigPath));
    assert.ok(fs.existsSync(job.files.modelfilePath));
    assert.ok(fs.readFileSync(job.files.trainScriptPath, "utf8").includes("LoraConfig"));
    assert.ok(job.estimatedVramGb > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Local Knowledge Base persists frontmatter Markdown articles, searches by text/tag, and syncs to RAG", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-kb-test-"));
  try {
    saveKnowledgeArticle(dir, {
      id: "vpc-runbook",
      title: "Air-Gap VPC Deployment Runbook",
      tags: ["deploy", "airgap"],
      body: "Always verify SHA-256 digests and run aide verify --profile regulated before shipping.",
    });
    saveKnowledgeArticle(dir, {
      id: "triage-sop",
      title: "Claims Triage SOP",
      tags: ["claims"],
      body: "Escalate claims over $5000 to a human adjuster.",
    });

    assert.equal(listKnowledgeArticles(dir).length, 2);
    const hits = searchKnowledgeArticles(dir, "SHA-256", { tag: "airgap" });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, "vpc-runbook");

    const rag = await syncKnowledgeBaseToRag(dir, "kb-vec", {
      ollamaBaseUrl: "http://127.0.0.1:19999",
      allowFallback: true,
    });
    assert.equal(rag.filesProcessed, 2);
    assert.ok(rag.chunksIndexed >= 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Interactive Learn & FDE Playbooks auto-verifies project files and persists manual step completions", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-learn-test-"));
  try {
    assert.ok(BUILTIN_FDE_PLAYBOOKS.length >= 3);
    fs.writeFileSync(path.join(dir, "aide.yaml"), "name: test\n", "utf8");
    fs.mkdirSync(path.join(dir, "evals"), { recursive: true });

    const before = listPlaybookProgress(dir).find((p) => p.playbookId === "fde-quickstart");
    assert.ok(before);
    assert.equal(before.completedStepIds.includes("has-manifest"), true);
    assert.equal(before.completedStepIds.includes("has-evals"), true);
    assert.equal(before.completedStepIds.includes("has-policies"), false);

    const after = markPlaybookStepComplete(dir, "fde-quickstart", "has-policies");
    assert.equal(after.completionPct, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

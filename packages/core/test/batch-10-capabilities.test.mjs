import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadAideProject,
  savePromptVersion,
  listPromptVersions,
  renderPromptTemplate,
  diffPromptVersions,
  synthesizeEvalDataset,
  rememberAgentFact,
  recallAgentMemories,
  clearAgentMemories,
  recordCostEntry,
  summarizeCostLedger,
  exportCostLedgerCsv,
  startProjectWatcher,
  profileAgentExecution,
  generateGitReleaseNotes,
  runEnvironmentPreflight,
  generateProjectArchitectureDiagram,
  createWorkspaceBackup,
  verifyWorkspaceBackup,
} from "../dist/index.js";

function cloneFastApiSample() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-batch10-"));
  const src = path.resolve(process.cwd(), "../../examples/fastapi-squad");
  fs.cpSync(src, tmp, { recursive: true });
  return tmp;
}

test("1. Prompt Registry versions templates, renders variables, and diffs versions", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-prompts-"));
  try {
    const v1 = savePromptVersion(dir, { id: "triage", version: "1.0.0", template: "Classify {{claim}} for {{customer}}" });
    savePromptVersion(dir, { id: "triage", version: "2.0.0", template: "Classify {{claim}} for {{customer}} with {{policy}}" });
    assert.equal(listPromptVersions(dir).length, 2);
    assert.equal(renderPromptTemplate(v1, { claim: "CLM-1", customer: "Acme" }), "Classify CLM-1 for Acme");
    const diff = diffPromptVersions(dir, "triage", "1.0.0", "2.0.0");
    assert.deepEqual(diff.addedVariables, ["policy"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("2. Dataset Synthesizer extracts AC-* cases from specs and adds edge/security probes", () => {
  const dir = cloneFastApiSample();
  try {
    const res = synthesizeEvalDataset(dir);
    assert.ok(res.totalCases >= 9); // 5 AC-* + 4 edge/security
    assert.ok(fs.existsSync(res.outPath));
    assert.ok(res.byCategory.acceptance_criteria >= 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("3. Agent Memory Store remembers, recalls by relevance, and clears episodic facts", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-mem-"));
  try {
    rememberAgentFact(dir, "qa-engineer", { content: "FastAPI uses Pydantic v2 validation returning 422", tags: ["fastapi"] });
    rememberAgentFact(dir, "qa-engineer", { content: "Sourdough bread needs 70% hydration", tags: ["baking"] });
    const hits = recallAgentMemories(dir, "qa-engineer", "FastAPI Pydantic 422", 2);
    assert.equal(hits.length, 2);
    assert.ok(hits[0].content.includes("FastAPI"));
    assert.equal(clearAgentMemories(dir, "qa-engineer"), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("4. Cost & Token Ledger records usage, aggregates by model/agent, and exports CSV", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-cost-"));
  try {
    recordCostEntry(dir, { agentId: "dev", model: "qwen2.5-coder:7b", inputTokens: 500, outputTokens: 200, costUsd: 0 });
    recordCostEntry(dir, { agentId: "architect", model: "gpt-4o", inputTokens: 1000, outputTokens: 500, costUsd: 0.0125 });
    const sum = summarizeCostLedger(dir);
    assert.equal(sum.totalCalls, 2);
    assert.equal(sum.totalInputTokens, 1500);
    assert.equal(sum.totalCostUsd, 0.0125);
    assert.ok(exportCostLedgerCsv(dir).includes("gpt-4o"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("5. Project File Watcher detects live file changes with debounce (#84)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-watch-"));
  const handle = startProjectWatcher(dir, { debounceMs: 30 });
  try {
    // A recursive watch needs a moment to start on macOS and events written before that are lost,
    // so write again until one arrives instead of relying on a single write.
    await new Promise((r) => setTimeout(r, 300));
    for (let i = 0; i < 40 && !handle.events.some((e) => e.relPath.includes("hello.txt")); i++) {
      fs.writeFileSync(path.join(dir, "hello.txt"), `world ${i}`, "utf8");
      await new Promise((r) => setTimeout(r, 125));
    }
    assert.ok(handle.events.some((e) => e.relPath.includes("hello.txt")));
  } finally {
    handle.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("6. Agent Performance Profiler identifies node latency shares and bottleneck", async () => {
  const dir = cloneFastApiSample();
  try {
    const project = loadAideProject(dir);
    const report = await profileAgentExecution(project);
    assert.equal(report.nodes.length, 4);
    assert.ok(report.bottleneckNodeId);
    assert.ok(report.recommendations.length >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("7. Git Release Notes Generator parses real git log commits into Markdown", () => {
  const repoRoot = path.resolve(process.cwd(), "../..");
  const notes = generateGitReleaseNotes(repoRoot, { maxCount: 10 });
  assert.ok(notes.commitCount >= 1);
  assert.ok(notes.markdown.includes("# Release Notes"));
});

test("8. Environment Preflight Checker probes real host runtimes and memory", async () => {
  const report = await runEnvironmentPreflight();
  assert.ok(report.readyScorePct > 0);
  assert.ok(report.checks.some((c) => c.id === "node" && c.ok));
});

test("9. AI Architecture Diagram Generator emits real Mermaid graph (#101)", () => {
  const dir = cloneFastApiSample();
  try {
    const project = loadAideProject(dir);
    const res = generateProjectArchitectureDiagram(project);
    assert.ok(fs.existsSync(res.outPath));
    assert.ok(res.mermaid.includes("flowchart LR"));
    assert.ok(res.mermaid.includes("functional_analyst"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("10. Workspace Backup Snapshot excludes secrets (.env) and verifies SHA-256 integrity", () => {
  const dir = cloneFastApiSample();
  try {
    fs.writeFileSync(path.join(dir, ".env"), "API_KEY=super_secret_should_not_backup\n", "utf8");
    const { snapshot, backupPath } = createWorkspaceBackup(dir, "fastapi-squad");
    assert.ok(snapshot.fileCount >= 10);
    assert.equal(snapshot.files.some((f) => f.relPath === ".env"), false);
    const check = verifyWorkspaceBackup(backupPath);
    assert.equal(check.valid, true);
    assert.equal(check.errors.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

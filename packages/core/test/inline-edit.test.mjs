import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  proposeInlineEdit,
  applyInlineEditChangeSet,
  undoInlineEditChangeSet,
  generateCanvasBlockSnippet,
} from "../dist/index.js";

function makeTempProject(models) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-inline-edit-"));
  const project = {
    rootDir,
    manifest: {
      name: "inline-edit-test",
      version: "0.1.0",
      network: { mode: "closed", allowedEndpoints: [] },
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
    cleanup: () => fs.rmSync(rootDir, { recursive: true, force: true }),
  };
}

test("Inline AI Edit: proposes multi-file diff without modifying files, applies accepted diff, and undoes in one step", async () => {
  const { project, cleanup } = makeTempProject([
    { id: "small-local", provider: "local", model: "qwen2.5-coder:3b", endpoint: "http://127.0.0.1:11434/v1" },
  ]);
  try {
    const f1 = path.join(project.rootDir, "agents", "triage.py");
    const f2 = path.join(project.rootDir, "agents", "helpers.py");
    fs.mkdirSync(path.dirname(f1), { recursive: true });
    const orig1 = "def triage(x):\n    return x\n";
    const orig2 = "def norm(s):\n    return s\n";
    fs.writeFileSync(f1, orig1, "utf8");
    fs.writeFileSync(f2, orig2, "utf8");

    const cs = await proposeInlineEdit(project, {
      action: "edit",
      instruction: "Add docstring and strip whitespace",
      selection: { filePath: "agents/triage.py", startLine: 1, endLine: 2 },
      additionalFiles: ["agents/helpers.py"],
      invoker: async () => ({
        content: JSON.stringify({
          explanation: "Added docstring to triage and strip() to norm",
          edits: [
            { filePath: "agents/triage.py", content: 'def triage(x):\n    """Triage claim."""\n    return x\n' },
            { filePath: "agents/helpers.py", content: "def norm(s):\n    return s.strip()\n" },
          ],
        }),
        toolCalls: [],
        inputTokens: 50,
        outputTokens: 60,
        latencyMs: 10,
      }),
    });

    // Guarantee: no file modified on propose
    assert.equal(fs.readFileSync(f1, "utf8"), orig1);
    assert.equal(fs.readFileSync(f2, "utf8"), orig2);
    assert.equal(cs.destination.isLocal, true);
    assert.match(cs.destination.notice, /stays on this machine/i);
    assert.ok(cs.modelCapabilityWarning, "Expected small-model warning for 3b model");
    assert.equal(cs.files.length, 2);

    // Apply both accepted files
    const applied = applyInlineEditChangeSet(project.rootDir, cs.id, [
      { filePath: "agents/triage.py", accepted: true },
      { filePath: "agents/helpers.py", accepted: true },
    ]);
    assert.equal(applied.appliedFiles.length, 2);
    assert.ok(applied.checkpointId);
    assert.match(fs.readFileSync(f1, "utf8"), /Triage claim/);
    assert.match(fs.readFileSync(f2, "utf8"), /strip\(\)/);

    // Undo entire multi-file change set in one step
    const undone = undoInlineEditChangeSet(project.rootDir, cs.id);
    assert.equal(undone.changeSet.status, "undone");
    assert.equal(fs.readFileSync(f1, "utf8"), orig1);
    assert.equal(fs.readFileSync(f2, "utf8"), orig2);
  } finally {
    cleanup();
  }
});

test("Inline AI Edit: rejecting a diff leaves files untouched and remote models show remote notice", async () => {
  const { project, cleanup } = makeTempProject([
    { id: "remote-gpt", provider: "openai", model: "gpt-4o", endpoint: "https://api.openai.com/v1" },
  ]);
  try {
    const f1 = path.join(project.rootDir, "app.py");
    fs.writeFileSync(f1, "x = 1\n", "utf8");

    const cs = await proposeInlineEdit(project, {
      action: "fix_problem",
      instruction: "Change x to 2",
      selection: { filePath: "app.py" },
      invoker: async () => ({
        content: JSON.stringify({ explanation: "Set x=2", edits: [{ filePath: "app.py", content: "x = 2\n" }] }),
        toolCalls: [],
        inputTokens: 10,
        outputTokens: 10,
        latencyMs: 5,
      }),
    });

    assert.equal(cs.destination.isLocal, false);
    assert.match(cs.destination.notice, /Remote model/i);

    const rejected = applyInlineEditChangeSet(project.rootDir, cs.id, [{ filePath: "app.py", accepted: false }]);
    assert.equal(rejected.appliedFiles.length, 0);
    assert.equal(rejected.changeSet.status, "rejected");
    assert.equal(fs.readFileSync(f1, "utf8"), "x = 1\n");
  } finally {
    cleanup();
  }
});

test("Inline AI Edit: generates Python and TypeScript canvas blocks from descriptions", () => {
  const py = generateCanvasBlockSnippet("python", {
    id: "fraud-check",
    kind: "guardrail",
    description: "Verify claim amount under threshold",
    nextNode: "respond",
  });
  assert.match(py, /@aide\.node\(id="fraud_check", kind="guardrail", next="respond"\)/);

  const ts = generateCanvasBlockSnippet("typescript", {
    id: "fraud-check",
    kind: "guardrail",
    description: "Verify claim amount under threshold",
  });
  assert.match(ts, /aide\.node\(\{ id: "fraud_check", kind: "guardrail" \}/);
});

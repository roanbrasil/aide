import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createBpmnTemplateXml, diffBpmnXml } from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const CLI_PATH = path.join(REPO_ROOT, "packages/cli/dist/index.js");

test("diffBpmnXml detects added, removed, and modified nodes and edges while ignoring coordinates", () => {
  const base = createBpmnTemplateXml("hitl-review", "agent-a");
  const moved = base.replace('x="190" y="160"', 'x="250" y="210"');
  assert.equal(diffBpmnXml(base, moved).equal, true);

  const modified = base
    .replace('aide:agentRef="agent-a"', 'aide:agentRef="agent-b"')
    .replace('name="Approve Decision"', 'name="Senior Approval"')
    .replace('name="high risk"', 'name="critical risk"')
    .replace(
      '<bpmn:endEvent id="End_1" name="Closed" />',
      '<bpmn:serviceTask id="Task_Audit" name="Audit Log" aide:agentRef="auditor" /><bpmn:endEvent id="End_1" name="Closed" />'
    );
  const diff = diffBpmnXml(base, modified);
  assert.equal(diff.equal, false);
  assert.equal(diff.summary.addedNodes, 1);
  assert.equal(diff.summary.modifiedNodes, 2);
  assert.equal(diff.summary.modifiedEdges, 1);
  assert.ok(diff.nodes.some((n) => n.id === "Task_Audit" && n.change === "added"));
  assert.ok(
    diff.nodes.some(
      (n) =>
        n.id === "Task_Analyze" &&
        n.change === "modified" &&
        n.details?.some((d) => d.includes("agent-a") && d.includes("agent-b"))
    )
  );
  assert.ok(
    diff.edges.some(
      (e) => e.id === "Flow_4" && e.change === "modified" && e.details?.some((d) => d.includes("critical risk"))
    )
  );
});

test("CLI aide bpmn diff & Studio /api/bpmn/diff compare against real Git commits", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-bpmn-diff-"));
  const procDir = path.join(tmp, "processes");
  fs.mkdirSync(procDir, { recursive: true });
  fs.writeFileSync(
    path.join(tmp, "aide.yaml"),
    `apiVersion: aide/v1\nname: diff-test\nversion: 1.0.0\nagents:\n  - id: primary-agent\n    name: Primary\n    entry: agent.py\n`,
    "utf8"
  );
  const bpmnPath = path.join(procDir, "flow.bpmn");
  const v1 = createBpmnTemplateXml("hitl-review", "agent-v1");
  fs.writeFileSync(bpmnPath, v1, "utf8");

  execFileSync("git", ["init"], { cwd: tmp });
  execFileSync("git", ["config", "user.email", "test@aide.local"], { cwd: tmp });
  execFileSync("git", ["config", "user.name", "AIDE Test"], { cwd: tmp });
  execFileSync("git", ["add", "."], { cwd: tmp });
  execFileSync("git", ["commit", "-m", "initial bpmn"], { cwd: tmp });

  const v2 = v1.replace('aide:agentRef="agent-v1"', 'aide:agentRef="agent-v2"');
  fs.writeFileSync(bpmnPath, v2, "utf8");

  const cliOut = execFileSync(
    process.execPath,
    [CLI_PATH, "bpmn", "diff", "processes/flow.bpmn", "--against", "HEAD", "--json", "--project", tmp],
    { encoding: "utf8" }
  );
  const cliDiff = JSON.parse(cliOut);
  assert.equal(cliDiff.equal, false);
  assert.equal(cliDiff.summary.modifiedNodes, 1);

  const { startStudioServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
  );
  const { server, url } = await startStudioServer({ projectDir: tmp, port: 0 });
  const parsed = new URL(url);
  const headers = {
    "X-Aide-Token": parsed.hash.slice(7),
    "Content-Type": "application/json",
  };
  try {
    const res = await fetch(`${parsed.origin}/api/bpmn/diff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ filePath: "processes/flow.bpmn", ref: "HEAD", xml: v2 }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.equal, false);
    assert.equal(body.summary.modifiedNodes, 1);

    const badRef = await fetch(`${parsed.origin}/api/bpmn/diff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ filePath: "processes/flow.bpmn", ref: "HEAD:secret", xml: v2 }),
    });
    assert.equal(badRef.status >= 400, true);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("Studio /api/kalmar/diff computes metric deltas and changed params/tags", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-kalmar-diff-"));
  fs.writeFileSync(
    path.join(tmp, "aide.yaml"),
    `apiVersion: aide/v1\nname: kalmar-test\nversion: 1.0.0\nagents: []\n`,
    "utf8"
  );
  const kalmarDir = path.join(tmp, ".kalmar");
  fs.mkdirSync(kalmarDir, { recursive: true });
  const lines = [
    JSON.stringify({
      id: "run-1",
      experiment: "claims-eval",
      params: { model: "gpt-4o-mini", temp: "0.2" },
      metrics: { pass_rate: 0.8, latency_ms: 400 },
      tags: { stage: "dev" },
    }),
    JSON.stringify({
      id: "run-2",
      experiment: "claims-eval",
      params: { model: "gpt-4o", temp: "0.2" },
      metrics: { pass_rate: 0.9, latency_ms: 350 },
      tags: { stage: "rc" },
    }),
  ];
  fs.writeFileSync(path.join(kalmarDir, "runs.jsonl"), `${lines.join("\n")}\n`, "utf8");

  const { startStudioServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
  );
  const { server, url } = await startStudioServer({ projectDir: tmp, port: 0 });
  const parsed = new URL(url);
  const headers = { "X-Aide-Token": parsed.hash.slice(7) };
  try {
    const res = await fetch(`${parsed.origin}/api/kalmar/diff?base=run-1&candidate=run-2`, { headers });
    assert.equal(res.status, 200);
    const diff = await res.json();
    const passRate = diff.metrics.find((m) => m.key === "pass_rate");
    assert.equal(passRate.delta, 0.1);
    assert.equal(passRate.pct, 12.5);
    const latency = diff.metrics.find((m) => m.key === "latency_ms");
    assert.equal(latency.delta, -50);
    assert.equal(diff.params.find((p) => p.key === "model").changed, true);
    assert.equal(diff.params.find((p) => p.key === "temp").changed, false);
    assert.equal(diff.tags.find((t) => t.key === "stage").changed, true);

    const missing = await fetch(`${parsed.origin}/api/kalmar/diff?base=run-1&candidate=nope`, { headers });
    assert.equal(missing.status, 404);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("Process Studio and Coworker UI wire BPMN Git diff and Kalmar compare purely via DOM", () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.html"), "utf8");
  const processJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.js"), "utf8");
  const coworkerJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/coworker.js"), "utf8");
  assert.match(html, /id="diff-toggle"/);
  assert.match(html, /id="diff-panel"/);
  assert.match(html, /id="diff-ref"/);
  assert.match(processJs, /\/api\/bpmn\/diff/);
  assert.match(coworkerJs, /\/api\/kalmar\/diff/);
  assert.doesNotMatch(processJs, /innerHTML|outerHTML|document\.write/);
  assert.doesNotMatch(coworkerJs, /innerHTML|outerHTML|document\.write/);
});

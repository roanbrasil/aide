import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ApprovalQueue,
  addPluginToManifest,
  createDefaultPluginRegistry,
  dispatchWebhookJson,
  installGitHook,
  loadAideProject,
  loadHooksOutbox,
  loadProjectPlugins,
  matchesHookWhen,
  resumeFlow,
  runEvalSuite,
  runFlow,
  runFlowWithPlugins,
  triggerHooks,
  validateAideProject,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_BIN = path.resolve(__dirname, "..", "..", "cli", "dist", "index.js");

function makeTempProject(prefix = "aide-v100-fhp-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const sub of ["agents", "datasets", "contracts", "evals", "policies", "flows", "hooks", "plugins"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.writeFileSync(
    path.join(dir, "aide.yaml"),
    `apiVersion: aide/v1
name: fhp-demo
version: 1.0.0
network:
  mode: closed
agents:
  - id: demo
    name: Demo Agent
    entry: agents/demo.py
    runtime: python
`,
    "utf8"
  );
  fs.writeFileSync(path.join(dir, "agents/demo.py"), 'def run(x):\n    return {"ok": True}\n', "utf8");
  return dir;
}

test("#17 flows handle retries, onError edges with lastError, real loop items, approvals & plugin execution", async () => {
  const dir = makeTempProject("aide-flows-");
  try {
    fs.writeFileSync(
      path.join(dir, "flows/ops.yaml"),
      `apiVersion: aide/v1
id: ops-flow
name: Ops Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: batch
    type: loop
    label: Process Batch
    itemsPath: items
  - id: flaky
    type: action
    label: Flaky Action
    action: webhook.post
    retries: 1
  - id: err
    type: error_handler
    label: Handle Error
  - id: gate
    type: human_approval
    label: Human Gate
  - id: done
    type: action
    label: Log Done
    action: log
edges:
  - from: start
    to: batch
  - from: batch
    to: flaky
  - from: flaky
    to: err
    onError: true
  - from: flaky
    to: gate
  - from: gate
    to: done
`,
      "utf8"
    );

    const project = loadAideProject(dir);

    // 1. Failing action retries once, then takes onError edge with lastError + failedNodeId; loop iterates real items
    let flakyAttempts = 0;
    const errRun = runFlow(
      project,
      "ops-flow",
      { items: ["alpha", "beta"] },
      {
        execute: (node, input) => {
          if (node.id === "batch") return { upper: String(input.item).toUpperCase() };
          if (node.id === "flaky") {
            flakyAttempts++;
            throw new Error("upstream 503");
          }
          return { ok: true };
        },
      }
    );
    assert.equal(flakyAttempts, 2); // initial + 1 retry
    const batchStep = errRun.steps.find((s) => s.nodeId === "batch");
    assert.deepEqual(batchStep.output.loopResults, [{ upper: "ALPHA" }, { upper: "BETA" }]);
    const errStep = errRun.steps.find((s) => s.nodeId === "err");
    assert.ok(errStep, "Expected error_handler node to run via onError edge");
    assert.equal(errStep.input.lastError, "upstream 503");
    assert.equal(errStep.input.failedNodeId, "flaky");

    // 2. Approval gate pauses run until human decision, then resumes to completion
    const paused = runFlow(
      project,
      "ops-flow",
      { items: ["one"] },
      {
        queueApprovals: true,
        execute: (node, input) => (node.id === "batch" ? { seen: input.item } : { done: true }),
      }
    );
    assert.equal(paused.status, "waiting_approval");
    assert.ok(paused.approvalId);

    const queue = new ApprovalQueue(dir);
    queue.decideApproval(paused.approvalId, { decision: "approved", reviewer: "alice@aide.dev", comment: "verified" });
    const resumed = resumeFlow(project, paused.approvalId);
    assert.equal(resumed.status, "completed");
    assert.ok(resumed.steps.some((s) => s.nodeId === "gate" && s.output.approver === "alice@aide.dev"));
    assert.ok(resumed.steps.some((s) => s.nodeId === "done"));

    // 3. runFlowWithPlugins executes real plugin hook action node
    fs.writeFileSync(
      path.join(dir, "flows/simple.yaml"),
      `apiVersion: aide/v1
id: simple-flow
name: Simple Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: notify
    type: action
    label: Slack Notify
    action: slack.notify
edges:
  - from: start
    to: notify
`,
      "utf8"
    );
    const project2 = loadAideProject(dir);
    const reg = createDefaultPluginRegistry();
    const pluginRun = await runFlowWithPlugins(project2, "simple-flow", { ok: true }, reg);
    assert.equal(pluginRun.status, "completed");
    assert.ok(pluginRun.steps.some((s) => s.nodeId === "notify" && s.output.actionStatus === "simulated"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#18 hooks filter when:, deduplicate tickets, queue offline outbox, send signed webhook & install git hook", async () => {
  assert.equal(matchesHookWhen({ failed: { ">": 0 }, "meta.env": { in: ["prod", "stage"] } }, { failed: 3, meta: { env: "prod" } }), true);
  assert.equal(matchesHookWhen({ failed: { ">": 0 } }, { failed: 0 }), false);

  const dir = makeTempProject("aide-hooks-");
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(
      path.join(dir, "hooks/ci.yaml"),
      `apiVersion: aide/v1
hooks:
  - id: open-jira-on-fail
    on: eval.failed
    when:
      failed:
        ">": 0
    action:
      type: jira.create_ticket
`,
      "utf8"
    );

    const project = loadAideProject(dir);
    // Filtered out by when: failed > 0
    const skipped = await triggerHooks(project, "eval.failed", { suiteId: "claims", failed: 0 });
    assert.equal(skipped.length, 0);

    // First failure queues ticket in offline outbox (network.mode: closed)
    const first = await triggerHooks(project, "eval.failed", { suiteId: "claims", failed: 2 });
    assert.equal(first.length, 1);
    assert.match(first[0].message, /offline outbox/);

    // Second identical failure is deduplicated!
    const second = await triggerHooks(project, "eval.failed", { suiteId: "claims", failed: 2 });
    assert.equal(second.length, 1);
    assert.equal(second[0].artifact?.deduplicated, true);
    assert.equal(loadHooksOutbox(dir).length, 1);

    // Real signed webhook dispatch to local HTTP server
    const received = [];
    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push({ sig: req.headers["x-aide-signature"], body });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"ok":true}');
      });
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const addr = srv.address();
      const secret = "whsec_test_123";
      const hookRes = await dispatchWebhookJson(`http://127.0.0.1:${addr.port}/hook`, { hello: "aide" }, { secret });
      assert.equal(hookRes.ok, true);
      assert.equal(received.length, 1);
      const expectedSig = `sha256=${crypto.createHmac("sha256", secret).update(received[0].body).digest("hex")}`;
      assert.equal(received[0].sig, expectedSig);
    } finally {
      srv.close();
    }

    // Install executable Git hook
    const hookPath = installGitHook(dir, "pre-push", "echo ok");
    assert.ok(fs.existsSync(hookPath));
    const mode = fs.statSync(hookPath).mode;
    // Windows has no execute permission bit; Git for Windows runs hooks through its own shell.
    if (process.platform !== "win32") assert.ok((mode & 0o111) !== 0, "Expected git hook to be executable");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#19 third-party plugin declared in aide.yaml loads offline, passes schema validate & runs via CLI", async () => {
  const dir = makeTempProject("aide-plugins-");
  try {
    fs.writeFileSync(
      path.join(dir, "plugins/custom-eval.mjs"),
      `export default {
  id: "acme-custom-eval",
  name: "ACME Custom Evaluator",
  version: "1.0.0",
  evaluators: {
    "custom:always_even": (_assertion, actual) => {
      const n = Number(actual.score);
      const passed = Number.isFinite(n) && n % 2 === 0;
      return { passed, message: passed ? undefined : "score must be even, got " + n };
    },
  },
};
`,
      "utf8"
    );
    const declared = addPluginToManifest(dir, "./plugins/custom-eval.mjs");
    assert.deepEqual(declared, ["./plugins/custom-eval.mjs"]);
    // Idempotent add
    assert.deepEqual(addPluginToManifest(dir, "./plugins/custom-eval.mjs"), ["./plugins/custom-eval.mjs"]);

    fs.writeFileSync(
      path.join(dir, "datasets/custom.jsonl"),
      '{"id":"even","input":{},"expected":{"score":4}}\n',
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "evals/custom.yaml"),
      `apiVersion: aide/v1
id: custom-suite
name: Custom Suite
agent: demo
dataset: datasets/custom.jsonl
assertions:
  - id: even-check
    type: custom:always_even
`,
      "utf8"
    );

    // Schema validation accepts custom:always_even
    const val = validateAideProject(dir);
    assert.equal(val.valid, true, JSON.stringify(val.issues));

    // Programmatic load + eval run
    const project = loadAideProject(dir);
    const reg = createDefaultPluginRegistry();
    const report = await loadProjectPlugins(project, reg, { strict: true });
    assert.equal(report.loaded.length, 1);
    assert.deepEqual(report.loaded[0].evaluators, ["custom:always_even"]);

    const evalRes = await runEvalSuite(project, "custom-suite", reg, { simulate: true });
    assert.equal(evalRes.status, "passed");

    // End-to-end CLI execution without forking AIDE
    const stdout = execFileSync(
      process.execPath,
      [CLI_BIN, "eval", "run", "--project", dir, "--suite", "custom-suite", "--simulate", "--json"],
      { encoding: "utf8" }
    );
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.status, "passed");
    assert.equal(parsed.cases[0].assertions[0].passed, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ApprovalQueue, runFlow, resumeFlow, explainFlow } from "../dist/index.js";

function setup(t) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-resume-"));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const nodes = ["before", "review", "after", "release", "send"].map((id, i) => ({
    id, type: i % 2 ? "human_approval" : "action", label: id,
  }));
  const edges = nodes.slice(1).map(({ id }, i) => ({ from: nodes[i].id, to: id }));
  const project = { rootDir, flows: [{ id: "f", name: "Test", nodes, edges }] };
  const calls = [];
  const execute = ({ id }) => ({ count: calls.push(id) });
  const decide = (run, decision = "approved") => new ApprovalQueue(rootDir)
    .decideApproval(run.approvalId, { decision, reviewer: "ana" });
  const start = (simulate = false) => runFlow(project, "f", { approved: true },
    { queueApprovals: true, execute, simulate });
  return { project, calls, execute, decide, start };
}

test("resumes each reviewed gate once and keeps the same trace", t => {
  const { project, calls, execute, decide, start } = setup(t);
  const first = start();
  assert.equal(first.status, "waiting_approval");
  assert.deepEqual(calls, ["before"]);
  assert.throws(() => resumeFlow(project, first.approvalId, execute), /pending/);
  decide(first);
  const second = resumeFlow(structuredClone(project), first.approvalId, execute);
  assert.equal(second.status, "waiting_approval");
  assert.notEqual(first.approvalId, second.approvalId);
  assert.throws(() => resumeFlow(project, first.approvalId, execute), /already resumed/);
  assert.deepEqual(calls, ["before", "after"]);
  decide(second);
  const result = resumeFlow(project, second.approvalId, execute);
  assert.equal(result.runId, first.runId);
  assert.equal(result.steps.length, 5);
  assert.equal(result.steps[1].output.approver, "ana");
  assert.equal(result.status, "completed");
  assert.deepEqual(calls, ["before", "after", "send"]);
});

test("rejection stops the run and changed definitions invalidate approval", t => {
  const { project, calls, execute, decide, start } = setup(t);
  const rejected = start();
  decide(rejected, "rejected");
  assert.equal(resumeFlow(project, rejected.approvalId, execute).status, "failed");
  const changed = start();
  decide(changed);
  project.flows[0].nodes[2].action = "other";
  assert.throws(() => resumeFlow(project, changed.approvalId, execute), /changed/);
  assert.throws(() => resumeFlow(project, "../escape", execute), /Invalid approval/);
  assert.deepEqual(calls, ["before", "before"]);
});

test("simulation remains offline on resume", t => {
  const { project, calls, execute, decide, start } = setup(t);
  const first = start(true);
  decide(first);
  const second = resumeFlow(project, first.approvalId, execute);
  decide(second);
  const result = resumeFlow(project, second.approvalId, execute);
  assert.equal(result.steps.at(-1).output.result, "simulated");
  assert.deepEqual(calls, []);
});

test("a broken queue cannot be silently replaced", t => {
  const { project, start, decide } = setup(t);
  const run = start();
  const file = path.join(project.rootDir, ".aide/runs/approvals.json");
  fs.writeFileSync(file, "broken");
  assert.throws(() => decide(run));
  assert.equal(fs.readFileSync(file, "utf8"), "broken");
});

test("local explanation works offline and excludes payloads", async t => {
  const { project, start } = setup(t);
  const waiting = start();
  assert.equal((await explainFlow(project, waiting.runId)).cause, "waiting");
  const failed = runFlow(project, "f", { secret: "private-input" });
  const report = await explainFlow(project, failed.runId);
  assert.equal(report.cause, "executor");
  assert.equal(report.step, 1);
  assert.ok(!JSON.stringify(report).includes("private-input"));
  await assert.rejects(explainFlow(project, "../untrusted"), /Invalid flow/);
});

test("model explanation sends fixed diagnostics only and tolerates an outage", async t => {
  const { project } = setup(t);
  project.flows[0].nodes[0].label = "private-label";
  project.manifest = { models: [{ id: "test", model: "offline", provider: "local" }] };
  const failed = runFlow(project, "f", { private: "private-input" }, {
    execute() { throw new Error("private-error"); },
  });
  let sent;
  const mock = t.mock.method(globalThis, "fetch", async (_, req) => {
    sent = req.body;
    return Response.json({ choices: [{ message: { content: "Check the executor" } }] });
  });
  const report = await explainFlow(project, failed.runId, "test");
  assert.equal(report.advice, "Check the executor");
  assert.doesNotMatch(sent, /private-input|private-error|private-label/);
  mock.mock.mockImplementation(async () => { throw new Error("offline"); });
  const fallback = await explainFlow(project, failed.runId, "test");
  assert.equal(fallback.advice, null);
  assert.equal(fallback.cause, "action");
});

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  ApprovalQueue,
  PluginRegistry,
  loadAideProject,
  resumeFlowWithPlugins,
  runFlowWithPlugins,
} from "../dist/index.js";

function makeProject(t, { agents = [], flows = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-flow-plugins-325-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const sub of ["agents", "datasets", "contracts", "evals", "policies", "flows", "hooks", "plugins"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }

  const agentYaml = agents
    .map(
      (a) => `  - id: ${a.id}
    name: ${a.name ?? a.id}
    entry: agents/${a.id}.js
    runtime: typescript`
    )
    .join("\n");

  fs.writeFileSync(
    path.join(dir, "aide.yaml"),
    `apiVersion: aide/v1
name: flow-plugins-325
version: 1.0.0
network:
  mode: closed
agents:
${agentYaml || "  []"}
`,
    "utf8"
  );

  for (const a of agents) {
    fs.writeFileSync(path.join(dir, "agents", `${a.id}.js`), a.code, "utf8");
  }

  for (const f of flows) {
    fs.writeFileSync(path.join(dir, "flows", `${f.id}.yaml`), f.yaml, "utf8");
  }

  return { dir, project: loadAideProject(dir) };
}

test("#325 pending or rejected approval does not invoke later plugin actions or agents", async (t) => {
  const logFileName = "agent-calls.log";
  const { dir, project } = makeProject(t, {
    agents: [
      {
        id: "after_agent",
        code: `const fs = require("node:fs");
aide.node("run", (state) => {
  fs.appendFileSync(${JSON.stringify(logFileName)}, JSON.stringify(state) + "\\n");
  return { ...state, agentRan: true };
});`,
      },
    ],
    flows: [
      {
        id: "approval-flow",
        yaml: `apiVersion: aide/v1
id: approval-flow
name: Approval Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: before
    type: action
    label: Before Gate
    action: custom.before
  - id: gate
    type: human_approval
    label: Approve Release
  - id: after
    type: action
    label: After Gate
    action: custom.after
  - id: worker
    type: agent
    label: Worker Agent
    action: after_agent
edges:
  - from: start
    to: before
  - from: before
    to: gate
  - from: gate
    to: after
  - from: after
    to: worker
`,
      },
    ],
  });

  const calls = [];
  const registry = new PluginRegistry();
  registry.register({
    id: "test-plugin",
    name: "Test Plugin",
    version: "1.0.0",
    hookActions: {
      "custom.before": (rule, payload) => {
        calls.push({ action: "before", payload });
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "before ok",
          artifact: { stage: "before", ticket: payload.ticket },
          timestamp: new Date().toISOString(),
        };
      },
      "custom.after": (rule, payload) => {
        calls.push({ action: "after", payload });
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "after ok",
          artifact: { stage: "after", seenApprover: payload.approver },
          timestamp: new Date().toISOString(),
        };
      },
    },
  });

  const agentLogPath = path.join(dir, logFileName);

  // 1. Paused at pending approval: neither `after` nor `after_agent` runs
  const paused = await runFlowWithPlugins(project, "approval-flow", { ticket: "INC-1" }, registry, {
    queueApprovals: true,
  });
  assert.equal(paused.status, "waiting_approval");
  assert.ok(paused.approvalId);
  assert.deepEqual(
    calls.map((c) => c.action),
    ["before"]
  );
  assert.equal(fs.existsSync(agentLogPath), false, "Agent after pending approval must not run");

  // 2. Rejected approval: still no later handler or agent runs
  new ApprovalQueue(dir).decideApproval(paused.approvalId, {
    decision: "rejected",
    reviewer: "alice",
    comment: "nope",
  });
  const rejected = await resumeFlowWithPlugins(project, paused.approvalId, registry);
  assert.equal(rejected.status, "failed");
  assert.deepEqual(
    calls.map((c) => c.action),
    ["before"]
  );
  assert.equal(fs.existsSync(agentLogPath), false, "Agent after rejected approval must not run");

  // 3. Inline rejection (queueApprovals: false): no later handler or agent runs
  calls.length = 0;
  const inlineRejected = await runFlowWithPlugins(project, "approval-flow", { ticket: "INC-2" }, registry, {
    queueApprovals: false,
    approve: () => ({ approved: false, approver: "bob" }),
  });
  assert.equal(inlineRejected.status, "failed");
  assert.deepEqual(
    calls.map((c) => c.action),
    ["before"]
  );
  assert.equal(fs.existsSync(agentLogPath), false, "Agent after inline rejection must not run");
});

test("#325 resuming after approval runs remaining nodes once and passes previous outputs", async (t) => {
  const logFileName = "resume-agent.log";
  const { dir, project } = makeProject(t, {
    agents: [
      {
        id: "final_agent",
        code: `const fs = require("node:fs");
aide.node("run", (state) => {
  fs.appendFileSync(${JSON.stringify(logFileName)}, JSON.stringify(state) + "\\n");
  return { ...state, finalDone: true, receivedAfterMsg: state.actionMessage };
});`,
      },
    ],
    flows: [
      {
        id: "resume-flow",
        yaml: `apiVersion: aide/v1
id: resume-flow
name: Resume Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: before
    type: action
    label: Before Gate
    action: custom.before
  - id: gate
    type: human_approval
    label: Approve
  - id: after
    type: action
    label: After Gate
    action: custom.after
  - id: finish
    type: agent
    label: Finish Agent
    action: final_agent
edges:
  - from: start
    to: before
  - from: before
    to: gate
  - from: gate
    to: after
  - from: after
    to: finish
`,
      },
    ],
  });

  const calls = [];
  const registry = new PluginRegistry();
  registry.register({
    id: "resume-plugin",
    name: "Resume Plugin",
    version: "1.0.0",
    hookActions: {
      "custom.before": (rule, payload) => {
        calls.push({ action: "before", payload });
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "before-output",
          artifact: { fromBefore: true },
          timestamp: new Date().toISOString(),
        };
      },
      "custom.after": (rule, payload) => {
        calls.push({ action: "after", payload });
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "after-output",
          artifact: { fromAfter: true, sawBeforeArtifact: payload.artifact?.fromBefore === true },
          timestamp: new Date().toISOString(),
        };
      },
    },
  });

  const paused = await runFlowWithPlugins(project, "resume-flow", { seed: 7 }, registry, {
    queueApprovals: true,
  });
  assert.equal(paused.status, "waiting_approval");
  assert.deepEqual(
    calls.map((c) => c.action),
    ["before"]
  );

  new ApprovalQueue(dir).decideApproval(paused.approvalId, {
    decision: "approved",
    reviewer: "alice",
  });
  const resumed = await resumeFlowWithPlugins(project, paused.approvalId, registry);
  assert.equal(resumed.status, "completed");
  assert.equal(resumed.runId, paused.runId);
  assert.deepEqual(
    calls.map((c) => c.action),
    ["before", "after"]
  );

  // `after` received output of `before` and `gate`
  assert.equal(calls[1].payload.seed, 7);
  assert.equal(calls[1].payload.actionMessage, "before-output");
  assert.equal(calls[1].payload.approver, "alice");
  assert.equal(calls[1].payload.approvalStatus, "approved");

  // `final_agent` ran exactly once and received `after`'s output
  const agentLines = fs
    .readFileSync(path.join(dir, logFileName), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.equal(agentLines.length, 1);
  assert.equal(agentLines[0].actionMessage, "after-output");
  assert.equal(agentLines[0].artifact?.sawBeforeArtifact, true);
  assert.equal(agentLines[0].approver, "alice");

  const finishStep = resumed.steps.find((s) => s.nodeId === "finish");
  assert.equal(finishStep.status, "ok");
  assert.equal(finishStep.output.finalDone, true);
  assert.equal(finishStep.output.receivedAfterMsg, "after-output");

  // Cannot resume the same checkpoint twice
  await assert.rejects(() => resumeFlowWithPlugins(project, paused.approvalId, registry), /already resumed/);
});

test("#325 untaken condition branches make no plugin or agent calls", async (t) => {
  const highLog = "high-agent.log";
  const lowLog = "low-agent.log";
  const { dir, project } = makeProject(t, {
    agents: [
      {
        id: "high_agent",
        code: `const fs = require("node:fs");
aide.node("run", (state) => {
  fs.appendFileSync(${JSON.stringify(highLog)}, "called\\n");
  return { ...state, handledBy: "high_agent" };
});`,
      },
      {
        id: "low_agent",
        code: `const fs = require("node:fs");
aide.node("run", (state) => {
  fs.appendFileSync(${JSON.stringify(lowLog)}, "called\\n");
  return { ...state, handledBy: "low_agent" };
});`,
      },
    ],
    flows: [
      {
        id: "branch-flow",
        yaml: `apiVersion: aide/v1
id: branch-flow
name: Branch Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: check
    type: condition
    label: High Severity?
    expression: "severity == high"
  - id: high_act
    type: action
    label: High Action
    action: custom.high
  - id: high_ag
    type: agent
    label: High Agent
    action: high_agent
  - id: low_act
    type: action
    label: Low Action
    action: custom.low
  - id: low_ag
    type: agent
    label: Low Agent
    action: low_agent
edges:
  - from: start
    to: check
  - from: check
    to: high_act
    condition: "true"
  - from: high_act
    to: high_ag
  - from: check
    to: low_act
    condition: "false"
  - from: low_act
    to: low_ag
`,
      },
    ],
  });

  const calls = [];
  const registry = new PluginRegistry();
  registry.register({
    id: "branch-plugin",
    name: "Branch Plugin",
    version: "1.0.0",
    hookActions: {
      "custom.high": (rule) => {
        calls.push("high");
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "high",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.low": (rule) => {
        calls.push("low");
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "low",
          timestamp: new Date().toISOString(),
        };
      },
    },
  });

  const highRun = await runFlowWithPlugins(project, "branch-flow", { severity: "high" }, registry);
  assert.equal(highRun.status, "completed");
  assert.deepEqual(calls, ["high"]);
  assert.equal(fs.existsSync(path.join(dir, highLog)), true);
  assert.equal(fs.existsSync(path.join(dir, lowLog)), false);

  calls.length = 0;
  fs.rmSync(path.join(dir, highLog), { force: true });

  const lowRun = await runFlowWithPlugins(project, "branch-flow", { severity: "low" }, registry);
  assert.equal(lowRun.status, "completed");
  assert.deepEqual(calls, ["low"]);
  assert.equal(fs.existsSync(path.join(dir, lowLog)), true);
  assert.equal(fs.existsSync(path.join(dir, highLog)), false);
});

test("#325 failed plugin action fails step, retries, and follows onError", async (t) => {
  const { project } = makeProject(t, {
    flows: [
      {
        id: "error-flow",
        yaml: `apiVersion: aide/v1
id: error-flow
name: Error Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: flaky
    type: action
    label: Flaky Action
    action: custom.flaky
    retries: 2
  - id: next_ok
    type: action
    label: Next Ok
    action: custom.next
  - id: recover
    type: action
    label: Recover
    action: custom.recover
edges:
  - from: start
    to: flaky
  - from: flaky
    to: next_ok
  - from: flaky
    to: recover
    onError: true
`,
      },
    ],
  });

  // Case A: handler returns status: "failed" on every attempt
  let flakyCalls = 0;
  let nextCalls = 0;
  const recoverPayloads = [];
  const regAlwaysFail = new PluginRegistry();
  regAlwaysFail.register({
    id: "fail-plugin",
    name: "Fail Plugin",
    version: "1.0.0",
    hookActions: {
      "custom.flaky": (rule) => {
        flakyCalls++;
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "failed",
          message: "downstream 503",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.next": (rule) => {
        nextCalls++;
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "ok",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.recover": (rule, payload) => {
        recoverPayloads.push(payload);
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "recovered",
          timestamp: new Date().toISOString(),
        };
      },
    },
  });

  const failedRun = await runFlowWithPlugins(project, "error-flow", { req: 1 }, regAlwaysFail);
  assert.equal(failedRun.status, "failed");
  assert.equal(flakyCalls, 3); // 1 initial + 2 retries
  assert.equal(nextCalls, 0);
  const flakyStep = failedRun.steps.find((s) => s.nodeId === "flaky");
  assert.equal(flakyStep.status, "error");
  assert.equal(flakyStep.error, "downstream 503");
  assert.equal(recoverPayloads.length, 1);
  assert.equal(recoverPayloads[0].lastError, "downstream 503");
  assert.equal(recoverPayloads[0].failedNodeId, "flaky");

  // Case B: handler fails once then succeeds on retry -> completes, onError NOT taken
  let transientCalls = 0;
  let transientNextCalls = 0;
  let transientRecoverCalls = 0;
  const regTransient = new PluginRegistry();
  regTransient.register({
    id: "transient-plugin",
    name: "Transient Plugin",
    version: "1.0.0",
    hookActions: {
      "custom.flaky": (rule) => {
        transientCalls++;
        if (transientCalls === 1) {
          return {
            hookId: rule.id,
            event: rule.on,
            actionType: rule.action.type,
            status: "failed",
            message: "temporary blip",
            timestamp: new Date().toISOString(),
          };
        }
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "back online",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.next": (rule) => {
        transientNextCalls++;
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "next ok",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.recover": (rule) => {
        transientRecoverCalls++;
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "should not run",
          timestamp: new Date().toISOString(),
        };
      },
    },
  });

  const recoveredRun = await runFlowWithPlugins(project, "error-flow", { req: 2 }, regTransient);
  assert.equal(recoveredRun.status, "completed");
  assert.equal(transientCalls, 2);
  assert.equal(transientNextCalls, 1);
  assert.equal(transientRecoverCalls, 0);
  const okFlakyStep = recoveredRun.steps.find((s) => s.nodeId === "flaky");
  assert.equal(okFlakyStep.status, "ok");
  assert.equal(okFlakyStep.output.attempts, 2);
});

test("#325 failed agent fails step, retries, follows onError, and successful agent feeds downstream condition", async (t) => {
  const failCountFile = "fail-agent.log";
  const { dir, project } = makeProject(t, {
    agents: [
      {
        id: "boom_agent",
        code: `const fs = require("node:fs");
aide.node("run", () => {
  fs.appendFileSync(${JSON.stringify(failCountFile)}, "attempt\\n");
  throw new Error("agent exploded");
});`,
      },
      {
        id: "producer_agent",
        code: `aide.node("run", (state) => {
  return { ...state, score: Number(state.base ?? 0) + 50 };
});`,
      },
    ],
    flows: [
      {
        id: "agent-error-flow",
        yaml: `apiVersion: aide/v1
id: agent-error-flow
name: Agent Error Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: run_boom
    type: agent
    label: Boom Agent
    action: boom_agent
    retries: 1
  - id: after_boom
    type: action
    label: After Boom
    action: custom.after
  - id: on_err
    type: action
    label: On Error
    action: custom.recover
edges:
  - from: start
    to: run_boom
  - from: run_boom
    to: after_boom
  - from: run_boom
    to: on_err
    onError: true
`,
      },
      {
        id: "agent-chain-flow",
        yaml: `apiVersion: aide/v1
id: agent-chain-flow
name: Agent Chain Flow
trigger:
  type: manual
nodes:
  - id: start
    type: trigger
    label: Start
  - id: produce
    type: agent
    label: Producer
    action: producer_agent
  - id: check
    type: condition
    label: Score High?
    expression: "score > 40"
  - id: consume
    type: action
    label: Consumer
    action: custom.consume
  - id: skip_branch
    type: action
    label: Skip Branch
    action: custom.skip
edges:
  - from: start
    to: produce
  - from: produce
    to: check
  - from: check
    to: consume
    condition: "true"
  - from: check
    to: skip_branch
    condition: "false"
`,
      },
    ],
  });

  let afterBoomCalls = 0;
  const recovered = [];
  const consumed = [];
  let skippedCalls = 0;

  const registry = new PluginRegistry();
  registry.register({
    id: "agent-test-plugin",
    name: "Agent Test Plugin",
    version: "1.0.0",
    hookActions: {
      "custom.after": (rule) => {
        afterBoomCalls++;
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "after",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.recover": (rule, payload) => {
        recovered.push(payload);
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "recovered",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.consume": (rule, payload) => {
        consumed.push(payload);
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "consumed",
          timestamp: new Date().toISOString(),
        };
      },
      "custom.skip": (rule) => {
        skippedCalls++;
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "executed",
          message: "skip",
          timestamp: new Date().toISOString(),
        };
      },
    },
  });

  // 1. Failing agent retries once, fails its step, skips normal edge, follows onError
  const agentFailRun = await runFlowWithPlugins(project, "agent-error-flow", {}, registry);
  assert.equal(agentFailRun.status, "failed");
  const attempts = fs.readFileSync(path.join(dir, failCountFile), "utf8").trim().split("\n");
  assert.equal(attempts.length, 2); // 1 initial + 1 retry
  assert.equal(afterBoomCalls, 0);
  const boomStep = agentFailRun.steps.find((s) => s.nodeId === "run_boom");
  assert.equal(boomStep.status, "error");
  assert.match(boomStep.error, /agent exploded/);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].failedNodeId, "run_boom");
  assert.match(recovered[0].lastError, /agent exploded/);

  // 2. Successful agent output feeds condition and downstream plugin action
  const chainRun = await runFlowWithPlugins(project, "agent-chain-flow", { base: 5 }, registry);
  assert.equal(chainRun.status, "completed");
  assert.equal(skippedCalls, 0);
  assert.equal(consumed.length, 1);
  assert.equal(consumed[0].score, 55);
  assert.equal(consumed[0].conditionResult, true);
});

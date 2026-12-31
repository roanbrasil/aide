import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { loadAideProject, saveSchedule, runScheduleNow } from "../dist/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const cliBin = path.join(root, "packages/cli/dist/index.js");

function createTestProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-sched-status-"));
  fs.mkdirSync(path.join(dir, "agents"), { recursive: true });
  fs.mkdirSync(path.join(dir, "flows"), { recursive: true });

  fs.writeFileSync(
    path.join(dir, "agents", "ok_agent.py"),
    `@aide.node(id="start", kind="tool")
def start(state):
    return {**state, "done": True}
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(dir, "agents", "failing_agent.py"),
    `@aide.node(id="boom", kind="tool")
def boom(state):
    raise RuntimeError("down")
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(dir, "aide.yaml"),
    YAML.stringify({
      apiVersion: "aide/v1",
      name: "sched-status-test",
      version: "0.1.0",
      agents: [
        { id: "ok-agent", name: "OK Agent", entry: "agents/ok_agent.py", runtime: "python" },
        { id: "failing-agent", name: "Failing Agent", entry: "agents/failing_agent.py", runtime: "python" },
      ],
    }),
    "utf8"
  );

  fs.writeFileSync(
    path.join(dir, "flows", "ok-flow.yaml"),
    YAML.stringify({
      apiVersion: "aide/v1",
      id: "ok-flow",
      name: "OK Flow",
      trigger: { type: "manual" },
      nodes: [
        { id: "t", type: "trigger", label: "Start" },
        { id: "a", type: "action", label: "Log", action: "log" },
      ],
      edges: [{ from: "t", to: "a" }],
    }),
    "utf8"
  );

  fs.writeFileSync(
    path.join(dir, "flows", "failing-flow.yaml"),
    YAML.stringify({
      apiVersion: "aide/v1",
      id: "failing-flow",
      name: "Failing Flow",
      trigger: { type: "manual" },
      nodes: [
        { id: "t", type: "trigger", label: "Start" },
        { id: "a", type: "action", label: "Unconfigured Action", action: "send_alert" },
      ],
      edges: [{ from: "t", to: "a" }],
    }),
    "utf8"
  );

  fs.writeFileSync(
    path.join(dir, "flows", "waiting-flow.yaml"),
    YAML.stringify({
      apiVersion: "aide/v1",
      id: "waiting-flow",
      name: "Waiting Flow",
      trigger: { type: "manual" },
      nodes: [
        { id: "t", type: "trigger", label: "Start" },
        { id: "g", type: "human_approval", label: "Approve deploy" },
        { id: "a", type: "action", label: "Log", action: "log" },
      ],
      edges: [
        { from: "t", to: "g" },
        { from: "g", to: "a" },
      ],
    }),
    "utf8"
  );

  return dir;
}

function runCli(projectDir, args) {
  return spawnSync(process.execPath, [cliBin, ...args, "--project", projectDir], {
    encoding: "utf8",
  });
}

test("scheduled agent runs report success, failure, and exceptions accurately in core and CLI", async () => {
  const dir = createTestProject();
  try {
    saveSchedule(dir, {
      id: "agent-ok",
      name: "Agent OK",
      cron: "0 9 * * *",
      kind: "agent",
      targetId: "ok-agent",
      enabled: true,
    });
    saveSchedule(dir, {
      id: "agent-fail",
      name: "Agent Fail",
      cron: "0 9 * * *",
      kind: "agent",
      targetId: "failing-agent",
      enabled: true,
    });
    saveSchedule(dir, {
      id: "agent-missing",
      name: "Agent Missing",
      cron: "0 9 * * *",
      kind: "agent",
      targetId: "does-not-exist",
      enabled: true,
    });

    const project = loadAideProject(dir);

    // 1. Agent success
    const okRec = await runScheduleNow(project, "agent-ok");
    assert.equal(okRec.status, "completed");
    assert.equal(okRec.ok, true);
    assert.equal(okRec.error, undefined);
    const okCli = runCli(dir, ["schedule", "run-now", "agent-ok", "--json"]);
    assert.equal(okCli.status, 0, okCli.stdout + okCli.stderr);
    const okCliJson = JSON.parse(okCli.stdout);
    assert.equal(okCliJson.status, "completed");
    assert.equal(okCliJson.ok, true);

    // 2. Agent runtime failure (e.g. RuntimeError("down"))
    const failRec = await runScheduleNow(project, "agent-fail");
    assert.equal(failRec.status, "failed");
    assert.equal(failRec.ok, false);
    assert.match(failRec.error ?? "", /RuntimeError: down/);
    const persisted = JSON.parse(
      fs.readFileSync(path.join(dir, ".aide", "runs", "schedules", `${failRec.runId}.json`), "utf8")
    );
    assert.equal(persisted.status, "failed");
    assert.equal(persisted.ok, false);
    assert.match(persisted.error ?? "", /RuntimeError: down/);

    const failCli = runCli(dir, ["schedule", "run-now", "agent-fail", "--json"]);
    assert.equal(failCli.status, 1, failCli.stdout + failCli.stderr);
    const failCliJson = JSON.parse(failCli.stdout);
    assert.equal(failCliJson.status, "failed");
    assert.equal(failCliJson.ok, false);
    assert.match(failCliJson.error ?? "", /RuntimeError: down/);

    // 3. Agent exception (missing target)
    const excRec = await runScheduleNow(project, "agent-missing");
    assert.equal(excRec.status, "failed");
    assert.equal(excRec.ok, false);
    assert.equal(excRec.result, undefined);
    assert.match(excRec.error ?? "", /not found in aide\.yaml/);

    const excCli = runCli(dir, ["schedule", "run-now", "agent-missing"]);
    assert.equal(excCli.status, 1, excCli.stdout + excCli.stderr);
    assert.match(excCli.stdout, /status=failed ok=false/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduled flow runs distinguish success, failure, waiting_approval, and exceptions in core and CLI", async () => {
  const dir = createTestProject();
  try {
    saveSchedule(dir, {
      id: "flow-ok",
      name: "Flow OK",
      cron: "0 9 * * *",
      kind: "flow",
      targetId: "ok-flow",
      enabled: true,
    });
    saveSchedule(dir, {
      id: "flow-fail",
      name: "Flow Fail",
      cron: "0 9 * * *",
      kind: "flow",
      targetId: "failing-flow",
      enabled: true,
    });
    saveSchedule(dir, {
      id: "flow-wait",
      name: "Flow Wait",
      cron: "0 9 * * *",
      kind: "flow",
      targetId: "waiting-flow",
      enabled: true,
    });
    saveSchedule(dir, {
      id: "flow-missing",
      name: "Flow Missing",
      cron: "0 9 * * *",
      kind: "flow",
      targetId: "no-such-flow",
      enabled: true,
    });

    const project = loadAideProject(dir);

    // 1. Flow success
    const okRec = await runScheduleNow(project, "flow-ok");
    assert.equal(okRec.status, "completed");
    assert.equal(okRec.ok, true);
    assert.equal(okRec.error, undefined);
    const okCli = runCli(dir, ["schedule", "run-now", "flow-ok", "--json"]);
    assert.equal(okCli.status, 0, okCli.stdout + okCli.stderr);
    assert.equal(JSON.parse(okCli.stdout).status, "completed");

    // 2. Flow failure
    const failRec = await runScheduleNow(project, "flow-fail");
    assert.equal(failRec.status, "failed");
    assert.equal(failRec.ok, false);
    assert.match(failRec.error ?? "", /No action executor configured/);
    const failCli = runCli(dir, ["schedule", "run-now", "flow-fail", "--json"]);
    assert.equal(failCli.status, 1, failCli.stdout + failCli.stderr);
    const failCliJson = JSON.parse(failCli.stdout);
    assert.equal(failCliJson.status, "failed");
    assert.equal(failCliJson.ok, false);
    assert.match(failCliJson.error ?? "", /No action executor configured/);

    // 3. Flow waiting for approval (distinct from success and failure)
    const waitRec = await runScheduleNow(project, "flow-wait");
    assert.equal(waitRec.status, "waiting_approval");
    assert.equal(waitRec.ok, false);
    assert.equal(waitRec.error, undefined);
    assert.match(waitRec.approvalId ?? "", /^apr_/);

    const waitCliJsonRes = runCli(dir, ["schedule", "run-now", "flow-wait", "--json"]);
    assert.equal(waitCliJsonRes.status, 2, waitCliJsonRes.stdout + waitCliJsonRes.stderr);
    const waitCliJson = JSON.parse(waitCliJsonRes.stdout);
    assert.equal(waitCliJson.status, "waiting_approval");
    assert.equal(waitCliJson.ok, false);
    assert.equal(waitCliJson.error, undefined);
    assert.match(waitCliJson.approvalId ?? "", /^apr_/);

    const waitCliTextRes = runCli(dir, ["schedule", "run-now", "flow-wait"]);
    assert.equal(waitCliTextRes.status, 2, waitCliTextRes.stdout + waitCliTextRes.stderr);
    assert.match(waitCliTextRes.stdout, /status=waiting_approval ok=false approvalId=apr_/);
    assert.match(waitCliTextRes.stdout, /aide flow resume apr_/);

    // 4. Flow exception (missing target)
    const excRec = await runScheduleNow(project, "flow-missing");
    assert.equal(excRec.status, "failed");
    assert.equal(excRec.ok, false);
    assert.equal(excRec.result, undefined);
    assert.match(excRec.error ?? "", /not found in flows\//);

    const excCli = runCli(dir, ["schedule", "run-now", "flow-missing"]);
    assert.equal(excCli.status, 1, excCli.stdout + excCli.stderr);
    assert.match(excCli.stdout, /status=failed ok=false/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

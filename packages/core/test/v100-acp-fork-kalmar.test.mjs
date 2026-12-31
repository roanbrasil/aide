import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createBpmnTemplateXml, lintBpmnXml } from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

test("Live Studio wires acp-client.ts behind AIDE_LIVE_AGY_TRANSPORT=acp with approval & cancel", async () => {
  const { startStudioServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-acp-live-"));
  const fakeAcp = path.join(tmp, "fake-acp.mjs");
  const logFile = path.join(tmp, "acp.log");
  fs.writeFileSync(
    fakeAcp,
    `import fs from "node:fs";
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") return send({ id: m.id, result: { protocolVersion: 1 } });
  if (m.method === "session/new") return send({ id: m.id, result: { sessionId: "sess_1" } });
  if (m.method === "session/prompt") {
    send({ method: "session/update", params: { update: { sessionUpdate: "tool_call", toolCallId: "tc_1" } } });
    send({
      id: 77,
      method: "session/request_permission",
      params: {
        toolCall: { title: "Read policy", rawInput: { command: "cat aide.yaml" } },
        options: [
          { optionId: "allow_1", kind: "allow_once" },
          { optionId: "reject_1", kind: "reject_once" },
        ],
      },
    });
    return;
  }
  if (m.id === 77 && m.result) {
    fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(m.result.outcome) + "\\n");
    send({ method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ACP_LIVE_OK" } } } });
    send({ id: 3, result: { stopReason: "end_turn" } });
  }
});
`,
    "utf8",
  );

  const prevCli = process.env.AIDE_LIVE_CLI;
  const prevTr = process.env.AIDE_LIVE_AGY_TRANSPORT;
  const prevCmd = process.env.AIDE_LIVE_AGY_COMMAND;
  const prevArgs = process.env.AIDE_LIVE_AGY_ACP_ARGS;
  process.env.AIDE_LIVE_CLI = "1";
  process.env.AIDE_LIVE_AGY_TRANSPORT = "acp";
  process.env.AIDE_LIVE_AGY_COMMAND = process.execPath;
  process.env.AIDE_LIVE_AGY_ACP_ARGS = fakeAcp;

  const { server, url } = await startStudioServer({ projectDir: tmp, port: 0 });
  const parsed = new URL(url);
  const headers = {
    "X-Aide-Token": parsed.hash.slice(7),
    "Content-Type": "application/json",
  };
  const post = (body) =>
    fetch(`${parsed.origin}/api/live`, { method: "POST", headers, body: JSON.stringify(body) }).then((r) => r.json());
  const get = () => fetch(`${parsed.origin}/api/live`, { headers }).then((r) => r.json());

  try {
    const started = await post({
      action: "start",
      steps: [{ agent: "antigravity", model: "", task: "Say ok" }],
    });
    const runId = started.current.run;
    let state;
    for (let i = 0; i < 40; i++) {
      state = (await get()).current;
      if (state.status === "approval_required") break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(state.status, "approval_required");
    assert.equal(state.pendingApproval.command, "cat aide.yaml");

    await post({
      action: "respond_approval",
      run: runId,
      step: 0,
      approvalId: state.pendingApproval.id,
      decision: "accept",
    });

    for (let i = 0; i < 40; i++) {
      state = (await get()).current;
      if (state.status === "completed" || state.status === "failed") break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(state.status, "completed");
    assert.equal(state.steps[0].output, "ACP_LIVE_OK");
    assert.match(fs.readFileSync(logFile, "utf8"), /allow_1/);
  } finally {
    server.close();
    if (prevCli === undefined) delete process.env.AIDE_LIVE_CLI; else process.env.AIDE_LIVE_CLI = prevCli;
    if (prevTr === undefined) delete process.env.AIDE_LIVE_AGY_TRANSPORT; else process.env.AIDE_LIVE_AGY_TRANSPORT = prevTr;
    if (prevCmd === undefined) delete process.env.AIDE_LIVE_AGY_COMMAND; else process.env.AIDE_LIVE_AGY_COMMAND = prevCmd;
    if (prevArgs === undefined) delete process.env.AIDE_LIVE_AGY_ACP_ARGS; else process.env.AIDE_LIVE_AGY_ACP_ARGS = prevArgs;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("GET /api/kalmar/runs reads .kalmar/runs.jsonl and summarizes experiments", async () => {
  const { startStudioServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-kalmar-api-"));
  fs.mkdirSync(path.join(tmp, ".kalmar"), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, ".kalmar", "runs.jsonl"),
    [
      JSON.stringify({ id: "r1", experiment: "exp-a", params: { lr: "0.01" }, metrics: { acc: 0.8 }, tags: {} }),
      JSON.stringify({ id: "r2", experiment: "exp-a", params: { lr: "0.001" }, metrics: { acc: 0.92 }, tags: {} }),
      "{corrupt-line",
    ].join("\n") + "\n",
    "utf8",
  );
  const { server, url } = await startStudioServer({ projectDir: tmp, port: 0 });
  const parsed = new URL(url);
  try {
    const res = await fetch(`${parsed.origin}/api/kalmar/runs`, {
      headers: { "X-Aide-Token": parsed.hash.slice(7) },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.runs.length, 2);
    assert.deepEqual(data.summary["exp-a"], { count: 2, latestRunId: "r2" });
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("BPMN agent-toolbox adHocSubProcess template passes lint cleanly and process-panel exposes Fork state", () => {
  const xml = createBpmnTemplateXml("agent-toolbox", "claims-agent");
  assert.match(xml, /<bpmn:adHocSubProcess\b/);
  assert.match(xml, /Tool_Lookup/);
  const report = lintBpmnXml(xml, ["claims-agent"]);
  assert.equal(report.valid, true, JSON.stringify(report.issues));
  assert.equal(report.errors, 0);
  assert.equal(report.warnings, 0);

  const panelJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process-panel.js"), "utf8");
  assert.match(panelJs, /Fork state/);
  assert.match(panelJs, /id: "fork-run"/);
  assert.doesNotMatch(panelJs, /innerHTML|outerHTML|document\.write/);
});

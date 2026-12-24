import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const SERVER = `
import fs from "node:fs";
import readline from "node:readline";
const log = process.env.ACP_LOG;
const note = (x) => fs.appendFileSync(log, JSON.stringify(x) + "\\n");
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const update = (u) => send({ method: "session/update", params: { sessionId: "s1", update: u } });
const options = JSON.parse(process.env.ACP_OPTIONS || "null") || [
  { optionId: "always", name: "Always", kind: "allow_always" },
  { optionId: "yes", name: "Allow", kind: "allow_once" },
  { optionId: "no", name: "Reject", kind: "reject_once" },
];
let answers = {};
let prompt;
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  note(m);
  if (m.method === "initialize") {
    if (process.env.ACP_SILENT) return;
    return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  }
  if (m.method === "session/new") return send({ id: m.id, result: { sessionId: "s1" } });
  if (m.method === "session/cancel") return send({ id: prompt, result: { stopReason: "cancelled" } });
  if (m.method === "session/prompt") {
    prompt = m.id;
    const text = m.params.prompt[0].text;
    if (text === "hang") return;
    if (text === "refuse") return send({ id: m.id, result: { stopReason: "refusal" } });
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello " } });
    update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Run ls", kind: "execute", status: "pending" });
    update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress" });
    update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Run ls", status: "in_progress" });
    update({ sessionUpdate: "usage_update", used: 321, size: 1000 });
    send({ id: 500, method: "fs/read_text_file", params: { sessionId: "s1", path: "/x" } });
    send({ id: 501, method: "session/request_permission", params: { sessionId: "s1", toolCall: { toolCallId: "t1", title: "Run ls", rawInput: { command: "ls" } }, options } });
    return;
  }
  if (m.id === 501) {
    answers.first = m.result;
    return send({ id: 502, method: "session/request_permission", params: { sessionId: "s1", toolCall: { toolCallId: "t2", title: "Delete everything" }, options } });
  }
  if (m.id === 502) {
    answers.second = m.result;
    note({ answers });
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "world" } });
    return send({ id: prompt, result: { stopReason: "end_turn" } });
  }
});
`;

async function setup() {
  const { runAcpTurn } = await import(pathToFileURL(path.join(root, "packages/studio/dist/acp-client.js")).href);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-acp-"));
  const script = path.join(tmp, "server.mjs");
  fs.writeFileSync(script, SERVER);
  const log = path.join(tmp, "log.jsonl");
  const read = () => fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const run = (prompt, extra = {}, env = {}) => {
    Object.assign(process.env, { ACP_LOG: log, ACP_OPTIONS: "", ACP_SILENT: "", ...env });
    return runAcpTurn({
      cwd: tmp,
      prompt,
      command: process.execPath,
      args: [script],
      signal: new AbortController().signal,
      onDelta: () => {},
      onTool: () => {},
      onApprovalRequired: async () => "decline",
      ...extra,
    });
  };
  const done = () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  return { run, read, done };
}

test("acp client: streams text, counts a tool call once, routes approvals to one-shot options", async () => {
  const { run, read, done } = await setup();
  try {
    let text = "";
    let tools = 0;
    const asked = [];
    const res = await run("go", {
      onDelta: (d) => (text += d),
      onTool: () => tools++,
      onApprovalRequired: async (req) => {
        asked.push(req);
        return asked.length === 1 ? "accept" : "decline";
      },
    });
    assert.equal(text, "Hello world");
    assert.equal(tools, 1);
    assert.equal(res.stopReason, "end_turn");
    assert.equal(res.contextUsed, 321);
    assert.equal(asked[0].command, "ls");
    assert.match(asked[1].summary, /Delete everything/);
    const log = read();
    const answers = log.find((m) => m.answers).answers;
    assert.deepEqual(answers.first, { outcome: { outcome: "selected", optionId: "yes" } });
    assert.deepEqual(answers.second, { outcome: { outcome: "selected", optionId: "no" } });
    const init = log.find((m) => m.method === "initialize");
    assert.equal(init.params.protocolVersion, 1);
    assert.deepEqual(init.params.clientCapabilities, {});
    assert.deepEqual(log.find((m) => m.method === "session/new").params.mcpServers, []);
    // A request outside the declared capabilities gets a JSON-RPC error, not silence.
    assert.equal(log.find((m) => m.id === 500).error.code, -32601);
  } finally {
    done();
  }
});

test("acp client: never picks allow_always, and cancels when no one-shot option exists", async () => {
  const { run, read, done } = await setup();
  try {
    const only = JSON.stringify([{ optionId: "always", name: "Always", kind: "allow_always" }]);
    await run("go", { onApprovalRequired: async () => "accept" }, { ACP_OPTIONS: only });
    const answers = read().find((m) => m.answers).answers;
    assert.deepEqual(answers.first, { outcome: { outcome: "cancelled" } });
  } finally {
    done();
  }
});

test("acp client: abort sends session/cancel; a cancel during the handshake rejects cleanly", async () => {
  const { run, read, done } = await setup();
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    const ac = new AbortController();
    const turn = run("hang", { signal: ac.signal });
    const until = Date.now() + 5000;
    const seen = () => {
      try {
        return read().some((m) => m.method === "session/prompt");
      } catch {
        return false;
      }
    };
    while (!seen()) {
      assert.ok(Date.now() < until, "prompt never reached the server");
      await new Promise((r) => setTimeout(r, 20));
    }
    ac.abort();
    await assert.rejects(() => turn, /interrupted/i);
    assert.ok(read().some((m) => m.method === "session/cancel" && m.params.sessionId === "s1"));

    const early = new AbortController();
    const silent = run("x", { signal: early.signal }, { ACP_SILENT: "1" });
    setTimeout(() => early.abort(), 50);
    await assert.rejects(() => silent, /interrupted/i);
    const pre = new AbortController();
    pre.abort();
    await assert.rejects(() => run("x", { signal: pre.signal }), /interrupted/i);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    done();
  }
});

test("acp client: a refusal and a failed start are errors", async () => {
  const { run, done } = await setup();
  try {
    await assert.rejects(() => run("refuse"), /refused/i);
    await assert.rejects(
      () => run("go", { command: process.execPath, args: ["-e", "process.exit(3)"] }),
      /closed/i,
    );
  } finally {
    done();
  }
});

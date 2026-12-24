import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

test("codex app-server stdio JSON-RPC client handles handshake, tool approval, streaming deltas & turn/interrupt", async () => {
  const { runCodexAppServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/codex-app-server.js")).href
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-codex-rpc-"));
  const serverScript = path.join(tmp, "fake-app-server.mjs");
  const logFile = path.join(tmp, "decisions.log");

  fs.writeFileSync(
    serverScript,
    `import fs from "node:fs";
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { ok: true } });
  if (m.method === "thread/start") fs.writeFileSync(${JSON.stringify(path.join(tmp,"thread-params.json"))}, JSON.stringify(m.params));
  if (m.method === "thread/start") return send({ jsonrpc: "2.0", id: m.id, result: { thread: { id: "th_1" } } });
  if (m.method === "turn/start") {
    send({ jsonrpc: "2.0", id: m.id, result: { turn: { id: "tu_1" } } });
    const text = m.params.input?.[0]?.text ?? "";
    if (text === "hang") return;
    send({ jsonrpc: "2.0", method: "item/started", params: { item: { type: "commandExecution" } } });
    send({ jsonrpc: "2.0", id: 99, method: "item/commandExecution/requestApproval", params: { command: "echo ok", reason: "Run safe echo" } });
    return;
  }
  if (m.method === "turn/interrupt") {
    fs.appendFileSync(${JSON.stringify(logFile)}, "INTERRUPTED\\n");
    process.exit(0);
  }
  if (m.id === 99 && m.result) {
    fs.appendFileSync(${JSON.stringify(logFile)}, m.result.decision + "\\n");
    send({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { delta: "Hello " } });
    send({ jsonrpc: "2.0", method: "item/agentMessage/delta", params: { delta: "world" } });
    send({ jsonrpc: "2.0", method: "turn/completed", params: { usage: { outputTokens: 7 } } });
  }
});
`,
    "utf8"
  );

  try {
    let text = "";
    let tools = 0;
    let approvalSeen = null;
    const res = await runCodexAppServer({
      cwd: tmp,
      prompt: "test",
      command: process.execPath,
      args: [serverScript],
      signal: new AbortController().signal,
      onDelta: (d) => (text += d),
      onTool: () => tools++,
      onApprovalRequired: async (req) => {
        approvalSeen = req;
        return "accept";
      },
    });
    assert.equal(text, "Hello world");
    assert.equal(tools, 1);
    assert.equal(approvalSeen?.command, "echo ok");
    assert.equal(res.tokens, 7);
    const params = JSON.parse(fs.readFileSync(path.join(tmp, "thread-params.json"), "utf8"));
    assert.equal(params.sandbox, "read-only");
    assert.equal(params.approvalPolicy, "on-request");
    assert.equal(params.ephemeral, true);
    assert.match(fs.readFileSync(logFile, "utf8"), /accept/);

    // Verify abort sends turn/interrupt
    const ac = new AbortController();
    const hangPromise = runCodexAppServer({
      cwd: tmp,
      prompt: "hang",
      command: process.execPath,
      args: [serverScript],
      signal: ac.signal,
      onDelta: () => {},
      onTool: () => {},
      onApprovalRequired: async () => "decline",
    });
    setTimeout(() => ac.abort(), 150);
    await assert.rejects(() => hangPromise, /interrupted/i);

    // A cancel during the handshake (server never answers `initialize`) must reject cleanly and
    // must not leave an unhandled rejection behind.
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    try {
      const silent = path.join(tmp, "silent-server.mjs");
      fs.writeFileSync(silent, "setInterval(() => {}, 1000);\n", "utf8");
      const early = new AbortController();
      const earlyRun = runCodexAppServer({
        cwd: tmp,
        prompt: "x",
        command: process.execPath,
        args: [silent],
        signal: early.signal,
        onDelta: () => {},
        onTool: () => {},
        onApprovalRequired: async () => "decline",
      });
      setTimeout(() => early.abort(), 50);
      await assert.rejects(() => earlyRun, /interrupted/i);
      const pre = new AbortController();
      pre.abort();
      await assert.rejects(
        () =>
          runCodexAppServer({
            cwd: tmp,
            prompt: "x",
            command: process.execPath,
            args: [silent],
            signal: pre.signal,
            onDelta: () => {},
            onTool: () => {},
            onApprovalRequired: async () => "decline",
          }),
        /interrupted/i,
      );
      await new Promise((r) => setTimeout(r, 100));
      assert.deepEqual(unhandled, []);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("Studio /api/live/stream emits authenticated SSE snapshot frame", async () => {
  const { startStudioServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
  );
  const sampleDir = path.join(REPO_ROOT, "examples", "insurance-claims-agent");
  const { server, url } = await startStudioServer({ projectDir: sampleDir, port: 0 });
  const parsed = new URL(url);
  const token = parsed.hash.replace(/^#token=/, "");
  const ac = new AbortController();

  try {
    const res = await fetch(`${parsed.origin}/api/live/stream`, {
      headers: { "X-Aide-Token": token },
      signal: ac.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const reader = res.body.getReader();
    const { value } = await reader.read();
    const chunk = new TextDecoder().decode(value);
    assert.match(chunk, /event: snapshot/);
    assert.match(chunk, /"providers"/);
  } finally {
    ac.abort();
    server.close();
  }
});

test("scripts/process-test.mjs handles CRLF line endings for Windows CI", () => {
  const script = fs.readFileSync(path.join(REPO_ROOT, "scripts/process-test.mjs"), "utf8");
  assert.match(script, /\/models:\\r\?\\n\//);
});

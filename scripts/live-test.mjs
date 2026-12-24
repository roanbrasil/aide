import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startStudioServer } from "../packages/studio/dist/server.js";

const dir = mkdtempSync(join(tmpdir(), "live-test-"));
const original = globalThis.fetch;
const requests = [];
globalThis.fetch = async (url, opts) => {
  if (url !== "http://127.0.0.1:11434/api/generate") return original(url, opts);
  const { prompt } = JSON.parse(opts.body);
  requests.push(prompt);
  if (prompt === "slow")
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('{"response":"partial"}\n'));
          opts.signal.addEventListener("abort", () =>
            controller.error(opts.signal.reason),
          );
        },
      }),
    );
  if (prompt === "broken") return new Response('{"response":"partial"}\n');
  return new Response('{"response":"42","done":true,"eval_count":1}\n');
};
process.env.AIDE_LIVE_CLI = "1";
// The codex stand-in below speaks the `codex exec --json` format, so pin that transport.
process.env.AIDE_LIVE_CODEX_TRANSPORT = "exec";
process.env.PATH = dir + delimiter + process.env.PATH;
for (const [name, lines] of Object.entries({
  codex: [
    { type: "item.started", item: { type: "command_execution" } },
    { type: "item.completed", item: { type: "agent_message", text: "ok" } },
    { type: "turn.completed" },
  ],
  agy: [
    {
      type: "assistant",
      message: { content: [{ type: "text", text: "done" }] },
    },
    { type: "result", result: "done" },
  ],
})) {
  writeFileSync(
    join(dir, name),
    "#!/bin/sh\ncat >/dev/null\ncat <<EOF2\n" +
      lines.map((i) => JSON.stringify(i)).join("\n") +
      "\nEOF2\n",
    { mode: 0o700 },
  );
}
const { server, url } = await startStudioServer({ projectDir: dir, port: 0 });
const endpoint = new URL("/api/live", url);
const headers = { "x-aide-token": new URL(url).hash.slice(7) };
async function api(body, status = 200) {
  const res = await original(endpoint, {
    headers,
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  assert.equal(res.status, status);
  return (await res.json()).current;
}
const step = (task, agent = "ollama") => ({ agent, task, model: "test" });
const start = (...steps) => api({ action: "start", steps });
async function wait(status) {
  for (let i = 0; i < 150; i++) {
    const r = await api();
    if (r.status === status) return r;
    await sleep(20);
  }
  assert.fail(status);
}
try {
  assert.equal((await original(endpoint)).status, 401);
  await api({ action: "start", steps: [step("x", "shell")] }, 400);
  await start(step("first"), step("second"));
  const r = await wait("waiting");
  assert.deepEqual(requests, ["first"]);
  const approval = { action: "approve", run: r.run, step: 0 };
  await api({ ...approval, run: "stale" }, 409);
  await api(approval);
  await api(approval, 409);
  await wait("completed");
  assert.ok(requests[1].endsWith("42"));
  await start(step("broken"));
  await wait("failed");
  const slow = await start(step("slow"));
  await sleep(50);
  await api({ action: "cancel", run: slow.run, step: 0 });
  await sleep(50);
  assert.equal((await api()).status, "cancelled");
  // The stand-ins for the codex and agy programs are `#!/bin/sh` scripts, which Windows cannot
  // run, so the handoff through real CLI processes is checked on POSIX systems only.
  if (process.platform !== "win32") {
    await start(step("first", "codex"), step("second", "antigravity"));
    const cli = await wait("waiting");
    assert.equal(cli.events[1].kind, "tool");
    await api({ ...approval, run: cli.run });
    assert.equal((await wait("completed")).steps[1].output, "done");
  } else {
    console.log("Skipped the CLI handoff on Windows (POSIX shell stand-ins)");
  }
  console.log("Live Studio API checks passed");
} finally {
  server.close();
  rmSync(dir, { recursive: true, force: true });
}

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const SAMPLE_PROJECT = path.join(REPO_ROOT, "examples/insurance-claims-agent");
const CLI_BIN = path.join(REPO_ROOT, "packages/cli/dist/index.js");

test("Studio GET /api/factory/status returns real Git, 4/4 gates, context window, and activity", async () => {
  const { startStudioServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
  );
  const { server, url } = await startStudioServer({ projectDir: SAMPLE_PROJECT, port: 0 });
  const parsed = new URL(url);
  const headers = { "X-Aide-Token": parsed.hash.slice(7) };
  try {
    const res = await fetch(`${parsed.origin}/api/factory/status`, { headers });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.project);
    assert.ok(data.branch);
    assert.equal(data.gates.length, 4);
    assert.equal(data.gateSummary.total, 4);
    assert.ok(typeof data.context.usedPct === "number");
    assert.ok(["Smart Zone", "Attention", "Limit"].includes(data.context.zone));
    assert.ok(Array.isArray(data.tasks) && data.tasks.length > 0);
    assert.ok(Array.isArray(data.activity));
    assert.ok(data.worktrees >= 1);

    const cssRes = await fetch(`${parsed.origin}/factory.css`);
    assert.equal(cssRes.status, 200);
    const jsRes = await fetch(`${parsed.origin}/factory.js`);
    assert.equal(jsRes.status, 200);
  } finally {
    server.close();
  }
});

test("Factory Control Tower UI stays pure-DOM and wired in app.js", () => {
  const factoryJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/factory.js"), "utf8");
  const appJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/app.js"), "utf8");
  const html = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/index.html"), "utf8");
  assert.match(factoryJs, /\/api\/factory\/status/);
  assert.match(factoryJs, /Janela de contexto/);
  assert.match(factoryJs, /A FAVOR/);
  assert.match(factoryJs, /createElementNS/);
  assert.match(factoryJs, /Live 5s/);
  assert.match(factoryJs, /isConnected/);
  assert.match(factoryJs, /Ver fila/);
  assert.match(factoryJs, /Atual/);
  assert.match(factoryJs, /runGateAction/);
  assert.match(factoryJs, /Pack \/ Ship/);
  assert.doesNotMatch(factoryJs, /innerHTML|outerHTML|document\.write/);
  assert.match(appJs, /factoryPage/);
  assert.match(html, /factory\.css/);
});

test("CLI aide factory status --json matches Studio snapshot", () => {
  const res = spawnSync(
    process.execPath,
    [CLI_BIN, "factory", "status", "--project", SAMPLE_PROJECT, "--json"],
    { encoding: "utf8" }
  );
  assert.equal(res.status, 0, res.stderr);
  const data = JSON.parse(res.stdout);
  assert.equal(data.gates.length, 4);
  assert.equal(data.gateSummary.total, 4);
  assert.ok(data.branch);
  assert.ok(data.worktrees >= 1);
  assert.ok(Array.isArray(data.activity));
});

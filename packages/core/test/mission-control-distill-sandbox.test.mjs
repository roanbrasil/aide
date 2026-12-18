import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  probeExternalAgentDrivers,
  buildExternalDriverArgv,
  runAgentMission,
  listMissions,
  captureDistillationExample,
  getDistillationStats,
  probeContainerEngine,
  buildContainerSandboxSpec,
} from "../dist/index.js";

test("Mission Control probes external drivers, builds safe CLI argv, and runs persisted aide-slm missions", async () => {
  const drivers = await probeExternalAgentDrivers();
  assert.equal(drivers.length, 4);
  assert.deepEqual(buildExternalDriverArgv("claude", "fix tests"), ["claude", "-p", "fix tests"]);
  assert.deepEqual(buildExternalDriverArgv("codex", "fix tests"), ["codex", "exec", "fix tests"]);
  assert.deepEqual(buildExternalDriverArgv("gemini", "fix tests"), ["gemini", "-p", "fix tests"]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-mission-"));
  const srv = http.createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "aide-slm:latest", size: 500_000_000 }] }));
      return;
    }
    if (req.url === "/api/chat") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: { role: "assistant", content: "aide verify --profile regulated" } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  try {
    const rec = await runAgentMission(dir, {
      driver: "aide-slm",
      prompt: "Which command verifies regulated mode?",
      ollamaBaseUrl: `http://127.0.0.1:${port}`,
    });
    assert.equal(rec.status, "completed");
    assert.equal(rec.output, "aide verify --profile regulated");
    assert.equal(listMissions(dir).length, 1);
  } finally {
    await new Promise((r) => srv.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Auto-Distillation captures approved examples, redacts PII, deduplicates, and reports stats", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-distill-"));
  try {
    const r1 = captureDistillationExample(dir, {
      instruction: "Check SSN 123-45-6789 for alice@example.com",
      output: "Redacted and verified.",
      sourceDriver: "claude",
    });
    assert.equal(r1.captured, true);
    assert.equal(r1.duplicate, false);
    assert.ok(r1.redactionsApplied >= 2);

    const r2 = captureDistillationExample(dir, {
      instruction: "Check SSN 123-45-6789 for alice@example.com",
      output: "Redacted and verified.",
      sourceDriver: "claude",
    });
    assert.equal(r2.captured, false);
    assert.equal(r2.duplicate, true);

    const stats = getDistillationStats(dir);
    assert.equal(stats.totalExamples, 1);
    assert.equal(stats.byDriver.claude, 1);
    const raw = fs.readFileSync(stats.datasetPath, "utf8");
    assert.ok(!raw.includes("123-45-6789"));
    assert.ok(!raw.includes("alice@example.com"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Container Sandbox probes Docker/Podman and builds hardened air-gap container argv", () => {
  const probe = probeContainerEngine();
  assert.equal(typeof probe.available, "boolean");

  const spec = buildContainerSandboxSpec({
    workspaceDir: "/tmp/worktree-1",
    command: ["pytest", "-q"],
    networkMode: "none",
  });
  assert.ok(spec.argv.includes("--rm"));
  assert.ok(spec.argv.includes("--network=none"));
  assert.ok(spec.argv.includes("--cap-drop=ALL"));
  assert.ok(spec.argv.includes("--read-only"));
  assert.equal(spec.argv.at(-1), "-q");
});

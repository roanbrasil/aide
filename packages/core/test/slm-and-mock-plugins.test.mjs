import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  PORTABLE_SLM_CATALOG,
  inspectPortableSlmStatus,
  runPortableSlmChat,
  evaluateTestMockPrompt,
  saveMockCassetteEntry,
  replayMockCassette,
  discoverAndLoadPlugins,
  createDefaultPluginRegistry,
} from "../dist/index.js";

test("Portable SLM plugin probes local Ollama endpoint and executes real non-mock chat", async () => {
  assert.ok(PORTABLE_SLM_CATALOG.some((m) => m.id === "qwen2.5-coder:0.5b" && m.cpuOnlyFriendly));

  const srv = http.createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "qwen2.5-coder:0.5b", size: 390_000_000 }] }));
      return;
    }
    if (req.url === "/api/chat") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: { role: "assistant", content: "def add(a, b): return a + b" } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const status = await inspectPortableSlmStatus(baseUrl);
    assert.equal(status.ready, true);
    assert.equal(status.activeModel, "qwen2.5-coder:0.5b");

    const chat = await runPortableSlmChat("Write add(a, b)", { ollamaBaseUrl: baseUrl });
    assert.equal(chat.isMock, false);
    assert.equal(chat.model, "qwen2.5-coder:0.5b");
    assert.ok(chat.content.includes("return a + b"));
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test("Test Mock & Cassette plugin stamps isMock=true, productionBlocked=true, and replays cassettes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-mock-cassette-"));
  try {
    const res = evaluateTestMockPrompt("Please triage claim CLM-99", [
      { id: "claims-rule", match: "CLM-99", response: "Claim CLM-99 routed to adjuster." },
    ]);
    assert.equal(res.isMock, true);
    assert.equal(res.productionBlocked, true);
    assert.equal(res.matchedRuleId, "claims-rule");
    assert.equal(res.content, "Claim CLM-99 routed to adjuster.");

    saveMockCassetteEntry(dir, "ci-smoke", "Hello CI", "Recorded deterministic reply");
    const hit = replayMockCassette(dir, "ci-smoke", "Hello CI");
    assert.ok(hit);
    assert.equal(hit.isMock, true);
    assert.equal(hit.productionBlocked, true);
    assert.equal(hit.content, "Recorded deterministic reply");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Both official plugins (plugins/portable-slm & plugins/test-mock) dynamically load via Plugin SDK", async () => {
  const repoRoot = path.resolve(process.cwd(), "../..");
  const registry = createDefaultPluginRegistry();
  const loaded = await discoverAndLoadPlugins(repoRoot, registry);
  const ids = loaded.map((l) => l.manifest.id);
  assert.ok(ids.includes("aide-portable-slm"));
  assert.ok(ids.includes("aide-test-mock"));
  assert.ok(registry.get("aide-portable-slm"));
  assert.ok(registry.get("aide-test-mock"));
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("GET /api/events/inspect reaches the event inspector, not a topic named inspect", async () => {
  const { startStudioServer } = await import(pathToFileURL(path.join(root, "packages/studio/dist/server.js")).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-inspect-"));
  const project = path.join(dir, "project");
  fs.cpSync(path.join(root, "examples/insurance-claims-agent"), project, { recursive: true });
  const { server, url } = await startStudioServer({ projectDir: project, port: 0, token: "test-token" });
  try {
    const get = async (p) => (await fetch(url.split("/#")[0] + p, { headers: { "x-aide-token": "test-token" } })).json();
    const inspected = await get("/api/events/inspect?limit=5");
    assert.ok(Array.isArray(inspected.events));
    assert.equal("topic" in inspected, false);
    assert.equal((await get("/api/events/claims")).topic, "claims");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

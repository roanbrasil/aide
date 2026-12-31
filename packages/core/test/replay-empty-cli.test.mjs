import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("aide events replay fails when there is nothing to replay", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-replay-empty-"));
  try {
    const project = path.join(dir, "project");
    fs.cpSync(path.join(root, "examples/insurance-claims-agent"), project, { recursive: true });
    fs.writeFileSync(path.join(project, "empty.jsonl"), "");
    const run = spawnSync(process.execPath, [path.join(root, "packages/cli/dist/index.js"), "events", "replay", "empty.jsonl", "--project", project], { encoding: "utf8" });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /No events to replay/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

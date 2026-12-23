import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const CLI_BIN = path.join(REPO_ROOT, "packages", "cli", "dist", "index.js");
const SAMPLE_PROJECT = path.join(REPO_ROOT, "examples", "insurance-claims-agent");

function runCli(args) {
  return spawnSync(process.execPath, [CLI_BIN, ...args], {
    encoding: "utf8",
    timeout: 15_000,
  });
}

test("#31 CLI supports --version, doctor --json, boolean flags before positionals & rejects unknown flags", () => {
  const ver = runCli(["--version"]);
  assert.equal(ver.status, 0);
  assert.equal(ver.stdout.trim(), "1.0.0");

  const doctor = runCli(["doctor", "--json", "--project", SAMPLE_PROJECT]);
  assert.equal(doctor.status, 0);
  const doctorJson = JSON.parse(doctor.stdout);
  assert.equal(doctorJson.version, "1.0.0");
  assert.ok(Array.isArray(doctorJson.tools));

  // Boolean flag --json before positional command must NOT swallow "validate"
  const valAfterBool = runCli(["--json", "validate", "--project", SAMPLE_PROJECT]);
  assert.equal(valAfterBool.status, 0);
  const valJson = JSON.parse(valAfterBool.stdout);
  assert.equal(valJson.valid, true);

  // Unknown flags fail cleanly with helpful message
  const bad = runCli(["validate", "--not-a-real-flag"]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Unknown flag\(s\): --not-a-real-flag/);
});

test("#24 CLI end-to-end smoke matrix & CI OS matrix covers Linux, macOS, and Windows", () => {
  const policy = runCli(["policy", "check", "--sarif", "--project", SAMPLE_PROJECT]);
  assert.equal(policy.status, 0);
  const sarif = JSON.parse(policy.stdout);
  assert.equal(sarif.version, "2.1.0");

  const mig = runCli(["migrate", "--dry-run", "--project", SAMPLE_PROJECT, "--json"]);
  assert.equal(mig.status, 0);
  const migJson = JSON.parse(mig.stdout);
  assert.equal(migJson.dryRun, true);

  const ci = fs.readFileSync(path.join(REPO_ROOT, ".github", "workflows", "ci.yml"), "utf8");
  assert.match(ci, /ubuntu-latest/);
  assert.match(ci, /macos-latest/);
  assert.match(ci, /windows-latest/);
});

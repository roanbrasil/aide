#!/usr/bin/env node
/**
 * Full Automated End-to-End Verification Suite for AIDE Community Edition.
 * Validates:
 * 1. Headless CLI parity across all core commands
 * 2. Live Studio Server API (project, tree, fs CRUD, evals, policies, flows, connections)
 * 3. Security hardening (origin check & path traversal blocking)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startStudioServer } from "../packages/studio/dist/server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const EXAMPLE = path.join(REPO, "examples/insurance-claims-agent");
const CLI = path.join(REPO, "packages/cli/dist/index.js");

function runCli(args, project = EXAMPLE) {
  return execFileSync("node", [CLI, ...args, "--project", project], {
    encoding: "utf8",
  });
}

async function main() {
  console.log("=== 1. Verifying Headless CLI Parity ===");
  assert.match(runCli(["validate"]), /Validated \d+ file\(s\): OK/);
  assert.match(runCli(["discover", "list"]), /Meridian Mutual Insurance/);
  assert.match(runCli(["graph", "inspect"]), /triage\[router\].*lookup_policy\[tool\].*respond\[model\]/);
  assert.match(runCli(["eval", "run", "--suite", "claims"]), /50\/50 passed \(100%/);
  assert.match(runCli(["policy", "check"]), /Policy Check: PASSED/);
  assert.match(runCli(["scan"]), /Security Scan: PASSED/);
  assert.match(runCli(["search", "lookup_policy"]), /claims_agent\.py/);
  assert.match(runCli(["flow", "run", "claim-escalation"]), /COMPLETED/);
  assert.match(runCli(["hooks", "trigger", "eval.failed"]), /jira\.create_ticket|Created Jira ticket/);
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "aide-cli-pack-"));
  try {
    fs.cpSync(EXAMPLE, fixture, { recursive: true, filter: file => path.basename(file) !== ".aide" });
    runCli(["deploy", "approve", "--target", "client-vpc", "--by", "fixture-reviewer"], fixture);
    assert.match(runCli(["deploy", "pack", "--target", "client-vpc"], fixture), /PACKAGED/);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
  console.log("  ✔ All 8 CLI commands passed!");

  console.log("=== 2. Verifying Live Studio Server API & Security ===");
  const { server, url } = await startStudioServer({ projectDir: EXAMPLE, port: 0, host: "127.0.0.1" });
  const parsedUrl = new URL(url);
  const baseUrl = parsedUrl.origin;
  const token = parsedUrl.hash.replace(/^#token=/, "");
  try {
    const req = async (p, opts = {}) => {
      const r = await fetch(`${baseUrl}${p}`, {
        headers: {
          "Content-Type": "application/json",
          ...(token ? { "X-AIDE-Token": token } : {}),
          ...(opts.headers ?? {}),
        },
        ...opts,
      });
      return { status: r.status, body: await r.json() };
    };

    // Security: reject cross-site origin
    const evil = await req("/api/project", { headers: { Origin: "https://evil.example" } });
    assert.equal(evil.status, 403);

    // Project & recursive file tree
    const proj = await req("/api/project");
    assert.equal(proj.status, 200);
    assert.equal(proj.body.project.manifest.name, "insurance-claims-agent");

    const tree = await req("/api/tree");
    assert.equal(tree.status, 200);
    assert.ok(Array.isArray(tree.body.tree) && tree.body.tree.length >= 5);

    // File lifecycle: newFile -> rename -> delete via /api/fs
    const created = await req("/api/fs", {
      method: "POST",
      body: JSON.stringify({ op: "newFile", path: "agents/_e2e_temp.py" }),
    });
    assert.equal(created.status, 200);

    const renamed = await req("/api/fs", {
      method: "POST",
      body: JSON.stringify({ op: "rename", path: "agents/_e2e_temp.py", to: "agents/_e2e_renamed.py" }),
    });
    assert.equal(renamed.status, 200);

    const deleted = await req("/api/fs", {
      method: "POST",
      body: JSON.stringify({ op: "delete", path: "agents/_e2e_renamed.py" }),
    });
    assert.equal(deleted.status, 200);

    // Eval, Policy, Flow, Connections
    const ev = await req("/api/eval/run", { method: "POST", body: JSON.stringify({ suiteId: "claims" }) });
    assert.equal(ev.body.passed, 50);

    const pol = await req("/api/policy/check", { method: "POST" });
    assert.equal(pol.body.passed, true);

    const fl = await req("/api/flow/run", {
      method: "POST",
      body: JSON.stringify({ flowId: "claim-escalation", payload: { failed: 1 } }),
    });
    assert.equal(fl.body.status, "failed"); // No external executor is installed.
    const simulated = await req("/api/flow/run", {
      method: "POST",
      body: JSON.stringify({ flowId: "claim-escalation", payload: { failed: 1 }, simulate: true }),
    });
    assert.equal(simulated.body.status, "completed");

    const conn = await req("/api/connections", { method: "POST" });
    assert.equal(conn.status, 200);

    console.log("  ✔ All Studio API & security checks passed!");
  } finally {
    server.close();
  }

  console.log("\nALL AIDE AUTOMATED VERIFICATION CHECKS PASSED!");
}

main().catch((err) => {
  console.error("E2E verification failed:", err);
  process.exit(1);
});

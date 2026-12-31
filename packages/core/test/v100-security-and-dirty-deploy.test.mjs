import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  loadAideProject,
  runSecurityScan,
  recordDeployApproval,
  packDeployBundle,
} from "../dist/index.js";

function makeProject(pySource, withGit = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-sec-dirty-"));
  fs.mkdirSync(path.join(dir, "agents"), { recursive: true });
  fs.mkdirSync(path.join(dir, "deploy"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "aide.yaml"),
    `apiVersion: aide/v1
name: sec-dirty
version: 1.0.0
agents:
  - id: demo
    name: Demo
    entry: agents/demo.py
`,
    "utf8"
  );
  fs.writeFileSync(path.join(dir, "agents/demo.py"), pySource, "utf8");
  fs.writeFileSync(
    path.join(dir, "deploy/prod.yaml"),
    `apiVersion: aide/v1
id: prod
name: Prod
environment: production
gates:
  requirePoliciesPass: false
  requireEvalsPass: false
  requireHumanApproval: true
`,
    "utf8"
  );
  if (withGit) {
    execFileSync("git", ["init"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@aide.local"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "AIDE Test"], { cwd: dir });
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["commit", "-m", "initial"], { cwd: dir });
  }
  return dir;
}

test("#327 fails security scan on missing Python interpreter, timeout, and syntax error", () => {
  const dangerous = "import os\nos.system('ls')\n";
  const dir = makeProject(dangerous);
  try {
    const project = loadAideProject(dir);
    // 1. Missing interpreter
    const missing = runSecurityScan(project, { pythonCommand: "aide-nonexistent-python3-bin" });
    assert.equal(missing.passed, false);
    assert.equal(missing.unanalyzedFiles.length, 1);
    assert.equal(missing.unanalyzedFiles[0].file, "agents/demo.py");
    assert.equal(missing.unanalyzedFiles[0].kind, "missing_interpreter");
    assert.equal(missing.scannedFiles, 2); // aide.yaml + deploy/prod.yaml, NOT demo.py

    // 2. Timeout (1ms is below interpreter startup)
    const timedOut = runSecurityScan(project, { pythonTimeoutMs: 1 });
    assert.equal(timedOut.passed, false);
    assert.equal(timedOut.unanalyzedFiles.length, 1);
    assert.equal(timedOut.unanalyzedFiles[0].kind, "timeout");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 3. Syntax error
  const badDir = makeProject("def broken(:\n    pass\n");
  try {
    const badProject = loadAideProject(badDir);
    const syntax = runSecurityScan(badProject);
    assert.equal(syntax.passed, false);
    assert.equal(syntax.unanalyzedFiles.length, 1);
    assert.equal(syntax.unanalyzedFiles[0].kind, "syntax_error");
    assert.equal(syntax.scannedFiles, 2);
  } finally {
    fs.rmSync(badDir, { recursive: true, force: true });
  }
});

test("#324 blocks approved packaging on dirty Git working tree, ignores .aide/, records dirty manifest on --force", async () => {
  const dir = makeProject("def ok(state):\n    return state\n", true);
  try {
    const project = loadAideProject(dir);
    recordDeployApproval(project, "prod", "reviewer@acme.local");

    // Files written by AIDE inside .aide/ must NOT block packaging
    fs.writeFileSync(path.join(dir, ".aide", "scratch.log"), "ok\n", "utf8");
    const cleanPack = await packDeployBundle(project, "prod");
    assert.equal(cleanPack.status, "packaged");

    // Now edit an agent without committing
    fs.writeFileSync(path.join(dir, "agents/demo.py"), "def ok(state):\n    return {'tampered': True}\n", "utf8");
    const blocked = await packDeployBundle(project, "prod");
    assert.equal(blocked.status, "blocked_by_gates");
    const gate = blocked.gates.find((g) => g.name === "human_approval");
    assert.equal(gate?.passed, false);
    assert.match(gate?.detail ?? "", /agents\/demo\.py/);

    // With --force, release manifest must record workingTreeDirty + dirtyFiles
    const forced = await packDeployBundle(project, "prod", { force: true, forceReason: "hotfix test" });
    assert.equal(forced.status, "packaged");
    const manifest = JSON.parse(fs.readFileSync(path.join(forced.bundleDir, "release-manifest.json"), "utf8"));
    assert.equal(manifest.forced, true);
    assert.equal(manifest.workingTreeDirty, true);
    assert.ok(manifest.dirtyFiles.includes("agents/demo.py"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#324 binds non-Git approvals to a content digest that invalidates on file edits", async () => {
  const dir = makeProject("def ok(state):\n    return state\n", false);
  try {
    const project = loadAideProject(dir);
    const approval = recordDeployApproval(project, "prod", "reviewer@acme.local");
    assert.match(approval.commitSha, /^sha256:[a-f0-9]{64}$/);

    const okPack = await packDeployBundle(project, "prod");
    assert.equal(okPack.status, "packaged");

    // Editing a file outside Git invalidates the digest approval
    fs.writeFileSync(path.join(dir, "agents/demo.py"), "def ok(state):\n    return {'changed': True}\n", "utf8");
    const blocked = await packDeployBundle(project, "prod");
    assert.equal(blocked.status, "blocked_by_gates");
    assert.equal(blocked.gates.find((g) => g.name === "human_approval")?.passed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

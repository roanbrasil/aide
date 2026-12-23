import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  findValidDeployApproval,
  isValidCnpj,
  isValidCpf,
  isValidLuhn,
  loadAideProject,
  migrateApiVersion,
  packDeployBundle,
  policyResultToSarif,
  recordDeployApproval,
  runPolicyChecks,
  validateAideProject,
} from "../dist/index.js";

function makeTempProject(prefix = "aide-v100-gpv-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const sub of ["agents", "datasets", "contracts", "evals", "policies", "deploy"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.writeFileSync(
    path.join(dir, "aide.yaml"),
    `apiVersion: aide/v1
name: gate-test-agent
version: 1.0.0
network:
  mode: closed
agents:
  - id: primary
    name: Primary Agent
    entry: agents/primary.py
    runtime: python
`,
    "utf8"
  );
  fs.writeFileSync(path.join(dir, "agents/primary.py"), 'def run(x):\n    return {"ok": True}\n', "utf8");
  fs.writeFileSync(path.join(dir, "datasets/cases.jsonl"), '{"id":"c1","input":{},"expected":{"ok":true}}\n', "utf8");
  fs.writeFileSync(
    path.join(dir, "contracts/out.yaml"),
    `apiVersion: aide/v1
id: out-contract
name: Output Contract
schema:
  type: object
`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "policies/default.yaml"),
    `apiVersion: aide/v1
id: default-policy
name: Default Policy
rules:
  - id: no-pii
    type: pii_guard
    severity: error
  - id: network-closed
    type: network_isolation
    severity: error
`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "deploy/prod.yaml"),
    `apiVersion: aide/v1
id: prod
name: Production
environment: air-gapped
strategy: container-bundle
gates:
  requirePoliciesPass: true
  requireEvalsPass: false
  requireHumanApproval: true
`,
    "utf8"
  );
  return dir;
}

test("#13 deploy gates enforce human approval bound to commit SHA and record forceReason", async () => {
  const dir = makeTempProject("aide-deploy-approval-");
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@aide.dev"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "AIDE Test"], { cwd: dir });
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });

    const project = loadAideProject(dir);

    // Blocked without approval
    const blocked = await packDeployBundle(project, "prod");
    assert.equal(blocked.status, "blocked_by_gates");
    const approvalGate = blocked.gates.find((g) => g.name === "human_approval");
    assert.ok(approvalGate);
    assert.equal(approvalGate.passed, false);

    // Forced release writes release-manifest with forceReason + commitSha
    const forced = await packDeployBundle(project, "prod", {
      force: true,
      forceReason: "emergency security hotfix",
    });
    assert.equal(forced.status, "packaged");
    const manifestForced = JSON.parse(
      fs.readFileSync(path.join(forced.bundleDir, "release-manifest.json"), "utf8")
    );
    assert.equal(manifestForced.forced, true);
    assert.equal(manifestForced.forceReason, "emergency security hotfix");
    assert.ok(/^[0-9a-f]{40}$/.test(manifestForced.commitSha));

    // Record human approval for current SHA
    const rec = recordDeployApproval(project, "prod", "alice@company.dev", "LGTM");
    assert.equal(rec.approver, "alice@company.dev");
    assert.ok(findValidDeployApproval(dir, "prod", rec.commitSha));

    // Now pack succeeds without --force
    const approved = await packDeployBundle(project, "prod");
    assert.equal(approved.status, "packaged");
    const manifestApproved = JSON.parse(
      fs.readFileSync(path.join(approved.bundleDir, "release-manifest.json"), "utf8")
    );
    assert.equal(manifestApproved.forced, false);
    assert.equal(manifestApproved.approval.approver, "alice@company.dev");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#20 policy engine scans whole project, validates CPF/CNPJ/Luhn, honours minCoverage, safe regex & SARIF", () => {
  assert.equal(isValidCpf("52998224725"), true);
  assert.equal(isValidCpf("111.111.111-11"), false);
  assert.equal(isValidCpf("123.456.789-00"), false);
  assert.equal(isValidCnpj("11.222.333/0001-81"), true);
  assert.equal(isValidCnpj("00.000.000/0000-00"), false);
  assert.equal(isValidLuhn("4111 1111 1111 1111"), true);
  assert.equal(isValidLuhn("4111 1111 1111 1112"), false);

  const dir = makeTempProject("aide-policy-scan-");
  try {
    // Imported module with real SSN, plus dataset with valid CPF, plus suppressed line
    fs.writeFileSync(
      path.join(dir, "agents/helper.py"),
      'line1 = "ok"\n# aide-ignore-next-line: no-pii\nignored = "123-45-6789"\nleak = "987-65-4321"\n',
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "datasets/cases.jsonl"),
      '{"id":"c1","cpf":"529.982.247-25","fake":"111.111.111-11"}\n',
      "utf8"
    );
    // Add invalid regex rule and minCoverage rule
    fs.writeFileSync(
      path.join(dir, "aide.yaml"),
      `apiVersion: aide/v1
name: gate-test-agent
version: 1.0.0
network:
  mode: closed
agents:
  - id: primary
    name: Primary Agent
    entry: agents/primary.py
    runtime: python
  - id: secondary
    name: Secondary Agent
    entry: agents/helper.py
    runtime: python
`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "evals/primary.yaml"),
      `apiVersion: aide/v1
id: primary-eval
name: Primary Eval
agent: primary
dataset: datasets/cases.jsonl
assertions:
  - id: a1
    type: exact_field
    field: ok
    value: true
`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "policies/default.yaml"),
      `apiVersion: aide/v1
id: default-policy
name: Default Policy
rules:
  - id: no-pii
    type: pii_guard
    severity: error
  - id: bad-regex
    type: forbidden_pattern
    severity: error
    patterns:
      - "[unclosed("
  - id: cov-50
    type: eval_coverage
    severity: error
    minCoverage: 0.5
  - id: cov-90
    type: eval_coverage
    severity: warning
    minCoverage: 0.9
`,
      "utf8"
    );

    const project = loadAideProject(dir);
    const res = runPolicyChecks(project);
    assert.equal(res.passed, false);

    // Helper SSN leak reported on line 4 (line 3 suppressed!)
    const helperLeak = res.diagnostics.find((d) => d.file === "agents/helper.py" && d.line === 4);
    assert.ok(helperLeak, "Expected SSN leak in agents/helper.py:4");
    assert.equal(
      res.diagnostics.some((d) => d.file === "agents/helper.py" && d.line === 3),
      false,
      "Expected line 3 to be suppressed by aide-ignore-next-line"
    );

    // Dataset valid CPF reported, fake 111.111.111-11 NOT reported
    const dsLeaks = res.diagnostics.filter((d) => d.file === "datasets/cases.jsonl");
    assert.equal(dsLeaks.length, 1);
    assert.match(dsLeaks[0].message, /CPF/);

    // Invalid regex emitted diagnostic instead of throwing
    assert.ok(res.diagnostics.some((d) => d.ruleId === "bad-regex" && d.message.includes("Invalid regex")));

    // minCoverage 0.5 passed (no diagnostic), 0.9 warned
    assert.equal(res.diagnostics.some((d) => d.ruleId === "cov-50"), false);
    assert.equal(res.diagnostics.some((d) => d.ruleId === "cov-90"), true);

    // SARIF 2.1.0 export
    const sarif = policyResultToSarif(res);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results.length, res.diagnostics.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#21 validator catches cross-ref errors with line numbers, load validates, and migrate updates apiVersion", () => {
  const dir = makeTempProject("aide-validate-xref-");
  try {
    fs.writeFileSync(
      path.join(dir, "evals/broken.yaml"),
      `apiVersion: aide/v0
id: broken-eval
name: Broken Eval
agent: typo_agent
dataset: datasets/missing.jsonl
assertions:
  - id: a1
    type: exact_field
    field: ok
    value: true
`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "policies/default.yaml"),
      `apiVersion: aide/v1
id: default-policy
name: Default Policy
rules:
  - id: req-contract
    type: contract_enforcement
    severity: error
    contract: missing-contract
`,
      "utf8"
    );

    const res = validateAideProject(dir);
    assert.equal(res.valid, false);
    const agentErr = res.issues.find((i) => i.schema === "cross-ref" && i.message.includes("typo_agent"));
    assert.ok(agentErr);
    assert.equal(agentErr.line, 4);
    assert.ok(res.issues.some((i) => i.schema === "cross-ref" && i.message.includes("missing.jsonl")));
    assert.ok(res.issues.some((i) => i.schema === "cross-ref" && i.message.includes("missing-contract")));

    // loadAideProject({ validate: true }) throws friendly error
    assert.throws(() => loadAideProject(dir, { validate: true }), /typo_agent/);

    // migrateApiVersion dry-run + real apply
    const dry = migrateApiVersion(dir, { from: "aide/v0", to: "aide/v1", dryRun: true });
    assert.equal(dry.updatedFiles.length, 1);
    assert.equal(dry.updatedFiles[0].file, "evals/broken.yaml");
    assert.match(fs.readFileSync(path.join(dir, "evals/broken.yaml"), "utf8"), /aide\/v0/);

    const applied = migrateApiVersion(dir, { from: "aide/v0", to: "aide/v1" });
    assert.equal(applied.updatedFiles.length, 1);
    assert.match(fs.readFileSync(path.join(dir, "evals/broken.yaml"), "utf8"), /aide\/v1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

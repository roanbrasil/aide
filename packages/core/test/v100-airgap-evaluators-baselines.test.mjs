import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkAgainstEvalBaseline,
  compareEvalRunsSideBySide,
  computePassRateConfidenceInterval,
  createDefaultPluginRegistry,
  evalRunToJUnit,
  evalRunToMarkdown,
  evalRunToSarif,
  loadAideProject,
  packDeployBundle,
  runEvalSuite,
  saveEvalBaseline,
  verifyDeployBundle,
} from "../dist/index.js";

function makeTempProject(prefix = "aide-v100-aeb-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const sub of ["agents", "datasets", "contracts", "evals", "policies", "deploy"]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.writeFileSync(
    path.join(dir, "aide.yaml"),
    `apiVersion: aide/v1
name: airgap-demo
version: 1.0.0
network:
  mode: closed
agents:
  - id: demo
    name: Demo Agent
    entry: agents/demo.py
    runtime: python
`,
    "utf8"
  );
  fs.writeFileSync(path.join(dir, "requirements.txt"), "pydantic==2.9.2\nhttpx>=0.27.0\n", "utf8");
  fs.writeFileSync(path.join(dir, "agents/demo.py"), 'def run(x):\n    return {"status": "ok"}\n', "utf8");
  fs.writeFileSync(
    path.join(dir, "contracts/claim.yaml"),
    `apiVersion: aide/v1
id: claim-output
name: Claim Output Contract
schema:
  type: object
  required: ["decision", "amount"]
  properties:
    decision:
      type: string
    amount:
      type: number
`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "policies/default.yaml"),
    `apiVersion: aide/v1
id: default-policy
name: Default Policy
rules:
  - id: network-closed
    type: network_isolation
    severity: error
`,
    "utf8"
  );
  return dir;
}

test("#22 packDeployBundle creates vendored air-gap bundle, CycloneDX SBOM, strategies & Ed25519 signature verification", async () => {
  const dir = makeTempProject("aide-airgap-");
  try {
    fs.writeFileSync(
      path.join(dir, "deploy/helm.yaml"),
      `apiVersion: aide/v1
id: prod-helm
name: Prod Helm
environment: air-gapped
strategy: helm-chart
gates:
  requirePoliciesPass: true
  requireEvalsPass: false
`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "deploy/tf.yaml"),
      `apiVersion: aide/v1
id: prod-tf
name: Prod TF
environment: vpc
strategy: terraform
gates:
  requirePoliciesPass: true
  requireEvalsPass: false
`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "deploy/bin.yaml"),
      `apiVersion: aide/v1
id: prod-bin
name: Prod Binary
environment: air-gapped
strategy: binary
gates:
  requirePoliciesPass: true
  requireEvalsPass: false
`,
      "utf8"
    );

    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
    const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();

    const project = loadAideProject(dir);
    const helm = await packDeployBundle(project, "prod-helm", { signingKeyPem: privPem });
    assert.equal(helm.status, "packaged");
    assert.ok(fs.existsSync(path.join(helm.bundleDir, "app/aide.yaml")));
    assert.ok(fs.existsSync(path.join(helm.bundleDir, "app/requirements.txt")));
    assert.ok(fs.existsSync(path.join(helm.bundleDir, "chart/Chart.yaml")));
    assert.ok(fs.existsSync(path.join(helm.bundleDir, "chart/values.yaml")));

    const dockerfile = fs.readFileSync(path.join(helm.bundleDir, "Dockerfile"), "utf8");
    assert.match(dockerfile, /USER aide/);
    assert.match(dockerfile, /HEALTHCHECK/);
    assert.match(dockerfile, /--no-index --find-links=\/app\/wheels/);

    const k8s = fs.readFileSync(path.join(helm.bundleDir, "deployment.yaml"), "utf8");
    assert.match(k8s, /runAsNonRoot: true/);
    assert.match(k8s, /livenessProbe:/);
    assert.match(k8s, /readinessProbe:/);
    assert.match(k8s, /readOnlyRootFilesystem: true/);

    const sbom = JSON.parse(fs.readFileSync(path.join(helm.bundleDir, "sbom.cdx.json"), "utf8"));
    assert.equal(sbom.bomFormat, "CycloneDX");
    assert.equal(sbom.specVersion, "1.5");
    assert.equal(sbom.components.length, 2);
    assert.equal(sbom.components[0].purl, "pkg:pypi/pydantic@2.9.2");

    // Verify valid signature
    const ok = verifyDeployBundle(helm.bundleDir, { publicKeyPem: pubPem });
    assert.equal(ok.valid, true);
    assert.equal(ok.signed, true);
    assert.equal(ok.signatureValid, true);

    // Wrong public key fails signature verification
    const wrong = crypto.generateKeyPairSync("ed25519");
    const wrongPub = wrong.publicKey.export({ type: "spki", format: "pem" }).toString();
    const badSig = verifyDeployBundle(helm.bundleDir, { publicKeyPem: wrongPub });
    assert.equal(badSig.valid, false);
    assert.equal(badSig.signatureValid, false);

    // Tampered file detected by checksum verification
    fs.appendFileSync(path.join(helm.bundleDir, "app/aide.yaml"), "\n# tampered\n");
    const tampered = verifyDeployBundle(helm.bundleDir, { publicKeyPem: pubPem });
    assert.equal(tampered.valid, false);
    assert.ok(tampered.mismatchedFiles.includes("app/aide.yaml"));

    // Terraform & binary strategies
    const tf = await packDeployBundle(project, "prod-tf");
    assert.ok(fs.existsSync(path.join(tf.bundleDir, "terraform/main.tf")));
    const bin = await packDeployBundle(project, "prod-bin");
    assert.ok(fs.existsSync(path.join(bin.bundleDir, "run.sh")));
    assert.ok(fs.existsSync(path.join(bin.bundleDir, "install.sh")));
    assert.equal(verifyDeployBundle(bin.bundleDir).valid, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#15 evaluators implement json_contract, value-only contains/regex, scoping, tool_args, trajectory & semantic_similarity", async () => {
  const dir = makeTempProject("aide-evaluators-");
  try {
    const registry = createDefaultPluginRegistry();
    const contains = registry.getEvaluator("contains");
    const regex = registry.getEvaluator("regex");
    const jsonContract = registry.getEvaluator("json_contract");
    const toolArgs = registry.getEvaluator("tool_args");
    const trajectory = registry.getEvaluator("trajectory");
    const sim = registry.getEvaluator("semantic_similarity");

    // Value-only contains: key name "secretKey" must NOT match!
    assert.equal(contains({ id: "c1", type: "contains", value: "secretKey" }, { secretKey: "hello world" }).passed, false);
    assert.equal(contains({ id: "c2", type: "contains", value: "hello" }, { secretKey: "hello world" }).passed, true);

    // Invalid regex does not crash
    const badRe = regex({ id: "r1", type: "regex", value: "[broken(" }, { msg: "abc" });
    assert.equal(badRe.passed, false);
    assert.match(badRe.message, /Invalid regex/);

    // Scoped nested field
    assert.equal(
      contains({ id: "c3", type: "contains", field: "meta.note", value: "approved" }, { meta: { note: "claim approved" } }).passed,
      true
    );

    // json_contract via Ajv
    const contracts = {
      "claim-output": {
        type: "object",
        required: ["decision", "amount"],
        properties: { decision: { type: "string" }, amount: { type: "number" } },
      },
    };
    assert.equal(
      jsonContract({ id: "j1", type: "json_contract", contract: "claim-output" }, { decision: "approve", amount: 120, _contracts: contracts }).passed,
      true
    );
    const badContract = jsonContract(
      { id: "j2", type: "json_contract", contract: "claim-output" },
      { decision: "approve", _contracts: contracts }
    );
    assert.equal(badContract.passed, false);
    assert.match(badContract.message, /amount/);

    // tool_args, trajectory, semantic_similarity
    assert.equal(
      toolArgs(
        { id: "ta1", type: "tool_args", value: "lookup", args: { id: 42 } },
        { _tool_calls: [{ name: "lookup", args: { id: 42, extra: true } }] }
      ).passed,
      true
    );
    assert.equal(
      trajectory(
        { id: "tr1", type: "trajectory", value: ["start", "verify", "done"] },
        { _trajectory: ["start", "log", "verify", "done"] }
      ).passed,
      true
    );
    assert.equal(
      sim(
        { id: "s1", type: "semantic_similarity", field: "answer", minScore: 0.6 },
        { answer: "claim approved for valid policy" },
        { answer: "claim approved valid policy" }
      ).passed,
      true
    );

    // Node-scoped assertion inside runEvalSuite
    fs.writeFileSync(
      path.join(dir, "datasets/eval.jsonl"),
      '{"id":"c1","input":{"x":1},"expected":{"decision":"approve","amount":250}}\n',
      "utf8"
    );
    fs.writeFileSync(
      path.join(dir, "evals/suite.yaml"),
      `apiVersion: aide/v1
id: claim-suite
name: Claim Suite
agent: demo
dataset: datasets/eval.jsonl
assertions:
  - id: contract-ok
    type: json_contract
    contract: claim-output
  - id: missing-node
    type: exact_field
    node: nonexistent_step
    field: ok
    value: true
`,
      "utf8"
    );
    const project = loadAideProject(dir);
    const res = await runEvalSuite(project, "claim-suite", registry, { simulate: true });
    assert.equal(res.cases[0].assertions.find((a) => a.id === "contract-ok").passed, true);
    assert.equal(res.cases[0].assertions.find((a) => a.id === "missing-node").passed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#16 eval baselines, Wilson 95% CI, side-by-side comparison & JUnit/SARIF/Markdown CI reporters", () => {
  const dir = makeTempProject("aide-eval-ci-");
  try {
    const ci = computePassRateConfidenceInterval(9, 10);
    assert.ok(ci.lower > 0.5 && ci.lower < 0.9);
    assert.ok(ci.upper > 0.9 && ci.upper <= 1.0);

    const baseline = {
      simulated: false,
      runId: "eval_base",
      suiteId: "claim-suite",
      suiteName: "Claim Suite",
      agentId: "demo",
      timestamp: new Date().toISOString(),
      total: 2,
      passed: 2,
      failed: 0,
      passRate: 1,
      passThreshold: 0.9,
      status: "passed",
      totalLatencyMs: 200,
      totalCostUsd: 0.01,
      failuresByNode: {},
      cases: [
        { caseId: "c1", passed: true, latencyMs: 100, costUsd: 0.005, input: {}, output: {}, trace: [], assertions: [] },
        { caseId: "c2", passed: true, latencyMs: 100, costUsd: 0.005, input: {}, output: {}, trace: [], assertions: [] },
      ],
    };
    const candidate = {
      ...baseline,
      runId: "eval_cand",
      passed: 1,
      failed: 1,
      passRate: 0.5,
      status: "failed",
      cases: [
        baseline.cases[0],
        {
          ...baseline.cases[1],
          passed: false,
          failedNode: "decide",
          failureReason: "wrong decision",
        },
      ],
    };

    saveEvalBaseline(dir, "claim-suite", baseline);
    const { diff } = checkAgainstEvalBaseline(dir, "claim-suite", candidate);
    assert.equal(diff.passedGate, false);
    assert.deepEqual(diff.regressedCases, ["c2"]);

    const rows = compareEvalRunsSideBySide([baseline, candidate]);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].avgLatencyMs, 100);

    const junit = evalRunToJUnit(candidate, diff);
    assert.match(junit, /<testsuite name="Claim Suite" tests="2" failures="1"/);
    assert.match(junit, /\[REGRESSION\] wrong decision/);

    const sarif = evalRunToSarif(candidate, diff);
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results[0].ruleId, "eval_regression");

    const md = evalRunToMarkdown(candidate, diff);
    assert.match(md, /REGRESSION DETECTED/);
    assert.match(md, /`c2`/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  loadAideProject,
  packDeployBundle,
  recordDeployApproval,
  runEvalSuite,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const EXAMPLE_PROJECT = path.join(REPO_ROOT, "examples", "insurance-claims-agent");
const CLI_BIN = path.join(REPO_ROOT, "packages", "cli", "dist", "index.js");

function copyInsuranceExample(prefix = "aide-empty-eval-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.cpSync(EXAMPLE_PROJECT, dir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== ".aide" && base !== "bundles" && base !== "__pycache__";
    },
  });
  return dir;
}

test("#315 original one-case claims-edge suite still passes via runner and CLI", async () => {
  const dir = copyInsuranceExample("aide-315-valid-");
  try {
    const project = loadAideProject(dir);
    const res = await runEvalSuite(project, "claims-edge");
    assert.equal(res.status, "passed");
    assert.equal(res.total, 1);
    assert.equal(res.passed, 1);
    assert.equal(res.passRate, 1);

    const cli = spawnSync(process.execPath, [CLI_BIN, "eval", "run", "--suite", "claims-edge", "--project", dir], {
      encoding: "utf8",
    });
    assert.equal(cli.status, 0, `Expected exit 0, got ${cli.status}: ${cli.stderr}`);
    assert.match(cli.stdout, /1\/1 passed \(100%/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#315 rejects empty and whitespace-only datasets with suite ID and dataset path, even with zero threshold", async () => {
  const dir = copyInsuranceExample("aide-315-empty-");
  try {
    const suitePath = path.join(dir, "evals", "claims-edge.yaml");
    const datasetRel = "evals/datasets/claims-edge.jsonl";
    const datasetAbs = path.join(dir, datasetRel);

    // Lower threshold to 0 to verify empty datasets still fail closed
    const suiteYaml = fs.readFileSync(suitePath, "utf8").replace(/passThreshold:\s*\S+/, "passThreshold: 0");
    fs.writeFileSync(suitePath, suiteYaml, "utf8");

    for (const [label, contents] of [
      ["empty", ""],
      ["whitespace-only", "   \n\t \r\n   "],
    ]) {
      fs.writeFileSync(datasetAbs, contents, "utf8");
      const project = loadAideProject(dir);

      await assert.rejects(
        () => runEvalSuite(project, "claims-edge"),
        (err) => {
          assert.ok(err instanceof Error, `Expected Error for ${label} dataset`);
          assert.match(err.message, /claims-edge/, `Error should mention suite ID for ${label} dataset`);
          assert.match(err.message, /evals\/datasets\/claims-edge\.jsonl/, `Error should mention dataset path for ${label} dataset`);
          return true;
        }
      );

      const cli = spawnSync(process.execPath, [CLI_BIN, "eval", "run", "--suite", "claims-edge", "--project", dir], {
        encoding: "utf8",
      });
      assert.notEqual(cli.status, 0, `Expected nonzero CLI exit code for ${label} dataset`);
      assert.match(cli.stderr, /claims-edge/);
      assert.match(cli.stderr, /evals\/datasets\/claims-edge\.jsonl/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("#315 deploy pack blocks release when eval datasets are empty or whitespace-only even with zero threshold and human approval", async () => {
  const dir = copyInsuranceExample("aide-315-deploy-");
  try {
    // Empty one dataset and make the other whitespace-only
    fs.writeFileSync(path.join(dir, "evals", "datasets", "claims.jsonl"), "", "utf8");
    fs.writeFileSync(path.join(dir, "evals", "datasets", "claims-edge.jsonl"), " \n\t\n ", "utf8");

    // Set zero thresholds on both suites and on deploy target
    for (const f of ["claims.yaml", "claims-edge.yaml"]) {
      const p = path.join(dir, "evals", f);
      const text = fs.readFileSync(p, "utf8").replace(/passThreshold:\s*\S+/, "passThreshold: 0");
      fs.writeFileSync(p, text, "utf8");
    }
    const targetPath = path.join(dir, "deploy", "client-vpc.yaml");
    const targetYaml = fs.readFileSync(targetPath, "utf8").replace(/minEvalPassRate:\s*\S+/, "minEvalPassRate: 0");
    fs.writeFileSync(targetPath, targetYaml, "utf8");

    const project = loadAideProject(dir);
    // Satisfy human approval so ONLY the eval gates could block packaging
    recordDeployApproval(project, "client-vpc", "qa@aide.dev", "approved for empty-dataset test");

    const packRes = await packDeployBundle(project, "client-vpc");
    assert.equal(packRes.status, "blocked_by_gates");

    const evalGates = packRes.gates.filter((g) => g.name.startsWith("evals"));
    assert.equal(evalGates.length, 2);
    for (const gate of evalGates) {
      assert.equal(gate.passed, false, `Expected gate ${gate.name} to fail`);
    }
    const claimsGate = evalGates.find((g) => g.name === "evals:claims");
    const edgeGate = evalGates.find((g) => g.name === "evals:claims-edge");
    assert.ok(claimsGate);
    assert.ok(edgeGate);
    assert.match(claimsGate.detail, /claims/);
    assert.match(claimsGate.detail, /evals\/datasets\/claims\.jsonl/);
    assert.match(edgeGate.detail, /claims-edge/);
    assert.match(edgeGate.detail, /evals\/datasets\/claims-edge\.jsonl/);

    // Verify CLI deploy pack also exits nonzero and reports blocked eval gates
    const cli = spawnSync(process.execPath, [CLI_BIN, "deploy", "pack", "--target", "client-vpc", "--project", dir], {
      encoding: "utf8",
    });
    assert.notEqual(cli.status, 0, "Expected nonzero CLI exit code from deploy pack");
    assert.match(cli.stdout, /BLOCKED_BY_GATES/);
    assert.match(cli.stdout, /\[BLOCKED\] evals:claims:/);
    assert.match(cli.stdout, /\[BLOCKED\] evals:claims-edge:/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

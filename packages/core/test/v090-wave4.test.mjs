import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  exportAirgapBundle,
  importAirgapBundle,
  registerFederatedRepo,
  listFederatedRepos,
  searchFederatedWorkspaces,
  runRegressionWatchdog,
} from "../dist/index.js";

test("v0.9.0 Wave 4 (#264): Air-Gap Bundle Export/Import, Multi-Repo Federation & Regression Watchdog", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-v090-w4-"));
  try {
    const srcProj = path.join(tmp, "proj-a");
    const dstProj = path.join(tmp, "proj-airgap");
    const repoB = path.join(tmp, "proj-b");
    fs.mkdirSync(path.join(srcProj, ".aide", "rules"), { recursive: true });
    fs.mkdirSync(dstProj, { recursive: true });
    fs.mkdirSync(repoB, { recursive: true });

    fs.writeFileSync(path.join(srcProj, "aide.yaml"), "apiVersion: aide/v1\nkind: Project\nname: demo\n", "utf8");
    fs.writeFileSync(path.join(srcProj, ".aide", "rules", "safety.md"), "# Always redact PII\n", "utf8");
    fs.writeFileSync(path.join(repoB, "agent.py"), "def handle_claim():\n    return 'federated_token_match'\n", "utf8");

    // 1. Air-Gap Bundle export + SHA-256 verified import
    const bundlePath = path.join(tmp, "offline.aide-bundle.json");
    const bundle = exportAirgapBundle(srcProj, bundlePath);
    assert.equal(bundle.fileCount, 2);

    const imp = importAirgapBundle(bundlePath, dstProj);
    assert.equal(imp.verified, true);
    assert.equal(imp.imported, 2);
    assert.equal(fs.readFileSync(path.join(dstProj, ".aide", "rules", "safety.md"), "utf8"), "# Always redact PII\n");

    // Tampered bundle must fail SHA-256 verification
    const tampered = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
    tampered.files[0].data = Buffer.from("CORRUPTED").toString("base64");
    const badPath = path.join(tmp, "tampered.json");
    fs.writeFileSync(badPath, JSON.stringify(tampered), "utf8");
    const badImp = importAirgapBundle(badPath, path.join(tmp, "dst-bad"));
    assert.equal(badImp.verified, false);
    assert.ok(badImp.errors.some((e) => e.includes("SHA-256 mismatch")));

    // 2. Multi-Repo Workspace Federation & cross-repo search
    registerFederatedRepo(srcProj, srcProj, "proj-a");
    registerFederatedRepo(srcProj, repoB, "proj-b");
    assert.equal(listFederatedRepos(srcProj).length, 2);
    const hits = searchFederatedWorkspaces(srcProj, "federated_token_match");
    assert.equal(hits.length, 1);
    assert.equal(hits[0].repoName, "proj-b");
    assert.equal(hits[0].relPath, "agent.py");

    // 3. Automated Drift & Regression Watchdog
    fs.writeFileSync(path.join(repoB, ".env.example"), "API_KEY=\n", "utf8");
    const dog = runRegressionWatchdog(repoB);
    assert.equal(dog.healthy, false);
    assert.ok(dog.alerts.some((a) => a.source === "env_drift"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

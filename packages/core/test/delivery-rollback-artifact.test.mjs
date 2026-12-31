import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAideProject,
  recordDeployApproval,
  packDeployBundle,
  deliverToTest,
  promoteTestToProduction,
  rollbackDeliveryEnvironment,
  getDeliveryPipelineStatus,
  hashBundleDir,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLE_PROJECT = path.resolve(__dirname, "../../../examples/insurance-claims-agent");

function setupTempProject(prefix) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.cpSync(EXAMPLE_PROJECT, tmpDir, { recursive: true });
  return tmpDir;
}

function setProjectVersion(projectDir, version) {
  const manifestPath = path.join(projectDir, "aide.yaml");
  const content = fs.readFileSync(manifestPath, "utf8");
  fs.writeFileSync(manifestPath, content.replace(/^version:\s*.+$/m, `version: ${version}`), "utf8");
}

test("#323 keeps each delivered release in its own directory so rollback restores the v1 code", async () => {
  const tmpDir = setupTempProject("aide-issue-323-rollback-");
  try {
    const agentFile = path.join(tmpDir, "agents", "claims_agent.py");
    const originalAgent = fs.readFileSync(agentFile, "utf8");

    // Deliver and promote v0.1.0 with V1 marker in agent code
    setProjectVersion(tmpDir, "0.1.0");
    fs.writeFileSync(agentFile, `${originalAgent}\n# RELEASE_CODE_MARKER = "V1_AGENT_CODE"\n`, "utf8");
    const projectV1 = loadAideProject(tmpDir);
    recordDeployApproval(projectV1, "client-vpc", "release-reviewer");

    const testV1 = await deliverToTest(projectV1, { actor: "alice" });
    assert.equal(testV1.ok, true, testV1.reason);
    assert.ok(testV1.artifact);

    const prodV1 = promoteTestToProduction(tmpDir, "bob-release-mgr");
    assert.equal(prodV1.ok, true, prodV1.reason);
    assert.equal(prodV1.artifact?.artifactId, testV1.artifact.artifactId);

    // Deliver and promote v0.2.0 with V2 marker in agent code
    setProjectVersion(tmpDir, "0.2.0");
    fs.writeFileSync(agentFile, `${originalAgent}\n# RELEASE_CODE_MARKER = "V2_AGENT_CODE"\n`, "utf8");
    const projectV2 = loadAideProject(tmpDir);
    recordDeployApproval(projectV2, "client-vpc", "release-reviewer");

    const testV2 = await deliverToTest(projectV2, { actor: "alice" });
    assert.equal(testV2.ok, true, testV2.reason);
    assert.ok(testV2.artifact);
    assert.notEqual(testV2.artifact.bundleDir, testV1.artifact.bundleDir, "Each delivery must have its own directory");

    const prodV2 = promoteTestToProduction(tmpDir, "bob-release-mgr");
    assert.equal(prodV2.ok, true, prodV2.reason);
    assert.equal(prodV2.artifact?.version, "0.2.0");

    // A standalone packDeployBundle must never delete bundles that are current or previous in any environment
    setProjectVersion(tmpDir, "0.3.0");
    fs.writeFileSync(agentFile, `${originalAgent}\n# RELEASE_CODE_MARKER = "V3_AGENT_CODE"\n`, "utf8");
    const projectV3 = loadAideProject(tmpDir);
    recordDeployApproval(projectV3, "client-vpc", "release-reviewer");
    const packedV3 = await packDeployBundle(projectV3, "client-vpc");
    assert.equal(packedV3.status, "packaged");

    const absV1Dir = path.resolve(tmpDir, testV1.artifact.bundleDir);
    const absV2Dir = path.resolve(tmpDir, testV2.artifact.bundleDir);
    assert.ok(fs.existsSync(absV1Dir), "v0.1.0 bundle directory must still exist after later packages");
    assert.ok(fs.existsSync(absV2Dir), "v0.2.0 bundle directory must still exist after later packages");
    assert.notEqual(packedV3.bundleDir, absV1Dir);
    assert.notEqual(packedV3.bundleDir, absV2Dir);

    // Roll back production -> restored directory must actually contain v0.1.0 agent code
    const rolled = rollbackDeliveryEnvironment(tmpDir, "production", "bob-release-mgr");
    assert.equal(rolled.ok, true, rolled.reason);
    assert.equal(rolled.restoredArtifact?.artifactId, prodV1.artifact?.artifactId);
    assert.equal(rolled.restoredArtifact?.bundleDir, prodV1.artifact?.bundleDir);

    const restoredAgentCode = fs.readFileSync(
      path.resolve(tmpDir, rolled.restoredArtifact.bundleDir, "app", "agents", "claims_agent.py"),
      "utf8"
    );
    assert.match(restoredAgentCode, /V1_AGENT_CODE/);
    assert.doesNotMatch(restoredAgentCode, /V2_AGENT_CODE/);
    assert.doesNotMatch(restoredAgentCode, /V3_AGENT_CODE/);

    const restoredManifest = fs.readFileSync(
      path.resolve(tmpDir, rolled.restoredArtifact.bundleDir, "app", "aide.yaml"),
      "utf8"
    );
    assert.match(restoredManifest, /^version:\s*0\.1\.0$/m);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("#323 hashBundleDir covers app/ recursively and promotion/rollback fail without changing state on tampered or missing bundles", async () => {
  const tmpDir = setupTempProject("aide-issue-323-integrity-");
  try {
    const project = loadAideProject(tmpDir);
    recordDeployApproval(project, "client-vpc", "release-reviewer");

    // Deliver v1 and promote to production
    const test1 = await deliverToTest(project, { actor: "alice" });
    assert.equal(test1.ok, true, test1.reason);
    const prod1 = promoteTestToProduction(tmpDir, "bob-release-mgr");
    assert.equal(prod1.ok, true, prod1.reason);

    // Deliver v2 to test (not promoted yet)
    setProjectVersion(tmpDir, "0.2.0");
    const projectV2 = loadAideProject(tmpDir);
    recordDeployApproval(projectV2, "client-vpc", "release-reviewer");
    const test2 = await deliverToTest(projectV2, { actor: "alice" });
    assert.equal(test2.ok, true, test2.reason);

    const v2Dir = path.resolve(tmpDir, test2.artifact.bundleDir);
    const v2AgentPath = path.join(v2Dir, "app", "agents", "claims_agent.py");
    const originalV2Hash = hashBundleDir(v2Dir);
    assert.equal(originalV2Hash, test2.artifact.sha256);

    // 1. Tamper with a nested file inside app/ -> hash must change and promotion must fail without mutating state
    const stateBeforeTamperPromote = JSON.stringify(getDeliveryPipelineStatus(tmpDir));
    const originalV2Agent = fs.readFileSync(v2AgentPath, "utf8");
    fs.writeFileSync(v2AgentPath, `${originalV2Agent}\n# tampered\n`, "utf8");
    assert.notEqual(hashBundleDir(v2Dir), originalV2Hash, "hashBundleDir must cover app/ recursively");

    const tamperedPromote = promoteTestToProduction(tmpDir, "bob-release-mgr");
    assert.equal(tamperedPromote.ok, false);
    assert.match(tamperedPromote.reason ?? "", /integrity check failed/i);
    assert.equal(
      JSON.stringify(getDeliveryPipelineStatus(tmpDir)),
      stateBeforeTamperPromote,
      "Failed promotion on tampered bundle must not change delivery state"
    );

    // Restore v2 agent file and promote cleanly so production now has previous=v1, current=v2
    fs.writeFileSync(v2AgentPath, originalV2Agent, "utf8");
    const prod2 = promoteTestToProduction(tmpDir, "bob-release-mgr");
    assert.equal(prod2.ok, true, prod2.reason);

    // 2. Delete test bundle -> re-promoting must fail and change no state
    const stateBeforeDeletePromote = JSON.stringify(getDeliveryPipelineStatus(tmpDir));
    fs.rmSync(v2Dir, { recursive: true, force: true });
    const missingPromote = promoteTestToProduction(tmpDir, "bob-release-mgr");
    assert.equal(missingPromote.ok, false);
    assert.match(missingPromote.reason ?? "", /missing/i);
    assert.equal(
      JSON.stringify(getDeliveryPipelineStatus(tmpDir)),
      stateBeforeDeletePromote,
      "Failed promotion on missing bundle must not change delivery state"
    );

    // 3. Tamper with nested file in production's previous (v1) bundle -> rollback must fail and change no state
    const v1Dir = path.resolve(tmpDir, prod1.artifact.bundleDir);
    const v1AgentPath = path.join(v1Dir, "app", "agents", "claims_agent.py");
    const originalV1Agent = fs.readFileSync(v1AgentPath, "utf8");
    const stateBeforeTamperRollback = JSON.stringify(getDeliveryPipelineStatus(tmpDir));

    fs.writeFileSync(v1AgentPath, `${originalV1Agent}\n# tampered v1\n`, "utf8");
    const tamperedRollback = rollbackDeliveryEnvironment(tmpDir, "production", "bob-release-mgr");
    assert.equal(tamperedRollback.ok, false);
    assert.match(tamperedRollback.reason ?? "", /integrity check failed/i);
    assert.equal(
      JSON.stringify(getDeliveryPipelineStatus(tmpDir)),
      stateBeforeTamperRollback,
      "Failed rollback on tampered bundle must not change delivery state"
    );

    // 4. Delete production's previous (v1) bundle -> rollback must fail and change no state
    fs.rmSync(v1Dir, { recursive: true, force: true });
    const missingRollback = rollbackDeliveryEnvironment(tmpDir, "production", "bob-release-mgr");
    assert.equal(missingRollback.ok, false);
    assert.match(missingRollback.reason ?? "", /missing/i);
    assert.equal(
      JSON.stringify(getDeliveryPipelineStatus(tmpDir)),
      stateBeforeTamperRollback,
      "Failed rollback on missing bundle must not change delivery state"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  saveEnvironmentTarget,
  setActiveEnvironment,
  probeEnvironmentTarget,
  evaluateProjectOpsScorecard,
  logExperimentRun,
  compareExperimentRuns,
  profileCsvDataset,
  createHarnessSession,
  checkOrRequestHarnessPermission,
  grantHarnessPermission,
  saveHarnessCheckpoint,
  resumeHarnessFromCheckpoint,
  probeLanguageServers,
  saveCustomTemplate,
  listCustomTemplates,
  instantiateCustomTemplate,
} from "../dist/index.js";

test("v1.0.0 (#58): Environments Runner validates closed-network isolation, checks env vars & probes real HTTP health", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-envs-"));
  const server = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"status":"ok"}');
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();

  try {
    // Reject embedded credentials in URL
    assert.throws(
      () =>
        saveEnvironmentTarget(tmp, {
          id: "bad",
          name: "Bad",
          kind: "cloud",
          baseUrl: "https://user:pass@api.example.com",
          networkMode: "open",
        }),
      /credentials/
    );

    // Local loopback target passes real HTTP probe
    saveEnvironmentTarget(tmp, {
      id: "staging-local",
      name: "Local Staging",
      kind: "local",
      baseUrl: `http://127.0.0.1:${port}`,
      healthPath: "/healthz",
      networkMode: "closed",
      requiredEnvVars: ["AIDE_TEST_KEY"],
    });
    setActiveEnvironment(tmp, "staging-local");

    const missingVar = await probeEnvironmentTarget(tmp, "staging-local", {});
    assert.equal(missingVar.reachable, true);
    assert.equal(missingVar.statusCode, 200);
    assert.deepEqual(missingVar.missingEnvVars, ["AIDE_TEST_KEY"]);

    const okProbe = await probeEnvironmentTarget(tmp, "staging-local", { AIDE_TEST_KEY: "present" });
    assert.equal(okProbe.reachable, true);
    assert.deepEqual(okProbe.missingEnvVars, []);

    // Non-loopback target blocked in closed network mode
    saveEnvironmentTarget(tmp, {
      id: "cloud-closed",
      name: "Cloud Closed",
      kind: "cloud",
      baseUrl: "https://api.example.com",
      networkMode: "closed",
    });
    const blocked = await probeEnvironmentTarget(tmp, "cloud-closed", {});
    assert.equal(blocked.policyAllowed, false);
    assert.equal(blocked.reachable, false);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("v1.0.0 (#57/#47/#37/#46/#50): Ops Scorecard, ML Experiments & CSV Profiler, Resumable Sessions, LSP Probe & Custom Templates", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-mlops-sess-"));
  try {
    // 1. ML Experiment Tracking & CSV Profiler (#47)
    const csvPath = path.join(tmp, "data.csv");
    fs.writeFileSync(csvPath, "age,score,label\n20,0.8,yes\n30,0.4,no\n40,,yes\n", "utf8");
    const profile = profileCsvDataset({ csvPath });
    assert.equal(profile.rowCount, 3);
    assert.equal(profile.columns[0].inferredType, "numeric");
    assert.equal(profile.columns[0].mean, 30);
    assert.equal(profile.columns[1].missingCount, 1);
    assert.equal(profile.columns[2].inferredType, "categorical");

    logExperimentRun(tmp, { name: "baseline", algorithm: "knn-3", metrics: { accuracy: 0.81 }, datasetPath: csvPath });
    logExperimentRun(tmp, { name: "tuned", algorithm: "centroid", metrics: { accuracy: 0.92 }, datasetPath: csvPath });
    const cmp = compareExperimentRuns(tmp, "accuracy", "max");
    assert.equal(cmp.best?.name, "tuned");
    assert.equal(cmp.ranked.length, 2);
    assert.ok(cmp.best?.datasetSha256?.length === 64);

    // 2. MLOps / LLMOps / AIOps Scorecard (#57)
    fs.mkdirSync(path.join(tmp, "evals"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "evals", "smoke.yaml"), "id: smoke\n", "utf8");
    const scorecard = evaluateProjectOpsScorecard(tmp);
    assert.equal(scorecard.pillars.length, 3);
    assert.ok(scorecard.overallScorePct > 0);
    const mlPillar = scorecard.pillars.find((p) => p.pillar === "mlops");
    assert.ok(mlPillar.checks.find((c) => c.id === "ml-tracking")?.present);

    // 3. Resumable Harness Sessions, Permissions & Checkpoints (#37)
    const s = createHarnessSession(tmp, { goal: "Refactor API", permissions: ["fs:read"] });
    const reqWrite = checkOrRequestHarnessPermission(tmp, s.sessionId, "fs:write", "Apply patch");
    assert.equal(reqWrite.allowed, false);
    assert.equal(reqWrite.session.status, "awaiting_approval");

    const granted = grantHarnessPermission(tmp, s.sessionId, "fs:write");
    assert.equal(granted.status, "active");
    assert.ok(granted.grantedPermissions.includes("fs:write"));

    const { checkpoint: cp1 } = saveHarnessCheckpoint(tmp, s.sessionId, "step-1", { stage: "analyzed", files: 2 });
    saveHarnessCheckpoint(tmp, s.sessionId, "step-2", { stage: "failed", files: 99 });
    const resumed = resumeHarnessFromCheckpoint(tmp, s.sessionId, cp1.checkpointId);
    assert.equal(resumed.currentState.stage, "analyzed");
    assert.equal(resumed.currentState.files, 2);

    // 4. Language Server Probe (#46)
    const lsps = probeLanguageServers();
    assert.ok(lsps.length >= 5);
    assert.ok(lsps.some((l) => l.id === "rust-analyzer"));
    assert.ok(lsps.some((l) => l.id === "pyright"));

    // 5. Custom Project Templates (#50)
    saveCustomTemplate(tmp, {
      id: "fastapi-min",
      name: "Minimal FastAPI",
      description: "Starter FastAPI service",
      files: {
        "README.md": "# {{projectName}}\n",
        "app.py": "print('{{projectName}}')\n",
      },
    });
    assert.equal(listCustomTemplates(tmp).length, 1);

    const outDir = path.join(tmp, "generated-svc");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "README.md"), "# Existing\n", "utf8");
    const inst = instantiateCustomTemplate(tmp, "fastapi-min", outDir, { projectName: "OrdersAPI" });
    assert.deepEqual(inst.filesSkipped, ["README.md"]);
    assert.deepEqual(inst.filesWritten, ["app.py"]);
    assert.equal(fs.readFileSync(path.join(outDir, "README.md"), "utf8"), "# Existing\n");
    assert.equal(fs.readFileSync(path.join(outDir, "app.py"), "utf8"), "print('OrdersAPI')\n");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

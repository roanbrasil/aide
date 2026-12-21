import "./isolated-home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadAideProject,
  EDGE_TARGET_PRESETS,
  buildEdgeDeploymentPackage,
  sanitizeSupportText,
  generateDiagnosticsBundle,
  startHeadlessServer,
  listHeadlessJobs,
  defaultSecretStore,
} from "../dist/index.js";

function cloneSampleProject() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-edge-diag-headless-"));
  const src = path.resolve(process.cwd(), "../../examples/insurance-claims-agent");
  fs.cpSync(src, tmp, { recursive: true });
  return tmp;
}

test("Edge Deployment Target Packaging validates RAM budget and emits Dockerfile + SHA-256 manifest", () => {
  const dir = cloneSampleProject();
  try {
    const project = loadAideProject(dir);
    assert.ok(EDGE_TARGET_PRESETS.length >= 6);

    const okPkg = buildEdgeDeploymentPackage(project, "jetson-orin", { modelOverride: "qwen3:4b" });
    assert.equal(okPkg.fitsMemoryBudget, true);
    assert.equal(okPkg.warnings.length, 0);
    assert.ok(fs.existsSync(okPkg.manifestPath));
    assert.ok(fs.existsSync(okPkg.dockerfilePath));
    assert.match(okPkg.bundleSha256, /^[a-f0-9]{64}$/);

    const overPkg = buildEdgeDeploymentPackage(project, "raspberry-pi-5", { modelOverride: "llama3:70b" });
    assert.equal(overPkg.fitsMemoryBudget, false);
    assert.ok(overPkg.warnings.some((w) => w.includes("exceeds")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Diagnostics Bundle redacts home paths, SecretStore secrets, API keys, emails, and SSNs", () => {
  const dir = cloneSampleProject();
  const secretKey = `diag_test_${Date.now()}`;
  const secretVal = "SUPER_SECRET_TOKEN_987654321";
  defaultSecretStore.setSecret(secretKey, secretVal);
  try {
    const project = loadAideProject(dir);
    const home = os.homedir();
    const raw = `Home=${home}/work Secret=${secretVal} Key=sk-abcdefgh1234567890 Email=alice@example.com SSN=123-45-6789`;
    const san = sanitizeSupportText(raw);
    assert.ok(!san.text.includes(home));
    assert.ok(!san.text.includes(secretVal));
    assert.ok(!san.text.includes("sk-abcdefgh1234567890"));
    assert.ok(!san.text.includes("alice@example.com"));
    assert.ok(!san.text.includes("123-45-6789"));
    assert.ok(san.redactions >= 5);

    const res = generateDiagnosticsBundle(project, {
      userDescription: raw,
      extraLogs: `Error in ${home}/logs`,
    });
    assert.ok(fs.existsSync(res.jsonPath));
    assert.ok(fs.existsSync(res.issueReportPath));
    assert.ok(res.bundle.redactionsApplied >= 6);
    const md = fs.readFileSync(res.issueReportPath, "utf8");
    assert.ok(!md.includes(secretVal));
    assert.ok(md.includes("[REDACTED:SECRET]"));
  } finally {
    defaultSecretStore.deleteSecret(secretKey);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Production Headless Server serves /healthz, /readyz, Prometheus /metrics, auth, and persistent /v1/jobs", async () => {
  const dir = cloneSampleProject();
  const apiKey = "aide-headless-test-key";
  const project = loadAideProject(dir);
  const srv = await startHeadlessServer(project, { port: 0, apiKey });
  try {
    const h = await fetch(`${srv.url}/healthz`);
    assert.equal(h.status, 200);
    assert.equal((await h.json()).status, "ok");

    const r = await fetch(`${srv.url}/readyz`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ready, true);

    const unauth = await fetch(`${srv.url}/v1/jobs`);
    assert.equal(unauth.status, 401);

    const submit = await fetch(`${srv.url}/v1/jobs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        kind: "agent",
        targetId: project.manifest.agents[0].id,
        input: { message: "Customer asks about invoice status" },
      }),
    });
    assert.equal(submit.status, 202);
    const created = await submit.json();
    assert.ok(created.id.startsWith("job_"));

    let finalJob = created;
    for (let i = 0; i < 40; i++) {
      const poll = await fetch(`${srv.url}/v1/jobs/${encodeURIComponent(created.id)}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      assert.equal(poll.status, 200);
      finalJob = await poll.json();
      if (finalJob.status === "completed" || finalJob.status === "failed") break;
      await new Promise((res) => setTimeout(res, 50));
    }
    assert.equal(finalJob.status, "completed");

    const metricsRes = await fetch(`${srv.url}/metrics`);
    assert.equal(metricsRes.status, 200);
    const metricsText = await metricsRes.text();
    assert.ok(metricsText.includes("aide_jobs_submitted_total 1"));
    assert.ok(metricsText.includes("aide_jobs_completed_total 1"));

    const persisted = listHeadlessJobs(dir);
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].id, created.id);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

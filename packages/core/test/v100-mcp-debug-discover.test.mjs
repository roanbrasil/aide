import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MCP_SPEC_VERSION,
  buildAideMcpServerManifest,
  validateMcpManifest2026,
  handleAideMcpJsonRpc,
  pinStepOutput,
  listPinnedSteps,
  clearPinnedStep,
  replayStepsWithPins,
  probeCloudflared,
  buildCloudflareTunnelSpec,
  exportGovernanceSyncPayload,
  importGovernanceAttestation,
  scanClientSystemDiscovery,
} from "../dist/index.js";

test("v1.0.0 (#39/#29/#38/#42/#55/#28): MCP 2026-07-28 Server, Debug Pins Replay, Cloudflare Tunnel, Governance Sync & Discovery Scanner", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-mcp-disc-"));
  try {
    // 1. MCP 2026-07-28 Spec Validation & Live JSON-RPC Dispatch (#39, #29)
    const manifest = buildAideMcpServerManifest();
    assert.equal(manifest.protocolVersion, MCP_SPEC_VERSION);
    assert.equal(validateMcpManifest2026(manifest).valid, true);

    const initRes = handleAideMcpJsonRpc(tmp, { id: 1, method: "initialize" });
    assert.equal(initRes.result.protocolVersion, "2026-07-28");
    const listRes = handleAideMcpJsonRpc(tmp, { id: 2, method: "tools/list" });
    assert.ok(listRes.result.tools.some((t) => t.name === "aide_owasp_scan"));
    const callRes = handleAideMcpJsonRpc(tmp, { id: 3, method: "tools/call", params: { name: "aide_owasp_scan", arguments: {} } });
    assert.equal(callRes.result.passed, true);

    // 2. Debug Data Pinning & Replay From Any Step (#38)
    pinStepOutput(tmp, "fetch_policy", { policyActive: true, limit: 10000 }, "pinned for fast replay");
    assert.ok("fetch_policy" in listPinnedSteps(tmp));
    let upstreamCalled = false;
    const replay = await replayStepsWithPins(
      tmp,
      [
        {
          id: "fetch_policy",
          run: () => {
            upstreamCalled = true;
            return { policyActive: false };
          },
        },
        {
          id: "decide",
          run: (st) => ({ approved: Boolean(st.fetch_policy.policyActive) }),
        },
      ],
      { fromStepId: "decide" }
    );
    assert.equal(upstreamCalled, false);
    assert.equal(replay.trace[0].source, "pinned");
    assert.equal(replay.trace[1].source, "executed");
    assert.equal(replay.state.decide.approved, true);
    assert.equal(clearPinnedStep(tmp, "fetch_policy"), true);

    // 3. Cloudflare Tunnel Probe & Spec (#42)
    assert.equal(typeof probeCloudflared().installed, "boolean");
    const tun = buildCloudflareTunnelSpec(4310);
    assert.equal(tun.command, "cloudflared");
    assert.equal(tun.requiresSessionToken, true);

    // 4. Two-Way External AI Governance Connector (#55)
    const syncPayload = exportGovernanceSyncPayload(tmp, "EU-AI-ACT");
    assert.equal(syncPayload.framework, "EU-AI-ACT");
    const attFile = importGovernanceAttestation(tmp, {
      attestationId: "att_2026_01",
      platform: "ServiceNow-GRC",
      framework: "EU-AI-ACT",
      status: "approved",
      reviewer: "CISO",
      issuedAt: new Date().toISOString(),
      evidenceSha256: syncPayload.evidenceSha256,
    });
    assert.ok(fs.existsSync(attFile));

    // 5. Client System Discovery Scanner (#28)
    fs.writeFileSync(path.join(tmp, "api.py"), '@app.get("/health")\n@app.post("/claims")\ndef ok(): pass\n', "utf8");
    fs.writeFileSync(path.join(tmp, "schema.sql"), "CREATE TABLE IF NOT EXISTS claims (id INT);\n", "utf8");
    const disc = scanClientSystemDiscovery(tmp);
    assert.equal(disc.httpEndpoints.length, 2);
    assert.equal(disc.sqlTables.length, 1);
    assert.equal(disc.sqlTables[0].table, "claims");
    assert.ok(fs.existsSync(disc.outputFile));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

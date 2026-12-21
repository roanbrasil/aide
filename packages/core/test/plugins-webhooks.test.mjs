import "./isolated-home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  PluginRegistry,
  scaffoldPlugin,
  discoverPlugins,
  discoverAndLoadPlugins,
  installPluginFromDir,
  registerOutboundWebhook,
  registerInboundWebhook,
  dispatchOutboundWebhooks,
  handleInboundWebhook,
  signWebhookPayload,
  verifyWebhookSignature,
  listWebhookDeliveries,
} from "../dist/index.js";

function makeTempProject() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-plugwh-test-"));
  const project = {
    rootDir,
    manifest: {
      name: "plugwh-test",
      version: "0.7.0",
      network: { mode: "closed", allowedEndpoints: [] }, // loopback allowed
      models: [],
      agents: [],
      tools: [],
      connectors: [],
      plugins: [],
    },
    discovery: [],
    contracts: [],
    evals: [],
    policies: [],
    flows: [],
    hooks: [],
    deployTargets: [],
    graphs: [],
  };
  return { project, cleanup: () => fs.rmSync(rootDir, { recursive: true, force: true }) };
}

test("Plugin SDK scaffolds, discovers, dynamically loads, and activates a custom tool plugin", async () => {
  const { project, cleanup } = makeTempProject();
  const extDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-ext-plugin-"));
  try {
    const created = scaffoldPlugin(project.rootDir, {
      id: "acme-ticket-helper",
      name: "Acme Ticket Helper",
      template: "tool",
      description: "Looks up Acme internal tickets",
    });
    assert.equal(created.files.length, 3);
    assert.equal(discoverPlugins(project.rootDir, false).length, 1);

    const registry = new PluginRegistry();
    const loaded = await discoverAndLoadPlugins(project.rootDir, registry, { includeUserGlobal: false });
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].activated, true);

    const tool = registry.getAssistantTool("acme-ticket-helper_tool");
    assert.ok(tool, "Expected dynamically loaded plugin tool to be registered in PluginRegistry");
    const out = await tool.execute(project, { input: "TKT-42" });
    assert.equal(out.ok, true);
    assert.equal(out.echo, "TKT-42");

    // Test installing an external plugin folder
    scaffoldPlugin(extDir, { id: "external-ui-ext", template: "ui" });
    const installed = installPluginFromDir(project.rootDir, path.join(extDir, "plugins", "external-ui-ext"));
    assert.equal(installed.manifest.id, "external-ui-ext");
    assert.equal(discoverPlugins(project.rootDir, false).length, 2);
  } finally {
    cleanup();
    fs.rmSync(extDir, { recursive: true, force: true });
  }
});

test("Webhooks engine delivers HMAC-SHA256 signed outbound webhooks with retries and verifies inbound webhooks", async () => {
  let attemptCount = 0;
  let receivedBody = "";
  let receivedSig = "";
  const srv = http.createServer((req, res) => {
    attemptCount += 1;
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      receivedBody = body;
      receivedSig = String(req.headers["x-aide-signature-256"] || "");
      if (attemptCount === 1) {
        res.writeHead(500);
        res.end("transient error");
      } else {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ received: true }));
      }
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const hookUrl = `http://127.0.0.1:${srv.address().port}/hook`;

  const { project, cleanup } = makeTempProject();
  try {
    registerOutboundWebhook(
      project.rootDir,
      { id: "ci-alerts", url: hookUrl, events: ["eval.failed"], maxRetries: 2 },
      "whsec_outbound_123"
    );

    const deliveries = await dispatchOutboundWebhooks(project, "eval.failed", { suite: "claims", failed: 2 });
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].ok, true);
    assert.equal(deliveries[0].attempts, 2);
    assert.equal(verifyWebhookSignature(receivedBody, "whsec_outbound_123", receivedSig), true);
    assert.equal(verifyWebhookSignature(receivedBody, "wrong_secret", receivedSig), false);

    // Inbound webhook with HMAC verification
    registerInboundWebhook(project.rootDir, { id: "github-push" }, "whsec_inbound_456");
    const raw = JSON.stringify({ ref: "refs/heads/main" });

    const rejected = handleInboundWebhook(project, "github-push", raw, "sha256=invalid");
    assert.equal(rejected.ok, false);
    assert.equal(rejected.status, 401);

    const validSig = signWebhookPayload(raw, "whsec_inbound_456");
    const accepted = handleInboundWebhook(project, "github-push", raw, validSig);
    assert.equal(accepted.ok, true);
    assert.equal(accepted.status, 200);

    assert.ok(listWebhookDeliveries(project.rootDir).length >= 3);
  } finally {
    await new Promise((r) => srv.close(r));
    cleanup();
  }
});

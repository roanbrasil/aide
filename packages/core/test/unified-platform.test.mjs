import "./isolated-home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  saveHttpRequest,
  listSavedHttpRequests,
  executeHttpRequest,
  generateToolFromHttpRequest,
  inspectSqlDdlSchemas,
  SUPPORTED_ACCOUNT_PROVIDERS,
  connectAccount,
  listConnectedAccounts,
  checkConnectedAccountHealth,
  revokeConnectedAccount,
  saveAuthConfig,
  loadAuthConfig,
  resolvePrincipalRole,
  authorizeAction,
  readAuthAuditLog,
  saveMediaPipeline,
  listMediaPipelines,
  runMediaPipeline,
  searchHubCatalog,
  installHubItem,
} from "../dist/index.js";

function makeTempProject() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-unified-test-"));
  const project = {
    rootDir,
    manifest: {
      name: "unified-test",
      version: "0.7.0",
      network: { mode: "closed", allowedEndpoints: [] },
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

test("API & Database Explorer (#108): saves/runs REST requests, generates agent tools, and parses SQL DDL", async () => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ policy: "POL-99", active: true }));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;

  const { project, cleanup } = makeTempProject();
  try {
    const reqSpec = {
      id: "lookup-policy",
      name: "Lookup Policy API",
      method: "GET",
      url: "{{BASE}}/policies/99",
    };
    saveHttpRequest(project.rootDir, reqSpec);
    assert.equal(listSavedHttpRequests(project.rootDir).length, 1);

    const res = await executeHttpRequest(project, reqSpec, { BASE: baseUrl });
    assert.equal(res.status, 200);
    assert.deepEqual(res.bodyJson, { policy: "POL-99", active: true });

    const pyTool = generateToolFromHttpRequest(reqSpec, "python");
    assert.match(pyTool, /def lookup_policy/);

    const schemas = inspectSqlDdlSchemas(
      "CREATE TABLE claims (id TEXT NOT NULL, amount NUMERIC NOT NULL, notes TEXT, PRIMARY KEY (id));"
    );
    assert.equal(schemas.length, 1);
    assert.equal(schemas[0].tableName, "claims");
    assert.equal(schemas[0].columns.length, 3);
  } finally {
    await new Promise((r) => srv.close(r));
    cleanup();
  }
});

test("Connected Accounts Hub (#138): stores tokens in SecretStore (never in Git), checks health, and revokes", () => {
  const { project, cleanup } = makeTempProject();
  try {
    assert.ok(SUPPORTED_ACCOUNT_PROVIDERS.length >= 14);
    const acc = connectAccount(project.rootDir, {
      id: "client-github",
      provider: "github",
      label: "Client GitHub Org",
      accountIdentifier: "org/fde-team",
      token: "ghp_super_secret_token_value",
    });
    assert.equal(acc.status, "connected");
    assert.equal(listConnectedAccounts(project.rootDir).length, 1);

    // Ensure token is NEVER written in plaintext to .aide/accounts.yaml
    const rawYaml = fs.readFileSync(path.join(project.rootDir, ".aide", "accounts.yaml"), "utf8");
    assert.ok(!rawYaml.includes("ghp_super_secret_token_value"));

    assert.equal(checkConnectedAccountHealth(project.rootDir, "client-github").healthy, true);

    const revoked = revokeConnectedAccount(project.rootDir, "client-github");
    assert.equal(revoked.status, "revoked");
    assert.equal(checkConnectedAccountHealth(project.rootDir, "client-github").healthy, false);
  } finally {
    cleanup();
  }
});

test("Enterprise SSO & RBAC (#137): resolves roles, enforces permissions, and writes audit log", () => {
  const { project, cleanup } = makeTempProject();
  try {
    saveAuthConfig(project.rootDir, {
      version: "1",
      ssoEnabled: true,
      provider: { protocol: "oidc", issuer: "https://idp.client.internal", clientId: "aide-studio" },
      roleBindings: { "alice@client.com": "release_manager", "@client.com": "developer" },
      defaultRole: "viewer",
    });

    const cfg = loadAuthConfig(project.rootDir);
    assert.equal(resolvePrincipalRole(cfg, "alice@client.com"), "release_manager");
    assert.equal(resolvePrincipalRole(cfg, "bob@client.com"), "developer");
    assert.equal(resolvePrincipalRole(cfg, "guest@other.com"), "viewer");

    const allow = authorizeAction(
      project.rootDir,
      { subject: "u1", email: "alice@client.com", role: "release_manager" },
      "promote_production",
      "v0.7.0"
    );
    assert.equal(allow.allowed, true);

    const deny = authorizeAction(
      project.rootDir,
      { subject: "u2", email: "bob@client.com", role: "developer" },
      "promote_production",
      "v0.7.0"
    );
    assert.equal(deny.allowed, false);
    assert.equal(readAuthAuditLog(project.rootDir).length, 2);
  } finally {
    cleanup();
  }
});

test("AI Media Studio (#123) & AIDE Hub Marketplace (#114): runs provenance-tracked media pipelines and installs verified Hub items", () => {
  const { project, cleanup } = makeTempProject();
  try {
    saveMediaPipeline(project.rootDir, {
      id: "hero-banner",
      name: "Hero Banner Pipeline",
      provenanceEnabled: true,
      nodes: [
        { id: "gen", kind: "text_to_image", backend: "comfyui-local", model: "flux-schnell" },
        { id: "mark", kind: "watermark_provenance", backend: "comfyui-local", model: "c2pa-v1" },
      ],
    });
    const pipes = listMediaPipelines(project.rootDir);
    assert.equal(pipes.length, 1);

    const run = runMediaPipeline(project.rootDir, pipes[0], { prompt: "AIDE IDE diagram" });
    assert.equal(run.assets.length, 2);
    assert.equal(run.assets[0].provenance.watermarked, true);
    assert.equal(run.assets[0].sha256.length, 64);

    // Hub search & SHA-256 verified install (without overwriting)
    const squads = searchHubCatalog({ query: "fde", category: "squad" });
    assert.equal(squads.length, 1);

    const first = installHubItem(project.rootDir, squads[0].id);
    assert.equal(first.writtenFiles.length, 1);
    assert.equal(first.skippedFiles.length, 0);

    const second = installHubItem(project.rootDir, squads[0].id);
    assert.equal(second.writtenFiles.length, 0);
    assert.equal(second.skippedFiles.length, 1);
  } finally {
    cleanup();
  }
});

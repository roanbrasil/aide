import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ENTERPRISE_CONNECTOR_CATALOG,
  auditEnterpriseConnectorHub,
  loadAideProject,
  planCoworkerGoal,
  runCoworkerPipeline,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const SAMPLE_PROJECT = path.join(REPO_ROOT, "examples", "insurance-claims-agent");

test("#44 packages/agent-plugin ships read-only MCP config, 6 lifecycle skills & post-edit guardrail hook", () => {
  const dir = path.join(REPO_ROOT, "packages", "agent-plugin");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "plugin.json"), "utf8"));
  assert.equal(manifest.defaultMode, "readonly");
  assert.equal(manifest.skills.length, 6);
  for (const rel of manifest.skills) {
    assert.ok(fs.existsSync(path.join(dir, rel)), `Missing skill ${rel}`);
  }
  const mcp = JSON.parse(fs.readFileSync(path.join(dir, ".mcp.json"), "utf8"));
  assert.equal(mcp.mcpServers.aide.env.AIDE_MCP_READONLY, "true");
  assert.ok(fs.existsSync(path.join(dir, "hooks", "hooks.json")));
  assert.ok(fs.existsSync(path.join(dir, "README.md")));
});

test("#33 FDE Coworker plans and executes real read-only readiness checks with human approval gate", () => {
  const plan = planCoworkerGoal("Ship claims agent");
  assert.equal(plan.length, 4);
  assert.equal(plan.find((s) => s.role === "deploy_packager").requiresHumanApproval, true);

  const project = loadAideProject(SAMPLE_PROJECT);
  const report = runCoworkerPipeline(project, "Verify claims release");
  assert.equal(report.steps.length, 4);
  assert.ok(["ready", "blocked", "needs_review"].includes(report.readiness));
  assert.ok(fs.existsSync(path.join(SAMPLE_PROJECT, ".aide", "runs", "coworker", `${report.runId}.json`)));
  fs.rmSync(path.join(SAMPLE_PROJECT, ".aide", "runs", "coworker", `${report.runId}.json`), { force: true });
});

test("#34 Universal Enterprise Connector Hub catalogs 18 connectors and enforces network & env audits", () => {
  assert.ok(ENTERPRISE_CONNECTOR_CATALOG.length >= 18);
  const project = loadAideProject(SAMPLE_PROJECT);
  const synthetic = {
    ...project,
    manifest: {
      ...project.manifest,
      network: { mode: "closed", allowedEndpoints: [] },
      connectors: [
        { id: "jira", type: "jira", endpoint: "https://evil.example.com/jira" },
        { id: "postgres", type: "mcp", endpoint: "http://127.0.0.1:5432" },
      ],
    },
  };
  const audit = auditEnterpriseConnectorHub(synthetic, {});
  const jira = audit.rows.find((r) => r.id === "jira");
  assert.equal(jira.status, "blocked_by_network");
  const pg = audit.rows.find((r) => r.id === "postgres");
  assert.equal(pg.status, "missing_env");
});

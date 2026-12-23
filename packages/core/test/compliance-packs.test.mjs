import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import {
  BUILTIN_COMPLIANCE_PACKS,
  listCompliancePacks,
  evaluateCompliancePack,
  diffCompliancePacks,
  exportComplianceEvidencePackage,
  loadAideProject,
} from "../dist/index.js";

const EXAMPLE_PROJECT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../examples/insurance-claims-agent"
);

test("Compliance packs include EU AI Act, NIST AI RMF, ISO 42001, and Canada DADM with SHA-256 and disclaimer", () => {
  const ids = BUILTIN_COMPLIANCE_PACKS.map((p) => p.id);
  assert.ok(ids.includes("eu-ai-act"));
  assert.ok(ids.includes("nist-ai-rmf"));
  assert.ok(ids.includes("iso-42001"));
  assert.ok(ids.includes("canada-dadm"));
  for (const p of BUILTIN_COMPLIANCE_PACKS) {
    assert.ok(p.sha256 && p.sha256.length === 64);
    assert.match(p.disclaimer, /never declares legal compliance/i);
  }
});

test("Compliance applicability rules and coverage math adapt to risk tier and missing evidence", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-compliance-tier-"));
  try {
    fs.cpSync(EXAMPLE_PROJECT, tmpDir, { recursive: true });
    // Remove runtime approvals & governance spec to verify missing evidence detection
    fs.rmSync(path.join(tmpDir, ".aide", "runs", "approvals.json"), { force: true });
    fs.rmSync(path.join(tmpDir, "governance", "system.yaml"), { force: true });

    const project = loadAideProject(tmpDir);

    // Low tier marks high-risk EU AI Act articles as not_applicable
    const lowReport = evaluateCompliancePack(project, "eu-ai-act", { riskTier: "low" });
    assert.equal(lowReport.riskTier, "low");
    assert.equal(lowReport.summary.applicable, 1); // Only EU-ART-15 applies to low
    assert.equal(lowReport.summary.notApplicable, 4);
    assert.equal(lowReport.summary.automated, 1);
    assert.equal(lowReport.summary.coveragePct, 100);

    // High tier surfaces missing evidence (system_card & approvals)
    const highReport = evaluateCompliancePack(project, "eu-ai-act", { riskTier: "high" });
    assert.equal(highReport.summary.applicable, 5);
    assert.equal(highReport.summary.notApplicable, 0);
    assert.ok(highReport.summary.missing >= 1, "Expected missing evidence items to be reported");
    const missingRows = highReport.matrix.filter((r) => r.status === "missing");
    assert.ok(missingRows.every((r) => r.missingEvidence.length > 0));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Custom client compliance packs load from governance/packs/*.yaml and export deterministic evidence packages", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-compliance-test-"));
  try {
    fs.cpSync(EXAMPLE_PROJECT, tmpDir, { recursive: true });
    fs.rmSync(path.join(tmpDir, ".aide", "runs", "approvals.json"), { force: true });
    const packDir = path.join(tmpDir, "governance", "packs");
    fs.mkdirSync(packDir, { recursive: true });
    fs.writeFileSync(
      path.join(packDir, "client-internal.yaml"),
      YAML.stringify({
        id: "client-finserv-policy",
        name: "Client FinServ AI Policy",
        version: "1.0.0",
        source: "Client Internal Risk Committee",
        jurisdiction: "Internal",
        requirements: [
          {
            id: "FIN-01",
            clause: "Policy 4.2",
            title: "Automated Eval & Network Isolation",
            description: "All agents must run automated evals in closed/allowlist network mode.",
            applicableRiskTiers: ["low", "medium", "high", "critical"],
            linkedChecks: ["evals", "network_isolation"],
            requiredEvidence: ["evals/", "aide.yaml network.mode"],
          },
          {
            id: "FIN-02",
            clause: "Policy 5.1",
            title: "Human Approval Audit",
            description: "High-risk actions require approval records.",
            applicableRiskTiers: ["high", "critical"],
            linkedChecks: ["approvals"],
            requiredEvidence: ["ApprovalQueue records"],
          },
        ],
      }),
      "utf8"
    );

    // Add an attestation for FIN-02 so we also verify `attested` status
    fs.writeFileSync(
      path.join(tmpDir, "governance", "system.yaml"),
      YAML.stringify({
        apiVersion: "aide/v1",
        purpose: "Claims triage",
        owner: "risk-team",
        riskTier: "high",
        attestations: [
          {
            control: "FIN-02",
            reviewer: "chief-risk-officer",
            date: "2026-01-01",
            expiresAt: "2099-01-01",
          },
        ],
      }),
      "utf8"
    );

    const packs = listCompliancePacks(tmpDir);
    const custom = packs.find((p) => p.id === "client-finserv-policy");
    assert.ok(custom && custom.custom === true);

    const project = loadAideProject(tmpDir);
    const exported = exportComplianceEvidencePackage(project, "client-finserv-policy", { riskTier: "high" });
    assert.equal(exported.report.summary.automated, 1);
    assert.equal(exported.report.summary.attested, 1);
    assert.equal(exported.report.summary.missing, 0);
    assert.equal(exported.report.summary.coveragePct, 100);
    assert.ok(fs.existsSync(exported.jsonPath));
    assert.ok(fs.existsSync(exported.markdownPath));

    const md = fs.readFileSync(exported.markdownPath, "utf8");
    assert.match(md, /Client FinServ AI Policy/);
    assert.match(md, /never declares legal compliance/i);
    assert.match(md, /FIN-01/);
    assert.match(md, /FIN-02/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("diffCompliancePacks lists added, removed, and changed requirements when updating a pack", () => {
  const base = BUILTIN_COMPLIANCE_PACKS.find((p) => p.id === "nist-ai-rmf");
  const updated = {
    ...base,
    version: "1.1.0",
    requirements: [
      ...base.requirements.slice(0, 2),
      { ...base.requirements[2], title: "Continuous Safety & Red-Team Evaluation" },
      {
        id: "NIST-NEW-9",
        clause: "MANAGE 4.1",
        title: "Post-Deployment Monitoring",
        description: "Monitor drift and incidents in production.",
        applicableRiskTiers: ["high", "critical"],
        linkedChecks: ["evals"],
        requiredEvidence: ["Production drift monitors"],
      },
    ],
  };

  const diff = diffCompliancePacks(base, updated);
  assert.equal(diff.fromVersion, "1.0.0");
  assert.equal(diff.toVersion, "1.1.0");
  assert.deepEqual(
    diff.added.map((r) => r.id),
    ["NIST-NEW-9"]
  );
  assert.deepEqual(
    diff.removed.map((r) => r.id),
    ["NIST-MAN-2"]
  );
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].id, "NIST-MEA-2");
  assert.deepEqual(diff.changed[0].changedFields, ["title"]);
});

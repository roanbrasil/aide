import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { loadGovernanceSpec, type GovernanceAttestation, type RiskTier } from "./govern.js";
import { runSupplyChainScan } from "../security/supply-chain.js";
import { runSecurityScan } from "../security/scanner.js";
import { ApprovalQueue } from "../approvals/queue.js";

export type ComplianceCheckKind =
  | "evals"
  | "policies"
  | "security_scan"
  | "ai_bom"
  | "approvals"
  | "system_card"
  | "network_isolation"
  | "discovery";

export type ComplianceRequirementStatus = "automated" | "attested" | "missing" | "not_applicable";

export interface ComplianceRequirement {
  id: string;
  clause: string;
  title: string;
  description: string;
  applicableRiskTiers: RiskTier[];
  linkedChecks: ComplianceCheckKind[];
  requiredEvidence: string[];
}

export interface CompliancePackChangelogEntry {
  version: string;
  date: string;
  summary: string;
}

export interface ComplianceFrameworkPack {
  id: string;
  name: string;
  version: string;
  source: string;
  jurisdiction: string;
  disclaimer: string;
  changelog: CompliancePackChangelogEntry[];
  requirements: ComplianceRequirement[];
  custom?: boolean;
  sha256?: string;
}

export interface ComplianceMatrixRow {
  requirementId: string;
  clause: string;
  title: string;
  status: ComplianceRequirementStatus;
  linkedChecks: ComplianceCheckKind[];
  satisfiedBy: string[];
  missingEvidence: string[];
  attestation?: GovernanceAttestation;
}

export interface ComplianceEvidenceSnapshot {
  evalSuitesCount: number;
  policyPacksCount: number;
  securityFindingsHighOrCritical: number;
  securityScanRun: boolean;
  aiBomComponentsCount: number;
  approvalRecordsCount: number;
  hasSystemSpec: boolean;
  networkMode: string;
  discoveryFilesCount: number;
}

export interface ComplianceCoverageReport {
  packId: string;
  packName: string;
  packVersion: string;
  packSource: string;
  packSha256: string;
  disclaimer: string;
  projectName: string;
  riskTier: RiskTier;
  generatedAt: string;
  summary: {
    total: number;
    applicable: number;
    automated: number;
    attested: number;
    missing: number;
    notApplicable: number;
    coveragePct: number;
  };
  evidence: ComplianceEvidenceSnapshot;
  matrix: ComplianceMatrixRow[];
}

export interface CompliancePackDiff {
  packId: string;
  fromVersion: string;
  toVersion: string;
  added: ComplianceRequirement[];
  removed: ComplianceRequirement[];
  changed: Array<{
    id: string;
    before: ComplianceRequirement;
    after: ComplianceRequirement;
    changedFields: string[];
  }>;
}

export const COMPLIANCE_DISCLAIMER =
  "AIDE reports technical evidence collected from project artifacts and automated checks. " +
  "This report does not constitute legal advice and never declares legal compliance.";

export function computePackSha256(pack: Omit<ComplianceFrameworkPack, "sha256">): string {
  const canonical = JSON.stringify({
    id: pack.id,
    name: pack.name,
    version: pack.version,
    source: pack.source,
    jurisdiction: pack.jurisdiction,
    requirements: pack.requirements,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function withDigest(pack: Omit<ComplianceFrameworkPack, "sha256">): ComplianceFrameworkPack {
  return { ...pack, sha256: computePackSha256(pack) };
}

export const BUILTIN_COMPLIANCE_PACKS: ComplianceFrameworkPack[] = [
  withDigest({
    id: "eu-ai-act",
    name: "EU AI Act (Regulation (EU) 2024/1689)",
    version: "2024.1",
    source: "Official Journal of the European Union — Regulation (EU) 2024/1689",
    jurisdiction: "European Union",
    disclaimer: COMPLIANCE_DISCLAIMER,
    changelog: [
      { version: "2024.1", date: "2025-02-01", summary: "Initial EU AI Act high-risk & GPAI evidence mapping." },
    ],
    requirements: [
      {
        id: "EU-ART-9",
        clause: "Article 9",
        title: "Risk Management System",
        description: "Continuous iterative risk identification, evaluation, and mitigation across the AI lifecycle.",
        applicableRiskTiers: ["high", "critical"],
        linkedChecks: ["system_card", "policies"],
        requiredEvidence: ["governance/system.yaml risk tier & limitations", "policies/*.yaml guardrails"],
      },
      {
        id: "EU-ART-10",
        clause: "Article 10",
        title: "Data & Data Governance",
        description: "Relevant, representative, and PII-controlled training, validation, and evaluation datasets.",
        applicableRiskTiers: ["high", "critical"],
        linkedChecks: ["evals", "discovery"],
        requiredEvidence: ["evals/ regression datasets", "discovery/ data inventory"],
      },
      {
        id: "EU-ART-11",
        clause: "Article 11",
        title: "Technical Documentation & AI BOM",
        description: "Up-to-date technical documentation, model provenance, and component bill of materials.",
        applicableRiskTiers: ["medium", "high", "critical"],
        linkedChecks: ["system_card", "ai_bom"],
        requiredEvidence: ["System Card", "AI Bill of Materials (AI BOM)"],
      },
      {
        id: "EU-ART-14",
        clause: "Article 14",
        title: "Human Oversight",
        description: "Effective human-in-the-loop oversight and ability to intervene or halt automated actions.",
        applicableRiskTiers: ["high", "critical"],
        linkedChecks: ["approvals", "system_card"],
        requiredEvidence: ["Human oversight specification", "Durable approval queue audit trail"],
      },
      {
        id: "EU-ART-15",
        clause: "Article 15",
        title: "Accuracy, Robustness & Cybersecurity",
        description: "Measurable accuracy via automated evals, security scanning, and network isolation.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["evals", "security_scan", "network_isolation"],
        requiredEvidence: ["Automated eval suite pass record", "Static & prompt-injection security scan", "Closed/allowlist network mode"],
      },
    ],
  }),
  withDigest({
    id: "nist-ai-rmf",
    name: "NIST AI Risk Management Framework (AI RMF 1.0)",
    version: "1.0.0",
    source: "NIST AI 100-1 — Artificial Intelligence Risk Management Framework",
    jurisdiction: "United States / International",
    disclaimer: COMPLIANCE_DISCLAIMER,
    changelog: [
      { version: "1.0.0", date: "2025-01-15", summary: "Mapped Govern, Map, Measure, and Manage functions." },
    ],
    requirements: [
      {
        id: "NIST-GOV-1",
        clause: "GOVERN 1.1",
        title: "Policies, Processes & Accountability",
        description: "Legal, regulatory, and organizational policies are documented and enforced.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["system_card", "policies"],
        requiredEvidence: ["governance/system.yaml owner & purpose", "policies/*.yaml rules"],
      },
      {
        id: "NIST-MAP-1",
        clause: "MAP 1.1",
        title: "Context & System Mapping",
        description: "Intended purposes, connected client systems, data flows, and permissions are mapped.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["discovery", "ai_bom"],
        requiredEvidence: ["discovery/ client system map", "AI BOM component inventory"],
      },
      {
        id: "NIST-MEA-2",
        clause: "MEASURE 2.5",
        title: "Continuous Performance & Safety Evaluation",
        description: "AI systems are evaluated regularly for accuracy, safety, and security vulnerabilities.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["evals", "security_scan"],
        requiredEvidence: ["Automated regression evals", "Security scan without critical findings"],
      },
      {
        id: "NIST-MAN-2",
        clause: "MANAGE 2.2",
        title: "Human Intervention & Risk Controls",
        description: "Mechanisms exist to supersede, disengage, or require human approval for high-risk actions.",
        applicableRiskTiers: ["medium", "high", "critical"],
        linkedChecks: ["approvals", "network_isolation"],
        requiredEvidence: ["Approval queue logs", "Network egress isolation"],
      },
    ],
  }),
  withDigest({
    id: "iso-42001",
    name: "ISO/IEC 42001:2023 — AI Management System (AIMS)",
    version: "2023.1",
    source: "ISO/IEC 42001:2023 Information technology — Artificial intelligence — Management system",
    jurisdiction: "International",
    disclaimer: COMPLIANCE_DISCLAIMER,
    changelog: [
      { version: "2023.1", date: "2025-01-15", summary: "Annex A controls mapped to AIDE automated checks." },
    ],
    requirements: [
      {
        id: "ISO-A5",
        clause: "Annex A.5",
        title: "AI System Impact Assessment",
        description: "Documented impact assessment covering users, data categories, and limitations.",
        applicableRiskTiers: ["medium", "high", "critical"],
        linkedChecks: ["system_card"],
        requiredEvidence: ["governance/system.yaml impact & limitations"],
      },
      {
        id: "ISO-A6",
        clause: "Annex A.6",
        title: "AI System Life Cycle Verification",
        description: "Verification and validation controls throughout design, build, and deployment.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["evals", "policies"],
        requiredEvidence: ["Eval suites", "Guardrail policy checks"],
      },
      {
        id: "ISO-A7",
        clause: "Annex A.7",
        title: "Data & Supply Chain Provenance",
        description: "Inventory of models, dependencies, datasets, and external connectors.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["ai_bom", "discovery"],
        requiredEvidence: ["AI BOM", "Discovery map"],
      },
      {
        id: "ISO-A8",
        clause: "Annex A.8",
        title: "Information Security & Oversight",
        description: "Security scanning, network boundaries, and human approval trails.",
        applicableRiskTiers: ["medium", "high", "critical"],
        linkedChecks: ["security_scan", "network_isolation", "approvals"],
        requiredEvidence: ["Security scan report", "Network policy", "Approval audit records"],
      },
    ],
  }),
  withDigest({
    id: "canada-dadm",
    name: "Canada Directive on Automated Decision-Making (DADM)",
    version: "2024.1",
    source: "Treasury Board of Canada Secretariat — Directive on Automated Decision-Making (3rd Review)",
    jurisdiction: "Canada",
    disclaimer: COMPLIANCE_DISCLAIMER,
    changelog: [
      { version: "2024.1", date: "2025-02-01", summary: "Mapped AIA impact levels and quality assurance requirements." },
    ],
    requirements: [
      {
        id: "CA-6.1",
        clause: "Section 6.1",
        title: "Algorithmic Impact Assessment (AIA)",
        description: "Complete and document impact level, intended users, and known limitations prior to production.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["system_card"],
        requiredEvidence: ["governance/system.yaml riskTier & purpose"],
      },
      {
        id: "CA-6.3",
        clause: "Section 6.3",
        title: "Quality Assurance & Testing",
        description: "Test for unintended outcomes, data quality, and security risks before deployment.",
        applicableRiskTiers: ["low", "medium", "high", "critical"],
        linkedChecks: ["evals", "security_scan", "policies"],
        requiredEvidence: ["Regression eval suite", "Security scan", "Policy checks"],
      },
      {
        id: "CA-6.3.6",
        clause: "Section 6.3.6",
        title: "Human-in-the-Loop Intervention (Impact Level III–IV)",
        description: "Final decisions for high-impact systems must involve human review and override capability.",
        applicableRiskTiers: ["high", "critical"],
        linkedChecks: ["approvals", "system_card"],
        requiredEvidence: ["ApprovalQueue records", "Human oversight policy"],
      },
    ],
  }),
];

/**
 * Loads built-in compliance framework packs plus any custom YAML packs stored
 * under `governance/packs/*.yaml` in the project.
 */
export function listCompliancePacks(projectRoot?: string): ComplianceFrameworkPack[] {
  const packs: ComplianceFrameworkPack[] = [...BUILTIN_COMPLIANCE_PACKS];
  if (!projectRoot) return packs;

  const customDir = path.join(path.resolve(projectRoot), "governance", "packs");
  if (!fs.existsSync(customDir)) return packs;

  const files = fs
    .readdirSync(customDir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();

  for (const file of files) {
    try {
      const raw = YAML.parse(fs.readFileSync(path.join(customDir, file), "utf8")) as Partial<ComplianceFrameworkPack>;
      if (!raw || !raw.id || !Array.isArray(raw.requirements)) continue;
      const pack = withDigest({
        id: raw.id,
        name: raw.name ?? raw.id,
        version: raw.version ?? "1.0.0",
        source: raw.source ?? `Custom pack (${file})`,
        jurisdiction: raw.jurisdiction ?? "Internal",
        disclaimer: raw.disclaimer ?? COMPLIANCE_DISCLAIMER,
        changelog: Array.isArray(raw.changelog) ? raw.changelog : [],
        requirements: raw.requirements,
        custom: true,
      });
      const existingIdx = packs.findIndex((p) => p.id === pack.id);
      if (existingIdx >= 0) packs[existingIdx] = pack;
      else packs.push(pack);
    } catch {
      // Ignore malformed custom pack files rather than crashing listing
    }
  }
  return packs;
}

export function getCompliancePack(packId: string, projectRoot?: string): ComplianceFrameworkPack | undefined {
  return listCompliancePacks(projectRoot).find((p) => p.id === packId);
}

/**
 * Collects live technical evidence from the project (evals, policies, security scan,
 * AI BOM, approval queue, discovery map, network policy, and governance spec).
 */
export function collectComplianceEvidence(project: LoadedAideProject): ComplianceEvidenceSnapshot {
  const spec = loadGovernanceSpec(project.rootDir);
  const supplyChain = runSupplyChainScan(project);
  const secReport = runSecurityScan(project);
  const highOrCritical = secReport.findings.filter(
    (f) => f.severity === "high" || f.severity === "critical"
  ).length;

  let approvalRecordsCount = 0;
  try {
    const queue = new ApprovalQueue(project.rootDir);
    approvalRecordsCount = queue.listApprovals().length;
  } catch {
    approvalRecordsCount = 0;
  }

  const discoveryDir = path.join(project.rootDir, "discovery");
  const discoveryFilesCount = fs.existsSync(discoveryDir)
    ? fs.readdirSync(discoveryDir).filter((f) => !f.startsWith(".")).length
    : 0;

  return {
    evalSuitesCount: project.evals.length,
    policyPacksCount: project.policies.length,
    securityFindingsHighOrCritical: highOrCritical,
    securityScanRun: true,
    aiBomComponentsCount: supplyChain.artifacts.length,
    approvalRecordsCount,
    hasSystemSpec: Boolean(spec && spec.purpose && spec.owner),
    networkMode: project.manifest.network?.mode ?? "closed",
    discoveryFilesCount,
  };
}

function evaluateCheck(check: ComplianceCheckKind, ev: ComplianceEvidenceSnapshot): { ok: boolean; label: string } {
  switch (check) {
    case "evals":
      return { ok: ev.evalSuitesCount > 0, label: `evals (${ev.evalSuitesCount} suite(s))` };
    case "policies":
      return { ok: ev.policyPacksCount > 0, label: `policies (${ev.policyPacksCount} pack(s))` };
    case "security_scan":
      return {
        ok: ev.securityScanRun && ev.securityFindingsHighOrCritical === 0,
        label: `security_scan (${ev.securityFindingsHighOrCritical} high/critical)`,
      };
    case "ai_bom":
      return { ok: ev.aiBomComponentsCount > 0, label: `ai_bom (${ev.aiBomComponentsCount} components)` };
    case "approvals":
      return { ok: ev.approvalRecordsCount > 0, label: `approvals (${ev.approvalRecordsCount} record(s))` };
    case "system_card":
      return { ok: ev.hasSystemSpec, label: "system_card (governance/system.yaml)" };
    case "network_isolation":
      return {
        ok: ev.networkMode === "closed" || ev.networkMode === "allowlist",
        label: `network_isolation (mode=${ev.networkMode})`,
      };
    case "discovery":
      return { ok: ev.discoveryFilesCount > 0, label: `discovery (${ev.discoveryFilesCount} file(s))` };
  }
}

/**
 * Evaluates a project against a chosen compliance framework pack, producing
 * a full coverage matrix with `automated`, `attested`, `missing`, and `not_applicable` statuses.
 */
export function evaluateCompliancePack(
  project: LoadedAideProject,
  packOrId: string | ComplianceFrameworkPack,
  opts: { riskTier?: RiskTier; now?: Date } = {}
): ComplianceCoverageReport {
  const pack = typeof packOrId === "string" ? getCompliancePack(packOrId, project.rootDir) : packOrId;
  if (!pack) {
    throw new Error(`Compliance framework pack "${String(packOrId)}" not found.`);
  }

  const spec = loadGovernanceSpec(project.rootDir);
  const riskTier: RiskTier = opts.riskTier ?? spec?.riskTier ?? "high";
  const now = opts.now ?? new Date();
  const evidence = collectComplianceEvidence(project);
  const attestations = spec?.attestations ?? [];

  const matrix: ComplianceMatrixRow[] = [];
  let automated = 0;
  let attested = 0;
  let missing = 0;
  let notApplicable = 0;

  for (const req of pack.requirements) {
    if (!req.applicableRiskTiers.includes(riskTier)) {
      notApplicable += 1;
      matrix.push({
        requirementId: req.id,
        clause: req.clause,
        title: req.title,
        status: "not_applicable",
        linkedChecks: req.linkedChecks,
        satisfiedBy: [],
        missingEvidence: [],
      });
      continue;
    }

    const checkResults = req.linkedChecks.map((c) => ({ check: c, ...evaluateCheck(c, evidence) }));
    const allAutomatedPass = checkResults.length > 0 && checkResults.every((r) => r.ok);
    const satisfiedBy = checkResults.filter((r) => r.ok).map((r) => r.label);
    const failingChecks = checkResults.filter((r) => !r.ok).map((r) => r.label);

    const validAttestation = attestations.find(
      (a) =>
        (a.control === req.id || a.control === req.clause) &&
        (!a.expiresAt || new Date(a.expiresAt).getTime() > now.getTime())
    );

    if (allAutomatedPass) {
      automated += 1;
      matrix.push({
        requirementId: req.id,
        clause: req.clause,
        title: req.title,
        status: "automated",
        linkedChecks: req.linkedChecks,
        satisfiedBy,
        missingEvidence: [],
      });
    } else if (validAttestation) {
      attested += 1;
      matrix.push({
        requirementId: req.id,
        clause: req.clause,
        title: req.title,
        status: "attested",
        linkedChecks: req.linkedChecks,
        satisfiedBy: [...satisfiedBy, `attested by ${validAttestation.reviewer} (expires ${validAttestation.expiresAt})`],
        missingEvidence: [],
        attestation: validAttestation,
      });
    } else {
      missing += 1;
      matrix.push({
        requirementId: req.id,
        clause: req.clause,
        title: req.title,
        status: "missing",
        linkedChecks: req.linkedChecks,
        satisfiedBy,
        missingEvidence: failingChecks.length > 0 ? failingChecks : req.requiredEvidence,
      });
    }
  }

  const applicable = pack.requirements.length - notApplicable;
  const covered = automated + attested;
  const coveragePct = applicable === 0 ? 100 : Math.round((covered / applicable) * 100);

  return {
    packId: pack.id,
    packName: pack.name,
    packVersion: pack.version,
    packSource: pack.source,
    packSha256: pack.sha256 ?? computePackSha256(pack),
    disclaimer: pack.disclaimer,
    projectName: project.manifest.name,
    riskTier,
    generatedAt: now.toISOString(),
    summary: {
      total: pack.requirements.length,
      applicable,
      automated,
      attested,
      missing,
      notApplicable,
      coveragePct,
    },
    evidence,
    matrix,
  };
}

/**
 * Computes a structured diff between two versions of a compliance framework pack
 * so teams immediately see newly added, removed, or modified requirements.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function diffCompliancePacks(
  oldPack: ComplianceFrameworkPack,
  newPack: ComplianceFrameworkPack
): CompliancePackDiff {
  const oldById = new Map(oldPack.requirements.map((r) => [r.id, r]));
  const newById = new Map(newPack.requirements.map((r) => [r.id, r]));

  const added: ComplianceRequirement[] = [];
  const removed: ComplianceRequirement[] = [];
  const changed: CompliancePackDiff["changed"] = [];

  for (const [id, next] of newById) {
    const prev = oldById.get(id);
    if (!prev) {
      added.push(next);
      continue;
    }
    const changedFields: string[] = [];
    if (prev.title !== next.title) changedFields.push("title");
    if (prev.clause !== next.clause) changedFields.push("clause");
    if (prev.description !== next.description) changedFields.push("description");
    if (JSON.stringify(prev.applicableRiskTiers) !== JSON.stringify(next.applicableRiskTiers)) {
      changedFields.push("applicableRiskTiers");
    }
    if (JSON.stringify(prev.linkedChecks) !== JSON.stringify(next.linkedChecks)) {
      changedFields.push("linkedChecks");
    }
    if (JSON.stringify(prev.requiredEvidence) !== JSON.stringify(next.requiredEvidence)) {
      changedFields.push("requiredEvidence");
    }
    if (changedFields.length > 0) {
      changed.push({ id, before: prev, after: next, changedFields });
    }
  }

  for (const [id, prev] of oldById) {
    if (!newById.has(id)) removed.push(prev);
  }

  return {
    packId: newPack.id,
    fromVersion: oldPack.version,
    toVersion: newPack.version,
    added,
    removed,
    changed,
  };
}

export function renderComplianceMarkdownReport(report: ComplianceCoverageReport): string {
  const lines: string[] = [
    `# Compliance Evidence Package — ${report.packName}`,
    "",
    `> **Disclaimer**: ${report.disclaimer}`,
    "",
    `- **Project**: \`${report.projectName}\``,
    `- **Risk Tier**: \`${report.riskTier}\``,
    `- **Framework Version**: \`${report.packVersion}\``,
    `- **Source**: ${report.packSource}`,
    `- **Pack SHA-256**: \`${report.packSha256}\``,
    `- **Coverage**: **${report.summary.coveragePct}%** (${report.summary.automated} automated, ${report.summary.attested} attested, ${report.summary.missing} missing, ${report.summary.notApplicable} N/A)`,
    "",
    "## Coverage Matrix",
    "",
    "| ID | Clause | Requirement | Status | Evidence / Missing |",
    "| :--- | :--- | :--- | :--- | :--- |",
  ];

  for (const row of report.matrix) {
    const detail =
      row.status === "missing"
        ? `Missing: ${row.missingEvidence.join("; ")}`
        : row.status === "not_applicable"
        ? "Not applicable for risk tier"
        : row.satisfiedBy.join("; ");
    lines.push(`| \`${row.requirementId}\` | ${row.clause} | ${row.title} | **${row.status}** | ${detail} |`);
  }

  lines.push("");
  return lines.join("\n");
}

/**
 * Exports a deterministic compliance evidence package (JSON + Markdown) under
 * `.aide/runs/compliance/<packId>-evidence.{json,md}`.
 */
export function exportComplianceEvidencePackage(
  project: LoadedAideProject,
  packOrId: string | ComplianceFrameworkPack,
  opts: { riskTier?: RiskTier; outDir?: string } = {}
): { jsonPath: string; markdownPath: string; report: ComplianceCoverageReport } {
  const report = evaluateCompliancePack(project, packOrId, { riskTier: opts.riskTier });
  const dir = opts.outDir ?? path.join(project.rootDir, ".aide", "runs", "compliance");
  fs.mkdirSync(dir, { recursive: true });
  const safeId = report.packId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const jsonPath = path.join(dir, `${safeId}-evidence.json`);
  const markdownPath = path.join(dir, `${safeId}-evidence.md`);

  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  fs.writeFileSync(markdownPath, renderComplianceMarkdownReport(report), "utf8");
  return { jsonPath, markdownPath, report };
}

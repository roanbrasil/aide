import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";

export type RiskTier = "low" | "medium" | "high" | "critical";

export interface GovernanceAttestation {
  control: string;
  reviewer: string;
  date: string;
  expiresAt: string;
  notes?: string;
}

export interface GovernanceSystemSpec {
  apiVersion: "aide/v1";
  purpose?: string;
  owner?: string;
  users?: string[];
  riskTier: RiskTier;
  dataCategories?: string[];
  humanOversight?: string;
  limitations?: string[];
  attestations?: GovernanceAttestation[];
}

export interface GovernanceCheckResult {
  found: boolean;
  passed: boolean;
  riskTier: RiskTier;
  completenessPct: number;
  missingFields: string[];
  expiredAttestations: GovernanceAttestation[];
  spec?: GovernanceSystemSpec;
}

const REQUIRED_BY_TIER: Record<RiskTier, Array<keyof GovernanceSystemSpec>> = {
  low: ["purpose", "owner"],
  medium: ["purpose", "owner", "users", "dataCategories"],
  high: ["purpose", "owner", "users", "dataCategories", "humanOversight", "limitations"],
  critical: ["purpose", "owner", "users", "dataCategories", "humanOversight", "limitations", "attestations"],
};

export function loadGovernanceSpec(rootDir: string): GovernanceSystemSpec | undefined {
  const file = path.join(path.resolve(rootDir), "governance", "system.yaml");
  if (!fs.existsSync(file)) return undefined;
  return YAML.parse(fs.readFileSync(file, "utf8")) as GovernanceSystemSpec;
}

/**
 * Evaluates governance completeness, risk-tier required fields, and attestation expiry (#78).
 */
export function evaluateGovernance(
  project: LoadedAideProject,
  nowMs = Date.now()
): GovernanceCheckResult {
  const spec = loadGovernanceSpec(project.rootDir);
  if (!spec) {
    return {
      found: false,
      passed: false,
      riskTier: "medium",
      completenessPct: 0,
      missingFields: ["governance/system.yaml", "purpose", "owner"],
      expiredAttestations: [],
    };
  }

  const tier: RiskTier = spec.riskTier ?? "medium";
  const required = REQUIRED_BY_TIER[tier];
  const missingFields: string[] = [];

  for (const field of required) {
    const val = spec[field];
    const empty =
      val === undefined ||
      val === null ||
      (typeof val === "string" && val.trim() === "") ||
      (Array.isArray(val) && val.length === 0);
    if (empty) missingFields.push(String(field));
  }

  const expiredAttestations = (spec.attestations ?? []).filter(
    (a) => a.expiresAt && Date.parse(a.expiresAt) <= nowMs
  );

  const presentCount = required.length - missingFields.length;
  const completenessPct = required.length > 0 ? Math.round((presentCount / required.length) * 100) : 100;

  return {
    found: true,
    passed: missingFields.length === 0 && expiredAttestations.length === 0,
    riskTier: tier,
    completenessPct,
    missingFields,
    expiredAttestations,
    spec,
  };
}

/**
 * Generates a deterministic, factual Markdown System Card from project files (#78).
 * Makes no legal claims — records what was configured, checked, and attested.
 */
export function generateSystemCardMarkdown(project: LoadedAideProject): string {
  const gov = evaluateGovernance(project);
  const spec = gov.spec;
  const lines: string[] = [
    `# System Card — ${project.manifest.name} (v${project.manifest.version})`,
    "",
    `- **Client:** ${project.manifest.client?.name ?? "Unspecified"}`,
    `- **Environment:** ${project.manifest.client?.environment ?? "unspecified"} (Network: \`${project.manifest.network?.mode ?? "closed"}\`)`,
    `- **Risk Tier:** \`${gov.riskTier}\``,
    `- **Governance Completeness:** ${gov.completenessPct}% (${gov.passed ? "PASSED" : "INCOMPLETE"})`,
    `- **Owner:** ${spec?.owner ?? "_Missing_"}`,
    "",
    "## Purpose",
    spec?.purpose ?? "_Not specified in governance/system.yaml._",
    "",
    "## Intended Users & Data Categories",
    `- **Users:** ${(spec?.users ?? []).join(", ") || "_None listed_"}`,
    `- **Data Categories:** ${(spec?.dataCategories ?? []).join(", ") || "_None listed_"}`,
    `- **Human Oversight:** ${spec?.humanOversight ?? "_Not specified_"}`,
    "",
    "## Models & Agents",
    ...(project.manifest.models ?? []).map((m) => `- Model \`${m.id}\`: \`${m.provider}\` / \`${m.model}\``),
    ...project.manifest.agents.map((a) => `- Agent \`${a.id}\` (${a.runtime}): \`${a.entry}\``),
    "",
    "## Known Limitations",
    ...((spec?.limitations ?? []).length
      ? (spec?.limitations ?? []).map((l) => `- ${l}`)
      : ["- _None documented._"]),
    "",
    "## Attestations",
    ...((spec?.attestations ?? []).length
      ? (spec?.attestations ?? []).map(
          (a) => `- **${a.control}** — attested by ${a.reviewer} on ${a.date} (expires ${a.expiresAt})`
        )
      : ["- _No attestations recorded._"]),
    "",
  ];
  return lines.join("\n");
}

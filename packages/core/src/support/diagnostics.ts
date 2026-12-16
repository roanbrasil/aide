import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import type { LoadedAideProject } from "../types.js";
import { defaultSecretStore } from "../secrets/store.js";

export interface DiagnosticsBundle {
  bundleId: string;
  generatedAt: string;
  sha256: string;
  environment: {
    platform: string;
    arch: string;
    nodeVersion: string;
    pythonVersion: string;
    rustVersion: string;
    cpus: number;
    totalMemMb: number;
  };
  project: {
    name: string;
    version: string;
    networkMode: string;
    agentCount: number;
    evalSuiteCount: number;
    policyCount: number;
    flowCount: number;
    modelCount: number;
  };
  redactionsApplied: number;
  notes: string[];
}

const SECRET_PATTERNS: RegExp[] = [
  /\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|glpat-[a-zA-Z0-9_-]{16,})\b/g,
  /\b\d{3}-\d{2}-\d{4}\b/g,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
];

function probeVersion(bin: string, args: string[]): string {
  const res = spawnSync(bin, args, { encoding: "utf8", timeout: 3000 });
  if (res.status !== 0) return "not installed";
  return (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0] || "unknown";
}

/**
 * Sanitizes arbitrary text by redacting home paths, SecretStore values, API keys,
 * emails, and SSNs so support bundles are safe to share from regulated/air-gap environments.
 */
export function sanitizeSupportText(raw: string): { text: string; redactions: number } {
  let text = raw;
  let redactions = 0;

  const home = os.homedir();
  if (home && text.includes(home)) {
    const count = text.split(home).length - 1;
    text = text.split(home).join("<HOME>");
    redactions += count;
  }

  for (const secretVal of defaultSecretStore.getAllSecretValues()) {
    if (secretVal && secretVal.length >= 6 && text.includes(secretVal)) {
      const count = text.split(secretVal).length - 1;
      text = text.split(secretVal).join("[REDACTED:SECRET]");
      redactions += count;
    }
  }

  for (const pat of SECRET_PATTERNS) {
    pat.lastIndex = 0;
    const matches = text.match(pat);
    if (matches) {
      redactions += matches.length;
      pat.lastIndex = 0;
      text = text.replace(pat, "[REDACTED]");
    }
  }

  return { text, redactions };
}

/**
 * Generates a sanitized diagnostics bundle (`.aide/runs/support/diagnostics-*.json`)
 * and a ready-to-file Markdown issue report (`issue-report.md`).
 */
export function generateDiagnosticsBundle(
  project: LoadedAideProject,
  opts: { userDescription?: string; extraLogs?: string } = {}
): { bundle: DiagnosticsBundle; jsonPath: string; issueReportPath: string } {
  const notes: string[] = [];
  let redactionsApplied = 0;

  if (opts.userDescription) {
    const s = sanitizeSupportText(opts.userDescription);
    notes.push(`Issue description: ${s.text}`);
    redactionsApplied += s.redactions;
  }
  if (opts.extraLogs) {
    const s = sanitizeSupportText(opts.extraLogs);
    notes.push(`Recent logs:\n${s.text.slice(0, 4000)}`);
    redactionsApplied += s.redactions;
  }

  const basePayload = {
    bundleId: `diag_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    generatedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      pythonVersion: probeVersion("python3", ["--version"]),
      rustVersion: probeVersion("rustc", ["--version"]),
      cpus: os.cpus().length,
      totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
    },
    project: {
      name: project.manifest.name,
      version: project.manifest.version ?? "0.1.0",
      networkMode: project.manifest.network?.mode ?? "closed",
      agentCount: project.manifest.agents.length,
      evalSuiteCount: project.evals.length,
      policyCount: project.policies.length,
      flowCount: project.flows.length,
      modelCount: (project.manifest.models ?? []).length,
    },
    redactionsApplied,
    notes,
  };

  const sha256 = crypto.createHash("sha256").update(JSON.stringify(basePayload)).digest("hex");
  const bundle: DiagnosticsBundle = { ...basePayload, sha256 };

  const outDir = path.join(project.rootDir, ".aide", "runs", "support");
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, `${bundle.bundleId}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(bundle, null, 2), "utf8");

  const issueMd = [
    `## AIDE Support & Issue Report (\`${bundle.bundleId}\`)`,
    "",
    `- **OS / Arch**: \`${bundle.environment.platform}/${bundle.environment.arch}\` (${bundle.environment.cpus} CPUs, ${bundle.environment.totalMemMb} MB RAM)`,
    `- **Node**: \`${bundle.environment.nodeVersion}\` · **Python**: \`${bundle.environment.pythonVersion}\` · **Rust**: \`${bundle.environment.rustVersion}\``,
    `- **Project**: \`${bundle.project.name}\` (v${bundle.project.version}, network=\`${bundle.project.networkMode}\`, agents=${bundle.project.agentCount}, evals=${bundle.project.evalSuiteCount})`,
    `- **Sanitization**: ${bundle.redactionsApplied} sensitive token/path redaction(s) applied · SHA-256 \`${bundle.sha256.slice(0, 16)}\``,
    "",
    ...notes.map((n) => `${n}\n`),
  ].join("\n");
  const issueReportPath = path.join(outDir, `${bundle.bundleId}-issue.md`);
  fs.writeFileSync(issueReportPath, issueMd, "utf8");

  return { bundle, jsonPath, issueReportPath };
}

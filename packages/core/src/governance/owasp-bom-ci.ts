import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { validateAideProject } from "../project/validator.js";
import { checkEnvDrift } from "../ops/v090-wave2.js";

// ---------------------------------------------------------------------------
// 1. Versioned OWASP LLM & Agentic Top 10 Rule Packs (#53 — P0)
// ---------------------------------------------------------------------------

export interface OwaspRule {
  id: string; // e.g. LLM01, ASI02
  pack: "OWASP-LLM-2025" | "OWASP-AGENTIC-2026";
  title: string;
  severity: "critical" | "high" | "medium";
  pattern: string;
  remediation: string;
}

export interface OwaspRulePack {
  id: string;
  version: string;
  standard: "OWASP-LLM-2025" | "OWASP-AGENTIC-2026";
  rules: OwaspRule[];
}

export const BUILTIN_OWASP_PACKS: OwaspRulePack[] = [
  {
    id: "owasp-llm-top10",
    version: "2025.1.0",
    standard: "OWASP-LLM-2025",
    rules: [
      {
        id: "LLM01",
        pack: "OWASP-LLM-2025",
        title: "Prompt Injection via Unsanitized String Interpolation",
        severity: "high",
        pattern: "f[\"'].*\\{user_input\\}|`.*\\$\\{userInput\\}`",
        remediation: "Separate system instructions from user data and run inspectPromptSecurity().",
      },
      {
        id: "LLM02",
        pack: "OWASP-LLM-2025",
        title: "Sensitive Information Disclosure (Hardcoded API Key / Token)",
        severity: "critical",
        pattern: "(?:sk-[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})",
        remediation: "Move secrets out of Git into AIDE SecretStore or environment variables.",
      },
      {
        id: "LLM05",
        pack: "OWASP-LLM-2025",
        title: "Improper Output Handling (Unsafe innerHTML / eval)",
        severity: "critical",
        pattern: "(?:\\.innerHTML\\s*=|\\beval\\s*\\(|\\bexec\\s*\\()",
        remediation: "Use pure-DOM rendering (textContent/h()) and never pass LLM output to eval/exec.",
      },
      {
        id: "LLM06",
        pack: "OWASP-LLM-2025",
        title: "Excessive Agency (Unrestricted Shell Execution)",
        severity: "high",
        pattern: "(?:shell\\s*=\\s*True|subprocess\\.Popen\\([^)]*shell\\s*=\\s*True)",
        remediation: "Use argv arrays without shell=True and enforce AIDE command allowlists.",
      },
    ],
  },
  {
    id: "owasp-agentic-top10",
    version: "2026.1.0",
    standard: "OWASP-AGENTIC-2026",
    rules: [
      {
        id: "ASI01",
        pack: "OWASP-AGENTIC-2026",
        title: "Unbounded Autonomous Agent Loop",
        severity: "high",
        pattern: "while\\s+True\\s*:\\s*(?:#.*)?\\n\\s*.*(?:agent|llm|model)",
        remediation: "Use runBoundedAgentLoop() with maxIterations, timeout, and loop-detection.",
      },
      {
        id: "ASI03",
        pack: "OWASP-AGENTIC-2026",
        title: "Insecure Deserialization of Model/Agent Artifacts (pickle.loads)",
        severity: "critical",
        pattern: "\\bpickle\\.loads?\\s*\\(|\\byaml\\.load\\s*\\([^)]*\\)",
        remediation: "Use safetensors / JSON / yaml.safe_load instead of unsafe deserializers.",
      },
      {
        id: "ASI05",
        pack: "OWASP-AGENTIC-2026",
        title: "SSRF / Cloud Metadata Endpoint Access",
        severity: "critical",
        pattern: "169\\.254\\.169\\.254|metadata\\.google\\.internal",
        remediation: "Enforce AIDE network allowlists and validateBrowserActionPlan().",
      },
    ],
  },
];

export interface OwaspFinding {
  ruleId: string;
  pack: string;
  packVersion: string;
  severity: "critical" | "high" | "medium";
  file: string;
  line: number;
  title: string;
  remediation: string;
}

export interface OwaspScanReport {
  scannedFiles: number;
  packsApplied: Array<{ id: string; version: string }>;
  passed: boolean;
  criticalCount: number;
  highCount: number;
  findings: OwaspFinding[];
}

const SCAN_SKIP = new Set([".git", "node_modules", "dist", "target", ".aide", "__pycache__", "site"]);

function walkCodeFiles(rootDir: string, dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SCAN_SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCodeFiles(rootDir, full, out);
    else if (/\.(py|ts|tsx|js|mjs|yaml|yml)$/i.test(entry.name)) {
      out.push(path.relative(rootDir, full).replace(/\\/g, "/"));
    }
  }
}

export function loadOwaspRulePacks(rootDir: string): OwaspRulePack[] {
  const packs = [...BUILTIN_OWASP_PACKS];
  const customDir = path.join(path.resolve(rootDir), ".aide", "rule-packs");
  if (fs.existsSync(customDir)) {
    for (const f of fs.readdirSync(customDir).filter((x) => x.endsWith(".json"))) {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(customDir, f), "utf8")) as OwaspRulePack;
        if (p.id && Array.isArray(p.rules)) packs.push(p);
      } catch {
        // skip invalid custom pack
      }
    }
  }
  return packs;
}

export function scanProjectOwaspRulePacks(rootDir: string): OwaspScanReport {
  const root = path.resolve(rootDir);
  const packs = loadOwaspRulePacks(root);
  const files: string[] = [];
  walkCodeFiles(root, root, files);
  const findings: OwaspFinding[] = [];

  for (const rel of files) {
    const content = fs.readFileSync(path.join(root, rel), "utf8");
    const lines = content.split("\n");
    for (const pack of packs) {
      for (const rule of pack.rules) {
        const re = new RegExp(rule.pattern, "i");
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i])) {
            findings.push({
              ruleId: rule.id,
              pack: pack.id,
              packVersion: pack.version,
              severity: rule.severity,
              file: rel,
              line: i + 1,
              title: rule.title,
              remediation: rule.remediation,
            });
          }
        }
      }
    }
  }

  const criticalCount = findings.filter((f) => f.severity === "critical").length;
  const highCount = findings.filter((f) => f.severity === "high").length;

  return {
    scannedFiles: files.length,
    packsApplied: packs.map((p) => ({ id: p.id, version: p.version })),
    passed: criticalCount === 0,
    criticalCount,
    highCount,
    findings,
  };
}

// ---------------------------------------------------------------------------
// 2. CycloneDX-Compatible AI-BOM & Signed Compliance Evidence Bundle (#54)
// ---------------------------------------------------------------------------

export interface AiBomComponent {
  type: "manifest" | "model-config" | "policy" | "eval" | "plugin" | "dependency";
  name: string;
  relPath: string;
  sha256: string;
  bytes: number;
}

export interface SignedComplianceEvidenceBundle {
  bomFormat: "CycloneDX-AIDE-AI-BOM";
  specVersion: "1.6";
  generatedAt: string;
  projectName: string;
  components: AiBomComponent[];
  owaspSummary: { passed: boolean; criticalCount: number; highCount: number; scannedFiles: number };
  bundleSha256: string;
  signature?: string;
}

export function generateSignedEvidenceBundle(
  rootDir: string,
  opts: { signingSecret?: string; outPath?: string } = {}
): SignedComplianceEvidenceBundle {
  const root = path.resolve(rootDir);
  const components: AiBomComponent[] = [];
  const addIfFile = (rel: string, type: AiBomComponent["type"]) => {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return;
    const buf = fs.readFileSync(abs);
    components.push({
      type,
      name: path.basename(rel),
      relPath: rel.replace(/\\/g, "/"),
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      bytes: buf.length,
    });
  };

  addIfFile("aide.yaml", "manifest");
  addIfFile("package.json", "dependency");
  addIfFile("requirements.txt", "dependency");
  for (const [dirName, type] of [
    ["policies", "policy"],
    ["evals", "eval"],
    ["plugins", "plugin"],
  ] as const) {
    const d = path.join(root, dirName);
    if (fs.existsSync(d)) {
      for (const f of fs.readdirSync(d)) {
        addIfFile(path.join(dirName, f), type);
      }
    }
  }

  const owasp = scanProjectOwaspRulePacks(root);
  const generatedAt = new Date().toISOString();
  const payload = JSON.stringify({ projectName: path.basename(root), generatedAt, components, owaspSummary: { passed: owasp.passed, criticalCount: owasp.criticalCount, highCount: owasp.highCount, scannedFiles: owasp.scannedFiles } });
  const bundleSha256 = crypto.createHash("sha256").update(payload).digest("hex");
  const signature = opts.signingSecret
    ? crypto.createHmac("sha256", opts.signingSecret).update(bundleSha256).digest("hex")
    : undefined;

  const bundle: SignedComplianceEvidenceBundle = {
    bomFormat: "CycloneDX-AIDE-AI-BOM",
    specVersion: "1.6",
    generatedAt,
    projectName: path.basename(root),
    components,
    owaspSummary: {
      passed: owasp.passed,
      criticalCount: owasp.criticalCount,
      highCount: owasp.highCount,
      scannedFiles: owasp.scannedFiles,
    },
    bundleSha256,
    signature,
  };

  const outFile = opts.outPath
    ? path.resolve(opts.outPath)
    : path.join(root, ".aide", "compliance", "evidence-bundle.json");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(bundle, null, 2), "utf8");
  return bundle;
}

// ---------------------------------------------------------------------------
// 3. CI Compliance Gate for Pipelines (GitHub Actions / GitLab CI) (#56)
// ---------------------------------------------------------------------------

export interface CiComplianceGateResult {
  passed: boolean;
  exitCode: 0 | 1;
  checks: Array<{ id: string; passed: boolean; summary: string }>;
  stepSummaryMarkdown: string;
}

export function runCiComplianceGate(rootDir: string): CiComplianceGateResult {
  const root = path.resolve(rootDir);
  const checks: Array<{ id: string; passed: boolean; summary: string }> = [];

  if (fs.existsSync(path.join(root, "aide.yaml"))) {
    const val = validateAideProject(root);
    checks.push({
      id: "schema-validation",
      passed: val.valid,
      summary: val.valid ? `Validated ${val.checkedFiles} file(s)` : `${val.issues.length} schema issue(s)`,
    });
  }

  const owasp = scanProjectOwaspRulePacks(root);
  checks.push({
    id: "owasp-llm-agentic",
    passed: owasp.passed,
    summary: owasp.passed
      ? `0 critical findings across ${owasp.scannedFiles} file(s)`
      : `${owasp.criticalCount} critical, ${owasp.highCount} high finding(s)`,
  });

  const env = checkEnvDrift(root);
  checks.push({
    id: "env-hygiene",
    passed: env.inSync,
    summary: env.inSync ? ".env matches .env.example" : `${env.missingKeys.length} missing, ${env.emptyKeys.length} empty key(s)`,
  });

  const passed = checks.every((c) => c.passed);
  const lines = [
    `## AIDE CI Compliance Gate — ${passed ? "PASSED ✅" : "FAILED ❌"}`,
    "",
    "| Check | Status | Summary |",
    "|---|---|---|",
    ...checks.map((c) => `| \`${c.id}\` | ${c.passed ? "✅ PASS" : "❌ FAIL"} | ${c.summary} |`),
  ];

  return {
    passed,
    exitCode: passed ? 0 : 1,
    checks,
    stepSummaryMarkdown: lines.join("\n") + "\n",
  };
}

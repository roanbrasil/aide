import fs from "node:fs";
import path from "node:path";
import type {
  AideDiagnostic,
  LoadedAideProject,
  PolicyCheckResult,
} from "../types.js";

interface PolicyPattern {
  name: string;
  regex: RegExp;
  validate?: (match: string) => boolean;
}

const SKIP_DIRS = new Set([
  ".git",
  ".aide",
  "node_modules",
  "dist",
  "build",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  "bundles",
]);

const SCANNABLE_EXTS = new Set([
  ".py",
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".toml",
  ".env",
  ".csv",
  ".txt",
  ".md",
]);

const SCAN_ROOT_DIRS = [
  "agents",
  "datasets",
  "contracts",
  "configs",
  "config",
  "prompts",
  "src",
  "lib",
];

/**
 * Validates Brazilian CPF check digits (mod 11).
 */
export function isValidCpf(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  const calcDigit = (sliceLen: number): number => {
    let sum = 0;
    for (let i = 0; i < sliceLen; i++) {
      sum += Number(digits[i]) * (sliceLen + 1 - i);
    }
    const rem = (sum * 10) % 11;
    return rem === 10 ? 0 : rem;
  };
  return calcDigit(9) === Number(digits[9]) && calcDigit(10) === Number(digits[10]);
}

/**
 * Validates Brazilian CNPJ check digits (mod 11).
 */
export function isValidCnpj(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const calc = (sliceLen: number, weights: number[]): number => {
    let sum = 0;
    for (let i = 0; i < sliceLen; i++) sum += Number(digits[i]) * weights[i];
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  const d1 = calc(12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = calc(13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === Number(digits[12]) && d2 === Number(digits[13]);
}

/**
 * Validates credit card numbers using the Luhn checksum.
 */
export function isValidLuhn(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

const DEFAULT_PII_PATTERNS: PolicyPattern[] = [
  { name: "SSN", regex: /\b\d{3}-\d{2}-\d{4}\b/ },
  {
    name: "CPF",
    regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/,
    validate: isValidCpf,
  },
  {
    name: "CNPJ",
    regex: /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/,
    validate: isValidCnpj,
  },
  {
    name: "Credit Card",
    regex: /\b(?:\d{4}[-\s]?){3}\d{4}\b/,
    validate: isValidLuhn,
  },
  {
    name: "Hardcoded API Key",
    regex: /\b(?:sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{20,})\b/,
  },
  {
    name: "Private Key",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  },
];

function collectFilesRecursive(rootDir: string, dirAbs: string, out: Set<string>): void {
  if (!fs.existsSync(dirAbs)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      collectFilesRecursive(rootDir, full, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (SCANNABLE_EXTS.has(ext) || entry.name.startsWith(".env")) {
        out.add(path.relative(rootDir, full).replace(/\\/g, "/"));
      }
    }
  }
}

function resolveScanTargets(project: LoadedAideProject): string[] {
  const relFiles = new Set<string>();
  for (const agent of project.manifest.agents) {
    const abs = path.resolve(project.rootDir, agent.entry);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      relFiles.add(agent.entry.replace(/\\/g, "/"));
    }
  }
  for (const sub of SCAN_ROOT_DIRS) {
    collectFilesRecursive(project.rootDir, path.join(project.rootDir, sub), relFiles);
  }
  return Array.from(relFiles).sort();
}

function isSuppressed(lines: string[], idx: number, ruleId: string): boolean {
  const current = lines[idx] ?? "";
  const prev = idx > 0 ? lines[idx - 1] ?? "" : "";
  const re = new RegExp(`aide-ignore(?:-next-line)?\\s*:\\s*([^\\s,]+(?:\\s*,\\s*[^\\s,]+)*)`, "i");
  const checkLine = (text: string, allowNextOnly: boolean): boolean => {
    const m = text.match(re);
    if (!m) return false;
    if (allowNextOnly && !/aide-ignore-next-line/i.test(text)) return false;
    const ids = m[1].split(",").map((s) => s.trim());
    return ids.includes(ruleId) || ids.includes("*");
  };
  return checkLine(current, false) || checkLine(prev, true);
}

/**
 * Evaluates all guardrails & policies in `policies/*.yaml` against the entire project
 * (agent code, imported modules, datasets, configs, contracts, and eval coverage).
 * Emits LSP-compatible inline diagnostics without crashing on invalid user regexes.
 */
export function runPolicyChecks(project: LoadedAideProject): PolicyCheckResult {
  const diagnostics: AideDiagnostic[] = [];
  let checkedRules = 0;
  let scanFilesCache: string[] | null = null;

  const getScanFiles = (): string[] => {
    if (!scanFilesCache) scanFilesCache = resolveScanTargets(project);
    return scanFilesCache;
  };

  for (const policy of project.policies) {
    for (const rule of policy.rules) {
      checkedRules++;

      if (rule.type === "pii_guard" || rule.type === "forbidden_pattern") {
        let patterns: PolicyPattern[];
        if (rule.patterns && rule.patterns.length > 0) {
          patterns = [];
          for (const p of rule.patterns) {
            try {
              patterns.push({ name: p, regex: new RegExp(p) });
            } catch (err) {
              diagnostics.push({
                ruleId: rule.id,
                policyId: policy.id,
                severity: "error",
                message: `Invalid regex pattern "${p}" in rule "${rule.id}": ${(err as Error).message}`,
                file: policy.filePath ?? "policies/",
                line: 1,
                column: 1,
              });
            }
          }
        } else {
          patterns = DEFAULT_PII_PATTERNS;
        }

        if (patterns.length === 0) continue;

        for (const relFile of getScanFiles()) {
          const abs = path.resolve(project.rootDir, relFile);
          if (!fs.existsSync(abs)) continue;
          let content: string;
          try {
            content = fs.readFileSync(abs, "utf8");
          } catch {
            continue;
          }
          const lines = content.split(/\r?\n/);
          lines.forEach((line, idx) => {
            if (isSuppressed(lines, idx, rule.id)) return;
            for (const pat of patterns) {
              const m = line.match(pat.regex);
              if (!m) continue;
              if (pat.validate && !pat.validate(m[0])) continue;
              diagnostics.push({
                ruleId: rule.id,
                policyId: policy.id,
                severity: rule.severity,
                message: `Policy "${rule.id}" violation (${pat.name}): avoid embedding sensitive data or forbidden pattern "${m[0]}"`,
                file: relFile,
                line: idx + 1,
                column: (m.index ?? 0) + 1,
              });
            }
          });
        }
      }

      if (rule.type === "tool_allowlist") {
        const allowed = new Set(rule.allowedTools ?? []);
        for (const graph of project.graphs) {
          for (const node of graph.nodes) {
            if (node.kind === "tool" && node.tool && !allowed.has(node.tool)) {
              diagnostics.push({
                ruleId: rule.id,
                policyId: policy.id,
                severity: rule.severity,
                message: `Tool "${node.tool}" on node "${node.id}" is not in allowedTools [${Array.from(allowed).join(", ")}]`,
                file: graph.entryFile,
                line: node.line,
                column: 1,
                nodeId: node.id,
              });
            }
          }
        }
      }

      if (rule.type === "eval_coverage") {
        const coveredAgents = new Set(project.evals.map((e) => e.agent));
        const totalAgents = project.manifest.agents.length;
        const coveredCount = project.manifest.agents.filter((a) => coveredAgents.has(a.id)).length;
        const ratio = totalAgents > 0 ? coveredCount / totalAgents : 1;

        if (typeof rule.minCoverage === "number") {
          const required = rule.minCoverage > 1 ? rule.minCoverage / 100 : rule.minCoverage;
          if (ratio < required) {
            diagnostics.push({
              ruleId: rule.id,
              policyId: policy.id,
              severity: rule.severity,
              message: `Eval coverage is ${Math.round(ratio * 100)}% (${coveredCount}/${totalAgents} agents), below minCoverage ${Math.round(required * 100)}%`,
              file: policy.filePath ?? "aide.yaml",
              line: 1,
              column: 1,
            });
          }
        } else {
          for (const agent of project.manifest.agents) {
            if (!coveredAgents.has(agent.id)) {
              diagnostics.push({
                ruleId: rule.id,
                policyId: policy.id,
                severity: rule.severity,
                message: `Agent "${agent.id}" has no eval suite coverage in evals/`,
                file: agent.entry,
                line: 1,
                column: 1,
              });
            }
          }
        }
      }

      if (rule.type === "network_isolation") {
        const mode = project.manifest.network?.mode ?? "open";
        if (mode === "open") {
          diagnostics.push({
            ruleId: rule.id,
            policyId: policy.id,
            severity: rule.severity,
            message: `Project network.mode is "open"; air-gapped client environments require "closed" or "allowlist"`,
            file: "aide.yaml",
            line: 1,
            column: 1,
          });
        }
      }

      if (rule.type === "contract_enforcement" && rule.contract) {
        const exists = project.contracts.some((c) => c.id === rule.contract);
        if (!exists) {
          diagnostics.push({
            ruleId: rule.id,
            policyId: policy.id,
            severity: rule.severity,
            message: `Required data contract "${rule.contract}" not found in contracts/`,
            file: policy.filePath ?? "policies/",
            line: 1,
            column: 1,
          });
        }
      }
    }
  }

  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length;

  return {
    passed: errors === 0,
    checkedPolicies: project.policies.length,
    checkedRules,
    errors,
    warnings,
    diagnostics,
  };
}

/**
 * Exports a PolicyCheckResult as a SARIF 2.1.0 document for GitHub Code Scanning / CI tools.
 */
export function policyResultToSarif(result: PolicyCheckResult): Record<string, unknown> {
  const rulesMap = new Map<string, { id: string; shortDescription: { text: string } }>();
  for (const d of result.diagnostics) {
    if (!rulesMap.has(d.ruleId)) {
      rulesMap.set(d.ruleId, {
        id: d.ruleId,
        shortDescription: { text: `AIDE policy rule ${d.policyId}/${d.ruleId}` },
      });
    }
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "aide-policy-engine",
            version: "1.0.0",
            rules: Array.from(rulesMap.values()),
          },
        },
        results: result.diagnostics.map((d) => ({
          ruleId: d.ruleId,
          level: d.severity === "info" ? "note" : d.severity,
          message: { text: d.message },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: d.file.replace(/\\/g, "/") },
                region: {
                  startLine: Math.max(1, d.line),
                  startColumn: Math.max(1, d.column),
                },
              },
            },
          ],
        })),
      },
    ],
  };
}

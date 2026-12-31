import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";

export type SecuritySeverity = "critical" | "high" | "medium" | "low";

export interface SecurityRuleMeta {
  id: string;
  family:
    | "prompt_injection"
    | "unsafe_tool"
    | "unsafe_deserialization"
    | "secrets_pii"
    | "unpinned_dependency"
    | "unbounded_loop"
    | "sensitive_logging";
  severity: SecuritySeverity;
  owasp: string;
  title: string;
  explanation: string;
  badExample: string;
  goodExample: string;
  fixSuggestion: string;
  debtMinutes: number;
}

export interface SecurityFinding {
  ruleId: string;
  family: SecurityRuleMeta["family"];
  severity: SecuritySeverity;
  owasp: string;
  title: string;
  message: string;
  file: string;
  line: number;
  column: number;
  fixSuggestion: string;
}

export interface SecuritySuppression {
  ruleId: string;
  file: string;
  line: number;
  reason: string;
}

export interface UnanalyzedFile {
  file: string;
  kind: "missing_interpreter" | "timeout" | "syntax_error" | "execution_error";
  reason: string;
}

export interface SecurityScanResult {
  passed: boolean;
  failOn: SecuritySeverity;
  scannedFiles: number;
  unanalyzedFiles: UnanalyzedFile[];
  durationMs: number;
  findings: SecurityFinding[];
  suppressions: SecuritySuppression[];
  summaryBySeverity: Record<SecuritySeverity, number>;
  summaryByRule: Record<string, number>;
  techDebtMinutes: number;
}

export const SECURITY_RULES: Record<string, SecurityRuleMeta> = {
  "AIDE-SEC-001": {
    id: "AIDE-SEC-001",
    family: "prompt_injection",
    severity: "high",
    owasp: "OWASP-LLM01",
    title: "Prompt Injection Sink (Untrusted Concatenation)",
    explanation:
      "Building a prompt by concatenating or interpolating untrusted user or tool output allows attackers to override system instructions.",
    badExample: 'prompt = f"Summarize this: {tool_output}"',
    goodExample: 'messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": sanitize(tool_output)}]',
    fixSuggestion: "Separate system instructions from untrusted data using structured message roles or validated templates.",
    debtMinutes: 20,
  },
  "AIDE-SEC-002": {
    id: "AIDE-SEC-002",
    family: "unsafe_tool",
    severity: "critical",
    owasp: "OWASP-LLM06",
    title: "Unsafe Dynamic Code or Shell Execution",
    explanation:
      "Invoking shell=True, os.system, eval, or exec inside an AI agent tool enables arbitrary command execution via prompt injection.",
    badExample: 'subprocess.run(cmd, shell=True)',
    goodExample: 'subprocess.run(["ls", "-la"], shell=False, check=True)',
    fixSuggestion: "Avoid eval/exec/os.system and pass explicit argument arrays with shell=False.",
    debtMinutes: 30,
  },
  "AIDE-SEC-003": {
    id: "AIDE-SEC-003",
    family: "unsafe_deserialization",
    severity: "critical",
    owasp: "OWASP-LLM05",
    title: "Unsafe Model or Data Deserialization",
    explanation:
      "Deserializing untrusted model weights or files with pickle.load, torch.load(weights_only=False), or yaml.load allows remote code execution.",
    badExample: "model = pickle.load(open('model.pkl', 'rb'))",
    goodExample: "weights = torch.load('model.pt', weights_only=True) # or safetensors",
    fixSuggestion: "Use safetensors, torch.load(..., weights_only=True), or yaml.safe_load.",
    debtMinutes: 25,
  },
  "AIDE-SEC-004": {
    id: "AIDE-SEC-004",
    family: "secrets_pii",
    severity: "critical",
    owasp: "OWASP-LLM02",
    title: "Hardcoded Secret or PII in Project Artifact",
    explanation:
      "Embedding API keys, tokens, or personal identifiers (SSN/CPF) in source code, YAML, notebooks, or datasets leaks credentials into Git and LLM context.",
    badExample: 'api_key = "sk-live-1234567890abcdef"',
    goodExample: 'api_key = os.environ["OPENAI_API_KEY"]',
    fixSuggestion: "Move secrets to environment variables (apiKeyEnv in aide.yaml) and redact PII from datasets.",
    debtMinutes: 15,
  },
  "AIDE-SEC-005": {
    id: "AIDE-SEC-005",
    family: "unpinned_dependency",
    severity: "medium",
    owasp: "OWASP-LLM05",
    title: "Unpinned Model Tag or Package Version",
    explanation:
      "Floating tags like ':latest' or unpinned Python dependencies break reproducibility and can silently change agent behavior in client VPCs.",
    badExample: "model: llama3:latest",
    goodExample: "model: llama-3.3-70b-instruct",
    fixSuggestion: "Pin an explicit model version/digest and pin package versions with '=='.",
    debtMinutes: 10,
  },
  "AIDE-SEC-006": {
    id: "AIDE-SEC-006",
    family: "unbounded_loop",
    severity: "medium",
    owasp: "OWASP-LLM08",
    title: "Unbounded Loop Without Step or Cost Guard",
    explanation:
      "An unbounded 'while True' loop in an agent handler can cause runaway token spend and denial of service.",
    badExample: "while True:\n    response = call_llm(state)",
    goodExample: "for step in range(MAX_STEPS):\n    response = call_llm(state)",
    fixSuggestion: "Replace 'while True' with a bounded iteration counter (e.g. max_steps).",
    debtMinutes: 15,
  },
  "AIDE-SEC-007": {
    id: "AIDE-SEC-007",
    family: "sensitive_logging",
    severity: "medium",
    owasp: "OWASP-LLM02",
    title: "Sensitive Variable Written to Logs",
    explanation:
      "Printing or logging secrets, tokens, passwords, or PII fields exposes sensitive client data in telemetry pipelines.",
    badExample: "print(f'Token: {api_key}')",
    goodExample: "logger.info('Authenticated request', extra={'key_present': bool(api_key)})",
    fixSuggestion: "Redact or mask sensitive variables before logging.",
    debtMinutes: 10,
  },
};

const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const IGNORED_DIRS = new Set([".git", "node_modules", ".aide", "dist", "target", "__pycache__", "bundles", "release", "vendor"]);
const SCANNABLE_EXTS = new Set([".py", ".ts", ".js", ".yaml", ".yml", ".jsonl", ".ipynb", ".txt"]);

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "OpenAI/Anthropic API Key", regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,})\b/ },
  { label: "AWS Access Key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "GitHub Token", regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { label: "Private Key Header", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { label: "SSN", regex: /\b\d{3}-\d{2}-\d{4}\b/ },
  { label: "CPF", regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/ },
];

const SUPPRESS_REGEX = /aide-ignore:\s*(AIDE-SEC-\d{3})\s+reason=["']([^"']+)["']/;

// Embedded Python AST analyzer for accurate structural detection (#95)
const PYTHON_AST_SCRIPT = `
import ast, json, sys
src = sys.stdin.read()
findings = []
try:
    tree = ast.parse(src)
except SyntaxError as exc:
    print(json.dumps({"error": "syntax_error", "message": f"SyntaxError at line {exc.lineno}: {exc.msg}"}))
    sys.exit(0)

UNTRUSTED = ("user", "input", "tool", "query", "request", "payload", "output")
SENSITIVE = ("secret", "token", "password", "passwd", "api_key", "apikey", "ssn", "cpf", "pii")
PROMPT_NAMES = ("prompt", "system_prompt", "instruction", "messages")

def names_in(node):
    return {n.id.lower() for n in ast.walk(node) if isinstance(n, ast.Name)}

for node in ast.walk(tree):
    # AIDE-SEC-001: Prompt built by concatenating/interpolating untrusted variables
    if isinstance(node, ast.Assign):
        targets = [t.id.lower() for t in node.targets if isinstance(t, ast.Name)]
        if any(any(p in t for p in PROMPT_NAMES) for t in targets):
            is_concat = isinstance(node.value, ast.JoinedStr) or (isinstance(node.value, ast.BinOp) and isinstance(node.value.op, ast.Add))
            if is_concat and any(any(u in nm for u in UNTRUSTED) for nm in names_in(node.value)):
                findings.append({"ruleId": "AIDE-SEC-001", "line": node.lineno, "col": node.col_offset + 1, "message": "Prompt variable constructed by concatenating untrusted input/tool output"})

    # AIDE-SEC-002: eval, exec, os.system, subprocess(..., shell=True)
    if isinstance(node, ast.Call):
        fn = node.func
        if isinstance(fn, ast.Name) and fn.id in ("eval", "exec"):
            findings.append({"ruleId": "AIDE-SEC-002", "line": node.lineno, "col": node.col_offset + 1, "message": f"Unsafe dynamic execution via {fn.id}()"})
        elif isinstance(fn, ast.Attribute):
            if fn.attr == "system" and isinstance(fn.value, ast.Name) and fn.value.id == "os":
                findings.append({"ruleId": "AIDE-SEC-002", "line": node.lineno, "col": node.col_offset + 1, "message": "Unsafe shell command execution via os.system()"})
            if isinstance(fn.value, ast.Name) and fn.value.id == "subprocess":
                for kw in node.keywords:
                    if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
                        findings.append({"ruleId": "AIDE-SEC-002", "line": node.lineno, "col": node.col_offset + 1, "message": "subprocess invoked with shell=True"})
            # AIDE-SEC-003: pickle.load(s), torch.load without weights_only=True, yaml.load
            if isinstance(fn.value, ast.Name) and fn.value.id == "pickle" and fn.attr in ("load", "loads"):
                findings.append({"ruleId": "AIDE-SEC-003", "line": node.lineno, "col": node.col_offset + 1, "message": f"Unsafe deserialization via pickle.{fn.attr}()"})
            if isinstance(fn.value, ast.Name) and fn.value.id == "torch" and fn.attr == "load":
                has_safe = any(kw.arg == "weights_only" and isinstance(kw.value, ast.Constant) and kw.value.value is True for kw in node.keywords)
                if not has_safe:
                    findings.append({"ruleId": "AIDE-SEC-003", "line": node.lineno, "col": node.col_offset + 1, "message": "torch.load() called without weights_only=True"})
            if isinstance(fn.value, ast.Name) and fn.value.id == "yaml" and fn.attr == "load":
                findings.append({"ruleId": "AIDE-SEC-003", "line": node.lineno, "col": node.col_offset + 1, "message": "yaml.load() is unsafe; use yaml.safe_load()"})
            # AIDE-SEC-007: logger.* logging sensitive variable
            if fn.attr in ("info", "debug", "warning", "error"):
                arg_names = set()
                for a in node.args:
                    arg_names |= names_in(a)
                hit = [nm for nm in arg_names if any(s in nm for s in SENSITIVE)]
                if hit:
                    findings.append({"ruleId": "AIDE-SEC-007", "line": node.lineno, "col": node.col_offset + 1, "message": f"Sensitive variable logged: {hit[0]}"})
        elif isinstance(fn, ast.Name) and fn.id == "print":
            arg_names = set()
            for a in node.args:
                arg_names |= names_in(a)
            hit = [nm for nm in arg_names if any(s in nm for s in SENSITIVE)]
            if hit:
                findings.append({"ruleId": "AIDE-SEC-007", "line": node.lineno, "col": node.col_offset + 1, "message": f"Sensitive variable printed: {hit[0]}"})

    # AIDE-SEC-006: Unbounded while True loop
    if isinstance(node, ast.While) and isinstance(node.test, ast.Constant) and node.test.value is True:
        findings.append({"ruleId": "AIDE-SEC-006", "line": node.lineno, "col": node.col_offset + 1, "message": "Unbounded while True loop without step/cost guard"})

print(json.dumps(findings))
`;

function collectFiles(rootDir: string, rel = ""): string[] {
  const abs = path.join(rootDir, rel);
  if (!fs.existsSync(abs)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectFiles(rootDir, childRel));
    } else if (SCANNABLE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      results.push(childRel);
    }
  }
  return results;
}

type PythonAstOutcome =
  | { ok: true; findings: Array<{ ruleId: string; line: number; col: number; message: string }> }
  | { ok: false; kind: UnanalyzedFile["kind"]; reason: string };

function scanPythonAst(
  source: string,
  pythonCmd = process.env.AIDE_PYTHON || "python3",
  timeoutMs = 5000
): PythonAstOutcome {
  try {
    const out = execFileSync(pythonCmd, ["-c", PYTHON_AST_SCRIPT], {
      input: source,
      encoding: "utf8",
      timeout: timeoutMs,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const parsed = JSON.parse(out) as
      | Array<{ ruleId: string; line: number; col: number; message: string }>
      | { error?: string; message?: string };
    if (Array.isArray(parsed)) {
      return { ok: true, findings: parsed };
    }
    return {
      ok: false,
      kind: parsed?.error === "syntax_error" ? "syntax_error" : "execution_error",
      reason: parsed?.message || "Python AST analysis returned an error",
    };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string; stderr?: string };
    if (e.code === "ENOENT") {
      return {
        ok: false,
        kind: "missing_interpreter",
        reason: `Python interpreter "${pythonCmd}" not found on PATH (set AIDE_PYTHON or install Python 3)`,
      };
    }
    if (e.code === "ETIMEDOUT" || e.killed || e.signal === "SIGTERM") {
      return {
        ok: false,
        kind: "timeout",
        reason: `Python AST analysis timed out after ${timeoutMs}ms`,
      };
    }
    const stderr = typeof e.stderr === "string" ? e.stderr.trim() : "";
    if (/SyntaxError/i.test(stderr)) {
      return {
        ok: false,
        kind: "syntax_error",
        reason: stderr.split(/\r?\n/).slice(-1)[0] || "Python syntax error",
      };
    }
    return {
      ok: false,
      kind: "execution_error",
      reason: stderr || e.message || "Python AST analysis failed",
    };
  }
}

function scanTypeScriptSource(source: string): Array<{ ruleId: string; line: number; col: number; message: string }> {
  const findings: Array<{ ruleId: string; line: number; col: number; message: string }> = [];
  const lines = source.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    if (/\b(?:prompt|systemPrompt)\s*=\s*(?:`[^`]*\$\{[^}]*(?:user|input|tool|output|query)[^}]*\}|[^;]*\+\s*(?:user|input|tool|output|query))/i.test(line)) {
      findings.push({ ruleId: "AIDE-SEC-001", line: lineNo, col: 1, message: "Prompt constructed by interpolating/concatenating untrusted input or tool output" });
    }
    if (/\b(?:eval|Function)\s*\(|\bexecSync\s*\(|\bchild_process/.test(line) && /shell:\s*true|\beval\s*\(/.test(line)) {
      findings.push({ ruleId: "AIDE-SEC-002", line: lineNo, col: 1, message: "Unsafe dynamic eval or shell execution" });
    }
    if (/\bwhile\s*\(\s*true\s*\)/.test(line)) {
      findings.push({ ruleId: "AIDE-SEC-006", line: lineNo, col: 1, message: "Unbounded while (true) loop without step/cost guard" });
    }
    if (/console\.(?:log|info|warn|error)\([^)]*\b(?:secret|token|password|apiKey|ssn|pii)\b/i.test(line)) {
      findings.push({ ruleId: "AIDE-SEC-007", line: lineNo, col: 1, message: "Sensitive variable written to console logs" });
    }
  });
  return findings;
}

function makeFinding(ruleId: string, file: string, line: number, column: number, message: string): SecurityFinding {
  const meta = SECURITY_RULES[ruleId];
  return {
    ruleId: meta.id,
    family: meta.family,
    severity: meta.severity,
    owasp: meta.owasp,
    title: meta.title,
    message,
    file,
    line,
    column,
    fixSuggestion: meta.fixSuggestion,
  };
}

/**
 * Static AI Code & Configuration Security Scanner (#95).
 * Scans Python (AST), TypeScript/JS, YAML manifests, JSONL datasets, requirements.txt, and Jupyter notebooks.
 */
export function runSecurityScan(
  project: LoadedAideProject,
  options: { failOn?: SecuritySeverity; pythonCommand?: string; pythonTimeoutMs?: number } = {}
): SecurityScanResult {
  const started = Date.now();
  const failOn = options.failOn ?? "high";
  const files = collectFiles(project.rootDir);
  const findings: SecurityFinding[] = [];
  const suppressions: SecuritySuppression[] = [];
  const unanalyzedFiles: UnanalyzedFile[] = [];
  let scannedFiles = 0;

  const pushWithSuppression = (
    rawLines: string[],
    ruleId: string,
    file: string,
    line: number,
    col: number,
    message: string
  ) => {
    const lineText = rawLines[line - 1] ?? "";
    const prevText = rawLines[line - 2] ?? "";
    const sup = lineText.match(SUPPRESS_REGEX) ?? prevText.match(SUPPRESS_REGEX);
    if (sup && sup[1] === ruleId) {
      suppressions.push({ ruleId, file, line, reason: sup[2] });
      return;
    }
    findings.push(makeFinding(ruleId, file, line, col, message));
  };

  for (const rel of files) {
    const abs = path.join(project.rootDir, rel);
    let content = "";
    try {
      if (fs.statSync(abs).size > 1_000_000) continue;
      content = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const rawLines = content.split(/\r?\n/);
    const ext = path.extname(rel).toLowerCase();

    // 1. Secrets & PII across all scannable text artifacts
    rawLines.forEach((line, idx) => {
      for (const pat of SECRET_PATTERNS) {
        const m = line.match(pat.regex);
        if (m) {
          pushWithSuppression(rawLines, "AIDE-SEC-004", rel, idx + 1, (m.index ?? 0) + 1, `Detected ${pat.label} in ${rel}`);
        }
      }
    });

    let fileFullyAnalyzed = true;

    // 2. Python AST scan
    if (ext === ".py") {
      const pyRes = scanPythonAst(content, options.pythonCommand, options.pythonTimeoutMs);
      if (!pyRes.ok) {
        unanalyzedFiles.push({ file: rel, kind: pyRes.kind, reason: pyRes.reason });
        fileFullyAnalyzed = false;
      } else {
        for (const hit of pyRes.findings) {
          pushWithSuppression(rawLines, hit.ruleId, rel, hit.line, hit.col, hit.message);
        }
      }
    }

    // 3. Notebook (.ipynb) Python cells via AST
    if (ext === ".ipynb") {
      try {
        const nb = JSON.parse(content) as { cells?: Array<{ cell_type?: string; source?: string[] | string }> };
        (nb.cells ?? []).forEach((cell, cIdx) => {
          if (cell.cell_type !== "code") return;
          const src = Array.isArray(cell.source) ? cell.source.join("") : cell.source ?? "";
          const pyRes = scanPythonAst(src, options.pythonCommand, options.pythonTimeoutMs);
          if (!pyRes.ok) {
            unanalyzedFiles.push({ file: `${rel}#cell${cIdx + 1}`, kind: pyRes.kind, reason: pyRes.reason });
            fileFullyAnalyzed = false;
          } else {
            for (const hit of pyRes.findings) {
              pushWithSuppression(src.split(/\r?\n/), hit.ruleId, `${rel}#cell${cIdx + 1}`, hit.line, hit.col, hit.message);
            }
          }
        });
      } catch {
        // Invalid JSON notebook ignored here
      }
    }

    // 4. TypeScript / JavaScript scan
    if (ext === ".ts" || ext === ".js") {
      for (const hit of scanTypeScriptSource(content)) {
        pushWithSuppression(rawLines, hit.ruleId, rel, hit.line, hit.col, hit.message);
      }
    }

    // 5. YAML manifest model pinning (aide.yaml)
    if (rel === "aide.yaml") {
      try {
        const parsed = YAML.parse(content) as { models?: Array<{ id?: string; model?: string }> };
        for (const m of parsed?.models ?? []) {
          if (m.model && /:latest$/i.test(m.model)) {
            const lineIdx = rawLines.findIndex((l) => l.includes(m.model!));
            pushWithSuppression(rawLines, "AIDE-SEC-005", rel, Math.max(1, lineIdx + 1), 1, `Model "${m.id}" uses floating tag "${m.model}"`);
          }
        }
      } catch {
        // Handled by schema validator
      }
    }

    // 6. Python requirements.txt unpinned dependencies
    if (path.basename(rel) === "requirements.txt") {
      rawLines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return;
        if (!/==/.test(trimmed)) {
          pushWithSuppression(rawLines, "AIDE-SEC-005", rel, idx + 1, 1, `Unpinned dependency "${trimmed}" in requirements.txt`);
        }
      });
    }
    if (fileFullyAnalyzed) {
      scannedFiles++;
    }
  }

  const summaryBySeverity: Record<SecuritySeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const summaryByRule: Record<string, number> = {};
  let techDebtMinutes = 0;

  for (const f of findings) {
    summaryBySeverity[f.severity]++;
    summaryByRule[f.ruleId] = (summaryByRule[f.ruleId] ?? 0) + 1;
    techDebtMinutes += SECURITY_RULES[f.ruleId]?.debtMinutes ?? 10;
  }

  const thresholdRank = SEVERITY_RANK[failOn];
  const blockingCount = findings.filter((f) => SEVERITY_RANK[f.severity] >= thresholdRank).length;

  return {
    // Fail closed if any Python file/cell could not be analyzed (#327).
    passed: blockingCount === 0 && unanalyzedFiles.length === 0,
    failOn,
    scannedFiles,
    unanalyzedFiles,
    durationMs: Date.now() - started,
    findings,
    suppressions,
    summaryBySeverity,
    summaryByRule,
    techDebtMinutes,
  };
}

/** Converts a SecurityScanResult into SARIF 2.1.0 JSON for GitHub Code Scanning & CI (#95). */
export function toSarif(result: SecurityScanResult): Record<string, unknown> {
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "AIDE Security Scanner",
            version: "0.1.0",
            informationUri: "https://github.com/roanbrasil/aide",
            rules: Object.values(SECURITY_RULES).map((r) => ({
              id: r.id,
              name: r.title,
              shortDescription: { text: r.title },
              fullDescription: { text: r.explanation },
              properties: { owasp: r.owasp, severity: r.severity },
            })),
          },
        },
        results: result.findings.map((f) => ({
          ruleId: f.ruleId,
          level: f.severity === "critical" || f.severity === "high" ? "error" : "warning",
          message: { text: `[${f.owasp}] ${f.message}. Fix: ${f.fixSuggestion}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.file },
                region: { startLine: f.line, startColumn: f.column },
              },
            },
          ],
        })),
      },
    ],
  };
}

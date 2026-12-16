// Code & configuration audit utilities (Features 66–70).

export interface AuditFinding {
  rule: string;
  severity: "error" | "warning";
  line: number;
  message: string;
}

// --- 66. Diff Secret Scanner (only scans ADDED lines of a unified diff) ---
const SECRET_RULES: Array<{ rule: string; re: RegExp }> = [
  { rule: "openai_key", re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { rule: "github_token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { rule: "aws_access_key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { rule: "gitlab_token", re: /\bglpat-[A-Za-z0-9_-]{16,}\b/ },
  { rule: "private_key_block", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { rule: "generic_password_assignment", re: /\b(?:password|passwd|secret|api_key)\s*[:=]\s*["'][^"'\s]{8,}["']/i },
];

export function scanDiffForSecrets(unifiedDiff: string): AuditFinding[] {
  const findings: AuditFinding[] = [];
  unifiedDiff.split(/\r?\n/).forEach((line, idx) => {
    if (!line.startsWith("+") || line.startsWith("+++")) return;
    for (const r of SECRET_RULES) {
      if (r.re.test(line)) {
        findings.push({ rule: r.rule, severity: "error", line: idx + 1, message: `Possible secret (${r.rule}) added in diff` });
      }
    }
  });
  return findings;
}

// --- 67. SQL Injection Pattern Detector (Python / TypeScript) ---
export function detectSqlInjectionPatterns(source: string): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const patterns: Array<{ rule: string; re: RegExp }> = [
    { rule: "py_fstring_sql", re: /\.execute\(\s*f["'][^"']*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{/i },
    { rule: "py_percent_format_sql", re: /\.execute\(\s*["'][^"']*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*%s?[^"']*["']\s*%\s*/i },
    { rule: "concat_sql", re: /["'`][^"'`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"'`]*["'`]\s*\+\s*[a-zA-Z_]/i },
    { rule: "ts_template_sql", re: /\.(?:query|execute|raw)\(\s*`[^`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{/i },
  ];
  source.split(/\r?\n/).forEach((line, idx) => {
    for (const p of patterns) {
      if (p.re.test(line)) {
        findings.push({ rule: p.rule, severity: "error", line: idx + 1, message: "SQL built from untrusted string interpolation — use parameterized queries" });
      }
    }
  });
  return findings;
}

// --- 68. Python Requirements Pin Checker ---
export function checkRequirementsPinning(requirementsTxt: string): {
  total: number;
  pinned: number;
  unpinned: string[];
  findings: AuditFinding[];
} {
  const findings: AuditFinding[] = [];
  const unpinned: string[] = [];
  let total = 0;
  let pinned = 0;
  requirementsTxt.split(/\r?\n/).forEach((raw, idx) => {
    const line = raw.split("#")[0].trim();
    if (!line || line.startsWith("-")) return;
    total += 1;
    const name = line.split(/[<>=!~;\[\s]/)[0];
    if (/==\s*[\w.]+/.test(line)) {
      pinned += 1;
    } else {
      unpinned.push(name);
      findings.push({ rule: "unpinned_dependency", severity: "warning", line: idx + 1, message: `"${name}" is not pinned with == (non-reproducible builds)` });
    }
  });
  return { total, pinned, unpinned, findings };
}

// --- 69. Dockerfile Linter ---
export function lintDockerfile(dockerfile: string): { passed: boolean; findings: AuditFinding[] } {
  const findings: AuditFinding[] = [];
  const lines = dockerfile.split(/\r?\n/);
  let hasUser = false;
  let hasHealthcheck = false;

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    const upper = line.toUpperCase();
    if (upper.startsWith("FROM ")) {
      const image = line.split(/\s+/)[1] ?? "";
      if (!image.includes(":") || image.endsWith(":latest")) {
        findings.push({ rule: "unpinned_base_image", severity: "warning", line: idx + 1, message: `Base image "${image}" is not pinned to a specific tag` });
      }
    }
    if (upper.startsWith("ADD ") && /https?:\/\//i.test(line)) {
      findings.push({ rule: "add_remote_url", severity: "error", line: idx + 1, message: "Use curl/wget with checksum verification instead of ADD <url>" });
    }
    if (upper.startsWith("USER ")) {
      hasUser = !/^USER\s+(?:root|0)\s*$/i.test(line);
    }
    if (upper.startsWith("HEALTHCHECK ")) hasHealthcheck = true;
    if (/\bcurl\b[^|]*\|\s*(?:sh|bash)\b/i.test(line)) {
      findings.push({ rule: "curl_pipe_shell", severity: "error", line: idx + 1, message: "Piping remote scripts to a shell is unsafe" });
    }
    if (/\bENV\s+\w*(?:PASSWORD|SECRET|TOKEN|API_KEY)\w*\s*[= ]\s*\S+/i.test(line)) {
      findings.push({ rule: "secret_in_env", severity: "error", line: idx + 1, message: "Do not bake secrets into image ENV" });
    }
  });

  if (!hasUser) findings.push({ rule: "runs_as_root", severity: "warning", line: 0, message: "No non-root USER instruction found" });
  if (!hasHealthcheck) findings.push({ rule: "missing_healthcheck", severity: "warning", line: 0, message: "No HEALTHCHECK instruction found" });
  return { passed: !findings.some((f) => f.severity === "error"), findings };
}

// --- 70. Live HTTP Security Header Auditor ---
export interface HeaderAuditResult {
  url: string;
  status: number;
  scorePct: number;
  present: string[];
  missing: string[];
  warnings: string[];
}

const RECOMMENDED_HEADERS = [
  "content-security-policy",
  "x-content-type-options",
  "x-frame-options",
  "referrer-policy",
  "strict-transport-security",
];

export async function auditHttpSecurityHeaders(url: string, timeoutMs = 5000): Promise<HeaderAuditResult> {
  const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  const isHttps = url.toLowerCase().startsWith("https://");
  const expected = isHttps ? RECOMMENDED_HEADERS : RECOMMENDED_HEADERS.filter((h) => h !== "strict-transport-security");
  const present = expected.filter((h) => res.headers.has(h));
  const missing = expected.filter((h) => !res.headers.has(h));
  const warnings: string[] = [];
  const acao = res.headers.get("access-control-allow-origin");
  if (acao === "*") warnings.push("Access-Control-Allow-Origin is '*' (any origin may read responses)");
  const server = res.headers.get("server");
  if (server && /\d/.test(server)) warnings.push(`Server header discloses version: "${server}"`);
  await res.body?.cancel();
  return {
    url,
    status: res.status,
    scorePct: Math.round((present.length / expected.length) * 100),
    present,
    missing,
    warnings,
  };
}

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

// ---------------------------------------------------------------------------
// 6. Natural-Language / Voice Command Intent Parser (EN + PT)
// ---------------------------------------------------------------------------

export interface VoiceCommandIntent {
  action:
    | "run_evals"
    | "validate_project"
    | "open_mission_control"
    | "run_tests"
    | "git_review"
    | "create_snapshot"
    | "distill_capture"
    | "start_dvr"
    | "open_a2ui"
    | "unknown";
  confidence: number;
  cliCommand?: string;
  studioWorkspace?: string;
  rawText: string;
}

const VOICE_PATTERNS: Array<{
  re: RegExp;
  action: VoiceCommandIntent["action"];
  cliCommand?: string;
  studioWorkspace?: string;
}> = [
  { re: /\b(run\s+evals?|rodar\s+evals?|avaliar\s+agente|executar\s+avalia)/i, action: "run_evals", cliCommand: "aide eval", studioWorkspace: "evals" },
  { re: /\b(validate|validar\s+projeto|checar\s+schema|check\s+project)/i, action: "validate_project", cliCommand: "aide validate", studioWorkspace: "validate" },
  { re: /\b(mission\s+control|agent\s+office|escrit[oó]rio\s+3d|abrir\s+miss[aã]o|miss[oõ]es)/i, action: "open_mission_control", cliCommand: "aide mission drivers", studioWorkspace: "mission" },
  { re: /\b(run\s+tests?|rodar\s+testes?|executar\s+testes?)/i, action: "run_tests", cliCommand: "npm test" },
  { re: /\b(review\s+(git\s+)?diff|revisar\s+(pr|diff|c[oó]digo)|code\s+review)/i, action: "git_review", cliCommand: "aide review-diff" },
  { re: /\b(backup|snapshot|criar\s+snapshot|salvar\s+backup)/i, action: "create_snapshot", cliCommand: "aide snapshot create" },
  { re: /\b(distill|destilar|capturar\s+sft|treinar\s+slm)/i, action: "distill_capture", cliCommand: "aide distill stats" },
  { re: /\b(dvr|gravar\s+sess[aã]o|record\s+session|replay|time\s*travel)/i, action: "start_dvr", cliCommand: "aide dvr list" },
  { re: /\b(a2ui|widget|generative\s+canvas)/i, action: "open_a2ui", cliCommand: "aide a2ui list", studioWorkspace: "mission" },
];

export function parseVoiceCommand(text: string): VoiceCommandIntent {
  const clean = text.trim();
  for (const p of VOICE_PATTERNS) {
    if (p.re.test(clean)) {
      return {
        action: p.action,
        confidence: 0.92,
        cliCommand: p.cliCommand,
        studioWorkspace: p.studioWorkspace,
        rawText: clean,
      };
    }
  }
  return { action: "unknown", confidence: 0, rawText: clean };
}

// ---------------------------------------------------------------------------
// 7. Automated Git Diff PR Reviewer
// ---------------------------------------------------------------------------

export interface DiffReviewComment {
  file: string;
  line: number;
  severity: "error" | "warning" | "info";
  rule: string;
  message: string;
}

export interface GitDiffReviewReport {
  verdict: "UNAVAILABLE" | "NO_ADDITIONS" | "APPROVE" | "COMMENT" | "REQUEST_CHANGES";
  filesReviewed: number;
  addedLines: number;
  comments: DiffReviewComment[];
}

const DIFF_RULES: Array<{ rule: string; severity: DiffReviewComment["severity"]; re: RegExp; message: string }> = [
  {
    rule: "hardcoded-secret",
    severity: "error",
    re: /(api[_-]?key|secret|password|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}["']|hf_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}/i,
    message: "Potential hardcoded credential/token detected in added line; move to SecretStore or env var.",
  },
  {
    rule: "unsafe-eval",
    severity: "error",
    re: /\b(eval|exec)\s*\(|new\s+Function\s*\(/,
    message: "Dynamic code execution (`eval`/`exec`/`new Function`) introduces injection risk.",
  },
  {
    rule: "debug-leak",
    severity: "warning",
    re: /\b(debugger;|pdb\.set_trace\(\)|console\.log\(["']DEBUG)/,
    message: "Debug statement detected in diff; remove before merging.",
  },
  {
    rule: "todo-marker",
    severity: "info",
    re: /\b(TODO|FIXME|XXX)\b/,
    message: "Unresolved TODO/FIXME marker introduced.",
  },
];

/**
 * Reviews a unified `git diff` string (or runs `git diff` directly inside `rootDir`)
 * and emits actionable inline PR comments + verdict.
 */
export function reviewGitDiff(input: { diffText?: string; rootDir?: string }): GitDiffReviewReport {
  let diffText = input.diffText;
  if (diffText === undefined && input.rootDir) {
    try {
      const read = (flags: string[]) =>
        execFileSync("git", ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--unified=0", ...flags, "--"], {
          cwd: path.resolve(input.rootDir!),
          encoding: "utf8",
          timeout: 10_000,
          stdio: ["ignore", "pipe", "pipe"],
        });
      // A working-tree edit may undo a staged change. Evaluate both independently.
      diffText = [read(["--cached"]), read([])].join("\n");
    } catch {
      // Never treat a failed or truncated read as a clean diff.
    }
  }
  if (diffText === undefined) {
    return { verdict: "UNAVAILABLE", filesReviewed: 0, addedLines: 0, comments: [] };
  }

  const comments: DiffReviewComment[] = [];
  const files = new Set<string>();
  let currentFile = "unknown";
  let currentLine = 0;
  let addedLines = 0;

  for (const rawLine of (diffText ?? "").split("\n")) {
    if (rawLine.startsWith("+++ b/")) {
      currentFile = rawLine.slice(6).trim();
      files.add(currentFile);
      continue;
    }
    const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      currentLine = Number(hunkMatch[1]);
      continue;
    }
    if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      const code = rawLine.slice(1);
      addedLines++;
      for (const r of DIFF_RULES) {
        if (r.re.test(code)) {
          comments.push({
            file: currentFile,
            line: currentLine || 1,
            severity: r.severity,
            rule: r.rule,
            message: r.message,
          });
        }
      }
      currentLine++;
    } else if (!rawLine.startsWith("-")) {
      currentLine++;
    }
  }

  const hasError = comments.some((c) => c.severity === "error");
  const hasWarn = comments.some((c) => c.severity === "warning");
  const verdict = !addedLines ? "NO_ADDITIONS" : hasError ? "REQUEST_CHANGES" : hasWarn ? "COMMENT" : "APPROVE";

  return {
    verdict,
    filesReviewed: files.size,
    addedLines,
    comments,
  };
}

// ---------------------------------------------------------------------------
// 8. Codebase Dependency & Blast-Radius Graph
// ---------------------------------------------------------------------------

export interface BlastRadiusReport {
  targetFile: string;
  directDependents: string[];
  transitiveDependents: string[];
  recommendedTests: string[];
  cycles: string[][];
  totalFilesScanned: number;
}

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "target", ".aide", "__pycache__", ".venv", "site"]);

function walkSourceFiles(rootDir: string, dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSourceFiles(rootDir, full, out);
    else if (/\.(ts|tsx|js|mjs|cjs|py)$/.test(entry.name)) {
      out.push(path.relative(rootDir, full).replace(/\\/g, "/"));
    }
  }
}

function extractRelativeImports(content: string, fromRel: string): string[] {
  const imports: string[] = [];
  const dir = path.posix.dirname(fromRel);
  const jsRe = /(?:import|export)\s+[^'"]*?from\s+["'](\.[^"']+)["']|require\s*\(\s*["'](\.[^"']+)["']\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = jsRe.exec(content)) !== null) {
    const spec = m[1] || m[2];
    if (spec) imports.push(path.posix.normalize(path.posix.join(dir, spec)));
  }
  const pyRe = /^from\s+(\.[a-zA-Z0-9_.]*)\s+import\b/gm;
  while ((m = pyRe.exec(content)) !== null) {
    const mod = m[1].replace(/^\.+/, "").replace(/\./g, "/");
    if (mod) imports.push(path.posix.normalize(path.posix.join(dir, `${mod}.py`)));
  }
  return imports;
}

/**
 * Scans real JS/TS/Python imports in `rootDir` and computes the transitive blast radius
 * of changing `targetRelPath`, plus any circular dependencies.
 */
export function analyzeBlastRadius(rootDir: string, targetRelPath: string): BlastRadiusReport {
  const root = path.resolve(rootDir);
  const files: string[] = [];
  walkSourceFiles(root, root, files);
  const fileSet = new Set(files);

  const resolveImport = (candidate: string): string | null => {
    const variants = [
      candidate,
      candidate.replace(/\.js$/, ".ts"),
      `${candidate}.ts`,
      `${candidate}.js`,
      `${candidate}.mjs`,
      `${candidate}.py`,
      `${candidate}/index.ts`,
      `${candidate}/index.js`,
    ];
    for (const v of variants) {
      if (fileSet.has(v)) return v;
    }
    return null;
  };

  const forward = new Map<string, string[]>();
  const reverse = new Map<string, string[]>();

  for (const f of files) {
    const content = fs.readFileSync(path.join(root, f), "utf8");
    const deps: string[] = [];
    for (const rawImp of extractRelativeImports(content, f)) {
      const resolved = resolveImport(rawImp);
      if (resolved && resolved !== f) {
        deps.push(resolved);
        const rev = reverse.get(resolved) ?? [];
        if (!rev.includes(f)) rev.push(f);
        reverse.set(resolved, rev);
      }
    }
    forward.set(f, deps);
  }

  const normalizedTarget = targetRelPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const directDependents = (reverse.get(normalizedTarget) ?? []).sort();

  const visited = new Set<string>();
  const queue = [...directDependents];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const dep of reverse.get(cur) ?? []) {
      if (!visited.has(dep) && dep !== normalizedTarget) queue.push(dep);
    }
  }
  const transitiveDependents = [...visited].sort();
  const recommendedTests = transitiveDependents.filter((f) => /test|spec/i.test(f));

  // Simple 2-node/3-node cycle detection via DFS
  const cycles: string[][] = [];
  const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];
  function dfs(node: string): void {
    state.set(node, 1);
    stack.push(node);
    for (const next of forward.get(node) ?? []) {
      const st = state.get(next) ?? 0;
      if (st === 1) {
        const idx = stack.indexOf(next);
        if (idx >= 0 && cycles.length < 10) cycles.push([...stack.slice(idx), next]);
      } else if (st === 0) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }
  for (const f of files) {
    if ((state.get(f) ?? 0) === 0) dfs(f);
  }

  return {
    targetFile: normalizedTarget,
    directDependents,
    transitiveDependents,
    recommendedTests,
    cycles,
    totalFilesScanned: files.length,
  };
}

// ---------------------------------------------------------------------------
// 9. Mobile Companion Signed One-Time Pairing Token
// ---------------------------------------------------------------------------

export interface MobilePairingPayload {
  token: string;
  deepLinkUrl: string;
  expiresAt: string;
  scopes: string[];
}

export function createMobilePairingToken(input: {
  studioUrl: string;
  secret: string;
  ttlSeconds?: number;
  scopes?: string[];
}): MobilePairingPayload {
  const ttl = Math.max(30, Math.min(input.ttlSeconds ?? 300, 3600));
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const nonce = crypto.randomBytes(8).toString("hex");
  const scopes = input.scopes?.length ? input.scopes : ["read:runs", "approve:hitl", "launch:mission"];
  const body = Buffer.from(JSON.stringify({ exp, nonce, scopes })).toString("base64url");
  const sig = crypto.createHmac("sha256", input.secret).update(body).digest("base64url");
  const token = `${body}.${sig}`;
  const sep = input.studioUrl.includes("?") ? "&" : "?";
  return {
    token,
    deepLinkUrl: `${input.studioUrl}${sep}mobilePair=${encodeURIComponent(token)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    scopes,
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function verifyMobilePairingToken(
  token: string,
  secret: string
): { valid: boolean; scopes?: string[]; reason?: string } {
  const parts = token.split(".");
  if (parts.length !== 2) return { valid: false, reason: "Malformed pairing token" };
  const [body, sig] = parts;
  const expected = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { valid: false, reason: "Invalid HMAC signature" };
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { exp: number; scopes: string[] };
    if (Date.now() / 1000 > parsed.exp) return { valid: false, reason: "Pairing token expired" };
    return { valid: true, scopes: parsed.scopes };
  } catch {
    return { valid: false, reason: "Corrupted pairing payload" };
  }
}

// ---------------------------------------------------------------------------
// 10. Execution Flamegraph & Trace Waterfall Exporter
// ---------------------------------------------------------------------------

export interface TraceSpanInput {
  name: string;
  parent?: string;
  durationMs: number;
  startOffsetMs?: number;
}

export interface FlamegraphReport {
  totalDurationMs: number;
  bottleneck: { name: string; durationMs: number; sharePct: number } | null;
  collapsedStacks: string;
  waterfall: Array<{ name: string; startOffsetMs: number; durationMs: number; sharePct: number }>;
}

/**
 * Converts agent/flow execution spans into collapsed stack format (Speedscope / flamegraph.pl)
 * and a JSON waterfall with automatic critical-path bottleneck detection.
 */
export function buildTraceFlamegraph(spans: TraceSpanInput[]): FlamegraphReport {
  const totalDurationMs = Math.max(
    1,
    spans.reduce((acc, s) => acc + Math.max(0, s.durationMs), 0)
  );
  let cursor = 0;
  const collapsedLines: string[] = [];
  const waterfall: FlamegraphReport["waterfall"] = [];
  let bottleneck: FlamegraphReport["bottleneck"] = null;

  for (const s of spans) {
    const dur = Math.max(0, Math.round(s.durationMs));
    const startOffsetMs = typeof s.startOffsetMs === "number" ? s.startOffsetMs : cursor;
    cursor = startOffsetMs + dur;
    const sharePct = Number(((dur / totalDurationMs) * 100).toFixed(1));
    const stack = s.parent ? `${s.parent};${s.name}` : s.name;
    collapsedLines.push(`${stack} ${Math.max(1, dur)}`);
    waterfall.push({ name: s.name, startOffsetMs, durationMs: dur, sharePct });
    if (!bottleneck || dur > bottleneck.durationMs) {
      bottleneck = { name: s.name, durationMs: dur, sharePct };
    }
  }

  return {
    totalDurationMs,
    bottleneck,
    collapsedStacks: collapsedLines.join("\n"),
    waterfall,
  };
}

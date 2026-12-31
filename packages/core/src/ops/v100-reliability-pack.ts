import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

// ---------------------------------------------------------------------------
// 1. Plugin Trust & SHA-256 Integrity Policy (#60)
// ---------------------------------------------------------------------------

export interface TrustedPluginEntry {
  pluginId: string;
  sha256: string;
  trustedAt: string;
  trustedBy: string;
}

export interface PluginTrustCheck {
  pluginId: string;
  trusted: boolean;
  actualSha256: string;
  expectedSha256?: string;
  reason?: string;
}

function trustStorePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "trusted-plugins.json");
}

function hashPluginDir(pluginDir: string): string {
  const abs = path.resolve(pluginDir);
  const hash = crypto.createHash("sha256");
  for (const name of ["plugin.json", "index.mjs", "index.js"]) {
    const f = path.join(abs, name);
    if (fs.existsSync(f)) {
      hash.update(name + "\n");
      hash.update(fs.readFileSync(f));
    }
  }
  return hash.digest("hex");
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function trustPluginHash(
  rootDir: string,
  pluginId: string,
  pluginDir: string,
  trustedBy = "user"
): TrustedPluginEntry {
  const storeFile = trustStorePath(rootDir);
  const existing: Record<string, TrustedPluginEntry> = fs.existsSync(storeFile)
    ? (JSON.parse(fs.readFileSync(storeFile, "utf8")) as Record<string, TrustedPluginEntry>)
    : {};
  const entry: TrustedPluginEntry = {
    pluginId,
    sha256: hashPluginDir(pluginDir),
    trustedAt: new Date().toISOString(),
    trustedBy,
  };
  existing[pluginId] = entry;
  fs.mkdirSync(path.dirname(storeFile), { recursive: true });
  fs.writeFileSync(storeFile, JSON.stringify(existing, null, 2), "utf8");
  return entry;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function verifyPluginTrust(
  rootDir: string,
  pluginId: string,
  pluginDir: string
): PluginTrustCheck {
  const actualSha256 = hashPluginDir(pluginDir);
  const storeFile = trustStorePath(rootDir);
  if (!fs.existsSync(storeFile)) {
    return { pluginId, trusted: false, actualSha256, reason: "Plugin is not in .aide/trusted-plugins.json" };
  }
  const store = JSON.parse(fs.readFileSync(storeFile, "utf8")) as Record<string, TrustedPluginEntry>;
  const rec = store[pluginId];
  if (!rec) {
    return { pluginId, trusted: false, actualSha256, reason: `Plugin "${pluginId}" has not been trusted yet` };
  }
  if (rec.sha256 !== actualSha256) {
    return {
      pluginId,
      trusted: false,
      actualSha256,
      expectedSha256: rec.sha256,
      reason: "Plugin SHA-256 digest changed since approval (possible tampering)",
    };
  }
  return { pluginId, trusted: true, actualSha256, expectedSha256: rec.sha256 };
}

// ---------------------------------------------------------------------------
// 2. Bounded Agent Harness Loop & Infinite-Oscillation Breaker (#94)
// ---------------------------------------------------------------------------

export interface HarnessStepResult {
  actionKey: string;
  output: string;
  done?: boolean;
}

export interface BoundedLoopReport {
  status: "completed" | "loop_detected" | "max_iterations" | "timeout";
  iterations: number;
  durationMs: number;
  trace: Array<{ step: number; actionKey: string; output: string }>;
}

/**
 * Executes a real bounded agent loop with max-iterations, wall-clock timeout,
 * and consecutive duplicate-action loop breaking (#94).
 */
export async function runBoundedAgentLoop(input: {
  maxIterations?: number;
  timeoutMs?: number;
  maxConsecutiveDuplicates?: number;
  stepFn: (stepIndex: number) => Promise<HarnessStepResult> | HarnessStepResult;
}): Promise<BoundedLoopReport> {
  const maxIter = Math.max(1, input.maxIterations ?? 8);
  const timeoutMs = Math.max(50, input.timeoutMs ?? 30_000);
  const maxDup = Math.max(2, input.maxConsecutiveDuplicates ?? 2);
  const start = Date.now();
  const trace: BoundedLoopReport["trace"] = [];
  let lastAction = "";
  let dupStreak = 0;

  for (let i = 1; i <= maxIter; i++) {
    if (Date.now() - start > timeoutMs) {
      return { status: "timeout", iterations: i - 1, durationMs: Date.now() - start, trace };
    }
    const res = await input.stepFn(i);
    trace.push({ step: i, actionKey: res.actionKey, output: res.output });
    if (res.done) {
      return { status: "completed", iterations: i, durationMs: Date.now() - start, trace };
    }
    if (res.actionKey === lastAction) {
      dupStreak++;
      if (dupStreak >= maxDup) {
        return { status: "loop_detected", iterations: i, durationMs: Date.now() - start, trace };
      }
    } else {
      lastAction = res.actionKey;
      dupStreak = 1;
    }
  }
  return { status: "max_iterations", iterations: maxIter, durationMs: Date.now() - start, trace };
}

// ---------------------------------------------------------------------------
// 3. Guided Onboarding Readiness Inspector (#71)
// ---------------------------------------------------------------------------

export interface OnboardingCheckItem {
  id: string;
  label: string;
  passed: boolean;
  hint?: string;
}

export interface OnboardingReadinessReport {
  readyPct: number;
  checks: OnboardingCheckItem[];
}

export function evaluateOnboardingReadiness(rootDir: string): OnboardingReadinessReport {
  const root = path.resolve(rootDir);
  const hasManifest = fs.existsSync(path.join(root, "aide.yaml"));
  const hasGit = fs.existsSync(path.join(root, ".git"));
  const hasPython = spawnSync("python3", ["--version"], { encoding: "utf8", timeout: 3000 }).status === 0;
  const hasNode = spawnSync(process.execPath, ["--version"], { encoding: "utf8", timeout: 3000 }).status === 0;
  const hasOllama = spawnSync("ollama", ["--version"], { encoding: "utf8", timeout: 3000 }).status === 0;

  const checks: OnboardingCheckItem[] = [
    { id: "git", label: "Git repository initialized", passed: hasGit, hint: "Run `git init` in your project folder." },
    { id: "manifest", label: "aide.yaml manifest present", passed: hasManifest, hint: "Run `aide init` to create a project manifest." },
    { id: "node", label: "Node.js runtime available", passed: hasNode },
    { id: "python", label: "Python 3 runtime available", passed: hasPython },
    { id: "ollama", label: "Local Ollama runtime detected", passed: hasOllama, hint: "Install Ollama for zero-egress local SLM execution." },
  ];
  const passedCount = checks.filter((c) => c.passed).length;
  return {
    readyPct: Math.round((passedCount / checks.length) * 100),
    checks,
  };
}

// ---------------------------------------------------------------------------
// 4. Token & Cost Circuit Breaker
// ---------------------------------------------------------------------------

export class TokenBudgetCircuitBreaker {
  private usedTokens = 0;
  private usedUsd = 0;

  constructor(
    private readonly maxTokens: number,
    private readonly maxUsd: number
  ) {}

  record(tokens: number, costUsd = 0): { allowed: boolean; trippedReason?: string; usedTokens: number; usedUsd: number } {
    this.usedTokens += Math.max(0, tokens);
    this.usedUsd = Number((this.usedUsd + Math.max(0, costUsd)).toFixed(6));
    if (this.usedTokens > this.maxTokens) {
      return {
        allowed: false,
        trippedReason: `Token budget exceeded (${this.usedTokens} > ${this.maxTokens})`,
        usedTokens: this.usedTokens,
        usedUsd: this.usedUsd,
      };
    }
    if (this.usedUsd > this.maxUsd) {
      return {
        allowed: false,
        trippedReason: `USD cost budget exceeded ($${this.usedUsd} > $${this.maxUsd})`,
        usedTokens: this.usedTokens,
        usedUsd: this.usedUsd,
      };
    }
    return { allowed: true, usedTokens: this.usedTokens, usedUsd: this.usedUsd };
  }
}

// ---------------------------------------------------------------------------
// 5. Golden Prompt Snapshot Regression Tester
// ---------------------------------------------------------------------------

export function checkPromptSnapshot(
  rootDir: string,
  snapshotName: string,
  renderedPrompt: string,
  update = false
): { matched: boolean; created?: boolean; snapshotPath: string; expectedHash: string; actualHash: string } {
  const safe = snapshotName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const snapDir = path.join(path.resolve(rootDir), ".aide", "snapshots", "prompts");
  const snapFile = path.join(snapDir, `${safe}.txt`);
  const actualHash = crypto.createHash("sha256").update(renderedPrompt).digest("hex");

  if (!fs.existsSync(snapFile) || update) {
    fs.mkdirSync(snapDir, { recursive: true });
    fs.writeFileSync(snapFile, renderedPrompt, "utf8");
    return { matched: true, created: true, snapshotPath: snapFile, expectedHash: actualHash, actualHash };
  }

  const expected = fs.readFileSync(snapFile, "utf8");
  const expectedHash = crypto.createHash("sha256").update(expected).digest("hex");
  return {
    matched: expectedHash === actualHash,
    snapshotPath: snapFile,
    expectedHash,
    actualHash,
  };
}

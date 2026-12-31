import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// 1. Prompt A/B Regression Matrix
// ---------------------------------------------------------------------------

export interface PromptAbAssertion {
  contains?: string[];
  notContains?: string[];
  regex?: string;
  maxLength?: number;
  jsonValid?: boolean;
}

export interface PromptAbCase {
  id: string;
  outputA: string;
  outputB: string;
  assert: PromptAbAssertion;
}

export interface PromptAbReport {
  totalCases: number;
  passA: number;
  passB: number;
  winRateA: number;
  winRateB: number;
  winner: "A" | "B" | "TIE";
  cases: Array<{ id: string; passedA: boolean; passedB: boolean; failuresA: string[]; failuresB: string[] }>;
}

function evaluateAssertion(output: string, a: PromptAbAssertion): string[] {
  const failures: string[] = [];
  for (const needle of a.contains ?? []) {
    if (!output.includes(needle)) failures.push(`missing "${needle}"`);
  }
  for (const forbidden of a.notContains ?? []) {
    if (output.includes(forbidden)) failures.push(`contains forbidden "${forbidden}"`);
  }
  if (a.regex && !new RegExp(a.regex, "i").test(output)) {
    failures.push(`regex /${a.regex}/i did not match`);
  }
  if (typeof a.maxLength === "number" && output.length > a.maxLength) {
    failures.push(`length ${output.length} > maxLength ${a.maxLength}`);
  }
  if (a.jsonValid) {
    try {
      JSON.parse(output);
    } catch {
      failures.push("invalid JSON");
    }
  }
  return failures;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function runPromptAbMatrix(cases: PromptAbCase[]): PromptAbReport {
  let passA = 0;
  let passB = 0;
  const results = cases.map((c) => {
    const failuresA = evaluateAssertion(c.outputA, c.assert);
    const failuresB = evaluateAssertion(c.outputB, c.assert);
    const passedA = failuresA.length === 0;
    const passedB = failuresB.length === 0;
    if (passedA) passA++;
    if (passedB) passB++;
    return { id: c.id, passedA, passedB, failuresA, failuresB };
  });
  const total = Math.max(1, cases.length);
  const winRateA = Number(((passA / total) * 100).toFixed(1));
  const winRateB = Number(((passB / total) * 100).toFixed(1));
  const winner = passA > passB ? "A" : passB > passA ? "B" : "TIE";
  return { totalCases: cases.length, passA, passB, winRateA, winRateB, winner, cases: results };
}

// ---------------------------------------------------------------------------
// 2. Context Window Budget Planner
// ---------------------------------------------------------------------------

export interface ContextBudgetBlock {
  id: string;
  role: "system" | "rules" | "rag" | "history" | "tools";
  content: string;
  priority: number; // higher kept first
  pinned?: boolean;
}

export interface ContextBudgetPlan {
  maxTokens: number;
  usedTokens: number;
  utilizationPct: number;
  keptIds: string[];
  droppedIds: string[];
}

export function estimateTokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function planContextBudget(blocks: ContextBudgetBlock[], maxTokens: number): ContextBudgetPlan {
  const pinned = blocks.filter((b) => b.pinned);
  const flexible = blocks.filter((b) => !b.pinned).sort((a, b) => b.priority - a.priority);

  let usedTokens = 0;
  const keptIds: string[] = [];
  const droppedIds: string[] = [];

  for (const b of pinned) {
    usedTokens += estimateTokenCount(b.content);
    keptIds.push(b.id);
  }
  for (const b of flexible) {
    const t = estimateTokenCount(b.content);
    if (usedTokens + t <= maxTokens) {
      usedTokens += t;
      keptIds.push(b.id);
    } else {
      droppedIds.push(b.id);
    }
  }

  return {
    maxTokens,
    usedTokens,
    utilizationPct: Number(((usedTokens / Math.max(1, maxTokens)) * 100).toFixed(1)),
    keptIds,
    droppedIds,
  };
}

// ---------------------------------------------------------------------------
// 3. Agent Tool-Call Schema Validator & Coercer
// ---------------------------------------------------------------------------

export interface ToolParamSchema {
  name: string;
  type: "string" | "number" | "boolean" | "array" | "object";
  required?: boolean;
  enum?: Array<string | number>;
}

export interface ToolValidationResult {
  valid: boolean;
  coercedArgs: Record<string, unknown>;
  errors: string[];
  coercions: string[];
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function validateToolCallArgs(
  rawArgs: Record<string, unknown>,
  schema: ToolParamSchema[]
): ToolValidationResult {
  const coercedArgs: Record<string, unknown> = { ...rawArgs };
  const errors: string[] = [];
  const coercions: string[] = [];

  for (const param of schema) {
    const val = coercedArgs[param.name];
    if (val === undefined || val === null) {
      if (param.required) errors.push(`Missing required parameter "${param.name}"`);
      continue;
    }

    if (param.type === "number" && typeof val === "string" && val.trim() !== "" && !Number.isNaN(Number(val))) {
      coercedArgs[param.name] = Number(val);
      coercions.push(`${param.name}: string -> number`);
    } else if (param.type === "boolean" && typeof val === "string" && /^(true|false)$/i.test(val.trim())) {
      coercedArgs[param.name] = val.trim().toLowerCase() === "true";
      coercions.push(`${param.name}: string -> boolean`);
    } else if (param.type === "string" && (typeof val === "number" || typeof val === "boolean")) {
      coercedArgs[param.name] = String(val);
      coercions.push(`${param.name}: ${typeof val} -> string`);
    }

    const finalVal = coercedArgs[param.name];
    const typeOk =
      param.type === "array"
        ? Array.isArray(finalVal)
        : param.type === "object"
        ? typeof finalVal === "object" && !Array.isArray(finalVal)
        : typeof finalVal === param.type;

    if (!typeOk) {
      errors.push(`Parameter "${param.name}" expected ${param.type}, got ${Array.isArray(finalVal) ? "array" : typeof finalVal}`);
    } else if (param.enum && !param.enum.includes(finalVal as string | number)) {
      errors.push(`Parameter "${param.name}" must be one of [${param.enum.join(", ")}]`);
    }
  }

  return { valid: errors.length === 0, coercedArgs, errors, coercions };
}

// ---------------------------------------------------------------------------
// 4. Deterministic PII Vault & Reversible Pseudonymizer
// ---------------------------------------------------------------------------

export class PiiPseudonymizer {
  private readonly forward = new Map<string, string>();
  private readonly reverse = new Map<string, string>();
  private counters: Record<string, number> = {};

  private replacePattern(text: string, re: RegExp, tag: string): string {
    return text.replace(re, (match) => {
      const existing = this.forward.get(match);
      if (existing) return existing;
      const n = (this.counters[tag] ?? 0) + 1;
      this.counters[tag] = n;
      const token = `<${tag}_${n}>`;
      this.forward.set(match, token);
      this.reverse.set(token, match);
      return token;
    });
  }

  anonymize(text: string): { text: string; replacements: number } {
    const before = this.forward.size;
    let out = text;
    out = this.replacePattern(out, /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "EMAIL");
    out = this.replacePattern(out, /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, "CPF");
    out = this.replacePattern(out, /\b\d{3}-\d{2}-\d{4}\b/g, "SSN");
    out = this.replacePattern(out, /\b(?:sk-[A-Za-z0-9]{16,}|hf_[A-Za-z0-9]{16,})\b/g, "SECRET");
    return { text: out, replacements: this.forward.size - before };
  }

  restore(text: string): string {
    let out = text;
    for (const [token, original] of this.reverse.entries()) {
      out = out.split(token).join(original);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// 5. Multi-Agent Consensus / Quorum Voter
// ---------------------------------------------------------------------------

export interface AgentVoteInput {
  agentId: string;
  answer: string;
  weight?: number;
}

export interface AgentQuorumResult {
  consensusReached: boolean;
  winningAnswer: string;
  agreementPct: number;
  needsHumanReview: boolean;
  breakdown: Array<{ answer: string; score: number; agents: string[] }>;
}

export function evaluateAgentQuorum(votes: AgentVoteInput[], thresholdPct = 60): AgentQuorumResult {
  const buckets = new Map<string, { answer: string; score: number; agents: string[] }>();
  let totalWeight = 0;

  for (const v of votes) {
    const w = Math.max(0.1, v.weight ?? 1);
    totalWeight += w;
    const key = v.answer.trim().toLowerCase();
    const cur = buckets.get(key) ?? { answer: v.answer.trim(), score: 0, agents: [] };
    cur.score += w;
    cur.agents.push(v.agentId);
    buckets.set(key, cur);
  }

  const breakdown = [...buckets.values()].sort((a, b) => b.score - a.score);
  const top = breakdown[0] ?? { answer: "", score: 0, agents: [] };
  const agreementPct = totalWeight > 0 ? Number(((top.score / totalWeight) * 100).toFixed(1)) : 0;
  const consensusReached = agreementPct >= thresholdPct && votes.length > 0;

  return {
    consensusReached,
    winningAnswer: top.answer,
    agreementPct,
    needsHumanReview: !consensusReached,
    breakdown,
  };
}

// ---------------------------------------------------------------------------
// 6. Artifact Provenance & C2PA-Style Manifest Signer
// ---------------------------------------------------------------------------

export interface ArtifactProvenanceManifest {
  apiVersion: "aide-provenance/v1";
  filePath: string;
  sha256: string;
  bytes: number;
  model: string;
  promptHash: string;
  createdAt: string;
  signature: string;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function signArtifactManifest(input: {
  filePath: string;
  model: string;
  prompt: string;
  signingSecret: string;
}): ArtifactProvenanceManifest {
  const abs = path.resolve(input.filePath);
  const buf = fs.readFileSync(abs);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const promptHash = crypto.createHash("sha256").update(input.prompt).digest("hex");
  const createdAt = new Date().toISOString();
  const payload = `${path.basename(abs)}|${sha256}|${buf.length}|${input.model}|${promptHash}|${createdAt}`;
  const signature = crypto.createHmac("sha256", input.signingSecret).update(payload).digest("hex");

  return {
    apiVersion: "aide-provenance/v1",
    filePath: path.basename(abs),
    sha256,
    bytes: buf.length,
    model: input.model,
    promptHash,
    createdAt,
    signature,
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function verifyArtifactManifest(
  manifest: ArtifactProvenanceManifest,
  actualFilePath: string,
  signingSecret: string
): { valid: boolean; reason?: string } {
  const buf = fs.readFileSync(path.resolve(actualFilePath));
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  if (sha256 !== manifest.sha256) return { valid: false, reason: "File SHA-256 mismatch (artifact modified)" };
  const payload = `${manifest.filePath}|${manifest.sha256}|${manifest.bytes}|${manifest.model}|${manifest.promptHash}|${manifest.createdAt}`;
  const expected = crypto.createHmac("sha256", signingSecret).update(payload).digest("hex");
  const a = Buffer.from(manifest.signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "Invalid provenance HMAC signature" };
  }
  return { valid: true };
}

// ---------------------------------------------------------------------------
// 7. Live SLA & Error-Budget Burn-Rate Calculator
// ---------------------------------------------------------------------------

export interface SlaBurnRateReport {
  sloTargetPct: number;
  observedAvailabilityPct: number;
  errorBudgetRemainingPct: number;
  burnRate: number;
  status: "healthy" | "warning" | "critical";
}

export function computeSlaBurnRate(input: {
  totalRequests: number;
  failedRequests: number;
  sloTargetPct?: number;
}): SlaBurnRateReport {
  const slo = input.sloTargetPct ?? 99.5;
  const total = Math.max(1, input.totalRequests);
  const failed = Math.max(0, Math.min(total, input.failedRequests));
  const errorRate = failed / total;
  const allowedErrorRate = Math.max(0.0001, (100 - slo) / 100);
  const observedAvailabilityPct = Number((((total - failed) / total) * 100).toFixed(3));
  const burnRate = Number((errorRate / allowedErrorRate).toFixed(2));
  const errorBudgetRemainingPct = Number(Math.max(0, (1 - errorRate / allowedErrorRate) * 100).toFixed(1));
  const status = burnRate >= 5 ? "critical" : burnRate >= 2 ? "warning" : "healthy";

  return {
    sloTargetPct: slo,
    observedAvailabilityPct,
    errorBudgetRemainingPct,
    burnRate,
    status,
  };
}

// ---------------------------------------------------------------------------
// 8. Conventional Commit Synthesizer
// ---------------------------------------------------------------------------

export interface ConventionalCommitDraft {
  type: "feat" | "fix" | "docs" | "test" | "refactor" | "chore";
  scope?: string;
  subject: string;
  header: string;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function synthesizeConventionalCommit(changedFiles: string[], diffSummary = ""): ConventionalCommitDraft {
  const allDocs = changedFiles.length > 0 && changedFiles.every((f) => /\.md$|docs\//i.test(f));
  const allTests = changedFiles.length > 0 && changedFiles.every((f) => /test|spec/i.test(f));
  const hasFix = /\b(fix|bug|patch|error|crash|hotfix)\b/i.test(diffSummary);
  const hasRefactor = /\b(refactor|cleanup|rename|extract)\b/i.test(diffSummary);

  const type: ConventionalCommitDraft["type"] = allDocs
    ? "docs"
    : allTests
    ? "test"
    : hasFix
    ? "fix"
    : hasRefactor
    ? "refactor"
    : changedFiles.some((f) => /packages\/core|packages\/studio|crates\//i.test(f))
    ? "feat"
    : "chore";

  const scope = changedFiles.some((f) => f.startsWith("crates/"))
    ? "rust"
    : changedFiles.some((f) => f.startsWith("packages/studio/"))
    ? "studio"
    : changedFiles.some((f) => f.startsWith("packages/core/"))
    ? "core"
    : undefined;

  const subject =
    diffSummary.trim() ||
    `update ${changedFiles.slice(0, 3).map((f) => path.basename(f)).join(", ") || "workspace"}`;
  const header = scope ? `${type}(${scope}): ${subject}` : `${type}: ${subject}`;
  return { type, scope, subject, header };
}

// ---------------------------------------------------------------------------
// 9. Workspace .env vs .env.example Drift Checker (Secret-Safe)
// ---------------------------------------------------------------------------

export interface EnvDriftReport {
  inSync: boolean;
  missingKeys: string[];
  emptyKeys: string[];
  extraKeys: string[];
}

function parseEnvKeys(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    map.set(key, val);
  }
  return map;
}

export function checkEnvDrift(rootDir: string): EnvDriftReport {
  const root = path.resolve(rootDir);
  const exampleFile = path.join(root, ".env.example");
  const envFile = path.join(root, ".env");
  const example = fs.existsSync(exampleFile) ? parseEnvKeys(fs.readFileSync(exampleFile, "utf8")) : new Map<string, string>();
  const actual = fs.existsSync(envFile) ? parseEnvKeys(fs.readFileSync(envFile, "utf8")) : new Map<string, string>();

  const missingKeys: string[] = [];
  const emptyKeys: string[] = [];
  const extraKeys: string[] = [];

  for (const key of example.keys()) {
    if (!actual.has(key)) missingKeys.push(key);
    else if (actual.get(key) === "") emptyKeys.push(key);
  }
  for (const key of actual.keys()) {
    if (!example.has(key)) extraKeys.push(key);
  }

  return {
    inSync: missingKeys.length === 0 && emptyKeys.length === 0,
    missingKeys: missingKeys.sort(),
    emptyKeys: emptyKeys.sort(),
    extraKeys: extraKeys.sort(),
  };
}

// ---------------------------------------------------------------------------
// 10. Model Quantization & VRAM Footprint Estimator
// ---------------------------------------------------------------------------

export interface VramEstimate {
  paramsBillions: number;
  quantization: "FP16" | "Q8_0" | "Q4_K_M" | "Q4_0";
  contextLength: number;
  weightsGb: number;
  kvCacheGb: number;
  overheadGb: number;
  totalVramGb: number;
  fitsOnGpu: boolean;
  gpuVramGb: number;
}

const BYTES_PER_PARAM: Record<VramEstimate["quantization"], number> = {
  FP16: 2.0,
  Q8_0: 1.06,
  Q4_K_M: 0.62,
  Q4_0: 0.56,
};

export function estimateModelVram(input: {
  paramsBillions: number;
  quantization: VramEstimate["quantization"];
  contextLength?: number;
  gpuVramGb?: number;
}): VramEstimate {
  const ctx = input.contextLength ?? 8192;
  const gpuVramGb = input.gpuVramGb ?? 10; // e.g. RTX 3080 10 GB
  const weightsGb = Number((input.paramsBillions * BYTES_PER_PARAM[input.quantization]).toFixed(2));
  const kvCacheGb = Number(((ctx / 4096) * Math.max(0.15, input.paramsBillions * 0.045)).toFixed(2));
  const overheadGb = 0.5;
  const totalVramGb = Number((weightsGb + kvCacheGb + overheadGb).toFixed(2));

  return {
    paramsBillions: input.paramsBillions,
    quantization: input.quantization,
    contextLength: ctx,
    weightsGb,
    kvCacheGb,
    overheadGb,
    totalVramGb,
    fitsOnGpu: totalVramGb <= gpuVramGb,
    gpuVramGb,
  };
}

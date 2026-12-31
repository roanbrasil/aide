import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";

// --- 91. Multi-Tenant Quota Enforcer ---
export interface TenantQuotaLimit {
  maxRequestsPerDay: number;
  maxTokensPerDay: number;
  maxCostUsdPerDay: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createTenantQuotaManager(defaults: TenantQuotaLimit) {
  const usage = new Map<string, { requests: number; tokens: number; costUsd: number }>();

  function consume(tenantId: string, delta: { tokens: number; costUsd: number }): {
    allowed: boolean;
    reason?: string;
    utilizationPct: number;
  } {
    const cur = usage.get(tenantId) ?? { requests: 0, tokens: 0, costUsd: 0 };
    const next = {
      requests: cur.requests + 1,
      tokens: cur.tokens + Math.max(0, delta.tokens),
      costUsd: Number((cur.costUsd + Math.max(0, delta.costUsd)).toFixed(6)),
    };
    if (next.requests > defaults.maxRequestsPerDay) {
      return { allowed: false, reason: `Tenant "${tenantId}" exceeded maxRequestsPerDay`, utilizationPct: 100 };
    }
    if (next.tokens > defaults.maxTokensPerDay) {
      return { allowed: false, reason: `Tenant "${tenantId}" exceeded maxTokensPerDay`, utilizationPct: 100 };
    }
    if (next.costUsd > defaults.maxCostUsdPerDay) {
      return { allowed: false, reason: `Tenant "${tenantId}" exceeded maxCostUsdPerDay`, utilizationPct: 100 };
    }
    usage.set(tenantId, next);
    const pct = Math.max(
      (next.requests / defaults.maxRequestsPerDay) * 100,
      (next.tokens / defaults.maxTokensPerDay) * 100,
      defaults.maxCostUsdPerDay > 0 ? (next.costUsd / defaults.maxCostUsdPerDay) * 100 : 0
    );
    return { allowed: true, utilizationPct: Number(pct.toFixed(1)) };
  }

  return { consume, getUsage: (tenantId: string) => usage.get(tenantId) ?? { requests: 0, tokens: 0, costUsd: 0 } };
}

// --- 92. Model Pricing & Cost Estimator ---
export interface ModelPricingEntry {
  model: string;
  inputPer1MUsd: number;
  outputPer1MUsd: number;
}

export const DEFAULT_MODEL_PRICING: ModelPricingEntry[] = [
  { model: "ollama/local", inputPer1MUsd: 0, outputPer1MUsd: 0 },
  { model: "gpt-4o-mini", inputPer1MUsd: 0.15, outputPer1MUsd: 0.6 },
  { model: "gpt-4o", inputPer1MUsd: 2.5, outputPer1MUsd: 10.0 },
  { model: "claude-sonnet", inputPer1MUsd: 3.0, outputPer1MUsd: 15.0 },
  { model: "gemini-2.5-flash", inputPer1MUsd: 0.15, outputPer1MUsd: 0.6 },
];

export function estimateModelCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  pricingTable: ModelPricingEntry[] = DEFAULT_MODEL_PRICING
): { model: string; costUsd: number; isLocalFree: boolean } {
  const entry = pricingTable.find((p) => p.model.toLowerCase() === model.toLowerCase()) ??
    (model.includes(":") || model.startsWith("ollama") ? { model, inputPer1MUsd: 0, outputPer1MUsd: 0 } : undefined);
  if (!entry) throw new Error(`No pricing entry found for model "${model}"`);
  const cost = (inputTokens / 1_000_000) * entry.inputPer1MUsd + (outputTokens / 1_000_000) * entry.outputPer1MUsd;
  return { model, costUsd: Number(cost.toFixed(6)), isLocalFree: entry.inputPer1MUsd === 0 && entry.outputPer1MUsd === 0 };
}

// --- 93. SLA Downtime & Error Budget Forecaster ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function forecastBudgetExhaustion(input: {
  remainingBudgetPct: number;
  burnRate: number;
  windowHours?: number;
}): { hoursToExhaustion: number | null; status: "healthy" | "warning" | "critical" } {
  const windowHours = input.windowHours ?? 720; // 30 days
  if (input.burnRate <= 0) return { hoursToExhaustion: null, status: "healthy" };
  const hours = Number((((input.remainingBudgetPct / 100) * windowHours) / input.burnRate).toFixed(1));
  const status = hours <= 24 ? "critical" : hours <= 120 ? "warning" : "healthy";
  return { hoursToExhaustion: hours, status };
}

// --- 94. Policy Exception & Waiver Manager ---
export interface PolicyWaiver {
  id: string;
  ruleId: string;
  reason: string;
  approver: string;
  expiresAt: string;
  createdAt: string;
}

export function registerPolicyWaiver(
  rootDir: string,
  input: { id: string; ruleId: string; reason: string; approver: string; expiresAt: string }
): PolicyWaiver {
  if (!input.approver.trim() || !input.reason.trim()) {
    throw new Error("Policy waiver requires both approver and reason");
  }
  const file = path.join(path.resolve(rootDir), ".aide", "waivers.yaml");
  const existing = listAllWaivers(rootDir).filter((w) => w.id !== input.id);
  const waiver: PolicyWaiver = { ...input, createdAt: new Date().toISOString() };
  existing.push(waiver);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ waivers: existing }), "utf8");
  return waiver;
}

function listAllWaivers(rootDir: string): PolicyWaiver[] {
  const file = path.join(path.resolve(rootDir), ".aide", "waivers.yaml");
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as { waivers?: PolicyWaiver[] } | null;
  return Array.isArray(parsed?.waivers) ? parsed.waivers : [];
}

export function listActiveWaivers(rootDir: string, now: Date = new Date()): PolicyWaiver[] {
  return listAllWaivers(rootDir).filter((w) => Date.parse(w.expiresAt) > now.getTime());
}

// --- 95. Compliance Control Evidence Attester ---
export interface ControlAttestation {
  controlId: string;
  framework: string;
  attester: string;
  evidenceSummary: string;
  attestedAt: string;
  sha256: string;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function recordControlAttestation(
  rootDir: string,
  input: { controlId: string; framework: string; attester: string; evidenceSummary: string }
): ControlAttestation {
  const attestedAt = new Date().toISOString();
  const sha256 = crypto
    .createHash("sha256")
    .update(JSON.stringify({ ...input, attestedAt }))
    .digest("hex");
  const entry: ControlAttestation = { ...input, attestedAt, sha256 };

  const file = path.join(path.resolve(rootDir), ".aide", "attestations.yaml");
  const existing = fs.existsSync(file)
    ? ((YAML.parse(fs.readFileSync(file, "utf8")) as { attestations?: ControlAttestation[] } | null)?.attestations ?? [])
    : [];
  existing.push(entry);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ attestations: existing }), "utf8");
  return entry;
}

import crypto from "node:crypto";

// --- 41. Agent Handoff State Validator ---
export interface HandoffContract {
  fromAgent: string;
  toAgent: string;
  requiredKeys: string[];
  maxPayloadBytes?: number;
}

export interface HandoffValidationResult {
  valid: boolean;
  missingKeys: string[];
  payloadBytes: number;
  errors: string[];
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function validateAgentHandoff(
  state: Record<string, unknown>,
  contract: HandoffContract
): HandoffValidationResult {
  const missingKeys = contract.requiredKeys.filter(
    (k) => !(k in state) || state[k] === undefined || state[k] === null
  );
  const payloadBytes = Buffer.byteLength(JSON.stringify(state), "utf8");
  const errors: string[] = [];
  if (missingKeys.length > 0) {
    errors.push(`Handoff ${contract.fromAgent} -> ${contract.toAgent} missing keys: ${missingKeys.join(", ")}`);
  }
  if (contract.maxPayloadBytes && payloadBytes > contract.maxPayloadBytes) {
    errors.push(`Handoff payload (${payloadBytes}B) exceeds maxPayloadBytes (${contract.maxPayloadBytes}B)`);
  }
  return { valid: errors.length === 0, missingKeys, payloadBytes, errors };
}

// --- 42. Retry & Exponential Backoff with Jitter ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export async function retryWithBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { maxAttempts?: number; baseDelayMs?: number; maxDelayMs?: number; shouldRetry?: (err: unknown) => boolean } = {}
): Promise<{ result: T; attempts: number }> {
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3);
  const baseDelayMs = Math.max(1, opts.baseDelayMs ?? 20);
  const maxDelayMs = Math.max(baseDelayMs, opts.maxDelayMs ?? 1000);
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return { result: await fn(attempt), attempts: attempt };
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || (opts.shouldRetry && !opts.shouldRetry(err))) {
        throw err;
      }
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitter = Math.floor(exp * 0.2);
      await new Promise((r) => setTimeout(r, exp + jitter));
    }
  }
  throw lastErr;
}

// --- 43. Idempotency Key Deduplication Store ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createIdempotencyStore<T = unknown>(ttlMs = 60_000) {
  const cache = new Map<string, { value: T; expiresAt: number }>();

  async function runOnce(key: string, fn: () => Promise<T>, now = Date.now()): Promise<{ value: T; deduplicated: boolean }> {
    const existing = cache.get(key);
    if (existing && existing.expiresAt > now) {
      return { value: existing.value, deduplicated: true };
    }
    const value = await fn();
    cache.set(key, { value, expiresAt: now + ttlMs });
    return { value, deduplicated: false };
  }

  return { runOnce, size: () => cache.size, clear: () => cache.clear() };
}

// --- 44. Agent Execution Guard & Loop Breaker ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createExecutionGuard(opts: { maxSteps?: number; maxRepeatedCalls?: number } = {}) {
  const maxSteps = Math.max(1, opts.maxSteps ?? 12);
  const maxRepeatedCalls = Math.max(2, opts.maxRepeatedCalls ?? 3);
  let steps = 0;
  let lastSig = "";
  let repeatCount = 0;

  function recordStep(toolName: string, args: unknown): { allowed: boolean; reason?: string; step: number } {
    steps += 1;
    if (steps > maxSteps) {
      return { allowed: false, reason: `Exceeded maxSteps (${maxSteps})`, step: steps };
    }
    const sig = crypto.createHash("sha1").update(`${toolName}:${JSON.stringify(args ?? null)}`).digest("hex");
    if (sig === lastSig) {
      repeatCount += 1;
      if (repeatCount >= maxRepeatedCalls) {
        return { allowed: false, reason: `Detected repeated tool loop on "${toolName}" (${repeatCount}x)`, step: steps };
      }
    } else {
      lastSig = sig;
      repeatCount = 1;
    }
    return { allowed: true, step: steps };
  }

  return { recordStep, getSteps: () => steps };
}

// --- 45. Structured Scratchpad & Plan-Check-Act Tracker ---
export type PlanStepStatus = "pending" | "in_progress" | "done" | "blocked";

export interface PlanStepItem {
  id: string;
  title: string;
  status: PlanStepStatus;
  note?: string;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createPlanTracker(initialSteps: Array<{ id: string; title: string }>) {
  const steps: PlanStepItem[] = initialSteps.map((s) => ({ ...s, status: "pending" }));

  function setStatus(id: string, status: PlanStepStatus, note?: string): PlanStepItem {
    const found = steps.find((s) => s.id === id);
    if (!found) throw new Error(`Plan step "${id}" not found`);
    found.status = status;
    if (note !== undefined) found.note = note;
    return found;
  }

  function summary() {
    const done = steps.filter((s) => s.status === "done").length;
    const blocked = steps.filter((s) => s.status === "blocked").length;
    return {
      total: steps.length,
      done,
      blocked,
      completionPct: steps.length ? Math.round((done / steps.length) * 100) : 100,
      allComplete: steps.length > 0 && done === steps.length,
      steps: [...steps],
    };
  }

  return { setStatus, summary };
}

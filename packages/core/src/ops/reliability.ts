import crypto from "node:crypto";

// --- 21. Circuit Breaker Engine ---
export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createCircuitBreaker(opts: CircuitBreakerOptions = {}) {
  const failureThreshold = Math.max(1, opts.failureThreshold ?? 3);
  const cooldownMs = Math.max(10, opts.cooldownMs ?? 5000);
  let state: CircuitState = "closed";
  let failures = 0;
  let openedAt = 0;

  function getState(now = Date.now()): CircuitState {
    if (state === "open" && now - openedAt >= cooldownMs) {
      state = "half_open";
    }
    return state;
  }

  async function execute<T>(fn: () => Promise<T>, now = Date.now()): Promise<T> {
    const cur = getState(now);
    if (cur === "open") {
      throw new Error("Circuit breaker is OPEN — rejecting request during cooldown");
    }
    try {
      const result = await fn();
      failures = 0;
      state = "closed";
      return result;
    } catch (err) {
      failures += 1;
      if (failures >= failureThreshold || cur === "half_open") {
        state = "open";
        openedAt = Date.now();
      }
      throw err;
    }
  }

  return { execute, getState, getFailures: () => failures };
}

// --- 22. Token Bucket Rate Limiter ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createRateLimiter(opts: { capacity: number; refillPerSecond: number }) {
  const capacity = Math.max(1, opts.capacity);
  const refillPerSecond = Math.max(0.1, opts.refillPerSecond);
  const buckets = new Map<string, { tokens: number; lastRefill: number }>();

  function allow(key: string, cost = 1, now = Date.now()): { allowed: boolean; remaining: number } {
    const cur = buckets.get(key) ?? { tokens: capacity, lastRefill: now };
    const elapsedSec = Math.max(0, (now - cur.lastRefill) / 1000);
    const refilled = Math.min(capacity, cur.tokens + elapsedSec * refillPerSecond);
    if (refilled >= cost) {
      const remaining = Number((refilled - cost).toFixed(2));
      buckets.set(key, { tokens: remaining, lastRefill: now });
      return { allowed: true, remaining };
    }
    buckets.set(key, { tokens: refilled, lastRefill: now });
    return { allowed: false, remaining: Number(refilled.toFixed(2)) };
  }

  return { allow };
}

// --- 23. SLA / SLO Error Budget Calculator ---
export interface SloEvaluationReport {
  availabilityPct: number;
  targetAvailabilityPct: number;
  errorBudgetRemainingPct: number;
  burnRate: number;
  p95LatencyMs: number;
  compliant: boolean;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function evaluateSloBudget(input: {
  totalRequests: number;
  failedRequests: number;
  latenciesMs: number[];
  targetAvailabilityPct?: number;
  maxP95Ms?: number;
}): SloEvaluationReport {
  const total = Math.max(1, input.totalRequests);
  const failed = Math.max(0, Math.min(total, input.failedRequests));
  const target = input.targetAvailabilityPct ?? 99.9;
  const availabilityPct = Number((((total - failed) / total) * 100).toFixed(4));
  const allowedErrorRate = Math.max(1e-6, (100 - target) / 100);
  const actualErrorRate = failed / total;
  const burnRate = Number((actualErrorRate / allowedErrorRate).toFixed(2));
  const errorBudgetRemainingPct = Number((Math.max(0, 1 - burnRate) * 100).toFixed(2));

  const sorted = [...input.latenciesMs].sort((a, b) => a - b);
  const p95Idx = sorted.length > 0 ? Math.min(sorted.length - 1, Math.floor(0.95 * (sorted.length - 1))) : 0;
  const p95LatencyMs = sorted[p95Idx] ?? 0;
  const latencyOk = input.maxP95Ms ? p95LatencyMs <= input.maxP95Ms : true;

  return {
    availabilityPct,
    targetAvailabilityPct: target,
    errorBudgetRemainingPct,
    burnRate,
    p95LatencyMs,
    compliant: availabilityPct >= target && latencyOk,
  };
}

// --- 24. Latency Histogram & Anomaly Detector ---
export interface LatencyAnomalyReport {
  meanMs: number;
  stdDevMs: number;
  thresholdMs: number;
  anomalies: Array<{ index: number; valueMs: number; zScore: number }>;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function detectLatencyAnomalies(samplesMs: number[], zThreshold = 2.0): LatencyAnomalyReport {
  if (samplesMs.length === 0) {
    return { meanMs: 0, stdDevMs: 0, thresholdMs: 0, anomalies: [] };
  }
  const mean = samplesMs.reduce((a, b) => a + b, 0) / samplesMs.length;
  const variance = samplesMs.reduce((acc, v) => acc + (v - mean) ** 2, 0) / samplesMs.length;
  const stdDev = Math.sqrt(variance);
  const threshold = mean + zThreshold * stdDev;

  const anomalies: LatencyAnomalyReport["anomalies"] = [];
  if (stdDev > 0) {
    samplesMs.forEach((v, index) => {
      const z = (v - mean) / stdDev;
      if (z >= zThreshold) {
        anomalies.push({ index, valueMs: v, zScore: Number(z.toFixed(2)) });
      }
    });
  }

  return {
    meanMs: Number(mean.toFixed(2)),
    stdDevMs: Number(stdDev.toFixed(2)),
    thresholdMs: Number(threshold.toFixed(2)),
    anomalies,
  };
}

// --- 25. Canary Traffic Splitter & Rollout Evaluator ---
export interface CanaryDecision {
  decision: "promote" | "hold" | "rollback";
  reason: string;
  errorRateDelta: number;
  p95DeltaMs: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function routeCanaryBucket(requestKey: string, canaryPercent: number): "canary" | "stable" {
  const pct = Math.max(0, Math.min(100, canaryPercent));
  const hash = crypto.createHash("sha256").update(requestKey).digest().readUInt16BE(0) % 100;
  return hash < pct ? "canary" : "stable";
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function evaluateCanaryRollout(input: {
  stableErrorRate: number;
  canaryErrorRate: number;
  stableP95Ms: number;
  canaryP95Ms: number;
  maxErrorDelta?: number;
  maxP95RegressionMs?: number;
}): CanaryDecision {
  const maxErr = input.maxErrorDelta ?? 0.01;
  const maxP95 = input.maxP95RegressionMs ?? 150;
  const errorRateDelta = Number((input.canaryErrorRate - input.stableErrorRate).toFixed(4));
  const p95DeltaMs = Number((input.canaryP95Ms - input.stableP95Ms).toFixed(1));

  if (errorRateDelta > maxErr) {
    return { decision: "rollback", reason: `Canary error rate delta +${(errorRateDelta * 100).toFixed(2)}% exceeds threshold`, errorRateDelta, p95DeltaMs };
  }
  if (p95DeltaMs > maxP95) {
    return { decision: "hold", reason: `Canary p95 latency regressed by +${p95DeltaMs}ms`, errorRateDelta, p95DeltaMs };
  }
  return { decision: "promote", reason: "Canary meets error rate and latency budgets", errorRateDelta, p95DeltaMs };
}

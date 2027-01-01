import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { LoadedAideProject } from "../types.js";
import { assertEndpointAllowed } from "../models/network.js";
import { runAgentGraph } from "../harness/run-graph.js";

export interface PerfBlockTiming {
  blockId: string;
  durationMs: number;
}

export interface PerfModelTiming {
  modelId: string;
  durationMs: number;
  tokens?: number;
  costUsd?: number;
}

export interface PerfSampleResult {
  ok: boolean;
  durationMs: number;
  error?: string;
  tokens?: number;
  costUsd?: number;
  blocks?: PerfBlockTiming[];
  modelCalls?: PerfModelTiming[];
}

export interface PerfLoadProfile {
  name?: string;
  concurrency?: number;
  totalRequests?: number;
  rampMs?: number;
  inputs?: Array<Record<string, unknown>>;
  agentId?: string;
  targetUrl?: string;
  /** Must be explicitly true to exceed remote safety caps (10 concurrency / 100 requests). */
  allowHighRemoteLoad?: boolean;
  /** Optional custom request executor (used for HTTP endpoints or unit tests). */
  executor?: (input: Record<string, unknown>, index: number) => Promise<PerfSampleResult>;
}

export interface PerfLatencyStats {
  minMs: number;
  maxMs: number;
  meanMs: number;
  p50Ms: number;
  p90Ms: number;
  p95Ms: number;
  p99Ms: number;
}

export interface PerfLoadReport {
  runId: string;
  name: string;
  startedAt: string;
  finishedAt: string;
  wallTimeMs: number;
  profile: {
    concurrency: number;
    totalRequests: number;
    rampMs: number;
    target: string;
  };
  totals: {
    requests: number;
    succeeded: number;
    failed: number;
    errorRate: number;
    throughputRps: number;
    totalTokens: number;
    avgTokensPerRequest: number;
    totalCostUsd: number;
    avgCostPerRequestUsd: number;
  };
  latency: PerfLatencyStats;
  byBlock: Record<string, { count: number; meanMs: number; p95Ms: number }>;
  byModel: Record<string, { calls: number; meanMs: number; totalTokens: number; totalCostUsd: number }>;
  errors: string[];
}

export interface PerfRegressionThresholds {
  maxP95RegressionPct?: number; // e.g. 20 means candidate p95 > baseline * 1.20 fails
  maxP95Ms?: number;
  maxErrorRate?: number;
  maxCostRegressionPct?: number;
}

export interface PerfComparisonResult {
  passed: boolean;
  baselineRunId: string;
  candidateRunId: string;
  p95DeltaMs: number;
  p95DeltaPct: number;
  errorRateDelta: number;
  throughputDeltaPct: number;
  /** Null when the baseline cost nothing and the candidate did: there is no percentage. */
  costDeltaPct: number | null;
  reasons: string[];
}

export const MAX_REMOTE_CONCURRENCY = 10;
export const MAX_REMOTE_REQUESTS = 100;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function isRemoteUrl(url: string): boolean {
  try {
    return !LOOPBACK_HOSTS.has(new URL(url).hostname);
  } catch {
    return true;
  }
}

/**
 * Nearest-rank / linear-interpolated percentile over a sorted ascending array.
 */
export function computePercentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return Number(sortedValues[0].toFixed(2));
  const clamped = Math.max(0, Math.min(100, p));
  const rank = (clamped / 100) * (sortedValues.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const weight = rank - lower;
  const val = sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight;
  return Number(val.toFixed(2));
}

export function computeLatencyStats(samples: number[]): PerfLatencyStats {
  if (samples.length === 0) {
    return { minMs: 0, maxMs: 0, meanMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    minMs: Number(sorted[0].toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    meanMs: Number((sum / sorted.length).toFixed(2)),
    p50Ms: computePercentile(sorted, 50),
    p90Ms: computePercentile(sorted, 90),
    p95Ms: computePercentile(sorted, 95),
    p99Ms: computePercentile(sorted, 99),
  };
}

function getPerfDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "perf");
}

export function savePerfReport(rootDir: string, report: PerfLoadReport): string {
  const dir = getPerfDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${report.runId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(report, null, 2), "utf8");
  return filePath;
}

export function loadPerfReport(rootDir: string, runId: string): PerfLoadReport {
  const safe = runId.replace(/[^a-zA-Z0-9._-]/g, "");
  const filePath = path.join(getPerfDir(rootDir), `${safe}.json`);
  if (!fs.existsSync(filePath)) throw new Error(`Perf run "${runId}" not found.`);
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as PerfLoadReport;
}

export function listPerfReports(rootDir: string): PerfLoadReport[] {
  const dir = getPerfDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as PerfLoadReport;
      } catch {
        return null;
      }
    })
    .filter((r): r is PerfLoadReport => r !== null)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a concurrent load & latency test against a local agent graph, HTTP endpoint,
 * or custom executor, enforcing network policies and remote endpoint safety caps.
 */
export async function runPerfLoadTest(
  project: LoadedAideProject,
  profile: PerfLoadProfile
): Promise<PerfLoadReport> {
  const concurrency = Math.max(1, Math.floor(profile.concurrency ?? 2));
  const totalRequests = Math.max(1, Math.floor(profile.totalRequests ?? 10));
  const rampMs = Math.max(0, Math.floor(profile.rampMs ?? 0));

  if (profile.targetUrl) {
    assertEndpointAllowed(project, profile.targetUrl);
    if (isRemoteUrl(profile.targetUrl) && !profile.allowHighRemoteLoad) {
      if (concurrency > MAX_REMOTE_CONCURRENCY || totalRequests > MAX_REMOTE_REQUESTS) {
        throw new Error(
          `Remote load cap exceeded for ${profile.targetUrl}: concurrency=${concurrency} (max ${MAX_REMOTE_CONCURRENCY}), ` +
            `requests=${totalRequests} (max ${MAX_REMOTE_REQUESTS}). Pass allowHighRemoteLoad=true to override.`
        );
      }
    }
  }

  const inputs = profile.inputs && profile.inputs.length > 0 ? profile.inputs : [{ claim_id: "PERF-1", amount: 500 }];
  const agentId = profile.agentId ?? project.manifest.agents[0]?.id ?? "default";
  const targetLabel = profile.targetUrl ?? `agent:${agentId}`;

  const executor: (input: Record<string, unknown>, index: number) => Promise<PerfSampleResult> =
    profile.executor ??
    (profile.targetUrl
      ? async (input) => {
          const start = Date.now();
          try {
            const res = await fetch(profile.targetUrl!, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(input),
              redirect: "error",
            });
            const durationMs = Date.now() - start;
            if (!res.ok) {
              return { ok: false, durationMs, error: `HTTP ${res.status}` };
            }
            return { ok: true, durationMs };
          } catch (err) {
            return { ok: false, durationMs: Date.now() - start, error: err instanceof Error ? err.message : String(err) };
          }
        }
      : async (input) => {
          const start = Date.now();
          try {
            const res = await runAgentGraph(project, agentId, input);
            const durationMs = Date.now() - start;
            const blocks: PerfBlockTiming[] = (res.steps ?? []).map((t) => ({
              blockId: t.nodeId,
              durationMs: t.durationMs ?? 0,
            }));
            return {
              ok: res.status === "completed",
              durationMs,
              error: res.status !== "completed" ? res.error ?? `status=${res.status}` : undefined,
              blocks,
            };
          } catch (err) {
            return { ok: false, durationMs: Date.now() - start, error: err instanceof Error ? err.message : String(err) };
          }
        });

  const startedAt = new Date();
  const wallStart = Date.now();
  const results: PerfSampleResult[] = [];
  let nextIndex = 0;

  async function worker(workerId: number): Promise<void> {
    if (rampMs > 0 && concurrency > 1) {
      const delay = Math.round((rampMs / concurrency) * workerId);
      if (delay > 0) await sleep(delay);
    }
    while (true) {
      const idx = nextIndex;
      if (idx >= totalRequests) break;
      nextIndex += 1;
      const input = inputs[idx % inputs.length];
      const sample = await executor(input, idx);
      results.push(sample);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, totalRequests) }, (_, i) => worker(i)));

  const wallTimeMs = Math.max(1, Date.now() - wallStart);
  const finishedAt = new Date();

  const latencies = results.map((r) => r.durationMs);
  const succeeded = results.filter((r) => r.ok).length;
  const failed = results.length - succeeded;
  const totalTokens = results.reduce((acc, r) => acc + (r.tokens ?? 0), 0);
  const totalCostUsd = Number(results.reduce((acc, r) => acc + (r.costUsd ?? 0), 0).toFixed(6));

  const blockSamples: Record<string, number[]> = {};
  const modelAgg: Record<string, { calls: number; totalMs: number; totalTokens: number; totalCostUsd: number }> = {};

  for (const r of results) {
    for (const b of r.blocks ?? []) {
      (blockSamples[b.blockId] ??= []).push(b.durationMs);
    }
    for (const m of r.modelCalls ?? []) {
      const entry = modelAgg[m.modelId] ?? { calls: 0, totalMs: 0, totalTokens: 0, totalCostUsd: 0 };
      entry.calls += 1;
      entry.totalMs += m.durationMs;
      entry.totalTokens += m.tokens ?? 0;
      entry.totalCostUsd = Number((entry.totalCostUsd + (m.costUsd ?? 0)).toFixed(6));
      modelAgg[m.modelId] = entry;
    }
  }

  const byBlock: PerfLoadReport["byBlock"] = {};
  for (const [blockId, arr] of Object.entries(blockSamples)) {
    const sorted = [...arr].sort((a, b) => a - b);
    const meanMs = Number((sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(2));
    byBlock[blockId] = { count: sorted.length, meanMs, p95Ms: computePercentile(sorted, 95) };
  }

  const byModel: PerfLoadReport["byModel"] = {};
  for (const [modelId, agg] of Object.entries(modelAgg)) {
    byModel[modelId] = {
      calls: agg.calls,
      meanMs: Number((agg.totalMs / agg.calls).toFixed(2)),
      totalTokens: agg.totalTokens,
      totalCostUsd: agg.totalCostUsd,
    };
  }

  const report: PerfLoadReport = {
    runId: `perf_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    name: profile.name ?? `load-${agentId}`,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    wallTimeMs,
    profile: { concurrency, totalRequests, rampMs, target: targetLabel },
    totals: {
      requests: results.length,
      succeeded,
      failed,
      errorRate: Number((failed / Math.max(1, results.length)).toFixed(4)),
      throughputRps: Number(((results.length / wallTimeMs) * 1000).toFixed(2)),
      totalTokens,
      avgTokensPerRequest: Number((totalTokens / Math.max(1, results.length)).toFixed(1)),
      totalCostUsd,
      avgCostPerRequestUsd: Number((totalCostUsd / Math.max(1, results.length)).toFixed(6)),
    },
    latency: computeLatencyStats(latencies),
    byBlock,
    byModel,
    errors: [...new Set(results.filter((r) => r.error).map((r) => r.error!))].slice(0, 20),
  };

  savePerfReport(project.rootDir, report);
  return report;
}

/** True when `candidate` is above `baseline` plus `limitPct` percent. Tolerates only floating-point noise. */
function exceedsRegressionLimit(baseline: number, candidate: number, limitPct: number): boolean {
  const limit = baseline * (1 + limitPct / 100);
  return candidate - limit > Math.abs(limit) * 1e-12;
}

/** A change in percent for a message: enough digits to show why it is above the limit. */
function preciseDeltaPct(baseline: number, candidate: number): number {
  return Number((((candidate - baseline) / baseline) * 100).toPrecision(8));
}

/** The reported averages are rounded for display. The gate uses the counts and the total instead. */
function perRequest(total: number | undefined, requests: number | undefined, rounded: number): number {
  return Number.isFinite(total) && requests ? total! / requests : rounded;
}

/**
 * Compares two load-test runs and fails the release gate on p95 latency,
 * error rate, or cost regressions.
 */
export function comparePerfRuns(
  baseline: PerfLoadReport,
  candidate: PerfLoadReport,
  thresholds: PerfRegressionThresholds = {}
): PerfComparisonResult {
  const maxP95Pct = thresholds.maxP95RegressionPct ?? 20;
  const p95DeltaMs = Number((candidate.latency.p95Ms - baseline.latency.p95Ms).toFixed(2));
  const p95DeltaPct =
    baseline.latency.p95Ms > 0
      ? Number((((candidate.latency.p95Ms - baseline.latency.p95Ms) / baseline.latency.p95Ms) * 100).toFixed(2))
      : candidate.latency.p95Ms > 0
      ? 100
      : 0;

  const errorRateDelta = Number((candidate.totals.errorRate - baseline.totals.errorRate).toFixed(4));
  const throughputDeltaPct =
    baseline.totals.throughputRps > 0
      ? Number(
          (
            ((candidate.totals.throughputRps - baseline.totals.throughputRps) / baseline.totals.throughputRps) *
            100
          ).toFixed(2)
        )
      : 0;
  const baselineP95 = baseline.latency.p95Ms;
  const candidateP95 = candidate.latency.p95Ms;
  const [baselineCost, candidateCost] = [baseline.totals, candidate.totals].map((t) =>
    perRequest(t.totalCostUsd, t.requests, t.avgCostPerRequestUsd)
  );
  const errorRate = perRequest(candidate.totals.failed, candidate.totals.requests, candidate.totals.errorRate);
  const costDeltaPct =
    baselineCost > 0
      ? Number((((candidateCost - baselineCost) / baselineCost) * 100).toFixed(2))
      : candidateCost > 0
      ? null
      : 0;

  // Compare the measured values with the limits. Rounded percentages are only for display.
  const reasons: string[] = [];
  if (baselineP95 > 0 ? exceedsRegressionLimit(baselineP95, candidateP95, maxP95Pct) : p95DeltaPct > maxP95Pct) {
    const delta = baselineP95 > 0 ? preciseDeltaPct(baselineP95, candidateP95) : p95DeltaPct;
    reasons.push(
      `p95 latency regressed by +${delta}% (${baseline.latency.p95Ms}ms -> ${candidate.latency.p95Ms}ms, limit +${maxP95Pct}%)`
    );
  }
  if (thresholds.maxP95Ms !== undefined && candidate.latency.p95Ms > thresholds.maxP95Ms) {
    reasons.push(`p95 latency ${candidate.latency.p95Ms}ms exceeded absolute cap ${thresholds.maxP95Ms}ms`);
  }
  if (thresholds.maxErrorRate !== undefined && errorRate > thresholds.maxErrorRate) {
    const percent = (rate: number) => Number((rate * 100).toPrecision(6));
    reasons.push(`error rate ${percent(errorRate)}% exceeded cap ${percent(thresholds.maxErrorRate)}%`);
  }
  const maxCostPct = thresholds.maxCostRegressionPct;
  if (maxCostPct !== undefined && costDeltaPct === null) {
    reasons.push(`avg cost/request rose from zero to ${candidateCost} USD (limit +${maxCostPct}%)`);
  } else if (maxCostPct !== undefined && exceedsRegressionLimit(baselineCost, candidateCost, maxCostPct)) {
    reasons.push(
      `avg cost/request regressed by +${preciseDeltaPct(baselineCost, candidateCost)}% (limit +${maxCostPct}%)`
    );
  }

  return {
    passed: reasons.length === 0,
    baselineRunId: baseline.runId,
    candidateRunId: candidate.runId,
    p95DeltaMs,
    p95DeltaPct,
    errorRateDelta,
    throughputDeltaPct,
    costDeltaPct,
    reasons,
  };
}

import fs from "node:fs";

export interface EvalTraceCase {
  id?: string;
  caseId?: string;
  passed: boolean;
  latencyMs?: number;
  costUsd?: number;
  trace?: Array<{ durationMs?: number }>;
}

export interface EvalTraceSummary {
  runId?: string;
  suiteId?: string;
  passRate?: number;
  passedCases?: number;
  totalCases?: number;
  p95LatencyMs?: number;
  totalCostUsd?: number;
  costUsd?: number;
  cases?: EvalTraceCase[];
  results?: EvalTraceCase[];
}

export interface EvalDiffReport {
  baselinePassRate: number;
  candidatePassRate: number;
  passRateDeltaPct: number;
  baselineP95LatencyMs: number;
  candidateP95LatencyMs: number;
  p95LatencyDeltaPct: number;
  baselineCostUsd: number;
  candidateCostUsd: number;
  costDeltaPct: number;
  regressedCases: string[];
  improvedCases: string[];
  /** Cases present in both runs with the same result. */
  unchangedCases: number;
  addedCases: string[];
  removedCases: string[];
  /** Number of distinct cases in the candidate minus the baseline. */
  coverageDelta: number;
  /** IDs used more than once in one of the runs. Their results cannot be compared case by case. */
  duplicateCaseIds: string[];
  passedGate: boolean;
}

export interface EvalDiffOptions {
  failOnRegression?: boolean;
  /** Accept cases that are in the baseline and not in the candidate. Default false. */
  allowRemovedCases?: boolean;
  /** Minimum candidate-to-baseline case count ratio required to pass the gate (e.g. 0.8 blocks if candidate < baseline * 0.8). */
  minCoverageRatio?: number;
}

function normalizeCases(trace: EvalTraceSummary, duplicates: Set<string>): Map<string, boolean> {
  const map = new Map<string, boolean>();
  const list = trace.cases ?? trace.results ?? [];
  list.forEach((c, idx) => {
    const id = String(c.id ?? c.caseId ?? `case-${idx + 1}`);
    if (map.has(id)) duplicates.add(id);
    // A repeated ID passes only if all its results passed, so a later pass cannot hide a failure.
    map.set(id, Boolean(c.passed) && map.get(id) !== false);
  });
  return map;
}

function computeRate(map: Map<string, boolean>, fallback?: number): number {
  if (map.size === 0) return fallback ?? 0;
  let passed = 0;
  for (const ok of map.values()) if (ok) passed += 1;
  return Number((passed / map.size).toFixed(4));
}

function computeP95(sortedValues: number[]): number {
  if (sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return Number(sortedValues[0].toFixed(2));
  const rank = 0.95 * (sortedValues.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const weight = rank - lower;
  const val = sortedValues[lower] * (1 - weight) + sortedValues[upper] * weight;
  return Number(val.toFixed(2));
}

function extractP95LatencyMs(trace: EvalTraceSummary): number {
  const list = trace.cases ?? trace.results ?? [];
  const latencies: number[] = [];
  for (const c of list) {
    if (typeof c.latencyMs === "number" && Number.isFinite(c.latencyMs)) {
      latencies.push(c.latencyMs);
    } else if (Array.isArray(c.trace) && c.trace.length > 0) {
      let sum = 0;
      let hasDuration = false;
      for (const step of c.trace) {
        if (typeof step?.durationMs === "number" && Number.isFinite(step.durationMs)) {
          sum += step.durationMs;
          hasDuration = true;
        }
      }
      if (hasDuration) latencies.push(sum);
    }
  }
  if (latencies.length > 0) {
    latencies.sort((a, b) => a - b);
    return computeP95(latencies);
  }
  if (typeof trace.p95LatencyMs === "number" && Number.isFinite(trace.p95LatencyMs)) {
    return Number(trace.p95LatencyMs.toFixed(2));
  }
  return 0;
}

function extractCostUsd(trace: EvalTraceSummary): number {
  const list = trace.cases ?? trace.results ?? [];
  let sum = 0;
  let hasCaseCost = false;
  for (const c of list) {
    if (typeof c.costUsd === "number" && Number.isFinite(c.costUsd)) {
      sum += c.costUsd;
      hasCaseCost = true;
    }
  }
  if (hasCaseCost) {
    return Number(sum.toFixed(6));
  }
  if (typeof trace.totalCostUsd === "number" && Number.isFinite(trace.totalCostUsd)) {
    return Number(trace.totalCostUsd.toFixed(6));
  }
  if (typeof trace.costUsd === "number" && Number.isFinite(trace.costUsd)) {
    return Number(trace.costUsd.toFixed(6));
  }
  return 0;
}

function computeDeltaPct(baseline: number, candidate: number): number {
  if (baseline > 0) {
    return Number((((candidate - baseline) / baseline) * 100).toFixed(2));
  }
  return candidate > 0 ? 100 : 0;
}

/**
 * Compares two real evaluation trace objects. The gate fails on a case-level regression (pass -> fail),
 * a removed case, a repeated case ID, a coverage ratio drop below `minCoverageRatio`, or when there is no case to compare.
 */
export function diffEvalRuns(
  baseline: EvalTraceSummary,
  candidate: EvalTraceSummary,
  opts: EvalDiffOptions = {}
): EvalDiffReport {
  const duplicates = new Set<string>();
  const baseMap = normalizeCases(baseline, duplicates);
  const candMap = normalizeCases(candidate, duplicates);
  const allIds = new Set([...baseMap.keys(), ...candMap.keys()]);

  const regressedCases: string[] = [];
  const improvedCases: string[] = [];
  const addedCases: string[] = [];
  const removedCases: string[] = [];
  let unchangedCases = 0;

  for (const id of allIds) {
    const b = baseMap.get(id);
    const c = candMap.get(id);
    if (b === undefined) addedCases.push(id);
    else if (c === undefined) removedCases.push(id);
    else if (b === true && c === false) regressedCases.push(id);
    else if (b === false && c === true) improvedCases.push(id);
    else unchangedCases += 1;
  }

  const baselinePassRate = computeRate(baseMap, baseline.passRate);
  const candidatePassRate = computeRate(candMap, candidate.passRate);
  const passRateDeltaPct = Number(((candidatePassRate - baselinePassRate) * 100).toFixed(2));
  const baselineP95LatencyMs = extractP95LatencyMs(baseline);
  const candidateP95LatencyMs = extractP95LatencyMs(candidate);
  const p95LatencyDeltaPct = computeDeltaPct(baselineP95LatencyMs, candidateP95LatencyMs);
  const baselineCostUsd = extractCostUsd(baseline);
  const candidateCostUsd = extractCostUsd(candidate);
  const costDeltaPct = computeDeltaPct(baselineCostUsd, candidateCostUsd);
  const meetsCoverageRatio =
    opts.minCoverageRatio === undefined ||
    !Number.isFinite(opts.minCoverageRatio) ||
    baseMap.size === 0 ||
    candMap.size + 1e-12 >= baseMap.size * opts.minCoverageRatio;
  const passedGate =
    opts.failOnRegression === false ||
    (regressedCases.length === 0 &&
      duplicates.size === 0 &&
      candMap.size > 0 &&
      meetsCoverageRatio &&
      (opts.allowRemovedCases === true || removedCases.length === 0));

  return {
    baselinePassRate,
    candidatePassRate,
    passRateDeltaPct,
    baselineP95LatencyMs,
    candidateP95LatencyMs,
    p95LatencyDeltaPct,
    baselineCostUsd,
    candidateCostUsd,
    costDeltaPct,
    regressedCases: regressedCases.sort(),
    improvedCases: improvedCases.sort(),
    unchangedCases,
    addedCases: addedCases.sort(),
    removedCases: removedCases.sort(),
    coverageDelta: candMap.size - baseMap.size,
    duplicateCaseIds: [...duplicates].sort(),
    passedGate,
  };
}

export function diffEvalTraceFiles(
  baselinePath: string,
  candidatePath: string,
  opts: EvalDiffOptions = {}
): EvalDiffReport {
  const base = JSON.parse(fs.readFileSync(baselinePath, "utf8")) as EvalTraceSummary;
  const cand = JSON.parse(fs.readFileSync(candidatePath, "utf8")) as EvalTraceSummary;
  return diffEvalRuns(base, cand, opts);
}

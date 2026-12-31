import fs from "node:fs";

export interface EvalTraceCase {
  id?: string;
  caseId?: string;
  passed: boolean;
  latencyMs?: number;
}

export interface EvalTraceSummary {
  runId?: string;
  suiteId?: string;
  passRate?: number;
  passedCases?: number;
  totalCases?: number;
  cases?: EvalTraceCase[];
  results?: EvalTraceCase[];
}

export interface EvalDiffReport {
  baselinePassRate: number;
  candidatePassRate: number;
  passRateDeltaPct: number;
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

/**
 * Compares two real evaluation trace objects. The gate fails on a case-level regression (pass -> fail),
 * a removed case, a repeated case ID, or when there is no case to compare.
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
  const passedGate =
    opts.failOnRegression === false ||
    (regressedCases.length === 0 &&
      duplicates.size === 0 &&
      candMap.size > 0 &&
      (opts.allowRemovedCases === true || removedCases.length === 0));

  return {
    baselinePassRate,
    candidatePassRate,
    passRateDeltaPct,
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

export function diffEvalTraceFiles(baselinePath: string, candidatePath: string): EvalDiffReport {
  const base = JSON.parse(fs.readFileSync(baselinePath, "utf8")) as EvalTraceSummary;
  const cand = JSON.parse(fs.readFileSync(candidatePath, "utf8")) as EvalTraceSummary;
  return diffEvalRuns(base, cand);
}

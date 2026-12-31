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

export interface EvalDiffOptions {
  /**
   * Fail the gate when any baseline passing case fails in the candidate.
   * Default: `true`.
   */
  failOnRegression?: boolean;
  /**
   * Fail the gate when any baseline case is missing from the candidate.
   * Default: `true` (fail-closed so dropping baseline coverage cannot silently pass).
   * Pass `false` when intentionally removing baseline cases.
   */
  failOnMissing?: boolean;
}

export interface EvalDiffReport {
  baselinePassRate: number;
  candidatePassRate: number;
  passRateDeltaPct: number;
  baselineCases: number;
  candidateCases: number;
  regressedCases: string[];
  improvedCases: string[];
  removedCases: string[];
  addedCases: string[];
  unchangedCases: number;
  passedGate: boolean;
}

function normalizeCases(trace: EvalTraceSummary, label: "baseline" | "candidate"): Map<string, boolean> {
  const map = new Map<string, boolean>();
  const duplicates = new Set<string>();
  const list = trace.cases ?? trace.results ?? [];
  list.forEach((c, idx) => {
    const id = String(c.id ?? c.caseId ?? `case-${idx + 1}`);
    if (map.has(id)) {
      duplicates.add(id);
    } else {
      map.set(id, Boolean(c.passed));
    }
  });
  if (duplicates.size > 0) {
    const ids = [...duplicates].sort().join(", ");
    throw new Error(`Duplicate case ID(s) in ${label} eval run: ${ids}`);
  }
  return map;
}

function computeRate(map: Map<string, boolean>, fallback?: number): number {
  if (map.size === 0) return fallback ?? 0;
  let passed = 0;
  for (const ok of map.values()) if (ok) passed += 1;
  return Number((passed / map.size).toFixed(4));
}

/**
 * Compares two real evaluation trace objects and reports regressions (pass -> fail),
 * improvements (fail -> pass), coverage removals (in baseline, missing in candidate),
 * and coverage additions (new in candidate).
 *
 * By default, both `failOnRegression` and `failOnMissing` are `true` (fail-closed):
 * the gate fails if any passing baseline case regresses OR if any baseline case disappears.
 */
export function diffEvalRuns(
  baseline: EvalTraceSummary,
  candidate: EvalTraceSummary,
  opts: EvalDiffOptions = {}
): EvalDiffReport {
  const baseMap = normalizeCases(baseline, "baseline");
  const candMap = normalizeCases(candidate, "candidate");
  const allIds = new Set([...baseMap.keys(), ...candMap.keys()]);

  const regressedCases: string[] = [];
  const improvedCases: string[] = [];
  const removedCases: string[] = [];
  const addedCases: string[] = [];
  let unchangedCases = 0;

  for (const id of allIds) {
    const inBase = baseMap.has(id);
    const inCand = candMap.has(id);
    if (inBase && !inCand) {
      removedCases.push(id);
    } else if (!inBase && inCand) {
      addedCases.push(id);
    } else {
      const b = baseMap.get(id);
      const c = candMap.get(id);
      if (b === true && c === false) regressedCases.push(id);
      else if (b === false && c === true) improvedCases.push(id);
      else unchangedCases += 1;
    }
  }

  const baselinePassRate = computeRate(baseMap, baseline.passRate);
  const candidatePassRate = computeRate(candMap, candidate.passRate);
  const passRateDeltaPct = Number(((candidatePassRate - baselinePassRate) * 100).toFixed(2));
  const failOnRegression = opts.failOnRegression !== false;
  const failOnMissing = opts.failOnMissing !== false;
  const passedGate =
    (!failOnRegression || regressedCases.length === 0) &&
    (!failOnMissing || removedCases.length === 0);

  return {
    baselinePassRate,
    candidatePassRate,
    passRateDeltaPct,
    baselineCases: baseMap.size,
    candidateCases: candMap.size,
    regressedCases: regressedCases.sort(),
    improvedCases: improvedCases.sort(),
    removedCases: removedCases.sort(),
    addedCases: addedCases.sort(),
    unchangedCases,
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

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
  addedCases: string[];
  removedCases: string[];
  unchangedCases: number;
  passedGate: boolean;
}

function normalizeCases(trace: EvalTraceSummary): Map<string, boolean> {
  const map = new Map<string, boolean>();
  const list = trace.cases ?? trace.results ?? [];
  list.forEach((c, idx) => {
    const id = String(c.id ?? c.caseId ?? `case-${idx + 1}`);
    if (map.has(id)) throw new Error(`Duplicate eval case ID: ${id}`);
    map.set(id, Boolean(c.passed));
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
 * Compares two real evaluation trace objects and flags any case-level regressions (pass -> fail).
 */
export function diffEvalRuns(
  baseline: EvalTraceSummary,
  candidate: EvalTraceSummary,
  opts: { failOnRegression?: boolean; failOnRemoval?: boolean } = {}
): EvalDiffReport {
  const baseMap = normalizeCases(baseline);
  const candMap = normalizeCases(candidate);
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
  // A baseline requires all its cases unless the caller explicitly allows removal.
  const passedGate = (opts.failOnRegression === false || !regressedCases.length)
    && (opts.failOnRemoval === false || !removedCases.length);

  return {
    baselinePassRate,
    candidatePassRate,
    passRateDeltaPct,
    regressedCases: regressedCases.sort(),
    improvedCases: improvedCases.sort(),
    addedCases: addedCases.sort(),
    removedCases: removedCases.sort(),
    unchangedCases,
    passedGate,
  };
}

export function diffEvalTraceFiles(baselinePath: string, candidatePath: string): EvalDiffReport {
  const base = JSON.parse(fs.readFileSync(baselinePath, "utf8")) as EvalTraceSummary;
  const cand = JSON.parse(fs.readFileSync(candidatePath, "utf8")) as EvalTraceSummary;
  return diffEvalRuns(base, cand);
}

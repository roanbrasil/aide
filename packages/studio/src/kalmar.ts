import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A single run record written by `kalmar_track::Tracker::write_jsonl`. */
export interface KalmarRun {
  id: string;
  experiment: string;
  params: Record<string, string>;
  metrics: Record<string, number>;
  tags: Record<string, string>;
}

/** Reads `.kalmar/runs.jsonl` from a project directory, returning `[]` if missing. */
export function readKalmarRuns(workspaceDir: string): KalmarRun[] {
  const filePath = join(workspaceDir, ".kalmar", "runs.jsonl");
  if (!existsSync(filePath)) {
    return [];
  }
  const raw = readFileSync(filePath, "utf8");
  const runs: KalmarRun[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Partial<KalmarRun>;
      if (typeof parsed.id === "string" && typeof parsed.experiment === "string") {
        runs.push({
          id: parsed.id,
          experiment: parsed.experiment,
          params: parsed.params ?? {},
          metrics: parsed.metrics ?? {},
          tags: parsed.tags ?? {},
        });
      }
    } catch {
      // Skip malformed JSONL lines so partial writes never crash Studio.
    }
  }
  return runs;
}

/** Groups tracked runs by experiment name and computes the run count per experiment. */
export function summarizeKalmarRuns(runs: KalmarRun[]): Record<string, { count: number; latestRunId: string }> {
  const summary: Record<string, { count: number; latestRunId: string }> = {};
  for (const run of runs) {
    const entry = summary[run.experiment];
    if (!entry) {
      summary[run.experiment] = { count: 1, latestRunId: run.id };
    } else {
      entry.count += 1;
      entry.latestRunId = run.id;
    }
  }
  return summary;
}

export interface KalmarMetricDiff {
  key: string;
  base: number | null;
  candidate: number | null;
  delta: number | null;
  pct: number | null;
}

export interface KalmarKvDiff {
  key: string;
  base: string | null;
  candidate: string | null;
  changed: boolean;
}

export interface KalmarRunDiff {
  baseId: string;
  candidateId: string;
  baseExperiment: string;
  candidateExperiment: string;
  metrics: KalmarMetricDiff[];
  params: KalmarKvDiff[];
  tags: KalmarKvDiff[];
}

function diffStringRecord(
  base: Record<string, string>,
  candidate: Record<string, string>
): KalmarKvDiff[] {
  const keys = Array.from(new Set([...Object.keys(base), ...Object.keys(candidate)])).sort();
  return keys.map((key) => {
    const b = key in base ? base[key] : null;
    const c = key in candidate ? candidate[key] : null;
    return { key, base: b, candidate: c, changed: b !== c };
  });
}

/** Computes metric, param, and tag deltas between two Kalmar runs. */
export function diffKalmarRuns(base: KalmarRun, candidate: KalmarRun): KalmarRunDiff {
  const metricKeys = Array.from(
    new Set([...Object.keys(base.metrics ?? {}), ...Object.keys(candidate.metrics ?? {})])
  ).sort();
  const metrics: KalmarMetricDiff[] = metricKeys.map((key) => {
    const b = typeof base.metrics?.[key] === "number" ? base.metrics[key] : null;
    const c = typeof candidate.metrics?.[key] === "number" ? candidate.metrics[key] : null;
    const delta = b !== null && c !== null ? Number((c - b).toFixed(6)) : null;
    const pct =
      b !== null && c !== null && b !== 0 ? Number((((c - b) / Math.abs(b)) * 100).toFixed(2)) : null;
    return { key, base: b, candidate: c, delta, pct };
  });
  return {
    baseId: base.id,
    candidateId: candidate.id,
    baseExperiment: base.experiment,
    candidateExperiment: candidate.experiment,
    metrics,
    params: diffStringRecord(base.params ?? {}, candidate.params ?? {}),
    tags: diffStringRecord(base.tags ?? {}, candidate.tags ?? {}),
  };
}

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

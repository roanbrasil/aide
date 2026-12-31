import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { computeSlaBurnRate, type SlaBurnRateReport } from "./v090-wave2.js";
import { getArenaLeaderboard } from "./swarm-arena.js";
import { listDvrSessions } from "../collab/session-dvr.js";
import { listA2UISurfaces } from "../ui/a2ui.js";

// ---------------------------------------------------------------------------
// 1. Live Telemetry & Cost/SLA Snapshot
// ---------------------------------------------------------------------------

export interface LiveTelemetrySnapshot {
  generatedAt: string;
  missionsTotal: number;
  missionsFailed: number;
  avgMissionLatencyMs: number | null;
  dvrSessions: number;
  a2uiSurfaces: number;
  arenaModelsRanked: number;
  sla: SlaBurnRateReport | {
    status: "no_data";
    sloTargetPct: number;
    observedAvailabilityPct: null;
    errorBudgetRemainingPct: null;
    burnRate: null;
  };
}

export function collectLiveTelemetrySnapshot(rootDir: string): LiveTelemetrySnapshot {
  const root = path.resolve(rootDir);
  const missionsDir = path.join(root, ".aide", "runs", "missions");
  let missionsTotal = 0;
  let missionsFailed = 0;
  let latencySum = 0;
  let latencySamples = 0;

  if (fs.existsSync(missionsDir)) {
    for (const f of fs.readdirSync(missionsDir).filter((x) => x.endsWith(".json"))) {
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(missionsDir, f), "utf8")) as {
          status?: string;
          durationMs?: number;
        };
        if (rec.status !== "completed" && rec.status !== "failed") continue;
        missionsTotal++;
        if (rec.status === "failed") missionsFailed++;
        if (typeof rec.durationMs === "number" && Number.isFinite(rec.durationMs) && rec.durationMs >= 0) {
          latencySum += rec.durationMs;
          latencySamples++;
        }
      } catch {
        // ignore corrupted files
      }
    }
  }

  const avgMissionLatencyMs = latencySamples ? Math.round(latencySum / latencySamples) : null;
  const sla: LiveTelemetrySnapshot["sla"] = missionsTotal === 0 ? {
    status: "no_data",
    sloTargetPct: 99,
    observedAvailabilityPct: null,
    errorBudgetRemainingPct: null,
    burnRate: null,
  } : computeSlaBurnRate({
    totalRequests: missionsTotal,
    failedRequests: missionsFailed,
    sloTargetPct: 99.0,
  });

  return {
    generatedAt: new Date().toISOString(),
    missionsTotal,
    missionsFailed,
    avgMissionLatencyMs,
    dvrSessions: listDvrSessions(root).length,
    a2uiSurfaces: listA2UISurfaces(root).length,
    arenaModelsRanked: getArenaLeaderboard(root).length,
    sla,
  };
}

// ---------------------------------------------------------------------------
// 2. Custom Eval Rubric Builder & Scorer
// ---------------------------------------------------------------------------

export interface RubricCriterion {
  id: string;
  label: string;
  weight: number;
  mustContain?: string;
  mustNotContain?: string;
  regex?: string;
  minLength?: number;
}

export interface EvalRubric {
  id: string;
  name: string;
  passScorePct: number;
  criteria: RubricCriterion[];
}

export interface RubricScoreResult {
  rubricId: string;
  scorePct: number;
  passed: boolean;
  details: Array<{ id: string; label: string; passed: boolean; weight: number }>;
}

function rubricsDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "rubrics");
}

export function saveEvalRubric(rootDir: string, rubric: EvalRubric): EvalRubric {
  const dir = rubricsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const safeId = rubric.id.replace(/[^a-zA-Z0-9._-]/g, "_");
  const normalized: EvalRubric = { ...rubric, id: safeId };
  fs.writeFileSync(path.join(dir, `${safeId}.json`), JSON.stringify(normalized, null, 2), "utf8");
  return normalized;
}

export function listEvalRubrics(rootDir: string): EvalRubric[] {
  const dir = rubricsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  const out: EvalRubric[] = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as EvalRubric);
    } catch {
      // skip invalid json
    }
  }
  return out;
}

export function scoreWithRubric(output: string, rubric: EvalRubric): RubricScoreResult {
  let totalWeight = 0;
  let earnedWeight = 0;
  const details: RubricScoreResult["details"] = [];

  for (const c of rubric.criteria) {
    const w = Math.max(1, c.weight);
    totalWeight += w;
    let ok = true;
    if (c.mustContain && !output.includes(c.mustContain)) ok = false;
    if (c.mustNotContain && output.includes(c.mustNotContain)) ok = false;
    if (c.regex && !new RegExp(c.regex, "i").test(output)) ok = false;
    if (typeof c.minLength === "number" && output.length < c.minLength) ok = false;
    if (ok) earnedWeight += w;
    details.push({ id: c.id, label: c.label, passed: ok, weight: w });
  }

  const scorePct = totalWeight > 0 ? Number(((earnedWeight / totalWeight) * 100).toFixed(1)) : 0;
  return {
    rubricId: rubric.id,
    scorePct,
    passed: scorePct >= rubric.passScorePct,
    details,
  };
}

// ---------------------------------------------------------------------------
// 3. Automated Test-Fail -> Patch -> Re-Test Auto-Fix Loop
// ---------------------------------------------------------------------------

export interface AutoFixIteration {
  iteration: number;
  exitCode: number;
  passed: boolean;
  outputTail: string;
  patchApplied?: string;
}

export interface AutoFixLoopResult {
  fixed: boolean;
  iterations: AutoFixIteration[];
}

/**
 * Executes a real shell/binary test command, invokes `applyPatch` with the failing output,
 * and re-runs until tests pass or `maxIterations` is reached.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function runAutoFixLoop(
  rootDir: string,
  input: {
    command: string;
    args?: string[];
    maxIterations?: number;
    applyPatch: (failureOutput: string, iteration: number) => Promise<string | null> | string | null;
  }
): Promise<AutoFixLoopResult> {
  const maxIter = Math.max(1, Math.min(input.maxIterations ?? 3, 10));
  const iterations: AutoFixIteration[] = [];

  for (let i = 1; i <= maxIter; i++) {
    const run = spawnSync(input.command, input.args ?? [], {
      cwd: path.resolve(rootDir),
      encoding: "utf8",
      timeout: 30_000,
    });
    const combined = `${run.stdout ?? ""}\n${run.stderr ?? ""}`.trim();
    const exitCode = run.status ?? 1;
    const passed = exitCode === 0;
    const record: AutoFixIteration = {
      iteration: i,
      exitCode,
      passed,
      outputTail: combined.slice(-600),
    };
    if (passed) {
      iterations.push(record);
      return { fixed: true, iterations };
    }
    if (i < maxIter) {
      const patchSummary = await input.applyPatch(combined, i);
      if (patchSummary) record.patchApplied = patchSummary;
      iterations.push(record);
      if (!patchSummary) break;
    } else {
      iterations.push(record);
    }
  }
  return { fixed: false, iterations };
}

// ---------------------------------------------------------------------------
// 4. Live Event Inspector & Replay Filter
// ---------------------------------------------------------------------------

export interface InspectedEvent {
  source: string;
  timestamp?: string;
  payload: Record<string, unknown>;
}

export function inspectLiveEvents(
  rootDir: string,
  opts: { query?: string; limit?: number } = {}
): InspectedEvent[] {
  const root = path.resolve(rootDir);
  const limit = Math.max(1, Math.min(opts.limit ?? 50, 500));
  const q = opts.query?.toLowerCase().trim() ?? "";
  const candidateDirs = [
    path.join(root, ".aide", "events"),
    path.join(root, ".aide", "runs", "dvr"),
    path.join(root, ".aide", "runs", "a2ui"),
  ];
  const out: InspectedEvent[] = [];

  for (const dir of candidateDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
      const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n");
      for (const line of lines) {
        if (!line.trim()) continue;
        if (q && !line.toLowerCase().includes(q)) continue;
        try {
          const payload = JSON.parse(line) as Record<string, unknown>;
          out.push({
            source: `${path.basename(dir)}/${file}`,
            timestamp: typeof payload.timestamp === "string" ? payload.timestamp : typeof payload.submittedAt === "string" ? payload.submittedAt : undefined,
            payload,
          });
        } catch {
          // ignore malformed jsonl lines
        }
      }
    }
  }
  return out.slice(-limit).reverse();
}

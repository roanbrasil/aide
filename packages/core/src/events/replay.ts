import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { EventEnvelope, LoadedAideProject } from "../types.js";
import { readTopicEvents } from "./bus.js";
import { runAgentGraph } from "../harness/run-graph.js";
import { evaluateRuntimeGuard, DEFAULT_RUNTIME_GUARDS } from "../policies/runtime.js";
import type { PluginRegistry } from "../plugins/registry.js";

export interface ReplayEventOutcome {
  eventId: string;
  ts: string;
  passed: boolean;
  latencyMs: number;
  policyViolations: string[];
  output?: unknown;
  error?: string;
}

export interface ReplayEvalReport {
  replayId: string;
  source: string;
  agentId: string;
  total: number;
  passed: number;
  failed: number;
  passRate: number;
  avgLatencyMs: number;
  policyViolations: number;
  outcomes: ReplayEventOutcome[];
  createdAt: string;
  savedTo?: string;
}

export interface ReplayDiffSummary {
  baselineId: string;
  candidateId: string;
  passRateDelta: number;
  avgLatencyDeltaMs: number;
  regressions: string[]; // eventIds that passed in baseline and failed in candidate
  improvements: string[]; // eventIds that failed in baseline and passed in candidate
  missingEvents: string[]; // eventIds in the baseline that the candidate never replayed
}

function loadJsonlEvents(filePath: string, limit?: number): EventEnvelope[] {
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
  const out: EventEnvelope[] = [];
  for (let i = 0; i < lines.length; i++) {
    try {
      const parsed = JSON.parse(lines[i]) as Partial<EventEnvelope>;
      out.push({
        id: parsed.id ?? `line-${i + 1}`,
        ts: parsed.ts ?? new Date().toISOString(),
        topic: parsed.topic ?? path.basename(filePath, ".jsonl"),
        source: parsed.source ?? "replay-file",
        payload: parsed.payload !== undefined ? parsed.payload : parsed,
      });
    } catch {
      // Skip malformed JSONL line
    }
  }
  return limit && limit > 0 ? out.slice(-limit) : out;
}

/**
 * Replays recorded event streams (from an Event Bus topic or a JSONL file) through
 * the real project agent and runtime policy/PII guardrails (#164).
 */
export async function replayEventsThroughEval(
  project: LoadedAideProject,
  topicOrFile: string,
  options: {
    agentId?: string;
    limit?: number;
    registry?: PluginRegistry;
  } = {}
): Promise<ReplayEvalReport> {
  const absCandidate = path.resolve(project.rootDir, topicOrFile);
  const events: EventEnvelope[] =
    fs.existsSync(absCandidate) && fs.statSync(absCandidate).isFile()
      ? loadJsonlEvents(absCandidate, options.limit)
      : await readTopicEvents(project, topicOrFile, {
          limit: options.limit,
          registry: options.registry,
        });

  const agentId = options.agentId ?? project.manifest.agents[0]?.id ?? "default";
  const outcomes: ReplayEventOutcome[] = [];
  let totalLatency = 0;
  let totalViolations = 0;

  for (const ev of events) {
    const started = Date.now();
    const input: Record<string, unknown> =
      ev.payload && typeof ev.payload === "object" && !Array.isArray(ev.payload)
        ? (ev.payload as Record<string, unknown>)
        : { input: ev.payload };

    try {
      const run = await runAgentGraph(project, agentId, input);
      const latencyMs = Date.now() - started;
      totalLatency += latencyMs;

      const outputText = JSON.stringify(run.state ?? {});
      const guard = evaluateRuntimeGuard(outputText, DEFAULT_RUNTIME_GUARDS, "output");
      const violations = guard.decisions.filter((d) => d.triggered).map((d) => d.ruleId);
      totalViolations += violations.length;

      const ok = run.status === "completed";
      const passed = ok && guard.allowed && violations.length === 0;
      outcomes.push({
        eventId: ev.id,
        ts: ev.ts,
        passed,
        latencyMs,
        policyViolations: violations,
        output: run.state,
        error: ok ? undefined : run.error ?? run.steps.find((s) => s.status === "error")?.error ?? "Agent run failed",
      });
    } catch (err) {
      const latencyMs = Date.now() - started;
      totalLatency += latencyMs;
      outcomes.push({
        eventId: ev.id,
        ts: ev.ts,
        passed: false,
        latencyMs,
        policyViolations: [],
        error: (err as Error).message,
      });
    }
  }

  const total = outcomes.length;
  const passed = outcomes.filter((o) => o.passed).length;
  const failed = total - passed;
  const replayId = `replay_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

  const report: ReplayEvalReport = {
    replayId,
    source: topicOrFile,
    agentId,
    total,
    passed,
    failed,
    passRate: total === 0 ? 0 : passed / total,
    avgLatencyMs: total === 0 ? 0 : Math.round(totalLatency / total),
    policyViolations: totalViolations,
    outcomes,
    createdAt: new Date().toISOString(),
  };

  const runsDir = path.join(project.rootDir, ".aide", "runs");
  fs.mkdirSync(runsDir, { recursive: true });
  const savedAbs = path.join(runsDir, `${replayId}.json`);
  fs.writeFileSync(savedAbs, JSON.stringify(report, null, 2), "utf8");
  report.savedTo = path.relative(project.rootDir, savedAbs).replace(/\\/g, "/");

  return report;
}

/**
 * Compares two replay runs to highlight regressions, improvements, and latency delta (#164).
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function diffReplayRuns(baseline: ReplayEvalReport, candidate: ReplayEvalReport): ReplayDiffSummary {
  const baseById = new Map(baseline.outcomes.map((o) => [o.eventId, o]));
  const regressions: string[] = [];
  const improvements: string[] = [];

  for (const cand of candidate.outcomes) {
    const base = baseById.get(cand.eventId);
    if (!base) continue;
    if (base.passed && !cand.passed) regressions.push(cand.eventId);
    if (!base.passed && cand.passed) improvements.push(cand.eventId);
  }

  const replayed = new Set(candidate.outcomes.map((o) => o.eventId));

  return {
    baselineId: baseline.replayId,
    candidateId: candidate.replayId,
    passRateDelta: Number((candidate.passRate - baseline.passRate).toFixed(4)),
    avgLatencyDeltaMs: candidate.avgLatencyMs - baseline.avgLatencyMs,
    regressions,
    improvements,
    missingEvents: [...baseById.keys()].filter((id) => !replayed.has(id)),
  };
}

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import type { FlowRunResult, LoadedAideProject } from "../types.js";
import { runAgentGraph, type GraphRunResult } from "../harness/run-graph.js";
import { runFlow, type FlowRuntime } from "../flows/engine.js";

export interface ScheduleSpec {
  id: string;
  name: string;
  cron: string; // Standard 5-field cron: min hour dom mon dow
  kind: "agent" | "flow";
  targetId: string;
  input?: Record<string, unknown>;
  enabled: boolean;
}

export type ScheduleRunStatus = "completed" | "failed" | "waiting_approval";

export interface ScheduleRunRecord {
  runId: string;
  scheduleId: string;
  kind: "agent" | "flow";
  targetId: string;
  triggeredAt: string;
  finishedAt: string;
  status: ScheduleRunStatus;
  ok: boolean;
  approvalId?: string;
  result?: unknown;
  error?: string;
}

export interface RunScheduleOptions {
  flowRuntime?: FlowRuntime;
}

interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
}

function parseCronField(field: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of field.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) throw new Error(`Empty cron segment in "${field}"`);
    const [rangePart, stepPart] = trimmed.split("/");
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) throw new Error(`Invalid cron step "${stepPart}"`);

    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart.includes("-")) {
        const [a, b] = rangePart.split("-").map(Number);
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < min || b > max || a > b) {
          throw new Error(`Invalid cron range "${rangePart}" (${min}-${max})`);
        }
        start = a;
        end = b;
      } else {
        const val = Number(rangePart);
        if (!Number.isInteger(val) || val < min || val > max) {
          throw new Error(`Invalid cron value "${rangePart}" (${min}-${max})`);
        }
        start = val;
        end = stepPart !== undefined ? max : val;
      }
    }
    for (let v = start; v <= end; v += step) out.add(v);
  }
  return out;
}

export function parseCronExpression(expr: string): ParsedCron {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(`Cron expression must have 5 fields (min hour dom mon dow), got "${expr}"`);
  }
  return {
    minutes: parseCronField(parts[0], 0, 59),
    hours: parseCronField(parts[1], 0, 23),
    daysOfMonth: parseCronField(parts[2], 1, 31),
    months: parseCronField(parts[3], 1, 12),
    daysOfWeek: parseCronField(parts[4], 0, 6),
  };
}

/**
 * Computes the next UTC Date matching a 5-field cron expression after `fromDate`.
 */
export function getNextCronRun(expr: string, fromDate: Date = new Date()): Date {
  const parsed = parseCronExpression(expr);
  const cursor = new Date(fromDate.getTime());
  cursor.setUTCSeconds(0, 0);
  cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);

  const maxIterations = 60 * 24 * 366; // up to 1 year ahead
  for (let i = 0; i < maxIterations; i++) {
    if (
      parsed.months.has(cursor.getUTCMonth() + 1) &&
      parsed.daysOfMonth.has(cursor.getUTCDate()) &&
      parsed.daysOfWeek.has(cursor.getUTCDay()) &&
      parsed.hours.has(cursor.getUTCHours()) &&
      parsed.minutes.has(cursor.getUTCMinutes())
    ) {
      return cursor;
    }
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }
  throw new Error(`No matching run found within 1 year for cron "${expr}"`);
}

function getSchedulesFile(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "schedules.yaml");
}

export function listSchedules(rootDir: string): ScheduleSpec[] {
  const file = getSchedulesFile(rootDir);
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as { schedules?: ScheduleSpec[] } | null;
  return Array.isArray(parsed?.schedules) ? parsed.schedules : [];
}

export function saveSchedule(rootDir: string, spec: ScheduleSpec): ScheduleSpec {
  parseCronExpression(spec.cron); // validate before saving
  const existing = listSchedules(rootDir).filter((s) => s.id !== spec.id);
  existing.push(spec);
  const file = getSchedulesFile(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ schedules: existing }), "utf8");
  return spec;
}

export function removeSchedule(rootDir: string, scheduleId: string): boolean {
  const existing = listSchedules(rootDir);
  const next = existing.filter((s) => s.id !== scheduleId);
  if (next.length === existing.length) return false;
  const file = getSchedulesFile(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ schedules: next }), "utf8");
  return true;
}

function extractAgentError(res: GraphRunResult, targetId: string): string {
  const stepError = res.steps?.find((s) => s.status === "error" && s.error)?.error;
  return res.error || stepError || `Agent "${targetId}" failed`;
}

function extractFlowError(res: FlowRunResult, targetId: string): string {
  const stepError =
    res.steps?.find((s) => s.status === "error" && s.error)?.error ??
    res.steps?.find((s) => s.error)?.error;
  return stepError || `Flow "${targetId}" failed`;
}

export async function runScheduleNow(
  project: LoadedAideProject,
  scheduleId: string,
  options: RunScheduleOptions = {}
): Promise<ScheduleRunRecord> {
  const spec = listSchedules(project.rootDir).find((s) => s.id === scheduleId);
  if (!spec) throw new Error(`Schedule "${scheduleId}" not found.`);

  const runId = `sched_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const triggeredAt = new Date().toISOString();
  let status: ScheduleRunStatus = "completed";
  let ok = true;
  let approvalId: string | undefined;
  let result: unknown;
  let error: string | undefined;

  try {
    if (spec.kind === "flow") {
      const flowRes = runFlow(project, spec.targetId, spec.input ?? {}, {
        queueApprovals: true,
        ...options.flowRuntime,
      });
      result = flowRes;
      if (flowRes.status === "completed") {
        status = "completed";
        ok = true;
      } else if (flowRes.status === "waiting_approval") {
        status = "waiting_approval";
        ok = false;
        approvalId = flowRes.approvalId;
      } else {
        status = "failed";
        ok = false;
        error = extractFlowError(flowRes, spec.targetId);
      }
    } else {
      const graphRes = await runAgentGraph(project, spec.targetId, spec.input ?? {});
      result = graphRes;
      if (graphRes.status === "completed") {
        status = "completed";
        ok = true;
      } else {
        status = "failed";
        ok = false;
        error = extractAgentError(graphRes, spec.targetId);
      }
    }
  } catch (err) {
    status = "failed";
    ok = false;
    error = err instanceof Error ? err.message : String(err);
  }

  const record: ScheduleRunRecord = {
    runId,
    scheduleId: spec.id,
    kind: spec.kind,
    targetId: spec.targetId,
    triggeredAt,
    finishedAt: new Date().toISOString(),
    status,
    ok,
    ...(approvalId ? { approvalId } : {}),
    ...(result !== undefined ? { result } : {}),
    ...(error ? { error } : {}),
  };

  const runsDir = path.join(project.rootDir, ".aide", "runs", "schedules");
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(path.join(runsDir, `${runId}.json`), JSON.stringify(record, null, 2), "utf8");
  return record;
}

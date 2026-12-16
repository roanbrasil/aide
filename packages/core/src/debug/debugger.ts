import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { LoadedAideProject } from "../types.js";
import { runAgentGraph, type GraphRunResult } from "../harness/run-graph.js";

export interface AgentBreakpoint {
  nodeId: string;
  condition?: string; // e.g. "status == 'error'" or "durationMs > 50"
  enabled: boolean;
}

export interface DebugStepFrame {
  stepIndex: number;
  nodeId: string;
  status: "ok" | "error";
  durationMs: number;
  input: unknown;
  output: unknown;
  error?: string;
  hitBreakpoint: boolean;
  breakpointReason?: string;
  changedKeys: string[];
}

export interface DebugSessionTrace {
  sessionId: string;
  agentId: string;
  createdAt: string;
  status: "completed" | "failed";
  breakpoints: AgentBreakpoint[];
  hitBreakpoints: number[];
  frames: DebugStepFrame[];
  finalState: unknown;
  logs: string;
}

function evaluateBreakpointCondition(condition: string, frame: { status: string; durationMs: number; output: unknown }): boolean {
  const trimmed = condition.trim();
  if (!trimmed) return true;
  const eqMatch = trimmed.match(/^([a-zA-Z0-9_.]+)\s*==\s*['"]?([^'"]+)['"]?$/);
  if (eqMatch) {
    const [, field, expected] = eqMatch;
    const actual = resolveField(frame, field);
    return String(actual) === expected;
  }
  const gtMatch = trimmed.match(/^([a-zA-Z0-9_.]+)\s*>\s*(\d+(?:\.\d+)?)$/);
  if (gtMatch) {
    const [, field, limit] = gtMatch;
    const actual = Number(resolveField(frame, field));
    return !Number.isNaN(actual) && actual > Number(limit);
  }
  return true;
}

function resolveField(obj: unknown, dotted: string): unknown {
  let cur: unknown = obj;
  for (const seg of dotted.split(".")) {
    if (cur && typeof cur === "object" && seg in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function computeChangedKeys(input: unknown, output: unknown): string[] {
  if (!output || typeof output !== "object" || Array.isArray(output)) return [];
  const inObj = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const outObj = output as Record<string, unknown>;
  const changed: string[] = [];
  for (const key of Object.keys(outObj)) {
    if (JSON.stringify(inObj[key]) !== JSON.stringify(outObj[key])) {
      changed.push(key);
    }
  }
  return changed.sort();
}

/**
 * Executes an agent graph and builds a step-through debug trace with breakpoint evaluation,
 * per-node state diffs, and durable persistence under `.aide/runs/debug/`.
 */
export async function startAgentDebugSession(
  project: LoadedAideProject,
  opts: {
    agentId?: string;
    input?: Record<string, unknown>;
    breakpoints?: AgentBreakpoint[];
  } = {}
): Promise<DebugSessionTrace> {
  const breakpoints = opts.breakpoints ?? [];
  const run: GraphRunResult = await runAgentGraph(project, opts.agentId, opts.input ?? {});

  const hitBreakpoints: number[] = [];
  const frames: DebugStepFrame[] = run.steps.map((step, idx) => {
    const matchingBp = breakpoints.find((bp) => bp.enabled && bp.nodeId === step.nodeId);
    let hit = false;
    let breakpointReason: string | undefined;
    if (matchingBp) {
      if (!matchingBp.condition || evaluateBreakpointCondition(matchingBp.condition, step)) {
        hit = true;
        breakpointReason = matchingBp.condition
          ? `Breakpoint on ${step.nodeId} (${matchingBp.condition})`
          : `Breakpoint on ${step.nodeId}`;
        hitBreakpoints.push(idx);
      }
    }
    return {
      stepIndex: idx,
      nodeId: step.nodeId,
      status: step.status,
      durationMs: step.durationMs,
      input: step.input,
      output: step.output,
      ...(step.error ? { error: step.error } : {}),
      hitBreakpoint: hit,
      ...(breakpointReason ? { breakpointReason } : {}),
      changedKeys: computeChangedKeys(step.input, step.output),
    };
  });

  const trace: DebugSessionTrace = {
    sessionId: `dbg_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    agentId: run.agentId,
    createdAt: new Date().toISOString(),
    status: run.status,
    breakpoints,
    hitBreakpoints,
    frames,
    finalState: run.state,
    logs: run.logs,
  };

  const outDir = path.join(project.rootDir, ".aide", "runs", "debug");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${trace.sessionId}.json`), JSON.stringify(trace, null, 2), "utf8");
  return trace;
}

export function listDebugSessions(rootDir: string): DebugSessionTrace[] {
  const dir = path.join(path.resolve(rootDir), ".aide", "runs", "debug");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as DebugSessionTrace)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

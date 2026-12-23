import type { LoadedAideProject } from "../types.js";
import { runAgentGraph, type GraphRunResult } from "./run-graph.js";

export type CanvasStreamEvent =
  | { type: "run.start"; agentId: string; timestamp: string }
  | { type: "node.start"; nodeId: string; index: number; timestamp: string }
  | {
      type: "node.finish";
      nodeId: string;
      index: number;
      status: "ok" | "error";
      durationMs: number;
      outputPreview: string;
      error?: string;
      timestamp: string;
    }
  | {
      type: "run.complete";
      agentId: string;
      status: "completed" | "failed";
      totalSteps: number;
      totalDurationMs: number;
      error?: string;
      timestamp: string;
    };

/**
 * Executes a real agent graph and emits structured live Canvas streaming events
 * (`run.start`, `node.start`, `node.finish`, `run.complete`) suitable for SSE (#59).
 */
export async function streamAgentGraphExecution(
  project: LoadedAideProject,
  opts: {
    agentId?: string;
    input?: Record<string, unknown>;
    timeoutMs?: number;
    onEvent: (ev: CanvasStreamEvent) => void;
  }
): Promise<GraphRunResult> {
  const agentId = opts.agentId ?? project.manifest.agents[0]?.id ?? "default";
  opts.onEvent({ type: "run.start", agentId, timestamp: new Date().toISOString() });

  const result = await runAgentGraph(project, agentId, opts.input ?? {}, opts.timeoutMs ?? 30_000);
  let totalDurationMs = 0;

  for (let i = 0; i < result.steps.length; i++) {
    const step = result.steps[i];
    totalDurationMs += step.durationMs ?? 0;
    opts.onEvent({ type: "node.start", nodeId: step.nodeId, index: i, timestamp: new Date().toISOString() });
    const preview =
      typeof step.output === "string"
        ? step.output.slice(0, 240)
        : JSON.stringify(step.output ?? "").slice(0, 240);
    opts.onEvent({
      type: "node.finish",
      nodeId: step.nodeId,
      index: i,
      status: step.status,
      durationMs: step.durationMs ?? 0,
      outputPreview: preview,
      error: step.error,
      timestamp: new Date().toISOString(),
    });
  }

  opts.onEvent({
    type: "run.complete",
    agentId: result.agentId,
    status: result.status,
    totalSteps: result.steps.length,
    totalDurationMs,
    error: result.error,
    timestamp: new Date().toISOString(),
  });
  return result;
}

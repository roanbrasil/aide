import type { LoadedAideProject } from "../types.js";
import { runAgentGraph } from "../harness/run-graph.js";

export interface NodeProfileEntry {
  nodeId: string;
  durationMs: number;
  sharePct: number;
  status: "ok" | "error";
}

export interface AgentProfileReport {
  agentId: string;
  totalDurationMs: number;
  bottleneckNodeId: string | null;
  nodes: NodeProfileEntry[];
  recommendations: string[];
}

/**
 * Profiles a real agent graph execution and computes per-node latency shares,
 * bottleneck identification, and optimization recommendations.
 */
export async function profileAgentExecution(
  project: LoadedAideProject,
  opts: { agentId?: string; input?: Record<string, unknown> } = {}
): Promise<AgentProfileReport> {
  const run = await runAgentGraph(project, opts.agentId, opts.input ?? {});
  const totalDurationMs = Math.max(
    1,
    run.steps.reduce((acc, s) => acc + Math.max(0, s.durationMs), 0)
  );

  const nodes: NodeProfileEntry[] = run.steps.map((s) => ({
    nodeId: s.nodeId,
    durationMs: s.durationMs,
    sharePct: Number(((Math.max(0, s.durationMs) / totalDurationMs) * 100).toFixed(1)),
    status: s.status,
  }));

  const sorted = [...nodes].sort((a, b) => b.durationMs - a.durationMs);
  const bottleneck = sorted[0] ?? null;
  const recommendations: string[] = [];
  if (bottleneck && bottleneck.sharePct >= 60) {
    recommendations.push(
      `Node "${bottleneck.nodeId}" accounts for ${bottleneck.sharePct}% of runtime — consider caching via Model Gateway or splitting work.`
    );
  }
  if (nodes.length >= 4) {
    recommendations.push("Review independent nodes that can be fanned out using a `parallel` block.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Execution latency is well-balanced across graph nodes.");
  }

  return {
    agentId: run.agentId,
    totalDurationMs,
    bottleneckNodeId: bottleneck?.nodeId ?? null,
    nodes,
    recommendations,
  };
}

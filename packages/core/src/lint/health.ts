import fs from "node:fs";
import path from "node:path";
import type { LoadedAideProject } from "../types.js";

export interface ProjectHealthMetrics {
  projectName: string;
  agentCount: number;
  totalNodes: number;
  totalEdges: number;
  orphanNodes: string[];
  evalSuiteCount: number;
  policyCount: number;
  agentsWithEvals: number;
  agentSourceLines: Record<string, number>;
  healthScore: number; // 0-100
  findings: string[];
}

/**
 * Computes structural & quality health metrics for an AIDE project
 * (graph orphan nodes, agent LOC, eval & policy coverage, 0-100 score).
 */
export function analyzeProjectHealth(project: LoadedAideProject): ProjectHealthMetrics {
  let totalNodes = 0;
  let totalEdges = 0;
  const orphanNodes: string[] = [];

  for (const g of project.graphs) {
    totalNodes += g.nodes.length;
    totalEdges += g.edges.length;
    if (g.nodes.length > 1) {
      const connected = new Set<string>();
      for (const e of g.edges) {
        connected.add(e.from);
        connected.add(e.to);
      }
      for (const n of g.nodes) {
        if (!connected.has(n.id)) orphanNodes.push(`${g.agentId}:${n.id}`);
      }
    }
  }

  const agentSourceLines: Record<string, number> = {};
  for (const ag of project.manifest.agents) {
    const abs = path.resolve(project.rootDir, ag.entry);
    if (fs.existsSync(abs)) {
      agentSourceLines[ag.id] = fs.readFileSync(abs, "utf8").split(/\r?\n/).length;
    }
  }

  const evaluatedAgents = new Set(project.evals.map((s) => s.agent));
  const agentsWithEvals = project.manifest.agents.filter((a) => evaluatedAgents.has(a.id)).length;

  let score = 100;
  const findings: string[] = [];
  if (project.evals.length === 0) {
    score -= 25;
    findings.push("No evaluation suites defined under evals/.");
  }
  if (project.policies.length === 0) {
    score -= 25;
    findings.push("No safety policies defined under policies/.");
  }
  if (orphanNodes.length > 0) {
    score -= Math.min(20, orphanNodes.length * 10);
    findings.push(`Detected ${orphanNodes.length} orphan graph node(s): ${orphanNodes.join(", ")}`);
  }
  if (project.manifest.agents.length > 0 && agentsWithEvals < project.manifest.agents.length) {
    score -= 15;
    findings.push(`Only ${agentsWithEvals}/${project.manifest.agents.length} agent(s) have eval coverage.`);
  }

  return {
    projectName: project.manifest.name,
    agentCount: project.manifest.agents.length,
    totalNodes,
    totalEdges,
    orphanNodes,
    evalSuiteCount: project.evals.length,
    policyCount: project.policies.length,
    agentsWithEvals,
    agentSourceLines,
    healthScore: Math.max(0, score),
    findings,
  };
}

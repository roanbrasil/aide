import type { LoadedAideProject } from "../types.js";
import { runEvalSuite } from "../evals/runner.js";
import { runPolicyChecks } from "../policies/engine.js";
import { runSecurityScan } from "../security/scanner.js";
import { runSupplyChainScan } from "../security/supply-chain.js";
import { evaluateGovernance } from "../governance/govern.js";
import { ApprovalQueue } from "../approvals/queue.js";
import { loadProjectRules, loadSubAgents } from "./engine.js";

export interface SoloPhaseStep {
  phase: "discover" | "build" | "evaluate" | "harden" | "govern" | "deploy";
  status: "passed" | "failed" | "awaiting_approval";
  summary: string;
}

export interface SoloRunReport {
  mode: "solo";
  brief: string;
  project: string;
  passed: boolean;
  approvalId?: string;
  rulesApplied: string[];
  subAgentsAvailable: string[];
  steps: SoloPhaseStep[];
  timestamp: string;
}

/**
 * SOLO FDE Mode Orchestrator (#156).
 * Executes the full 6-phase FDE lifecycle autonomously from a client brief,
 * pausing at a durable human-in-the-loop approval checkpoint before deployment.
 */
export async function runSoloFdeMode(
  project: LoadedAideProject,
  brief: string,
  options: { requireApproval?: boolean } = {}
): Promise<SoloRunReport> {
  const rules = loadProjectRules(project.rootDir);
  const subAgents = loadSubAgents(project.rootDir);
  const steps: SoloPhaseStep[] = [];

  // 1. Discover
  const systemsCount = project.discovery.reduce((sum, d) => sum + d.systems.length, 0);
  steps.push({
    phase: "discover",
    status: systemsCount > 0 ? "passed" : "failed",
    summary: systemsCount > 0 ? `Mapped ${systemsCount} client system(s) in discovery/` : "No discovery systems mapped yet",
  });

  // 2. Build
  const nodesCount = project.graphs.reduce((sum, g) => sum + g.nodes.length, 0);
  steps.push({
    phase: "build",
    status: nodesCount > 0 ? "passed" : "failed",
    summary: `Verified ${project.graphs.length} agent graph(s) (${nodesCount} nodes), ${rules.length} rule(s), ${subAgents.length} sub-agent(s)`,
  });

  // 3. Evaluate
  const evalRes = project.evals.length > 0 ? await runEvalSuite(project, project.evals[0].id) : null;
  steps.push({
    phase: "evaluate",
    status: evalRes && evalRes.status === "passed" ? "passed" : "failed",
    summary: evalRes
      ? `Suite "${evalRes.suiteId}": ${evalRes.passed}/${evalRes.total} passed (${Math.round(evalRes.passRate * 100)}%)`
      : "No eval suites found",
  });

  // 4. Harden (Policies + AI Security Scan + Supply-Chain Scan)
  const polRes = runPolicyChecks(project);
  const secRes = runSecurityScan(project);
  const scRes = runSupplyChainScan(project);
  const hardenPassed = polRes.passed && secRes.passed && scRes.passed;
  steps.push({
    phase: "harden",
    status: hardenPassed ? "passed" : "failed",
    summary: `Policies: ${polRes.passed ? "OK" : "FAIL"} · AI Security: ${secRes.findings.length} finding(s) · Supply-Chain: ${scRes.passed ? "OK" : "FAIL"}`,
  });

  // 5. Govern
  const govRes = evaluateGovernance(project);
  steps.push({
    phase: "govern",
    status: govRes.passed ? "passed" : "failed",
    summary: `Risk tier "${govRes.riskTier}": ${govRes.completenessPct}% complete (${govRes.passed ? "PASSED" : `missing: ${govRes.missingFields.join(", ")}`})`,
  });

  // 6. Deploy (Durable Human-in-the-Loop Approval Checkpoint)
  const preDeployOk = steps.every((s) => s.status === "passed");
  let approvalId: string | undefined;
  if (preDeployOk && options.requireApproval !== false) {
    const queue = new ApprovalQueue(project.rootDir);
    const req = queue.requestApproval({
      runId: `solo_${Date.now()}`,
      agentId: project.manifest.agents[0]?.id ?? "solo",
      nodeId: "deploy_gate",
      reason: `SOLO FDE run ready for deployment: "${brief}"`,
      input: { brief },
      proposedOutput: { target: project.deployTargets[0]?.id ?? "default", allGatesPassed: true },
    });
    approvalId = req.id;
    steps.push({
      phase: "deploy",
      status: "awaiting_approval",
      summary: `Paused for human sign-off (approval ID: ${req.id})`,
    });
  } else {
    steps.push({
      phase: "deploy",
      status: preDeployOk ? "passed" : "failed",
      summary: preDeployOk ? "Ready to package release bundle" : "Blocked by earlier lifecycle phase failure",
    });
  }

  return {
    mode: "solo",
    brief,
    project: project.manifest.name,
    passed: preDeployOk,
    approvalId,
    rulesApplied: rules.map((r) => r.id),
    subAgentsAvailable: subAgents.map((s) => s.id),
    steps,
    timestamp: new Date().toISOString(),
  };
}

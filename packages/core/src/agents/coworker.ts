import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { LoadedAideProject } from "../types.js";
import { validateAideProject } from "../project/validator.js";
import { runPolicyChecks } from "../policies/engine.js";
import { loadRecentEvalRuns } from "../evals/runner.js";
import { evaluateProjectOpsScorecard } from "../mlops/ops-scorecard.js";

export type CoworkerSubagentRole =
  | "discovery_researcher"
  | "policy_auditor"
  | "eval_diagnostician"
  | "deploy_packager";

export interface CoworkerTaskStep {
  id: string;
  role: CoworkerSubagentRole;
  title: string;
  status: "passed" | "needs_attention" | "approval_required";
  findings: string[];
  recommendedActions: string[];
  requiresHumanApproval: boolean;
}

export interface CoworkerRunReport {
  runId: string;
  goal: string;
  project: string;
  timestamp: string;
  readiness: "ready" | "blocked" | "needs_review";
  steps: CoworkerTaskStep[];
  pendingApprovals: Array<{ stepId: string; action: string; reason: string }>;
}

/**
 * Generates an explicit multi-agent engineering plan for the FDE Coworker pane.
 */
export function planCoworkerGoal(goal: string): Array<{ id: string; role: CoworkerSubagentRole; title: string; requiresHumanApproval: boolean }> {
  return [
    { id: "step-discover", role: "discovery_researcher", title: `Inspect project graph & manifests for: ${goal}`, requiresHumanApproval: false },
    { id: "step-policy", role: "policy_auditor", title: "Audit whole-project policies, PII, secrets & cross-references", requiresHumanApproval: false },
    { id: "step-eval", role: "eval_diagnostician", title: "Diagnose latest eval runs & failing trace nodes", requiresHumanApproval: false },
    { id: "step-deploy", role: "deploy_packager", title: "Evaluate MLOps/LLMOps readiness & release gate posture", requiresHumanApproval: true },
  ];
}

/**
 * Runs the autonomous FDE Coworker analysis pipeline across the single Git project model
 * using real core engines (validator, policy engine, eval trace store, ops scorecard).
 * Never mutates project source or ships a release without explicit human approval.
 */
export function runCoworkerPipeline(
  project: LoadedAideProject,
  goal = "Verify release readiness and diagnose failing checks"
): CoworkerRunReport {
  const runId = `cw_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const validation = validateAideProject(project.rootDir);
  const policies = runPolicyChecks(project);
  const recentRuns = loadRecentEvalRuns(project.rootDir, 3);
  const scorecard = evaluateProjectOpsScorecard(project.rootDir);

  const steps: CoworkerTaskStep[] = [];
  const pendingApprovals: CoworkerRunReport["pendingApprovals"] = [];

  // 1. Discovery Researcher
  steps.push({
    id: "step-discover",
    role: "discovery_researcher",
    title: "Project graph, schemas & cross-references",
    status: validation.valid ? "passed" : "needs_attention",
    findings: validation.valid
      ? [
          `Validated ${validation.checkedFiles} YAML file(s) with 0 schema/cross-ref errors.`,
          `Agents: ${project.manifest.agents.length}, Evals: ${project.evals.length}, Flows: ${project.flows.length}, Deploy targets: ${project.deployTargets.length}.`,
        ]
      : validation.issues.slice(0, 10).map((i) => `${i.file}${i.line ? `:${i.line}` : ""} — ${i.message}`),
    recommendedActions: validation.valid
      ? []
      : ["Run `aide validate` and fix the reported schema/cross-reference issues."],
    requiresHumanApproval: false,
  });

  // 2. Policy Auditor
  steps.push({
    id: "step-policy",
    role: "policy_auditor",
    title: "Whole-project guardrail & PII audit",
    status: policies.passed ? "passed" : "needs_attention",
    findings: policies.passed
      ? [`All ${policies.checkedRules} guardrail rule(s) passed (${policies.warnings} warning(s)).`]
      : policies.diagnostics.slice(0, 10).map((d) => `${d.file}:${d.line} [${d.severity}] (${d.ruleId}) ${d.message}`),
    recommendedActions: policies.passed
      ? []
      : ["Remediate flagged policy violations or add scoped `aide-ignore` suppressions where justified."],
    requiresHumanApproval: false,
  });

  // 3. Eval Diagnostician
  const latest = recentRuns[0];
  const evalFindings: string[] = [];
  const evalActions: string[] = [];
  let evalStatus: CoworkerTaskStep["status"] = "passed";
  if (!latest) {
    evalStatus = project.evals.length > 0 ? "needs_attention" : "passed";
    evalFindings.push(
      project.evals.length > 0
        ? `No eval runs recorded yet under .aide/runs/ for ${project.evals.length} suite(s).`
        : "No eval suites defined in evals/."
    );
    if (project.evals.length > 0) evalActions.push("Run `aide eval run` to establish a real trace baseline.");
  } else {
    evalFindings.push(
      `Latest run ${latest.runId} (${latest.suiteId}): ${latest.passed}/${latest.total} passed (${Math.round(latest.passRate * 100)}%)${latest.simulated ? " [SIMULATED]" : ""}.`
    );
    for (const [node, count] of Object.entries(latest.failuresByNode ?? {})) {
      evalFindings.push(`Node "${node}" accounted for ${count} failure(s).`);
    }
    if (latest.status !== "passed" || latest.simulated) {
      evalStatus = "needs_attention";
      evalActions.push(
        latest.simulated
          ? "Re-run evals without `--simulate` so release gates accept the trace."
          : "Inspect failing node traces and propose targeted fixes before re-running `aide eval run`."
      );
    }
  }
  steps.push({
    id: "step-eval",
    role: "eval_diagnostician",
    title: "Eval trace diagnosis",
    status: evalStatus,
    findings: evalFindings,
    recommendedActions: evalActions,
    requiresHumanApproval: false,
  });

  // 4. Deploy Packager (always gated by human approval for actual release)
  const needsApproval = project.deployTargets.length > 0;
  steps.push({
    id: "step-deploy",
    role: "deploy_packager",
    title: "Release readiness & approval checkpoint",
    status: needsApproval ? "approval_required" : "passed",
    findings: [
      `Ops Scorecard: ${scorecard.overallScorePct}% (${scorecard.pillars.length} pillars).`,
      `Deploy targets configured: ${project.deployTargets.map((t) => t.id).join(", ") || "none"}.`,
    ],
    recommendedActions: needsApproval
      ? [`After human review, run \`aide deploy approve --target ${project.deployTargets[0].id} --by <name>\` and \`aide deploy pack\`.`]
      : ["Add a target under deploy/ to enable air-gap bundle packaging."],
    requiresHumanApproval: needsApproval,
  });
  if (needsApproval) {
    pendingApprovals.push({
      stepId: "step-deploy",
      action: `aide deploy pack --target ${project.deployTargets[0].id}`,
      reason: "Packaging and promoting a deployment bundle requires explicit human approval.",
    });
  }

  const hasFailure = steps.some((s) => s.status === "needs_attention");
  const report: CoworkerRunReport = {
    runId,
    goal,
    project: project.manifest.name,
    timestamp: new Date().toISOString(),
    readiness: hasFailure ? "blocked" : needsApproval ? "needs_review" : "ready",
    steps,
    pendingApprovals,
  };

  const outDir = path.join(project.rootDir, ".aide", "runs", "coworker");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${runId}.json`), JSON.stringify(report, null, 2), "utf8");
  return report;
}

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { DeployApproval, DeployPackResult, LoadedAideProject } from "../types.js";
import { runEvalSuite } from "../evals/runner.js";
import { runPolicyChecks } from "../policies/engine.js";

const APPROVALS_REL_PATH = path.join(".aide", "deploy-approvals.json");

/**
 * Resolves the current Git HEAD commit SHA for a project directory, or null if not a Git repo.
 */
export function resolveProjectCommitSha(rootDir: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^[0-9a-f]{7,40}$/i.test(out) ? out : null;
  } catch {
    return null;
  }
}

/**
 * Loads recorded deploy approvals from `.aide/deploy-approvals.json`.
 */
export function loadDeployApprovals(rootDir: string): DeployApproval[] {
  const file = path.join(rootDir, APPROVALS_REL_PATH);
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? (parsed as DeployApproval[]) : [];
  } catch {
    return [];
  }
}

/**
 * Records a human release approval for a deploy target bound to the current commit SHA.
 */
export function recordDeployApproval(
  project: LoadedAideProject,
  targetId: string,
  approver: string,
  note?: string
): DeployApproval {
  const target = project.deployTargets.find((t) => t.id === targetId);
  if (!target) {
    throw new Error(`Deploy target "${targetId}" not found in deploy/`);
  }
  const cleanApprover = approver.trim();
  if (!cleanApprover) {
    throw new Error("Approver identity is required (use --by <name-or-email>).");
  }
  const commitSha = resolveProjectCommitSha(project.rootDir) ?? "no-git";
  const approval: DeployApproval = {
    targetId,
    approver: cleanApprover,
    commitSha,
    timestamp: new Date().toISOString(),
    ...(note && note.trim() ? { note: note.trim() } : {}),
  };

  const file = path.join(project.rootDir, APPROVALS_REL_PATH);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = loadDeployApprovals(project.rootDir);
  existing.push(approval);
  fs.writeFileSync(file, JSON.stringify(existing, null, 2), "utf8");
  return approval;
}

/**
 * Finds the latest valid approval matching `targetId` and the current `commitSha`.
 */
export function findValidDeployApproval(
  rootDir: string,
  targetId: string,
  commitSha: string | null
): DeployApproval | undefined {
  const approvals = loadDeployApprovals(rootDir);
  const expectedSha = commitSha ?? "no-git";
  for (let i = approvals.length - 1; i >= 0; i--) {
    const a = approvals[i];
    if (a.targetId === targetId && a.commitSha === expectedSha) {
      return a;
    }
  }
  return undefined;
}

/**
 * Validates deployment gates (policies, every eval suite, and human approval) and packages
 * an air-gap-ready deployment bundle (Dockerfile, Kubernetes manifest, and release metadata).
 */
export async function packDeployBundle(
  project: LoadedAideProject,
  targetId?: string,
  options: { force?: boolean; forceReason?: string } = {}
): Promise<DeployPackResult> {
  const target = targetId
    ? project.deployTargets.find((t) => t.id === targetId)
    : project.deployTargets[0];

  if (!target) {
    throw new Error(
      targetId
        ? `Deploy target "${targetId}" not found in deploy/`
        : `No deploy targets found in ${project.rootDir}/deploy/`
    );
  }

  const commitSha = resolveProjectCommitSha(project.rootDir);
  const gates: DeployPackResult["gates"] = [];
  const evalRunIds: string[] = [];

  // Gate 1: Policies
  const policyRes = runPolicyChecks(project);
  if (target.gates?.requirePoliciesPass !== false) {
    gates.push({
      name: "policies",
      passed: policyRes.passed,
      detail: policyRes.passed
        ? `All ${policyRes.checkedRules} guardrail rules passed`
        : `${policyRes.errors} policy error(s), ${policyRes.warnings} warning(s)`,
    });
  }

  // Gate 2: Evals — every suite must pass; requiring evals with none defined fails closed
  if (target.gates?.requireEvalsPass !== false) {
    if (project.evals.length === 0 && target.gates?.requireEvalsPass === true) {
      gates.push({ name: "evals", passed: false, detail: "Evals are required but evals/ has no suite" });
    }
    for (const suite of project.evals) {
      const evalRes = await runEvalSuite(project, suite.id);
      evalRunIds.push(evalRes.runId);
      const minRate = target.gates?.minEvalPassRate ?? evalRes.passThreshold;
      gates.push({
        name: project.evals.length > 1 ? `evals:${suite.id}` : "evals",
        // A simulated run never executed the agent, so it cannot release anything.
        passed: !evalRes.simulated && evalRes.passRate >= minRate,
        simulated: evalRes.simulated,
        detail: `Suite "${evalRes.suiteId}": ${evalRes.passed}/${evalRes.total} passed (${Math.round(
          evalRes.passRate * 100
        )}%, required >= ${Math.round(minRate * 100)}%)${evalRes.simulated ? " — SIMULATED, the agent was not executed" : ""}`,
      });
    }
  }

  // Gate 3: Human approval bound to targetId + current commit SHA
  let approval: DeployApproval | undefined;
  if (target.gates?.requireHumanApproval === true) {
    approval = findValidDeployApproval(project.rootDir, target.id, commitSha);
    const shaLabel = commitSha ? commitSha.slice(0, 12) : "no-git";
    gates.push({
      name: "human_approval",
      passed: Boolean(approval),
      detail: approval
        ? `Approved by ${approval.approver} at ${approval.timestamp} for commit ${shaLabel}`
        : `Missing human approval for target "${target.id}" at commit ${shaLabel} (run: aide deploy approve --target ${target.id} --by <name>)`,
    });
  }

  const allPassed = gates.every((g) => g.passed);
  const bundleDir = path.join(project.rootDir, "deploy", "bundles", target.id);
  const timestamp = new Date().toISOString();
  const forced = Boolean(options.force && !allPassed);
  const forceReason = forced ? (options.forceReason?.trim() || "unspecified") : undefined;

  if (!allPassed && !options.force) {
    return {
      targetId: target.id,
      bundleDir,
      status: "blocked_by_gates",
      commitSha: commitSha ?? undefined,
      evalRunIds,
      approval,
      gates,
      files: [],
      timestamp,
    };
  }

  fs.mkdirSync(bundleDir, { recursive: true });
  const generatedFiles: string[] = [];

  // 1. Dockerfile
  const primaryAgent = project.manifest.agents[0];
  const dockerfile =
    primaryAgent?.runtime === "python"
      ? `FROM python:3.11-slim\nWORKDIR /app\nCOPY aide.yaml ./\nCOPY agents/ ./agents/\nCOPY contracts/ ./contracts/\nCOPY policies/ ./policies/\nENV AIDE_NETWORK_MODE=${project.manifest.network?.mode ?? "closed"}\nCMD ["python", "${primaryAgent.entry}"]\n`
      : `FROM node:20-alpine\nWORKDIR /app\nCOPY aide.yaml ./\nCOPY agents/ ./agents/\nCOPY contracts/ ./contracts/\nCOPY policies/ ./policies/\nENV AIDE_NETWORK_MODE=${project.manifest.network?.mode ?? "closed"}\nCMD ["node", "${primaryAgent?.entry ?? "agents/index.js"}"]\n`;
  fs.writeFileSync(path.join(bundleDir, "Dockerfile"), dockerfile, "utf8");
  generatedFiles.push("Dockerfile");

  // 2. Kubernetes Deployment Manifest
  const k8sManifest = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${project.manifest.name}
  namespace: ${target.namespace ?? "aide-agents"}
  labels:
    app.kubernetes.io/managed-by: aide
    aide.dev/target: ${target.id}
spec:
  replicas: 2
  selector:
    matchLabels:
      app: ${project.manifest.name}
  template:
    metadata:
      labels:
        app: ${project.manifest.name}
    spec:
      containers:
        - name: agent
          image: ${target.registry ?? "registry.client.internal"}/${project.manifest.name}:${project.manifest.version}
          env:
            - name: AIDE_NETWORK_MODE
              value: "${project.manifest.network?.mode ?? "closed"}"
            - name: OTEL_EXPORTER_OTLP_ENDPOINT
              value: "${target.observability?.otlpEndpoint ?? "http://otel-collector.internal:4318"}"
`;
  fs.writeFileSync(path.join(bundleDir, "deployment.yaml"), k8sManifest, "utf8");
  generatedFiles.push("deployment.yaml");

  // 3. Air-gap release manifest
  const releaseManifest = {
    project: project.manifest.name,
    version: project.manifest.version,
    target: target.id,
    environment: target.environment,
    strategy: target.strategy,
    networkMode: project.manifest.network?.mode ?? "closed",
    commitSha: commitSha ?? undefined,
    evalRunIds,
    approval: approval ?? undefined,
    forced,
    ...(forceReason ? { forceReason } : {}),
    evalsSimulated: gates.some((g) => g.simulated),
    gates,
    generatedAt: timestamp,
  };
  fs.writeFileSync(
    path.join(bundleDir, "release-manifest.json"),
    JSON.stringify(releaseManifest, null, 2),
    "utf8"
  );
  generatedFiles.push("release-manifest.json");

  return {
    targetId: target.id,
    bundleDir,
    status: "packaged",
    commitSha: commitSha ?? undefined,
    evalRunIds,
    approval,
    ...(forceReason ? { forceReason } : {}),
    gates,
    files: generatedFiles,
    timestamp,
  };
}

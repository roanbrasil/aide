import fs from "node:fs";
import path from "node:path";
import type { DeployPackResult, LoadedAideProject } from "../types.js";
import { runEvalSuite } from "../evals/runner.js";
import { runPolicyChecks } from "../policies/engine.js";

/**
 * Validates deployment gates (eval pass rate + policy checks) and packages
 * an air-gap-ready deployment bundle (Dockerfile, Kubernetes manifest, and release metadata).
 */
export async function packDeployBundle(
  project: LoadedAideProject,
  targetId?: string,
  options: { force?: boolean } = {}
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

  const gates: DeployPackResult["gates"] = [];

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

  const allPassed = gates.every((g) => g.passed);
  const bundleDir = path.join(project.rootDir, "deploy", "bundles", target.id);
  const timestamp = new Date().toISOString();

  if (!allPassed && !options.force) {
    return {
      targetId: target.id,
      bundleDir,
      status: "blocked_by_gates",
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
    forced: Boolean(options.force && !allPassed),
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
    gates,
    files: generatedFiles,
    timestamp,
  };
}

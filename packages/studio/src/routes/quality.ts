import fs from "node:fs";
import path from "node:path";
import {
  loadAideProject,
  runEvalSuite,
  runValidation,
  runPolicyChecks,
  runSecurityScan,
  toSarif,
  evaluateRuntimeGuard,
  DEFAULT_RUNTIME_GUARDS,
  defaultSecretStore,
  runSupplyChainScan,
  auditDataset,
  parseDatasetJsonl,
  evaluateGovernance,
  generateSystemCardMarkdown,
  exportAgentGraphMermaid,
  exportAgentGraphSvg,
  generateProjectReportMarkdown,
  listCompliancePacks,
  evaluateCompliancePack,
  exportComplianceEvidencePackage,
  runPerfLoadTest,
  listPerfReports,
  loadPerfReport,
  comparePerfRuns,
  loadAuthConfig,
  readAuthAuditLog,
  listOtlpTraces,
  OWASP_REDTEAM_PROBES,
  runRedTeamSuite,
  generateDiagnosticsBundle,
  listMultiTurnSuites,
  runMultiTurnEval,
  synthesizeEvalDataset,
  runEnvironmentPreflight,
  evaluateSandboxCommand,
  diffEvalRuns,
  auditSecretRotations,
  scanProjectDependencies,
  analyzeProjectHealth,
  inspectPromptFirewall,
  generateDirectorySbom,
  checkDataResidency,
  computeReleaseReadiness,
  computeRougeL,
  computeTokenF1,
  checkNumericConsistency,
  scanDiffForSecrets,
  lintDockerfile,
  getStudioOpsSnapshot,
  listActiveWaivers,
  inspectPromptSecurity,
  evaluateAgentQuorum,
  PiiPseudonymizer,
  buildTraceFlamegraph,
  collectLiveTelemetrySnapshot,
  saveEvalRubric,
  listEvalRubrics,
  scoreWithRubric,
  runRegressionWatchdog,
  scanProjectOwaspRulePacks,
  generateSignedEvidenceBundle,
  runCiComplianceGate,
  exportGovernanceSyncPayload,
  evaluateProjectOpsScorecard,
  probeContainerEngine,
  buildContainerSandboxSpec,
  type ResidencyPolicy,
  type PerfLoadProfile,
  type PerfRegressionThresholds,
  type RiskTier,
  type RuntimeGuardRule,
  type GuardPhase,
  resolveInProject,
} from "@aide-ide/core";
import { readBody, sendJson } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function qualityRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, urlObj, pathname, projectDir, registry, token } = ctx;

  if (pathname === "/api/eval/run" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { suiteId?: string; simulate?: boolean };
    const project = loadAideProject(projectDir);
    const result = await runEvalSuite(project, body.suiteId, registry, { simulate: body.simulate === true });
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/policy/check" && req.method === "POST") {
    const project = loadAideProject(projectDir);
    const result = runPolicyChecks(project);
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/validate/run" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { profile?: string; skipEvals?: boolean };
    const project = loadAideProject(projectDir);
    const result = await runValidation(project, {
      profile: body.profile === "regulated" ? "regulated" : "standard",
      skipEvals: body.skipEvals === true,
    });
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/security/scan" && req.method === "POST") {
    const project = loadAideProject(projectDir);
    const body = JSON.parse((await readBody(req)) || "{}") as { format?: string };
    const result = runSecurityScan(project);
    return sendJson(res, 200, body.format === "sarif" ? toSarif(result) : result);
  }

  if (pathname === "/api/guardrails/test" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as {
      payload: unknown;
      phase?: GuardPhase;
      rules?: RuntimeGuardRule[];
      steps?: number;
      costUsd?: number;
    };
    const result = evaluateRuntimeGuard(
      body.payload,
      body.rules ?? DEFAULT_RUNTIME_GUARDS,
      body.phase ?? "input",
      { steps: body.steps, costUsd: body.costUsd }
    );
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/secrets" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    const env = urlObj.searchParams.get("env") ?? "default";
    const required = (project.manifest.models ?? [])
      .map((m) => m.apiKeyEnv)
      .filter((k): k is string => Boolean(k));
    return sendJson(res, 200, { secrets: defaultSecretStore.listStatuses(required, env) });
  }

  if (pathname === "/api/secrets" && req.method === "POST") {
    const { name, value, env } = JSON.parse(await readBody(req)) as {
      name: string;
      value: string;
      env?: string;
    };
    defaultSecretStore.setSecret(name, value, env ?? "default");
    return sendJson(res, 200, { ok: true, name, env: env ?? "default" });
  }

  if (pathname === "/api/secrets" && req.method === "DELETE") {
    const name = urlObj.searchParams.get("name") ?? "";
    const env = urlObj.searchParams.get("env") ?? "default";
    const deleted = defaultSecretStore.deleteSecret(name, env);
    return sendJson(res, 200, { ok: deleted, name, env });
  }

  if (pathname === "/api/security/supply-chain" && req.method === "POST") {
    const project = loadAideProject(projectDir);
    const body = JSON.parse((await readBody(req)) || "{}");
    return sendJson(res, 200, runSupplyChainScan(project, body));
  }

  if (pathname === "/api/datasets/audit" && req.method === "POST") {
    const { path: relPath } = JSON.parse(await readBody(req)) as { path: string };
    const abs = resolveInProject(projectDir, relPath);
    const cases = parseDatasetJsonl(fs.readFileSync(abs, "utf8"));
    return sendJson(res, 200, auditDataset(cases));
  }

  if (pathname === "/api/govern" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, {
      governance: evaluateGovernance(project),
      systemCard: generateSystemCardMarkdown(project),
    });
  }

  if (pathname === "/api/report" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    const format = urlObj.searchParams.get("format") ?? "md";
    const graph = project.graphs[0];
    if (format === "mermaid" && graph) {
      return sendJson(res, 200, { format, content: exportAgentGraphMermaid(graph) });
    }
    if (format === "svg" && graph) {
      return sendJson(res, 200, { format, content: exportAgentGraphSvg(graph) });
    }
    return sendJson(res, 200, { format: "md", content: generateProjectReportMarkdown(project) });
  }

  // --- Compliance Framework Packs (#112) ---
  if (pathname === "/api/compliance/packs" && req.method === "GET") {
    return sendJson(res, 200, { packs: listCompliancePacks(projectDir) });
  }

  if (pathname === "/api/compliance/evaluate" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { packId?: string; riskTier?: RiskTier };
    const project = loadAideProject(projectDir);
    return sendJson(
      res,
      200,
      evaluateCompliancePack(project, body.packId ?? "eu-ai-act", { riskTier: body.riskTier })
    );
  }

  if (pathname === "/api/compliance/export" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { packId?: string; riskTier?: RiskTier };
    const project = loadAideProject(projectDir);
    return sendJson(
      res,
      200,
      exportComplianceEvidencePackage(project, body.packId ?? "eu-ai-act", { riskTier: body.riskTier })
    );
  }

  // --- Load & Latency Testing (#111) ---
  if (pathname === "/api/perf/runs" && req.method === "GET") {
    return sendJson(res, 200, { runs: listPerfReports(projectDir) });
  }

  if (pathname === "/api/perf/run" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as PerfLoadProfile;
    const project = loadAideProject(projectDir);
    const report = await runPerfLoadTest(project, body);
    return sendJson(res, 200, report);
  }

  if (pathname === "/api/perf/compare" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as {
      baselineRunId: string;
      candidateRunId: string;
      thresholds?: PerfRegressionThresholds;
    };
    const cmp = comparePerfRuns(
      loadPerfReport(projectDir, body.baselineRunId),
      loadPerfReport(projectDir, body.candidateRunId),
      body.thresholds
    );
    return sendJson(res, 200, cmp);
  }

  // --- Enterprise SSO & RBAC Auth (#137) ---
  if (pathname === "/api/auth/config" && req.method === "GET") {
    return sendJson(res, 200, loadAuthConfig(projectDir));
  }

  if (pathname === "/api/auth/audit" && req.method === "GET") {
    return sendJson(res, 200, { entries: readAuthAuditLog(projectDir) });
  }

  // --- OpenTelemetry GenAI Traces, AGENTS.md Interop & OWASP Red-Team ---
  if (pathname === "/api/traces" && req.method === "GET") {
    return sendJson(res, 200, { traces: listOtlpTraces(projectDir) });
  }

  if (pathname === "/api/redteam/probes" && req.method === "GET") {
    return sendJson(res, 200, { probes: OWASP_REDTEAM_PROBES });
  }

  if (pathname === "/api/redteam/run" && req.method === "POST") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, runRedTeamSuite(project));
  }

  if (pathname === "/api/support/diagnostics" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const project = loadAideProject(projectDir);
    return sendJson(
      res,
      200,
      generateDiagnosticsBundle(project, {
        userDescription: typeof body.description === "string" ? body.description : undefined,
        extraLogs: typeof body.logs === "string" ? body.logs : undefined,
      })
    );
  }

  if (pathname === "/api/multiturn/suites" && req.method === "GET") {
    return sendJson(res, 200, { suites: listMultiTurnSuites(projectDir) });
  }

  if (pathname === "/api/multiturn/run" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const project = loadAideProject(projectDir);
    const suites = listMultiTurnSuites(projectDir);
    const target = suites.find((s) => s.id === body.suiteId) ?? suites[0];
    if (!target) return sendJson(res, 404, { error: "Multi-turn suite not found" });
    return sendJson(res, 200, await runMultiTurnEval(project, target));
  }

  if (pathname === "/api/datasets/synthesize" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, synthesizeEvalDataset(projectDir, { outRelPath: typeof body.outRelPath === "string" ? body.outRelPath : undefined }));
  }

  if (pathname === "/api/support/preflight" && req.method === "GET") {
    return sendJson(res, 200, await runEnvironmentPreflight());
  }

  // --- Second 10-Feature Batch Endpoints ---
  if (pathname === "/api/sandbox/check" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, evaluateSandboxCommand(Array.isArray(body.argv) ? body.argv.map(String) : [], {
      allowedBinaries: Array.isArray(body.allowedBinaries) ? body.allowedBinaries.map(String) : ["python3", "node"],
    }));
  }

  if (pathname === "/api/evals/diff" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, diffEvalRuns((body.baseline ?? {}) as Record<string, unknown>, (body.candidate ?? {}) as Record<string, unknown>));
  }

  if (pathname === "/api/secrets/audit" && req.method === "GET") {
    return sendJson(res, 200, auditSecretRotations(projectDir));
  }

  if (pathname === "/api/security/licenses" && req.method === "GET") {
    return sendJson(res, 200, scanProjectDependencies(projectDir));
  }

  if (pathname === "/api/firewall/check" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, inspectPromptFirewall(String(body.prompt ?? "")));
  }

  if (pathname === "/api/sbom" && req.method === "GET") {
    return sendJson(res, 200, generateDirectorySbom(projectDir));
  }

  if (pathname === "/api/residency/check" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      checkDataResidency(
        String(body.endpoint ?? ""),
        (body.policy as ResidencyPolicy) ?? "AIRGAP",
        Array.isArray(body.approvedHosts) ? body.approvedHosts.map(String) : []
      )
    );
  }

  if (pathname === "/api/readiness" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    const health = analyzeProjectHealth(project);
    const redteam = runRedTeamSuite(project);
    const secrets = auditSecretRotations(projectDir);
    const licenses = scanProjectDependencies(projectDir);
    return sendJson(
      res,
      200,
      computeReleaseReadiness({
        healthScore: health.healthScore,
        evalPassRate: health.evalSuiteCount > 0 ? 1 : 0,
        policyErrors: 0,
        redTeamScorePct: redteam.resilienceScorePct,
        expiredSecrets: secrets.expiredCount,
        deniedLicenses: licenses.deniedCount,
      })
    );
  }

  if (pathname === "/api/evals/metrics" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const ref = String(body.reference ?? "");
    const cand = String(body.candidate ?? "");
    return sendJson(res, 200, {
      rougeL: computeRougeL(ref, cand),
      tokenF1: computeTokenF1(ref, cand),
      numericConsistency: checkNumericConsistency(cand, ref),
    });
  }

  if (pathname === "/api/audit/diff" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, { findings: scanDiffForSecrets(String(body.diff ?? "")) });
  }

  if (pathname === "/api/audit/dockerfile" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, lintDockerfile(String(body.dockerfile ?? "")));
  }

  // --- Features 81–100: Operations Snapshot, Tree Stats, Env Example, Waivers, BM25 ---
  if (pathname === "/api/ops/snapshot" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, await getStudioOpsSnapshot(project));
  }

  if (pathname === "/api/governance/waivers" && req.method === "GET") {
    return sendJson(res, 200, { waivers: listActiveWaivers(projectDir) });
  }

  if (pathname === "/api/firewall/scan" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, inspectPromptSecurity(String(body.prompt ?? "")));
  }

  // --- v0.9.0 Wave 3: Live Telemetry, Rubrics, Quorum, PII Vault, Flamegraph & Event Inspector ---
  if (pathname === "/api/telemetry/live" && req.method === "GET") {
    return sendJson(res, 200, collectLiveTelemetrySnapshot(projectDir));
  }

  if (pathname === "/api/rubrics" && req.method === "GET") {
    return sendJson(res, 200, { rubrics: listEvalRubrics(projectDir) });
  }

  if (pathname === "/api/rubrics" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      saveEvalRubric(projectDir, {
        id: String(body.id ?? `rubric_${Date.now()}`),
        name: String(body.name ?? "Custom Rubric"),
        passScorePct: Number(body.passScorePct ?? 80),
        criteria: Array.isArray(body.criteria) ? (body.criteria as never[]) : [],
      })
    );
  }

  if (pathname === "/api/rubrics/score" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const rubrics = listEvalRubrics(projectDir);
    const rubric = rubrics.find((r) => r.id === String(body.rubricId ?? ""));
    if (!rubric) return sendJson(res, 404, { error: "Rubric not found" });
    return sendJson(res, 200, scoreWithRubric(String(body.output ?? ""), rubric));
  }

  if (pathname === "/api/quorum/evaluate" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const votes = Array.isArray(body.votes) ? (body.votes as Array<{ agentId: string; answer: string; weight?: number }>) : [];
    return sendJson(res, 200, evaluateAgentQuorum(votes, Number(body.thresholdPct ?? 60)));
  }

  if (pathname === "/api/pii/anonymize" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const vault = new PiiPseudonymizer();
    const resMask = vault.anonymize(String(body.text ?? ""));
    return sendJson(res, 200, { masked: resMask.text, replacements: resMask.replacements, restored: vault.restore(resMask.text) });
  }

  if (pathname === "/api/flamegraph/build" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const spans = Array.isArray(body.spans) ? (body.spans as Array<{ name: string; parent?: string; durationMs: number }>) : [];
    return sendJson(res, 200, buildTraceFlamegraph(spans));
  }

  if (pathname === "/api/watchdog" && req.method === "GET") {
    return sendJson(res, 200, runRegressionWatchdog(projectDir));
  }

  if (pathname === "/api/owasp/scan" && req.method === "GET") {
    return sendJson(res, 200, scanProjectOwaspRulePacks(projectDir));
  }

  if (pathname === "/api/compliance/evidence" && req.method === "POST") {
    return sendJson(res, 200, generateSignedEvidenceBundle(projectDir, { signingSecret: token }));
  }

  if (pathname === "/api/ci/gate" && req.method === "GET") {
    return sendJson(res, 200, runCiComplianceGate(projectDir));
  }

  if (pathname === "/api/governance/sync" && req.method === "GET") {
    const fw = (urlObj.searchParams.get("framework") ?? "EU-AI-ACT") as "NIST-AI-RMF" | "EU-AI-ACT" | "ISO-42001";
    return sendJson(res, 200, exportGovernanceSyncPayload(projectDir, fw));
  }

  if (pathname === "/api/ops/scorecard" && req.method === "GET") {
    return sendJson(res, 200, evaluateProjectOpsScorecard(projectDir));
  }

  if (pathname === "/api/sandbox/container-check" && req.method === "GET") {
    return sendJson(res, 200, probeContainerEngine());
  }

  if (pathname === "/api/sandbox/container-spec" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      buildContainerSandboxSpec({
        workspaceDir: projectDir,
        command: Array.isArray(body.command) ? body.command.map(String) : ["python3", "--version"],
        image: typeof body.image === "string" ? body.image : undefined,
      })
    );
  }

  return NOT_HANDLED;
}

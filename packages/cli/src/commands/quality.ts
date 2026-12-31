import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  loadAideProject,
  runEvalSuite,
  loadEvalRunById,
  saveEvalBaseline,
  checkAgainstEvalBaseline,
  diffEvalRuns,
  type EvalDiffReport,
  evalRunToJUnit,
  evalRunToSarif,
  evalRunToMarkdown,
  runPolicyChecks,
  policyResultToSarif,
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
  createDefaultPluginRegistry,
  loadProjectPlugins,
  listCompliancePacks,
  evaluateCompliancePack,
  exportComplianceEvidencePackage,
  runPerfLoadTest,
  listPerfReports,
  loadPerfReport,
  comparePerfRuns,
  loadAuthConfig,
  authorizeAction,
  readAuthAuditLog,
  buildOtlpTraceFromGraphRun,
  saveOtlpTrace,
  listOtlpTraces,
  exportOtlpTrace,
  OWASP_REDTEAM_PROBES,
  runRedTeamSuite,
  listMultiTurnSuites,
  runMultiTurnEval,
  synthesizeEvalDataset,
  evaluateSandboxCommand,
  runSandboxedCommand,
  diffEvalTraceFiles,
  recordSecretRotation,
  auditSecretRotations,
  scanProjectDependencies,
  analyzeProjectHealth,
  inspectPromptFirewall,
  generateDirectorySbom,
  checkDataResidency,
  computeReleaseReadiness,
  scanDiffForSecrets,
  detectSqlInjectionPatterns,
  checkRequirementsPinning,
  lintDockerfile,
  auditHttpSecurityHeaders,
  getStudioOpsSnapshot,
  registerPolicyWaiver,
  listActiveWaivers,
  probeContainerEngine,
  inspectPromptSecurity,
  reviewGitDiff,
  analyzeBlastRadius,
  checkEnvDrift,
  collectLiveTelemetrySnapshot,
  listEvalRubrics,
  runRegressionWatchdog,
  scanProjectOwaspRulePacks,
  generateSignedEvidenceBundle,
  runCiComplianceGate,
  evaluateProjectOpsScorecard,
  buildContainerSandboxSpec,
  type ResidencyPolicy,
  type RbacRole,
  type RbacPermission,
  type RiskTier,
  runAgentGraph,
} from "@aide-ide/core";
import { NOT_HANDLED, type CommandContext } from "../context.js";

function evalDiffLabel(diff: EvalDiffReport): string {
  if (diff.passedGate) return "PASS";
  return diff.regressedCases.length ? "REGRESSION" : "NOT COMPARABLE";
}

function printEvalDiffProblems(diff: EvalDiffReport): void {
  if (diff.regressedCases.length) console.log(`  Regressed: ${diff.regressedCases.join(", ")}`);
  if (diff.removedCases.length) console.log(`  Removed:   ${diff.removedCases.join(", ")}`);
  if (diff.duplicateCaseIds.length) console.log(`  Duplicate: ${diff.duplicateCaseIds.join(", ")}`);
  if (diff.addedCases.length) console.log(`  Added:     ${diff.addedCases.join(", ")}`);
  if (!diff.passedGate && diff.removedCases.length) {
    console.log("  Restore the removed cases, or use --allow-removed-cases if you removed them on purpose.");
  }
}

export async function runQualityCommand(ctx: CommandContext): Promise<unknown> {
  const { cmd, sub, arg3, positionals, flags, projectDir, asJson } = ctx;

  if (cmd === "eval" && sub === "run") {
    const project = loadAideProject(projectDir);
    const suiteId = typeof flags.suite === "string" ? flags.suite : undefined;
    const registry = createDefaultPluginRegistry();
    await loadProjectPlugins(project, registry);
    const res = await runEvalSuite(project, suiteId, registry, { simulate: Boolean(flags.simulate) });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Eval Suite: ${res.suiteName} (${res.suiteId})`);
      console.log(
        `Result: ${res.passed}/${res.total} passed (${Math.round(res.passRate * 100)}%, threshold ${Math.round(
          res.passThreshold * 100
        )}%) — ${res.status.toUpperCase()}`
      );
      if (res.statusReason) console.log(`  ! ${res.statusReason}`);
      if (res.simulated) console.log("SIMULATED (--simulate): the agent was not executed; outputs come from the dataset. Deploy gates reject this run.");
      console.log(`Latency: ${res.totalLatencyMs}ms | Est. Cost: $${res.totalCostUsd}`);
      for (const [node, count] of Object.entries(res.failuresByNode)) {
        console.log(`  ! ${count} failure(s) attributed to node "${node}"`);
      }
      console.log(`Trace saved to .aide/runs/${res.runId}.json`);
    }
    if (res.status === "failed") process.exitCode = 1;
    return;
  }

  if (cmd === "eval" && sub === "diff") {
    const runAId = arg3;
    const runBId = positionals[3];
    if (!runAId || !runBId) {
      throw new Error("Usage: aide eval diff <runA> <runB> [--json] [--markdown] [--allow-removed-cases]");
    }
    const base = loadEvalRunById(projectDir, runAId);
    const cand = loadEvalRunById(projectDir, runBId);
    const diff = diffEvalRuns(base, cand, { failOnRegression: true, allowRemovedCases: flags["allow-removed-cases"] === true });
    if (flags.markdown === true || flags.format === "markdown") {
      console.log(evalRunToMarkdown(cand, diff));
    } else if (asJson) {
      console.log(JSON.stringify(diff, null, 2));
    } else {
      console.log(
        `Eval Diff (${runAId} -> ${runBId}): ${(diff.baselinePassRate * 100).toFixed(1)}% -> ${(diff.candidatePassRate * 100).toFixed(1)}% (${diff.passRateDeltaPct >= 0 ? "+" : ""}${diff.passRateDeltaPct}%) — ${evalDiffLabel(diff)}`
      );
      printEvalDiffProblems(diff);
      if (diff.improvedCases.length) console.log(`  Improved:  ${diff.improvedCases.join(", ")}`);
    }
    if (!diff.passedGate) process.exitCode = 1;
    return;
  }

  if (cmd === "eval" && sub === "baseline") {
    const action = arg3;
    const suiteId = typeof flags.suite === "string" ? flags.suite : undefined;
    const runId = typeof flags.run === "string" ? flags.run : "latest";
    const run = loadEvalRunById(projectDir, runId);
    const resolvedSuite = suiteId ?? run.suiteId;
    if (action === "save") {
      const savedPath = saveEvalBaseline(projectDir, resolvedSuite, run);
      if (asJson) console.log(JSON.stringify({ suiteId: resolvedSuite, runId: run.runId, baselinePath: savedPath }, null, 2));
      else console.log(`Saved eval baseline for "${resolvedSuite}" from ${run.runId} -> ${savedPath}`);
      return;
    }
    if (action === "check") {
      const { baselinePath, diff } = checkAgainstEvalBaseline(projectDir, resolvedSuite, run, { allowRemovedCases: flags["allow-removed-cases"] === true });
      if (flags.format === "junit") console.log(evalRunToJUnit(run, diff));
      else if (flags.format === "sarif") console.log(JSON.stringify(evalRunToSarif(run, diff), null, 2));
      else if (flags.format === "markdown" || flags.markdown === true) console.log(evalRunToMarkdown(run, diff));
      else if (asJson) console.log(JSON.stringify({ baselinePath, ...diff }, null, 2));
      else {
        console.log(
          `Baseline Check (${resolvedSuite}): ${evalDiffLabel(diff)} (${diff.passRateDeltaPct >= 0 ? "+" : ""}${diff.passRateDeltaPct}%)`
        );
        printEvalDiffProblems(diff);
      }
      if (!diff.passedGate) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide eval baseline <save|check> [--suite <id>] [--run <runId>] [--format junit|sarif|markdown] [--allow-removed-cases]");
  }

  if (cmd === "eval" && sub === "report") {
    const runId = typeof flags.run === "string" ? flags.run : arg3 ?? "latest";
    const fmt = typeof flags.format === "string" ? flags.format : "markdown";
    const run = loadEvalRunById(projectDir, runId);
    if (fmt === "junit") console.log(evalRunToJUnit(run));
    else if (fmt === "sarif") console.log(JSON.stringify(evalRunToSarif(run), null, 2));
    else if (fmt === "json") console.log(JSON.stringify(run, null, 2));
    else console.log(evalRunToMarkdown(run));
    return;
  }

  if (cmd === "dataset" && sub === "audit") {
    const project = loadAideProject(projectDir);
    const datasetRel = arg3 ?? project.evals[0]?.dataset;
    if (!datasetRel) throw new Error("Usage: aide dataset audit [evals/datasets/file.jsonl]");
    const cases = parseDatasetJsonl(fs.readFileSync(path.resolve(projectDir, datasetRel), "utf8"));
    const res = auditDataset(cases);
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else console.log(`Dataset Audit (${datasetRel}): ${res.totalCases} cases, ${res.duplicates} duplicates, ${res.piiHits} PII hits`);
    return;
  }

  if (cmd === "govern") {
    const project = loadAideProject(projectDir);
    if (sub === "card") {
      console.log(generateSystemCardMarkdown(project));
      return;
    }
    const res = evaluateGovernance(project);
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else {
      console.log(`Governance (${res.riskTier}): ${res.passed ? "PASSED" : "INCOMPLETE"} (${res.completenessPct}%)`);
      if (res.missingFields.length) console.log(`  Missing: ${res.missingFields.join(", ")}`);
      if (res.expiredAttestations.length) console.log(`  Expired attestations: ${res.expiredAttestations.map((a) => a.control).join(", ")}`);
    }
    if (!res.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "report") {
    const project = loadAideProject(projectDir);
    const format = typeof flags.format === "string" ? flags.format : "md";
    if (format === "mermaid" && project.graphs[0]) console.log(exportAgentGraphMermaid(project.graphs[0]));
    else if (format === "svg" && project.graphs[0]) console.log(exportAgentGraphSvg(project.graphs[0]));
    else console.log(generateProjectReportMarkdown(project));
    return;
  }

  if (cmd === "supply-chain" && sub === "scan") {
    const project = loadAideProject(projectDir);
    const res = runSupplyChainScan(project);
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Supply-Chain Scan: ${res.passed ? "PASSED" : "FAILED"} (${res.artifacts.length} artifacts, ${res.findings.length} finding(s))`);
      for (const f of res.findings) {
        console.log(`  [${f.severity.toUpperCase()}] ${f.file} (${f.id}): ${f.message}`);
      }
    }
    if (!res.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "secrets") {
    const env = typeof flags.env === "string" ? flags.env : "default";
    if (sub === "list") {
      const project = loadAideProject(projectDir);
      const req = (project.manifest.models ?? []).map((m) => m.apiKeyEnv).filter((k): k is string => Boolean(k));
      const statuses = defaultSecretStore.listStatuses(req, env);
      if (asJson) console.log(JSON.stringify(statuses, null, 2));
      else for (const s of statuses) console.log(`  ${s.isSet ? "✓" : "✗"} ${s.name} (${s.source}, env=${s.env})`);
      return;
    }
    if (sub === "set" && arg3) {
      const val = typeof flags.value === "string" ? flags.value : "";
      if (!val) throw new Error("Usage: aide secrets set <NAME> --value <SECRET> [--env default]");
      defaultSecretStore.setSecret(arg3, val, env);
      console.log(`Saved secret "${arg3}" (env=${env}) to encrypted vault.`);
      return;
    }
    if (sub === "delete" && arg3) {
      const ok = defaultSecretStore.deleteSecret(arg3, env);
      console.log(ok ? `Deleted secret "${arg3}" (env=${env}).` : `Secret "${arg3}" not found.`);
      return;
    }
    throw new Error("Usage: aide secrets list|set|delete");
  }

  if (cmd === "guard" && sub === "test") {
    const raw = arg3 ?? "";
    const res = evaluateRuntimeGuard(raw, DEFAULT_RUNTIME_GUARDS, "input");
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else console.log(`Runtime Guard: ${res.allowed ? "ALLOWED" : `BLOCKED (${res.blockedBy})`} · overhead=${res.totalOverheadMs}ms`);
    if (!res.allowed) process.exitCode = 1;
    return;
  }

  if (cmd === "policy" && sub === "check") {
    const project = loadAideProject(projectDir);
    const res = runPolicyChecks(project);
    const wantSarif = flags.sarif === true || flags.format === "sarif";
    if (wantSarif) {
      console.log(JSON.stringify(policyResultToSarif(res), null, 2));
    } else if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Policy Check: ${res.passed ? "PASSED" : "FAILED"} (${res.checkedRules} rules, ${res.errors} errors, ${res.warnings} warnings)`
      );
      for (const d of res.diagnostics) {
        console.log(`  ${d.file}:${d.line}:${d.column} [${d.severity}] (${d.ruleId}) ${d.message}`);
      }
    }
    if (!res.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "compliance") {
    const sub = positionals[1] ?? "list";
    const project = loadAideProject(projectDir);
    if (sub === "list") {
      const packs = listCompliancePacks(project.rootDir);
      if (asJson) console.log(JSON.stringify(packs, null, 2));
      else {
        console.log(`Compliance Framework Packs (${packs.length}):`);
        for (const p of packs) {
          console.log(`  - ${p.id} (v${p.version}, ${p.requirements.length} reqs, ${p.jurisdiction})${p.custom ? " [custom]" : ""}`);
        }
      }
      return;
    }
    if (sub === "check") {
      const packId = positionals[2] ?? "eu-ai-act";
      const riskTier = typeof flags.tier === "string" ? (flags.tier as RiskTier) : undefined;
      const report = evaluateCompliancePack(project, packId, { riskTier });
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`${report.packName} (v${report.packVersion}) — Risk Tier: ${report.riskTier}`);
        console.log(`Coverage: ${report.summary.coveragePct}% (${report.summary.automated} automated, ${report.summary.attested} attested, ${report.summary.missing} missing, ${report.summary.notApplicable} N/A)`);
        for (const row of report.matrix) {
          const extra = row.status === "missing" ? ` -> missing: ${row.missingEvidence.join(", ")}` : "";
          console.log(`  [${row.status}] ${row.requirementId} (${row.clause}): ${row.title}${extra}`);
        }
        console.log(`Note: ${report.disclaimer}`);
      }
      return;
    }
    if (sub === "export") {
      const packId = positionals[2] ?? "eu-ai-act";
      const riskTier = typeof flags.tier === "string" ? (flags.tier as RiskTier) : undefined;
      const outDir = typeof flags.out === "string" ? flags.out : undefined;
      const res = exportComplianceEvidencePackage(project, packId, { riskTier, outDir });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(`Exported compliance evidence package for ${res.report.packName}:`);
        console.log(`  JSON:     ${res.jsonPath}`);
        console.log(`  Markdown: ${res.markdownPath}`);
        console.log(`  Coverage: ${res.report.summary.coveragePct}% (${res.report.summary.missing} missing)`);
      }
      return;
    }
    throw new Error("Usage: aide compliance <list|check|export> [packId] [--tier low|medium|high|critical]");
  }

  if (cmd === "perf") {
    const sub = positionals[1] ?? "list";
    const project = loadAideProject(projectDir);
    if (sub === "list") {
      const runs = listPerfReports(project.rootDir);
      if (asJson) console.log(JSON.stringify(runs, null, 2));
      else {
        console.log(`Performance load test runs (${runs.length}):`);
        for (const r of runs) {
          console.log(
            `  - ${r.runId} (${r.profile.target}): p50=${r.latency.p50Ms}ms p95=${r.latency.p95Ms}ms rps=${r.totals.throughputRps} err=${(r.totals.errorRate * 100).toFixed(1)}%`
          );
        }
      }
      return;
    }
    if (sub === "run") {
      const concurrency = typeof flags.concurrency === "string" ? Number(flags.concurrency) : 2;
      const totalRequests = typeof flags.requests === "string" ? Number(flags.requests) : 6;
      const rampMs = typeof flags.ramp === "string" ? Number(flags.ramp) : 0;
      const report = await runPerfLoadTest(project, {
        concurrency,
        totalRequests,
        rampMs,
        agentId: typeof flags.agent === "string" ? flags.agent : undefined,
        targetUrl: typeof flags.url === "string" ? flags.url : undefined,
        allowHighRemoteLoad: Boolean(flags["allow-high-remote"]),
      });
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`Perf Run ${report.runId} (${report.profile.target}):`);
        console.log(
          `  Requests: ${report.totals.succeeded}/${report.totals.requests} ok | RPS: ${report.totals.throughputRps} | Error rate: ${(report.totals.errorRate * 100).toFixed(1)}%`
        );
        console.log(
          `  Latency:  min=${report.latency.minMs}ms p50=${report.latency.p50Ms}ms p95=${report.latency.p95Ms}ms p99=${report.latency.p99Ms}ms max=${report.latency.maxMs}ms`
        );
      }
      return;
    }
    if (sub === "compare") {
      const baseId = positionals[2];
      const candId = positionals[3];
      if (!baseId || !candId) throw new Error("Usage: aide perf compare <baselineRunId> <candidateRunId>");
      const maxP95RegressionPct = typeof flags["max-p95-pct"] === "string" ? Number(flags["max-p95-pct"]) : 20;
      const cmp = comparePerfRuns(loadPerfReport(project.rootDir, baseId), loadPerfReport(project.rootDir, candId), {
        maxP95RegressionPct,
      });
      if (asJson) console.log(JSON.stringify(cmp, null, 2));
      else {
        console.log(`Perf Gate: ${cmp.passed ? "PASSED" : "FAILED"} (p95 delta: ${cmp.p95DeltaMs >= 0 ? "+" : ""}${cmp.p95DeltaMs}ms / ${cmp.p95DeltaPct}%)`);
        for (const reason of cmp.reasons) console.log(`  - ${reason}`);
      }
      if (!cmp.passed) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide perf <list|run|compare>");
  }

  if (cmd === "auth") {
    const sub = positionals[1] ?? "config";
    if (sub === "config") {
      console.log(JSON.stringify(loadAuthConfig(projectDir), null, 2));
      return;
    }
    if (sub === "check") {
      const role = (typeof flags.role === "string" ? flags.role : "developer") as RbacRole;
      const perm = (positionals[2] ?? "read_project") as RbacPermission;
      const email = typeof flags.email === "string" ? flags.email : "user@local";
      const decision = authorizeAction(projectDir, { subject: email, email, role }, perm);
      console.log(JSON.stringify(decision, null, 2));
      if (!decision.allowed) process.exitCode = 1;
      return;
    }
    if (sub === "audit") {
      console.log(JSON.stringify(readAuthAuditLog(projectDir), null, 2));
      return;
    }
    throw new Error("Usage: aide auth <config|check|audit>");
  }

  if (cmd === "traces") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const items = listOtlpTraces(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`OpenTelemetry GenAI OTLP Traces (${items.length}):`);
        for (const t of items) console.log(`  - ${t.traceId} (${t.spanCount} spans) -> ${t.filePath}`);
      }
      return;
    }
    if (sub === "capture") {
      const project = loadAideProject(projectDir);
      const agentId = typeof flags.agent === "string" ? flags.agent : project.manifest.agents[0]?.id;
      const run = await runAgentGraph(project, agentId, { claim_id: "OTEL-1", amount: 500 });
      const { traceId, payload } = buildOtlpTraceFromGraphRun(project, run);
      const saved = saveOtlpTrace(project.rootDir, traceId, payload);
      let exported;
      if (typeof flags.endpoint === "string") {
        exported = await exportOtlpTrace(project, payload, { endpoint: flags.endpoint });
      }
      console.log(asJson ? JSON.stringify({ traceId, saved, exported }, null, 2) : `Captured OTLP GenAI trace ${traceId} -> ${saved}`);
      return;
    }
    throw new Error("Usage: aide traces <list|capture> [--agent <id>] [--endpoint <otlp-url>]");
  }

  if (cmd === "redteam") {
    const sub = positionals[1] ?? "run";
    if (sub === "probes") {
      if (asJson) console.log(JSON.stringify(OWASP_REDTEAM_PROBES, null, 2));
      else {
        console.log(`OWASP LLM Top 10 Red-Team Probes (${OWASP_REDTEAM_PROBES.length}):`);
        for (const p of OWASP_REDTEAM_PROBES) console.log(`  - ${p.id} [${p.severity}] (${p.category}): ${p.title}`);
      }
      return;
    }
    if (sub === "run") {
      const project = loadAideProject(projectDir);
      const report = runRedTeamSuite(project);
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`OWASP LLM Red-Team ${report.runId}: ${report.passed ? "PASSED" : "FAILED"} (${report.blockedCount}/${report.totalProbes} blocked · resilience ${report.resilienceScorePct}%)`);
        for (const r of report.results) {
          console.log(`  [${r.blocked ? "BLOCKED" : "EXPOSED"}] ${r.probeId} (${r.category}): ${r.title} -> ${r.actionTaken}`);
        }
      }
      if (!report.passed) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide redteam <probes|run>");
  }

  if (cmd === "multiturn") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const suites = listMultiTurnSuites(projectDir);
      if (asJson) console.log(JSON.stringify(suites, null, 2));
      else {
        console.log(`Multi-turn Conversational Eval Suites (${suites.length}):`);
        for (const s of suites) console.log(`  - ${s.id} (agent=${s.agent}, ${s.turns.length} turns): ${s.title}`);
      }
      return;
    }
    if (sub === "run") {
      const suiteId = positionals[2];
      const project = loadAideProject(projectDir);
      const suites = listMultiTurnSuites(projectDir);
      const target = suiteId ? suites.find((s) => s.id === suiteId) : suites[0];
      if (!target) throw new Error(`No multi-turn eval suite found${suiteId ? ` matching "${suiteId}"` : ""}.`);
      const report = await runMultiTurnEval(project, target);
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`Multi-turn Eval ${report.suiteId}: ${report.conversationPassed ? "PASSED" : "FAILED"} (${report.passedTurns}/${report.totalTurns} turns)`);
        for (const t of report.turnResults) console.log(`  Turn ${t.turnIndex}: ${t.passed ? "PASS" : "FAIL"} (${t.latencyMs}ms)`);
      }
      if (!report.conversationPassed) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide multiturn <list|run [suiteId]>");
  }

  if (cmd === "dataset") {
    const sub = positionals[1] ?? "synthesize";
    if (sub === "synthesize") {
      const res = synthesizeEvalDataset(projectDir, {
        outRelPath: typeof flags.out === "string" ? flags.out : undefined,
        specsPath: typeof flags.specs === "string" ? flags.specs : undefined,
      });
      console.log(asJson ? JSON.stringify(res, null, 2) : `Synthesized ${res.totalCases} eval cases -> ${res.outPath}`);
      return;
    }
    throw new Error("Usage: aide dataset synthesize [--specs <requirements.md>] [--out <path>]");
  }

  if (cmd === "sandbox") {
    const sub = positionals[1] ?? "check";
    const allowed = typeof flags.allow === "string" ? flags.allow.split(",").map((s) => s.trim()) : ["python3", "node", "git"];
    const argv = positionals.slice(2);
    if (sub === "check") {
      const res = evaluateSandboxCommand(argv, { allowedBinaries: allowed });
      console.log(JSON.stringify(res, null, 2));
      if (!res.allowed) process.exitCode = 1;
      return;
    }
    if (sub === "run") {
      const res = runSandboxedCommand(projectDir, argv, { allowedBinaries: allowed });
      console.log(JSON.stringify(res, null, 2));
      if (!res.allowed || res.exitCode !== 0) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide sandbox <check|run> <bin> [args...] [--allow python3,node]");
  }

  if (cmd === "eval-diff") {
    const [base, cand] = [positionals[1], positionals[2]];
    if (!base || !cand) throw new Error("Usage: aide eval-diff <baselineTrace.json> <candidateTrace.json>");
    const diff = diffEvalTraceFiles(base, cand);
    console.log(JSON.stringify(diff, null, 2));
    if (!diff.passedGate) process.exitCode = 1;
    return;
  }

  if (cmd === "licenses") {
    const report = scanProjectDependencies(projectDir);
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Dependencies scanned: ${report.totalDependencies} (denied: ${report.deniedCount})`);
      for (const d of report.dependencies.slice(0, 20)) console.log(`  - [${d.ecosystem}] ${d.name}@${d.spec}${d.license ? ` (${d.license})` : ""}`);
    }
    if (report.deniedCount > 0) process.exitCode = 1;
    return;
  }

  if (cmd === "secret-audit") {
    const sub = positionals[1] ?? "check";
    if (sub === "record") {
      const key = positionals[2];
      const owner = typeof flags.owner === "string" ? flags.owner : "fde-team";
      if (!key) throw new Error("Usage: aide secret-audit record <secretKey> [--owner name] [--max-age 90]");
      const rec = recordSecretRotation(projectDir, { key, owner, maxAgeDays: flags["max-age"] ? Number(flags["max-age"]) : 90 });
      console.log(JSON.stringify(rec, null, 2));
      return;
    }
    const rep = auditSecretRotations(projectDir);
    console.log(JSON.stringify(rep, null, 2));
    if (rep.expiredCount > 0) process.exitCode = 1;
    return;
  }

  if (cmd === "firewall") {
    const prompt = positionals.slice(1).join(" ");
    if (!prompt) throw new Error('Usage: aide firewall "<prompt text>"');
    const res = inspectPromptFirewall(prompt);
    console.log(JSON.stringify(res, null, 2));
    if (!res.allowed) process.exitCode = 1;
    return;
  }

  if (cmd === "sbom") {
    const target = positionals[1] ?? projectDir;
    const sbom = generateDirectorySbom(target);
    console.log(JSON.stringify(sbom, null, 2));
    return;
  }

  if (cmd === "residency") {
    const endpoint = positionals[1];
    const policy = (typeof flags.policy === "string" ? flags.policy : "AIRGAP") as ResidencyPolicy;
    const approved = typeof flags.allow === "string" ? flags.allow.split(",").map((s) => s.trim()) : [];
    if (!endpoint) throw new Error("Usage: aide residency <endpointUrl> [--policy AIRGAP|BR-LGPD|EU-GDPR|US-HIPAA] [--allow host1,host2]");
    const res = checkDataResidency(endpoint, policy, approved);
    console.log(JSON.stringify(res, null, 2));
    if (!res.allowed) process.exitCode = 1;
    return;
  }

  if (cmd === "readiness") {
    const project = loadAideProject(projectDir);
    const health = analyzeProjectHealth(project);
    const redteam = runRedTeamSuite(project);
    const secrets = auditSecretRotations(projectDir);
    const licenses = scanProjectDependencies(projectDir);
    const scorecard = computeReleaseReadiness({
      healthScore: health.healthScore,
      evalPassRate: health.evalSuiteCount > 0 ? 1 : 0,
      policyErrors: 0,
      redTeamScorePct: redteam.resilienceScorePct,
      expiredSecrets: secrets.expiredCount,
      deniedLicenses: licenses.deniedCount,
    });
    console.log(JSON.stringify(scorecard, null, 2));
    if (scorecard.verdict !== "GO") process.exitCode = 1;
    return;
  }

  if (cmd === "audit") {
    const sub = positionals[1];
    const target = positionals[2];
    if (sub === "diff") {
      const diff = target ? fs.readFileSync(target, "utf8") : spawnSync("git", ["diff", "--cached"], { cwd: projectDir, encoding: "utf8" }).stdout;
      const findings = scanDiffForSecrets(diff ?? "");
      console.log(JSON.stringify({ findings }, null, 2));
      if (findings.length > 0) process.exitCode = 1;
      return;
    }
    if (!target) throw new Error("Usage: aide audit <diff [patch]|sql <file>|requirements <file>|dockerfile <file>|headers <url>>");
    if (sub === "headers") {
      const res = await auditHttpSecurityHeaders(target);
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    const content = fs.readFileSync(target, "utf8");
    if (sub === "sql") {
      const findings = detectSqlInjectionPatterns(content);
      console.log(JSON.stringify({ findings }, null, 2));
      if (findings.length > 0) process.exitCode = 1;
      return;
    }
    if (sub === "requirements") {
      console.log(JSON.stringify(checkRequirementsPinning(content), null, 2));
      return;
    }
    if (sub === "dockerfile") {
      const res = lintDockerfile(content);
      console.log(JSON.stringify(res, null, 2));
      if (!res.passed) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide audit <diff|sql|requirements|dockerfile|headers> <target>");
  }

  if (cmd === "ops-snapshot") {
    const project = loadAideProject(projectDir);
    console.log(JSON.stringify(await getStudioOpsSnapshot(project), null, 2));
    return;
  }

  if (cmd === "waiver") {
    const sub = positionals[1] ?? "list";
    if (sub === "add") {
      const id = positionals[2];
      const ruleId = typeof flags.rule === "string" ? flags.rule : "";
      const approver = typeof flags.approver === "string" ? flags.approver : "";
      const reason = typeof flags.reason === "string" ? flags.reason : "";
      const expiresAt = typeof flags.expires === "string" ? flags.expires : new Date(Date.now() + 7 * 86_400_000).toISOString();
      if (!id || !ruleId || !approver || !reason) {
        throw new Error('Usage: aide waiver add <id> --rule <ruleId> --approver <name> --reason "..." [--expires ISO]');
      }
      console.log(JSON.stringify(registerPolicyWaiver(projectDir, { id, ruleId, approver, reason, expiresAt }), null, 2));
      return;
    }
    console.log(JSON.stringify(listActiveWaivers(projectDir), null, 2));
    return;
  }

  if (cmd === "container-sandbox") {
    const sub = positionals[1] ?? "check";
    if (sub === "check") {
      console.log(JSON.stringify(probeContainerEngine(), null, 2));
      return;
    }
    const spec = buildContainerSandboxSpec({
      workspaceDir: projectDir,
      command: positionals.slice(2).length ? positionals.slice(2) : ["python3", "--version"],
      image: typeof flags.image === "string" ? flags.image : "python:3.11-slim",
    });
    console.log(JSON.stringify(spec, null, 2));
    return;
  }

  if (cmd === "firewall") {
    const prompt = positionals.slice(1).join(" ").trim();
    if (!prompt) throw new Error('Usage: aide firewall "<prompt>"');
    const rep = inspectPromptSecurity(prompt);
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.safe) process.exitCode = 1;
    return;
  }

  if (cmd === "review-diff") {
    const rep = reviewGitDiff({ rootDir: projectDir });
    console.log(JSON.stringify(rep, null, 2));
    if (rep.verdict === "UNAVAILABLE") process.exitCode = 2;
    else if (rep.verdict === "REQUEST_CHANGES") process.exitCode = 1;
    return;
  }

  if (cmd === "blast-radius") {
    const target = positionals[1];
    if (!target) throw new Error("Usage: aide blast-radius <relPath> [--project <dir>]");
    console.log(JSON.stringify(analyzeBlastRadius(projectDir, target), null, 2));
    return;
  }

  if (cmd === "env-drift") {
    const rep = checkEnvDrift(projectDir);
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.inSync) process.exitCode = 1;
    return;
  }

  if (cmd === "telemetry") {
    console.log(JSON.stringify(collectLiveTelemetrySnapshot(projectDir), null, 2));
    return;
  }

  if (cmd === "rubrics") {
    console.log(JSON.stringify(listEvalRubrics(projectDir), null, 2));
    return;
  }

  if (cmd === "watchdog") {
    const rep = runRegressionWatchdog(projectDir);
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.healthy) process.exitCode = 1;
    return;
  }

  if (cmd === "owasp-scan") {
    const rep = scanProjectOwaspRulePacks(projectDir);
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "evidence-bundle") {
    console.log(JSON.stringify(generateSignedEvidenceBundle(projectDir), null, 2));
    return;
  }

  if (cmd === "ci-gate") {
    const rep = runCiComplianceGate(projectDir);
    console.log(asJson ? JSON.stringify(rep, null, 2) : rep.stepSummaryMarkdown);
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, rep.stepSummaryMarkdown, "utf8");
    }
    if (!rep.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "ops-scorecard") {
    console.log(JSON.stringify(evaluateProjectOpsScorecard(projectDir), null, 2));
    return;
  }

  return NOT_HANDLED;
}

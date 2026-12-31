#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  loadAideProject,
  validateAideProject,
  migrateApiVersion,
  runEvalSuite,
  loadEvalRunById,
  saveEvalBaseline,
  checkAgainstEvalBaseline,
  diffEvalRuns,
  evalRunToJUnit,
  evalRunToSarif,
  evalRunToMarkdown,
  runPolicyChecks,
  policyResultToSarif,
  runSecurityScan,
  runValidation,
  toSarif,
  searchProject,
  evaluateRuntimeGuard,
  DEFAULT_RUNTIME_GUARDS,
  defaultSecretStore,
  ApprovalQueue,
  runSupplyChainScan,
  auditDataset,
  parseDatasetJsonl,
  evaluateGovernance,
  generateSystemCardMarkdown,
  exportAgentGraphMermaid,
  exportAgentGraphSvg,
  generateProjectReportMarkdown,
  runSoloFdeMode,
  resolveModelForAgent,
  completeCode,
  embedTexts,
  CodebaseIndex,
  loadProjectRules,
  streamAssistantChat,
  listChatSessions,
  loadChatSession,
  loadImageAttachment,
  createSessionId,
  createDefaultPluginRegistry,
  loadProjectPlugins,
  addPluginToManifest,
  loadHooksOutbox,
  installGitHook,
  executeGatedTool,
  loadMcpConfig,
  listMcpTools,
  callMcpTool,
  runBuilderTask,
  applyBuilderProposal,
  listCheckpoints,
  rollbackCheckpoint,
  runBuilderCommand,
  loadCustomAssistants,
  getCustomAssistant,
  exportAssistantYaml,
  importAssistantYaml,
  delegateToAssistant,
  loadAgentSquads,
  loadBoard,
  addBoardTask,
  claimBoardTask,
  moveBoardTask,
  commentBoardTask,
  listClaimableTasks,
  requestInlineCompletion,
  startAutopilotRun,
  listAutopilotRuns,
  loadAutopilotRun,
  pauseAutopilotRun,
  takeOverAutopilotRun,
  handBackAutopilotRun,
  publishEvent,
  readTopicEvents,
  listEventTopics,
  dispatchEventToFlows,
  replayEventsThroughEval,
  importWorkflowFile,
  PROJECT_MODES,
  inferProjectModes,
  resolveEffectiveModeConfig,
  setProjectMode,
  initFeatureSpec,
  listFeatureSpecs,
  buildTraceabilityReport,
  generateEvalCasesFromSpec,
  snapshotFile,
  listLocalHistory,
  restoreFileSnapshot,
  exportPublishedAppBundle,
  getDeliveryPipelineStatus,
  deliverToTest,
  promoteTestToProduction,
  rollbackDeliveryEnvironment,
  generateCiPipeline,
  generateLocalServiceSpec,
  listManagedAgentTasks,
  detectTaskFileConflicts,
  discardManagedAgentTask,
  buildDataLineageGraph,
  findModelsUsingColumn,
  COWORKER_TEMPLATES,
  loadCoworkerState,
  setCoworkerPaused,
  inspectDevEnvironment,
  initDevContainer,
  loadGatewayConfig,
  saveGatewayConfig,
  createDefaultGatewayConfig,
  resolveGatewayRoute,
  summarizeGatewayUsage,
  clearGatewayCache,
  getGatewayCacheStats,
  listCompliancePacks,
  evaluateCompliancePack,
  exportComplianceEvidencePackage,
  proposeInlineEdit,
  applyInlineEditChangeSet,
  undoInlineEditChangeSet,
  listInlineEditChangeSets,
  generateCanvasBlockSnippet,
  runPerfLoadTest,
  listPerfReports,
  loadPerfReport,
  comparePerfRuns,
  parseAutoMlCsv,
  runAutoMlSearch,
  exportWinningPipelineCode,
  saveAutoMlRun,
  generateA2aAgentCard,
  generateAgentOpenApiSpec,
  generateEmbeddableChatWidget,
  startAgentProtocolServer,
  listSavedHttpRequests,
  executeHttpRequest,
  generateToolFromHttpRequest,
  inspectSqlDdlSchemas,
  SUPPORTED_ACCOUNT_PROVIDERS,
  listConnectedAccounts,
  connectAccount,
  revokeConnectedAccount,
  checkConnectedAccountHealth,
  loadAuthConfig,
  authorizeAction,
  readAuthAuditLog,
  listMediaPipelines,
  runMediaPipeline,
  searchHubCatalog,
  installHubItem,
  DEFAULT_A2UI_CATALOG,
  parseA2uiJsonl,
  validateA2uiMessages,
  buildAgentResultA2uiStream,
  serializeA2uiJsonl,
  configureBoardSource,
  syncBoardFromExternal,
  listStoryboards,
  createStoryboard,
  addSceneToStoryboard,
  probeMediaToolchain,
  installMediaToolPlugin,
  exportStoryboardRenderPlan,
  scaffoldPlugin,
  discoverPlugins,
  discoverAndLoadPlugins,
  pluginPackStatus,
  installPluginFromDir,
  loadWebhooksConfig,
  registerOutboundWebhook,
  registerInboundWebhook,
  dispatchOutboundWebhooks,
  listWebhookDeliveries,
  probeCloudTools,
  listCloudTunnels,
  saveCloudTunnel,
  removeCloudTunnel,
  buildTunnelCommand,
  startTunnelProcess,
  stopTunnelProcess,
  listTunnelStatuses,
  buildOtlpTraceFromGraphRun,
  saveOtlpTrace,
  listOtlpTraces,
  exportOtlpTrace,
  discoverInteropInstructions,
  exportAgentsMd,
  OWASP_REDTEAM_PROBES,
  runRedTeamSuite,
  EDGE_TARGET_PRESETS,
  buildEdgeDeploymentPackage,
  generateDiagnosticsBundle,
  startHeadlessServer,
  listHeadlessJobs,
  inspectLocalHardware,
  probeLocalRuntimes,
  listOllamaModels,
  recommendLocalModels,
  benchmarkOllamaModel,
  listMultiTurnSuites,
  runMultiTurnEval,
  listSchedules,
  saveSchedule,
  removeSchedule,
  getNextCronRun,
  runScheduleNow,
  SUPPORTED_VECTOR_STORES,
  listVectorCollections,
  ingestRagDocuments,
  queryRagCollection,
  startAgentDebugSession,
  listDebugSessions,
  listRegisteredModels,
  registerModelVersion,
  promoteModelVersion,
  compareModelVersions,
  generateServingManifest,
  scaffoldFineTuneJob,
  listKnowledgeArticles,
  saveKnowledgeArticle,
  searchKnowledgeArticles,
  syncKnowledgeBaseToRag,
  BUILTIN_FDE_PLAYBOOKS,
  listPlaybookProgress,
  markPlaybookStepComplete,
  savePromptVersion,
  listPromptVersions,
  renderPromptTemplate,
  diffPromptVersions,
  synthesizeEvalDataset,
  listAgentMemories,
  rememberAgentFact,
  recallAgentMemories,
  clearAgentMemories,
  recordCostEntry,
  summarizeCostLedger,
  exportCostLedgerCsv,
  profileAgentExecution,
  generateGitReleaseNotes,
  runEnvironmentPreflight,
  generateProjectArchitectureDiagram,
  createWorkspaceBackup,
  verifyWorkspaceBackup,
  evaluateSandboxCommand,
  runSandboxedCommand,
  diffEvalTraceFiles,
  validateStructuredOutput,
  recordSecretRotation,
  auditSecretRotations,
  scanProjectDependencies,
  exportConversationTranscript,
  listEnvironmentProfiles,
  saveEnvironmentProfile,
  resolveEnvironmentProfile,
  createSignedWebhookPayload,
  analyzeProjectHealth,
  generateToolsFromOpenApiFile,
  inspectPromptFirewall,
  generateDirectorySbom,
  checkDataResidency,
  computeReleaseReadiness,
  generateDockerCompose,
  generateKubernetesManifests,
  generateAideCiWorkflow,
  explainCronExpression,
  findAvailablePort,
  validateJsonlDataset,
  lintPromptTemplate,
  detectTextLanguage,
  extractEntities,
  scanDiffForSecrets,
  detectSqlInjectionPatterns,
  checkRequirementsPinning,
  lintDockerfile,
  auditHttpSecurityHeaders,
  parseCsvRecords,
  profileColumns,
  computeGitHotspots,
  computeContributorStats,
  listStaleBranches,
  lintConventionalCommit,
  recommendSemverFromGit,
  generateEnvExample,
  analyzeProjectTree,
  convertStructuredConfig,
  getStudioOpsSnapshot,
  estimateModelCost,
  registerPolicyWaiver,
  listActiveWaivers,
  PORTABLE_SLM_CATALOG,
  inspectPortableSlmStatus,
  runPortableSlmChat,
  evaluateTestMockPrompt,
  saveMockCassetteEntry,
  replayMockCassette,
  probeExternalAgentDrivers,
  listMissions,
  runAgentMission,
  captureDistillationExample,
  getDistillationStats,
  probeContainerEngine,
  listDvrSessions,
  scrubDvrSession,
  exportDvrMarkdown,
  validateA2UISurface,
  extractA2UIFromText,
  saveA2UISurface,
  listA2UISurfaces,
  runModelArena,
  getArenaLeaderboard,
  routeModelRequest,
  inspectPromptSecurity,
  parseVoiceCommand,
  reviewGitDiff,
  analyzeBlastRadius,
  checkEnvDrift,
  estimateModelVram,
  collectLiveTelemetrySnapshot,
  listEvalRubrics,
  inspectLiveEvents,
  exportAirgapBundle,
  importAirgapBundle,
  registerFederatedRepo,
  listFederatedRepos,
  searchFederatedWorkspaces,
  runRegressionWatchdog,
  PROJECT_TYPE_CATALOG,
  runTabularAutoMl,
  evaluateOnboardingReadiness,
  scanProjectOwaspRulePacks,
  generateSignedEvidenceBundle,
  runCiComplianceGate,
  generateCloudflareWorkerTarget,
  buildAideMcpServerManifest,
  scanClientSystemDiscovery,
  scaffoldProjectFromIdea,
  startAylluDiscussion,
  listAylluDiscussions,
  rememberAylluFact,
  recallAylluFacts,
  getChaskiStats,
  chaskiSemanticQuery,
  buildAnpAgentCard,
  getAylluOpsSnapshot,
  claimTicketLease,
  handoffTicketLease,
  recordCandidateReview,
  loadEnvironmentsConfig,
  probeEnvironmentTarget,
  evaluateProjectOpsScorecard,
  listExperimentRuns,
  probeLanguageServers,
  listCustomTemplates,
  buildContainerSandboxSpec,
  type ExternalAgentDriverId,
  type ResidencyPolicy,
  type FineTuneMethod,
  type ModelRegistryStage,
  type RegisteredModelVersion,
  type EdgeTargetPresetId,
  type CloudTunnelSpec,
  type PluginTemplateKind,
  type BoardExternalSource,
  type RbacRole,
  type RbacPermission,
  type HubItemCategory,
  type AutoMlTask,
  type InlineEditAction,
  type RiskTier,
  type GatewaySensitivity,
  type ProjectModeId,
  type ImportFormat,
  type BoardColumn,
  type SecuritySeverity,
  runFlow,
  resumeFlow,
  explainFlow,
  triggerHooks,
  packDeployBundle,
  verifyDeployBundle,
  recordDeployApproval,
  checkConnections,
  auditEnterpriseConnectorHub,
  ENTERPRISE_CONNECTOR_CATALOG,
  flowToBpmnXml,
  agentGraphToBpmnXml,
  bpmnXmlToFlow,
  bpmnXmlToMermaid,
  bpmnXmlToRunbookMarkdown,
  simulateBpmnXml,
  bpmnCodegen,
  specToBpmnXml,
  diffBpmnXml,
  lintBpmnXml,
  BPMN_TEMPLATES,
  createBpmnTemplateXml,
  probeNotebookRuntimes,
  planCoworkerGoal,
  runCoworkerPipeline,
  testModel,
  listModels,
  runHarness,
  runAgentGraph,
  TEMPLATES,
  lintFile,
  listProjectTree,
  checkToolchain,
  SNIPPETS,
  addSnippet,
  runFile,
  type FileNode,
  type HookEventName,
} from "@aide-ide/core";
import { startStudioServer } from "@aide-ide/studio";
import { initAideProject } from "./commands/init.js";

const BOOLEAN_FLAGS = new Set([
  "json",
  "help",
  "version",
  "dry-run",
  "simulate",
  "force",
  "sarif",
  "markdown",
  "no-open",
  "no-approval",
  "yes",
  "write",
  "overwrite",
  "clear",
  "case-sensitive",
  "regex",
  "regulated",
  "skip-evals",
  "allow-high-remote",
  "allow-missing",
  "fail-on-missing",
  "show-all",
  "revoke",
  "save",
  "ack",
  "watch",
  "trigger-error",
]);

const KNOWN_FLAGS = new Set([
  "account","ack","action","actor","against","agent","allow","allow-high-remote","allow-missing","api-key","approver","args","artifact","at","audio","base-url","bastion","body","branch","break","budget","bundle","by","case-sensitive","category","chars","chunk-size","clear","cloud","col","collection","column","command","comment","complexity","concurrency","contract","cron","ctx","current","dataset","days","db","db-name","decision","depends","desc","detail","driver","dry-run","duration","email","endpoint","env","epochs","events","exclude","expires","export","fail-on","fail-on-missing","file","files","flow","force","force-reason","format","framework","from","from-session","gcp-project","gcp-zone","gpu","group","handoff","help","host","hunks","id","image","in","include","input","instance","instruction","json","k8s-target","kind","label","lang","limit","line","local","local-port","logline","logs","markdown","max","max-age","max-chars","max-p95-pct","max-steps","method","mode","model","models","name","namespace","narration","network","next","no-approval","no-open","note","notes","ollama","out","output","overwrite","owner","payload","pgvector","platform","policy","port","prefix","profile","project","prompt","public-key","quant","query","ramp","rate-limit","reason","regex","region","registry","regulated","replicas","requests","require","response","reviewer","revoke","role","rule","run","sarif","save","secret","seed","sensitivity","session","sha","show-all","simulate","since","skip-evals","source","specs","squad","stage","suffix","suite","tag","tags","target","task","template","tier","title","to","to-session","token","tools","top","top-k","trigger-error","type","url","usd","user","value","vars","version","video","watch","write","yes",
]);

function parseArgs(argv: string[]) {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const unknownFlags: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-v") {
      flags.version = true;
      continue;
    }
    if (token === "-h") {
      flags.help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      const key = eqIdx > 2 ? token.slice(2, eqIdx) : token.slice(2);
      if (!KNOWN_FLAGS.has(key)) unknownFlags.push(key);
      if (eqIdx > 2) {
        flags[key] = token.slice(eqIdx + 1);
      } else if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else {
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags, unknownFlags };
}

function printHelp(): void {
  console.log(`AIDE — Artificial Intelligent Development Environment (Community Edition)

Usage:
  aide init [dir] [--template <id>]      Create a project (default template: starter)
  aide templates                         List project templates
  aide doctor                            Check Python and Rust tools
  aide snippets                          List ready-made algorithms
  aide add <snippet-id>                  Copy an algorithm into src/
  aide run <file.py|file.rs>             Run one file of the project
  aide lint [--project <dir>]            Check Python, YAML and JSON files
  aide validate [--project <dir>]        Validate all YAML files against JSON Schemas
  aide discover list [--project <dir>]   List client systems, datasets, and permissions
  aide graph inspect [--project <dir>]   Inspect the Agent Graph parsed from code
  aide eval run [--suite <id>] [--json]  Run an eval suite and record traces in .aide/runs/
  aide eval diff <runA> <runB> [--json] [--allow-missing]
                                         Compare two eval runs (fails on regressions or missing baseline cases by default)
  aide policy check [--json]             Check guardrails, PII, contracts & eval coverage
  aide flow run <flowId> [--payload <json>] [--simulate]
  aide flow resume <approvalId>
  aide flow explain <runId> [--model <id>]
  aide hooks trigger <event>             Trigger matching event -> action hooks
  aide deploy pack [--target <id>]       Validate gates & build air-gap deployment bundle
  aide models list|test [id]             List or test the models declared in aide.yaml
  aide connect check                     Probe connectors and tool servers
  aide agent run [id] [--input <json>]   Execute the Python agent graph for real
  aide harness "<question>"              Ask a model that can inspect the project
  aide studio [--port 4310]              Launch the local AIDE Studio IDE

Global flags:
  --project <dir>   Path to AIDE project directory (defaults to current working directory)
  --json            Output machine-readable JSON (ideal for CI pipelines)
`);
}

async function main(): Promise<void> {
  const { positionals, flags, unknownFlags } = parseArgs(process.argv.slice(2));
  const [cmd, sub, arg3] = positionals;
  const projectDir = path.resolve(
    typeof flags.project === "string" ? flags.project : process.cwd()
  );
  const asJson = Boolean(flags.json);

  if (flags.version) {
    console.log("1.0.0");
    return;
  }

  if (unknownFlags.length > 0 && !flags.help) {
    console.error(`Unknown flag(s): ${unknownFlags.map((f) => `--${f}`).join(", ")}. Run "aide --help" for valid options.`);
    process.exitCode = 1;
    return;
  }

  if (!cmd || cmd === "help" || flags.help) {
    printHelp();
    return;
  }

  if (cmd === "init") {
    const target = sub ?? ".";
    initAideProject(
      target,
      typeof flags.name === "string" ? flags.name : undefined,
      typeof flags.template === "string" ? flags.template : undefined
    );
    console.log(`Initialized AIDE project at ${path.resolve(target)}`);
    return;
  }

  if (cmd === "lint") {
    const walk = (nodes: FileNode[]): string[] =>
      nodes.flatMap((n) => (n.type === "dir" ? walk(n.children ?? []) : [n.path]));
    let errors = 0;
    for (const file of walk(listProjectTree(projectDir))) {
      for (const i of lintFile(file, fs.readFileSync(path.join(projectDir, file), "utf8"))) {
        if (i.severity === "error") errors++;
        console.log(`${file}:${i.line}:${i.column} [${i.severity}] ${i.message}`);
      }
    }
    console.log(errors ? `${errors} error(s)` : "No errors");
    if (errors) process.exitCode = 1;
    return;
  }

  if (cmd === "doctor") {
    const tools = checkToolchain(projectDir);
    if (asJson) {
      console.log(JSON.stringify({ version: "1.0.0", projectDir, node: process.version, tools }, null, 2));
    } else {
      for (const t of tools) {
        console.log(`${t.version ? "ok     " : t.required ? "MISSING" : "-      "} ${t.language.padEnd(7)}${t.label}: ${t.version ?? t.hint}`);
      }
    }
    return;
  }

  if (cmd === "snippets") {
    for (const s of SNIPPETS) console.log(`${s.id.padEnd(20)}${s.category.padEnd(17)}${s.name}`);
    return;
  }

  const target = sub;
  if (cmd === "add" && target) {
    console.log(`Created ${addSnippet(projectDir, target)}`);
    return;
  }
  if (cmd === "run" && target) {
    const result = await runFile(projectDir, target);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.code ?? 1;
    return;
  }

  if (cmd === "templates") {
    for (const t of TEMPLATES) console.log(`${t.id.padEnd(12)}${t.description}`);
    return;
  }

  if (cmd === "validate") {
    const res = validateAideProject(projectDir);
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Validated ${res.checkedFiles} file(s): ${res.valid ? "OK" : "FAILED"}`
      );
      for (const issue of res.issues) {
        console.log(`  [${issue.severity.toUpperCase()}] ${issue.file}: ${issue.message}`);
      }
    }
    if (!res.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "discover" && sub === "list") {
    const project = loadAideProject(projectDir);
    if (asJson) {
      console.log(JSON.stringify(project.discovery, null, 2));
      return;
    }
    for (const d of project.discovery) {
      console.log(`Client: ${d.client} (${d.systems.length} systems, ref: ${d.ticketRef ?? "—"})`);
      for (const s of d.systems) {
        console.log(`  - ${s.name} [${s.kind}] access=${s.access}${s.pii ? " PII" : ""}`);
      }
    }
    return;
  }

  if (cmd === "graph" && sub === "inspect") {
    const project = loadAideProject(projectDir);
    if (asJson) {
      console.log(JSON.stringify(project.graphs, null, 2));
      return;
    }
    for (const g of project.graphs) {
      console.log(`Agent Graph: ${g.agentId} (${g.entryFile}, ${g.runtime})`);
      console.log(`  Nodes: ${g.nodes.map((n) => `${n.id}[${n.kind}]@L${n.line}`).join(" -> ")}`);
      console.log(`  Edges: ${g.edges.map((e) => `${e.from}->${e.to}`).join(", ")}`);
    }
    return;
  }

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
      throw new Error(
        "Usage: aide eval diff <runA> <runB> [--json] [--markdown] [--allow-missing] (missing baseline cases fail the gate by default)"
      );
    }
    const failOnMissing =
      flags["allow-missing"] === true || flags["fail-on-missing"] === "false" ? false : true;
    const base = loadEvalRunById(projectDir, runAId);
    const cand = loadEvalRunById(projectDir, runBId);
    const diff = diffEvalRuns(base, cand, { failOnRegression: true, failOnMissing });
    if (flags.markdown === true || flags.format === "markdown") {
      console.log(evalRunToMarkdown(cand, diff));
    } else if (asJson) {
      console.log(JSON.stringify(diff, null, 2));
    } else {
      const gateLabel = diff.passedGate
        ? "PASS"
        : diff.regressedCases.length > 0 && diff.removedCases.length > 0
        ? "REGRESSION & MISSING COVERAGE"
        : diff.removedCases.length > 0
        ? "MISSING COVERAGE"
        : "REGRESSION";
      console.log(
        `Eval Diff (${runAId} -> ${runBId}): ${(diff.baselinePassRate * 100).toFixed(1)}% -> ${(diff.candidatePassRate * 100).toFixed(1)}% (${diff.passRateDeltaPct >= 0 ? "+" : ""}${diff.passRateDeltaPct}%) | Coverage: ${diff.baselineCases} -> ${diff.candidateCases} cases — ${gateLabel}`
      );
      console.log(
        `  Summary: unchanged=${diff.unchangedCases}, regressed=${diff.regressedCases.length}, improved=${diff.improvedCases.length}, removed=${diff.removedCases.length}, added=${diff.addedCases.length}`
      );
      if (diff.regressedCases.length) console.log(`  Regressed: ${diff.regressedCases.join(", ")}`);
      if (diff.improvedCases.length) console.log(`  Improved:  ${diff.improvedCases.join(", ")}`);
      if (diff.removedCases.length) console.log(`  Removed:   ${diff.removedCases.join(", ")}`);
      if (diff.addedCases.length) console.log(`  Added:     ${diff.addedCases.join(", ")}`);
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
      const failOnMissing =
        flags["allow-missing"] === true || flags["fail-on-missing"] === "false" ? false : true;
      const { baselinePath, diff } = checkAgainstEvalBaseline(projectDir, resolvedSuite, run, { failOnMissing });
      if (flags.format === "junit") console.log(evalRunToJUnit(run, diff));
      else if (flags.format === "sarif") console.log(JSON.stringify(evalRunToSarif(run, diff), null, 2));
      else if (flags.format === "markdown" || flags.markdown === true) console.log(evalRunToMarkdown(run, diff));
      else if (asJson) console.log(JSON.stringify({ baselinePath, ...diff }, null, 2));
      else {
        const gateLabel = diff.passedGate
          ? "PASS"
          : diff.regressedCases.length > 0 && diff.removedCases.length > 0
          ? "REGRESSION & MISSING COVERAGE"
          : diff.removedCases.length > 0
          ? "MISSING COVERAGE"
          : "REGRESSION";
        console.log(
          `Baseline Check (${resolvedSuite}): ${gateLabel} (${diff.passRateDeltaPct >= 0 ? "+" : ""}${diff.passRateDeltaPct}%) | Coverage: ${diff.baselineCases} -> ${diff.candidateCases} cases`
        );
        console.log(
          `  Summary: unchanged=${diff.unchangedCases}, regressed=${diff.regressedCases.length}, improved=${diff.improvedCases.length}, removed=${diff.removedCases.length}, added=${diff.addedCases.length}`
        );
        if (diff.regressedCases.length) console.log(`  Regressed: ${diff.regressedCases.join(", ")}`);
        if (diff.improvedCases.length) console.log(`  Improved:  ${diff.improvedCases.join(", ")}`);
        if (diff.removedCases.length) console.log(`  Removed:   ${diff.removedCases.join(", ")}`);
        if (diff.addedCases.length) console.log(`  Added:     ${diff.addedCases.join(", ")}`);
      }
      if (!diff.passedGate) process.exitCode = 1;
      return;
    }
    throw new Error(
      "Usage: aide eval baseline <save|check> [--suite <id>] [--run <runId>] [--format junit|sarif|markdown] [--allow-missing]"
    );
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

  if (cmd === "index") {
    const idx = new CodebaseIndex(projectDir);
    if (sub === "build") {
      const stats = idx.build();
      if (asJson) console.log(JSON.stringify(stats, null, 2));
      else console.log(`Index built: ${stats.totalFiles} files (${stats.updatedFiles} updated), ${stats.totalSymbols} symbols`);
      return;
    }
    if (sub === "query" && arg3) {
      const hits = idx.query(arg3);
      if (asJson) console.log(JSON.stringify(hits, null, 2));
      else {
        console.log(`Index hits for "${arg3}" (${hits.length}):`);
        for (const h of hits) console.log(`  ${h.file} (score=${h.score}, symbols=${h.symbols.length})`);
      }
      return;
    }
    throw new Error("Usage: aide index build | query <text>");
  }

  if (cmd === "rules" && sub === "list") {
    const activeFile = typeof flags.file === "string" ? flags.file : undefined;
    const rules = loadProjectRules(projectDir, { activeFile });
    if (asJson) console.log(JSON.stringify(rules, null, 2));
    else {
      console.log(`Active rules (${rules.length}):`);
      for (const r of rules) console.log(`  - ${r.id} [${r.origin}] ${r.file} (globs=${r.globs.join(",") || "*"})`);
    }
    return;
  }

  if (cmd === "models") {
    const project = loadAideProject(projectDir);
    if (sub === "list") {
      const models = project.manifest.models ?? [];
      if (asJson) {
        console.log(JSON.stringify(models, null, 2));
      } else {
        console.log(`Configured models (${models.length}):`);
        for (const m of models) {
          const caps = (m.capabilities ?? ["chat"]).join(",");
          console.log(`  - ${m.id} [${m.provider}] ${m.model} (role=${m.role ?? "default"}, caps=${caps})`);
        }
      }
      return;
    }
    if (sub === "test") {
      const model = resolveModelForAgent(project, { modelId: arg3 });
      const res = await testModel(project, model);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Model ${res.id}: ${res.ok ? "OK" : "FAILED"} — ${res.detail}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "complete") {
      const prefix = typeof flags.prefix === "string" ? flags.prefix : arg3 ?? "";
      const suffix = typeof flags.suffix === "string" ? flags.suffix : undefined;
      const modelId = typeof flags.model === "string" ? flags.model : undefined;
      const res = await completeCode(project, { prefix, suffix }, { modelId });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.text);
      return;
    }
    if (sub === "embed") {
      const text = arg3 ?? "";
      if (!text) throw new Error("Usage: aide models embed <text> [--model <id>]");
      const modelId = typeof flags.model === "string" ? flags.model : undefined;
      const res = await embedTexts(project, [text], { modelId });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Embeddings (${res.model}): ${res.vectors.length} vector(s), ${res.dimensions} dims (${res.latencyMs}ms)`);
      return;
    }
    throw new Error("Usage: aide models list | test [id] | complete --prefix <p> | embed <text>");
  }

  if (cmd === "solo") {
    const brief = sub ?? "Verify end-to-end FDE delivery readiness";
    const project = loadAideProject(projectDir);
    const res = await runSoloFdeMode(project, brief, { requireApproval: !flags["no-approval"] });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`SOLO FDE Mode (${res.project}): ${res.passed ? "READY" : "BLOCKED"}`);
      for (const s of res.steps) {
        console.log(`  [${s.status.toUpperCase()}] ${s.phase}: ${s.summary}`);
      }
      if (res.approvalId) console.log(`  Pending approval: ${res.approvalId}`);
    }
    if (!res.passed) process.exitCode = 1;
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

  if (cmd === "approvals") {
    const queue = new ApprovalQueue(projectDir);
    if (sub === "list") {
      const items = queue.listApprovals();
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Approvals (${items.length}):`);
        for (const a of items) console.log(`  [${a.status.toUpperCase()}] ${a.id} · ${a.agentId}/${a.nodeId} — ${a.reason}`);
      }
      return;
    }
    if ((sub === "approve" || sub === "reject") && arg3) {
      const reviewer = typeof flags.reviewer === "string" ? flags.reviewer : "cli-user";
      const comment = typeof flags.comment === "string" ? flags.comment : undefined;
      const updated = queue.decideApproval(arg3, {
        decision: sub === "approve" ? "approved" : "rejected",
        reviewer,
        comment,
      });
      console.log(`Approval ${updated.id} -> ${updated.status.toUpperCase()} by ${reviewer}`);
      return;
    }
    throw new Error("Usage: aide approvals list | approve <id> | reject <id>");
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

  if (cmd === "search") {
    const query = sub ?? "";
    if (!query) throw new Error("Usage: aide search <query> [--regex] [--case-sensitive]");
    const res = searchProject(projectDir, query, {
      regex: Boolean(flags.regex),
      caseSensitive: Boolean(flags["case-sensitive"]),
      includeGlob: typeof flags.include === "string" ? flags.include : undefined,
      excludeGlob: typeof flags.exclude === "string" ? flags.exclude : undefined,
    });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Found ${res.totalMatches} match(es) across ${res.filesMatched} file(s) (${res.filesSearched} searched):`);
      for (const m of res.matches.slice(0, 100)) {
        console.log(`  ${m.file}:${m.line}:${m.column}  ${m.preview}`);
      }
    }
    return;
  }

  if (cmd === "verify") {
    const project = loadAideProject(projectDir);
    const res = await runValidation(project, {
      profile: flags.profile === "regulated" ? "regulated" : "standard",
      skipEvals: Boolean(flags["skip-evals"]),
    });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Validation (${res.profile}): ${res.passed ? "PASSED" : "FAILED"}`);
      for (const c of res.checks) {
        console.log(`  [${c.status.toUpperCase()}] ${c.group}/${c.id}: ${c.detail}`);
      }
      console.log(
        `${res.summary.passed} passed, ${res.summary.failed} failed, ${res.summary.skipped} skipped, ${res.summary.not_available} planned`
      );
    }
    if (!res.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "scan") {
    const project = loadAideProject(projectDir);
    const failOn = (typeof flags["fail-on"] === "string" ? flags["fail-on"] : "high") as SecuritySeverity;
    const format = typeof flags.format === "string" ? flags.format : asJson ? "json" : "text";
    const res = runSecurityScan(project, { failOn });
    if (format === "sarif") {
      console.log(JSON.stringify(toSarif(res), null, 2));
    } else if (format === "json") {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Security Scan: ${res.passed ? "PASSED" : "FAILED"} (${res.scannedFiles} files, ${res.findings.length} finding(s), ${res.suppressions.length} suppressed, debt: ${res.techDebtMinutes}m)`
      );
      for (const f of res.findings) {
        console.log(`  ${f.file}:${f.line}:${f.column} [${f.severity.toUpperCase()}] (${f.ruleId} · ${f.owasp}) ${f.message}`);
        console.log(`    Fix: ${f.fixSuggestion}`);
      }
    }
    if (!res.passed) process.exitCode = 1;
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

  if (cmd === "flow" && sub === "explain") {
    if (!arg3 || flags.model === true) throw new Error("Usage: aide flow explain <runId> [--model <id>]");
    const explanation = await explainFlow(loadAideProject(projectDir), arg3,
      typeof flags.model === "string" ? flags.model : undefined);
    if (asJson) console.log(JSON.stringify(explanation, null, 2));
    else {
      console.log(explanation.hint);
      if (explanation.advice) console.log(explanation.advice);
      if ("warning" in explanation) console.log(explanation.warning);
    }
    return;
  }

  if (cmd === "flow" && (sub === "run" || sub === "resume")) {
    const flowId = arg3;
    if (!flowId) throw new Error("Usage: aide flow run <flowId> | resume <approvalId>");
    const project = loadAideProject(projectDir);
    const payload = flags.payload === undefined ? {} : JSON.parse(String(flags.payload));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("--payload expects a JSON object");
    }
    const res = sub === "resume"
      ? resumeFlow(project, flowId)
      : runFlow(project, flowId, payload, { simulate: flags.simulate === true, queueApprovals: true });
    if (res.approvalId) {
      process.exitCode = 2;
      if (!asJson) console.log(`Review ${res.approvalId}, then run aide flow resume ${res.approvalId}`);
    }
    if (res.status === "failed") process.exitCode = 1;
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Flow: ${res.flowName} (${res.flowId}) — ${res.status.toUpperCase()} — ${res.runId}`);
      for (const step of res.steps) {
        console.log(`  #${step.step} [${step.type}] ${step.label} (${step.durationMs}ms) -> ${step.status}${step.error ? " " + step.error : ""}`);
      }
    }
    return;
  }

  if (cmd === "flow" && sub === "approve") {
    const approvalId = arg3;
    const reviewer = typeof flags.by === "string" ? flags.by : "";
    const decision = flags.decision === "reject" ? "rejected" : "approved";
    const note = typeof flags.note === "string" ? flags.note : undefined;
    if (!approvalId || !reviewer) {
      throw new Error("Usage: aide flow approve <approvalId> --by <reviewer> [--decision approve|reject] [--note <text>]");
    }
    const queue = new ApprovalQueue(projectDir);
    const updated = queue.decideApproval(approvalId, { decision, reviewer, comment: note });
    if (asJson) console.log(JSON.stringify(updated, null, 2));
    else console.log(`Flow approval ${approvalId} -> ${decision.toUpperCase()} by ${reviewer}`);
    return;
  }

  if (cmd === "hooks" && sub === "trigger") {
    const event = arg3 as HookEventName;
    if (!event) throw new Error("Usage: aide hooks trigger <event> [--payload '<json>'] [--dry-run]");
    const project = loadAideProject(projectDir);
    const registry = createDefaultPluginRegistry();
    await loadProjectPlugins(project, registry);
    const payload =
      typeof flags.payload === "string"
        ? (JSON.parse(flags.payload) as Record<string, unknown>)
        : { source: "cli" };
    const results = await triggerHooks(project, event, payload, registry, {
      dryRun: Boolean(flags["dry-run"]),
    });
    if (asJson) {
      console.log(JSON.stringify(results, null, 2));
    } else {
      for (const r of results) {
        console.log(`[${r.status}] (${r.hookId}) ${r.message}`);
      }
      if (results.length === 0) {
        console.log(`No hooks matched event "${event}".`);
      }
    }
    return;
  }

  if (cmd === "hooks" && sub === "outbox") {
    const entries = loadHooksOutbox(projectDir);
    if (asJson) console.log(JSON.stringify(entries, null, 2));
    else {
      console.log(`Hooks offline outbox (${entries.length}):`);
      for (const e of entries) console.log(`  [${e.reason}] ${e.id} (${e.event} -> ${e.actionType})`);
    }
    return;
  }

  if (cmd === "hooks" && sub === "install-git-hook") {
    const hookName = arg3 === "pre-commit" ? "pre-commit" : "pre-push";
    const command = typeof flags.command === "string" ? flags.command : undefined;
    const hookPath = installGitHook(projectDir, hookName, command);
    if (asJson) console.log(JSON.stringify({ hookName, hookPath }, null, 2));
    else console.log(`Installed Git hook: ${hookPath}`);
    return;
  }

  if (cmd === "deploy" && sub === "approve") {
    const project = loadAideProject(projectDir);
    const targetId = typeof flags.target === "string" ? flags.target : arg3;
    const approver = typeof flags.by === "string" ? flags.by : typeof flags.approver === "string" ? flags.approver : "";
    const note = typeof flags.note === "string" ? flags.note : undefined;
    if (!targetId || !approver) {
      throw new Error("Usage: aide deploy approve --target <id> --by <approver> [--note <text>]");
    }
    const approval = recordDeployApproval(project, targetId, approver, note);
    if (asJson) {
      console.log(JSON.stringify(approval, null, 2));
    } else {
      console.log(`Approved deploy target "${approval.targetId}" at commit ${approval.commitSha.slice(0, 12)} by ${approval.approver} (${approval.timestamp})`);
    }
    return;
  }

  if (cmd === "deploy" && sub === "pack") {
    const project = loadAideProject(projectDir);
    const targetId = typeof flags.target === "string" ? flags.target : undefined;
    const forceReason = typeof flags["force-reason"] === "string" ? flags["force-reason"] : undefined;
    const res = await packDeployBundle(project, targetId, { force: Boolean(flags.force), forceReason });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Deploy Target: ${res.targetId} — ${res.status.toUpperCase()}`);
      for (const g of res.gates) {
        console.log(`  [${g.passed ? (g.simulated ? "SIMULATED" : "PASS") : "BLOCKED"}] ${g.name}: ${g.detail}`);
      }
      if (res.files.length > 0) {
        console.log(`Bundle generated at ${res.bundleDir}: ${res.files.join(", ")}`);
      }
    }
    if (res.status !== "packaged") process.exitCode = 1;
    return;
  }

  if (cmd === "deploy" && sub === "verify") {
    const targetId = typeof flags.target === "string" ? flags.target : undefined;
    const bundlePath =
      typeof flags.bundle === "string"
        ? flags.bundle
        : arg3
        ? arg3
        : targetId
        ? path.join(projectDir, "deploy", "bundles", targetId)
        : path.join(projectDir, "deploy", "bundles");
    const pubKeyPath = typeof flags["public-key"] === "string" ? flags["public-key"] : undefined;
    const publicKeyPem = pubKeyPath ? fs.readFileSync(pubKeyPath, "utf8") : undefined;
    const res = verifyDeployBundle(bundlePath, { publicKeyPem });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Bundle Verify (${res.bundleDir}): ${res.valid ? "VALID" : "INVALID"} (${res.checkedFiles} file(s), signed=${res.signed})`
      );
      for (const e of res.errors) console.log(`  ! ${e}`);
    }
    if (!res.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "migrate") {
    const to = typeof flags.to === "string" ? flags.to : "aide/v1";
    const from = typeof flags.from === "string" ? flags.from : undefined;
    const dryRun = Boolean(flags["dry-run"]);
    const res = migrateApiVersion(projectDir, { to, from, dryRun });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Migrate apiVersion -> ${res.targetVersion}${dryRun ? " (dry-run)" : ""}: ${res.updatedFiles.length} updated, ${res.unchangedFiles} unchanged`);
      for (const u of res.updatedFiles) {
        console.log(`  ${u.file}: ${u.from} -> ${u.to}`);
      }
    }
    return;
  }

  if (cmd === "models" && (sub === "test" || sub === "list")) {
    const project = loadAideProject(projectDir);
    for (const model of project.manifest.models ?? []) {
      if (arg3 && model.id !== arg3) continue;
      if (sub === "list") {
        console.log(`${model.id}  ${model.provider}  ${model.model}`);
        const available = await listModels(project, model).catch((e: Error) => [`(unavailable: ${e.message})`]);
        for (const name of available) console.log(`    ${name}`);
        continue;
      }
      const res = await testModel(project, model);
      console.log(`[${res.ok ? "OK" : "FAIL"}] ${res.id} ${res.latencyMs ?? "-"}ms ${res.detail}`);
      if (!res.ok) process.exitCode = 1;
    }
    return;
  }

  if (cmd === "bpmn") {
    const project = loadAideProject(projectDir);
    if (sub === "export-flow") {
      const flowId = arg3 ?? project.flows[0]?.id;
      const flow = project.flows.find((f) => f.id === flowId);
      if (!flow) throw new Error(`Flow "${flowId ?? ""}" not found in flows/`);
      const xml = flowToBpmnXml(flow);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${flow.id}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, xml, "utf8");
      if (asJson) console.log(JSON.stringify({ mode: "flow", id: flow.id, out: outRel, bytes: xml.length }, null, 2));
      else console.log(`Exported flow "${flow.id}" -> ${outRel} (${xml.length} bytes)`);
      return;
    }
    if (sub === "export-agent") {
      const agentId = arg3 ?? project.graphs[0]?.agentId;
      const graph = project.graphs.find((g) => g.agentId === agentId);
      if (!graph) throw new Error(`Agent graph "${agentId ?? ""}" not found`);
      const xml = agentGraphToBpmnXml(graph);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${graph.agentId}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, xml, "utf8");
      if (asJson) console.log(JSON.stringify({ mode: "agent", id: graph.agentId, out: outRel, bytes: xml.length }, null, 2));
      else console.log(`Exported agent "${graph.agentId}" -> ${outRel} (${xml.length} bytes)`);
      return;
    }
    if (sub === "import") {
      if (!arg3) throw new Error("Usage: aide bpmn import <file.bpmn> [--out flows/<id>.yaml]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const base = path.basename(srcAbs, path.extname(srcAbs));
      const flow = bpmnXmlToFlow(xml, base, base);
      const outRel = typeof flags.out === "string" ? flags.out : `flows/${flow.id}.yaml`;
      const outAbs = path.resolve(projectDir, outRel);
      const yamlMod = await import("yaml");
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, yamlMod.stringify(flow), "utf8");
      if (asJson) console.log(JSON.stringify({ mode: "import", id: flow.id, out: outRel, nodes: flow.nodes.length, edges: flow.edges.length }, null, 2));
      else console.log(`Imported BPMN "${arg3}" -> ${outRel} (${flow.nodes.length} nodes, ${flow.edges.length} edges)`);
      return;
    }
    if (sub === "lint") {
      if (!arg3) throw new Error("Usage: aide bpmn lint <file.bpmn> [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const agents = project.manifest.agents.map((a) => a.id);
      const report = lintBpmnXml(xml, agents);
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`BPMN Lint (${arg3}): ${report.valid ? "OK" : "FAILED"} (${report.errors} error(s), ${report.warnings} warning(s))`);
        for (const i of report.issues) console.log(`  [${i.severity}] (${i.rule}) ${i.elementId ? i.elementId + ": " : ""}${i.message}`);
      }
      if (!report.valid) process.exitCode = 1;
      return;
    }
    if (sub === "templates") {
      if (asJson) console.log(JSON.stringify({ templates: BPMN_TEMPLATES }, null, 2));
      else for (const t of BPMN_TEMPLATES) console.log(`  ${t.id.padEnd(20)} [${t.category}] ${t.name} — ${t.description}`);
      return;
    }
    if (sub === "new") {
      const tpl = BPMN_TEMPLATES.find((t) => t.id === (arg3 ?? "hitl-review"));
      if (!tpl) {
        throw new Error(`Unknown BPMN template "${arg3}". Choose: ${BPMN_TEMPLATES.map((t) => t.id).join(", ")}`);
      }
      const agentId = typeof flags.agent === "string" ? flags.agent : project.manifest.agents[0]?.id ?? "primary-agent";
      const xml = createBpmnTemplateXml(tpl.id, agentId);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${tpl.id}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, xml, "utf8");
      if (asJson) console.log(JSON.stringify({ template: tpl.id, agentId, out: outRel, bytes: xml.length }, null, 2));
      else console.log(`Created BPMN template "${tpl.id}" (${tpl.category}) -> ${outRel} (agent=${agentId})`);
      return;
    }
    if (sub === "mermaid") {
      if (!arg3) throw new Error("Usage: aide bpmn mermaid <file.bpmn> [--out <diagram.mmd>]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const mmd = bpmnXmlToMermaid(xml);
      if (typeof flags.out === "string") {
        const outAbs = path.resolve(projectDir, flags.out);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, mmd, "utf8");
        if (asJson) console.log(JSON.stringify({ out: flags.out, bytes: mmd.length }, null, 2));
        else console.log(`Exported Mermaid diagram -> ${flags.out}`);
      } else if (asJson) {
        console.log(JSON.stringify({ mermaid: mmd }, null, 2));
      } else {
        process.stdout.write(mmd);
      }
      return;
    }
    if (sub === "diff") {
      if (!arg3 || typeof flags.against !== "string" || !flags.against.trim()) {
        throw new Error("Usage: aide bpmn diff <file.bpmn> --against <other.bpmn|git-ref> [--json]");
      }
      const targetAbs = path.resolve(projectDir, arg3);
      const targetXml = fs.readFileSync(targetAbs, "utf8");
      const against = flags.against.trim();
      const candidatePath = path.resolve(projectDir, against);
      let baseXml: string;
      if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
        baseXml = fs.readFileSync(candidatePath, "utf8");
      } else {
        if (against.startsWith("-") || against.includes("..") || against.includes("@{") || !/^[A-Za-z0-9._/~^-]+$/.test(against)) {
          throw new Error(`Invalid Git ref "${against}"`);
        }
        const prefix = execFileSync("git", ["rev-parse", "--show-prefix"], { cwd: projectDir, encoding: "utf8" }).replace(/\r?\n$/, "");
        const relPath = path.relative(projectDir, targetAbs).replace(/\\/g, "/");
        baseXml = execFileSync("git", ["--no-pager", "--literal-pathspecs", "show", `${against}:${prefix}${relPath}`], {
          cwd: projectDir,
          encoding: "utf8",
          maxBuffer: 4 * 1024 * 1024,
        });
      }
      const diff = diffBpmnXml(baseXml, targetXml);
      if (asJson) {
        console.log(JSON.stringify({ file: arg3, against, ...diff }, null, 2));
      } else if (diff.equal) {
        console.log(`No semantic BPMN changes between ${against} and ${arg3}.`);
      } else {
        const s = diff.summary;
        console.log(
          `BPMN diff (${against} → ${arg3}): nodes +${s.addedNodes}/-${s.removedNodes}/~${s.modifiedNodes}, edges +${s.addedEdges}/-${s.removedEdges}/~${s.modifiedEdges}`
        );
        for (const n of diff.nodes) {
          const sym = n.change === "added" ? "+" : n.change === "removed" ? "-" : "~";
          const extra = n.details?.length ? ` (${n.details.join("; ")})` : "";
          console.log(`  ${sym} [${n.tag}] ${n.id}${n.name ? ` "${n.name}"` : ""}${extra}`);
        }
        for (const e of diff.edges) {
          const sym = e.change === "added" ? "+" : e.change === "removed" ? "-" : "~";
          const extra = e.details?.length ? ` (${e.details.join("; ")})` : "";
          console.log(`  ${sym} [sequenceFlow] ${e.id} ${e.source}→${e.target}${e.name ? ` "${e.name}"` : ""}${extra}`);
        }
      }
      return;
    }
    if (sub === "runbook") {
      if (!arg3) throw new Error("Usage: aide bpmn runbook <file.bpmn> [--out <runbook.md>] [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const knownAgents = project.manifest.agents.map((a) => a.id);
      const md = bpmnXmlToRunbookMarkdown(xml, undefined, knownAgents);
      if (typeof flags.out === "string") {
        const outAbs = path.resolve(projectDir, flags.out);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, md, "utf8");
        if (asJson) console.log(JSON.stringify({ out: flags.out, bytes: md.length }, null, 2));
        else console.log(`Exported BPMN runbook -> ${flags.out}`);
      } else if (asJson) {
        console.log(JSON.stringify({ markdown: md }, null, 2));
      } else {
        process.stdout.write(md);
      }
      return;
    }
    if (sub === "simulate") {
      if (!arg3) throw new Error("Usage: aide bpmn simulate <file.bpmn> [--branch <idx>] [--trigger-error] [--max-steps <n>] [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const result = simulateBpmnXml(xml, {
        branchIndex: typeof flags.branch === "string" ? Number(flags.branch) : 0,
        triggerError: flags["trigger-error"] === true,
        maxSteps: typeof flags["max-steps"] === "string" ? Number(flags["max-steps"]) : 50,
      });
      if (asJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Simulation ${result.completed ? "COMPLETED" : "STOPPED"} in ${result.steps} step(s):`);
        for (const line of result.trace) console.log(`  - ${line}`);
      }
      if (!result.completed) process.exitCode = 1;
      return;
    }
    if (sub === "codegen") {
      const target = typeof flags.target === "string" ? flags.target.trim().toLowerCase() : "";
      const validTargets = ["gha", "asyncapi", "openapi", "langgraph", "k8s", "chaski", "terraform", "crewai", "temporal"];
      if (!arg3 || !validTargets.includes(target)) {
        throw new Error(`Usage: aide bpmn codegen <file.bpmn> --target <${validTargets.join("|")}> [--out <path>] [--json]`);
      }
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const gen = bpmnCodegen(xml, target as "gha" | "asyncapi" | "openapi" | "langgraph" | "k8s" | "chaski" | "terraform" | "crewai" | "temporal");
      if (typeof flags.out === "string") {
        const outAbs = path.resolve(projectDir, flags.out);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, gen.yaml, "utf8");
        if (asJson) console.log(JSON.stringify({ target: gen.target, out: flags.out, bytes: gen.yaml.length }, null, 2));
        else console.log(`Generated ${gen.target} spec -> ${flags.out}`);
      } else if (asJson) {
        console.log(JSON.stringify(gen, null, 2));
      } else {
        process.stdout.write(gen.yaml);
      }
      return;
    }
    if (sub === "import-spec") {
      if (!arg3) throw new Error("Usage: aide bpmn import-spec <openapi-or-asyncapi.yaml> [--out <file.bpmn>] [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const raw = fs.readFileSync(srcAbs, "utf8");
      const imported = specToBpmnXml(raw);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${path.basename(srcAbs, path.extname(srcAbs))}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, imported.xml, "utf8");
      if (asJson) console.log(JSON.stringify({ kind: imported.kind, out: outRel, lint: imported.lint, bytes: imported.xml.length }, null, 2));
      else console.log(`Imported ${imported.kind.toUpperCase()} spec -> ${outRel} (valid=${imported.lint.valid})`);
      return;
    }
    throw new Error("Usage: aide bpmn <export-flow [id]|export-agent [id]|import <file.bpmn>|import-spec <spec.yaml>|lint <file.bpmn>|mermaid <file.bpmn>|runbook <file.bpmn>|simulate <file.bpmn>|codegen <file.bpmn> --target <target>|diff <file.bpmn> --against <file|ref>|templates|new <tpl>> [--out <path>]");
  }

  if (cmd === "toolbox") {
    const project = loadAideProject(projectDir);
    const runtimes = probeNotebookRuntimes();
    const sheet = {
      version: "1.0.0",
      project: project.manifest.name,
      networkMode: project.manifest.network?.mode ?? "closed",
      counts: {
        agents: project.manifest.agents.length,
        flows: project.flows.length,
        evals: project.evals.length,
        policies: project.policies.length,
        contracts: project.contracts.length,
        deployTargets: project.deployTargets.length,
      },
      runtimes,
      cheatsheet: [
        { label: "Validate schemas & cross-refs", cmd: "aide validate" },
        { label: "Whole-project PII/secret scan (SARIF)", cmd: "aide policy check --sarif" },
        { label: "Run real agent evals", cmd: "aide eval run" },
        { label: "Compare eval run vs baseline", cmd: "aide eval baseline check --format markdown" },
        { label: "Export flow to BPMN 2.0", cmd: `aide bpmn export-flow ${project.flows[0]?.id ?? "<flowId>"}` },
        { label: "Export agent graph to BPMN 2.0", cmd: `aide bpmn export-agent ${project.graphs[0]?.agentId ?? "<agentId>"}` },
        { label: "Run FDE Coworker readiness audit", cmd: "aide coworker run" },
        { label: "Audit enterprise connectors", cmd: "aide integrations audit" },
        { label: "Approve & pack air-gap bundle", cmd: `aide deploy approve --target ${project.deployTargets[0]?.id ?? "<target>"} --by <name> && aide deploy pack` },
        { label: "Verify air-gap bundle checksums/SBOM", cmd: `aide deploy verify --target ${project.deployTargets[0]?.id ?? "<target>"}` },
        { label: "Launch Studio Web IDE", cmd: "aide studio --port 4310" },
      ],
    };
    if (asJson) {
      console.log(JSON.stringify(sheet, null, 2));
    } else {
      console.log(`AIDE Swiss-Army Toolbox (v${sheet.version}) — ${sheet.project} [network=${sheet.networkMode}]`);
      console.log(`  Agents: ${sheet.counts.agents} | Flows: ${sheet.counts.flows} | Evals: ${sheet.counts.evals} | Policies: ${sheet.counts.policies} | Contracts: ${sheet.counts.contracts}`);
      console.log(`  Runtimes: Python=${runtimes.python ? "ok" : "missing"} | evcxr=${runtimes.evcxr ? "ok" : "-"} | Jupyter=${runtimes.jupyter ? "ok" : "-"}`);
      console.log("\nQuick Commands:");
      for (const item of sheet.cheatsheet) console.log(`  ${item.label.padEnd(40)} ${item.cmd}`);
    }
    return;
  }

  if (cmd === "coworker") {
    const goal = typeof flags.prompt === "string" ? flags.prompt : arg3 ?? "Verify release readiness";
    if (sub === "plan") {
      const plan = planCoworkerGoal(goal);
      if (asJson) console.log(JSON.stringify({ goal, steps: plan }, null, 2));
      else {
        console.log(`Coworker Plan (${plan.length} steps):`);
        for (const s of plan) console.log(`  [${s.role}] ${s.title}${s.requiresHumanApproval ? " (approval required)" : ""}`);
      }
      return;
    }
    const project = loadAideProject(projectDir);
    const report = runCoworkerPipeline(project, goal);
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Coworker Run ${report.runId}: ${report.readiness.toUpperCase()}`);
      for (const s of report.steps) console.log(`  [${s.status}] ${s.role}: ${s.title}`);
    }
    return;
  }

  if (cmd === "integrations") {
    if (sub === "list") {
      if (asJson) console.log(JSON.stringify(ENTERPRISE_CONNECTOR_CATALOG, null, 2));
      else {
        console.log(`Enterprise Connector Hub (${ENTERPRISE_CONNECTOR_CATALOG.length}):`);
        for (const c of ENTERPRISE_CONNECTOR_CATALOG) {
          console.log(`  - ${c.id.padEnd(12)} [${c.category}] ${c.airGapSafe ? "airgap-safe" : "remote     "} — ${c.name}`);
        }
      }
      return;
    }
    const project = loadAideProject(projectDir);
    const audit = auditEnterpriseConnectorHub(project);
    if (asJson) console.log(JSON.stringify(audit, null, 2));
    else {
      console.log(`Integrations Audit (network=${audit.networkMode}, catalog=${audit.totalCatalog}):`);
      for (const r of audit.rows.filter((x) => x.declared)) {
        console.log(`  [${r.status}] ${r.id} (missingEnv=${r.missingEnv.join(",") || "none"})`);
      }
    }
    return;
  }

  if (cmd === "connect" && sub === "check") {
    const results = await checkConnections(loadAideProject(projectDir));
    if (asJson) console.log(JSON.stringify(results, null, 2));
    else for (const r of results) console.log(`[${r.status}] ${r.id} (${r.kind}) ${r.endpoint} ${r.detail}`);
    return;
  }

  if (cmd === "agent" && sub === "run") {
    const input = typeof flags.input === "string" ? JSON.parse(flags.input) : {};
    const res = await runAgentGraph(loadAideProject(projectDir), arg3, input);
    console.log(JSON.stringify(res, null, 2));
    if (res.status !== "completed") process.exitCode = 1;
    return;
  }

  if (cmd === "devenv") {
    const project = loadAideProject(projectDir);
    if (sub === "init") {
      const res = initDevContainer(project, {
        registry: typeof flags.registry === "string" ? flags.registry : undefined,
        write: true,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Generated ${res.path} (image=${res.config.image})`);
      return;
    }
    const info = inspectDevEnvironment(project);
    if (asJson) console.log(JSON.stringify(info, null, 2));
    else console.log(`DevEnv: runtime=${info.runtime} · devcontainer=${info.hasDevContainer ? info.configPath : "none"} · airGap=${info.airGapClosed} · lockfiles=${Object.keys(info.lockfileHashes).length}`);
    return;
  }

  if (cmd === "coworker") {
    if (sub === "templates") {
      if (asJson) console.log(JSON.stringify({ templates: COWORKER_TEMPLATES }, null, 2));
      else for (const [id, t] of Object.entries(COWORKER_TEMPLATES)) console.log(`  ${id.padEnd(20)} [${t.defaultLevel}] ${t.name} — ${t.description}`);
      return;
    }
    if (sub === "pause") {
      const st = setCoworkerPaused(projectDir, true, Boolean(flags.revoke));
      console.log(asJson ? JSON.stringify(st, null, 2) : `Co-worker automations paused${flags.revoke ? " & access revoked" : ""}.`);
      return;
    }
    if (sub === "resume") {
      const st = setCoworkerPaused(projectDir, false);
      console.log(asJson ? JSON.stringify(st, null, 2) : "Co-worker automations resumed.");
      return;
    }
    const st = loadCoworkerState(projectDir);
    if (asJson) console.log(JSON.stringify(st, null, 2));
    else console.log(`Co-worker status: ${st.paused ? "PAUSED" : "ACTIVE"} · digests=${st.digests.length} · lastRun=${st.lastRunAt ?? "never"}`);
    return;
  }

  if (cmd === "lineage") {
    const project = loadAideProject(projectDir);
    const graph = buildDataLineageGraph(project);
    if (typeof flags.column === "string") {
      const models = findModelsUsingColumn(graph, flags.column);
      if (asJson) console.log(JSON.stringify({ column: flags.column, models }, null, 2));
      else console.log(`Models using column "${flags.column}": ${models.join(", ") || "(none)"}`);
      return;
    }
    if (asJson) console.log(JSON.stringify(graph, null, 2));
    else {
      console.log(`Data Lineage: ${graph.nodes.length} node(s), ${graph.edges.length} edge(s)`);
      for (const n of graph.nodes) {
        console.log(`  [${n.kind}] ${n.label}${n.piiTags.length ? ` pii=[${n.piiTags.join(",")}]` : ""}${n.versionHash ? ` sha=${n.versionHash.slice(0, 10)}` : ""}`);
      }
    }
    return;
  }

  if (cmd === "agents") {
    if (sub === "conflicts") {
      const conflicts = detectTaskFileConflicts(projectDir);
      if (asJson) console.log(JSON.stringify({ conflicts }, null, 2));
      else if (conflicts.length === 0) console.log("No file conflicts across parallel agent tasks.");
      else for (const c of conflicts) console.log(`  CONFLICT ${c.file}: tasks [${c.taskIds.join(", ")}]`);
      return;
    }
    if (sub === "discard" && arg3) {
      const t = discardManagedAgentTask(projectDir, arg3);
      console.log(asJson ? JSON.stringify(t, null, 2) : `Discarded ${t.id} (working tree untouched)`);
      return;
    }
    const tasks = listManagedAgentTasks(projectDir);
    if (asJson) console.log(JSON.stringify({ tasks }, null, 2));
    else if (tasks.length === 0) console.log("No managed parallel agent tasks.");
    else for (const t of tasks) console.log(`  [${t.status}] ${t.id} (@${t.agentId}) ${t.title} files=${t.artifacts.touchedFiles.length}`);
    return;
  }

  if (cmd === "deliver") {
    if (sub === "status" || !sub) {
      const st = getDeliveryPipelineStatus(projectDir);
      if (asJson) console.log(JSON.stringify(st, null, 2));
      else {
        for (const env of ["local", "test", "production"] as const) {
          const e = st.environments[env];
          console.log(`  [${env.padEnd(10)}] ${e.status}  artifact=${e.current?.artifactId ?? "none"}${e.approver ? ` (approver=${e.approver})` : ""}`);
        }
      }
      return;
    }
    if (sub === "test") {
      const res = await deliverToTest(loadAideProject(projectDir), {
        targetId: typeof flags.target === "string" ? flags.target : undefined,
        actor: typeof flags.actor === "string" ? flags.actor : "cli",
        skipEvals: Boolean(flags["skip-evals"]),
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Delivered ${res.artifact?.artifactId} to test` : `Blocked: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "promote") {
      const approver = typeof flags.approver === "string" ? flags.approver : "";
      const res = promoteTestToProduction(projectDir, approver);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Promoted ${res.artifact?.artifactId} to production (approved by ${approver})` : `Blocked: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "rollback" && (arg3 === "test" || arg3 === "production")) {
      const res = rollbackDeliveryEnvironment(projectDir, arg3, typeof flags.actor === "string" ? flags.actor : "cli");
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Rolled back ${arg3} to ${res.restoredArtifact?.artifactId}` : `Failed: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "ci" && (arg3 === "github" || arg3 === "gitlab")) {
      const res = generateCiPipeline(loadAideProject(projectDir), arg3, Boolean(flags.write));
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(flags.write ? `Wrote ${res.path}` : res.content);
      return;
    }
    if (sub === "service") {
      const platform = flags.platform === "launchd" ? "launchd" : flags.platform === "systemd" ? "systemd" : undefined;
      const res = generateLocalServiceSpec(loadAideProject(projectDir), { platform });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`# ${res.unitName}\n${res.content}`);
      return;
    }
    throw new Error("Usage: aide deliver status | test | promote --approver <name> | rollback <test|production> | ci <github|gitlab> [--write] | service");
  }

  if (cmd === "publish") {
    const project = loadAideProject(projectDir);
    const res = exportPublishedAppBundle(project, {
      agentId: typeof flags.agent === "string" ? flags.agent : undefined,
      mode: flags.mode === "chat" ? "chat" : "form",
      outDir: typeof flags.out === "string" ? flags.out : undefined,
    });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else console.log(`Published app bundle for "${res.agentId}" -> ${res.outDir} (${res.files.join(", ")})`);
    return;
  }

  if (cmd === "history") {
    if (sub === "list" || !sub) {
      const entries = listLocalHistory(projectDir, arg3);
      if (asJson) console.log(JSON.stringify({ entries }, null, 2));
      else if (entries.length === 0) console.log("No local history snapshots recorded.");
      else for (const e of entries.slice(0, 40)) console.log(`  ${e.id}  ${e.ts}  ${e.relPath}  (${e.reason}, ${e.bytes}B)`);
      return;
    }
    if (sub === "snapshot" && arg3) {
      const res = snapshotFile(projectDir, arg3, typeof flags.reason === "string" ? flags.reason : "manual");
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.stored ? `Snapshotted ${arg3} -> ${res.entry?.id}` : `Skipped (${res.reason})`);
      return;
    }
    if (sub === "restore" && arg3) {
      const res = restoreFileSnapshot(projectDir, arg3);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Restored ${res.restoredPath} from ${res.snapshotId} (${res.bytes}B)`);
      return;
    }
    throw new Error("Usage: aide history list [file] | snapshot <file> [--reason <text>] | restore <snapshotId>");
  }

  if (cmd === "spec") {
    if (sub === "list" || !sub) {
      const specs = listFeatureSpecs(projectDir);
      if (asJson) console.log(JSON.stringify({ specs }, null, 2));
      else if (specs.length === 0) console.log("No feature specs found under specs/.");
      else for (const s of specs) console.log(`  ${s.featureId} (${s.progress.done}/${s.progress.total} tasks, ${s.progress.percent}%) — ${s.criteria.length} criteria`);
      return;
    }
    if (sub === "init" && arg3) {
      const idea = positionals.slice(3).join(" ").trim();
      const spec = initFeatureSpec(projectDir, arg3, { idea: idea || undefined });
      if (asJson) console.log(JSON.stringify(spec, null, 2));
      else console.log(`Initialized spec ${spec.dir} (${spec.requirements.length} reqs, ${spec.criteria.length} criteria, ${spec.tasks.length} tasks)`);
      return;
    }
    if (sub === "trace" && arg3) {
      const project = loadAideProject(projectDir);
      const report = buildTraceabilityReport(project, arg3);
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`Traceability (${report.featureId}): ${report.healthy ? "HEALTHY" : "NEEDS ATTENTION"} (${report.progress.done}/${report.progress.total} tasks)`);
        for (const c of report.criteria) console.log(`  [${c.status.toUpperCase()}] ${c.criterionId}: ${c.text} (evals=${c.matchedEvalCases.length})`);
        for (const d of report.drift) console.log(`  [DRIFT:${d.kind}] ${d.detail}`);
      }
      return;
    }
    if (sub === "to-evals" && arg3) {
      const cases = generateEvalCasesFromSpec(projectDir, arg3);
      if (asJson) console.log(JSON.stringify({ cases }, null, 2));
      else for (const c of cases) console.log(JSON.stringify(c));
      return;
    }
    throw new Error('Usage: aide spec list | init <feature> "<idea>" | trace <feature> | to-evals <feature>');
  }

  if (cmd === "mode") {
    if (sub === "list") {
      const list = Object.values(PROJECT_MODES);
      if (asJson) console.log(JSON.stringify({ modes: list }, null, 2));
      else for (const m of list) console.log(`  ${m.id.padEnd(11)} ${m.name} — ${m.description}`);
      return;
    }
    if (sub === "set" && arg3) {
      const ids = arg3.split(",").map((s) => s.trim()) as ProjectModeId[];
      const saved = setProjectMode(projectDir, ids);
      const effective = resolveEffectiveModeConfig(saved);
      if (asJson) console.log(JSON.stringify(effective, null, 2));
      else console.log(`Project mode set to: ${saved.join(", ")} (workspaces: ${effective.workspaces.join(", ")})`);
      return;
    }
    const project = loadAideProject(projectDir);
    const modes = inferProjectModes(project);
    const effective = resolveEffectiveModeConfig(modes, { showAll: Boolean(flags["show-all"]) });
    if (asJson) console.log(JSON.stringify(effective, null, 2));
    else console.log(`Active mode(s): ${effective.modes.join(", ")}\nWorkspaces: ${effective.workspaces.join(", ")}\nCanvas: ${effective.showAgentCanvas ? "on" : "off"} · Flows: ${effective.showFlows ? "on" : "off"}`);
    return;
  }

  if (cmd === "import") {
    const fileArg = sub;
    if (!fileArg) throw new Error("Usage: aide import <workflow.json> [--format n8n|flowise] [--write] [--json]");
    const report = importWorkflowFile(projectDir, fileArg, {
      format: typeof flags.format === "string" ? (flags.format as ImportFormat) : undefined,
      id: typeof flags.id === "string" ? flags.id : undefined,
      write: Boolean(flags.write),
    });
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`Imported ${report.format} workflow "${report.sourceName}": ${report.converted.length} converted, ${report.approximated.length} approximated, ${report.unsupported.length} unsupported`);
      if (report.requiredCredentials.length > 0) {
        console.log(`  Credentials NOT imported (configure in SecretStore/env): ${report.requiredCredentials.join(", ")}`);
      }
      if (report.reviewRequired) {
        console.log("  Note: Review generated code/stubs before executing.");
      }
      for (const f of report.generatedFiles) {
        console.log(`  ${flags.write ? "Wrote" : "Preview"}: ${f.path}`);
      }
    }
    return;
  }

  if (cmd === "events") {
    const project = loadAideProject(projectDir);
    if (sub === "topics" || !sub) {
      const topics = await listEventTopics(project);
      if (asJson) console.log(JSON.stringify({ topics }, null, 2));
      else if (topics.length === 0) console.log("No event topics under .aide/runs/events/.");
      else for (const t of topics) console.log(`  ${t}`);
      return;
    }
    if (sub === "publish" && arg3) {
      const rawPayload = positionals.slice(3).join(" ").trim() || "{}";
      let payload: unknown = rawPayload;
      try { payload = JSON.parse(rawPayload); } catch { /* keep string */ }
      const env = await publishEvent(project, arg3, payload, {
        source: typeof flags.source === "string" ? flags.source : "cli",
      });
      if (asJson) console.log(JSON.stringify(env, null, 2));
      else console.log(`Published ${env.id} to topic "${env.topic}"`);
      return;
    }
    if (sub === "tail" && arg3) {
      const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
      const events = await readTopicEvents(project, arg3, { limit });
      if (asJson) console.log(JSON.stringify({ topic: arg3, events }, null, 2));
      else for (const e of events) console.log(`[${e.ts}] (${e.source}) ${JSON.stringify(e.payload)}`);
      return;
    }
    if (sub === "dispatch" && arg3) {
      const rawPayload = positionals.slice(3).join(" ").trim() || "{}";
      let payload: unknown = rawPayload;
      try { payload = JSON.parse(rawPayload); } catch { /* keep string */ }
      const res = await dispatchEventToFlows(project, arg3, payload, {
        contractId: typeof flags.contract === "string" ? flags.contract : undefined,
        source: typeof flags.source === "string" ? flags.source : "cli",
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else if (!res.ok) console.error(`Contract check failed: ${res.contractCheck?.errors.join("; ")}`);
      else console.log(`Dispatched ${res.event?.id} on "${res.topic}" -> triggered ${res.triggeredFlows.length} flow(s)`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "replay" && arg3) {
      const report = await replayEventsThroughEval(project, arg3, {
        agentId: typeof flags.agent === "string" ? flags.agent : undefined,
        limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
      });
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else console.log(`Event Replay (${report.source} -> ${report.agentId}): ${report.passed}/${report.total} passed (${Math.round(report.passRate * 100)}%, avg ${report.avgLatencyMs}ms, policyViolations=${report.policyViolations})`);
      if (report.failed > 0) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide events topics | publish <topic> '<json>' | tail <topic> | dispatch <topic> '<json>' [--contract <id>] | replay <topic-or-jsonl>");
  }

  if (cmd === "autopilot") {
    const project = loadAideProject(projectDir);
    if (sub === "list" || !sub) {
      const runs = listAutopilotRuns(project.rootDir);
      if (asJson) console.log(JSON.stringify({ runs }, null, 2));
      else if (runs.length === 0) console.log("No Autopilot runs recorded under .aide/autopilot/.");
      else for (const r of runs) console.log(`  ${r.runId} [${r.status}] branch=${r.targetBranch} spec=${r.specPath}`);
      return;
    }
    if (sub === "start") {
      const reqText = positionals.slice(2).join(" ").trim();
      if (!reqText) throw new Error('Usage: aide autopilot start "<requirement>" [--squad <id>] [--json]');
      const run = startAutopilotRun(project, reqText, {
        squadId: typeof flags.squad === "string" ? flags.squad : undefined,
      });
      if (asJson) console.log(JSON.stringify(run, null, 2));
      else console.log(`Autopilot started: ${run.runId}\n  Spec: ${run.specPath}\n  Target branch: ${run.targetBranch} (never pushes to main)`);
      return;
    }
    if (sub === "status" && arg3) {
      console.log(JSON.stringify(loadAutopilotRun(project.rootDir, arg3), null, 2));
      return;
    }
    if (sub === "pause" && arg3) {
      const r = pauseAutopilotRun(project.rootDir, arg3);
      console.log(asJson ? JSON.stringify(r, null, 2) : `Paused ${r.runId}`);
      return;
    }
    if (sub === "takeover" && arg3) {
      const r = takeOverAutopilotRun(project.rootDir, arg3);
      console.log(asJson ? JSON.stringify(r, null, 2) : `Human take-over active on ${r.runId}`);
      return;
    }
    if (sub === "handback" && arg3) {
      const r = handBackAutopilotRun(project.rootDir, arg3, typeof flags.notes === "string" ? flags.notes : undefined);
      console.log(asJson ? JSON.stringify(r, null, 2) : `Handed back ${r.runId} to Autopilot`);
      return;
    }
    throw new Error('Usage: aide autopilot start "<requirement>" | list | status <id> | pause <id> | takeover <id> | handback <id>');
  }

  if (cmd === "complete") {
    const fileArg = sub;
    if (!fileArg) throw new Error("Usage: aide complete <file> [--line <n>] [--col <n>] [--budget <ms>] [--model <id>] [--json]");
    const project = loadAideProject(projectDir);
    const abs = path.resolve(project.rootDir, fileArg);
    const content = fs.readFileSync(abs, "utf8");
    const lines = content.split(/\r?\n/);
    const lineNo = Math.max(1, Math.min(lines.length, typeof flags.line === "string" ? Number(flags.line) : lines.length));
    const colNo = typeof flags.col === "string" ? Number(flags.col) : lines[lineNo - 1].length;
    const prefix = [...lines.slice(0, lineNo - 1), lines[lineNo - 1].slice(0, colNo)].join("\n");
    const suffix = [lines[lineNo - 1].slice(colNo), ...lines.slice(lineNo)].join("\n");
    const res = await requestInlineCompletion(project, {
      filePath: fileArg,
      prefix,
      suffix,
      latencyBudgetMs: typeof flags.budget === "string" ? Number(flags.budget) : 300,
      modelId: typeof flags.model === "string" ? flags.model : undefined,
    });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else process.stdout.write(res.suggestion + (res.suggestion.endsWith("\n") ? "" : "\n"));
    return;
  }

  if (cmd === "assistant") {
    const project = loadAideProject(projectDir);
    if (sub === "list" || !sub) {
      const list = loadCustomAssistants(project.rootDir);
      if (asJson) console.log(JSON.stringify({ assistants: list }, null, 2));
      else if (list.length === 0) console.log("No custom assistants found in agents/assistants/.");
      else for (const a of list) console.log(`  @${a.id} (${a.name})  model=${a.model ?? "default"}  tools=[${(a.allowedTools ?? ["*"]).join(", ")}]`);
      return;
    }
    if (sub === "export" && arg3) {
      console.log(exportAssistantYaml(project.rootDir, arg3));
      return;
    }
    if (sub === "import" && arg3) {
      const imported = importAssistantYaml(project.rootDir, fs.readFileSync(path.resolve(arg3), "utf8"));
      if (asJson) console.log(JSON.stringify(imported, null, 2));
      else console.log(`Imported @${imported.id} -> ${imported.file}`);
      return;
    }
    if (sub === "run" && arg3) {
      const prompt = positionals.slice(3).join(" ").trim();
      if (!prompt) throw new Error('Usage: aide assistant run <id> "<prompt>" [--model <id>]');
      const res = await delegateToAssistant(project, arg3, prompt, {
        modelOverride: typeof flags.model === "string" ? flags.model : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.answer);
      return;
    }
    if (sub === "show" && arg3) {
      const a = getCustomAssistant(project.rootDir, arg3);
      if (!a) throw new Error(`Custom assistant "${arg3}" not found`);
      console.log(JSON.stringify(a, null, 2));
      return;
    }
    throw new Error('Usage: aide assistant list | show <id> | run <id> "<prompt>" | export <id> | import <file.yaml>');
  }

  if (cmd === "squad") {
    const squads = loadAgentSquads(projectDir);
    if (asJson) console.log(JSON.stringify({ squads }, null, 2));
    else if (squads.length === 0) console.log("No agent squads found in agents/squads/.");
    else {
      for (const s of squads) {
        console.log(`  ${s.id} (${s.name})  members=[${s.members.map((m) => `@${m.assistantId}:${m.role}`).join(", ")}]  reviewGate=${s.reviewGate}`);
      }
    }
    return;
  }

  if (cmd === "board") {
    if (sub === "list" || !sub) {
      const board = loadBoard(projectDir);
      if (asJson) console.log(JSON.stringify(board, null, 2));
      else {
        console.log(`AIDE Board (squad=${board.squadId ?? "default"}, ${board.tasks.length} task(s)):`);
        for (const t of board.tasks) {
          console.log(`  [${t.column}] ${t.id} (${t.priority ?? "medium"}) ${t.title}${t.assignee ? ` @${t.assignee}` : ""}${t.dependsOn?.length ? ` deps=[${t.dependsOn.join(",")}]` : ""}`);
        }
      }
      return;
    }
    if (sub === "next") {
      const claimable = listClaimableTasks(projectDir, typeof flags.agent === "string" ? flags.agent : undefined);
      if (asJson) console.log(JSON.stringify({ tasks: claimable }, null, 2));
      else for (const t of claimable) console.log(`  ${t.id} ${t.title}`);
      return;
    }
    if (sub === "connect") {
      const provider = (positionals[2] ?? "local") as BoardExternalSource["provider"];
      const target = typeof flags.target === "string" ? flags.target : positionals[3];
      const board = configureBoardSource(projectDir, {
        provider,
        target,
        baseUrl: typeof flags["base-url"] === "string" ? flags["base-url"] : undefined,
        accountId: typeof flags.account === "string" ? flags.account : undefined,
        labelFilter: typeof flags.label === "string" ? flags.label : undefined,
      });
      if (asJson) console.log(JSON.stringify(board.source, null, 2));
      else console.log(`Connected board to ${provider}${target ? ` (${target})` : ""}.`);
      return;
    }
    if (sub === "sync") {
      const project = loadAideProject(projectDir);
      const res = await syncBoardFromExternal(project, {
        token: typeof flags.token === "string" ? flags.token : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(
          `Synced board from ${res.provider} (${res.target}): +${res.imported} imported, ${res.updated} updated, ${res.totalTasks} total.`
        );
      }
      return;
    }
    if (sub === "add" && arg3) {
      const task = addBoardTask(projectDir, {
        title: positionals.slice(2).join(" "),
        column: typeof flags.column === "string" ? (flags.column as BoardColumn) : "ready",
        dependsOn: typeof flags.depends === "string" ? flags.depends.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
        actor: typeof flags.actor === "string" ? flags.actor : "human",
      });
      if (asJson) console.log(JSON.stringify(task, null, 2));
      else console.log(`Created ${task.id} in [${task.column}]: ${task.title}`);
      return;
    }
    if (sub === "claim" && arg3) {
      const actor = typeof flags.agent === "string" ? flags.agent : "aide-assistant";
      const res = claimBoardTask(projectDir, arg3, actor);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Claimed ${arg3} for @${actor}` : `Conflict: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "move" && arg3 && positionals[3]) {
      const actor = typeof flags.agent === "string" ? flags.agent : "human";
      const task = moveBoardTask(projectDir, arg3, positionals[3] as BoardColumn, actor, {
        handoffTo: typeof flags.handoff === "string" ? flags.handoff : undefined,
        detail: typeof flags.detail === "string" ? flags.detail : undefined,
      });
      if (asJson) console.log(JSON.stringify(task, null, 2));
      else console.log(`Moved ${task.id} -> [${task.column}]`);
      return;
    }
    if (sub === "comment" && arg3) {
      const actor = typeof flags.agent === "string" ? flags.agent : "human";
      const text = positionals.slice(3).join(" ").trim();
      const task = commentBoardTask(projectDir, arg3, actor, text);
      if (asJson) console.log(JSON.stringify(task, null, 2));
      else console.log(`Commented on ${task.id}`);
      return;
    }
    throw new Error("Usage: aide board list | next | add <title> | claim <id> [--agent <id>] | move <id> <column> | comment <id> <text>");
  }

  if (cmd === "build-task") {
    const project = loadAideProject(projectDir);
    if (sub === "checkpoints") {
      const cps = listCheckpoints(project.rootDir);
      if (asJson) console.log(JSON.stringify({ checkpoints: cps }, null, 2));
      else if (cps.length === 0) console.log("No checkpoints recorded under .aide/runs/checkpoints/.");
      else for (const cp of cps) console.log(`  ${cp.id}  (${cp.createdAt})  ${cp.label}  [${Object.keys(cp.originalFiles).length} file(s)]`);
      return;
    }
    if (sub === "rollback" && arg3) {
      const res = rollbackCheckpoint(project.rootDir, arg3);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Rolled back checkpoint ${res.checkpointId}: restored ${res.restoredFiles.length}, deleted ${res.deletedFiles.length}`);
      return;
    }
    if (sub === "apply" && arg3) {
      const acceptHunks = typeof flags.hunks === "string" ? flags.hunks.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const acceptFiles = typeof flags.files === "string" ? flags.files.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const res = applyBuilderProposal(project, arg3, { acceptFiles, acceptHunks });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Applied ${res.appliedFiles.length} file(s) (checkpoint=${res.checkpointId}, security=${res.securityPassed ? "PASSED" : "FAILED"})`);
      return;
    }
    const goal = positionals.slice(1).join(" ").trim();
    if (!goal) throw new Error('Usage: aide build-task "<goal>" [--model <id>] [--yes] [--json] | apply <taskId> | rollback <checkpointId> | checkpoints');
    const proposal = await runBuilderTask(project, goal, {
      modelId: typeof flags.model === "string" ? flags.model : undefined,
      autoAccept: Boolean(flags.yes),
    });
    if (asJson) {
      console.log(JSON.stringify(proposal, null, 2));
    } else {
      console.log(`Builder Task: ${proposal.taskId} (${proposal.applied ? "APPLIED" : "PROPOSED — review diff before applying"})`);
      for (const s of proposal.plan) console.log(`  [plan] ${s.id}: ${s.description}`);
      for (const e of proposal.edits) {
        console.log(`\n${e.unifiedDiff || `(${e.action} ${e.filePath})`}`);
        if (e.policyBlocked) console.log(`  [BLOCKED BY POLICY] ${e.policyReason}`);
      }
      if (!proposal.applied) console.log(`\nRun \`aide build-task apply ${proposal.taskId}\` to accept changes.`);
    }
    return;
  }

  if (cmd === "mcp") {
    const project = loadAideProject(projectDir);
    if (sub === "list" || !sub) {
      const cfg = loadMcpConfig(project);
      if (asJson) {
        console.log(JSON.stringify(cfg, null, 2));
      } else {
        const entries = Object.entries(cfg.servers);
        if (entries.length === 0) console.log("No MCP servers configured in .aide/mcp.json or aide.yaml.");
        for (const [name, s] of entries) {
          console.log(`  ${name} [${s.transport}] ${s.url ?? s.command ?? ""} allow=[${(s.allowedTools ?? ["*"]).join(", ")}]`);
        }
      }
      return;
    }
    if (sub === "tools") {
      const tools = await listMcpTools(project, arg3);
      if (asJson) {
        console.log(JSON.stringify({ tools }, null, 2));
      } else {
        for (const t of tools) console.log(`  ${t.server}:${t.name} — ${t.description ?? ""}`);
      }
      return;
    }
    if (sub === "call" && arg3 && positionals[3]) {
      const rawArgs = typeof flags.args === "string" ? JSON.parse(flags.args) : {};
      const res = await callMcpTool(project, arg3, positionals[3], rawArgs);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.wrappedOutput);
      if (!res.allowed || !res.ok) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide mcp list | aide mcp tools [server] | aide mcp call <server> <tool> [--args '<json>']");
  }

  if (cmd === "tools") {
    const registry = createDefaultPluginRegistry();
    if (sub === "list" || !sub) {
      const tools = registry.listAssistantTools().map((t) => ({
        name: t.name,
        category: t.category,
        description: t.description,
      }));
      const gates = registry.listPolicyGates().map((g) => ({
        id: g.id,
        description: g.description ?? "",
      }));
      if (asJson) {
        console.log(JSON.stringify({ tools, policyGates: gates }, null, 2));
      } else {
        console.log(`Assistant Tools (${tools.length}):`);
        for (const t of tools) console.log(`  [${t.category}] ${t.name} — ${t.description}`);
        console.log(`Policy Gates (${gates.length}):`);
        for (const g of gates) console.log(`  ${g.id} — ${g.description}`);
      }
      return;
    }
    if (sub === "run" && arg3) {
      const project = loadAideProject(projectDir);
      const rawArgs = typeof flags.args === "string" ? JSON.parse(flags.args) : {};
      const res = await executeGatedTool(project, arg3, rawArgs, { registry });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.output);
      }
      if (!res.allowed || !res.ok) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide tools list | aide tools run <name> [--args '<json>'] [--json]");
  }

  if (cmd === "chat") {
    const project = loadAideProject(projectDir);
    if (sub === "sessions") {
      const sessions = listChatSessions(project.rootDir);
      if (asJson) {
        console.log(JSON.stringify({ sessions }, null, 2));
      } else if (sessions.length === 0) {
        console.log("No saved chat sessions under .aide/runs/chat/.");
      } else {
        for (const s of sessions) {
          console.log(`  ${s.sessionId}  (${s.messageCount} msgs, ${s.updatedAt})  ${s.preview}`);
        }
      }
      return;
    }
    if (sub === "show" && arg3) {
      const entries = loadChatSession(project.rootDir, arg3);
      if (asJson) {
        console.log(JSON.stringify({ sessionId: arg3, entries }, null, 2));
      } else if (entries.length === 0) {
        console.log(`Session "${arg3}" not found or empty.`);
      } else {
        for (const e of entries) {
          console.log(`[${e.ts}] ${e.role.toUpperCase()}: ${e.content}`);
        }
      }
      return;
    }

    const modelId = typeof flags.model === "string" ? flags.model : undefined;
    const useTools = Boolean(flags.tools);
    const images = typeof flags.image === "string" ? [loadImageAttachment(flags.image)] : undefined;
    let sessionId = typeof flags.session === "string" ? flags.session : createSessionId();

    const runTurn = async (promptText: string): Promise<void> => {
      let finalEvent: Record<string, unknown> | null = null;
      for await (const ev of streamAssistantChat(project, {
        message: promptText,
        sessionId,
        modelId,
        useTools,
        images,
      })) {
        if (ev.type === "session") {
          sessionId = ev.sessionId;
        } else if (ev.type === "tool" && !asJson) {
          process.stderr.write(`  [tool] ${ev.name} ${ev.ok ? "✓" : "✗"} (${ev.durationMs}ms)\n`);
        } else if (ev.type === "delta" && !asJson) {
          process.stdout.write(ev.text);
        } else if (ev.type === "done") {
          finalEvent = ev as unknown as Record<string, unknown>;
          if (!asJson) {
            process.stdout.write("\n");
            process.stderr.write(`[session=${ev.sessionId} model=${ev.model} transcript=${ev.transcriptPath}]\n`);
          }
        } else if (ev.type === "error") {
          if (asJson) {
            console.log(JSON.stringify({ error: ev.message, sessionId }, null, 2));
          } else {
            console.error(`Error: ${ev.message}`);
          }
          process.exitCode = 1;
          return;
        }
      }
      if (asJson && finalEvent) {
        console.log(JSON.stringify(finalEvent, null, 2));
      }
    };

    const prompt = positionals.slice(1).join(" ").trim();
    if (prompt) {
      await runTurn(prompt);
      return;
    }

    // Interactive REPL when no inline prompt is provided
    console.log(`AIDE Chat (session: ${sessionId}). Type /exit to quit, /sessions to list.`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "aide> " });
    rl.prompt();
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) {
        rl.prompt();
        continue;
      }
      if (trimmed === "/exit" || trimmed === "/quit") break;
      if (trimmed === "/clear") {
        sessionId = createSessionId();
        console.log(`Started new session: ${sessionId}`);
        rl.prompt();
        continue;
      }
      if (trimmed === "/sessions") {
        for (const s of listChatSessions(project.rootDir)) {
          console.log(`  ${s.sessionId} (${s.messageCount} msgs) ${s.preview}`);
        }
        rl.prompt();
        continue;
      }
      await runTurn(trimmed);
      rl.prompt();
    }
    rl.close();
    return;
  }

  if (cmd === "harness") {
    const prompt = positionals.slice(1).join(" ");
    if (!prompt) throw new Error('Usage: aide harness "question" [--model <id>]');
    const res = await runHarness(loadAideProject(projectDir), [{ role: "user", content: prompt }], {
      modelId: typeof flags.model === "string" ? flags.model : undefined,
    });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else {
      for (const s of res.steps) if (s.type === "tool") console.log(`  tool ${s.name} ${JSON.stringify(s.input)}`);
      console.log(res.answer || `(stopped: ${res.stoppedBy})`);
    }
    return;
  }

  if (cmd === "gateway") {
    const sub = positionals[1] ?? "config";
    const project = loadAideProject(projectDir);
    if (sub === "init") {
      const cfg = createDefaultGatewayConfig(project);
      const savedPath = saveGatewayConfig(project.rootDir, cfg);
      if (asJson) console.log(JSON.stringify({ savedPath, config: cfg }, null, 2));
      else console.log(`Initialized gateway config at ${savedPath} (${cfg.routes.length} routes).`);
      return;
    }
    if (sub === "config") {
      const cfg = loadGatewayConfig(project);
      if (asJson) console.log(JSON.stringify(cfg, null, 2));
      else {
        console.log(`Gateway routes (${cfg.routes.length}):`);
        for (const r of cfg.routes) {
          console.log(
            `  - ${r.id} (task=${r.taskType ?? "*"}, sensitivity=${r.sensitivity ?? "any"}): ${r.primary} -> [${(r.fallbacks ?? []).join(", ")}]`
          );
        }
        if (cfg.budgets) {
          console.log(
            `Budgets: run=$${cfg.budgets.perRunUsd ?? "-"} day=$${cfg.budgets.perDayUsd ?? "-"} project=$${cfg.budgets.perProjectUsd ?? "-"}`
          );
        }
      }
      return;
    }
    if (sub === "route") {
      const cfg = loadGatewayConfig(project);
      const taskType = typeof flags.task === "string" ? flags.task : "chat";
      const sensitivity = (typeof flags.sensitivity === "string" ? flags.sensitivity : "internal") as GatewaySensitivity;
      const inputChars = typeof flags.chars === "string" ? Number(flags.chars) : 0;
      const resolved = resolveGatewayRoute(project, cfg, { taskType, sensitivity, inputChars });
      if (asJson) console.log(JSON.stringify(resolved, null, 2));
      else {
        console.log(`Matched route: ${resolved.rule.id}`);
        console.log(`Candidates: ${resolved.candidates.map((m) => `${m.id} (${m.provider})`).join(" -> ") || "(none)"}`);
      }
      return;
    }
    if (sub === "usage") {
      const days = typeof flags.days === "string" ? Number(flags.days) : undefined;
      const summary = summarizeGatewayUsage(project.rootDir, days);
      if (asJson) console.log(JSON.stringify(summary, null, 2));
      else {
        console.log(
          `Gateway Usage: ${summary.totalCalls} calls | $${summary.totalCostUsd.toFixed(4)} | cacheHits=${summary.cacheHits} | fallbacks=${summary.fallbackCalls}`
        );
        for (const [modelId, m] of Object.entries(summary.byModel)) {
          console.log(`  model ${modelId}: ${m.calls} calls, $${m.costUsd.toFixed(4)} (${m.promptTokens}in/${m.completionTokens}out)`);
        }
      }
      return;
    }
    if (sub === "cache") {
      if (flags.clear) {
        const removed = clearGatewayCache(project.rootDir);
        if (asJson) console.log(JSON.stringify({ cleared: removed }, null, 2));
        else console.log(`Cleared ${removed} gateway cache entries.`);
      } else {
        const stats = getGatewayCacheStats(project.rootDir);
        if (asJson) console.log(JSON.stringify(stats, null, 2));
        else console.log(`Gateway cache: ${stats.entries} entries (${stats.bytes} bytes).`);
      }
      return;
    }
    throw new Error("Usage: aide gateway <config|init|route|usage|cache>");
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

  if (cmd === "edit") {
    const sub = positionals[1] ?? "list";
    if (sub === "block") {
      const id = positionals[2] ?? "custom_block";
      const description = typeof flags.desc === "string" ? flags.desc : "Custom agent node";
      const language = flags.lang === "typescript" ? "typescript" : "python";
      const kind = typeof flags.kind === "string" ? flags.kind : "tool";
      const snippet = generateCanvasBlockSnippet(language, { id, kind, description });
      if (asJson) console.log(JSON.stringify({ id, kind, language, snippet }, null, 2));
      else console.log(snippet);
      return;
    }
    const project = loadAideProject(projectDir);
    if (sub === "list") {
      const items = listInlineEditChangeSets(project.rootDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Inline edit change sets (${items.length}):`);
        for (const c of items) {
          console.log(`  - ${c.id} [${c.status}] (${c.action}, ${c.files.length} files): ${c.instruction}`);
        }
      }
      return;
    }
    if (sub === "undo") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide edit undo <changeSetId>");
      const res = undoInlineEditChangeSet(project.rootDir, id);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Undid ${id}. Restored: ${res.restoredFiles.join(", ")}`);
      return;
    }
    if (sub === "propose") {
      const filePath = positionals[2];
      const instruction = typeof flags.instruction === "string" ? flags.instruction : positionals.slice(3).join(" ");
      if (!filePath || !instruction) throw new Error('Usage: aide edit propose <file> --instruction "..."');
      const action = (typeof flags.action === "string" ? flags.action : "edit") as InlineEditAction;
      const cs = await proposeInlineEdit(project, {
        action,
        instruction,
        selection: { filePath },
        modelId: typeof flags.model === "string" ? flags.model : undefined,
      });
      if (asJson) console.log(JSON.stringify(cs, null, 2));
      else {
        console.log(`Change set: ${cs.id} (${cs.files.length} file diffs)`);
        console.log(`Destination: ${cs.destination.notice}`);
        if (cs.modelCapabilityWarning) console.log(`Warning: ${cs.modelCapabilityWarning}`);
        if (cs.explanation) console.log(`Explanation: ${cs.explanation}`);
      }
      return;
    }
    if (sub === "apply") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide edit apply <changeSetId>");
      const items = listInlineEditChangeSets(project.rootDir);
      const target = items.find((c) => c.id === id);
      if (!target) throw new Error(`Change set "${id}" not found`);
      const res = applyInlineEditChangeSet(
        project.rootDir,
        id,
        target.files.map((f) => ({ filePath: f.filePath, accepted: true }))
      );
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Applied ${res.appliedFiles.length} files (checkpoint: ${res.checkpointId ?? "none"}).`);
      return;
    }
    throw new Error("Usage: aide edit <list|propose|apply|undo|block>");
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

  if (cmd === "automl") {
    const sub = positionals[1] ?? "run";
    if (sub === "run") {
      const csvFile = positionals[2];
      const targetColumn = typeof flags.target === "string" ? flags.target : "";
      if (!csvFile || !targetColumn) {
        throw new Error("Usage: aide automl run <dataset.csv> --target <col> [--task classification|regression] [--group <col>] [--seed 42] [--export out.py]");
      }
      const absCsv = path.resolve(csvFile);
      const rows = parseAutoMlCsv(fs.readFileSync(absCsv, "utf8"));
      const task = (flags.task === "regression" ? "regression" : "classification") as AutoMlTask;
      const seed = typeof flags.seed === "string" ? Number(flags.seed) : 42;
      const timeBudgetMs = typeof flags.budget === "string" ? Number(flags.budget) : 5000;
      const groupColumn = typeof flags.group === "string" ? flags.group : undefined;
      const result = runAutoMlSearch({ rows, targetColumn, task, seed, timeBudgetMs, groupColumn });

      let exportedPath: string | undefined;
      if (typeof flags.export === "string") {
        const lang = flags.export.endsWith(".ts") ? "typescript" : "python";
        const code = exportWinningPipelineCode(result, lang);
        exportedPath = path.resolve(flags.export);
        fs.mkdirSync(path.dirname(exportedPath), { recursive: true });
        fs.writeFileSync(exportedPath, code, "utf8");
      }
      try {
        saveAutoMlRun(projectDir, result);
      } catch {
        // Optional when invoked outside an AIDE project
      }

      if (asJson) console.log(JSON.stringify({ result, exportedPath }, null, 2));
      else {
        console.log(`AutoML ${result.runId} (${result.task}, seed=${result.seed}, ${result.rowCount} rows):`);
        console.log(`  Winner: ${result.winner.algorithm} (score=${result.winner.primaryScore}, ${result.winner.trainingTimeMs}ms, ${result.winner.modelSizeBytes}B)`);
        console.log(`  Top features: ${result.featureImportance.slice(0, 3).map((f) => `${f.feature}=${(f.importance * 100).toFixed(1)}%`).join(", ")}`);
        if (result.fairness) {
          console.log(`  Fairness (${result.fairness.groupColumn}): DP gap=${result.fairness.demographicParityGap}, EO gap=${result.fairness.equalOpportunityGap}`);
        }
        if (exportedPath) console.log(`  Exported pipeline: ${exportedPath}`);
      }
      return;
    }
    throw new Error("Usage: aide automl run <dataset.csv> --target <col>");
  }

  if (cmd === "expose") {
    const sub = positionals[1] ?? "card";
    const project = loadAideProject(projectDir);
    const agentId = typeof flags.agent === "string" ? flags.agent : project.manifest.agents[0]?.id ?? "default";
    const baseUrl = typeof flags.url === "string" ? flags.url : "http://127.0.0.1:4320";
    if (sub === "card") {
      console.log(JSON.stringify(generateA2aAgentCard(project, baseUrl, agentId), null, 2));
      return;
    }
    if (sub === "openapi") {
      console.log(JSON.stringify(generateAgentOpenApiSpec(project, baseUrl, agentId), null, 2));
      return;
    }
    if (sub === "widget") {
      console.log(generateEmbeddableChatWidget(baseUrl, agentId));
      return;
    }
    if (sub === "serve") {
      const port = typeof flags.port === "string" ? Number(flags.port) : 4320;
      const srv = await startAgentProtocolServer(project, {
        agentId,
        port,
        apiKey: typeof flags["api-key"] === "string" ? flags["api-key"] : undefined,
        rateLimitPerMinute: typeof flags["rate-limit"] === "string" ? Number(flags["rate-limit"]) : 120,
      });
      console.log(`AIDE Agent Protocol Server (${srv.agentId}) running at ${srv.url}`);
      console.log(`  A2A Agent Card: ${srv.cardUrl}`);
      console.log(`  OpenAPI 3.1:    ${srv.openApiUrl}`);
      console.log(`  REST Invoke:    ${srv.url}/v1/invoke`);
      console.log(`  AG-UI Stream:   ${srv.url}/v1/ag-ui/stream`);
      console.log(`  A2A JSON-RPC:   ${srv.url}/a2a`);
      return;
    }
    throw new Error("Usage: aide expose <card|openapi|widget|serve> [--agent <id>] [--port 4320]");
  }

  if (cmd === "explorer") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const reqs = listSavedHttpRequests(projectDir);
      if (asJson) console.log(JSON.stringify(reqs, null, 2));
      else {
        console.log(`Saved API Explorer requests (${reqs.length}):`);
        for (const r of reqs) console.log(`  - ${r.id}: ${r.method} ${r.url}`);
      }
      return;
    }
    if (sub === "run") {
      const id = positionals[2];
      const project = loadAideProject(projectDir);
      const req = listSavedHttpRequests(project.rootDir).find((r) => r.id === id);
      if (!req) throw new Error(`Saved request "${id}" not found in .aide/requests/`);
      const res = await executeHttpRequest(project, req);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`${res.method} ${res.url} -> HTTP ${res.status} (${res.latencyMs}ms)`);
      return;
    }
    if (sub === "tool") {
      const id = positionals[2];
      const req = listSavedHttpRequests(projectDir).find((r) => r.id === id);
      if (!req) throw new Error(`Saved request "${id}" not found in .aide/requests/`);
      const lang = flags.lang === "typescript" ? "typescript" : "python";
      console.log(generateToolFromHttpRequest(req, lang));
      return;
    }
    if (sub === "sql") {
      const sqlFile = positionals[2];
      if (!sqlFile) throw new Error("Usage: aide explorer sql <schema.sql>");
      const schemas = inspectSqlDdlSchemas(fs.readFileSync(path.resolve(sqlFile), "utf8"));
      console.log(JSON.stringify(schemas, null, 2));
      return;
    }
    throw new Error("Usage: aide explorer <list|run|tool|sql>");
  }

  if (cmd === "accounts") {
    const sub = positionals[1] ?? "list";
    if (sub === "providers") {
      if (asJson) console.log(JSON.stringify(SUPPORTED_ACCOUNT_PROVIDERS, null, 2));
      else {
        console.log(`Supported Connected Account Providers (${SUPPORTED_ACCOUNT_PROVIDERS.length}):`);
        for (const p of SUPPORTED_ACCOUNT_PROVIDERS) {
          console.log(`  - ${p.id} (${p.name}) [${p.category}, ${p.authType}]`);
        }
      }
      return;
    }
    if (sub === "list") {
      const items = listConnectedAccounts(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Connected accounts (${items.length}):`);
        for (const a of items) console.log(`  - ${a.id} (${a.provider}, ${a.accountIdentifier}) [${a.status}]`);
      }
      return;
    }
    if (sub === "revoke") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide accounts revoke <accountId>");
      const updated = revokeConnectedAccount(projectDir, id);
      if (asJson) console.log(JSON.stringify(updated, null, 2));
      else console.log(`Revoked account ${updated.id} (${updated.provider}).`);
      return;
    }
    if (sub === "health") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide accounts health <accountId>");
      const res = checkConnectedAccountHealth(projectDir, id);
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    throw new Error("Usage: aide accounts <providers|list|revoke|health>");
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

  if (cmd === "media") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const pipes = listMediaPipelines(projectDir);
      if (asJson) console.log(JSON.stringify(pipes, null, 2));
      else {
        console.log(`AI Media Studio pipelines (${pipes.length}):`);
        for (const p of pipes) console.log(`  - ${p.id}: ${p.name} (${p.nodes.length} nodes)`);
      }
      return;
    }
    if (sub === "run") {
      const id = positionals[2];
      const spec = listMediaPipelines(projectDir).find((p) => p.id === id);
      if (!spec) throw new Error(`Media pipeline "${id}" not found in media/`);
      const res = runMediaPipeline(projectDir, spec, { prompt: typeof flags.prompt === "string" ? flags.prompt : "" });
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    throw new Error("Usage: aide media <list|run>");
  }

  if (cmd === "hub") {
    const sub = positionals[1] ?? "search";
    if (sub === "search") {
      const query = positionals[2] ?? "";
      const category = typeof flags.category === "string" ? (flags.category as HubItemCategory) : undefined;
      const items = searchHubCatalog({ query, category });
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`AIDE Hub catalog (${items.length} matches):`);
        for (const i of items) console.log(`  - ${i.id} [${i.category}] v${i.version}: ${i.name}`);
      }
      return;
    }
    if (sub === "install") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide hub install <itemId>");
      const res = installHubItem(projectDir, id, { overwrite: Boolean(flags.overwrite) });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Installed ${res.item.id}: written=[${res.writtenFiles.join(", ")}] skipped=[${res.skippedFiles.join(", ")}]`);
      return;
    }
    throw new Error("Usage: aide hub <search|install>");
  }

  if (cmd === "a2ui") {
    const sub = positionals[1] ?? "catalog";
    if (sub === "catalog") {
      if (asJson) console.log(JSON.stringify(DEFAULT_A2UI_CATALOG, null, 2));
      else {
        console.log(`AIDE A2UI v1.0 Approved Component Catalog (${DEFAULT_A2UI_CATALOG.length} widgets):`);
        for (const c of DEFAULT_A2UI_CATALOG) {
          console.log(`  - ${c.name}: ${c.description} [props: ${c.allowedProps.join(", ")}]`);
        }
      }
      return;
    }
    if (sub === "validate") {
      const file = positionals[2];
      if (!file) throw new Error("Usage: aide a2ui validate <stream.jsonl>");
      const msgs = parseA2uiJsonl(fs.readFileSync(path.resolve(file), "utf8"));
      const check = validateA2uiMessages(msgs);
      console.log(JSON.stringify(check, null, 2));
      if (!check.valid) process.exitCode = 1;
      return;
    }
    if (sub === "preview") {
      const project = loadAideProject(projectDir);
      const agentId = typeof flags.agent === "string" ? flags.agent : project.manifest.agents[0]?.id;
      const result = await runAgentGraph(project, agentId, { claim_id: "A2UI-1", amount: 500 });
      const msgs = buildAgentResultA2uiStream(result);
      console.log(serializeA2uiJsonl(msgs).trim());
      return;
    }
    throw new Error("Usage: aide a2ui <catalog|validate|preview>");
  }

  if (cmd === "storyboard") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const boards = listStoryboards(projectDir);
      if (asJson) console.log(JSON.stringify(boards, null, 2));
      else {
        console.log(`AI Studio Storyboards (${boards.length}):`);
        for (const b of boards) {
          const dur = b.scenes.reduce((a, s) => a + s.durationSec, 0);
          console.log(`  - ${b.id}: "${b.title}" (${b.scenes.length} scenes, ${dur}s, video=${b.models.videoModel}, audio=${b.models.audioModel})`);
        }
      }
      return;
    }
    if (sub === "create") {
      const id = positionals[2] ?? `sb-${Date.now()}`;
      const title = typeof flags.title === "string" ? flags.title : id;
      const sb = createStoryboard(projectDir, {
        id,
        title,
        logline: typeof flags.logline === "string" ? flags.logline : undefined,
        videoModel: typeof flags.video === "string" ? flags.video : "wan-2.2",
        imageModel: typeof flags.image === "string" ? flags.image : "flux-local",
        audioModel: typeof flags.audio === "string" ? flags.audio : "voxcpm2",
      });
      if (asJson) console.log(JSON.stringify(sb, null, 2));
      else console.log(`Created storyboard "${sb.title}" (${sb.id}) with ${sb.scenes.length} scene(s).`);
      return;
    }
    if (sub === "add-scene") {
      const sbId = positionals[2];
      const title = typeof flags.title === "string" ? flags.title : "New Scene";
      const visualPrompt = typeof flags.prompt === "string" ? flags.prompt : "";
      if (!sbId || !visualPrompt) throw new Error('Usage: aide storyboard add-scene <id> --title "..." --prompt "..."');
      const updated = addSceneToStoryboard(projectDir, sbId, {
        title,
        visualPrompt,
        narrationText: typeof flags.narration === "string" ? flags.narration : "",
        durationSec: typeof flags.duration === "string" ? Number(flags.duration) : 5,
      });
      console.log(asJson ? JSON.stringify(updated, null, 2) : `Added scene "${title}" to ${sbId} (${updated.scenes.length} scenes total).`);
      return;
    }
    if (sub === "export") {
      const sbId = positionals[2];
      if (!sbId) throw new Error("Usage: aide storyboard export <storyboardId>");
      const plan = exportStoryboardRenderPlan(projectDir, sbId);
      console.log(asJson ? JSON.stringify(plan, null, 2) : `Exported render plan (${plan.totalDurationSec}s):\n  ComfyUI: ${plan.comfyWorkflowPath}\n  FFmpeg:  ${plan.ffmpegScriptPath}\n  Shotlist:${plan.shotlistPath}`);
      return;
    }
    if (sub === "plugins") {
      const statuses = await probeMediaToolchain(projectDir);
      if (asJson) console.log(JSON.stringify(statuses, null, 2));
      else {
        console.log(`AI Studio Media Plugins (${statuses.length}):`);
        for (const s of statuses) {
          const state = s.endpointOnline ? "ONLINE" : s.detectedOnSystem ? "DETECTED" : s.installedInProject ? "INSTALLED" : "available";
          console.log(`  - ${s.plugin.id} (${s.plugin.name}) [${state}] — ${s.plugin.description}`);
        }
      }
      return;
    }
    if (sub === "install-plugin") {
      const pluginId = positionals[2];
      if (!pluginId) throw new Error("Usage: aide storyboard install-plugin <comfyui|wan-2.2|voxcpm2|flux-local|ltx-video|whisper-local|ffmpeg>");
      const res = installMediaToolPlugin(projectDir, pluginId, {
        endpoint: typeof flags.endpoint === "string" ? flags.endpoint : undefined,
      });
      console.log(asJson ? JSON.stringify(res, null, 2) : `Installed plugin ${res.plugin.name}. Setup script: ${res.setupScriptPath}`);
      return;
    }
    throw new Error("Usage: aide storyboard <list|create|add-scene|export|plugins|install-plugin>");
  }

  if (cmd === "plugin") {
    const sub = positionals[1] ?? "list";
    if (sub === "add") {
      const spec = positionals[2];
      if (!spec) throw new Error("Usage: aide plugin add <local-path-or-package>");
      const plugins = addPluginToManifest(projectDir, spec);
      if (asJson) console.log(JSON.stringify({ plugins }, null, 2));
      else console.log(`Added plugin "${spec}" to aide.yaml (${plugins.length} declared).`);
      return;
    }
    if (sub === "init") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide plugin init <name> [--template tool|model|connector|ui]");
      const template = (typeof flags.template === "string" ? flags.template : "tool") as PluginTemplateKind;
      const res = scaffoldPlugin(projectDir, {
        id,
        name: typeof flags.name === "string" ? flags.name : id,
        description: typeof flags.desc === "string" ? flags.desc : undefined,
        template,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Scaffolded plugin "${res.manifest.id}" (${template}) in ${res.dir}`);
      return;
    }
    if (sub === "list") {
      const items = discoverPlugins(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Installed AIDE Plugins (${items.length}):`);
        for (const p of items) console.log(`  - ${p.manifest.id} v${p.manifest.version} [${p.scope}]: ${p.manifest.description}`);
      }
      return;
    }
    if (sub === "load") {
      const reg = createDefaultPluginRegistry();
      const loaded = await discoverAndLoadPlugins(projectDir, reg);
      if (asJson) console.log(JSON.stringify(loaded, null, 2));
      else {
        for (const p of loaded) {
          console.log(`  [${p.activated ? "OK" : "ERR"}] ${p.manifest.id}${p.error ? ` — ${p.error}` : ""}`);
        }
      }
      return;
    }
    if (sub === "install") {
      const src = positionals[2];
      if (!src) throw new Error("Usage: aide plugin install <path-to-plugin-dir>");
      const installed = installPluginFromDir(projectDir, src);
      console.log(asJson ? JSON.stringify(installed, null, 2) : `Installed plugin ${installed.manifest.id} into ${installed.dir}`);
      return;
    }
    if (sub === "doctor") {
      const rows = pluginPackStatus(projectDir);
      if (asJson) console.log(JSON.stringify(rows, null, 2));
      else {
        console.log("AIDE plugin pack (enable with environment variables, then restart AIDE):");
        for (const r of rows) {
          const state = r.enabled ? (r.ready ? "ON " : "ON!") : "off";
          console.log(`  [${state}] ${r.name.padEnd(26)} ${r.detail}`);
          if (!r.enabled) console.log(`        enable: ${r.enableWith}`);
          else if (!r.ready) console.log(`        enabled but not ready; tools: ${r.tools.join(", ")}`);
        }
      }
      return;
    }
    throw new Error("Usage: aide plugin <init|list|load|install|doctor>");
  }

  if (cmd === "webhook") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const cfg = loadWebhooksConfig(projectDir);
      if (asJson) console.log(JSON.stringify(cfg, null, 2));
      else {
        console.log(`Outbound webhooks (${cfg.outbound.length}):`);
        for (const w of cfg.outbound) console.log(`  - ${w.id} -> ${w.url} [events: ${w.events.join(", ")}]`);
        console.log(`Inbound webhooks (${cfg.inbound.length}):`);
        for (const w of cfg.inbound) console.log(`  - ${w.id} -> flow=${w.targetFlowId ?? "(none)"} (POST /api/webhooks/in/${w.id})`);
      }
      return;
    }
    if (sub === "add") {
      const id = positionals[2];
      const url = typeof flags.url === "string" ? flags.url : "";
      if (!id || !url) throw new Error("Usage: aide webhook add <id> --url <url> [--events eval.failed,deploy.promoted] [--secret <sec>]");
      const events = typeof flags.events === "string" ? flags.events.split(",").map((s) => s.trim()).filter(Boolean) : ["*"];
      const secret = typeof flags.secret === "string" ? flags.secret : undefined;
      const cfg = registerOutboundWebhook(projectDir, { id, url, events }, secret);
      console.log(asJson ? JSON.stringify(cfg, null, 2) : `Registered outbound webhook "${id}" -> ${url}`);
      return;
    }
    if (sub === "add-inbound") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide webhook add-inbound <id> [--flow <flowId>] [--secret <sec>]");
      const cfg = registerInboundWebhook(
        projectDir,
        { id, targetFlowId: typeof flags.flow === "string" ? flags.flow : undefined },
        typeof flags.secret === "string" ? flags.secret : undefined
      );
      console.log(asJson ? JSON.stringify(cfg, null, 2) : `Registered inbound webhook "${id}" (POST /api/webhooks/in/${id})`);
      return;
    }
    if (sub === "trigger") {
      const event = positionals[2] ?? "eval.failed";
      const project = loadAideProject(projectDir);
      const deliveries = await dispatchOutboundWebhooks(project, event, { triggeredBy: "cli" });
      console.log(JSON.stringify(deliveries, null, 2));
      return;
    }
    if (sub === "deliveries") {
      console.log(JSON.stringify(listWebhookDeliveries(projectDir), null, 2));
      return;
    }
    throw new Error("Usage: aide webhook <list|add|add-inbound|trigger|deliveries>");
  }

  if (cmd === "tunnel") {
    const sub = positionals[1] ?? "list";
    if (sub === "tools") {
      const tools = probeCloudTools();
      if (asJson) console.log(JSON.stringify(tools, null, 2));
      else {
        console.log(`Cloud & Tunnel CLIs (${tools.filter((t) => t.installed).length}/${tools.length} detected):`);
        for (const t of tools) console.log(`  [${t.installed ? "OK" : "--"}] ${t.binary} — ${t.name}`);
      }
      return;
    }
    if (sub === "list") {
      const statuses = await listTunnelStatuses(projectDir);
      if (asJson) console.log(JSON.stringify(statuses, null, 2));
      else {
        console.log(`Cloud Database Tunnels (${statuses.length}):`);
        for (const s of statuses) {
          console.log(
            `  - ${s.spec.id} (${s.spec.cloud}/${s.spec.tunnelType}) [${s.localPortOpen ? "OPEN" : s.running ? "STARTING" : "stopped"}] -> ${s.connectionUri}`
          );
        }
      }
      return;
    }
    if (sub === "add") {
      const id = positionals[2];
      const remoteHost = typeof flags.host === "string" ? flags.host : "";
      if (!id || !remoteHost) {
        throw new Error("Usage: aide tunnel add <id> --type ssh|aws_ssm|gcp_iap|kubectl|cloudflared --host <remoteHost> --port <remotePort> --local-port <localPort> [--cloud aws|gcp|azure|kubernetes|cloudflare] [--db postgres|mysql|mongodb|redis] [--bastion <host>] [--instance <id>]");
      }
      const spec: CloudTunnelSpec = {
        id,
        name: typeof flags.name === "string" ? flags.name : id,
        cloud: (typeof flags.cloud === "string" ? flags.cloud : "aws") as CloudTunnelSpec["cloud"],
        tunnelType: (typeof flags.type === "string" ? flags.type : "ssh") as CloudTunnelSpec["tunnelType"],
        databaseType: (typeof flags.db === "string" ? flags.db : "postgres") as CloudTunnelSpec["databaseType"],
        localPort: typeof flags["local-port"] === "string" ? Number(flags["local-port"]) : 15432,
        remoteHost,
        remotePort: typeof flags.port === "string" ? Number(flags.port) : 5432,
        bastionHost: typeof flags.bastion === "string" ? flags.bastion : undefined,
        bastionUser: typeof flags.user === "string" ? flags.user : undefined,
        targetInstance: typeof flags.instance === "string" ? flags.instance : undefined,
        region: typeof flags.region === "string" ? flags.region : undefined,
        gcpProject: typeof flags["gcp-project"] === "string" ? flags["gcp-project"] : undefined,
        gcpZone: typeof flags["gcp-zone"] === "string" ? flags["gcp-zone"] : undefined,
        namespace: typeof flags.namespace === "string" ? flags.namespace : undefined,
        k8sTarget: typeof flags["k8s-target"] === "string" ? flags["k8s-target"] : undefined,
        databaseName: typeof flags["db-name"] === "string" ? flags["db-name"] : undefined,
      };
      saveCloudTunnel(projectDir, spec);
      const cmdInfo = buildTunnelCommand(spec);
      console.log(asJson ? JSON.stringify({ spec, command: cmdInfo }, null, 2) : `Saved tunnel "${id}" -> ${cmdInfo.preview}`);
      return;
    }
    if (sub === "cmd") {
      const id = positionals[2];
      const spec = listCloudTunnels(projectDir).find((t) => t.id === id);
      if (!spec) throw new Error(`Tunnel "${id}" not found.`);
      console.log(buildTunnelCommand(spec).preview);
      return;
    }
    if (sub === "start") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide tunnel start <tunnelId>");
      console.log(JSON.stringify(startTunnelProcess(projectDir, id), null, 2));
      return;
    }
    if (sub === "stop") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide tunnel stop <tunnelId>");
      console.log(JSON.stringify({ stopped: stopTunnelProcess(id) }, null, 2));
      return;
    }
    if (sub === "remove") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide tunnel remove <tunnelId>");
      console.log(JSON.stringify({ removed: removeCloudTunnel(projectDir, id) }, null, 2));
      return;
    }
    throw new Error("Usage: aide tunnel <tools|list|add|cmd|start|stop|remove>");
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

  if (cmd === "agents-md") {
    const sub = positionals[1] ?? "inspect";
    if (sub === "inspect") {
      const summary = discoverInteropInstructions(projectDir);
      if (asJson) console.log(JSON.stringify(summary, null, 2));
      else {
        console.log(`Interoperable Instruction & Skill Files (${summary.files.length} files, ${summary.skillsCount} skills):`);
        for (const f of summary.files) console.log(`  - [${f.kind}] ${f.relPath} (${f.content.length} chars)`);
      }
      return;
    }
    if (sub === "export") {
      const project = loadAideProject(projectDir);
      const outPath = typeof flags.out === "string" ? flags.out : undefined;
      const res = exportAgentsMd(project, outPath);
      console.log(asJson ? JSON.stringify({ filePath: res.filePath, bytes: res.content.length }, null, 2) : `Exported AGENTS.md -> ${res.filePath}`);
      return;
    }
    throw new Error("Usage: aide agents-md <inspect|export> [--out <path>]");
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

  if (cmd === "edge") {
    const sub = positionals[1] ?? "presets";
    if (sub === "presets") {
      if (asJson) console.log(JSON.stringify(EDGE_TARGET_PRESETS, null, 2));
      else {
        console.log(`Edge & Embedded Target Presets (${EDGE_TARGET_PRESETS.length}):`);
        for (const p of EDGE_TARGET_PRESETS) {
          console.log(`  - ${p.id} [${p.arch} / ${p.runtime}] maxRAM=${p.maxRamMb}MB quant=${p.recommendedQuant}: ${p.name}`);
        }
      }
      return;
    }
    if (sub === "pack") {
      const targetId = positionals[2] as EdgeTargetPresetId | undefined;
      if (!targetId) throw new Error("Usage: aide edge pack <targetId> [--model <name>]");
      const project = loadAideProject(projectDir);
      const res = buildEdgeDeploymentPackage(project, targetId, {
        modelOverride: typeof flags.model === "string" ? flags.model : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(`Edge package built for ${res.targetId} -> ${res.outDir}`);
        console.log(`  RAM estimate: ${res.estimatedRamMb}MB / ${res.maxRamMb}MB (${res.fitsMemoryBudget ? "FITS" : "EXCEEDS BUDGET"})`);
        console.log(`  SHA-256: ${res.bundleSha256}`);
        for (const w of res.warnings) console.log(`  Warning: ${w}`);
      }
      return;
    }
    throw new Error("Usage: aide edge <presets|pack <targetId> [--model <name>]>");
  }

  if (cmd === "support") {
    const sub = positionals[1] ?? "bundle";
    if (sub === "bundle") {
      const project = loadAideProject(projectDir);
      const res = generateDiagnosticsBundle(project, {
        userDescription: typeof flags.desc === "string" ? flags.desc : undefined,
        extraLogs: typeof flags.logs === "string" ? flags.logs : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(`Sanitized diagnostics bundle: ${res.jsonPath}`);
        console.log(`Issue report template:        ${res.issueReportPath}`);
        console.log(`Redactions applied:           ${res.bundle.redactionsApplied} (SHA-256: ${res.bundle.sha256.slice(0, 16)}...)`);
      }
      return;
    }
    throw new Error("Usage: aide support bundle [--desc \"...\"]");
  }

  if (cmd === "serve") {
    const sub = positionals[1];
    if (sub === "jobs") {
      const jobs = listHeadlessJobs(projectDir);
      if (asJson) console.log(JSON.stringify(jobs, null, 2));
      else {
        console.log(`Headless Server Jobs (${jobs.length}):`);
        for (const j of jobs) console.log(`  - ${j.id} [${j.status}] ${j.kind}:${j.targetId} (${j.createdAt})`);
      }
      return;
    }
    const project = loadAideProject(projectDir);
    const port = typeof flags.port === "string" ? Number(flags.port) : 4330;
    const host = typeof flags.host === "string" ? flags.host : "127.0.0.1";
    const apiKey = typeof flags["api-key"] === "string" ? flags["api-key"] : undefined;
    const srv = await startHeadlessServer(project, { host, port, apiKey });
    console.log(`AIDE Production Headless Server listening at ${srv.url}`);
    console.log(`  Health:  ${srv.url}/healthz | ${srv.url}/readyz`);
    console.log(`  Metrics: ${srv.url}/metrics (Prometheus)`);
    console.log(`  Jobs:    POST ${srv.url}/v1/jobs | GET ${srv.url}/v1/jobs`);
    return;
  }

  if (cmd === "local-models") {
    const sub = positionals[1] ?? "status";
    const baseUrl = typeof flags.endpoint === "string" ? flags.endpoint : "http://127.0.0.1:11434";
    if (sub === "status") {
      const hw = inspectLocalHardware();
      const runtimes = await probeLocalRuntimes(baseUrl);
      let models: Awaited<ReturnType<typeof listOllamaModels>> = [];
      if (runtimes.find((r) => r.id === "ollama")?.running) {
        models = await listOllamaModels(baseUrl);
      }
      if (asJson) console.log(JSON.stringify({ hardware: hw, runtimes, models }, null, 2));
      else {
        console.log(`Hardware: ${hw.cpus} CPUs, ${hw.totalRamGb}GB RAM (${hw.freeRamGb}GB free)${hw.gpu ? `, GPU: ${hw.gpu.name} (${hw.gpu.vramMb}MB)` : ""}`);
        for (const r of runtimes) console.log(`  Runtime ${r.name}: installed=${r.installed} running=${r.running}`);
        console.log(`Installed Ollama models (${models.length}):`);
        for (const m of models) console.log(`  - ${m.name} (${m.sizeGb}GB${m.quantization ? ` · ${m.quantization}` : ""})`);
      }
      return;
    }
    if (sub === "recommend") {
      const recs = recommendLocalModels();
      if (asJson) console.log(JSON.stringify(recs, null, 2));
      else {
        for (const r of recs) console.log(`  [${r.fitsHardware ? "FITS" : "TIGHT"}] ${r.id} (${r.role}, >=${r.minRamGb}GB): ${r.pullCommand}`);
      }
      return;
    }
    if (sub === "benchmark") {
      const model = positionals[2];
      if (!model) throw new Error("Usage: aide local-models benchmark <modelName>");
      const res = await benchmarkOllamaModel(model, baseUrl);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Benchmark ${res.model}: ok=${res.ok} latency=${res.latencyMs}ms speed=${res.tokensPerSec} tok/s (${res.evalTokens} tokens)${res.error ? ` err=${res.error}` : ""}`);
      return;
    }
    throw new Error("Usage: aide local-models <status|recommend|benchmark <model>>");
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

  if (cmd === "schedule") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const items = listSchedules(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Scheduled Runs (${items.length}):`);
        for (const s of items) {
          const next = getNextCronRun(s.cron).toISOString();
          console.log(`  - ${s.id} [${s.enabled ? "ON" : "OFF"}] "${s.cron}" -> ${s.kind}:${s.targetId} (next UTC: ${next})`);
        }
      }
      return;
    }
    if (sub === "add") {
      const id = positionals[2];
      const cron = typeof flags.cron === "string" ? flags.cron : "";
      const targetId = typeof flags.target === "string" ? flags.target : "";
      const kind = flags.kind === "flow" ? "flow" : "agent";
      if (!id || !cron || !targetId) throw new Error('Usage: aide schedule add <id> --cron "0 9 * * *" --target <agentOrFlowId> [--kind agent|flow]');
      const saved = saveSchedule(projectDir, {
        id,
        name: typeof flags.name === "string" ? flags.name : id,
        cron,
        kind,
        targetId,
        enabled: true,
      });
      console.log(asJson ? JSON.stringify(saved, null, 2) : `Saved schedule "${saved.id}" (next UTC: ${getNextCronRun(saved.cron).toISOString()})`);
      return;
    }
    if (sub === "remove") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide schedule remove <id>");
      const ok = removeSchedule(projectDir, id);
      console.log(asJson ? JSON.stringify({ removed: ok }) : ok ? `Removed schedule "${id}"` : `Schedule "${id}" not found`);
      return;
    }
    if (sub === "run-now") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide schedule run-now <id>");
      const project = loadAideProject(projectDir);
      const rec = await runScheduleNow(project, id);
      console.log(asJson ? JSON.stringify(rec, null, 2) : `Schedule "${id}" run ${rec.runId}: ok=${rec.ok}${rec.error ? ` err=${rec.error}` : ""}`);
      if (!rec.ok) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide schedule <list|add|remove|run-now>");
  }

  if (cmd === "rag") {
    const sub = positionals[1] ?? "collections";
    if (sub === "providers") {
      if (asJson) console.log(JSON.stringify(SUPPORTED_VECTOR_STORES, null, 2));
      else {
        console.log(`Supported Vector Stores (${SUPPORTED_VECTOR_STORES.length}):`);
        for (const p of SUPPORTED_VECTOR_STORES) console.log(`  - ${p.id}: ${p.name} — ${p.description}`);
      }
      return;
    }
    if (sub === "collections") {
      const cols = listVectorCollections(projectDir);
      if (asJson) console.log(JSON.stringify(cols, null, 2));
      else {
        console.log(`Vector Collections (${cols.length}):`);
        for (const c of cols) console.log(`  - ${c.collection}: ${c.chunks} chunks (${c.embeddingBackend}:${c.embeddingModel}, ${c.dimensions}d)`);
      }
      return;
    }
    if (sub === "ingest") {
      const collection = positionals[2];
      const sourcePath = positionals[3];
      if (!collection || !sourcePath) throw new Error("Usage: aide rag ingest <collection> <fileOrDir> [--model bge-m3]");
      const res = await ingestRagDocuments(projectDir, collection, sourcePath, {
        embeddingModel: typeof flags.model === "string" ? flags.model : "bge-m3",
        chunkSize: typeof flags["chunk-size"] === "string" ? Number(flags["chunk-size"]) : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Ingested ${res.filesProcessed} files (${res.chunksIndexed} chunks, ${res.embeddingBackend}:${res.embeddingModel} ${res.dimensions}d) -> ${res.indexPath}`);
      return;
    }
    if (sub === "query") {
      const collection = positionals[2];
      const q = positionals.slice(3).join(" ");
      if (!collection || !q) throw new Error('Usage: aide rag query <collection> "your search query" [--top-k 5]');
      const hits = await queryRagCollection(projectDir, collection, q, {
        topK: typeof flags["top-k"] === "string" ? Number(flags["top-k"]) : 5,
      });
      if (asJson) console.log(JSON.stringify(hits, null, 2));
      else {
        console.log(`Top ${hits.length} RAG hits in "${collection}":`);
        for (const h of hits) console.log(`  [${h.score.toFixed(3)}] ${h.sourcePath}#${h.chunkIndex}: ${h.text.slice(0, 120).replace(/\n/g, " ")}...`);
      }
      return;
    }
    throw new Error("Usage: aide rag <providers|collections|ingest|query>");
  }

  if (cmd === "debug") {
    const sub = positionals[1] ?? "run";
    if (sub === "list") {
      const sessions = listDebugSessions(projectDir);
      if (asJson) console.log(JSON.stringify(sessions, null, 2));
      else {
        console.log(`Debug Sessions (${sessions.length}):`);
        for (const s of sessions) console.log(`  - ${s.sessionId} [${s.status}] agent=${s.agentId} frames=${s.frames.length} hits=${s.hitBreakpoints.length}`);
      }
      return;
    }
    if (sub === "run") {
      const project = loadAideProject(projectDir);
      const bpNodes = typeof flags.break === "string" ? flags.break.split(",").map((s) => s.trim()).filter(Boolean) : [];
      const trace = await startAgentDebugSession(project, {
        agentId: typeof flags.agent === "string" ? flags.agent : undefined,
        input: typeof flags.input === "string" ? JSON.parse(flags.input) : {},
        breakpoints: bpNodes.map((nodeId) => ({ nodeId, enabled: true })),
      });
      if (asJson) console.log(JSON.stringify(trace, null, 2));
      else {
        console.log(`Debug Session ${trace.sessionId} (${trace.agentId}): ${trace.status} (${trace.frames.length} frames, ${trace.hitBreakpoints.length} breakpoint hits)`);
        for (const f of trace.frames) {
          console.log(`  #${f.stepIndex} ${f.nodeId} [${f.status}] ${f.durationMs}ms${f.hitBreakpoint ? " <BREAKPOINT HIT>" : ""} changed=[${f.changedKeys.join(",")}]`);
        }
      }
      return;
    }
    throw new Error("Usage: aide debug <run|list> [--agent <id>] [--break node1,node2]");
  }

  if (cmd === "registry") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const items = listRegisteredModels(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Registered Models (${items.length}):`);
        for (const m of items) console.log(`  - ${m.name}@${m.version} [${m.stage}] (${m.framework})${m.sha256 ? ` sha256=${m.sha256.slice(0, 12)}` : ""}`);
      }
      return;
    }
    if (sub === "register") {
      const name = positionals[2];
      const version = positionals[3];
      const framework = (typeof flags.framework === "string" ? flags.framework : "ollama") as RegisteredModelVersion["framework"];
      if (!name || !version) throw new Error("Usage: aide registry register <name> <version> [--framework ollama|onnx|pytorch|sklearn|vllm|gguf] [--artifact <path>]");
      const entry = registerModelVersion(projectDir, {
        name,
        version,
        framework,
        artifactPath: typeof flags.artifact === "string" ? flags.artifact : undefined,
      });
      console.log(asJson ? JSON.stringify(entry, null, 2) : `Registered ${entry.name}@${entry.version} [${entry.stage}]`);
      return;
    }
    if (sub === "promote") {
      const name = positionals[2];
      const version = positionals[3];
      const stage = (typeof flags.stage === "string" ? flags.stage : "staging") as ModelRegistryStage;
      const approver = typeof flags.approver === "string" ? flags.approver : "cli-user";
      if (!name || !version) throw new Error("Usage: aide registry promote <name> <version> --stage staging|production --approver <name>");
      const updated = promoteModelVersion(projectDir, name, version, stage, approver);
      console.log(asJson ? JSON.stringify(updated, null, 2) : `Promoted ${updated.name}@${updated.version} -> ${updated.stage} (by ${updated.promotedBy})`);
      return;
    }
    if (sub === "compare") {
      const name = positionals[2];
      const base = positionals[3];
      const cand = positionals[4];
      if (!name || !base || !cand) throw new Error("Usage: aide registry compare <name> <baseVersion> <candVersion>");
      const cmp = compareModelVersions(projectDir, name, base, cand);
      console.log(JSON.stringify(cmp, null, 2));
      return;
    }
    if (sub === "serve-config") {
      const name = positionals[2];
      const version = positionals[3];
      const found = listRegisteredModels(projectDir).find((m) => m.name === name && m.version === version);
      if (!found) throw new Error(`Model "${name}@${version}" not found.`);
      const cfg = generateServingManifest(found);
      console.log(asJson ? JSON.stringify(cfg, null, 2) : cfg.content);
      return;
    }
    throw new Error("Usage: aide registry <list|register|promote|compare|serve-config>");
  }

  if (cmd === "finetune") {
    const sub = positionals[1] ?? "scaffold";
    if (sub === "scaffold") {
      const baseModel = typeof flags.model === "string" ? flags.model : positionals[2];
      const datasetPath = typeof flags.dataset === "string" ? flags.dataset : positionals[3];
      if (!baseModel || !datasetPath) {
        throw new Error("Usage: aide finetune scaffold --model <baseModel> --dataset <sft.jsonl> [--method qlora|lora]");
      }
      const res = scaffoldFineTuneJob(projectDir, {
        jobId: typeof flags.id === "string" ? flags.id : undefined,
        baseModel,
        datasetPath,
        method: (typeof flags.method === "string" ? flags.method : "qlora") as FineTuneMethod,
        epochs: typeof flags.epochs === "string" ? Number(flags.epochs) : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(`Fine-tuning job scaffolded (${res.jobId}, ${res.method.toUpperCase()}) -> ${res.outDir}`);
        console.log(`  Dataset audit: ${res.audit.validRows}/${res.audit.totalRows} valid rows, PII flagged=${res.audit.piiFlaggedRows}, ready=${res.audit.readyForTraining}`);
        console.log(`  Estimated VRAM: ${res.estimatedVramGb}GB (fits local GPU: ${res.fitsLocalGpu})`);
        console.log(`  Scripts: ${res.files.trainScriptPath}, ${res.files.axolotlConfigPath}, ${res.files.modelfilePath}`);
      }
      return;
    }
    throw new Error("Usage: aide finetune scaffold --model <baseModel> --dataset <sft.jsonl>");
  }

  if (cmd === "kb") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const arts = listKnowledgeArticles(projectDir);
      if (asJson) console.log(JSON.stringify(arts, null, 2));
      else {
        console.log(`Local Knowledge Base (${arts.length} articles):`);
        for (const a of arts) console.log(`  - ${a.id}: ${a.title} [${a.tags.join(", ")}]`);
      }
      return;
    }
    if (sub === "add") {
      const id = positionals[2];
      const title = typeof flags.title === "string" ? flags.title : id;
      const body = typeof flags.body === "string" ? flags.body : "";
      const tags = typeof flags.tags === "string" ? flags.tags.split(",").map((s) => s.trim()).filter(Boolean) : [];
      if (!id || !body) throw new Error('Usage: aide kb add <id> --title "..." --body "..." [--tags a,b]');
      const saved = saveKnowledgeArticle(projectDir, { id, title, tags, body });
      console.log(asJson ? JSON.stringify(saved, null, 2) : `Saved KB article "${saved.id}" -> ${saved.filePath}`);
      return;
    }
    if (sub === "search") {
      const q = positionals.slice(2).join(" ");
      const hits = searchKnowledgeArticles(projectDir, q, { tag: typeof flags.tag === "string" ? flags.tag : undefined });
      if (asJson) console.log(JSON.stringify(hits, null, 2));
      else {
        console.log(`KB search hits (${hits.length}):`);
        for (const h of hits) console.log(`  - ${h.id}: ${h.title}`);
      }
      return;
    }
    if (sub === "sync-rag") {
      const collection = typeof flags.collection === "string" ? flags.collection : "knowledge-base";
      const res = await syncKnowledgeBaseToRag(projectDir, collection, {
        embeddingModel: typeof flags.model === "string" ? flags.model : "bge-m3",
      });
      console.log(asJson ? JSON.stringify(res, null, 2) : `Synced KB (${res.filesProcessed} articles, ${res.chunksIndexed} chunks) -> collection "${res.collection}"`);
      return;
    }
    throw new Error("Usage: aide kb <list|add|search|sync-rag>");
  }

  if (cmd === "learn") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const progress = listPlaybookProgress(projectDir);
      if (asJson) console.log(JSON.stringify({ playbooks: BUILTIN_FDE_PLAYBOOKS, progress }, null, 2));
      else {
        console.log(`Interactive FDE Playbooks (${BUILTIN_FDE_PLAYBOOKS.length}):`);
        for (const p of progress) {
          console.log(`  - ${p.playbookId} [${p.completionPct}% (${p.completedStepIds.length}/${p.totalSteps})]: ${p.title}`);
        }
      }
      return;
    }
    if (sub === "complete") {
      const pbId = positionals[2];
      const stepId = positionals[3];
      if (!pbId || !stepId) throw new Error("Usage: aide learn complete <playbookId> <stepId>");
      const p = markPlaybookStepComplete(projectDir, pbId, stepId);
      console.log(asJson ? JSON.stringify(p, null, 2) : `Playbook ${p.playbookId}: ${p.completionPct}% (${p.completedStepIds.length}/${p.totalSteps})`);
      return;
    }
    throw new Error("Usage: aide learn <list|complete <playbookId> <stepId>>");
  }

  if (cmd === "prompts") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const items = listPromptVersions(projectDir);
      console.log(asJson ? JSON.stringify(items, null, 2) : items.map((p) => `  - ${p.id}@${p.version} vars=[${p.variables.join(",")}]`).join("\n") || "No prompts registered.");
      return;
    }
    if (sub === "save") {
      const id = positionals[2];
      const version = positionals[3];
      const template = typeof flags.template === "string" ? flags.template : "";
      if (!id || !version || !template) throw new Error('Usage: aide prompts save <id> <version> --template "..."');
      const saved = savePromptVersion(projectDir, { id, version, template });
      console.log(asJson ? JSON.stringify(saved, null, 2) : `Saved prompt ${saved.id}@${saved.version} (${saved.sha256.slice(0, 12)})`);
      return;
    }
    if (sub === "diff") {
      const [id, v1, v2] = [positionals[2], positionals[3], positionals[4]];
      if (!id || !v1 || !v2) throw new Error("Usage: aide prompts diff <id> <fromVersion> <toVersion>");
      console.log(JSON.stringify(diffPromptVersions(projectDir, id, v1, v2), null, 2));
      return;
    }
    throw new Error("Usage: aide prompts <list|save|diff>");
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

  if (cmd === "memory") {
    const sub = positionals[1] ?? "list";
    const agentId = typeof flags.agent === "string" ? flags.agent : "default";
    if (sub === "list") {
      const items = listAgentMemories(projectDir, agentId);
      console.log(asJson ? JSON.stringify(items, null, 2) : `Memories for ${agentId} (${items.length}):\n` + items.map((m) => `  - [${m.kind}] ${m.content}`).join("\n"));
      return;
    }
    if (sub === "remember") {
      const content = positionals.slice(2).join(" ");
      if (!content) throw new Error('Usage: aide memory remember "fact" [--agent <id>]');
      const entry = rememberAgentFact(projectDir, agentId, { content });
      console.log(asJson ? JSON.stringify(entry, null, 2) : `Remembered ${entry.id}`);
      return;
    }
    if (sub === "recall") {
      const q = positionals.slice(2).join(" ");
      const hits = recallAgentMemories(projectDir, agentId, q);
      console.log(asJson ? JSON.stringify(hits, null, 2) : hits.map((h) => `  [${h.score}] ${h.content}`).join("\n"));
      return;
    }
    if (sub === "clear") {
      const cleared = clearAgentMemories(projectDir, agentId);
      console.log(asJson ? JSON.stringify({ cleared }) : cleared ? `Cleared memories for ${agentId}` : "No memories found");
      return;
    }
    throw new Error("Usage: aide memory <list|remember|recall|clear> [--agent <id>]");
  }

  if (cmd === "cost") {
    const sub = positionals[1] ?? "summary";
    if (sub === "summary") {
      const sum = summarizeCostLedger(projectDir);
      console.log(asJson ? JSON.stringify(sum, null, 2) : `Cost Ledger: ${sum.totalCalls} calls, ${sum.totalInputTokens + sum.totalOutputTokens} tokens, $${sum.totalCostUsd}`);
      return;
    }
    if (sub === "record") {
      const entry = recordCostEntry(projectDir, {
        agentId: typeof flags.agent === "string" ? flags.agent : "default",
        model: typeof flags.model === "string" ? flags.model : "local",
        inputTokens: Number(flags.in ?? 0),
        outputTokens: Number(flags.out ?? 0),
        costUsd: Number(flags.usd ?? 0),
      });
      console.log(JSON.stringify(entry, null, 2));
      return;
    }
    if (sub === "export-csv") {
      console.log(exportCostLedgerCsv(projectDir));
      return;
    }
    throw new Error("Usage: aide cost <summary|record|export-csv>");
  }

  if (cmd === "profile") {
    const project = loadAideProject(projectDir);
    const report = await profileAgentExecution(project, {
      agentId: typeof flags.agent === "string" ? flags.agent : undefined,
      input: typeof flags.input === "string" ? JSON.parse(flags.input) : {},
    });
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Agent Profile (${report.agentId}): total=${report.totalDurationMs}ms bottleneck=${report.bottleneckNodeId ?? "none"}`);
      for (const n of report.nodes) console.log(`  - ${n.nodeId}: ${n.durationMs}ms (${n.sharePct}%)`);
    }
    return;
  }

  if (cmd === "changelog") {
    const res = generateGitReleaseNotes(projectDir, {
      since: typeof flags.since === "string" ? flags.since : undefined,
      maxCount: typeof flags.max === "string" ? Number(flags.max) : 30,
    });
    console.log(asJson ? JSON.stringify(res, null, 2) : res.markdown);
    return;
  }

  if (cmd === "preflight") {
    const report = await runEnvironmentPreflight();
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Environment Preflight Score: ${report.readyScorePct}%`);
      for (const c of report.checks) console.log(`  [${c.ok ? "OK" : "MISSING"}] ${c.label}: ${c.detail}`);
    }
    return;
  }

  if (cmd === "diagram") {
    const project = loadAideProject(projectDir);
    const res = generateProjectArchitectureDiagram(project, typeof flags.out === "string" ? flags.out : undefined);
    console.log(asJson ? JSON.stringify(res, null, 2) : `Generated Mermaid architecture diagram (${res.nodeCount} nodes) -> ${res.outPath}`);
    return;
  }

  if (cmd === "backup") {
    const sub = positionals[1] ?? "create";
    if (sub === "create") {
      const res = createWorkspaceBackup(projectDir);
      console.log(asJson ? JSON.stringify({ backupPath: res.backupPath, fileCount: res.snapshot.fileCount, sha256: res.snapshot.manifestSha256 }, null, 2) : `Backup created (${res.snapshot.fileCount} files, SHA-256 ${res.snapshot.manifestSha256.slice(0, 12)}) -> ${res.backupPath}`);
      return;
    }
    if (sub === "verify") {
      const file = positionals[2];
      if (!file) throw new Error("Usage: aide backup verify <backup.json>");
      const v = verifyWorkspaceBackup(file);
      console.log(JSON.stringify(v, null, 2));
      if (!v.valid) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide backup <create|verify <backup.json>>");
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
    if (!base || !cand) {
      throw new Error("Usage: aide eval-diff <baselineTrace.json> <candidateTrace.json> [--allow-missing]");
    }
    const failOnMissing =
      flags["allow-missing"] === true || flags["fail-on-missing"] === "false" ? false : true;
    const diff = diffEvalTraceFiles(base, cand, { failOnMissing });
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

  if (cmd === "env") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listEnvironmentProfiles(projectDir), null, 2));
      return;
    }
    if (sub === "resolve") {
      const name = positionals[2] ?? "dev";
      console.log(JSON.stringify(resolveEnvironmentProfile(projectDir, name), null, 2));
      return;
    }
    if (sub === "set") {
      const name = positionals[2];
      if (!name) throw new Error("Usage: aide env set <dev|staging|prod> [--network closed]");
      const saved = saveEnvironmentProfile(projectDir, {
        name,
        networkMode: (typeof flags.network === "string" ? flags.network : "closed") as "airgap" | "closed" | "allowlist" | "open",
        defaultModel: typeof flags.model === "string" ? flags.model : undefined,
        variables: {},
      });
      console.log(JSON.stringify(saved, null, 2));
      return;
    }
    throw new Error("Usage: aide env <list|set|resolve>");
  }

  if (cmd === "webhook-sign") {
    const payload = positionals[1] ?? "{}";
    const secret = typeof flags.secret === "string" ? flags.secret : "dev-secret";
    console.log(JSON.stringify(createSignedWebhookPayload(payload, secret), null, 2));
    return;
  }

  if (cmd === "health") {
    const project = loadAideProject(projectDir);
    const metrics = analyzeProjectHealth(project);
    if (asJson) console.log(JSON.stringify(metrics, null, 2));
    else {
      console.log(`Project Health (${metrics.projectName}): ${metrics.healthScore}/100`);
      console.log(`  Agents: ${metrics.agentCount} | Nodes: ${metrics.totalNodes} | Edges: ${metrics.totalEdges} | Evals: ${metrics.evalSuiteCount} | Policies: ${metrics.policyCount}`);
      for (const f of metrics.findings) console.log(`  - Finding: ${f}`);
    }
    return;
  }

  if (cmd === "openapi-tools") {
    const specFile = positionals[1];
    if (!specFile) throw new Error("Usage: aide openapi-tools <openapi.json|yaml>");
    const bundle = generateToolsFromOpenApiFile(specFile);
    console.log(asJson ? JSON.stringify(bundle, null, 2) : bundle.aideYamlToolsSnippet);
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

  if (cmd === "infra") {
    const sub = positionals[1] ?? "compose";
    const project = loadAideProject(projectDir);
    if (sub === "compose") {
      console.log(generateDockerCompose(project, { includeOllama: Boolean(flags.ollama), includePgvector: Boolean(flags.pgvector) }));
      return;
    }
    if (sub === "k8s") {
      console.log(generateKubernetesManifests(project, { replicas: flags.replicas ? Number(flags.replicas) : 2 }));
      return;
    }
    if (sub === "ci") {
      console.log(generateAideCiWorkflow(project.manifest.name, Boolean(flags.regulated)));
      return;
    }
    throw new Error("Usage: aide infra <compose|k8s|ci> [--ollama] [--pgvector] [--regulated]");
  }

  if (cmd === "cron-explain") {
    const expr = positionals.slice(1).join(" ");
    if (!expr) throw new Error('Usage: aide cron-explain "0 9 * * 1-5"');
    console.log(JSON.stringify(explainCronExpression(expr, 3), null, 2));
    return;
  }

  if (cmd === "port-find") {
    const start = positionals[1] ? Number(positionals[1]) : 4310;
    const port = await findAvailablePort(start);
    console.log(asJson ? JSON.stringify({ port }) : String(port));
    return;
  }

  if (cmd === "jsonl-check") {
    const file = positionals[1];
    if (!file) throw new Error("Usage: aide jsonl-check <dataset.jsonl> [--require id,input]");
    const required = typeof flags.require === "string" ? flags.require.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const rep = validateJsonlDataset(fs.readFileSync(file, "utf8"), required);
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "prompt-lint") {
    const file = positionals[1];
    if (!file) throw new Error("Usage: aide prompt-lint <template.txt> [--vars a,b] [--max-chars 4000]");
    const vars = typeof flags.vars === "string" ? flags.vars.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    const res = lintPromptTemplate(fs.readFileSync(file, "utf8"), {
      providedVariables: vars,
      maxChars: flags["max-chars"] ? Number(flags["max-chars"]) : undefined,
    });
    console.log(JSON.stringify(res, null, 2));
    if (!res.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "nlp") {
    const sub = positionals[1] ?? "entities";
    const text = positionals.slice(2).join(" ");
    if (!text) throw new Error('Usage: aide nlp <entities|language> "text"');
    console.log(JSON.stringify(sub === "language" ? detectTextLanguage(text) : extractEntities(text), null, 2));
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

  if (cmd === "csv-profile") {
    const file = positionals[1];
    if (!file) throw new Error("Usage: aide csv-profile <data.csv>");
    const rows = parseCsvRecords(fs.readFileSync(file, "utf8"));
    const profiles = profileColumns(rows);
    if (asJson) console.log(JSON.stringify({ rows: rows.length, columns: profiles }, null, 2));
    else {
      console.log(`CSV profile: ${rows.length} rows, ${profiles.length} columns`);
      for (const p of profiles) {
        console.log(`  - ${p.column} [${p.inferredType}] nulls=${p.nullCount} unique=${p.uniqueCount}${p.mean !== undefined ? ` min=${p.min} max=${p.max} mean=${p.mean}` : ""}`);
      }
    }
    return;
  }

  if (cmd === "git-insights") {
    const sub = positionals[1] ?? "hotspots";
    if (sub === "hotspots") {
      console.log(JSON.stringify(computeGitHotspots(projectDir, { top: flags.top ? Number(flags.top) : 10 }), null, 2));
      return;
    }
    if (sub === "contributors") {
      console.log(JSON.stringify(computeContributorStats(projectDir), null, 2));
      return;
    }
    if (sub === "stale-branches") {
      console.log(JSON.stringify(listStaleBranches(projectDir, flags.days ? Number(flags.days) : 30), null, 2));
      return;
    }
    throw new Error("Usage: aide git-insights <hotspots|contributors|stale-branches>");
  }

  if (cmd === "commit-lint") {
    const msg = positionals.slice(1).join(" ");
    if (!msg) throw new Error('Usage: aide commit-lint "feat(core): add thing"');
    const res = lintConventionalCommit(msg);
    console.log(JSON.stringify(res, null, 2));
    if (!res.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "semver-suggest") {
    const pkgPath = path.join(projectDir, "package.json");
    const current = typeof flags.current === "string"
      ? flags.current
      : fs.existsSync(pkgPath) ? String(JSON.parse(fs.readFileSync(pkgPath, "utf8")).version ?? "0.0.0") : "0.0.0";
    const rec = recommendSemverFromGit(projectDir, current, typeof flags.since === "string" ? flags.since : undefined);
    console.log(JSON.stringify({ ...rec, note: "Advisory only — AIDE never edits package.json versions automatically." }, null, 2));
    return;
  }

  if (cmd === "env-example") {
    const res = generateEnvExample(projectDir);
    console.log(asJson ? JSON.stringify(res, null, 2) : res.content);
    return;
  }

  if (cmd === "tree-stats") {
    console.log(JSON.stringify(analyzeProjectTree(projectDir), null, 2));
    return;
  }

  if (cmd === "convert") {
    const file = positionals[1];
    const to = (typeof flags.to === "string" ? flags.to : "json") as "json" | "yaml";
    if (!file) throw new Error("Usage: aide convert <file.yaml|json> --to json|yaml");
    console.log(convertStructuredConfig(fs.readFileSync(file, "utf8"), to));
    return;
  }

  if (cmd === "ops-snapshot") {
    const project = loadAideProject(projectDir);
    console.log(JSON.stringify(await getStudioOpsSnapshot(project), null, 2));
    return;
  }

  if (cmd === "price") {
    const model = positionals[1] ?? "gpt-4o-mini";
    const inTok = Number(flags.in ?? 10000);
    const outTok = Number(flags.out ?? 2000);
    console.log(JSON.stringify(estimateModelCost(model, inTok, outTok), null, 2));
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

  if (cmd === "slm") {
    const sub = positionals[1] ?? "status";
    if (sub === "catalog") {
      console.log(JSON.stringify(PORTABLE_SLM_CATALOG, null, 2));
      return;
    }
    if (sub === "status") {
      console.log(JSON.stringify(await inspectPortableSlmStatus(), null, 2));
      return;
    }
    if (sub === "chat") {
      const prompt = positionals.slice(2).join(" ");
      if (!prompt) throw new Error('Usage: aide slm chat "<prompt>" [--model qwen2.5-coder:0.5b]');
      const res = await runPortableSlmChat(prompt, {
        model: typeof flags.model === "string" ? flags.model : undefined,
      });
      console.log(asJson ? JSON.stringify(res, null, 2) : `[${res.model} · ${res.latencyMs}ms]\n${res.content}`);
      return;
    }
    throw new Error("Usage: aide slm <catalog|status|chat>");
  }

  if (cmd === "mock-plugin") {
    const sub = positionals[1] ?? "respond";
    if (sub === "respond") {
      const prompt = positionals.slice(2).join(" ");
      if (!prompt) throw new Error('Usage: aide mock-plugin respond "<prompt>" [--rule "pattern=>reply"]');
      const ruleRaw = typeof flags.rule === "string" ? flags.rule : "";
      const rules = ruleRaw.includes("=>")
        ? [{ id: "cli-rule", match: ruleRaw.split("=>")[0].trim(), response: ruleRaw.split("=>").slice(1).join("=>").trim() }]
        : [];
      console.log(JSON.stringify(evaluateTestMockPrompt(prompt, rules), null, 2));
      return;
    }
    if (sub === "record") {
      const cassette = positionals[2] ?? "default";
      const prompt = typeof flags.prompt === "string" ? flags.prompt : "";
      const response = typeof flags.response === "string" ? flags.response : "";
      if (!prompt || !response) throw new Error('Usage: aide mock-plugin record <name> --prompt "..." --response "..."');
      console.log(JSON.stringify(saveMockCassetteEntry(projectDir, cassette, prompt, response), null, 2));
      return;
    }
    if (sub === "replay") {
      const cassette = positionals[2] ?? "default";
      const prompt = positionals.slice(3).join(" ");
      console.log(JSON.stringify(replayMockCassette(projectDir, cassette, prompt), null, 2));
      return;
    }
    throw new Error("Usage: aide mock-plugin <respond|record|replay>");
  }

  if (cmd === "mission") {
    const sub = positionals[1] ?? "drivers";
    if (sub === "drivers") {
      console.log(JSON.stringify(await probeExternalAgentDrivers(), null, 2));
      return;
    }
    if (sub === "list") {
      console.log(JSON.stringify(listMissions(projectDir), null, 2));
      return;
    }
    if (sub === "run") {
      const driver = (typeof flags.driver === "string" ? flags.driver : "aide-slm") as ExternalAgentDriverId;
      const prompt = positionals.slice(2).join(" ");
      if (!prompt) throw new Error('Usage: aide mission run "<prompt>" [--driver aide-slm|claude|codex|gemini]');
      const rec = await runAgentMission(projectDir, { driver, prompt });
      console.log(JSON.stringify(rec, null, 2));
      if (rec.status === "failed") process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide mission <drivers|list|run>");
  }

  if (cmd === "distill") {
    const sub = positionals[1] ?? "stats";
    if (sub === "stats") {
      console.log(JSON.stringify(getDistillationStats(projectDir), null, 2));
      return;
    }
    if (sub === "capture") {
      const instruction = typeof flags.instruction === "string" ? flags.instruction : "";
      const output = typeof flags.output === "string" ? flags.output : "";
      const sourceDriver = typeof flags.driver === "string" ? flags.driver : "claude";
      if (!instruction || !output) throw new Error('Usage: aide distill capture --instruction "..." --output "..." [--driver claude]');
      console.log(JSON.stringify(captureDistillationExample(projectDir, { instruction, output, sourceDriver }), null, 2));
      return;
    }
    throw new Error("Usage: aide distill <stats|capture>");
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

  if (cmd === "dvr") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listDvrSessions(projectDir), null, 2));
      return;
    }
    if (sub === "scrub" && positionals[2]) {
      const at = typeof flags.at === "string" ? Number(flags.at) : undefined;
      console.log(JSON.stringify(scrubDvrSession(projectDir, positionals[2], at), null, 2));
      return;
    }
    if (sub === "export" && positionals[2]) {
      console.log(exportDvrMarkdown(projectDir, positionals[2]));
      return;
    }
    throw new Error("Usage: aide dvr <list | scrub <sessionId> [--at <frame>] | export <sessionId>>");
  }

  if (cmd === "a2ui") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listA2UISurfaces(projectDir), null, 2));
      return;
    }
    if (sub === "validate" && positionals[2]) {
      const raw = JSON.parse(fs.readFileSync(path.resolve(positionals[2]), "utf8"));
      const res = validateA2UISurface(raw);
      console.log(JSON.stringify(res, null, 2));
      if (!res.valid) process.exitCode = 1;
      return;
    }
    if (sub === "extract" && positionals[2]) {
      const text = fs.readFileSync(path.resolve(positionals[2]), "utf8");
      const res = extractA2UIFromText(text);
      const saved = flags.save ? res.surfaces.map((s) => saveA2UISurface(projectDir, s)) : res.surfaces;
      console.log(JSON.stringify({ surfaces: saved, errors: res.errors }, null, 2));
      return;
    }
    throw new Error("Usage: aide a2ui <list | validate <surface.json> | extract <transcript.md> [--save]>");
  }

  if (cmd === "arena") {
    const sub = positionals[1] ?? "leaderboard";
    if (sub === "leaderboard") {
      console.log(JSON.stringify(getArenaLeaderboard(projectDir), null, 2));
      return;
    }
    if (sub === "run") {
      const prompt = positionals.slice(2).join(" ").trim();
      const models = typeof flags.models === "string" ? flags.models.split(",").map((s) => s.trim()).filter(Boolean) : ["aide-slm:latest"];
      if (!prompt) throw new Error('Usage: aide arena run "<prompt>" [--models aide-slm:latest,qwen2.5-coder:7b]');
      console.log(JSON.stringify(await runModelArena(projectDir, { prompt, models }), null, 2));
      return;
    }
    throw new Error("Usage: aide arena <leaderboard | run \"<prompt>\" [--models m1,m2]>");
  }

  if (cmd === "route") {
    const prompt = positionals.slice(1).join(" ").trim();
    if (!prompt) throw new Error('Usage: aide route "<prompt>" [--local] [--complexity trivial|standard|deep]');
    console.log(
      JSON.stringify(
        routeModelRequest({
          prompt,
          requireLocal: Boolean(flags.local),
          complexity: flags.complexity as "trivial" | "standard" | "deep" | undefined,
        }),
        null,
        2
      )
    );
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

  if (cmd === "voice") {
    const text = positionals.slice(1).join(" ").trim();
    if (!text) throw new Error('Usage: aide voice "<natural language command>"');
    console.log(JSON.stringify(parseVoiceCommand(text), null, 2));
    return;
  }

  if (cmd === "vram") {
    const paramsBillions = Number(positionals[1] ?? 7);
    const quant = (typeof flags.quant === "string" ? flags.quant : "Q4_K_M") as "FP16" | "Q8_0" | "Q4_K_M" | "Q4_0";
    const gpuVramGb = typeof flags.gpu === "string" ? Number(flags.gpu) : 10;
    const contextLength = typeof flags.ctx === "string" ? Number(flags.ctx) : 8192;
    console.log(JSON.stringify(estimateModelVram({ paramsBillions, quantization: quant, gpuVramGb, contextLength }), null, 2));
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

  if (cmd === "events-inspect") {
    const query = typeof flags.query === "string" ? flags.query : "";
    console.log(JSON.stringify(inspectLiveEvents(projectDir, { query }), null, 2));
    return;
  }

  if (cmd === "bundle") {
    const sub = positionals[1];
    if (sub === "export" && positionals[2]) {
      console.log(JSON.stringify(exportAirgapBundle(projectDir, positionals[2]), null, 2));
      return;
    }
    if (sub === "import" && positionals[2]) {
      const res = importAirgapBundle(positionals[2], projectDir);
      console.log(JSON.stringify(res, null, 2));
      if (!res.verified) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide bundle <export <out.json> | import <bundle.json>> [--project <dir>]");
  }

  if (cmd === "federate") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listFederatedRepos(projectDir), null, 2));
      return;
    }
    if (sub === "add" && positionals[2]) {
      console.log(JSON.stringify(registerFederatedRepo(projectDir, positionals[2], typeof flags.name === "string" ? flags.name : undefined), null, 2));
      return;
    }
    if (sub === "search") {
      const q = positionals.slice(2).join(" ").trim();
      console.log(JSON.stringify(searchFederatedWorkspaces(projectDir, q), null, 2));
      return;
    }
    throw new Error('Usage: aide federate <list | add <repoDir> | search "<query>">');
  }

  if (cmd === "watchdog") {
    const rep = runRegressionWatchdog(projectDir);
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.healthy) process.exitCode = 1;
    return;
  }

  if (cmd === "catalog") {
    console.log(JSON.stringify(PROJECT_TYPE_CATALOG, null, 2));
    return;
  }

  if (cmd === "onboarding") {
    console.log(JSON.stringify(evaluateOnboardingReadiness(projectDir), null, 2));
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

  if (cmd === "deploy-cf") {
    console.log(JSON.stringify(generateCloudflareWorkerTarget(projectDir), null, 2));
    return;
  }

  if (cmd === "discover") {
    console.log(JSON.stringify(scanClientSystemDiscovery(projectDir), null, 2));
    return;
  }

  if (cmd === "mcp-server-manifest") {
    console.log(JSON.stringify(buildAideMcpServerManifest(), null, 2));
    return;
  }

  if (cmd === "idea") {
    const idea = positionals.slice(1).join(" ").trim();
    const targetDir = typeof flags.out === "string" ? path.resolve(flags.out) : path.resolve(projectDir);
    if (!idea) throw new Error('Usage: aide idea "<project idea>" --out <targetDir>');
    console.log(JSON.stringify(scaffoldProjectFromIdea({ idea, targetDir }), null, 2));
    return;
  }

  if (cmd === "ayllu") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listAylluDiscussions(projectDir), null, 2));
      return;
    }
    if (sub === "discuss") {
      const topic = positionals.slice(2).join(" ").trim();
      console.log(JSON.stringify(startAylluDiscussion(projectDir, { topic }), null, 2));
      return;
    }
    if (sub === "remember" && positionals[2]) {
      console.log(JSON.stringify(rememberAylluFact(projectDir, { key: positionals[2], value: positionals.slice(3).join(" ") }), null, 2));
      return;
    }
    if (sub === "recall") {
      console.log(JSON.stringify(recallAylluFacts(projectDir, positionals.slice(2).join(" ")), null, 2));
      return;
    }
    if (sub === "ops") {
      console.log(JSON.stringify(getAylluOpsSnapshot(projectDir), null, 2));
      return;
    }
    if (sub === "claim" && positionals[2]) {
      const owner = typeof flags.owner === "string" ? flags.owner : "operator";
      const sessionId = typeof flags.session === "string" ? flags.session : `cli_${Date.now()}`;
      console.log(JSON.stringify(claimTicketLease(projectDir, { ticketId: positionals[2], owner, sessionId }), null, 2));
      return;
    }
    if (sub === "handoff" && positionals[2]) {
      console.log(
        JSON.stringify(
          handoffTicketLease(projectDir, {
            ticketId: positionals[2],
            fromOwner: String(flags.from ?? ""),
            fromSessionId: String(flags["from-session"] ?? ""),
            toOwner: String(flags.to ?? ""),
            toSessionId: String(flags["to-session"] ?? ""),
            nextAction: String(flags.next ?? "Continue ticket"),
            acknowledged: Boolean(flags.ack),
          }),
          null,
          2
        )
      );
      return;
    }
    if (sub === "review" && positionals[2]) {
      const sha = typeof flags.sha === "string" ? flags.sha : getAylluOpsSnapshot(projectDir).candidate.commitSha;
      const reviewer = typeof flags.reviewer === "string" ? flags.reviewer : "reviewer";
      const verdict = (positionals[2] === "reject" ? "reject" : "approve") as "approve" | "reject";
      console.log(JSON.stringify(recordCandidateReview(projectDir, { candidateSha: sha, reviewer, verdict, note: typeof flags.note === "string" ? flags.note : undefined }), null, 2));
      return;
    }
    throw new Error('Usage: aide ayllu <list | discuss "<topic>" | remember <key> <value> | recall <query> | ops | claim <ticket> --owner <o> --session <s> | handoff <ticket> --from <o> --from-session <s> --to <o> --to-session <s> --ack | review <approve|reject> --reviewer <r> [--sha <sha>]>');
  }

  if (cmd === "chaski") {
    const sub = positionals[1] ?? "stats";
    if (sub === "stats") {
      console.log(JSON.stringify(await getChaskiStats(projectDir), null, 2));
      return;
    }
    if (sub === "query") {
      const query = positionals.slice(2).join(" ").trim();
      console.log(JSON.stringify(chaskiSemanticQuery(projectDir, { query }), null, 2));
      return;
    }
    throw new Error('Usage: aide chaski <stats | query "<text>">');
  }

  if (cmd === "anp") {
    console.log(JSON.stringify(buildAnpAgentCard({ projectName: path.basename(projectDir) }), null, 2));
    return;
  }

  if (cmd === "env") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(loadEnvironmentsConfig(projectDir), null, 2));
      return;
    }
    if (sub === "probe") {
      const rep = await probeEnvironmentTarget(projectDir, positionals[2]);
      console.log(JSON.stringify(rep, null, 2));
      if (!rep.reachable) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide env <list | probe [envId]> [--project <dir>]");
  }

  if (cmd === "ops-scorecard") {
    console.log(JSON.stringify(evaluateProjectOpsScorecard(projectDir), null, 2));
    return;
  }

  if (cmd === "experiments") {
    console.log(JSON.stringify(listExperimentRuns(projectDir), null, 2));
    return;
  }

  if (cmd === "lsp-probe") {
    console.log(JSON.stringify(probeLanguageServers(), null, 2));
    return;
  }

  if (cmd === "custom-templates") {
    console.log(JSON.stringify(listCustomTemplates(projectDir), null, 2));
    return;
  }

  if (cmd === "automl" && positionals[1]) {
    const labelColumn = typeof flags.label === "string" ? flags.label : undefined;
    console.log(JSON.stringify(runTabularAutoMl({ csvPath: path.resolve(positionals[1]), labelColumn }), null, 2));
    return;
  }

  if (cmd === "studio") {
    const port = typeof flags.port === "string" ? Number(flags.port) : 4310;
    const { url } = await startStudioServer({ projectDir, port });
    console.log(`AIDE Studio running at ${url}`);
    console.log(`Project root: ${projectDir}`);
    if (!flags["no-open"]) {
      const opener =
        process.platform === "darwin"
          ? "open"
          : process.platform === "win32"
          ? "cmd"
          : "xdg-open";
      const args =
        process.platform === "win32" ? ["/c", "start", "", url] : [url];
      try {
        const child = spawn(opener, args, { detached: true, stdio: "ignore" });
        child.unref();
        console.log(`Opening ${url} in your default browser...`);
      } catch {
        console.log(`Open ${url} in your browser to launch AIDE Studio.`);
      }
    }
    return;
  }

  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`Error: ${(err as Error).message}`);
  process.exitCode = 1;
});

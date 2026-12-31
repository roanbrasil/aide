import { liveStudio } from "./live.js";
import { processCheckpoint } from "./process-checkpoint.js";
import { gitPanel } from "./git.js";
import { readKalmarRuns, summarizeKalmarRuns, diffKalmarRuns } from "./kalmar.js";
import { buildFactoryStatus } from "./factory.js";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import {
  loadAideProject,
  validateAideProject,
  writeAgentGraphToDisk,
  runEvalSuite,
  runValidation,
  loadRecentEvalRuns,
  runPolicyChecks,
  runSecurityScan,
  toSarif,
  searchProject,
  replaceInProject,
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
  listContextCatalog,
  resolveContextMentions,
  loadProjectRules,
  loadSubAgents,
  runSoloFdeMode,
  completeCode,
  embedTexts,
  CodebaseIndex,
  resolveHashContext,
  streamAssistantChat,
  listChatSessions,
  loadChatSession,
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
  delegateToAssistant,
  loadAgentSquads,
  loadBoard,
  addBoardTask,
  claimBoardTask,
  moveBoardTask,
  commentBoardTask,
  requestInlineCompletion,
  startAutopilotRun,
  listAutopilotRuns,
  pauseAutopilotRun,
  takeOverAutopilotRun,
  handBackAutopilotRun,
  publishEvent,
  readTopicEvents,
  listEventTopics,
  dispatchEventToFlows,
  replayEventsThroughEval,
  importWorkflowJson,
  PROJECT_MODES,
  inferProjectModes,
  resolveEffectiveModeConfig,
  setProjectMode,
  initFeatureSpec,
  listFeatureSpecs,
  buildTraceabilityReport,
  snapshotFile,
  listLocalHistory,
  restoreFileSnapshot,
  generatePublishedAppHtml,
  recordPublishedAppFeedback,
  exportPublishedAppBundle,
  getDeliveryPipelineStatus,
  deliverToTest,
  promoteTestToProduction,
  rollbackDeliveryEnvironment,
  generateCiPipeline,
  listManagedAgentTasks,
  detectTaskFileConflicts,
  discardManagedAgentTask,
  buildDataLineageGraph,
  findModelsUsingColumn,
  COWORKER_TEMPLATES,
  loadCoworkerState,
  setCoworkerPaused,
  runCoworkerDigest,
  inspectDevEnvironment,
  initDevContainer,
  loadGatewayConfig,
  saveGatewayConfig,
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
  runAutoMlSearch,
  explainAutoMlRow,
  exportWinningPipelineCode,
  saveAutoMlRun,
  generateA2aAgentCard,
  generateAgentOpenApiSpec,
  generateEmbeddableChatWidget,
  listSavedHttpRequests,
  saveHttpRequest,
  executeHttpRequest,
  inspectSqlDdlSchemas,
  SUPPORTED_ACCOUNT_PROVIDERS,
  listConnectedAccounts,
  connectAccount,
  revokeConnectedAccount,
  loadAuthConfig,
  readAuthAuditLog,
  listMediaPipelines,
  runMediaPipeline,
  searchHubCatalog,
  installHubItem,
  DEFAULT_A2UI_CATALOG,
  validateA2uiMessages,
  buildAgentResultA2uiStream,
  applyA2uiStream,
  renderA2uiSurfaceHtml,
  configureBoardSource,
  syncBoardFromExternal,
  listStoryboards,
  loadStoryboard,
  saveStoryboard,
  createStoryboard,
  addSceneToStoryboard,
  probeMediaToolchain,
  installMediaToolPlugin,
  exportStoryboardRenderPlan,
  scaffoldPlugin,
  discoverPlugins,
  pluginPackStatus,
  installPluginFromSource,
  uninstallPlugin,
  loadWebhooksConfig,
  registerOutboundWebhook,
  registerInboundWebhook,
  dispatchOutboundWebhooks,
  handleInboundWebhook,
  listWebhookDeliveries,
  probeCloudTools,
  saveCloudTunnel,
  removeCloudTunnel,
  startTunnelProcess,
  stopTunnelProcess,
  listTunnelStatuses,
  listOtlpTraces,
  discoverInteropInstructions,
  exportAgentsMd,
  OWASP_REDTEAM_PROBES,
  runRedTeamSuite,
  EDGE_TARGET_PRESETS,
  buildEdgeDeploymentPackage,
  generateDiagnosticsBundle,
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
  listPromptVersions,
  savePromptVersion,
  diffPromptVersions,
  synthesizeEvalDataset,
  listAgentMemories,
  rememberAgentFact,
  recallAgentMemories,
  summarizeCostLedger,
  profileAgentExecution,
  generateGitReleaseNotes,
  runEnvironmentPreflight,
  generateProjectArchitectureDiagram,
  createWorkspaceBackup,
  evaluateSandboxCommand,
  diffEvalRuns,
  validateStructuredOutput,
  auditSecretRotations,
  scanProjectDependencies,
  exportConversationTranscript,
  listEnvironmentProfiles,
  createSignedWebhookPayload,
  analyzeProjectHealth,
  generateToolsFromOpenApiSpec,
  inspectPromptFirewall,
  generateDirectorySbom,
  checkDataResidency,
  verifyAnswerGrounding,
  planTaskDag,
  computeReleaseReadiness,
  generateDockerCompose,
  generateKubernetesManifests,
  generateAideCiWorkflow,
  computeRougeL,
  computeTokenF1,
  checkNumericConsistency,
  analyzeTextReadability,
  validateJsonlDataset,
  compactConversation,
  classifyIntent,
  extractEntities,
  lintPromptTemplate,
  scanDiffForSecrets,
  lintDockerfile,
  parseCsvRecords,
  profileColumns,
  buildClassificationReport,
  computeGitHotspots,
  computeContributorStats,
  lintConventionalCommit,
  getStudioOpsSnapshot,
  generateEnvExample,
  analyzeProjectTree,
  convertStructuredConfig,
  searchBm25,
  listActiveWaivers,
  CollabWorkspaceSession,
  recordDvrFrame,
  listDvrSessions,
  scrubDvrSession,
  diffDvrFrames,
  exportDvrMarkdown,
  validateA2UISurface,
  extractA2UIFromText,
  saveA2UISurface,
  listA2UISurfaces,
  submitA2UIAction,
  runModelArena,
  recordArenaVote,
  getArenaLeaderboard,
  routeModelRequest,
  inspectPromptSecurity,
  parseVoiceCommand,
  reviewGitDiff,
  analyzeBlastRadius,
  createMobilePairingToken,
  evaluateAgentQuorum,
  PiiPseudonymizer,
  buildTraceFlamegraph,
  collectLiveTelemetrySnapshot,
  saveEvalRubric,
  listEvalRubrics,
  scoreWithRubric,
  inspectLiveEvents,
  registerFederatedRepo,
  listFederatedRepos,
  searchFederatedWorkspaces,
  runRegressionWatchdog,
  execProjectTerminalCommand,
  listAgentContextFiles,
  saveAgentContextFile,
  I18N_CATALOG,
  planSlmAutoRetrain,
  probeBrowserAgentRuntime,
  probeLocalVoiceRuntimes,
  buildSlackApprovalPayload,
  buildDiscordApprovalPayload,
  buildTelegramApprovalPayload,
  streamAgentGraphExecution,
  addFlowStep,
  removeFlowStep,
  PROJECT_TYPE_CATALOG,
  runTabularAutoMl,
  evaluateOnboardingReadiness,
  scanProjectOwaspRulePacks,
  generateSignedEvidenceBundle,
  runCiComplianceGate,
  createResearchNotebook,
  queryResearchNotebook,
  generateCloudflareWorkerTarget,
  importExternalAgentFramework,
  loadStudioUserState,
  saveStudioUserState,
  handleAideMcpJsonRpc,
  listPinnedSteps,
  pinStepOutput,
  clearPinnedStep,
  probeCloudflared,
  buildCloudflareTunnelSpec,
  exportGovernanceSyncPayload,
  scanClientSystemDiscovery,
  startAylluDiscussion,
  postAylluMessage,
  listAylluDiscussions,
  rememberAylluFact,
  recallAylluFacts,
  routeAylluWork,
  chaskiUpsertDocument,
  chaskiSemanticQuery,
  getChaskiStats,
  buildAnpAgentCard,
  createAnpEnvelope,
  verifyAnpEnvelope,
  scaffoldProjectFromIdea,
  getAylluOpsSnapshot,
  claimTicketLease,
  recordLeaseSignal,
  handoffTicketLease,
  recordCandidateReview,
  loadEnvironmentsConfig,
  saveEnvironmentTarget,
  setActiveEnvironment,
  probeEnvironmentTarget,
  evaluateProjectOpsScorecard,
  logExperimentRun,
  listExperimentRuns,
  compareExperimentRuns,
  profileCsvDataset,
  listHarnessSessions,
  createHarnessSession,
  probeLanguageServers,
  listCustomTemplates,
  saveCustomTemplate,
  PORTABLE_SLM_CATALOG,
  inspectPortableSlmStatus,
  runPortableSlmChat,
  evaluateTestMockPrompt,
  probeExternalAgentDrivers,
  listMissions,
  runAgentMission,
  captureDistillationExample,
  getDistillationStats,
  probeContainerEngine,
  buildContainerSandboxSpec,
  type ExternalAgentDriverId,
  type ResidencyPolicy,
  type FineTuneMethod,
  type ModelRegistryStage,
  type RegisteredModelVersion,
  type EdgeTargetPresetId,
  type CloudTunnelSpec,
  type PluginTemplateKind,
  type StoryboardProject,
  type BoardExternalSource,
  type A2uiMessage,
  type SavedHttpRequest,
  type HubItemCategory,
  type AutoMlRequest,
  type PerfLoadProfile,
  type PerfRegressionThresholds,
  type InlineEditAction,
  type InlineEditApplyDecision,
  type RiskTier,
  type GatewayConfig,
  type GatewaySensitivity,
  type CoworkerMessage,
  type CoworkerActionLevel,
  type CoworkerTemplateId,
  type ProjectModeId,
  type ImportFormat,
  type BoardColumn,
  type ChatImageAttachment,
  type RuntimeGuardRule,
  type GuardPhase,
  runFlow,
  resumeFlow,
  triggerHooks,
  packDeployBundle,
  createDefaultPluginRegistry,
  listProjectTree,
  resolveInProject,
  saveModel,
  listModels,
  testModel,
  pickModel,
  describeError,
  checkConnections,
  runHarness,
  runAgentGraph,
  TEMPLATES,
  SNIPPETS,
  addSnippet,
  checkToolchain,
  setupPythonEnv,
  runFile,
  checkCrate,
  flowToBpmnXml,
  agentGraphToBpmnXml,
  bpmnXmlToFlow,
  hasFlowCheckpoint,
  bpmnXmlToMermaid,
  bpmnXmlToRunbookMarkdown,
  simulateBpmnXml,
  bpmnCodegen,
  specToBpmnXml,
  diffBpmnXml,
  BPMN_TEMPLATES,
  createBpmnTemplateXml,
  runCoworkerPipeline,
  auditEnterpriseConnectorHub,
  probeNotebookRuntimes,
  NotebookKernel,
  chat,
  lintFile,
  formatFile,
  type ModelConfig,
  type ChatMessage,
  type AgentGraph,
  type HookEventName,
} from "@aide-ide/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
// Monaco is served from node_modules so the editor works with no network at all.
const MONACO_DIR = path.join(
  path.dirname(createRequire(import.meta.url).resolve("monaco-editor/package.json")),
  "min"
);

const BPMN_DIR = path.join(
  path.dirname(createRequire(import.meta.url).resolve("bpmn-js/package.json")),
  "dist"
);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};

function readBody(req: http.IncomingMessage): Promise<string> {
  req.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function safeResolve(rootDir: string, relPath: string): string {
  const resolved = path.resolve(rootDir, relPath);
  const rel = path.relative(path.resolve(rootDir), resolved);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error("Path traversal blocked");
  }
  return resolved;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Rejects cross-site requests and DNS rebinding against the local API. */
function isTrustedRequest(req: http.IncomingMessage, boundHost: string): boolean {
  const hostHeader = req.headers.host ?? "";
  const hostname = hostHeader.replace(/:\d+$/, "");
  if (LOOPBACK_HOSTS.has(boundHost) && !LOOPBACK_HOSTS.has(hostname)) return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${hostHeader}`;
}

export interface StudioServerOptions {
  projectDir: string;
  port?: number;
  host?: string;
  /** Secret required by every API call. Generated when omitted. */
  token?: string;
}

export function startStudioServer(options: StudioServerOptions): Promise<{
  server: http.Server;
  url: string;
}> {
  const projectDir = path.resolve(options.projectDir);
  const port = options.port ?? 4310;
  const host = options.host ?? "127.0.0.1";
  const registry = createDefaultPluginRegistry();
  // The API can run code, so a loopback port alone is not enough: other users and programs can reach it.
  const token = options.token ?? crypto.randomBytes(24).toString("hex");
  const authorized = (value: unknown) =>
    typeof value === "string" &&
    value.length === token.length &&
    crypto.timingSafeEqual(Buffer.from(value), Buffer.from(token));
  const kernels = new Map<string, NotebookKernel>();
  const collab = new CollabWorkspaceSession(projectDir);
  const live = liveStudio();

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url ?? "/", `http://${host}:${port}`);
      const pathname = urlObj.pathname;

      if (!isTrustedRequest(req, host)) {
        return sendJson(res, 403, { error: "Forbidden origin" });
      }

      const providedToken =
        req.headers["x-aide-token"] ??
        (pathname === "/api/collab/stream" ? urlObj.searchParams.get("token") : undefined);
      if (pathname.startsWith("/api/") && !authorized(providedToken)) {
        return sendJson(res, 401, { error: "Missing or wrong session token. Open the URL printed by “aide studio”." });
      }

      // --- API Routes ---
      if (pathname === "/api/live/stream" && req.method === "GET") {
        if (!LOOPBACK_HOSTS.has(host)) return sendJson(res, 403, { error: "Local Studio only" });
        return live.stream(req, res);
      }
      if (pathname === "/api/live") {
        if (!LOOPBACK_HOSTS.has(host)) return sendJson(res, 403, { error: "Local Studio only" });
        return await live.handle(req, res);
      }
      if (pathname === "/api/project" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        const validation = validateAideProject(projectDir);
        const policy = runPolicyChecks(project);
        const recentRuns = loadRecentEvalRuns(projectDir, 10);
        const plugins = registry.list().map((p) => ({
          id: p.id,
          name: p.name,
          version: p.version,
          lifecyclePhase: p.lifecyclePhase,
          description: p.description,
        }));
        return sendJson(res, 200, {
          project,
          validation,
          policy,
          recentRuns,
          plugins,
        });
      }

      if ((pathname === "/api/lint" || pathname === "/api/format") && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as { path: string; content: string };
        if (pathname === "/api/lint") return sendJson(res, 200, { issues: lintFile(body.path, body.content, projectDir) });
        try {
          return sendJson(res, 200, { content: formatFile(body.path, body.content, projectDir) });
        } catch (err) {
          return sendJson(res, 422, { error: (err as Error).message });
        }
      }

      if (pathname === "/api/toolchain" && req.method === "GET") {
        return sendJson(res, 200, { tools: checkToolchain(projectDir) });
      }

      if (pathname === "/api/toolchain/setup" && req.method === "POST") {
        return sendJson(res, 200, await setupPythonEnv(projectDir));
      }

      if (pathname === "/api/snippets" && req.method === "GET") {
        return sendJson(res, 200, { snippets: SNIPPETS });
      }

      if (pathname === "/api/snippets/add" && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as { id: string; folder?: string };
        return sendJson(res, 200, { path: addSnippet(projectDir, body.id, body.folder ?? "src") });
      }

      if ((pathname === "/api/run-file" || pathname === "/api/crate-check") && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as { path: string };
        const run = pathname === "/api/run-file" ? runFile : checkCrate;
        return sendJson(res, 200, await run(projectDir, body.path));
      }

      if (pathname === "/api/bpmn/import-spec" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          content?: string;
          filePath?: string;
          outPath?: string;
        };
        const raw = body.content
          ? body.content
          : body.filePath
          ? fs.readFileSync(resolveInProject(projectDir, body.filePath), "utf8")
          : "";
        if (!raw) return sendJson(res, 400, { error: "Provide content or filePath" });
        const imported = specToBpmnXml(raw);
        if (body.outPath) {
          const outAbs = resolveInProject(projectDir, body.outPath);
          fs.mkdirSync(path.dirname(outAbs), { recursive: true });
          fs.writeFileSync(outAbs, imported.xml, "utf8");
        }
        return sendJson(res, 200, { ok: true, outPath: body.outPath ?? null, ...imported });
      }
      if (pathname === "/api/bpmn/templates" && req.method === "GET") {
        return sendJson(res, 200, { templates: BPMN_TEMPLATES });
      }
      if (pathname === "/api/bpmn/diff" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          filePath?: string;
          ref?: string;
          xml?: string;
          baseXml?: string;
        };
        const currentXml =
          typeof body.xml === "string" && body.xml
            ? body.xml
            : body.filePath
            ? fs.readFileSync(resolveInProject(projectDir, body.filePath), "utf8")
            : "";
        if (!currentXml) return sendJson(res, 400, { error: "Provide xml or filePath" });
        let baseXml = typeof body.baseXml === "string" ? body.baseXml : "";
        let ref = typeof body.ref === "string" && body.ref.trim() ? body.ref.trim() : "HEAD";
        if (!baseXml) {
          if (!body.filePath) return sendJson(res, 400, { error: "Provide baseXml or filePath + ref" });
          resolveInProject(projectDir, body.filePath);
          const loaded = (await gitPanel(projectDir, {
            action: "showAtRef",
            file: body.filePath,
            ref,
          })) as { content: string; ref: string };
          baseXml = loaded.content;
          ref = loaded.ref;
        }
        return sendJson(res, 200, { ok: true, ref, ...diffBpmnXml(baseXml, currentXml) });
      }
      if (pathname === "/api/bpmn/convert" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          mode?: "flow" | "agent" | "import" | "mermaid" | "runbook" | "simulate" | "codegen" | "template";
          id?: string;
          filePath?: string;
          outPath?: string;
          xml?: string;
          agentId?: string;
          branchIndex?: number;
          triggerError?: boolean;
          maxSteps?: number;
          target?: "gha" | "asyncapi" | "openapi" | "langgraph" | "k8s" | "chaski" | "terraform" | "crewai" | "temporal";
        };
        const project = loadAideProject(projectDir);
        if (body.mode === "codegen") {
          const validTargets = ["gha", "asyncapi", "openapi", "langgraph", "k8s", "chaski", "terraform", "crewai", "temporal"];
          const target = body.target;
          if (!target || !validTargets.includes(target)) {
            return sendJson(res, 400, { error: `Provide target: ${validTargets.join(" | ")}` });
          }
          const xml = body.xml
            ? body.xml
            : body.filePath
            ? fs.readFileSync(resolveInProject(projectDir, body.filePath), "utf8")
            : "";
          if (!xml) return sendJson(res, 400, { error: "Provide xml or filePath" });
          return sendJson(res, 200, { ok: true, mode: "codegen", ...bpmnCodegen(xml, target) });
        }
        if (body.mode === "runbook") {
          const xml = body.xml
            ? body.xml
            : body.filePath
            ? fs.readFileSync(resolveInProject(projectDir, body.filePath), "utf8")
            : "";
          if (!xml) return sendJson(res, 400, { error: "Provide xml or filePath" });
          const markdown = bpmnXmlToRunbookMarkdown(
            xml,
            undefined,
            project.manifest.agents.map((a) => a.id)
          );
          return sendJson(res, 200, { ok: true, mode: "runbook", markdown });
        }
        if (body.mode === "simulate") {
          const xml = body.xml
            ? body.xml
            : body.filePath
            ? fs.readFileSync(resolveInProject(projectDir, body.filePath), "utf8")
            : "";
          if (!xml) return sendJson(res, 400, { error: "Provide xml or filePath" });
          const result = simulateBpmnXml(xml, {
            branchIndex: body.branchIndex,
            triggerError: body.triggerError,
            maxSteps: body.maxSteps,
          });
          return sendJson(res, 200, { ok: true, mode: "simulate", ...result });
        }
        if (body.mode === "mermaid") {
          const xml = body.xml
            ? body.xml
            : body.filePath
            ? fs.readFileSync(resolveInProject(projectDir, body.filePath), "utf8")
            : "";
          if (!xml) return sendJson(res, 400, { error: "Provide xml or filePath" });
          return sendJson(res, 200, { ok: true, mode: "mermaid", mermaid: bpmnXmlToMermaid(xml) });
        }
        if (body.mode === "template") {
          const tpl = BPMN_TEMPLATES.find((t) => t.id === (body.id ?? "hitl-review"));
          if (!tpl) {
            return sendJson(res, 400, { error: `Unknown BPMN template "${body.id}"` });
          }
          const agentId = body.agentId || project.manifest.agents[0]?.id || "primary-agent";
          return sendJson(res, 200, { ok: true, mode: "template", id: tpl.id, xml: createBpmnTemplateXml(tpl.id, agentId) });
        }
        if (body.mode === "flow") {
          const flow = project.flows.find((f) => f.id === body.id) ?? project.flows[0];
          if (!flow) return sendJson(res, 404, { error: "Flow not found" });
          const xml = flowToBpmnXml(flow);
          const outRel = body.outPath || `processes/${flow.id}.bpmn`;
          const outAbs = resolveInProject(projectDir, outRel);
          fs.mkdirSync(path.dirname(outAbs), { recursive: true });
          fs.writeFileSync(outAbs, xml, "utf8");
          return sendJson(res, 200, { ok: true, mode: "flow", id: flow.id, outPath: outRel, bytes: xml.length });
        }
        if (body.mode === "agent") {
          const graph = project.graphs.find((g) => g.agentId === body.id) ?? project.graphs[0];
          if (!graph) return sendJson(res, 404, { error: "Agent graph not found" });
          const xml = agentGraphToBpmnXml(graph);
          const outRel = body.outPath || `processes/${graph.agentId}.bpmn`;
          const outAbs = resolveInProject(projectDir, outRel);
          fs.mkdirSync(path.dirname(outAbs), { recursive: true });
          fs.writeFileSync(outAbs, xml, "utf8");
          return sendJson(res, 200, { ok: true, mode: "agent", id: graph.agentId, outPath: outRel, bytes: xml.length });
        }
        if (body.mode === "import" && body.filePath) {
          const srcAbs = resolveInProject(projectDir, body.filePath);
          const xml = fs.readFileSync(srcAbs, "utf8");
          const base = path.basename(srcAbs, path.extname(srcAbs));
          const flow = bpmnXmlToFlow(xml, base, base);
          const outRel = body.outPath || `flows/${flow.id}.yaml`;
          const outAbs = resolveInProject(projectDir, outRel);
          const yamlMod = await import("yaml");
          fs.mkdirSync(path.dirname(outAbs), { recursive: true });
          fs.writeFileSync(outAbs, yamlMod.stringify(flow), "utf8");
          return sendJson(res, 200, { ok: true, mode: "import", id: flow.id, outPath: outRel, nodes: flow.nodes.length, edges: flow.edges.length });
        }
        return sendJson(res, 400, { error: "Invalid BPMN conversion request" });
      }
      if (pathname === "/api/coworker/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { goal?: string };
        return sendJson(res, 200, runCoworkerPipeline(loadAideProject(projectDir), body.goal));
      }
      if (pathname === "/api/factory/status" && req.method === "GET") {
        return sendJson(res, 200, buildFactoryStatus(projectDir));
      }
      if (pathname === "/api/kalmar/runs" && req.method === "GET") {
        const runs = readKalmarRuns(projectDir);
        return sendJson(res, 200, { runs, summary: summarizeKalmarRuns(runs) });
      }
      if (pathname === "/api/kalmar/diff" && req.method === "GET") {
        const baseId = urlObj.searchParams.get("base") ?? "";
        const candidateId = urlObj.searchParams.get("candidate") ?? "";
        const runs = readKalmarRuns(projectDir);
        const base = runs.find((r) => r.id === baseId);
        const candidate = runs.find((r) => r.id === candidateId);
        if (!base || !candidate) {
          return sendJson(res, 404, { error: "Run not found for comparison" });
        }
        return sendJson(res, 200, diffKalmarRuns(base, candidate));
      }
      if (pathname === "/api/integrations/hub" && req.method === "GET") {
        return sendJson(res, 200, auditEnterpriseConnectorHub(loadAideProject(projectDir)));
      }
      if (pathname === "/api/notebook/runtimes" && req.method === "GET") {
        return sendJson(res, 200, probeNotebookRuntimes());
      }
      if (pathname.startsWith("/api/notebook/") && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as {
          path: string;
          code?: string;
          prompt?: string;
          context?: string;
          modelId?: string;
        };
        resolveInProject(projectDir, body.path);
        const kernel = kernels.get(body.path) ?? new NotebookKernel(projectDir);
        kernels.set(body.path, kernel);
        if (pathname === "/api/notebook/run") return sendJson(res, 200, await kernel.execute(body.code ?? ""));
        if (pathname === "/api/notebook/interrupt") {
          return sendJson(res, 200, { ok: true, interrupted: kernel.interrupt() });
        }
        if (pathname === "/api/notebook/restart") {
          kernel.restart();
          return sendJson(res, 200, { ok: true });
        }
        if (pathname === "/api/notebook/assist") {
          const project = loadAideProject(projectDir);
          const models = project.manifest.models ?? [];
          const model = models.find((m) => m.id === body.modelId) ?? models[0];
          if (!model) return sendJson(res, 422, { error: "Add a model in the Models panel first" });
          const reply = await chat(project, model, [
            {
              role: "system",
              content:
                "You write one Python notebook cell. Reply with code only, no prose and no Markdown fences. Reuse variables from earlier cells.",
            },
            { role: "user", content: `Earlier cells:\n${(body.context ?? "").slice(-6000)}\n\nTask: ${body.prompt}` },
          ]);
          const code = reply.content.replace(/^\s*```[a-z]*\n|\n?```\s*$/g, "");
          return sendJson(res, 200, { code });
        }
      }

      if (pathname === "/api/templates" && req.method === "GET") {
        return sendJson(res, 200, {
          templates: TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description })),
        });
      }

      if (pathname === "/api/tree" && req.method === "GET") {
        return sendJson(res, 200, { root: path.basename(projectDir), tree: listProjectTree(projectDir) });
      }

      if (pathname === "/api/file" && req.method === "GET") {
        const relPath = urlObj.searchParams.get("path");
        if (!relPath) return sendJson(res, 400, { error: "Missing path parameter" });
        const abs = resolveInProject(projectDir, relPath);
        if (!fs.existsSync(abs)) return sendJson(res, 404, { error: "File not found" });
        if (fs.statSync(abs).size > 2_000_000) return sendJson(res, 413, { error: "File is too large to edit" });
        return sendJson(res, 200, { path: relPath, content: fs.readFileSync(abs, "utf8") });
      }

      if (pathname === "/api/file" && req.method === "PUT") {
        const payload = JSON.parse(await readBody(req)) as { path: string; content: string; expected?: string | null };
        const abs = resolveInProject(projectDir, payload.path);
        if (payload.expected !== undefined) {
          const exists = fs.existsSync(abs);
          if (Buffer.byteLength(payload.content) > 2_000_000) return sendJson(res, 413, { error: "Diagram exceeds the editor size limit" });
          if ((exists ? fs.readFileSync(abs, "utf8") : null) !== payload.expected) {
            return sendJson(res, 409, { error: "File changed on disk. Reopen the diagram before saving." });
          }
          if (!exists) {
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, payload.content, { encoding: "utf8", flag: "wx" });
            return sendJson(res, 200, { ok: true });
          }
        }
        if (fs.existsSync(abs)) snapshotFile(projectDir, payload.path, "before-save");
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, payload.content, "utf8");
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === "/api/fs" && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as {
          op: "newFile" | "newFolder" | "rename" | "delete";
          path: string;
          to?: string;
        };
        const abs = resolveInProject(projectDir, body.path);
        if (abs === fs.realpathSync(projectDir)) return sendJson(res, 400, { error: "Invalid path" });
        if (body.op === "newFile" || body.op === "newFolder") {
          if (fs.existsSync(abs)) return sendJson(res, 409, { error: "Already exists" });
          fs.mkdirSync(body.op === "newFolder" ? abs : path.dirname(abs), { recursive: true });
          if (body.op === "newFile") fs.writeFileSync(abs, "", { flag: "wx" });
        } else if (body.op === "rename") {
          const target = resolveInProject(projectDir, body.to ?? "");
          if (fs.existsSync(target)) return sendJson(res, 409, { error: "Target already exists" });
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.renameSync(abs, target);
        } else if (body.op === "delete") {
          if (path.relative(fs.realpathSync(projectDir), abs) === "aide.yaml") {
            return sendJson(res, 400, { error: "aide.yaml cannot be deleted" });
          }
          fs.rmSync(abs, { recursive: true });
        }
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === "/api/models" && req.method === "PUT") {
        saveModel(projectDir, JSON.parse(await readBody(req)) as ModelConfig);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === "/api/models/test" && req.method === "POST") {
        const { id } = JSON.parse(await readBody(req)) as { id: string };
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await testModel(project, pickModel(project, id)));
      }

      if (pathname === "/api/models/available" && req.method === "POST") {
        const { id } = JSON.parse(await readBody(req)) as { id: string };
        const project = loadAideProject(projectDir);
        try {
          return sendJson(res, 200, { models: await listModels(project, pickModel(project, id)) });
        } catch (err) {
          return sendJson(res, 200, { models: [], error: describeError(err) });
        }
      }

      if (pathname === "/api/models/complete" && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as { prefix: string; suffix?: string; modelId?: string; maxTokens?: number };
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await completeCode(project, body, { modelId: body.modelId }));
      }

      if (pathname === "/api/models/embed" && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as { texts: string[]; modelId?: string };
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await embedTexts(project, body.texts ?? [], { modelId: body.modelId }));
      }

      if (pathname === "/api/connections" && req.method === "POST") {
        return sendJson(res, 200, { results: await checkConnections(loadAideProject(projectDir)) });
      }

      if (pathname === "/api/devenv" && req.method === "GET") {
        return sendJson(res, 200, inspectDevEnvironment(loadAideProject(projectDir)));
      }

      if (pathname === "/api/devenv/init" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { registry?: string };
        return sendJson(res, 201, initDevContainer(loadAideProject(projectDir), { registry: body.registry, write: true }));
      }

      if (pathname === "/api/coworker/status" && req.method === "GET") {
        return sendJson(res, 200, { templates: COWORKER_TEMPLATES, state: loadCoworkerState(projectDir) });
      }

      if (pathname === "/api/coworker/pause" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { paused?: boolean; revoke?: boolean };
        return sendJson(res, 200, setCoworkerPaused(projectDir, body.paused !== false, body.revoke === true));
      }

      if (pathname === "/api/coworker/digest" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          messages?: CoworkerMessage[];
          template?: CoworkerTemplateId;
          actionLevel?: CoworkerActionLevel;
          dryRun?: boolean;
          proposeReplyForUrgent?: boolean;
        };
        return sendJson(res, 200, runCoworkerDigest(projectDir, body.messages ?? [], body));
      }

      if (pathname === "/api/lineage" && req.method === "GET") {
        const graph = buildDataLineageGraph(loadAideProject(projectDir));
        const col = urlObj.searchParams.get("column");
        return sendJson(res, 200, col ? { column: col, models: findModelsUsingColumn(graph, col), graph } : graph);
      }

      if (pathname === "/api/agents-manager/tasks" && req.method === "GET") {
        return sendJson(res, 200, { tasks: listManagedAgentTasks(projectDir) });
      }

      if (pathname === "/api/agents-manager/conflicts" && req.method === "GET") {
        return sendJson(res, 200, { conflicts: detectTaskFileConflicts(projectDir) });
      }

      const discardMatch = pathname.match(/^\/api\/agents-manager\/([^/]+)\/discard$/);
      if (discardMatch && req.method === "POST") {
        return sendJson(res, 200, discardManagedAgentTask(projectDir, decodeURIComponent(discardMatch[1])));
      }

      if (pathname === "/api/delivery/status" && req.method === "GET") {
        return sendJson(res, 200, getDeliveryPipelineStatus(projectDir));
      }

      if (pathname === "/api/delivery/test" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { targetId?: string; actor?: string; skipEvals?: boolean };
        const result = await deliverToTest(loadAideProject(projectDir), body);
        return sendJson(res, result.ok ? 200 : 422, result);
      }

      if (pathname === "/api/delivery/promote" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { approver?: string };
        const result = promoteTestToProduction(projectDir, body.approver ?? "");
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (pathname === "/api/delivery/rollback" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { env?: "test" | "production"; actor?: string };
        if (body.env !== "test" && body.env !== "production") {
          return sendJson(res, 400, { error: 'env must be "test" or "production"' });
        }
        const result = rollbackDeliveryEnvironment(projectDir, body.env, body.actor);
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (pathname === "/api/delivery/ci" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { provider?: "github" | "gitlab"; write?: boolean };
        const provider = body.provider === "gitlab" ? "gitlab" : "github";
        return sendJson(res, 200, generateCiPipeline(loadAideProject(projectDir), provider, body.write === true));
      }

      if (pathname === "/app" && req.method === "GET") {
        const mode = urlObj.searchParams.get("mode") === "chat" ? "chat" : "form";
        const agentId = urlObj.searchParams.get("agent") ?? undefined;
        const { html } = generatePublishedAppHtml(loadAideProject(projectDir), { agentId, mode });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }

      if (pathname === "/api/publish/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { agentId?: string; input?: Record<string, unknown> };
        const result = await runAgentGraph(loadAideProject(projectDir), body.agentId, body.input ?? {});
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/publish/feedback" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          agentId?: string;
          input?: unknown;
          output?: unknown;
          rating?: "positive" | "negative";
          note?: string;
        };
        const item = recordPublishedAppFeedback(projectDir, {
          agentId: body.agentId ?? "default",
          input: body.input ?? {},
          output: body.output ?? {},
          rating: body.rating === "negative" ? "negative" : "positive",
          note: body.note,
        });
        return sendJson(res, 201, item);
      }

      if (pathname === "/api/publish/export" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { agentId?: string; mode?: "form" | "chat"; outDir?: string };
        return sendJson(res, 200, exportPublishedAppBundle(loadAideProject(projectDir), body));
      }

      if (pathname === "/api/history" && req.method === "GET") {
        const rel = urlObj.searchParams.get("path") ?? undefined;
        return sendJson(res, 200, { entries: listLocalHistory(projectDir, rel) });
      }

      if (pathname === "/api/history/restore" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { snapshotId?: string };
        if (!body.snapshotId) return sendJson(res, 400, { error: "snapshotId is required" });
        return sendJson(res, 200, restoreFileSnapshot(projectDir, body.snapshotId));
      }

      if (pathname === "/api/specs" && req.method === "GET") {
        return sendJson(res, 200, { specs: listFeatureSpecs(projectDir) });
      }

      if (pathname === "/api/specs/init" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { feature?: string; idea?: string; criteria?: string[]; files?: string[] };
        if (!body.feature) return sendJson(res, 400, { error: "feature is required" });
        return sendJson(res, 201, initFeatureSpec(projectDir, body.feature, body));
      }

      const specTraceMatch = pathname.match(/^\/api\/specs\/([^/]+)\/trace$/);
      if (specTraceMatch && req.method === "GET") {
        const featureId = decodeURIComponent(specTraceMatch[1]);
        return sendJson(res, 200, buildTraceabilityReport(loadAideProject(projectDir), featureId));
      }

      if (pathname === "/api/modes" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        const active = inferProjectModes(project);
        const showAll = urlObj.searchParams.get("showAll") === "true";
        return sendJson(res, 200, {
          available: Object.values(PROJECT_MODES),
          effective: resolveEffectiveModeConfig(active, { showAll }),
        });
      }

      if (pathname === "/api/mode" && req.method === "PUT") {
        const body = JSON.parse((await readBody(req)) || "{}") as { mode?: ProjectModeId | ProjectModeId[]; showAll?: boolean };
        if (!body.mode) return sendJson(res, 400, { error: "mode is required" });
        const saved = setProjectMode(projectDir, body.mode);
        return sendJson(res, 200, {
          modes: saved,
          effective: resolveEffectiveModeConfig(saved, { showAll: body.showAll === true }),
        });
      }

      if ((pathname === "/api/import/preview" || pathname === "/api/import/apply") && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          workflow?: Record<string, unknown>;
          format?: ImportFormat;
          id?: string;
        };
        if (!body.workflow || typeof body.workflow !== "object") {
          return sendJson(res, 400, { error: "workflow JSON object is required" });
        }
        const report = importWorkflowJson(projectDir, body.workflow, {
          format: body.format,
          id: body.id,
          write: pathname === "/api/import/apply",
        });
        return sendJson(res, 200, report);
      }

      if (pathname === "/api/events/topics" && req.method === "GET") {
        return sendJson(res, 200, { topics: await listEventTopics(loadAideProject(projectDir), { registry }) });
      }

      if (pathname === "/api/events/dispatch" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          topic?: string;
          payload?: unknown;
          contractId?: string;
          source?: string;
        };
        if (!body.topic) return sendJson(res, 400, { error: "topic is required" });
        const result = await dispatchEventToFlows(loadAideProject(projectDir), body.topic, body.payload ?? {}, {
          contractId: body.contractId,
          source: body.source ?? "studio",
          registry,
        });
        return sendJson(res, result.ok ? 200 : 422, result);
      }

      if (pathname === "/api/events/replay" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          source?: string;
          agentId?: string;
          limit?: number;
        };
        if (!body.source) return sendJson(res, 400, { error: "source (topic or jsonl path) is required" });
        const report = await replayEventsThroughEval(loadAideProject(projectDir), body.source, {
          agentId: body.agentId,
          limit: body.limit,
          registry,
        });
        return sendJson(res, 200, report);
      }

      if (pathname === "/api/events/publish" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { topic?: string; payload?: unknown; source?: string };
        if (!body.topic) return sendJson(res, 400, { error: "topic is required" });
        const env = await publishEvent(loadAideProject(projectDir), body.topic, body.payload ?? {}, {
          source: body.source ?? "studio",
          registry,
        });
        return sendJson(res, 201, env);
      }

      if (pathname.startsWith("/api/events/") && req.method === "GET") {
        const topic = decodeURIComponent(pathname.slice("/api/events/".length));
        const limit = Number(urlObj.searchParams.get("limit") ?? 50);
        const events = await readTopicEvents(loadAideProject(projectDir), topic, { limit, registry });
        return sendJson(res, 200, { topic, events });
      }

      if (pathname === "/api/autopilot/runs" && req.method === "GET") {
        return sendJson(res, 200, { runs: listAutopilotRuns(projectDir) });
      }

      if (pathname === "/api/autopilot/start" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { requirement?: string; squadId?: string };
        if (!body.requirement) return sendJson(res, 400, { error: "requirement is required" });
        return sendJson(res, 201, startAutopilotRun(loadAideProject(projectDir), body.requirement, { squadId: body.squadId }));
      }

      const autoMatch = pathname.match(/^\/api\/autopilot\/([^/]+)\/(pause|takeover|handback)$/);
      if (autoMatch && req.method === "POST") {
        const [, runId, action] = autoMatch;
        const body = JSON.parse((await readBody(req)) || "{}") as { reason?: string; notes?: string; actor?: string };
        if (action === "pause") return sendJson(res, 200, pauseAutopilotRun(projectDir, runId, body.reason));
        if (action === "takeover") return sendJson(res, 200, takeOverAutopilotRun(projectDir, runId, body.actor));
        return sendJson(res, 200, handBackAutopilotRun(projectDir, runId, body.notes));
      }

      if (pathname === "/api/complete" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          filePath?: string;
          language?: string;
          prefix?: string;
          suffix?: string;
          maxTokens?: number;
          latencyBudgetMs?: number;
          mode?: "fim" | "next-edit";
          modelId?: string;
        };
        const ac = new AbortController();
        req.on("close", () => ac.abort());
        const resBody = await requestInlineCompletion(loadAideProject(projectDir), {
          filePath: body.filePath,
          language: body.language,
          prefix: body.prefix ?? "",
          suffix: body.suffix,
          maxTokens: body.maxTokens,
          latencyBudgetMs: body.latencyBudgetMs ?? 300,
          mode: body.mode,
          modelId: body.modelId,
          signal: ac.signal,
          registry,
        });
        return sendJson(res, 200, resBody);
      }

      if (pathname === "/api/assistants" && req.method === "GET") {
        return sendJson(res, 200, { assistants: loadCustomAssistants(projectDir) });
      }

      if (pathname === "/api/assistants/delegate" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          assistantId?: string;
          prompt?: string;
          modelOverride?: string;
        };
        if (!body.assistantId || !body.prompt) return sendJson(res, 400, { error: "assistantId and prompt are required" });
        const result = await delegateToAssistant(loadAideProject(projectDir), body.assistantId, body.prompt, {
          registry,
          modelOverride: body.modelOverride,
        });
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/squads" && req.method === "GET") {
        return sendJson(res, 200, { squads: loadAgentSquads(projectDir) });
      }

      if (pathname === "/api/board" && req.method === "GET") {
        return sendJson(res, 200, loadBoard(projectDir));
      }

      if (pathname === "/api/board/connect" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as BoardExternalSource;
        return sendJson(res, 200, configureBoardSource(projectDir, body));
      }

      if (pathname === "/api/board/sync" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { sourceOverride?: BoardExternalSource; token?: string };
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await syncBoardFromExternal(project, body));
      }

      if (pathname === "/api/board/tasks" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          title?: string;
          description?: string;
          column?: BoardColumn;
          dependsOn?: string[];
          actor?: string;
        };
        if (!body.title) return sendJson(res, 400, { error: "title is required" });
        return sendJson(res, 201, addBoardTask(projectDir, { ...body, title: body.title }));
      }

      if (pathname === "/api/board/claim" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          taskId?: string;
          actor?: string;
          expectedColumn?: BoardColumn;
        };
        if (!body.taskId || !body.actor) return sendJson(res, 400, { error: "taskId and actor are required" });
        const result = claimBoardTask(projectDir, body.taskId, body.actor, { expectedColumn: body.expectedColumn });
        return sendJson(res, result.ok ? 200 : result.conflict ? 409 : 404, result);
      }

      if (pathname === "/api/board/move" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          taskId?: string;
          column?: BoardColumn;
          actor?: string;
          handoffTo?: string;
          detail?: string;
        };
        if (!body.taskId || !body.column) return sendJson(res, 400, { error: "taskId and column are required" });
        return sendJson(res, 200, moveBoardTask(projectDir, body.taskId, body.column, body.actor ?? "human", body));
      }

      if (pathname === "/api/board/comment" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          taskId?: string;
          actor?: string;
          comment?: string;
        };
        if (!body.taskId || !body.comment) return sendJson(res, 400, { error: "taskId and comment are required" });
        return sendJson(res, 200, commentBoardTask(projectDir, body.taskId, body.actor ?? "human", body.comment));
      }

      if (pathname === "/api/builder/propose" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          goal?: string;
          modelId?: string;
          autoAccept?: boolean;
        };
        if (!body.goal) return sendJson(res, 400, { error: "goal is required" });
        const proposal = await runBuilderTask(loadAideProject(projectDir), body.goal, {
          modelId: body.modelId,
          autoAccept: body.autoAccept === true,
          registry,
        });
        return sendJson(res, 200, proposal);
      }

      if (pathname === "/api/builder/apply" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          taskId?: string;
          acceptFiles?: string[];
          rejectFiles?: string[];
          acceptHunks?: string[];
        };
        if (!body.taskId) return sendJson(res, 400, { error: "taskId is required" });
        const result = applyBuilderProposal(loadAideProject(projectDir), body.taskId, body);
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/builder/checkpoints" && req.method === "GET") {
        return sendJson(res, 200, { checkpoints: listCheckpoints(projectDir) });
      }

      if (pathname === "/api/builder/rollback" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { checkpointId?: string };
        if (!body.checkpointId) return sendJson(res, 400, { error: "checkpointId is required" });
        return sendJson(res, 200, rollbackCheckpoint(projectDir, body.checkpointId));
      }

      if (pathname === "/api/builder/command" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { command?: string; autoAccept?: boolean };
        if (!body.command) return sendJson(res, 400, { error: "command is required" });
        const result = runBuilderCommand(loadAideProject(projectDir), body.command, {
          autoAccept: body.autoAccept === true,
        });
        return sendJson(res, result.allowed ? 200 : 403, result);
      }

      if (pathname === "/api/mcp/servers" && req.method === "GET") {
        return sendJson(res, 200, loadMcpConfig(loadAideProject(projectDir)));
      }

      if (pathname === "/api/mcp/tools" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { server?: string; allowedTools?: string[] };
        const tools = await listMcpTools(loadAideProject(projectDir), body.server, {
          registry,
          allowedTools: body.allowedTools,
        });
        return sendJson(res, 200, { tools });
      }

      if (pathname === "/api/mcp/call" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          server?: string;
          tool?: string;
          args?: Record<string, unknown>;
          agentId?: string;
          allowedTools?: string[];
        };
        if (!body.server || !body.tool) return sendJson(res, 400, { error: "server and tool are required" });
        const result = await callMcpTool(loadAideProject(projectDir), body.server, body.tool, body.args ?? {}, {
          registry,
          agentId: body.agentId,
          allowedTools: body.allowedTools,
        });
        return sendJson(res, result.allowed ? 200 : 403, result);
      }

      if (pathname === "/api/assistant/tools" && req.method === "GET") {
        return sendJson(res, 200, {
          tools: registry.listAssistantTools().map((t) => ({
            name: t.name,
            category: t.category,
            description: t.description,
            parameters: t.parameters,
          })),
          policyGates: registry.listPolicyGates().map((g) => ({
            id: g.id,
            description: g.description ?? "",
          })),
        });
      }

      if (pathname === "/api/assistant/tools/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          toolName?: string;
          args?: Record<string, unknown>;
          agentId?: string;
        };
        if (!body.toolName) return sendJson(res, 400, { error: "toolName is required" });
        const project = loadAideProject(projectDir);
        const result = await executeGatedTool(project, body.toolName, body.args ?? {}, {
          registry,
          agentId: body.agentId,
        });
        return sendJson(res, result.allowed ? 200 : 403, result);
      }

      if (pathname === "/api/chat/sessions" && req.method === "GET") {
        return sendJson(res, 200, { sessions: listChatSessions(projectDir) });
      }

      if (pathname.startsWith("/api/chat/sessions/") && req.method === "GET") {
        const sessionId = decodeURIComponent(pathname.slice("/api/chat/sessions/".length));
        return sendJson(res, 200, { sessionId, entries: loadChatSession(projectDir, sessionId) });
      }

      if (pathname === "/api/chat/stream" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          message?: string;
          sessionId?: string;
          modelId?: string;
          agentId?: string;
          useTools?: boolean;
          images?: ChatImageAttachment[];
          activeFiles?: string[];
        };
        const project = loadAideProject(projectDir);
        const ac = new AbortController();
        req.on("close", () => ac.abort());

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });

        try {
          for await (const ev of streamAssistantChat(project, {
            message: body.message ?? "",
            sessionId: body.sessionId,
            modelId: body.modelId,
            agentId: body.agentId,
            useTools: body.useTools === true,
            images: body.images,
            activeFiles: body.activeFiles,
            signal: ac.signal,
            registry,
          })) {
            res.write(`data: ${JSON.stringify(ev)}\n\n`);
          }
        } catch (err) {
          res.write(`data: ${JSON.stringify({ type: "error", message: describeError(err) })}\n\n`);
        }
        res.end();
        return;
      }

      if (pathname === "/api/harness" && req.method === "POST") {
        const body = JSON.parse(await readBody(req)) as {
          messages: ChatMessage[];
          modelId?: string;
          useTools?: boolean;
        };
        try {
          return sendJson(res, 200, await runHarness(loadAideProject(projectDir), body.messages, body));
        } catch (err) {
          return sendJson(res, 502, { error: describeError(err) });
        }
      }

      if (pathname === "/api/process/checkpoint" && req.method === "POST") {
        try {
          return sendJson(res, 200, processCheckpoint(projectDir, JSON.parse(await readBody(req))));
        } catch (error) {
          return sendJson(res, 409, { error: describeError(error) });
        }
      }

      if (pathname === "/api/process/model" && req.method === "POST") {
        const body = JSON.parse(await readBody(req));
        if (!body || typeof body.prompt !== "string" || !body.prompt.trim() ||
            body.prompt.length > 4096 || !body.state || typeof body.state !== "object" ||
            Array.isArray(body.state) || typeof body.modelId !== "string") {
          return sendJson(res, 400, { error: "Expected a model ID, prompt and state object" });
        }
        const project = loadAideProject(projectDir);
        const matches = (project.manifest.models ?? []).filter(m => m.id === body.modelId);
        const model = matches[0];
        // Pin the reviewed destination. Never fall back to the first project model.
        if (matches.length !== 1 || !model || model.provider !== body.provider ||
            model.model !== body.model || (model.endpoint ?? "") !== body.endpoint ||
            (model.capabilities?.length && !model.capabilities.includes("chat"))) {
          return sendJson(res, 409, { error: "Model missing, changed or unavailable for chat. Reopen the diagram." });
        }
        const state = JSON.stringify(body.state);
        if (Buffer.byteLength(state) > 128_000) return sendJson(res, 413, { error: "Model input exceeds 128 KB" });
        try {
          const result = await chat(project, model, [
            { role: "system", content: body.prompt },
            { role: "user", content: state },
          ]);
          if (typeof result.content !== "string" || !result.content.trim() || result.toolCalls.length) {
            return sendJson(res, 502, { error: "Expected a nonempty text response without tool calls" });
          }
          return sendJson(res, 200, {
            modelId: model.id, model: model.model, provider: model.provider,
            content: result.content, latencyMs: result.latencyMs,
            inputTokens: result.inputTokens || null, outputTokens: result.outputTokens || null,
          });
        } catch {
          return sendJson(res, 502, { error: "Model call failed. Check provider availability, credentials and network policy." });
        }
      }

      if (pathname === "/api/agent/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          agentId?: string;
          input?: Record<string, unknown>;
          sandbox?: boolean;
          stream?: boolean;
        };
        if (body.sandbox !== undefined && typeof body.sandbox !== "boolean")
          return sendJson(res, 400, { error: "Invalid sandbox option" });
        const project = loadAideProject(projectDir);
        const send = (frame: unknown) => {
          if (!res.destroyed) res.write(JSON.stringify(frame) + "\n");
        };
        const run = runAgentGraph(project, body.agentId, body.input ?? {}, 30_000, {
          sandbox: body.sandbox,
          onLog: body.stream ? (log) => send({ log }) : undefined,
        });
        if (!body.stream) return sendJson(res, 200, await run);
        res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
        try {
          send({ result: await run });
        } catch (err) {
          send({ error: String(err) });
        }
        return res.end();
      }

      if (pathname === "/api/graph" && req.method === "PUT") {
        const graph = JSON.parse(await readBody(req)) as AgentGraph;
        const updatedSource = writeAgentGraphToDisk(projectDir, graph);
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, { ok: true, updatedSource, project });
      }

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

      if (pathname === "/api/search" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          query?: string;
          regex?: boolean;
          caseSensitive?: boolean;
          includeGlob?: string;
          excludeGlob?: string;
          buffers?: Record<string, string>;
        };
        return sendJson(res, 200, searchProject(projectDir, body.query ?? "", body));
      }

      if (pathname === "/api/replace" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          query: string;
          replacement: string;
          regex?: boolean;
          caseSensitive?: boolean;
          includeGlob?: string;
          excludeGlob?: string;
          dryRun?: boolean;
        };
        return sendJson(res, 200, replaceInProject(projectDir, body.query ?? "", body.replacement ?? "", body));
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

      if (pathname === "/api/approvals" && req.method === "GET") {
        const status = urlObj.searchParams.get("status") as "pending" | "approved" | "rejected" | "edited" | "expired" | null;
        const queue = new ApprovalQueue(projectDir);
        return sendJson(res, 200, {
          approvals: queue.listApprovals(status ?? undefined).map((item) => ({
            ...item,
            resumable: hasFlowCheckpoint(projectDir, item.id),
          })),
        });
      }

      if (pathname === "/api/approvals" && req.method === "POST") {
        const body = JSON.parse(await readBody(req));
        const queue = new ApprovalQueue(projectDir);
        return sendJson(res, 200, queue.requestApproval(body));
      }

      if (pathname === "/api/approvals/decide" && req.method === "POST") {
        const { id, ...decision } = JSON.parse(await readBody(req));
        const queue = new ApprovalQueue(projectDir);
        return sendJson(res, 200, queue.decideApproval(id, decision));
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

      if (pathname === "/api/context/catalog" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, {
          catalog: listContextCatalog(project),
          rules: loadProjectRules(projectDir),
          subAgents: loadSubAgents(projectDir),
        });
      }

      if (pathname === "/api/context/resolve" && req.method === "POST") {
        const project = loadAideProject(projectDir);
        const { prompt } = JSON.parse(await readBody(req)) as { prompt?: string };
        return sendJson(res, 200, resolveContextMentions(project, prompt ?? ""));
      }

      if (pathname === "/api/context/hash-resolve" && req.method === "POST") {
        const project = loadAideProject(projectDir);
        const { prompt, activeFile } = JSON.parse(await readBody(req)) as { prompt?: string; activeFile?: string };
        return sendJson(res, 200, await resolveHashContext(project, prompt ?? "", { activeFile }));
      }

      if (pathname === "/api/index/query" && req.method === "POST") {
        const { query, limit } = JSON.parse(await readBody(req)) as { query?: string; limit?: number };
        const idx = new CodebaseIndex(projectDir);
        return sendJson(res, 200, { hits: idx.query(query ?? "", limit ?? 8) });
      }

      if (pathname === "/api/solo/run" && req.method === "POST") {
        const project = loadAideProject(projectDir);
        const { brief, requireApproval } = JSON.parse((await readBody(req)) || "{}") as {
          brief?: string;
          requireApproval?: boolean;
        };
        return sendJson(res, 200, await runSoloFdeMode(project, brief ?? "Verify client delivery readiness", { requireApproval }));
      }

      if (pathname === "/api/flow/resume" && req.method === "POST") {
        const { approvalId } = JSON.parse(await readBody(req));
        const result = resumeFlow(loadAideProject(projectDir), approvalId);
        return sendJson(res, result.approvalId ? 202 : 200, result);
      }

      if (pathname === "/api/flow/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          flowId: string;
          simulate?: boolean;
          payload?: Record<string, unknown>;
        };
        const project = loadAideProject(projectDir);
        const result = runFlow(project, body.flowId, body.payload ?? {}, { simulate: body.simulate === true, queueApprovals: true });
        return sendJson(res, result.approvalId ? 202 : 200, result);
      }

      if (pathname === "/api/hooks/trigger" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          event: HookEventName;
          payload?: Record<string, unknown>;
        };
        const project = loadAideProject(projectDir);
        const results = await triggerHooks(
          project,
          body.event,
          body.payload ?? {},
          registry
        );
        return sendJson(res, 200, { results });
      }

      if (pathname === "/api/deploy/pack" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          targetId?: string;
          force?: boolean;
        };
        const project = loadAideProject(projectDir);
        const result = await packDeployBundle(project, body.targetId, {
          force: body.force,
        });
        return sendJson(res, 200, result);
      }

      // --- Model Gateway (#106) ---
      if (pathname === "/api/gateway/config" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, loadGatewayConfig(project));
      }

      if (pathname === "/api/gateway/config" && req.method === "PUT") {
        const body = JSON.parse((await readBody(req)) || "{}") as GatewayConfig;
        const savedPath = saveGatewayConfig(projectDir, body);
        return sendJson(res, 200, { ok: true, savedPath, config: body });
      }

      if (pathname === "/api/gateway/usage" && req.method === "GET") {
        const daysParam = urlObj.searchParams.get("days");
        const days = daysParam ? Number(daysParam) : undefined;
        return sendJson(res, 200, {
          usage: summarizeGatewayUsage(projectDir, days),
          cache: getGatewayCacheStats(projectDir),
        });
      }

      if (pathname === "/api/gateway/cache/clear" && req.method === "POST") {
        return sendJson(res, 200, { cleared: clearGatewayCache(projectDir) });
      }

      if (pathname === "/api/gateway/resolve" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          taskType?: string;
          sensitivity?: GatewaySensitivity;
          inputChars?: number;
        };
        const project = loadAideProject(projectDir);
        const cfg = loadGatewayConfig(project);
        return sendJson(res, 200, resolveGatewayRoute(project, cfg, body));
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

      // --- Inline AI Editing (#107) ---
      if (pathname === "/api/inline-edit/list" && req.method === "GET") {
        return sendJson(res, 200, { changeSets: listInlineEditChangeSets(projectDir) });
      }

      if (pathname === "/api/inline-edit/propose" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          action?: InlineEditAction;
          instruction: string;
          filePath?: string;
          startLine?: number;
          endLine?: number;
          additionalFiles?: string[];
          modelId?: string;
        };
        const project = loadAideProject(projectDir);
        const cs = await proposeInlineEdit(project, {
          action: body.action ?? "edit",
          instruction: body.instruction,
          selection: body.filePath
            ? { filePath: body.filePath, startLine: body.startLine, endLine: body.endLine }
            : undefined,
          additionalFiles: body.additionalFiles,
          modelId: body.modelId,
        });
        return sendJson(res, 200, cs);
      }

      if (pathname === "/api/inline-edit/apply" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          changeSetId: string;
          decisions: InlineEditApplyDecision[];
        };
        return sendJson(res, 200, applyInlineEditChangeSet(projectDir, body.changeSetId, body.decisions));
      }

      if (pathname === "/api/inline-edit/undo" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { changeSetId: string };
        return sendJson(res, 200, undoInlineEditChangeSet(projectDir, body.changeSetId));
      }

      if (pathname === "/api/inline-edit/generate-block" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          language?: "python" | "typescript";
          id: string;
          kind?: string;
          description: string;
          nextNode?: string;
        };
        return sendJson(res, 200, {
          snippet: generateCanvasBlockSnippet(body.language ?? "python", {
            id: body.id,
            kind: body.kind,
            description: body.description,
            nextNode: body.nextNode,
          }),
        });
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

      // --- AutoML & Hyperparameter Search (#132) ---
      if (pathname === "/api/automl/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as AutoMlRequest & {
          exportLanguage?: "python" | "typescript";
          explainRow?: Record<string, number | string>;
        };
        const result = runAutoMlSearch(body);
        saveAutoMlRun(projectDir, result);
        return sendJson(res, 200, {
          result,
          code: exportWinningPipelineCode(result, body.exportLanguage ?? "python"),
          explanation: body.explainRow ? explainAutoMlRow(result, body.explainRow) : undefined,
        });
      }

      // --- Agent Interoperability Protocols (A2A, AG-UI, OpenAPI) (#110) ---
      if (pathname === "/api/protocols/card" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        const agentId = urlObj.searchParams.get("agent") ?? undefined;
        return sendJson(res, 200, generateA2aAgentCard(project, `http://127.0.0.1:${port}`, agentId));
      }

      if (pathname === "/api/protocols/openapi" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        const agentId = urlObj.searchParams.get("agent") ?? undefined;
        return sendJson(res, 200, generateAgentOpenApiSpec(project, `http://127.0.0.1:${port}`, agentId));
      }

      if (pathname === "/api/protocols/widget" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        const agentId = urlObj.searchParams.get("agent") ?? project.manifest.agents[0]?.id ?? "default";
        return sendJson(res, 200, { html: generateEmbeddableChatWidget(`http://127.0.0.1:${port}`, agentId) });
      }

      // --- Database & API Explorer (#108) ---
      if (pathname === "/api/explorer/requests" && req.method === "GET") {
        return sendJson(res, 200, { requests: listSavedHttpRequests(projectDir) });
      }
      if (pathname === "/api/explorer/requests" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as SavedHttpRequest;
        return sendJson(res, 200, { ok: true, savedPath: saveHttpRequest(projectDir, body) });
      }
      if (pathname === "/api/explorer/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { request: SavedHttpRequest; variables?: Record<string, string> };
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await executeHttpRequest(project, body.request, body.variables));
      }
      if (pathname === "/api/explorer/sql" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { sql: string };
        return sendJson(res, 200, { schemas: inspectSqlDdlSchemas(body.sql ?? "") });
      }

      // --- Connected Accounts Hub (#138) ---
      if (pathname === "/api/accounts/providers" && req.method === "GET") {
        return sendJson(res, 200, { providers: SUPPORTED_ACCOUNT_PROVIDERS });
      }
      if (pathname === "/api/accounts" && req.method === "GET") {
        return sendJson(res, 200, { accounts: listConnectedAccounts(projectDir) });
      }
      if (pathname === "/api/accounts/connect" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          id: string; provider: string; label: string; accountIdentifier: string; scopes?: string[]; token: string;
        };
        return sendJson(res, 200, connectAccount(projectDir, body));
      }
      if (pathname === "/api/accounts/revoke" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { accountId: string };
        return sendJson(res, 200, revokeConnectedAccount(projectDir, body.accountId));
      }

      // --- Enterprise SSO & RBAC Auth (#137) ---
      if (pathname === "/api/auth/config" && req.method === "GET") {
        return sendJson(res, 200, loadAuthConfig(projectDir));
      }
      if (pathname === "/api/auth/audit" && req.method === "GET") {
        return sendJson(res, 200, { entries: readAuthAuditLog(projectDir) });
      }

      // --- AI Media Studio (#123) ---
      if (pathname === "/api/media/pipelines" && req.method === "GET") {
        return sendJson(res, 200, { pipelines: listMediaPipelines(projectDir) });
      }
      if (pathname === "/api/media/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { pipelineId: string; input?: Record<string, unknown> };
        const spec = listMediaPipelines(projectDir).find((p) => p.id === body.pipelineId);
        if (!spec) return sendJson(res, 404, { error: `Media pipeline "${body.pipelineId}" not found` });
        return sendJson(res, 200, runMediaPipeline(projectDir, spec, body.input ?? {}));
      }

      // --- AIDE Hub & Marketplace (#114) ---
      if (pathname === "/api/hub/search" && req.method === "GET") {
        const query = urlObj.searchParams.get("q") ?? "";
        const category = (urlObj.searchParams.get("category") ?? undefined) as HubItemCategory | undefined;
        return sendJson(res, 200, { items: searchHubCatalog({ query, category }) });
      }
      if (pathname === "/api/hub/install" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { itemId: string; overwrite?: boolean };
        return sendJson(res, 200, installHubItem(projectDir, body.itemId, { overwrite: body.overwrite }));
      }

      // --- A2UI v1.0 Declarative Agent UI (#A2UI) ---
      if (pathname === "/api/a2ui/catalog" && req.method === "GET") {
        return sendJson(res, 200, { version: "1.0", catalog: DEFAULT_A2UI_CATALOG });
      }
      if (pathname === "/api/a2ui/validate" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { messages: A2uiMessage[] };
        return sendJson(res, 200, validateA2uiMessages(body.messages ?? []));
      }
      if (pathname === "/api/a2ui/preview" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { agentId?: string; input?: Record<string, unknown> };
        const project = loadAideProject(projectDir);
        const runRes = await runAgentGraph(project, body.agentId, body.input ?? {});
        const messages = buildAgentResultA2uiStream(runRes);
        const surfaces = applyA2uiStream(messages);
        const first = [...surfaces.values()][0];
        return sendJson(res, 200, {
          version: "1.0",
          messages,
          html: first ? renderA2uiSurfaceHtml(first) : "",
        });
      }

      // --- AI Storyboard & Video Studio (#AI-Studio) ---
      if (pathname === "/api/storyboard/list" && req.method === "GET") {
        return sendJson(res, 200, { storyboards: listStoryboards(projectDir) });
      }
      if (pathname === "/api/storyboard/create" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Parameters<typeof createStoryboard>[1];
        if (!body.id || !body.title) return sendJson(res, 400, { error: "id and title are required" });
        return sendJson(res, 201, createStoryboard(projectDir, body));
      }
      if (pathname === "/api/storyboard/save" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as StoryboardProject;
        const savedPath = saveStoryboard(projectDir, body);
        return sendJson(res, 200, { ok: true, savedPath, storyboard: loadStoryboard(projectDir, body.id) });
      }
      if (pathname === "/api/storyboard/scene" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          storyboardId: string;
          title: string;
          visualPrompt: string;
          narrationText?: string;
          durationSec?: number;
          cameraMotion?: StoryboardProject["scenes"][number]["cameraMotion"];
          shotType?: StoryboardProject["scenes"][number]["shotType"];
        };
        return sendJson(res, 200, addSceneToStoryboard(projectDir, body.storyboardId, body));
      }
      if (pathname === "/api/storyboard/export" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { storyboardId: string };
        return sendJson(res, 200, exportStoryboardRenderPlan(projectDir, body.storyboardId));
      }
      if (pathname === "/api/storyboard/plugins" && req.method === "GET") {
        return sendJson(res, 200, { plugins: await probeMediaToolchain(projectDir) });
      }
      if (pathname === "/api/storyboard/plugins/install" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { pluginId: string; endpoint?: string };
        return sendJson(res, 200, installMediaToolPlugin(projectDir, body.pluginId, { endpoint: body.endpoint }));
      }

      // --- Plugin SDK & Extension Loader ---
      if (pathname === "/api/plugins/pack" && req.method === "GET") {
        return sendJson(res, 200, { pack: pluginPackStatus(projectDir) });
      }
      if (pathname === "/api/plugins" && req.method === "GET") {
        return sendJson(res, 200, { plugins: discoverPlugins(projectDir) });
      }
      if (pathname === "/api/plugins/init" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          id: string; name?: string; description?: string; template?: PluginTemplateKind;
        };
        if (!body.id) return sendJson(res, 400, { error: "id is required" });
        return sendJson(res, 201, scaffoldPlugin(projectDir, body));
      }
      if (pathname === "/api/plugins/install" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { source?: string };
        if (!body.source) return sendJson(res, 400, { error: "source (local path or git URL) is required" });
        return sendJson(res, 201, installPluginFromSource(projectDir, body.source));
      }
      if (pathname === "/api/plugins/uninstall" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { id?: string };
        if (!body.id) return sendJson(res, 400, { error: "id is required" });
        return sendJson(res, 200, { removed: uninstallPlugin(projectDir, body.id) });
      }

      // --- Webhooks Engine (Inbound + Outbound HMAC-SHA256) ---
      if (pathname === "/api/webhooks" && req.method === "GET") {
        return sendJson(res, 200, {
          config: loadWebhooksConfig(projectDir),
          deliveries: listWebhookDeliveries(projectDir),
        });
      }
      if (pathname === "/api/webhooks/outbound" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          id: string; url: string; events?: string[]; secret?: string;
        };
        if (!body.id || !body.url) return sendJson(res, 400, { error: "id and url are required" });
        return sendJson(
          res,
          201,
          registerOutboundWebhook(projectDir, { id: body.id, url: body.url, events: body.events ?? ["*"] }, body.secret)
        );
      }
      if (pathname === "/api/webhooks/inbound" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          id: string; targetFlowId?: string; secret?: string;
        };
        if (!body.id) return sendJson(res, 400, { error: "id is required" });
        return sendJson(res, 201, registerInboundWebhook(projectDir, { id: body.id, targetFlowId: body.targetFlowId }, body.secret));
      }
      if (pathname === "/api/webhooks/trigger" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { event: string; payload?: Record<string, unknown> };
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, { deliveries: await dispatchOutboundWebhooks(project, body.event ?? "custom", body.payload ?? {}) });
      }
      if (pathname.startsWith("/api/webhooks/in/") && req.method === "POST") {
        const hookId = decodeURIComponent(pathname.slice("/api/webhooks/in/".length));
        const rawBody = await readBody(req);
        const sig = typeof req.headers["x-aide-signature-256"] === "string" ? req.headers["x-aide-signature-256"] : undefined;
        const project = loadAideProject(projectDir);
        const result = handleInboundWebhook(project, hookId, rawBody, sig);
        return sendJson(res, result.status, result);
      }

      // --- Cloud & Database Tunnels (SSH, AWS SSM, GCP IAP, K8s, Cloudflare) ---
      if (pathname === "/api/tunnels/tools" && req.method === "GET") {
        return sendJson(res, 200, { tools: probeCloudTools() });
      }
      if (pathname === "/api/tunnels" && req.method === "GET") {
        return sendJson(res, 200, { tunnels: await listTunnelStatuses(projectDir) });
      }
      if (pathname === "/api/tunnels/add" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as CloudTunnelSpec;
        return sendJson(res, 201, { tunnels: saveCloudTunnel(projectDir, body) });
      }
      if (pathname === "/api/tunnels/start" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { tunnelId: string };
        return sendJson(res, 200, startTunnelProcess(projectDir, body.tunnelId));
      }
      if (pathname === "/api/tunnels/stop" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { tunnelId: string };
        return sendJson(res, 200, { stopped: stopTunnelProcess(body.tunnelId) });
      }
      if (pathname === "/api/tunnels/remove" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { tunnelId: string };
        return sendJson(res, 200, { removed: removeCloudTunnel(projectDir, body.tunnelId) });
      }

      // --- OpenTelemetry GenAI Traces, AGENTS.md Interop & OWASP Red-Team ---
      if (pathname === "/api/traces" && req.method === "GET") {
        return sendJson(res, 200, { traces: listOtlpTraces(projectDir) });
      }
      if (pathname === "/api/agents-md" && req.method === "GET") {
        return sendJson(res, 200, discoverInteropInstructions(projectDir));
      }
      if (pathname === "/api/agents-md/export" && req.method === "POST") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, exportAgentsMd(project));
      }
      if (pathname === "/api/redteam/probes" && req.method === "GET") {
        return sendJson(res, 200, { probes: OWASP_REDTEAM_PROBES });
      }
      if (pathname === "/api/redteam/run" && req.method === "POST") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, runRedTeamSuite(project));
      }

      // --- Edge Deployment, Support Diagnostics & Headless Jobs (#115, #116, #117) ---
      if (pathname === "/api/edge/presets" && req.method === "GET") {
        return sendJson(res, 200, { presets: EDGE_TARGET_PRESETS });
      }
      if (pathname === "/api/edge/pack" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const targetId = String(body.targetId ?? "") as EdgeTargetPresetId;
        const project = loadAideProject(projectDir);
        return sendJson(
          res,
          200,
          buildEdgeDeploymentPackage(project, targetId, {
            modelOverride: typeof body.model === "string" ? body.model : undefined,
          })
        );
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
      if (pathname === "/api/jobs" && req.method === "GET") {
        return sendJson(res, 200, { jobs: listHeadlessJobs(projectDir) });
      }

      // --- Local Model Manager (#105), Multi-turn Evals (#103) & Schedules (#86) ---
      if (pathname === "/api/local-models/status" && req.method === "GET") {
        const hardware = inspectLocalHardware();
        const runtimes = await probeLocalRuntimes();
        let models: Awaited<ReturnType<typeof listOllamaModels>> = [];
        if (runtimes.find((r) => r.id === "ollama")?.running) {
          models = await listOllamaModels();
        }
        return sendJson(res, 200, { hardware, runtimes, models, recommended: recommendLocalModels(hardware) });
      }
      if (pathname === "/api/local-models/benchmark" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, await benchmarkOllamaModel(String(body.model ?? "")));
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
      if (pathname === "/api/schedules" && req.method === "GET") {
        const schedules = listSchedules(projectDir).map((s) => ({
          ...s,
          nextRunUtc: getNextCronRun(s.cron).toISOString(),
        }));
        return sendJson(res, 200, { schedules });
      }
      if (pathname === "/api/schedules" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const saved = saveSchedule(projectDir, {
          id: String(body.id ?? `sched_${Date.now()}`),
          name: String(body.name ?? body.id ?? "Scheduled Run"),
          cron: String(body.cron ?? "0 9 * * *"),
          kind: body.kind === "flow" ? "flow" : "agent",
          targetId: String(body.targetId ?? ""),
          enabled: body.enabled !== false,
        });
        return sendJson(res, 200, { schedule: saved, nextRunUtc: getNextCronRun(saved.cron).toISOString() });
      }
      if (pathname === "/api/schedules/run-now" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await runScheduleNow(project, String(body.id ?? "")));
      }
      if (pathname.startsWith("/api/schedules/") && req.method === "DELETE") {
        const id = decodeURIComponent(pathname.slice("/api/schedules/".length));
        return sendJson(res, 200, { removed: removeSchedule(projectDir, id) });
      }

      // --- RAG & Vector Stores (#92, #93), Agent Debugger (#104) & Model Registry (#99) ---
      if (pathname === "/api/rag/providers" && req.method === "GET") {
        return sendJson(res, 200, { providers: SUPPORTED_VECTOR_STORES });
      }
      if (pathname === "/api/rag/collections" && req.method === "GET") {
        return sendJson(res, 200, { collections: listVectorCollections(projectDir) });
      }
      if (pathname === "/api/rag/ingest" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          await ingestRagDocuments(projectDir, String(body.collection ?? "default"), String(body.sourcePath ?? "."), {
            embeddingModel: typeof body.embeddingModel === "string" ? body.embeddingModel : "bge-m3",
            chunkSize: typeof body.chunkSize === "number" ? body.chunkSize : undefined,
          })
        );
      }
      if (pathname === "/api/rag/query" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          {
            hits: await queryRagCollection(projectDir, String(body.collection ?? "default"), String(body.query ?? ""), {
              topK: typeof body.topK === "number" ? body.topK : 5,
            }),
          }
        );
      }
      if (pathname === "/api/debug/sessions" && req.method === "GET") {
        return sendJson(res, 200, { sessions: listDebugSessions(projectDir) });
      }
      if (pathname === "/api/debug/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const project = loadAideProject(projectDir);
        return sendJson(
          res,
          200,
          await startAgentDebugSession(project, {
            agentId: typeof body.agentId === "string" ? body.agentId : undefined,
            input: (body.input as Record<string, unknown>) ?? {},
            breakpoints: Array.isArray(body.breakpoints) ? (body.breakpoints as Array<{ nodeId: string; condition?: string; enabled: boolean }>) : [],
          })
        );
      }
      if (pathname === "/api/registry/models" && req.method === "GET") {
        return sendJson(res, 200, { models: listRegisteredModels(projectDir) });
      }
      if (pathname === "/api/registry/register" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          registerModelVersion(projectDir, {
            name: String(body.name ?? ""),
            version: String(body.version ?? "1.0.0"),
            framework: (body.framework as RegisteredModelVersion["framework"]) ?? "ollama",
            artifactPath: typeof body.artifactPath === "string" ? body.artifactPath : undefined,
            metrics: (body.metrics as Record<string, number>) ?? {},
          })
        );
      }
      if (pathname === "/api/registry/promote" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          promoteModelVersion(
            projectDir,
            String(body.name ?? ""),
            String(body.version ?? ""),
            (body.stage as ModelRegistryStage) ?? "staging",
            String(body.approver ?? "")
          )
        );
      }
      if (pathname === "/api/registry/compare" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          compareModelVersions(projectDir, String(body.name ?? ""), String(body.baselineVersion ?? ""), String(body.candidateVersion ?? ""))
        );
      }
      if (pathname === "/api/registry/serve-config" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const found = listRegisteredModels(projectDir).find((m) => m.name === body.name && m.version === body.version);
        if (!found) return sendJson(res, 404, { error: "Model version not found" });
        return sendJson(res, 200, generateServingManifest(found));
      }

      // --- Fine-Tuning (#100), Local Knowledge Base (#81) & Interactive Learn (#113) ---
      if (pathname === "/api/finetune/scaffold" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          scaffoldFineTuneJob(projectDir, {
            jobId: typeof body.jobId === "string" ? body.jobId : undefined,
            baseModel: String(body.baseModel ?? "qwen2.5-coder:7b"),
            datasetPath: String(body.datasetPath ?? ""),
            method: (body.method as FineTuneMethod) ?? "qlora",
            epochs: typeof body.epochs === "number" ? body.epochs : undefined,
          })
        );
      }
      if (pathname === "/api/kb/articles" && req.method === "GET") {
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const q = parsedUrl.searchParams.get("q") ?? "";
        const tag = parsedUrl.searchParams.get("tag") ?? undefined;
        const articles = q || tag ? searchKnowledgeArticles(projectDir, q, { tag }) : listKnowledgeArticles(projectDir);
        return sendJson(res, 200, { articles });
      }
      if (pathname === "/api/kb/articles" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          saveKnowledgeArticle(projectDir, {
            id: String(body.id ?? `kb-${Date.now()}`),
            title: String(body.title ?? "Untitled"),
            tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
            body: String(body.body ?? ""),
          })
        );
      }
      if (pathname === "/api/kb/sync-rag" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          await syncKnowledgeBaseToRag(projectDir, String(body.collection ?? "knowledge-base"), {
            embeddingModel: typeof body.embeddingModel === "string" ? body.embeddingModel : "bge-m3",
          })
        );
      }
      if (pathname === "/api/learn/playbooks" && req.method === "GET") {
        return sendJson(res, 200, {
          playbooks: BUILTIN_FDE_PLAYBOOKS,
          progress: listPlaybookProgress(projectDir),
        });
      }
      if (pathname === "/api/learn/complete" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, markPlaybookStepComplete(projectDir, String(body.playbookId ?? ""), String(body.stepId ?? "")));
      }

      // --- 10-Feature Batch Endpoints (Prompts, Synthesizer, Memory, Costs, Profile, Changelog, Preflight, Diagram, Backup) ---
      if (pathname === "/api/prompts" && req.method === "GET") {
        return sendJson(res, 200, { prompts: listPromptVersions(projectDir) });
      }
      if (pathname === "/api/prompts" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, savePromptVersion(projectDir, {
          id: String(body.id ?? "prompt"),
          version: String(body.version ?? "1.0.0"),
          template: String(body.template ?? ""),
        }));
      }
      if (pathname === "/api/prompts/diff" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, diffPromptVersions(projectDir, String(body.id ?? ""), String(body.fromVersion ?? ""), String(body.toVersion ?? "")));
      }
      if (pathname === "/api/datasets/synthesize" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, synthesizeEvalDataset(projectDir, { outRelPath: typeof body.outRelPath === "string" ? body.outRelPath : undefined }));
      }
      if (pathname === "/api/memory" && req.method === "GET") {
        const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const agentId = parsedUrl.searchParams.get("agent") ?? "default";
        const q = parsedUrl.searchParams.get("q");
        return sendJson(res, 200, {
          memories: q ? recallAgentMemories(projectDir, agentId, q) : listAgentMemories(projectDir, agentId),
        });
      }
      if (pathname === "/api/memory" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, rememberAgentFact(projectDir, String(body.agentId ?? "default"), { content: String(body.content ?? "") }));
      }
      if (pathname === "/api/costs/summary" && req.method === "GET") {
        return sendJson(res, 200, summarizeCostLedger(projectDir));
      }
      if (pathname === "/api/profile/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await profileAgentExecution(project, { agentId: typeof body.agentId === "string" ? body.agentId : undefined }));
      }
      if (pathname === "/api/git/changelog" && req.method === "GET") {
        return sendJson(res, 200, generateGitReleaseNotes(projectDir));
      }
      if (pathname === "/api/support/preflight" && req.method === "GET") {
        return sendJson(res, 200, await runEnvironmentPreflight());
      }
      if (pathname === "/api/design/diagram" && req.method === "POST") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, generateProjectArchitectureDiagram(project));
      }
      if (pathname === "/api/backup/create" && req.method === "POST") {
        const resBackup = createWorkspaceBackup(projectDir);
        return sendJson(res, 200, { backupPath: resBackup.backupPath, fileCount: resBackup.snapshot.fileCount, manifestSha256: resBackup.snapshot.manifestSha256 });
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
      if (pathname === "/api/models/structured-validate" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, validateStructuredOutput(String(body.rawText ?? ""), (body.schema ?? {}) as Record<string, unknown>));
      }
      if (pathname === "/api/secrets/audit" && req.method === "GET") {
        return sendJson(res, 200, auditSecretRotations(projectDir));
      }
      if (pathname === "/api/security/licenses" && req.method === "GET") {
        return sendJson(res, 200, scanProjectDependencies(projectDir));
      }
      if (pathname === "/api/chat/export" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          exportConversationTranscript(
            Array.isArray(body.messages) ? (body.messages as Array<{ role: "user" | "assistant" | "system" | "tool"; content: string }>) : [],
            (body.format as "markdown" | "html" | "sft-jsonl") ?? "markdown"
          )
        );
      }
      if (pathname === "/api/env" && req.method === "GET") {
        return sendJson(res, 200, { environments: listEnvironmentProfiles(projectDir) });
      }
      if (pathname === "/api/webhooks/sign" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, createSignedWebhookPayload(String(body.payload ?? "{}"), String(body.secret ?? "")));
      }
      if (pathname === "/api/project/health" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, analyzeProjectHealth(project));
      }
      if (pathname === "/api/protocols/openapi-tools" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, generateToolsFromOpenApiSpec(String(body.spec ?? "{}")));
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
      if (pathname === "/api/rag/grounding" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          verifyAnswerGrounding(String(body.answer ?? ""), Array.isArray(body.sources) ? body.sources.map(String) : [])
        );
      }
      if (pathname === "/api/dag/plan" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, planTaskDag(Array.isArray(body.tasks) ? (body.tasks as Array<{ id: string; dependsOn?: string[] }>) : []));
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
      if (pathname === "/api/infra/compose" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, { yaml: generateDockerCompose(project, { includeOllama: true }) });
      }
      if (pathname === "/api/infra/k8s" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, { yaml: generateKubernetesManifests(project) });
      }
      if (pathname === "/api/infra/ci" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, { yaml: generateAideCiWorkflow(project.manifest.name) });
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
      if (pathname === "/api/data/readability" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, analyzeTextReadability(String(body.text ?? "")));
      }
      if (pathname === "/api/data/jsonl-check" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          validateJsonlDataset(String(body.raw ?? ""), Array.isArray(body.requiredKeys) ? body.requiredKeys.map(String) : [])
        );
      }

      // --- Features 61–80: Conversation, Code Audit, Tabular, Git Insights ---
      if (pathname === "/api/chat/compact" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          compactConversation(Array.isArray(body.messages) ? (body.messages as Array<{ role: "system" | "user" | "assistant" | "tool"; content: string }>) : [], {
            keepLast: typeof body.keepLast === "number" ? body.keepLast : undefined,
          })
        );
      }
      if (pathname === "/api/nlp/analyze" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const text = String(body.text ?? "");
        return sendJson(res, 200, {
          entities: extractEntities(text),
          intent: Array.isArray(body.intents) ? classifyIntent(text, body.intents as Array<{ id: string; keywords: string[] }>) : undefined,
        });
      }
      if (pathname === "/api/prompts/lint" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          lintPromptTemplate(String(body.template ?? ""), {
            providedVariables: Array.isArray(body.variables) ? body.variables.map(String) : undefined,
          })
        );
      }
      if (pathname === "/api/audit/diff" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, { findings: scanDiffForSecrets(String(body.diff ?? "")) });
      }
      if (pathname === "/api/audit/dockerfile" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, lintDockerfile(String(body.dockerfile ?? "")));
      }
      if (pathname === "/api/data/csv-profile" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const rows = parseCsvRecords(String(body.csv ?? ""));
        return sendJson(res, 200, { rows: rows.length, columns: profileColumns(rows) });
      }
      if (pathname === "/api/ml/classification-report" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          buildClassificationReport(
            Array.isArray(body.actual) ? body.actual.map(String) : [],
            Array.isArray(body.predicted) ? body.predicted.map(String) : []
          )
        );
      }
      if (pathname === "/api/git/panel" && req.method === "POST") {
        const body = JSON.parse(await readBody(req));
        return sendJson(res, 200, await gitPanel(projectDir, body));
      }
      if (pathname === "/api/git/insights" && req.method === "GET") {
        return sendJson(res, 200, {
          hotspots: computeGitHotspots(projectDir, { top: 10 }),
          contributors: computeContributorStats(projectDir),
        });
      }
      if (pathname === "/api/git/commit-lint" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, lintConventionalCommit(String(body.message ?? "")));
      }

      // --- Features 81–100: Operations Snapshot, Tree Stats, Env Example, Waivers, BM25 ---
      if (pathname === "/api/ops/snapshot" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, await getStudioOpsSnapshot(project));
      }
      if (pathname === "/api/project/tree-stats" && req.method === "GET") {
        return sendJson(res, 200, analyzeProjectTree(projectDir));
      }
      if (pathname === "/api/project/env-example" && req.method === "GET") {
        return sendJson(res, 200, generateEnvExample(projectDir));
      }
      if (pathname === "/api/config/convert" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, { output: convertStructuredConfig(String(body.raw ?? ""), body.to === "yaml" ? "yaml" : "json") });
      }
      if (pathname === "/api/rag/bm25" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          { hits: searchBm25(Array.isArray(body.docs) ? (body.docs as Array<{ id: string; text: string }>) : [], String(body.query ?? "")) }
        );
      }
      if (pathname === "/api/governance/waivers" && req.method === "GET") {
        return sendJson(res, 200, { waivers: listActiveWaivers(projectDir) });
      }

      // --- Real-Time Collaborative Editing (Google Docs-style over SSE) ---
      if (pathname === "/api/collab/stream" && req.method === "GET") {
        const peerId = urlObj.searchParams.get("peerId") ?? undefined;
        const name = urlObj.searchParams.get("name") ?? undefined;
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        const peer = collab.joinPeer({ peerId, name });
        res.write(`data: ${JSON.stringify({ type: "presence.snapshot", peer, peers: collab.listPeers() })}\n\n`);
        const unsub = collab.subscribe((ev) => {
          try {
            res.write(`data: ${JSON.stringify(ev)}\n\n`);
          } catch {
            // client closed
          }
        });
        const hb = setInterval(() => {
          try {
            res.write(": ping\n\n");
          } catch {
            clearInterval(hb);
          }
        }, 20_000);
        req.on("close", () => {
          clearInterval(hb);
          unsub();
          collab.leavePeer(peer.peerId);
        });
        return;
      }
      if (pathname === "/api/collab/peers" && req.method === "GET") {
        return sendJson(res, 200, { peers: collab.listPeers() });
      }
      if (pathname === "/api/collab/join" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const peer = collab.joinPeer({
          peerId: typeof body.peerId === "string" ? body.peerId : undefined,
          name: typeof body.name === "string" ? body.name : undefined,
        });
        return sendJson(res, 200, { peer, peers: collab.listPeers() });
      }
      if (pathname === "/api/collab/cursor" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const peer = collab.updateCursor(String(body.peerId ?? ""), {
          activeFile: typeof body.activeFile === "string" ? body.activeFile : undefined,
          cursorLine: typeof body.cursorLine === "number" ? body.cursorLine : undefined,
          cursorCol: typeof body.cursorCol === "number" ? body.cursorCol : undefined,
          selectionEndLine: typeof body.selectionEndLine === "number" ? body.selectionEndLine : undefined,
          selectionEndCol: typeof body.selectionEndCol === "number" ? body.selectionEndCol : undefined,
        });
        return sendJson(res, 200, { peer, peers: collab.listPeers() });
      }
      if (pathname === "/api/collab/follow" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const peer = collab.setFollowTarget(
          String(body.peerId ?? ""),
          typeof body.targetPeerId === "string" ? body.targetPeerId : null
        );
        return sendJson(res, 200, { peer, peers: collab.listPeers() });
      }
      if (pathname === "/api/collab/edit" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const result = collab.applyEdit({
          relPath: String(body.relPath ?? ""),
          content: String(body.content ?? ""),
          baseRevision: typeof body.baseRevision === "number" ? body.baseRevision : undefined,
          peerId: String(body.peerId ?? "anonymous"),
          peerName: typeof body.peerName === "string" ? body.peerName : undefined,
        });
        return sendJson(res, 200, result);
      }
      if (pathname === "/api/collab/leave" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, { left: collab.leavePeer(String(body.peerId ?? "")) });
      }

      // --- Time-Travel Session DVR ---
      if (pathname === "/api/dvr/sessions" && req.method === "GET") {
        return sendJson(res, 200, {
          activeSessionId: collab.getDvrSessionId(),
          sessions: listDvrSessions(projectDir),
        });
      }
      if (pathname === "/api/dvr/attach" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const sid = typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : null;
        collab.attachDvr(sid);
        return sendJson(res, 200, { activeSessionId: collab.getDvrSessionId() });
      }
      if (pathname === "/api/dvr/record" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const sid = String(body.sessionId ?? collab.getDvrSessionId() ?? "studio-live");
        const frame = recordDvrFrame(projectDir, sid, {
          kind: (body.kind as "edit" | "cursor" | "agent_step" | "checkpoint" | "mission" | "follow") ?? "checkpoint",
          actor: String(body.actor ?? "user"),
          relPath: typeof body.relPath === "string" ? body.relPath : undefined,
          line: typeof body.line === "number" ? body.line : undefined,
          col: typeof body.col === "number" ? body.col : undefined,
          content: typeof body.content === "string" ? body.content : undefined,
          summary: String(body.summary ?? "Recorded DVR checkpoint"),
          meta: typeof body.meta === "object" && body.meta ? (body.meta as Record<string, unknown>) : undefined,
        });
        return sendJson(res, 200, { sessionId: sid, frame });
      }
      if (pathname === "/api/dvr/scrub" && req.method === "GET") {
        const sid = urlObj.searchParams.get("sessionId") ?? "";
        const atParam = urlObj.searchParams.get("at");
        const at = atParam !== null ? Number(atParam) : undefined;
        return sendJson(res, 200, scrubDvrSession(projectDir, sid, at));
      }
      if (pathname === "/api/dvr/diff" && req.method === "GET") {
        const sid = urlObj.searchParams.get("sessionId") ?? "";
        const from = Number(urlObj.searchParams.get("from") ?? 0);
        const to = Number(urlObj.searchParams.get("to") ?? 0);
        const relPath = urlObj.searchParams.get("relPath") ?? "";
        return sendJson(res, 200, diffDvrFrames(projectDir, sid, from, to, relPath));
      }
      if (pathname === "/api/dvr/export" && req.method === "GET") {
        const sid = urlObj.searchParams.get("sessionId") ?? "";
        return sendJson(res, 200, { sessionId: sid, markdown: exportDvrMarkdown(projectDir, sid) });
      }

      // --- A2UI Generative Canvas Widgets ---
      if (pathname === "/api/a2ui/surfaces" && req.method === "GET") {
        return sendJson(res, 200, { surfaces: listA2UISurfaces(projectDir) });
      }
      if (pathname === "/api/a2ui/surfaces" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const check = validateA2UISurface(body);
        if (!check.valid) return sendJson(res, 400, check);
        const saved = saveA2UISurface(projectDir, body);
        return sendJson(res, 200, { surface: saved });
      }
      if (pathname === "/api/a2ui/extract" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const extracted = extractA2UIFromText(String(body.text ?? ""));
        const saved = extracted.surfaces.map((s) => saveA2UISurface(projectDir, s));
        return sendJson(res, 200, { surfaces: saved, errors: extracted.errors });
      }
      if (pathname === "/api/a2ui/action" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const resAction = submitA2UIAction(projectDir, {
          surfaceId: String(body.surfaceId ?? ""),
          actionId: String(body.actionId ?? "submit"),
          actor: typeof body.actor === "string" ? body.actor : undefined,
          values: typeof body.values === "object" && body.values ? (body.values as Record<string, unknown>) : {},
        });
        return sendJson(res, 200, resAction);
      }

      // --- v0.9.0 Wave 1: Model Arena, Router, Firewall, Diff Review, Blast Radius, Voice & Mobile Pairing ---
      if (pathname === "/api/arena/leaderboard" && req.method === "GET") {
        return sendJson(res, 200, { leaderboard: getArenaLeaderboard(projectDir) });
      }
      if (pathname === "/api/arena/vote" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          recordArenaVote(projectDir, {
            winner: String(body.winner ?? ""),
            loser: String(body.loser ?? ""),
            tie: Boolean(body.tie),
          })
        );
      }
      if (pathname === "/api/arena/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const models = Array.isArray(body.models) ? body.models.map(String) : ["aide-slm:latest"];
        return sendJson(
          res,
          200,
          await runModelArena(projectDir, { prompt: String(body.prompt ?? ""), models })
        );
      }
      if (pathname === "/api/router/select" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          routeModelRequest({
            prompt: String(body.prompt ?? ""),
            complexity: body.complexity as "trivial" | "standard" | "deep" | undefined,
            requireLocal: Boolean(body.requireLocal),
            maxLatencyMs: typeof body.maxLatencyMs === "number" ? body.maxLatencyMs : undefined,
          })
        );
      }
      if (pathname === "/api/firewall/scan" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, inspectPromptSecurity(String(body.prompt ?? "")));
      }
      if (pathname === "/api/git/review-diff" && req.method === "GET") {
        return sendJson(res, 200, reviewGitDiff({ rootDir: projectDir }));
      }
      if (pathname === "/api/code/blast-radius" && req.method === "GET") {
        const file = urlObj.searchParams.get("file") ?? "";
        return sendJson(res, 200, analyzeBlastRadius(projectDir, file));
      }
      if (pathname === "/api/voice/parse" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, parseVoiceCommand(String(body.text ?? "")));
      }
      if (pathname === "/api/mobile/pair" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const studioUrl = typeof body.studioUrl === "string" ? body.studioUrl : `http://${req.headers.host ?? "127.0.0.1:4310"}`;
        return sendJson(
          res,
          200,
          createMobilePairingToken({ studioUrl, secret: token })
        );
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
      if (pathname === "/api/events/inspect" && req.method === "GET") {
        const query = urlObj.searchParams.get("query") ?? "";
        const limit = Number(urlObj.searchParams.get("limit") ?? 50);
        return sendJson(res, 200, { events: inspectLiveEvents(projectDir, { query, limit }) });
      }

      // --- v0.9.0 Wave 4: Multi-Repo Federation & Regression Watchdog ---
      if (pathname === "/api/federation" && req.method === "GET") {
        return sendJson(res, 200, { repos: listFederatedRepos(projectDir) });
      }
      if (pathname === "/api/federation" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          registerFederatedRepo(projectDir, String(body.path ?? ""), typeof body.name === "string" ? body.name : undefined)
        );
      }
      if (pathname === "/api/federation/search" && req.method === "GET") {
        const q = urlObj.searchParams.get("q") ?? "";
        return sendJson(res, 200, { hits: searchFederatedWorkspaces(projectDir, q) });
      }
      if (pathname === "/api/watchdog" && req.method === "GET") {
        return sendJson(res, 200, runRegressionWatchdog(projectDir));
      }

      // --- v1.0.0 Wave 1: Integrated Terminal (#66), Rules/Skills Editor (#127), Preferences & i18n (#69/#70) ---
      if (pathname === "/api/terminal/exec" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          execProjectTerminalCommand(projectDir, {
            command: String(body.command ?? ""),
            trusted: Boolean(body.trusted),
            timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
          })
        );
      }
      if (pathname === "/api/agent-context" && req.method === "GET") {
        return sendJson(res, 200, { files: listAgentContextFiles(projectDir) });
      }
      if (pathname === "/api/agent-context" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        try {
          const saved = saveAgentContextFile(projectDir, String(body.relPath ?? ""), String(body.content ?? ""));
          return sendJson(res, 200, { file: saved });
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }
      if (pathname === "/api/i18n" && req.method === "GET") {
        const loc = urlObj.searchParams.get("locale") ?? "en";
        const dict = I18N_CATALOG[loc as keyof typeof I18N_CATALOG] ?? I18N_CATALOG.en;
        return sendJson(res, 200, { locale: loc in I18N_CATALOG ? loc : "en", locales: Object.keys(I18N_CATALOG), strings: dict });
      }

      // --- v1.0.0 Wave 2: Auto-Retrain SLM, Browser Agent, Voice Runtimes (#109) & HITL Bridges ---
      if (pathname === "/api/retrain/plan" && req.method === "GET") {
        return sendJson(res, 200, planSlmAutoRetrain(projectDir));
      }
      if (pathname === "/api/browser/probe" && req.method === "GET") {
        return sendJson(res, 200, probeBrowserAgentRuntime());
      }
      if (pathname === "/api/voice/runtimes" && req.method === "GET") {
        return sendJson(res, 200, probeLocalVoiceRuntimes());
      }
      if (pathname === "/api/approvals/bridge-payload" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const channel = String(body.channel ?? "slack");
        const base = {
          approvalId: String(body.approvalId ?? "apr_1"),
          title: String(body.title ?? "Release Approval"),
          summary: String(body.summary ?? "Review required"),
          callbackBaseUrl: String(body.callbackBaseUrl ?? `http://${req.headers.host ?? "127.0.0.1:4310"}`),
          signingSecret: token,
        };
        const payload =
          channel === "discord"
            ? buildDiscordApprovalPayload(base)
            : channel === "telegram"
            ? buildTelegramApprovalPayload({ ...base, chatId: String(body.chatId ?? "0") })
            : buildSlackApprovalPayload(base);
        return sendJson(res, 200, { channel, payload });
      }

      // --- v1.0.0 Live Canvas SSE (#59), Flow Editor (#74), Project Catalog (#97) & Classical AutoML (#98) ---
      if (pathname === "/api/canvas/run-stream" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const project = loadAideProject(projectDir);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        await streamAgentGraphExecution(project, {
          agentId: typeof body.agentId === "string" ? body.agentId : undefined,
          input: typeof body.input === "object" && body.input ? (body.input as Record<string, unknown>) : {},
          onEvent: (ev) => {
            res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
          },
        });
        res.end();
        return;
      }
      if (pathname === "/api/flows/edit" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const op = String(body.op ?? "add");
        const relPath = String(body.relPath ?? "");
        if (op === "remove") {
          return sendJson(res, 200, removeFlowStep(projectDir, relPath, String(body.stepId ?? "")));
        }
        return sendJson(
          res,
          200,
          addFlowStep(
            projectDir,
            relPath,
            body.step as { id: string; type: string; name?: string; next?: string | string[]; params?: Record<string, unknown> },
            typeof body.afterStepId === "string" ? body.afterStepId : undefined
          )
        );
      }
      if (pathname === "/api/catalog/project-types" && req.method === "GET") {
        return sendJson(res, 200, { catalog: PROJECT_TYPE_CATALOG });
      }
      if (pathname === "/api/onboarding/readiness" && req.method === "GET") {
        return sendJson(res, 200, evaluateOnboardingReadiness(projectDir));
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
      if (pathname === "/api/research/notebook" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          createResearchNotebook(projectDir, {
            id: String(body.id ?? "default"),
            title: String(body.title ?? "Research Notebook"),
            sourceFiles: Array.isArray(body.sourceFiles) ? body.sourceFiles.map(String) : [],
          })
        );
      }
      if (pathname === "/api/research/query" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, queryResearchNotebook(projectDir, String(body.notebookId ?? "default"), String(body.question ?? "")));
      }
      if (pathname === "/api/deploy/cloudflare" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, generateCloudflareWorkerTarget(projectDir, { workerName: typeof body.workerName === "string" ? body.workerName : undefined }));
      }
      if (pathname === "/api/import/framework" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, importExternalAgentFramework(String(body.sourceCode ?? ""), typeof body.entryFile === "string" ? body.entryFile : "agent.py"));
      }
      if (pathname === "/api/studio/state" && req.method === "GET") {
        return sendJson(res, 200, loadStudioUserState(projectDir));
      }
      if (pathname === "/api/studio/state" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, saveStudioUserState(projectDir, body as never));
      }

      // --- v1.0.0 MCP Server 2026-07-28 (#39/#29), Debug Pins (#38), Remote Tunnel (#42), Governance Sync (#55) & Discovery (#28) ---
      if (pathname === "/api/mcp/rpc" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { jsonrpc?: string; id?: unknown; method: string; params?: Record<string, unknown> };
        return sendJson(res, 200, handleAideMcpJsonRpc(projectDir, body));
      }
      if (pathname === "/api/debug/pins" && req.method === "GET") {
        return sendJson(res, 200, { pins: listPinnedSteps(projectDir) });
      }
      if (pathname === "/api/debug/pins" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        if (body.clear) return sendJson(res, 200, { cleared: clearPinnedStep(projectDir, String(body.nodeId ?? "")) });
        return sendJson(res, 200, pinStepOutput(projectDir, String(body.nodeId ?? ""), body.output, typeof body.note === "string" ? body.note : undefined));
      }
      if (pathname === "/api/remote/tunnel" && req.method === "GET") {
        return sendJson(res, 200, { probe: probeCloudflared(), spec: buildCloudflareTunnelSpec(port) });
      }
      if (pathname === "/api/governance/sync" && req.method === "GET") {
        const fw = (urlObj.searchParams.get("framework") ?? "EU-AI-ACT") as "NIST-AI-RMF" | "EU-AI-ACT" | "ISO-42001";
        return sendJson(res, 200, exportGovernanceSyncPayload(projectDir, fw));
      }
      if (pathname === "/api/discover/scan" && req.method === "POST") {
        return sendJson(res, 200, scanClientSystemDiscovery(projectDir));
      }

      // --- Daath AI Ecosystem: Ayllu + Chaski + AI-Native-Protocol (ANP) + Idea-to-Project ---
      if (pathname === "/api/ecosystem/ayllu/discussions" && req.method === "GET") {
        return sendJson(res, 200, { discussions: listAylluDiscussions(projectDir) });
      }
      if (pathname === "/api/ecosystem/ayllu/discussions" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        if (typeof body.discussionId === "string") {
          return sendJson(
            res,
            200,
            postAylluMessage(projectDir, body.discussionId, {
              sender: String(body.sender ?? "user"),
              role: body.role as never,
              content: String(body.content ?? ""),
            })
          );
        }
        return sendJson(
          res,
          200,
          startAylluDiscussion(projectDir, {
            topic: String(body.topic ?? "Architecture Review"),
            openingMessage: typeof body.openingMessage === "string" ? body.openingMessage : undefined,
          })
        );
      }
      if (pathname === "/api/ecosystem/ayllu/memory" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        if (typeof body.query === "string") {
          return sendJson(res, 200, { facts: recallAylluFacts(projectDir, body.query) });
        }
        return sendJson(
          res,
          200,
          rememberAylluFact(projectDir, {
            key: String(body.key ?? "note"),
            value: String(body.value ?? ""),
            tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
          })
        );
      }
      if (pathname === "/api/ecosystem/ayllu/route" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, routeAylluWork(String(body.task ?? "")));
      }
      if (pathname === "/api/ecosystem/chaski/stats" && req.method === "GET") {
        return sendJson(res, 200, await getChaskiStats(projectDir));
      }
      if (pathname === "/api/ecosystem/chaski/upsert" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          chaskiUpsertDocument(projectDir, {
            id: typeof body.id === "string" ? body.id : undefined,
            collection: String(body.collection ?? "knowledge"),
            text: String(body.text ?? ""),
            metadata: typeof body.metadata === "object" && body.metadata ? (body.metadata as Record<string, unknown>) : {},
          })
        );
      }
      if (pathname === "/api/ecosystem/chaski/query" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          {
            hits: chaskiSemanticQuery(projectDir, {
              collection: typeof body.collection === "string" ? body.collection : undefined,
              query: String(body.query ?? ""),
              limit: typeof body.limit === "number" ? body.limit : 5,
            }),
          }
        );
      }
      if (pathname === "/api/ecosystem/anp/card" && req.method === "GET") {
        return sendJson(
          res,
          200,
          buildAnpAgentCard({
            projectName: path.basename(projectDir),
            baseUrl: `http://${req.headers.host ?? `127.0.0.1:${port}`}`,
          })
        );
      }
      if (pathname === "/api/ecosystem/anp/envelope" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        if (body.verify && body.envelope) {
          return sendJson(res, 200, verifyAnpEnvelope(body.envelope as never, token));
        }
        return sendJson(
          res,
          200,
          createAnpEnvelope({
            fromDid: String(body.fromDid ?? `did:aide:${path.basename(projectDir)}`),
            toDid: String(body.toDid ?? "did:aide:peer"),
            intent: String(body.intent ?? "task.delegate"),
            payload: typeof body.payload === "object" && body.payload ? (body.payload as Record<string, unknown>) : {},
            signingSecret: token,
          })
        );
      }
      if (pathname === "/api/ecosystem/idea-scaffold" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        const target = typeof body.targetDir === "string" ? body.targetDir : path.join(projectDir, "generated-idea");
        return sendJson(
          res,
          200,
          scaffoldProjectFromIdea({
            idea: String(body.idea ?? "AI Agent Project"),
            targetDir: target,
            projectName: typeof body.projectName === "string" ? body.projectName : undefined,
          })
        );
      }
      if (pathname === "/api/ecosystem/ayllu/ops" && req.method === "GET") {
        return sendJson(res, 200, getAylluOpsSnapshot(projectDir));
      }
      if (pathname === "/api/ecosystem/ayllu/lease" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        try {
          if (body.kind === "transport" || body.kind === "heartbeat" || body.kind === "progress") {
            return sendJson(
              res,
              200,
              recordLeaseSignal(projectDir, {
                ticketId: String(body.ticketId ?? ""),
                owner: String(body.owner ?? ""),
                sessionId: String(body.sessionId ?? ""),
                kind: body.kind,
                lastCursor: typeof body.lastCursor === "string" ? body.lastCursor : undefined,
              })
            );
          }
          return sendJson(
            res,
            200,
            claimTicketLease(projectDir, {
              ticketId: String(body.ticketId ?? ""),
              owner: String(body.owner ?? ""),
              sessionId: String(body.sessionId ?? ""),
              leaseSeconds: typeof body.leaseSeconds === "number" ? body.leaseSeconds : undefined,
              worktree: typeof body.worktree === "string" ? body.worktree : undefined,
              candidateSha: typeof body.candidateSha === "string" ? body.candidateSha : undefined,
              lastCursor: typeof body.lastCursor === "string" ? body.lastCursor : undefined,
              pendingQuestion: typeof body.pendingQuestion === "string" ? body.pendingQuestion : undefined,
              responseDeadline: typeof body.responseDeadline === "string" ? body.responseDeadline : undefined,
            })
          );
        } catch (err) {
          const msg = (err as Error).message;
          return sendJson(res, msg.includes("already leased") ? 409 : 400, { error: msg });
        }
      }
      if (pathname === "/api/ecosystem/ayllu/handoff" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        try {
          return sendJson(
            res,
            200,
            handoffTicketLease(projectDir, {
              ticketId: String(body.ticketId ?? ""),
              fromOwner: String(body.fromOwner ?? ""),
              fromSessionId: String(body.fromSessionId ?? ""),
              toOwner: String(body.toOwner ?? ""),
              toSessionId: String(body.toSessionId ?? ""),
              nextAction: String(body.nextAction ?? ""),
              patchRef: typeof body.patchRef === "string" ? body.patchRef : undefined,
              testsSummary: typeof body.testsSummary === "string" ? body.testsSummary : undefined,
              acknowledged: Boolean(body.acknowledged),
            })
          );
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }
      if (pathname === "/api/ecosystem/ayllu/review" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        try {
          return sendJson(
            res,
            200,
            recordCandidateReview(projectDir, {
              candidateSha: String(body.candidateSha ?? ""),
              reviewer: String(body.reviewer ?? ""),
              verdict: body.verdict as "approve" | "reject",
              note: typeof body.note === "string" ? body.note : undefined,
            })
          );
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }

      // --- Environments (#58), MLOps/LLMOps/AIOps Scorecard (#57), ML Experiments (#47), Harness Sessions (#37), LSP Probe (#46) & Custom Templates (#50) ---
      if (pathname === "/api/environments" && req.method === "GET") {
        return sendJson(res, 200, loadEnvironmentsConfig(projectDir));
      }
      if (pathname === "/api/environments" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        try {
          if (typeof body.activeEnv === "string" && !body.baseUrl) {
            return sendJson(res, 200, setActiveEnvironment(projectDir, body.activeEnv));
          }
          return sendJson(res, 200, saveEnvironmentTarget(projectDir, body as never));
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }
      if (pathname === "/api/environments/probe" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        try {
          return sendJson(res, 200, await probeEnvironmentTarget(projectDir, typeof body.envId === "string" ? body.envId : undefined));
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }
      if (pathname === "/api/ops/scorecard" && req.method === "GET") {
        return sendJson(res, 200, evaluateProjectOpsScorecard(projectDir));
      }
      if (pathname === "/api/ml/experiments" && req.method === "GET") {
        const compare = urlObj.searchParams.get("compare");
        if (compare) return sendJson(res, 200, compareExperimentRuns(projectDir, compare));
        return sendJson(res, 200, { runs: listExperimentRuns(projectDir) });
      }
      if (pathname === "/api/ml/experiments" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, logExperimentRun(projectDir, body as never));
      }
      if (pathname === "/api/ml/profile-csv" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, profileCsvDataset({
          csvText: typeof body.csvText === "string" ? body.csvText : undefined,
          csvPath: typeof body.csvPath === "string" ? path.resolve(projectDir, body.csvPath) : undefined,
        }));
      }
      if (pathname === "/api/harness/sessions" && req.method === "GET") {
        return sendJson(res, 200, { sessions: listHarnessSessions(projectDir) });
      }
      if (pathname === "/api/harness/sessions" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(res, 200, createHarnessSession(projectDir, {
          goal: String(body.goal ?? "Harness session"),
          permissions: Array.isArray(body.permissions) ? (body.permissions as never[]) : undefined,
        }));
      }
      if (pathname === "/api/lsp/probe" && req.method === "GET") {
        return sendJson(res, 200, { servers: probeLanguageServers() });
      }
      if (pathname === "/api/templates/custom" && req.method === "GET") {
        return sendJson(res, 200, { templates: listCustomTemplates(projectDir) });
      }
      if (pathname === "/api/templates/custom" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        try {
          return sendJson(res, 200, saveCustomTemplate(projectDir, body as never));
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }
      if (pathname === "/api/ml/automl" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          runTabularAutoMl({
            csvText: typeof body.csvText === "string" ? body.csvText : undefined,
            csvPath: typeof body.csvPath === "string" ? path.resolve(projectDir, body.csvPath) : undefined,
            labelColumn: typeof body.labelColumn === "string" ? body.labelColumn : undefined,
          })
        );
      }

      // --- Portable SLM & CI-Only Test Mock Plugins ---
      if (pathname === "/api/slm/status" && req.method === "GET") {
        return sendJson(res, 200, { catalog: PORTABLE_SLM_CATALOG, status: await inspectPortableSlmStatus() });
      }
      if (pathname === "/api/slm/chat" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          await runPortableSlmChat(String(body.prompt ?? ""), {
            model: typeof body.model === "string" ? body.model : undefined,
          })
        );
      }
      if (pathname === "/api/mock-plugin/respond" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          evaluateTestMockPrompt(
            String(body.prompt ?? ""),
            Array.isArray(body.rules) ? (body.rules as Array<{ id: string; match: string; response: string }>) : []
          )
        );
      }

      // --- Mission Control (Claude/Codex/Gemini/AIDE-SLM), Auto-Distill & Container Sandbox ---
      if (pathname === "/api/missions/drivers" && req.method === "GET") {
        return sendJson(res, 200, { drivers: await probeExternalAgentDrivers() });
      }
      if (pathname === "/api/missions" && req.method === "GET") {
        return sendJson(res, 200, { missions: listMissions(projectDir) });
      }
      if (pathname === "/api/missions/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          await runAgentMission(projectDir, {
            driver: (body.driver as ExternalAgentDriverId) ?? "aide-slm",
            title: typeof body.title === "string" ? body.title : undefined,
            prompt: String(body.prompt ?? ""),
          })
        );
      }
      if (pathname === "/api/distill/stats" && req.method === "GET") {
        return sendJson(res, 200, getDistillationStats(projectDir));
      }
      if (pathname === "/api/distill/capture" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
        return sendJson(
          res,
          200,
          captureDistillationExample(projectDir, {
            instruction: String(body.instruction ?? ""),
            output: String(body.output ?? ""),
            sourceDriver: String(body.sourceDriver ?? "claude"),
          })
        );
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

      // --- Static UI Assets ---
      if (pathname.startsWith("/monaco/") || pathname.startsWith("/bpmn/")) {
        const file = pathname.startsWith("/bpmn/")
          ? safeResolve(BPMN_DIR, pathname.slice("/bpmn/".length))
          : safeResolve(MONACO_DIR, pathname.slice("/monaco/".length));
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
          res.writeHead(200, { "Content-Type": MIME_TYPES[path.extname(file)] ?? "application/octet-stream" });
          fs.createReadStream(file).pipe(res);
          return;
        }
      }
      const assetPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const absAsset = safeResolve(PUBLIC_DIR, assetPath);
      if (fs.existsSync(absAsset) && fs.statSync(absAsset).isFile()) {
        const ext = path.extname(absAsset);
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
        fs.createReadStream(absAsset).pipe(res);
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort =
        addr && typeof addr === "object" ? addr.port : port;
      server.on("close", live.stop);
      server.on("close", () => kernels.forEach((k) => k.restart()));
      // The token travels in the fragment, which browsers never send to the server or log.
      resolve({ server, url: `http://${host}:${actualPort}/#token=${token}` });
    });
  });
}

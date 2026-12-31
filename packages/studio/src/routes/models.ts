import path from "node:path";
import {
  loadAideProject,
  completeCode,
  embedTexts,
  loadGatewayConfig,
  saveGatewayConfig,
  resolveGatewayRoute,
  summarizeGatewayUsage,
  clearGatewayCache,
  getGatewayCacheStats,
  runAutoMlSearch,
  explainAutoMlRow,
  exportWinningPipelineCode,
  saveAutoMlRun,
  inspectLocalHardware,
  probeLocalRuntimes,
  listOllamaModels,
  recommendLocalModels,
  benchmarkOllamaModel,
  listRegisteredModels,
  registerModelVersion,
  promoteModelVersion,
  compareModelVersions,
  generateServingManifest,
  scaffoldFineTuneJob,
  summarizeCostLedger,
  validateStructuredOutput,
  buildClassificationReport,
  runModelArena,
  recordArenaVote,
  getArenaLeaderboard,
  routeModelRequest,
  planSlmAutoRetrain,
  runTabularAutoMl,
  logExperimentRun,
  listExperimentRuns,
  compareExperimentRuns,
  profileCsvDataset,
  PORTABLE_SLM_CATALOG,
  inspectPortableSlmStatus,
  runPortableSlmChat,
  evaluateTestMockPrompt,
  captureDistillationExample,
  getDistillationStats,
  type FineTuneMethod,
  type ModelRegistryStage,
  type RegisteredModelVersion,
  type AutoMlRequest,
  type GatewayConfig,
  type GatewaySensitivity,
  saveModel,
  listModels,
  testModel,
  pickModel,
  describeError,
  type ModelConfig,
} from "@aide-ide/core";
import { readBody, sendJson } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function modelsRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, urlObj, pathname, projectDir } = ctx;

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

  if (pathname === "/api/costs/summary" && req.method === "GET") {
    return sendJson(res, 200, summarizeCostLedger(projectDir));
  }

  if (pathname === "/api/models/structured-validate" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, validateStructuredOutput(String(body.rawText ?? ""), (body.schema ?? {}) as Record<string, unknown>));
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

  // --- v1.0.0 Wave 2: Auto-Retrain SLM, Browser Agent, Voice Runtimes (#109) & HITL Bridges ---
  if (pathname === "/api/retrain/plan" && req.method === "GET") {
    return sendJson(res, 200, planSlmAutoRetrain(projectDir));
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

  return NOT_HANDLED;
}

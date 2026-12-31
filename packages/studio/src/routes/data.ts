import {
  loadAideProject,
  buildDataLineageGraph,
  findModelsUsingColumn,
  listSavedHttpRequests,
  saveHttpRequest,
  executeHttpRequest,
  inspectSqlDdlSchemas,
  listMediaPipelines,
  runMediaPipeline,
  DEFAULT_A2UI_CATALOG,
  validateA2uiMessages,
  buildAgentResultA2uiStream,
  applyA2uiStream,
  renderA2uiSurfaceHtml,
  listStoryboards,
  loadStoryboard,
  saveStoryboard,
  createStoryboard,
  addSceneToStoryboard,
  probeMediaToolchain,
  installMediaToolPlugin,
  exportStoryboardRenderPlan,
  SUPPORTED_VECTOR_STORES,
  listVectorCollections,
  ingestRagDocuments,
  queryRagCollection,
  listKnowledgeArticles,
  saveKnowledgeArticle,
  searchKnowledgeArticles,
  syncKnowledgeBaseToRag,
  BUILTIN_FDE_PLAYBOOKS,
  listPlaybookProgress,
  markPlaybookStepComplete,
  verifyAnswerGrounding,
  analyzeTextReadability,
  validateJsonlDataset,
  parseCsvRecords,
  profileColumns,
  searchBm25,
  validateA2UISurface,
  extractA2UIFromText,
  saveA2UISurface,
  listA2UISurfaces,
  submitA2UIAction,
  createResearchNotebook,
  queryResearchNotebook,
  type StoryboardProject,
  type A2uiMessage,
  type SavedHttpRequest,
  resolveInProject,
  runAgentGraph,
  probeNotebookRuntimes,
  NotebookKernel,
  chat,
} from "@aide-ide/core";
import { readBody, sendJson } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function dataRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, urlObj, pathname, projectDir, kernels } = ctx;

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

  if (pathname === "/api/lineage" && req.method === "GET") {
    const graph = buildDataLineageGraph(loadAideProject(projectDir));
    const col = urlObj.searchParams.get("column");
    return sendJson(res, 200, col ? { column: col, models: findModelsUsingColumn(graph, col), graph } : graph);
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

  if (pathname === "/api/rag/grounding" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      verifyAnswerGrounding(String(body.answer ?? ""), Array.isArray(body.sources) ? body.sources.map(String) : [])
    );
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

  if (pathname === "/api/data/csv-profile" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const rows = parseCsvRecords(String(body.csv ?? ""));
    return sendJson(res, 200, { rows: rows.length, columns: profileColumns(rows) });
  }

  if (pathname === "/api/rag/bm25" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      { hits: searchBm25(Array.isArray(body.docs) ? (body.docs as Array<{ id: string; text: string }>) : [], String(body.query ?? "")) }
    );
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

  return NOT_HANDLED;
}

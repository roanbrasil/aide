import fs from "node:fs";
import path from "node:path";
import {
  loadAideProject,
  validateAideProject,
  loadRecentEvalRuns,
  runPolicyChecks,
  searchProject,
  replaceInProject,
  listContextCatalog,
  resolveContextMentions,
  loadProjectRules,
  loadSubAgents,
  CodebaseIndex,
  resolveHashContext,
  requestInlineCompletion,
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
  inspectDevEnvironment,
  initDevContainer,
  proposeInlineEdit,
  applyInlineEditChangeSet,
  undoInlineEditChangeSet,
  listInlineEditChangeSets,
  generateCanvasBlockSnippet,
  discoverInteropInstructions,
  exportAgentsMd,
  profileAgentExecution,
  generateProjectArchitectureDiagram,
  createWorkspaceBackup,
  listEnvironmentProfiles,
  analyzeProjectHealth,
  generateEnvExample,
  analyzeProjectTree,
  convertStructuredConfig,
  analyzeBlastRadius,
  execProjectTerminalCommand,
  listAgentContextFiles,
  saveAgentContextFile,
  I18N_CATALOG,
  PROJECT_TYPE_CATALOG,
  evaluateOnboardingReadiness,
  importExternalAgentFramework,
  loadStudioUserState,
  saveStudioUserState,
  scanClientSystemDiscovery,
  probeLanguageServers,
  listCustomTemplates,
  saveCustomTemplate,
  type InlineEditAction,
  type InlineEditApplyDecision,
  type ProjectModeId,
  type ImportFormat,
  listProjectTree,
  resolveInProject,
  TEMPLATES,
  SNIPPETS,
  addSnippet,
  checkToolchain,
  setupPythonEnv,
  runFile,
  checkCrate,
  lintFile,
  formatFile,
} from "@aide-ide/core";
import { readBody, sendJson } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function projectRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, urlObj, pathname, projectDir, registry } = ctx;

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

  if (pathname === "/api/devenv" && req.method === "GET") {
    return sendJson(res, 200, inspectDevEnvironment(loadAideProject(projectDir)));
  }

  if (pathname === "/api/devenv/init" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { registry?: string };
    return sendJson(res, 201, initDevContainer(loadAideProject(projectDir), { registry: body.registry, write: true }));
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

  if (pathname === "/api/agents-md" && req.method === "GET") {
    return sendJson(res, 200, discoverInteropInstructions(projectDir));
  }

  if (pathname === "/api/agents-md/export" && req.method === "POST") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, exportAgentsMd(project));
  }

  if (pathname === "/api/profile/run" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, await profileAgentExecution(project, { agentId: typeof body.agentId === "string" ? body.agentId : undefined }));
  }

  if (pathname === "/api/design/diagram" && req.method === "POST") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, generateProjectArchitectureDiagram(project));
  }

  if (pathname === "/api/backup/create" && req.method === "POST") {
    const resBackup = createWorkspaceBackup(projectDir);
    return sendJson(res, 200, { backupPath: resBackup.backupPath, fileCount: resBackup.snapshot.fileCount, manifestSha256: resBackup.snapshot.manifestSha256 });
  }

  if (pathname === "/api/env" && req.method === "GET") {
    return sendJson(res, 200, { environments: listEnvironmentProfiles(projectDir) });
  }

  if (pathname === "/api/project/health" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, analyzeProjectHealth(project));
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

  if (pathname === "/api/code/blast-radius" && req.method === "GET") {
    const file = urlObj.searchParams.get("file") ?? "";
    return sendJson(res, 200, analyzeBlastRadius(projectDir, file));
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

  if (pathname === "/api/catalog/project-types" && req.method === "GET") {
    return sendJson(res, 200, { catalog: PROJECT_TYPE_CATALOG });
  }

  if (pathname === "/api/onboarding/readiness" && req.method === "GET") {
    return sendJson(res, 200, evaluateOnboardingReadiness(projectDir));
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

  if (pathname === "/api/discover/scan" && req.method === "POST") {
    return sendJson(res, 200, scanClientSystemDiscovery(projectDir));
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

  return NOT_HANDLED;
}

import {
  loadAideProject,
  writeAgentGraphToDisk,
  runSoloFdeMode,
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
  listManagedAgentTasks,
  detectTaskFileConflicts,
  discardManagedAgentTask,
  configureBoardSource,
  syncBoardFromExternal,
  startAgentDebugSession,
  listDebugSessions,
  listPromptVersions,
  savePromptVersion,
  diffPromptVersions,
  listAgentMemories,
  rememberAgentFact,
  recallAgentMemories,
  exportConversationTranscript,
  compactConversation,
  classifyIntent,
  extractEntities,
  lintPromptTemplate,
  parseVoiceCommand,
  probeLocalVoiceRuntimes,
  handleAideMcpJsonRpc,
  listPinnedSteps,
  pinStepOutput,
  clearPinnedStep,
  listHarnessSessions,
  createHarnessSession,
  probeExternalAgentDrivers,
  listMissions,
  runAgentMission,
  type ExternalAgentDriverId,
  type BoardExternalSource,
  type BoardColumn,
  type ChatImageAttachment,
  describeError,
  checkConnections,
  runHarness,
  runAgentGraph,
  type ChatMessage,
  type AgentGraph,
} from "@aide-ide/core";
import { readBody, sendJson } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function agentsRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, pathname, projectDir, registry } = ctx;

  if (pathname === "/api/connections" && req.method === "POST") {
    return sendJson(res, 200, { results: await checkConnections(loadAideProject(projectDir)) });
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

  if (pathname === "/api/solo/run" && req.method === "POST") {
    const project = loadAideProject(projectDir);
    const { brief, requireApproval } = JSON.parse((await readBody(req)) || "{}") as {
      brief?: string;
      requireApproval?: boolean;
    };
    return sendJson(res, 200, await runSoloFdeMode(project, brief ?? "Verify client delivery readiness", { requireApproval }));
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

  if (pathname === "/api/voice/parse" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, parseVoiceCommand(String(body.text ?? "")));
  }

  if (pathname === "/api/voice/runtimes" && req.method === "GET") {
    return sendJson(res, 200, probeLocalVoiceRuntimes());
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

  return NOT_HANDLED;
}

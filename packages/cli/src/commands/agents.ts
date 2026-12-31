import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  loadAideProject,
  runSoloFdeMode,
  streamAssistantChat,
  listChatSessions,
  loadChatSession,
  loadImageAttachment,
  createSessionId,
  createDefaultPluginRegistry,
  executeGatedTool,
  loadMcpConfig,
  listMcpTools,
  callMcpTool,
  loadCustomAssistants,
  getCustomAssistant,
  exportAssistantYaml,
  importAssistantYaml,
  delegateToAssistant,
  loadAgentSquads,
  requestInlineCompletion,
  initFeatureSpec,
  listFeatureSpecs,
  buildTraceabilityReport,
  generateEvalCasesFromSpec,
  listManagedAgentTasks,
  detectTaskFileConflicts,
  discardManagedAgentTask,
  proposeInlineEdit,
  applyInlineEditChangeSet,
  undoInlineEditChangeSet,
  listInlineEditChangeSets,
  generateCanvasBlockSnippet,
  SUPPORTED_VECTOR_STORES,
  listVectorCollections,
  ingestRagDocuments,
  queryRagCollection,
  startAgentDebugSession,
  listDebugSessions,
  listKnowledgeArticles,
  saveKnowledgeArticle,
  searchKnowledgeArticles,
  syncKnowledgeBaseToRag,
  BUILTIN_FDE_PLAYBOOKS,
  listPlaybookProgress,
  markPlaybookStepComplete,
  savePromptVersion,
  listPromptVersions,
  diffPromptVersions,
  listAgentMemories,
  rememberAgentFact,
  recallAgentMemories,
  clearAgentMemories,
  lintPromptTemplate,
  detectTextLanguage,
  extractEntities,
  probeExternalAgentDrivers,
  listMissions,
  runAgentMission,
  parseVoiceCommand,
  buildAideMcpServerManifest,
  type ExternalAgentDriverId,
  type InlineEditAction,
  runHarness,
  runAgentGraph,
} from "@aide-ide/core";
import { NOT_HANDLED, type CommandContext } from "../context.js";

export async function runAgentsCommand(ctx: CommandContext): Promise<unknown> {
  const { cmd, sub, arg3, positionals, flags, projectDir, asJson } = ctx;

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

  if (cmd === "agent" && sub === "run") {
    const input = typeof flags.input === "string" ? JSON.parse(flags.input) : {};
    const res = await runAgentGraph(loadAideProject(projectDir), arg3, input);
    console.log(JSON.stringify(res, null, 2));
    if (res.status !== "completed") process.exitCode = 1;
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

  if (cmd === "voice") {
    const text = positionals.slice(1).join(" ").trim();
    if (!text) throw new Error('Usage: aide voice "<natural language command>"');
    console.log(JSON.stringify(parseVoiceCommand(text), null, 2));
    return;
  }

  if (cmd === "mcp-server-manifest") {
    console.log(JSON.stringify(buildAideMcpServerManifest(), null, 2));
    return;
  }

  return NOT_HANDLED;
}

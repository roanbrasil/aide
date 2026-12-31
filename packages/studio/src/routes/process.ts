import { processCheckpoint } from "../process-checkpoint.js";
import { gitPanel } from "../git.js";
import { readKalmarRuns, summarizeKalmarRuns, diffKalmarRuns } from "../kalmar.js";
import { buildFactoryStatus } from "../factory.js";
import fs from "node:fs";
import path from "node:path";
import {
  loadAideProject,
  ApprovalQueue,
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
  COWORKER_TEMPLATES,
  loadCoworkerState,
  setCoworkerPaused,
  runCoworkerDigest,
  loadWebhooksConfig,
  registerOutboundWebhook,
  registerInboundWebhook,
  dispatchOutboundWebhooks,
  handleInboundWebhook,
  listWebhookDeliveries,
  listHeadlessJobs,
  listSchedules,
  saveSchedule,
  removeSchedule,
  getNextCronRun,
  runScheduleNow,
  createSignedWebhookPayload,
  planTaskDag,
  inspectLiveEvents,
  buildSlackApprovalPayload,
  buildDiscordApprovalPayload,
  buildTelegramApprovalPayload,
  streamAgentGraphExecution,
  addFlowStep,
  removeFlowStep,
  type CoworkerMessage,
  type CoworkerActionLevel,
  type CoworkerTemplateId,
  runFlow,
  resumeFlow,
  triggerHooks,
  resolveInProject,
  describeError,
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
  chat,
  type HookEventName,
} from "@aide-ide/core";
import { readBody, sendJson, LOOPBACK_HOSTS } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function processRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, urlObj, pathname, projectDir, host, registry, token, live } = ctx;

  // --- API Routes ---
  if (pathname === "/api/live/stream" && req.method === "GET") {
    if (!LOOPBACK_HOSTS.has(host)) return sendJson(res, 403, { error: "Local Studio only" });
    return live.stream(req, res);
  }

  if (pathname === "/api/live") {
    if (!LOOPBACK_HOSTS.has(host)) return sendJson(res, 403, { error: "Local Studio only" });
    return await live.handle(req, res);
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

  // Before the topic route below, which matches every other GET under /api/events/.
  if (pathname === "/api/events/inspect" && req.method === "GET") {
    const query = urlObj.searchParams.get("query") ?? "";
    const limit = Number(urlObj.searchParams.get("limit") ?? 50);
    return sendJson(res, 200, { events: inspectLiveEvents(projectDir, { query, limit }) });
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

  if (pathname === "/api/jobs" && req.method === "GET") {
    return sendJson(res, 200, { jobs: listHeadlessJobs(projectDir) });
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

  if (pathname === "/api/webhooks/sign" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, createSignedWebhookPayload(String(body.payload ?? "{}"), String(body.secret ?? "")));
  }

  if (pathname === "/api/dag/plan" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, planTaskDag(Array.isArray(body.tasks) ? (body.tasks as Array<{ id: string; dependsOn?: string[] }>) : []));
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

  return NOT_HANDLED;
}

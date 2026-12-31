import http from "node:http";
import crypto from "node:crypto";
import type { LoadedAideProject } from "../types.js";
import { runAgentGraph } from "../harness/run-graph.js";
import { assertEndpointAllowed } from "../models/network.js";
import { buildAgentResultA2uiStream, serializeA2uiJsonl } from "./a2ui.js";

export interface A2aAgentCard {
  protocolVersion: "0.2";
  name: string;
  description: string;
  url: string;
  version: string;
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
  };
  defaultInputModes: string[];
  defaultOutputModes: string[];
  skills: Array<{
    id: string;
    name: string;
    description: string;
    tags: string[];
  }>;
  authentication: {
    schemes: string[];
  };
}

export interface AgUiEvent {
  type:
    | "RUN_STARTED"
    | "STEP_STARTED"
    | "STEP_FINISHED"
    | "TEXT_MESSAGE_CONTENT"
    | "STATE_SNAPSHOT"
    | "RUN_FINISHED"
    | "RUN_ERROR";
  runId: string;
  timestamp: string;
  stepId?: string;
  delta?: string;
  data?: unknown;
}

export interface A2aTaskRecord {
  id: string;
  status: "submitted" | "working" | "completed" | "failed";
  input: Record<string, unknown>;
  output?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentProtocolServerOptions {
  agentId?: string;
  host?: string; // defaults to 127.0.0.1 (loopback)
  port?: number; // 0 for ephemeral port
  apiKey?: string;
  rateLimitPerMinute?: number;
}

export interface RunningAgentProtocolServer {
  url: string;
  agentId: string;
  cardUrl: string;
  openApiUrl: string;
  close: () => Promise<void>;
}

/**
 * Generates a standards-aligned A2A Agent Card (`/.well-known/agent.json`)
 * directly from the Git-versioned AIDE project manifest and agent graph.
 */
export function generateA2aAgentCard(
  project: LoadedAideProject,
  baseUrl: string,
  agentId?: string
): A2aAgentCard {
  const agent = agentId
    ? project.manifest.agents.find((a) => a.id === agentId)
    : project.manifest.agents[0];
  const id = agent?.id ?? project.manifest.name;
  const graph = project.graphs.find((g) => g.agentId === id);
  const skills = (graph?.nodes ?? []).map((n) => ({
    id: n.id,
    name: n.label || n.id,
    description: `${n.kind} block in ${id}`,
    tags: [n.kind, project.manifest.name],
  }));

  return {
    protocolVersion: "0.2",
    name: id,
    description: project.manifest.description ?? `AIDE agent "${id}" from ${project.manifest.name}`,
    url: `${baseUrl.replace(/\/+$/, "")}/a2a`,
    version: project.manifest.version ?? "0.1.0",
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json", "text/event-stream"],
    skills: skills.length > 0 ? skills : [{ id, name: id, description: "Primary agent skill", tags: ["agent"] }],
    authentication: { schemes: ["Bearer"] },
  };
}

/**
 * Generates an OpenAPI 3.1 specification for invoking the agent over HTTP,
 * streaming AG-UI events, and discovering A2A capabilities.
 */
export function generateAgentOpenApiSpec(
  project: LoadedAideProject,
  baseUrl: string,
  agentId?: string
): Record<string, unknown> {
  const agent = agentId
    ? project.manifest.agents.find((a) => a.id === agentId)
    : project.manifest.agents[0];
  const id = agent?.id ?? project.manifest.name;

  return {
    openapi: "3.1.0",
    info: {
      title: `${id} — AIDE Agent API`,
      version: project.manifest.version ?? "0.1.0",
      description: project.manifest.description ?? `HTTP, A2A, and AG-UI endpoints for ${id}`,
    },
    servers: [{ url: baseUrl.replace(/\/+$/, "") }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer" },
      },
      schemas: {
        AgentInvokeRequest: {
          type: "object",
          properties: {
            input: { type: "object", additionalProperties: true },
          },
          required: ["input"],
        },
        AgentInvokeResponse: {
          type: "object",
          properties: {
            runId: { type: "string" },
            agentId: { type: "string" },
            status: { type: "string", enum: ["completed", "failed"] },
            state: { type: "object", additionalProperties: true },
            steps: { type: "array", items: { type: "object" } },
          },
          required: ["runId", "agentId", "status"],
        },
      },
    },
    paths: {
      "/.well-known/agent.json": {
        get: { summary: "A2A Agent Card discovery", responses: { "200": { description: "A2A Agent Card JSON" } } },
      },
      "/v1/invoke": {
        post: {
          summary: `Invoke agent ${id}`,
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { $ref: "#/components/schemas/AgentInvokeRequest" } } },
          },
          responses: {
            "200": {
              description: "Agent execution result",
              content: { "application/json": { schema: { $ref: "#/components/schemas/AgentInvokeResponse" } } },
            },
            "401": { description: "Unauthorized" },
            "429": { description: "Rate limit exceeded" },
          },
        },
      },
      "/v1/ag-ui/stream": {
        post: {
          summary: "Stream AG-UI protocol events (SSE)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "text/event-stream of AG-UI events" } },
        },
      },
      "/v1/a2ui/stream": {
        post: {
          summary: "Stream A2UI v1.0 declarative UI JSONL messages",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "application/x-ndjson A2UI v1.0 stream" } },
        },
      },
      "/a2a": {
        post: {
          summary: "A2A JSON-RPC 2.0 endpoint (tasks/send, tasks/get)",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "JSON-RPC 2.0 response" } },
        },
      },
    },
  };
}

/**
 * Generates an embeddable HTML/JS chat widget snippet for demos & internal portals.
 */
export function generateEmbeddableChatWidget(baseUrl: string, agentId: string): string {
  const cleanUrl = baseUrl.replace(/\/+$/, "");
  return [
    `<!-- AIDE Embeddable Agent Widget (${agentId}) -->`,
    `<div id="aide-widget-${agentId}" style="border:1px solid #30363d;border-radius:10px;padding:12px;max-width:420px;font-family:system-ui,sans-serif">`,
    `  <div style="font-weight:600;margin-bottom:8px">${agentId}</div>`,
    `  <div id="aide-log-${agentId}" style="min-height:80px;font-size:13px;margin-bottom:8px;white-space:pre-wrap"></div>`,
    `  <input id="aide-in-${agentId}" placeholder="Send message..." style="width:74%;padding:6px" />`,
    `  <button onclick="(async()=>{const i=document.getElementById('aide-in-${agentId}');const l=document.getElementById('aide-log-${agentId}');const r=await fetch('${cleanUrl}/v1/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input:{message:i.value}})});l.textContent=await r.text();})()" style="padding:6px 10px">Send</button>`,
    `</div>`,
  ].join("\n");
}

/**
 * Generates deterministic contract test cases from the agent's OpenAPI & A2A surface.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function generateProtocolContractTests(baseUrl: string, agentId: string): Array<{
  name: string;
  method: "GET" | "POST";
  url: string;
  body?: Record<string, unknown>;
  expectStatus: number;
}> {
  const clean = baseUrl.replace(/\/+$/, "");
  return [
    { name: `A2A Agent Card for ${agentId}`, method: "GET", url: `${clean}/.well-known/agent.json`, expectStatus: 200 },
    { name: `OpenAPI 3.1 schema for ${agentId}`, method: "GET", url: `${clean}/openapi.json`, expectStatus: 200 },
    { name: `HTTP invoke ${agentId}`, method: "POST", url: `${clean}/v1/invoke`, body: { input: { claim_id: "TEST-1" } }, expectStatus: 200 },
    {
      name: `A2A JSON-RPC tasks/send for ${agentId}`,
      method: "POST",
      url: `${clean}/a2a`,
      body: { jsonrpc: "2.0", id: "1", method: "tasks/send", params: { input: { claim_id: "TEST-1" } } },
      expectStatus: 200,
    },
  ];
}

/**
 * A2A client helper: discovers an external/peer A2A agent card and submits a task
 * while enforcing AIDE's network policy (`assertEndpointAllowed`).
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function callA2aAgent(
  project: LoadedAideProject,
  agentUrl: string,
  input: Record<string, unknown>,
  opts: { apiKey?: string; taskId?: string } = {}
): Promise<{ card?: A2aAgentCard; task: A2aTaskRecord }> {
  const clean = agentUrl.replace(/\/+$/, "");
  const a2aEndpoint = clean.endsWith("/a2a") ? clean : `${clean}/a2a`;
  assertEndpointAllowed(project, a2aEndpoint);

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;

  const res = await fetch(a2aEndpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: opts.taskId ?? `req_${Date.now()}`,
      method: "tasks/send",
      params: { id: opts.taskId, input },
    }),
    redirect: "error",
  });
  if (!res.ok) throw new Error(`A2A call failed with HTTP ${res.status}`);
  const payload = (await res.json()) as { result?: A2aTaskRecord; error?: { message: string } };
  if (payload.error || !payload.result) {
    throw new Error(`A2A JSON-RPC error: ${payload.error?.message ?? "missing result"}`);
  }
  return { task: payload.result };
}

/**
 * Starts an HTTP interoperability server exposing an AIDE agent over:
 * - `GET /.well-known/agent.json` (A2A Agent Card)
 * - `GET /openapi.json` (OpenAPI 3.1 schema)
 * - `POST /v1/invoke` (REST JSON invoke)
 * - `POST /v1/ag-ui/stream` (AG-UI SSE event stream)
 * - `POST /a2a` (A2A JSON-RPC 2.0 `tasks/send`, `tasks/get`)
 * Bound to `127.0.0.1` (loopback) by default with optional Bearer auth and rate limiting.
 */
export async function startAgentProtocolServer(
  project: LoadedAideProject,
  opts: AgentProtocolServerOptions = {}
): Promise<RunningAgentProtocolServer> {
  const host = opts.host ?? "127.0.0.1";
  const agentId = opts.agentId ?? project.manifest.agents[0]?.id ?? "default";
  const rateLimit = opts.rateLimitPerMinute ?? 120;
  const tasks = new Map<string, A2aTaskRecord>();
  const requestTimestamps: number[] = [];

  function readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (chunk) => (data += chunk));
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });
  }

  let boundUrl = "";

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

    // Public discovery endpoints
    if (pathname === "/.well-known/agent.json" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(generateA2aAgentCard(project, boundUrl, agentId), null, 2));
      return;
    }
    if (pathname === "/openapi.json" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(generateAgentOpenApiSpec(project, boundUrl, agentId), null, 2));
      return;
    }

    // Auth check for execution endpoints
    if (opts.apiKey) {
      const auth = req.headers.authorization ?? "";
      const xKey = typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"] : "";
      if (auth !== `Bearer ${opts.apiKey}` && xKey !== opts.apiKey) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
    }

    // Sliding-window 1-minute rate limit
    const now = Date.now();
    while (requestTimestamps.length > 0 && now - requestTimestamps[0] > 60_000) {
      requestTimestamps.shift();
    }
    if (requestTimestamps.length >= rateLimit) {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: `Rate limit exceeded (${rateLimit}/min)` }));
      return;
    }
    requestTimestamps.push(now);

    try {
      if (pathname === "/v1/invoke" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { input?: Record<string, unknown> };
        const runId = `run_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        const result = await runAgentGraph(project, agentId, body.input ?? {});
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ runId, ...result }));
        return;
      }

      if (pathname === "/v1/ag-ui/stream" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { input?: Record<string, unknown> };
        const runId = `agui_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        const emit = (ev: AgUiEvent) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
        emit({ type: "RUN_STARTED", runId, timestamp: new Date().toISOString() });

        const result = await runAgentGraph(project, agentId, body.input ?? {});
        for (const step of result.steps) {
          emit({ type: "STEP_STARTED", runId, stepId: step.nodeId, timestamp: new Date().toISOString() });
          emit({
            type: "STEP_FINISHED",
            runId,
            stepId: step.nodeId,
            timestamp: new Date().toISOString(),
            data: { status: step.status, durationMs: step.durationMs },
          });
        }
        emit({ type: "STATE_SNAPSHOT", runId, timestamp: new Date().toISOString(), data: result.state });
        emit({
          type: result.status === "completed" ? "RUN_FINISHED" : "RUN_ERROR",
          runId,
          timestamp: new Date().toISOString(),
          data: { status: result.status, error: result.error },
        });
        res.end();
        return;
      }

      if (pathname === "/v1/a2ui/stream" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          input?: Record<string, unknown>;
          surfaceId?: string;
        };
        const result = await runAgentGraph(project, agentId, body.input ?? {});
        const messages = buildAgentResultA2uiStream(result, body.surfaceId);
        res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
        res.end(serializeA2uiJsonl(messages));
        return;
      }

      if (pathname === "/a2a" && req.method === "POST") {
        const rpc = JSON.parse((await readBody(req)) || "{}") as {
          jsonrpc: "2.0";
          id: string | number;
          method: string;
          params?: { id?: string; input?: Record<string, unknown> };
        };
        if (rpc.method === "tasks/get") {
          const found = rpc.params?.id ? tasks.get(rpc.params.id) : undefined;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify(
              found
                ? { jsonrpc: "2.0", id: rpc.id, result: found }
                : { jsonrpc: "2.0", id: rpc.id, error: { code: -32004, message: "Task not found" } }
            )
          );
          return;
        }
        if (rpc.method === "tasks/send") {
          const taskId = rpc.params?.id ?? `task_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
          const createdAt = new Date().toISOString();
          const input = rpc.params?.input ?? {};
          const result = await runAgentGraph(project, agentId, input);
          const record: A2aTaskRecord = {
            id: taskId,
            status: result.status === "completed" ? "completed" : "failed",
            input,
            output: result.state,
            error: result.error,
            createdAt,
            updatedAt: new Date().toISOString(),
          };
          tasks.set(taskId, record);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: record }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: `Unknown method ${rpc.method}` } }));
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, host, resolve));
  const addr = server.address() as { port: number };
  boundUrl = `http://${host}:${addr.port}`;

  return {
    url: boundUrl,
    agentId,
    cardUrl: `${boundUrl}/.well-known/agent.json`,
    openApiUrl: `${boundUrl}/openapi.json`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

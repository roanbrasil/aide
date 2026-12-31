import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import { Ajv } from "ajv";
import type { LoadedAideProject, ModelConfig } from "../types.js";
import { chat as baseChat, resolveModel, type ChatMessage, type ChatResult, type ToolSpec } from "./client.js";
import { assertEndpointAllowed } from "./network.js";

export type GatewaySensitivity = "public" | "internal" | "restricted";
export type GatewayCacheStatus = "hit" | "miss" | "bypass" | "replay";
export type GatewayRecordMode = "off" | "record" | "replay";

export interface GatewayRouteRule {
  id: string;
  taskType?: string; // e.g. "chat", "completion", "eval", "extraction", "*"
  sensitivity?: GatewaySensitivity; // if set, matches requests at this sensitivity level
  maxInputChars?: number;
  primary: string; // model id from aide.yaml
  fallbacks?: string[];
  maxRetries?: number;
  retryDelayMs?: number;
  localOnly?: boolean;
}

export interface GatewayCostEntry {
  inputPer1kUsd: number;
  outputPer1kUsd: number;
}

export interface GatewayBudgetConfig {
  perRunUsd?: number;
  perDayUsd?: number;
  perProjectUsd?: number;
  rateLimitPerMinute?: number;
}

export interface GatewayCacheConfig {
  enabled: boolean;
  ttlSeconds?: number;
}

export interface GatewayRecordReplayConfig {
  mode: GatewayRecordMode;
  cassette?: string;
}

export interface GatewayConfig {
  version: string;
  routes: GatewayRouteRule[];
  budgets?: GatewayBudgetConfig;
  costTable?: Record<string, GatewayCostEntry>;
  cache?: GatewayCacheConfig;
  recordReplay?: GatewayRecordReplayConfig;
}

export interface GatewayCallRequest {
  taskType?: string;
  sensitivity?: GatewaySensitivity;
  agentId?: string;
  runId?: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  jsonSchema?: Record<string, unknown>;
  maxRepairRetries?: number;
  bypassCache?: boolean;
  /** Optional custom invoker for testing or alternate transports. */
  invoker?: (
    project: LoadedAideProject,
    model: ModelConfig,
    messages: ChatMessage[],
    tools?: ToolSpec[]
  ) => Promise<ChatResult>;
}

export interface GatewayAttemptTrace {
  modelId: string;
  endpoint: string;
  ok: boolean;
  error?: string;
  latencyMs: number;
  attempt: number;
}

export interface GatewayUsageRecord {
  timestamp: string;
  day: string;
  runId?: string;
  agentId?: string;
  taskType: string;
  modelId: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  cacheStatus: GatewayCacheStatus;
  fallbackUsed: boolean;
}

export interface GatewayCallResult {
  response: ChatResult;
  parsedJson?: unknown;
  routeId: string;
  modelId: string;
  fallbackUsed: boolean;
  cacheStatus: GatewayCacheStatus;
  cacheKey: string;
  costUsd: number;
  repairAttempts: number;
  attempts: GatewayAttemptTrace[];
}

export interface GatewayUsageSummary {
  totalCostUsd: number;
  totalCalls: number;
  cacheHits: number;
  fallbackCalls: number;
  byModel: Record<string, { calls: number; costUsd: number; promptTokens: number; completionTokens: number }>;
  byAgent: Record<string, { calls: number; costUsd: number }>;
  byDay: Record<string, { calls: number; costUsd: number }>;
}

export class GatewayBudgetError extends Error {
  readonly scope: "run" | "day" | "project" | "rate_limit";
  readonly currentUsd: number;
  readonly limitUsd: number;
  constructor(scope: "run" | "day" | "project" | "rate_limit", currentUsd: number, limitUsd: number, message: string) {
    super(message);
    this.name = "GatewayBudgetError";
    this.scope = scope;
    this.currentUsd = currentUsd;
    this.limitUsd = limitUsd;
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const LOCAL_PROVIDERS = new Set<ModelConfig["provider"]>(["local"]);

const DEFAULT_COST_TABLE: Record<string, GatewayCostEntry> = {
  local: { inputPer1kUsd: 0, outputPer1kUsd: 0 },
  openai: { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  anthropic: { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  azure: { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  google: { inputPer1kUsd: 0.00125, outputPer1kUsd: 0.005 },
  bedrock: { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  client_endpoint: { inputPer1kUsd: 0.001, outputPer1kUsd: 0.003 },
};

const ajv = new Ajv({ allErrors: true, strict: false });

export function isLocalModel(model: ModelConfig): boolean {
  if (LOCAL_PROVIDERS.has(model.provider)) return true;
  try {
    const { endpoint } = resolveModel(model);
    const host = new URL(endpoint).hostname;
    return LOOPBACK_HOSTS.has(host);
  } catch {
    return false;
  }
}

export function getGatewayConfigPath(projectRoot: string): string {
  return path.join(projectRoot, ".aide", "gateway.yaml");
}

export function createDefaultGatewayConfig(project: LoadedAideProject): GatewayConfig {
  const models = project.manifest.models ?? [];
  const localModel = models.find((m) => isLocalModel(m))?.id ?? models[0]?.id ?? "primary";
  const primaryModel = models[0]?.id ?? "primary";
  const fallbacks = models.slice(1).map((m) => m.id);

  return {
    version: "1",
    routes: [
      {
        id: "restricted-local-only",
        taskType: "*",
        sensitivity: "restricted",
        primary: localModel,
        fallbacks: models.filter((m) => m.id !== localModel && isLocalModel(m)).map((m) => m.id),
        localOnly: true,
        maxRetries: 1,
        retryDelayMs: 50,
      },
      {
        id: "default",
        taskType: "*",
        primary: primaryModel,
        fallbacks,
        maxRetries: 1,
        retryDelayMs: 100,
      },
    ],
    budgets: {
      perRunUsd: 1.0,
      perDayUsd: 25.0,
      perProjectUsd: 250.0,
      rateLimitPerMinute: 60,
    },
    costTable: { ...DEFAULT_COST_TABLE },
    cache: {
      enabled: true,
      ttlSeconds: 3600,
    },
    recordReplay: {
      mode: "off",
      cassette: "default",
    },
  };
}

export function loadGatewayConfig(project: LoadedAideProject): GatewayConfig {
  const filePath = getGatewayConfigPath(project.rootDir);
  if (!fs.existsSync(filePath)) {
    return createDefaultGatewayConfig(project);
  }
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = YAML.parse(raw) as Partial<GatewayConfig> | null;
  const fallback = createDefaultGatewayConfig(project);
  return {
    version: parsed?.version ?? fallback.version,
    routes: Array.isArray(parsed?.routes) && parsed.routes.length > 0 ? parsed.routes : fallback.routes,
    budgets: { ...fallback.budgets, ...(parsed?.budgets ?? {}) },
    costTable: { ...DEFAULT_COST_TABLE, ...(parsed?.costTable ?? {}) },
    cache: { ...fallback.cache, ...(parsed?.cache ?? {}) } as GatewayCacheConfig,
    recordReplay: { ...fallback.recordReplay, ...(parsed?.recordReplay ?? {}) } as GatewayRecordReplayConfig,
  };
}

export function saveGatewayConfig(projectRoot: string, config: GatewayConfig): string {
  const filePath = getGatewayConfigPath(projectRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, YAML.stringify(config), "utf8");
  return filePath;
}

export function computeGatewayCacheKey(
  modelId: string,
  messages: ChatMessage[],
  jsonSchema?: Record<string, unknown>
): string {
  const payload = JSON.stringify({ modelId, messages, jsonSchema: jsonSchema ?? null });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export function estimateCallCostUsd(
  model: ModelConfig,
  promptTokens: number,
  completionTokens: number,
  costTable?: Record<string, GatewayCostEntry>
): number {
  const table = { ...DEFAULT_COST_TABLE, ...(costTable ?? {}) };
  const entry = table[model.id] ?? table[model.model] ?? table[model.provider] ?? { inputPer1kUsd: 0, outputPer1kUsd: 0 };
  const cost = (promptTokens / 1000) * entry.inputPer1kUsd + (completionTokens / 1000) * entry.outputPer1kUsd;
  return Number(cost.toFixed(6));
}

export function resolveGatewayRoute(
  project: LoadedAideProject,
  config: GatewayConfig,
  opts: { taskType?: string; sensitivity?: GatewaySensitivity; inputChars?: number }
): { rule: GatewayRouteRule; candidates: ModelConfig[] } {
  const taskType = opts.taskType ?? "chat";
  const sensitivity = opts.sensitivity ?? "internal";
  const inputChars = opts.inputChars ?? 0;

  const matched =
    config.routes.find((r) => {
      const taskOk = !r.taskType || r.taskType === "*" || r.taskType === taskType;
      const sensOk = !r.sensitivity || r.sensitivity === sensitivity;
      const sizeOk = r.maxInputChars === undefined || inputChars <= r.maxInputChars;
      return taskOk && sensOk && sizeOk;
    }) ?? config.routes[config.routes.length - 1];

  const modelsById = new Map((project.manifest.models ?? []).map((m) => [m.id, m]));
  const ids = [matched.primary, ...(matched.fallbacks ?? [])];
  const requireLocal = sensitivity === "restricted" || matched.localOnly === true;

  const candidates: ModelConfig[] = [];
  for (const id of ids) {
    const model = modelsById.get(id);
    if (!model) continue;
    if (requireLocal && !isLocalModel(model)) continue;
    candidates.push(model);
  }

  return { rule: matched, candidates };
}

function getUsageLogPath(projectRoot: string): string {
  return path.join(projectRoot, ".aide", "runs", "gateway-usage.jsonl");
}

export function readGatewayUsage(projectRoot: string): GatewayUsageRecord[] {
  const filePath = getUsageLogPath(projectRoot);
  if (!fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as GatewayUsageRecord;
      } catch {
        return null;
      }
    })
    .filter((r): r is GatewayUsageRecord => r !== null);
}

function appendGatewayUsage(projectRoot: string, record: GatewayUsageRecord): void {
  const filePath = getUsageLogPath(projectRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
}

export function summarizeGatewayUsage(projectRoot: string, days?: number): GatewayUsageSummary {
  const all = readGatewayUsage(projectRoot);
  const cutoff = days ? Date.now() - days * 86_400_000 : 0;
  const records = days ? all.filter((r) => new Date(r.timestamp).getTime() >= cutoff) : all;

  const summary: GatewayUsageSummary = {
    totalCostUsd: 0,
    totalCalls: records.length,
    cacheHits: 0,
    fallbackCalls: 0,
    byModel: {},
    byAgent: {},
    byDay: {},
  };

  for (const r of records) {
    summary.totalCostUsd = Number((summary.totalCostUsd + r.costUsd).toFixed(6));
    if (r.cacheStatus === "hit") summary.cacheHits += 1;
    if (r.fallbackUsed) summary.fallbackCalls += 1;

    const m = summary.byModel[r.modelId] ?? { calls: 0, costUsd: 0, promptTokens: 0, completionTokens: 0 };
    m.calls += 1;
    m.costUsd = Number((m.costUsd + r.costUsd).toFixed(6));
    m.promptTokens += r.promptTokens;
    m.completionTokens += r.completionTokens;
    summary.byModel[r.modelId] = m;

    const agentKey = r.agentId ?? "default";
    const a = summary.byAgent[agentKey] ?? { calls: 0, costUsd: 0 };
    a.calls += 1;
    a.costUsd = Number((a.costUsd + r.costUsd).toFixed(6));
    summary.byAgent[agentKey] = a;

    const d = summary.byDay[r.day] ?? { calls: 0, costUsd: 0 };
    d.calls += 1;
    d.costUsd = Number((d.costUsd + r.costUsd).toFixed(6));
    summary.byDay[r.day] = d;
  }

  return summary;
}

export function checkGatewayBudgets(
  projectRoot: string,
  budgets: GatewayBudgetConfig | undefined,
  runId?: string
): void {
  if (!budgets) return;
  const records = readGatewayUsage(projectRoot);
  const today = new Date().toISOString().slice(0, 10);
  const oneMinuteAgo = Date.now() - 60_000;

  if (budgets.rateLimitPerMinute !== undefined) {
    const recent = records.filter(
      (r) => r.cacheStatus === "miss" && new Date(r.timestamp).getTime() >= oneMinuteAgo
    ).length;
    if (recent >= budgets.rateLimitPerMinute) {
      throw new GatewayBudgetError(
        "rate_limit",
        recent,
        budgets.rateLimitPerMinute,
        `Gateway rate limit exceeded: ${recent}/${budgets.rateLimitPerMinute} calls in the last minute`
      );
    }
  }

  if (budgets.perRunUsd !== undefined && runId) {
    const runSpent = records.filter((r) => r.runId === runId).reduce((acc, r) => acc + r.costUsd, 0);
    if (runSpent >= budgets.perRunUsd) {
      throw new GatewayBudgetError(
        "run",
        Number(runSpent.toFixed(6)),
        budgets.perRunUsd,
        `Run budget exceeded for "${runId}": spent $${runSpent.toFixed(4)} >= limit $${budgets.perRunUsd.toFixed(4)}`
      );
    }
  }

  if (budgets.perDayUsd !== undefined) {
    const daySpent = records.filter((r) => r.day === today).reduce((acc, r) => acc + r.costUsd, 0);
    if (daySpent >= budgets.perDayUsd) {
      throw new GatewayBudgetError(
        "day",
        Number(daySpent.toFixed(6)),
        budgets.perDayUsd,
        `Daily budget exceeded (${today}): spent $${daySpent.toFixed(4)} >= limit $${budgets.perDayUsd.toFixed(4)}`
      );
    }
  }

  if (budgets.perProjectUsd !== undefined) {
    const projSpent = records.reduce((acc, r) => acc + r.costUsd, 0);
    if (projSpent >= budgets.perProjectUsd) {
      throw new GatewayBudgetError(
        "project",
        Number(projSpent.toFixed(6)),
        budgets.perProjectUsd,
        `Project budget exceeded: spent $${projSpent.toFixed(4)} >= limit $${budgets.perProjectUsd.toFixed(4)}`
      );
    }
  }
}

function getCacheDir(projectRoot: string): string {
  return path.join(projectRoot, ".aide", "runs", "gateway-cache");
}

function readCacheEntry(projectRoot: string, key: string, ttlSeconds: number): ChatResult | null {
  const filePath = path.join(getCacheDir(projectRoot), `${key}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const entry = JSON.parse(fs.readFileSync(filePath, "utf8")) as { savedAt: number; response: ChatResult };
    if (ttlSeconds > 0 && Date.now() - entry.savedAt > ttlSeconds * 1000) return null;
    return entry.response;
  } catch {
    return null;
  }
}

function writeCacheEntry(projectRoot: string, key: string, response: ChatResult): void {
  const dir = getCacheDir(projectRoot);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ savedAt: Date.now(), response }), "utf8");
}

export function clearGatewayCache(projectRoot: string): number {
  const dir = getCacheDir(projectRoot);
  if (!fs.existsSync(dir)) return 0;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  for (const f of files) fs.unlinkSync(path.join(dir, f));
  return files.length;
}

export function getGatewayCacheStats(projectRoot: string): { entries: number; bytes: number } {
  const dir = getCacheDir(projectRoot);
  if (!fs.existsSync(dir)) return { entries: 0, bytes: 0 };
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  let bytes = 0;
  for (const f of files) bytes += fs.statSync(path.join(dir, f)).size;
  return { entries: files.length, bytes };
}

function getCassettePath(projectRoot: string, cassetteName: string): string {
  const safe = cassetteName.replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(projectRoot, ".aide", "runs", "gateway-cassettes", `${safe}.json`);
}

function readCassette(projectRoot: string, cassetteName: string): Record<string, ChatResult> {
  const filePath = getCassettePath(projectRoot, cassetteName);
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, ChatResult>;
  } catch {
    return {};
  }
}

function writeCassetteEntry(projectRoot: string, cassetteName: string, key: string, response: ChatResult): void {
  const filePath = getCassettePath(projectRoot, cassetteName);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = readCassette(projectRoot, cassetteName);
  existing[key] = response;
  fs.writeFileSync(filePath, JSON.stringify(existing, null, 2), "utf8");
}

function tryParseStructuredJson(
  content: string,
  schema: Record<string, unknown>
): { ok: true; value: unknown } | { ok: false; error: string } {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
  const validate = ajv.compile(schema);
  if (!validate(parsed)) {
    const errors = (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`).join("; ");
    return { ok: false, error: `Schema validation failed: ${errors}` };
  }
  return { ok: true, value: parsed };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Routes an LLM call through the AIDE Model Gateway:
 * - Sensitivity-aware local-only enforcement
 * - Network policy enforcement (never calls disallowed endpoints)
 * - Budget & rate-limit enforcement (hard stop with GatewayBudgetError)
 * - Response cache and record/replay cassettes
 * - Primary + fallback chain with retries and attempt tracing
 * - Optional structured output JSON Schema validation with repair retries
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function callThroughGateway(
  project: LoadedAideProject,
  req: GatewayCallRequest,
  configOverride?: GatewayConfig
): Promise<GatewayCallResult> {
  const config = configOverride ?? loadGatewayConfig(project);
  const inputChars = req.messages.reduce((sum, m) => sum + (m.content?.length ?? 0), 0);
  const { rule, candidates } = resolveGatewayRoute(project, config, {
    taskType: req.taskType,
    sensitivity: req.sensitivity,
    inputChars,
  });

  if (candidates.length === 0) {
    throw new Error(
      `No eligible models for route "${rule.id}" (sensitivity=${req.sensitivity ?? "internal"}). ` +
        (req.sensitivity === "restricted" || rule.localOnly
          ? "Restricted data requires a local model (local-ollama, local-vllm, or loopback endpoint)."
          : "Configure models in aide.yaml.")
    );
  }

  const primaryModel = candidates[0];
  const cacheKey = computeGatewayCacheKey(primaryModel.id, req.messages, req.jsonSchema);
  const recordMode = config.recordReplay?.mode ?? "off";
  const cassetteName = config.recordReplay?.cassette ?? "default";

  // 1. Replay mode takes precedence (deterministic offline tests)
  if (recordMode === "replay") {
    const cassette = readCassette(project.rootDir, cassetteName);
    const replayed = cassette[cacheKey];
    if (!replayed) {
      throw new Error(`Gateway replay miss for key ${cacheKey.slice(0, 12)} in cassette "${cassetteName}"`);
    }
    const parsed = req.jsonSchema ? tryParseStructuredJson(replayed.content, req.jsonSchema) : null;
    return {
      response: replayed,
      parsedJson: parsed && parsed.ok ? parsed.value : undefined,
      routeId: rule.id,
      modelId: primaryModel.id,
      fallbackUsed: false,
      cacheStatus: "replay",
      cacheKey,
      costUsd: 0,
      repairAttempts: 0,
      attempts: [],
    };
  }

  // 2. Response cache check
  const cacheEnabled = Boolean(config.cache?.enabled) && !req.bypassCache;
  if (cacheEnabled) {
    const cached = readCacheEntry(project.rootDir, cacheKey, config.cache?.ttlSeconds ?? 3600);
    if (cached) {
      const parsed = req.jsonSchema ? tryParseStructuredJson(cached.content, req.jsonSchema) : null;
      const now = new Date();
      appendGatewayUsage(project.rootDir, {
        timestamp: now.toISOString(),
        day: now.toISOString().slice(0, 10),
        runId: req.runId,
        agentId: req.agentId,
        taskType: req.taskType ?? "chat",
        modelId: primaryModel.id,
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        cacheStatus: "hit",
        fallbackUsed: false,
      });
      return {
        response: cached,
        parsedJson: parsed && parsed.ok ? parsed.value : undefined,
        routeId: rule.id,
        modelId: primaryModel.id,
        fallbackUsed: false,
        cacheStatus: "hit",
        cacheKey,
        costUsd: 0,
        repairAttempts: 0,
        attempts: [],
      };
    }
  }

  // 3. Enforce budgets & rate limits before spending
  checkGatewayBudgets(project.rootDir, config.budgets, req.runId);

  const invoker = req.invoker ?? baseChat;
  const maxRetries = Math.max(0, rule.maxRetries ?? 0);
  const retryDelayMs = Math.max(0, rule.retryDelayMs ?? 50);
  const attempts: GatewayAttemptTrace[] = [];

  let chosenModel: ModelConfig | null = null;
  let response: ChatResult | null = null;
  let lastError: Error | null = null;

  for (const model of candidates) {
    const { endpoint } = resolveModel(model);
    // Network policy check: never route to a forbidden endpoint
    try {
      assertEndpointAllowed(project, `${endpoint}/chat/completions`);
    } catch (err) {
      attempts.push({
        modelId: model.id,
        endpoint,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        latencyMs: 0,
        attempt: 1,
      });
      lastError = err instanceof Error ? err : new Error(String(err));
      continue;
    }

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      const start = Date.now();
      try {
        response = await invoker(project, model, req.messages, req.tools);
        attempts.push({
          modelId: model.id,
          endpoint,
          ok: true,
          latencyMs: Date.now() - start,
          attempt,
        });
        chosenModel = model;
        break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        attempts.push({
          modelId: model.id,
          endpoint,
          ok: false,
          error: msg,
          latencyMs: Date.now() - start,
          attempt,
        });
        lastError = err instanceof Error ? err : new Error(msg);
        if (attempt <= maxRetries && retryDelayMs > 0) {
          await sleep(retryDelayMs);
        }
      }
    }
    if (chosenModel && response) break;
  }

  if (!chosenModel || !response) {
    throw new Error(
      `All gateway candidates failed for route "${rule.id}": ${lastError?.message ?? "unknown error"}`
    );
  }

  // 4. Structured output enforcement with repair retries
  let parsedJson: unknown;
  let repairAttempts = 0;
  let totalPromptTokens = response.inputTokens || Math.ceil(inputChars / 4);
  let totalCompletionTokens = response.outputTokens || Math.ceil((response.content?.length ?? 0) / 4);

  if (req.jsonSchema) {
    let check = tryParseStructuredJson(response.content, req.jsonSchema);
    const maxRepairs = Math.max(0, req.maxRepairRetries ?? 2);
    while (!check.ok && repairAttempts < maxRepairs) {
      repairAttempts += 1;
      const repairMessages: ChatMessage[] = [
        ...req.messages,
        { role: "assistant", content: response.content },
        {
          role: "user",
          content:
            `Your previous response did not match the required JSON schema (${check.error}). ` +
            `Return ONLY valid JSON conforming to this schema: ${JSON.stringify(req.jsonSchema)}`,
        },
      ];
      response = await invoker(project, chosenModel, repairMessages, req.tools);
      totalPromptTokens += response.inputTokens || 100;
      totalCompletionTokens += response.outputTokens || Math.ceil((response.content?.length ?? 0) / 4);
      check = tryParseStructuredJson(response.content, req.jsonSchema);
    }
    if (!check.ok) {
      throw new Error(`Structured output failed after ${repairAttempts} repair retries: ${check.error}`);
    }
    parsedJson = check.value;
  }

  const fallbackUsed = chosenModel.id !== primaryModel.id;
  const costUsd = estimateCallCostUsd(chosenModel, totalPromptTokens, totalCompletionTokens, config.costTable);
  const cacheStatus: GatewayCacheStatus = cacheEnabled ? "miss" : "bypass";

  const now = new Date();
  appendGatewayUsage(project.rootDir, {
    timestamp: now.toISOString(),
    day: now.toISOString().slice(0, 10),
    runId: req.runId,
    agentId: req.agentId,
    taskType: req.taskType ?? "chat",
    modelId: chosenModel.id,
    promptTokens: totalPromptTokens,
    completionTokens: totalCompletionTokens,
    costUsd,
    cacheStatus,
    fallbackUsed,
  });

  if (cacheEnabled) {
    writeCacheEntry(project.rootDir, cacheKey, response);
  }
  if (recordMode === "record") {
    writeCassetteEntry(project.rootDir, cassetteName, cacheKey, response);
  }

  return {
    response,
    parsedJson,
    routeId: rule.id,
    modelId: chosenModel.id,
    fallbackUsed,
    cacheStatus,
    cacheKey,
    costUsd,
    repairAttempts,
    attempts,
  };
}

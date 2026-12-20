import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { LoadedAideProject, ModelConfig } from "../types.js";
import { assertEndpointAllowed } from "./network.js";
import { defaultSecretStore } from "../secrets/store.js";

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
}

export interface ChatResult {
  content: string;
  toolCalls: ToolCall[];
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

const DEFAULT_ENDPOINTS: Partial<Record<ModelConfig["provider"], string>> = {
  local: "http://127.0.0.1:11434/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
};

const DEFAULT_KEY_ENV: Partial<Record<ModelConfig["provider"], string>> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

/** API keys are only ever read from environment variables, never from aide.yaml. */
export function resolveModel(model: ModelConfig): { endpoint: string; keyEnv?: string; apiKey?: string } {
  const endpoint = (model.endpoint ?? DEFAULT_ENDPOINTS[model.provider] ?? "").replace(/\/+$/, "");
  if (!endpoint) throw new Error(`Model "${model.id}" needs an "endpoint" for provider "${model.provider}"`);
  if (model.provider === "google" || model.provider === "bedrock") {
    throw new Error(`Provider "${model.provider}" is not supported yet`);
  }
  const keyEnv = model.apiKeyEnv ?? DEFAULT_KEY_ENV[model.provider];
  return { endpoint, keyEnv, apiKey: keyEnv ? defaultSecretStore.resolveSecret(keyEnv) : undefined };
}

async function request(
  project: LoadedAideProject,
  model: ModelConfig,
  route: string,
  body?: unknown,
  timeoutMs = 120_000
): Promise<any> {
  const { endpoint, apiKey } = resolveModel(model);
  const url = `${endpoint}${route}`;
  assertEndpointAllowed(project, url);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (model.provider === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    if (apiKey) headers["x-api-key"] = apiKey;
  } else if (model.provider === "azure") {
    if (apiKey) headers["api-key"] = apiKey;
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

export async function listModels(project: LoadedAideProject, model: ModelConfig): Promise<string[]> {
  const data = await request(project, model, "/models", undefined, 10_000);
  return (data.data ?? []).map((m: { id: string }) => m.id);
}

export async function chat(
  project: LoadedAideProject,
  model: ModelConfig,
  messages: ChatMessage[],
  tools: ToolSpec[] = []
): Promise<ChatResult> {
  const started = Date.now();
  if (model.provider === "anthropic") {
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
    const converted: Array<{ role: string; content: any }> = [];
    for (const m of messages) {
      if (m.role === "system") continue;
      if (m.role === "tool") {
        const block = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content };
        const last = converted[converted.length - 1];
        if (last?.role === "user" && Array.isArray(last.content)) last.content.push(block);
        else converted.push({ role: "user", content: [block] });
      } else if (m.toolCalls?.length) {
        converted.push({
          role: "assistant",
          content: [
            ...(m.content ? [{ type: "text", text: m.content }] : []),
            ...m.toolCalls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.arguments })),
          ],
        });
      } else {
        converted.push({ role: m.role, content: m.content });
      }
    }
    const data = await request(project, model, "/messages", {
      model: model.model,
      max_tokens: model.maxTokens ?? 2048,
      ...(model.temperature !== undefined ? { temperature: model.temperature } : {}),
      ...(system ? { system } : {}),
      messages: converted,
      ...(tools.length
        ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }
        : {}),
    });
    const blocks: any[] = data.content ?? [];
    return {
      content: blocks.filter((b) => b.type === "text").map((b) => b.text).join(""),
      toolCalls: blocks
        .filter((b) => b.type === "tool_use")
        .map((b) => ({ id: b.id, name: b.name, arguments: b.input ?? {} })),
      inputTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0,
      latencyMs: Date.now() - started,
    };
  }

  const data = await request(project, model, "/chat/completions", {
    ...(model.maxTokens !== undefined ? { max_tokens: model.maxTokens } : {}),
    model: model.model,
    ...(model.temperature !== undefined ? { temperature: model.temperature } : {}),
    messages: messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
      ...(m.toolCalls?.length
        ? {
            tool_calls: m.toolCalls.map((c) => ({
              id: c.id,
              type: "function",
              function: { name: c.name, arguments: JSON.stringify(c.arguments) },
            })),
          }
        : {}),
    })),
    ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: t })) } : {}),
  });
  const message = data.choices?.[0]?.message ?? {};
  return {
    content: message.content ?? "",
    toolCalls: (message.tool_calls ?? []).map((c: any, i: number) => ({
      id: c.id ?? `call_${i}`,
      name: c.function?.name ?? "",
      arguments: safeParse(c.function?.arguments),
    })),
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
    latencyMs: Date.now() - started,
  };
}

function safeParse(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string") return (raw as Record<string, unknown>) ?? {};
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}

export interface ModelTestResult {
  id: string;
  ok: boolean;
  detail: string;
  latencyMs?: number;
  toolsSupported?: boolean;
}

/** Sends a one-line prompt and a lightweight tool capability probe (#91). */
export async function testModel(project: LoadedAideProject, model: ModelConfig): Promise<ModelTestResult> {
  try {
    const res = await chat(project, model, [{ role: "user", content: "Reply with the single word: ok" }]);
    let toolsSupported = false;
    try {
      const probe = await chat(
        project,
        model,
        [{ role: "user", content: "Call the ping tool now." }],
        [{ name: "ping", description: "Health check tool", parameters: { type: "object", properties: {} } }]
      );
      toolsSupported = probe.toolCalls.some((c) => c.name === "ping");
    } catch {
      toolsSupported = false;
    }
    return {
      id: model.id,
      ok: true,
      latencyMs: res.latencyMs,
      toolsSupported,
      detail: `${res.content.trim().slice(0, 60)} · tools: ${toolsSupported ? "yes" : "no"}`,
    };
  } catch (err) {
    return { id: model.id, ok: false, detail: describeError(err) };
  }
}

export function describeError(err: unknown): string {
  const e = err as Error & { cause?: { code?: string } };
  return e.cause?.code ? `${e.message} (${e.cause.code})` : e.message;
}

/** Adds or replaces a model in aide.yaml, preserving comments and formatting elsewhere. */
export function saveModel(rootDir: string, model: ModelConfig): void {
  if (!model.id || !model.model || !model.provider) throw new Error("Model needs id, provider and model");
  const file = path.join(rootDir, "aide.yaml");
  const doc = YAML.parseDocument(fs.readFileSync(file, "utf8"));
  const clean = Object.fromEntries(Object.entries(model).filter(([, v]) => v !== undefined && v !== ""));
  const current = (doc.toJS().models ?? []) as ModelConfig[];
  const index = current.findIndex((m) => m.id === model.id);
  if (!doc.has("models")) doc.set("models", doc.createNode([clean]));
  else if (index === -1) doc.addIn(["models"], doc.createNode(clean));
  else doc.setIn(["models", index], doc.createNode(clean));
  fs.writeFileSync(file, doc.toString(), "utf8");
}

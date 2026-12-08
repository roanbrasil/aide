import type {
  AidePlugin,
  ChatStreamChunk,
  CompletionRequest,
  CompletionResult,
  EmbeddingResult,
  LoadedAideProject,
  ModelConfig,
  ModelProviderAdapter,
  ModelRole,
} from "../types.js";
import { chat as baseChat, resolveModel, type ChatMessage, type ToolSpec } from "./client.js";
import { assertEndpointAllowed } from "./network.js";
import type { PluginRegistry } from "../plugins/registry.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";

function buildAuthHeaders(model: ModelConfig, apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (model.provider === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    if (apiKey) headers["x-api-key"] = apiKey;
  } else if (model.provider === "azure") {
    if (apiKey) headers["api-key"] = apiKey;
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

/**
 * Shared OpenAI-compatible adapter supporting Ollama, vLLM, client VPC gateways,
 * OpenAI, and Azure OpenAI: chat, SSE streaming, FIM completion, and embeddings.
 */
function createOpenAiCompatAdapter(
  id: string,
  supported: Set<ModelConfig["provider"]>
): ModelProviderAdapter {
  return {
    id,
    supports: (provider) => supported.has(provider),

    async chat(project, model, messages, tools = []) {
      return baseChat(project, model, messages as ChatMessage[], tools as ToolSpec[]);
    },

    async *chatStream(project, model, messages, signal): AsyncGenerator<ChatStreamChunk> {
      const { endpoint, apiKey } = resolveModel(model);
      const url = `${endpoint}/chat/completions`;
      assertEndpointAllowed(project, url);

      const res = await fetch(url, {
        method: "POST",
        headers: buildAuthHeaders(model, apiKey),
        body: JSON.stringify({
          model: model.model,
          stream: true,
          ...(model.temperature !== undefined ? { temperature: model.temperature } : {}),
          ...(model.maxTokens !== undefined ? { max_tokens: model.maxTokens } : {}),
          messages,
        }),
        redirect: "error",
        signal,
      });

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status} from ${url}: ${errText.slice(0, 300)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") {
            yield { delta: "", done: true };
            return;
          }
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            const delta = parsed.choices?.[0]?.delta?.content ?? "";
            const finished = Boolean(parsed.choices?.[0]?.finish_reason);
            if (delta || finished) {
              yield {
                delta,
                done: finished,
                inputTokens: parsed.usage?.prompt_tokens,
                outputTokens: parsed.usage?.completion_tokens,
              };
            }
          } catch {
            // Ignore keep-alive comments or partial non-JSON lines
          }
        }
      }
      yield { delta: "", done: true };
    },

    async complete(project, model, req: CompletionRequest, signal): Promise<CompletionResult> {
      const started = Date.now();
      const { endpoint, apiKey } = resolveModel(model);
      const url = `${endpoint}/completions`;
      assertEndpointAllowed(project, url);

      const res = await fetch(url, {
        method: "POST",
        headers: buildAuthHeaders(model, apiKey),
        body: JSON.stringify({
          model: model.model,
          prompt: req.prefix,
          ...(req.suffix ? { suffix: req.suffix } : {}),
          max_tokens: req.maxTokens ?? model.maxTokens ?? 128,
          temperature: model.temperature ?? 0.1,
          ...(req.stop?.length ? { stop: req.stop } : {}),
        }),
        redirect: "error",
        signal,
      });

      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ text?: string }> };
        return {
          text: data.choices?.[0]?.text ?? "",
          latencyMs: Date.now() - started,
          model: model.model,
        };
      }

      // Graceful fallback to chat FIM prompt if server only implements /chat/completions
      const chatRes = await baseChat(project, model, [
        {
          role: "system",
          content: "Complete the code at <CURSOR>. Return ONLY the inserted code with no markdown fences.",
        },
        {
          role: "user",
          content: `${req.prefix}<CURSOR>${req.suffix ?? ""}`,
        },
      ]);
      return {
        text: chatRes.content,
        latencyMs: Date.now() - started,
        model: model.model,
      };
    },

    async embed(project, model, texts: string[], signal): Promise<EmbeddingResult> {
      const started = Date.now();
      const { endpoint, apiKey } = resolveModel(model);
      const url = `${endpoint}/embeddings`;
      assertEndpointAllowed(project, url);

      const res = await fetch(url, {
        method: "POST",
        headers: buildAuthHeaders(model, apiKey),
        body: JSON.stringify({
          model: model.model,
          input: texts,
        }),
        redirect: "error",
        signal,
      });

      const bodyText = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${url}: ${bodyText.slice(0, 300)}`);
      }
      const data = JSON.parse(bodyText) as { data?: Array<{ embedding?: number[] }> };
      const vectors = (data.data ?? []).map((d) => d.embedding ?? []);
      return {
        vectors,
        dimensions: vectors[0]?.length ?? 0,
        model: model.model,
        latencyMs: Date.now() - started,
      };
    },
  };
}

/** Built-in local-first & client-VPC model provider plugin (always enabled, zero telemetry). */
export const localModelProviderPlugin: AidePlugin = {
  id: "@aide-ide/plugin-models-local",
  name: "AIDE Local & Client VPC Models",
  version: "0.1.0",
  description: "Local Ollama/vLLM and private client OpenAI-compatible model provider",
  modelProviders: {
    local: createOpenAiCompatAdapter("local", new Set(["local", "client_endpoint"])),
  },
};

/** Opt-in cloud model provider plugin (gated by network policy & aide.yaml). */
export const cloudModelProviderPlugin: AidePlugin = {
  id: "@aide-ide/plugin-models-cloud",
  name: "AIDE Cloud Model Providers (Opt-In)",
  version: "0.1.0",
  description: "Opt-in OpenAI, Anthropic, and Azure OpenAI providers respecting network.mode",
  modelProviders: {
    openai_azure: createOpenAiCompatAdapter("openai_azure", new Set(["openai", "azure"])),
    anthropic: {
      id: "anthropic",
      supports: (p) => p === "anthropic",
      async chat(project, model, messages, tools = []) {
        return baseChat(project, model, messages as ChatMessage[], tools as ToolSpec[]);
      },
      async *chatStream(project, model, messages): AsyncGenerator<ChatStreamChunk> {
        const res = await baseChat(project, model, messages as ChatMessage[], []);
        yield {
          delta: res.content,
          done: true,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
        };
      },
      async complete(project, model, req): Promise<CompletionResult> {
        const started = Date.now();
        const res = await baseChat(project, model, [
          { role: "system", content: "Complete the code at <CURSOR>. Return ONLY the inserted code." },
          { role: "user", content: `${req.prefix}<CURSOR>${req.suffix ?? ""}` },
        ]);
        return { text: res.content, latencyMs: Date.now() - started, model: model.model };
      },
      async embed(): Promise<EmbeddingResult> {
        throw new Error('Provider "anthropic" does not expose a native embeddings endpoint; configure a local or embeddings model.');
      },
    },
  },
};

/**
 * Resolves the right ModelConfig for a given agent, role, or explicit modelId (#F1).
 * Priority: explicit modelId -> agent.model -> role match -> capability match -> first model.
 */
export function resolveModelForAgent(
  project: LoadedAideProject,
  options: { modelId?: string; agentId?: string; role?: ModelRole } = {}
): ModelConfig {
  const models = project.manifest.models ?? [];
  if (models.length === 0) {
    throw new Error("No models configured in aide.yaml");
  }
  if (options.modelId) {
    const exact = models.find((m) => m.id === options.modelId);
    if (!exact) throw new Error(`Model "${options.modelId}" not found in aide.yaml`);
    return exact;
  }
  if (options.agentId) {
    const agent = project.manifest.agents.find((a) => a.id === options.agentId);
    if (agent?.model) {
      const bound = models.find((m) => m.id === agent.model);
      if (bound) return bound;
    }
  }
  if (options.role && options.role !== "default") {
    const byRole = models.find((m) => m.role === options.role);
    if (byRole) return byRole;
    const byCap = models.find((m) => m.capabilities?.includes(options.role as "chat" | "completion" | "embeddings"));
    if (byCap) return byCap;
  }
  return models.find((m) => m.role === "default") ?? models[0];
}

export function getProviderAdapter(
  model: ModelConfig,
  registry: PluginRegistry = createDefaultPluginRegistry()
): ModelProviderAdapter {
  const adapter = registry.getModelProvider(model.provider);
  if (!adapter) {
    throw new Error(
      `No ModelProvider plugin registered for provider "${model.provider}". Register a provider plugin in PluginRegistry.`
    );
  }
  return adapter;
}

export async function* streamChat(
  project: LoadedAideProject,
  messages: Array<{ role: "system" | "user" | "assistant" | "tool"; content: string | Array<Record<string, unknown>> }>,
  options: { modelId?: string; agentId?: string; signal?: AbortSignal; registry?: PluginRegistry } = {}
): AsyncGenerator<ChatStreamChunk> {
  const model = resolveModelForAgent(project, { modelId: options.modelId, agentId: options.agentId, role: "chat" });
  const adapter = getProviderAdapter(model, options.registry);
  yield* adapter.chatStream(project, model, messages, options.signal);
}

export async function completeCode(
  project: LoadedAideProject,
  req: CompletionRequest,
  options: { modelId?: string; agentId?: string; signal?: AbortSignal; registry?: PluginRegistry } = {}
): Promise<CompletionResult> {
  const model = resolveModelForAgent(project, { modelId: options.modelId, agentId: options.agentId, role: "completion" });
  const adapter = getProviderAdapter(model, options.registry);
  return adapter.complete(project, model, req, options.signal);
}

export async function embedTexts(
  project: LoadedAideProject,
  texts: string[],
  options: { modelId?: string; agentId?: string; signal?: AbortSignal; registry?: PluginRegistry } = {}
): Promise<EmbeddingResult> {
  const model = resolveModelForAgent(project, { modelId: options.modelId, agentId: options.agentId, role: "embeddings" });
  const adapter = getProviderAdapter(model, options.registry);
  return adapter.embed(project, model, texts, options.signal);
}

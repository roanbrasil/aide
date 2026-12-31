import crypto from "node:crypto";
import type {
  AidePlugin,
  CompletionProviderAdapter,
  LoadedAideProject,
} from "../types.js";
import { completeCode } from "../models/providers.js";
import type { PluginRegistry } from "../plugins/registry.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";

export interface InlineCompletionRequest {
  filePath?: string;
  language?: string;
  prefix: string;
  suffix?: string;
  maxTokens?: number;
  latencyBudgetMs?: number;
  mode?: "fim" | "next-edit";
  modelId?: string;
  signal?: AbortSignal;
  registry?: PluginRegistry;
}

export interface InlineCompletionResponse {
  suggestion: string;
  cached: boolean;
  cancelled: boolean;
  latencyMs: number;
  model: string;
  mode: "fim" | "next-edit";
}

const SENSITIVE_FILE_RE = /(^|\/)(\.env(\..+)?|.*\.pem|.*\.key|id_rsa(\.pub)?|secrets\.enc\.json)$/i;
const MAX_CACHE_ENTRIES = 128;
const completionCache = new Map<string, { suggestion: string; model: string }>();

function cacheKey(modelId: string | undefined, filePath: string | undefined, prefix: string, suffix: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${modelId ?? ""}\0${filePath ?? ""}\0${prefix}\0${suffix}`)
    .digest("hex");
  return hash;
}

function setCache(key: string, value: { suggestion: string; model: string }): void {
  if (completionCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = completionCache.keys().next().value;
    if (oldest) completionCache.delete(oldest);
  }
  completionCache.set(key, value);
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function clearCompletionCache(): void {
  completionCache.clear();
}

function cleanSuggestion(raw: string): string {
  // Strip accidental markdown code fences from small local models
  const trimmed = raw.replace(/^```[a-zA-Z0-9_-]*\r?\n/, "").replace(/\r?\n```$/, "");
  return trimmed;
}

const defaultFimCompletionProvider: CompletionProviderAdapter = {
  id: "local-fim",
  async complete(project, req, signal) {
    return completeCode(
      project,
      {
        prefix: req.prefix,
        suffix: req.suffix,
        language: req.language,
        maxTokens: req.maxTokens ?? 96,
        stop: req.stop ?? ["\n\n\n", "```"],
      },
      { modelId: req.modelId, signal }
    );
  },
};

export const coreCompletionPlugin: AidePlugin = {
  id: "@aide-ide/plugin-completion",
  name: "AIDE Inline Completion (FIM)",
  version: "0.1.0",
  description: "Local-first, cancellable Tab / FIM inline completion with prefix caching and latency budget.",
  lifecyclePhase: "build",
  completionProviders: {
    "local-fim": defaultFimCompletionProvider,
  },
};

/**
 * Requests a cancellable inline code completion (Tab / multi-line / next-edit)
 * with LRU prefix caching, secret-file refusal, and a strict latency budget
 * (default 300ms for local models).
 */
export async function requestInlineCompletion(
  project: LoadedAideProject,
  req: InlineCompletionRequest
): Promise<InlineCompletionResponse> {
  const started = Date.now();
  const mode = req.mode ?? "fim";

  if (req.filePath && SENSITIVE_FILE_RE.test(req.filePath)) {
    return {
      suggestion: "",
      cached: false,
      cancelled: true,
      latencyMs: Date.now() - started,
      model: "",
      mode,
    };
  }

  // Tight context window keeps local FIM latency under 300ms
  const prefix = req.prefix.slice(-2500);
  const suffix = (req.suffix ?? "").slice(0, 800);
  const key = cacheKey(req.modelId, req.filePath, prefix, suffix);

  const hit = completionCache.get(key);
  if (hit) {
    return {
      suggestion: hit.suggestion,
      cached: true,
      cancelled: false,
      latencyMs: Date.now() - started,
      model: hit.model,
      mode,
    };
  }

  const budgetMs = req.latencyBudgetMs ?? 300;
  const ac = new AbortController();
  const onExternalAbort = () => ac.abort();
  if (req.signal) {
    if (req.signal.aborted) {
      return { suggestion: "", cached: false, cancelled: true, latencyMs: Date.now() - started, model: "", mode };
    }
    req.signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => ac.abort(), budgetMs);

  try {
    const reg = req.registry ?? createDefaultPluginRegistry();
    const provider = reg.getCompletionProvider();
    if (!provider) {
      return { suggestion: "", cached: false, cancelled: true, latencyMs: Date.now() - started, model: "", mode };
    }

    const res = await provider.complete(
      project,
      {
        prefix,
        suffix,
        language: req.language,
        maxTokens: req.maxTokens ?? 96,
        filePath: req.filePath,
        modelId: req.modelId,
        mode,
      },
      ac.signal
    );

    const suggestion = cleanSuggestion(res.text);
    if (suggestion) {
      setCache(key, { suggestion, model: res.model });
    }
    return {
      suggestion,
      cached: false,
      cancelled: false,
      latencyMs: Date.now() - started,
      model: res.model,
      mode,
    };
  } catch (err) {
    const isAbort =
      ac.signal.aborted ||
      (err as { name?: string })?.name === "AbortError" ||
      (err as { name?: string })?.name === "TimeoutError";
    if (isAbort) {
      return {
        suggestion: "",
        cached: false,
        cancelled: true,
        latencyMs: Date.now() - started,
        model: "",
        mode,
      };
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (req.signal) req.signal.removeEventListener("abort", onExternalAbort);
  }
}

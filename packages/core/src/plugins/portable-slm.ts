import { listOllamaModels, probeLocalRuntimes } from "../models/manager.js";

export interface PortableSlmProfile {
  id: string;
  name: string;
  sizeMb: number;
  minRamGb: number;
  cpuOnlyFriendly: boolean;
  runtime: "ollama" | "llamafile" | "llama.cpp";
  pullCommand: string;
  bestFor: string;
}

export interface PortableSlmStatus {
  ready: boolean;
  activeModel: string | null;
  endpoint: string;
  installedSlms: string[];
  recommendedSetupCommand?: string;
}

export interface PortableSlmChatResult {
  model: string;
  endpoint: string;
  content: string;
  latencyMs: number;
  isMock: false;
}

export const PORTABLE_SLM_CATALOG: PortableSlmProfile[] = [
  {
    id: "aide-slm:latest",
    name: "AIDE-SLM 0.5B (Official Daath AI Portable SLM)",
    sizeMb: 370,
    minRamGb: 2,
    cpuOnlyFriendly: true,
    runtime: "ollama",
    pullCommand: "ollama create aide-slm:latest -f Modelfile",
    bestFor: "Specialized in aide.yaml, @aide.node graphs, guardrails, FastAPI, and strict JSON tool calls.",
  },
  {
    id: "qwen2.5-coder:0.5b",
    name: "Qwen 2.5 Coder 0.5B (Ultra-Light)",
    sizeMb: 370,
    minRamGb: 2,
    cpuOnlyFriendly: true,
    runtime: "ollama",
    pullCommand: "ollama pull qwen2.5-coder:0.5b",
    bestFor: "Instant CPU-only FIM completion, routing, and quick coding assistance on any laptop.",
  },
  {
    id: "qwen3:0.6b",
    name: "Qwen 3 0.6B",
    sizeMb: 520,
    minRamGb: 2,
    cpuOnlyFriendly: true,
    runtime: "ollama",
    pullCommand: "ollama pull qwen3:0.6b",
    bestFor: "Lightweight structured extraction and classification in air-gapped environments.",
  },
  {
    id: "gemma3:1b",
    name: "Gemma 3 1B",
    sizeMb: 815,
    minRamGb: 4,
    cpuOnlyFriendly: true,
    runtime: "ollama",
    pullCommand: "ollama pull gemma3:1b",
    bestFor: "Fast CPU-only summarization and assistant chat with low memory footprint.",
  },
  {
    id: "llama3.2:1b",
    name: "Llama 3.2 1B Instruct",
    sizeMb: 1300,
    minRamGb: 4,
    cpuOnlyFriendly: true,
    runtime: "ollama",
    pullCommand: "ollama pull llama3.2:1b",
    bestFor: "General-purpose edge & Raspberry Pi 5 local chat.",
  },
];

/**
 * Probes live local Ollama models and picks the lightest installed portable SLM (or smallest local model).
 */
export async function inspectPortableSlmStatus(
  ollamaBaseUrl = "http://127.0.0.1:11434"
): Promise<PortableSlmStatus> {
  const endpoint = ollamaBaseUrl.replace(/\/$/, "");
  const runtimes = await probeLocalRuntimes(endpoint);
  const ollamaUp = Boolean(runtimes.find((r) => r.id === "ollama")?.running);
  if (!ollamaUp) {
    return {
      ready: false,
      activeModel: null,
      endpoint,
      installedSlms: [],
      recommendedSetupCommand: "ollama serve && ollama pull qwen2.5-coder:0.5b",
    };
  }

  const installed = await listOllamaModels(endpoint);
  const catalogIds = new Set(PORTABLE_SLM_CATALOG.map((c) => c.id));
  const installedSlms = installed.filter((m) => catalogIds.has(m.name) || m.sizeGb <= 3.5).map((m) => m.name);
  const preferred =
    PORTABLE_SLM_CATALOG.find((c) => installed.some((m) => m.name === c.id))?.id ??
    installed.sort((a, b) => a.sizeBytes - b.sizeBytes)[0]?.name ??
    null;

  return {
    ready: Boolean(preferred),
    activeModel: preferred,
    endpoint,
    installedSlms,
    ...(!preferred ? { recommendedSetupCommand: "ollama pull qwen2.5-coder:0.5b" } : {}),
  };
}

/**
 * Executes a real local chat completion against a portable SLM via Ollama `/api/chat`.
 * Never simulates responses: throws if the local runtime is unreachable.
 */
export async function runPortableSlmChat(
  prompt: string,
  opts: { model?: string; systemPrompt?: string; ollamaBaseUrl?: string; timeoutMs?: number } = {}
): Promise<PortableSlmChatResult> {
  const endpoint = (opts.ollamaBaseUrl ?? "http://127.0.0.1:11434").replace(/\/$/, "");
  let model = opts.model;
  if (!model) {
    const status = await inspectPortableSlmStatus(endpoint);
    if (!status.activeModel) {
      throw new Error(`No local portable SLM available at ${endpoint}. Run: ${status.recommendedSetupCommand}`);
    }
    model = status.activeModel;
  }

  const messages: Array<{ role: string; content: string }> = [];
  if (opts.systemPrompt) messages.push({ role: "system", content: opts.systemPrompt });
  messages.push({ role: "user", content: prompt });

  const started = Date.now();
  const res = await fetch(`${endpoint}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, stream: false, options: { temperature: 0.1 } }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
  });
  if (!res.ok) {
    throw new Error(`Portable SLM (${model}) returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as { message?: { content?: string }; response?: string };
  const content = (data.message?.content ?? data.response ?? "").trim();
  return {
    model,
    endpoint,
    content,
    latencyMs: Date.now() - started,
    isMock: false,
  };
}

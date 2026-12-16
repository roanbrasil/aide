import os from "node:os";
import { spawnSync } from "node:child_process";

export interface LocalHardwareInfo {
  platform: string;
  arch: string;
  cpus: number;
  totalRamGb: number;
  freeRamGb: number;
  gpu?: {
    name: string;
    vramMb: number;
  };
}

export interface LocalRuntimeStatus {
  id: "ollama" | "llama.cpp" | "vllm" | "lmstudio";
  name: string;
  installed: boolean;
  running: boolean;
  endpoint?: string;
  version?: string;
}

export interface InstalledLocalModel {
  name: string;
  runtime: "ollama";
  sizeBytes: number;
  sizeGb: number;
  family?: string;
  parameterSize?: string;
  quantization?: string;
  modifiedAt?: string;
}

export interface RecommendedModel {
  id: string;
  name: string;
  role: "chat" | "code" | "embedding" | "reasoning";
  minRamGb: number;
  fitsHardware: boolean;
  pullCommand: string;
  description: string;
}

export interface LocalModelBenchmarkResult {
  model: string;
  endpoint: string;
  latencyMs: number;
  evalTokens: number;
  tokensPerSec: number;
  ok: boolean;
  error?: string;
}

const RECOMMENDED_CATALOG: Omit<RecommendedModel, "fitsHardware">[] = [
  {
    id: "qwen2.5-coder:7b",
    name: "Qwen 2.5 Coder 7B",
    role: "code",
    minRamGb: 8,
    pullCommand: "ollama pull qwen2.5-coder:7b",
    description: "Fast local FIM completion and coding assistant model.",
  },
  {
    id: "llama3.1:8b-instruct-q4_K_M",
    name: "Llama 3.1 8B Instruct (Q4_K_M)",
    role: "chat",
    minRamGb: 8,
    pullCommand: "ollama pull llama3.1:8b-instruct-q4_K_M",
    description: "Balanced general-purpose instruction & tool-calling model.",
  },
  {
    id: "qwen3:32b",
    name: "Qwen 3 32B",
    role: "reasoning",
    minRamGb: 24,
    pullCommand: "ollama pull qwen3:32b",
    description: "High-accuracy local reasoning and long-form writing model.",
  },
  {
    id: "gemma3:4b",
    name: "Gemma 3 4B",
    role: "chat",
    minRamGb: 6,
    pullCommand: "ollama pull gemma3:4b",
    description: "Lightweight local model for laptops and edge appliances.",
  },
  {
    id: "bge-m3",
    name: "BGE-M3 Embeddings",
    role: "embedding",
    minRamGb: 4,
    pullCommand: "ollama pull bge-m3",
    description: "Multilingual dense/sparse embedding model for local RAG.",
  },
];

function probeBinary(bin: string, args: string[] = ["--version"]): { installed: boolean; version?: string } {
  const res = spawnSync(bin, args, { encoding: "utf8", timeout: 2500 });
  if (res.error || res.status !== 0) return { installed: false };
  const line = (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0];
  return { installed: true, version: line || "installed" };
}

/**
 * Inspects real local CPU, RAM, and NVIDIA GPU (via `nvidia-smi` when available).
 */
export function inspectLocalHardware(): LocalHardwareInfo {
  const totalRamGb = Number((os.totalmem() / (1024 ** 3)).toFixed(1));
  const freeRamGb = Number((os.freemem() / (1024 ** 3)).toFixed(1));
  let gpu: LocalHardwareInfo["gpu"];

  const smi = spawnSync(
    "nvidia-smi",
    ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
    { encoding: "utf8", timeout: 2500 }
  );
  if (smi.status === 0 && smi.stdout.trim()) {
    const [name, mem] = smi.stdout.trim().split(/\r?\n/)[0].split(",").map((s) => s.trim());
    if (name) gpu = { name, vramMb: Number(mem) || 0 };
  }

  return {
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    totalRamGb,
    freeRamGb,
    ...(gpu ? { gpu } : {}),
  };
}

/**
 * Probes locally installed and running model runtimes (Ollama, llama.cpp, vLLM, LM Studio).
 */
export async function probeLocalRuntimes(ollamaBaseUrl = "http://127.0.0.1:11434"): Promise<LocalRuntimeStatus[]> {
  const ollamaBin = probeBinary("ollama");
  let ollamaRunning = false;
  try {
    const res = await fetch(`${ollamaBaseUrl.replace(/\/$/, "")}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    ollamaRunning = res.ok;
  } catch {
    ollamaRunning = false;
  }

  const llamaBin = probeBinary("llama-server");
  const vllmBin = probeBinary("vllm");
  const lmsBin = probeBinary("lms");

  return [
    {
      id: "ollama",
      name: "Ollama",
      installed: ollamaBin.installed,
      running: ollamaRunning,
      endpoint: ollamaBaseUrl,
      version: ollamaBin.version,
    },
    {
      id: "llama.cpp",
      name: "llama.cpp (llama-server)",
      installed: llamaBin.installed,
      running: false,
      version: llamaBin.version,
    },
    {
      id: "vllm",
      name: "vLLM",
      installed: vllmBin.installed,
      running: false,
      version: vllmBin.version,
    },
    {
      id: "lmstudio",
      name: "LM Studio CLI",
      installed: lmsBin.installed,
      running: false,
      version: lmsBin.version,
    },
  ];
}

/**
 * Lists models currently installed in a live Ollama instance via `GET /api/tags`.
 */
export async function listOllamaModels(ollamaBaseUrl = "http://127.0.0.1:11434"): Promise<InstalledLocalModel[]> {
  const res = await fetch(`${ollamaBaseUrl.replace(/\/$/, "")}/api/tags`, {
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) {
    throw new Error(`Ollama /api/tags returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    models?: Array<{
      name: string;
      size?: number;
      modified_at?: string;
      details?: { family?: string; parameter_size?: string; quantization_level?: string };
    }>;
  };
  return (data.models ?? []).map((m) => ({
    name: m.name,
    runtime: "ollama",
    sizeBytes: m.size ?? 0,
    sizeGb: Number(((m.size ?? 0) / (1024 ** 3)).toFixed(2)),
    family: m.details?.family,
    parameterSize: m.details?.parameter_size,
    quantization: m.details?.quantization_level,
    modifiedAt: m.modified_at,
  }));
}

/**
 * Recommends local models filtered and annotated against real host RAM/VRAM.
 */
export function recommendLocalModels(hw: LocalHardwareInfo = inspectLocalHardware()): RecommendedModel[] {
  const effectiveGb = Math.max(hw.totalRamGb, hw.gpu ? hw.gpu.vramMb / 1024 : 0);
  return RECOMMENDED_CATALOG.map((m) => ({
    ...m,
    fitsHardware: effectiveGb >= m.minRamGb,
  }));
}

/**
 * Runs a real non-simulated generation benchmark against a local Ollama model.
 */
export async function benchmarkOllamaModel(
  model: string,
  ollamaBaseUrl = "http://127.0.0.1:11434",
  prompt = "Reply with exactly three words: local benchmark ok."
): Promise<LocalModelBenchmarkResult> {
  const endpoint = `${ollamaBaseUrl.replace(/\/$/, "")}/api/generate`;
  const started = Date.now();
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt, stream: false, options: { num_predict: 24, temperature: 0 } }),
      signal: AbortSignal.timeout(30000),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return { model, endpoint, latencyMs, evalTokens: 0, tokensPerSec: 0, ok: false, error: `HTTP ${res.status}` };
    }
    const payload = (await res.json()) as { eval_count?: number; eval_duration?: number };
    const evalTokens = payload.eval_count ?? 0;
    const evalSec = (payload.eval_duration ?? 0) / 1e9;
    const tokensPerSec = evalSec > 0 ? Number((evalTokens / evalSec).toFixed(1)) : 0;
    return { model, endpoint, latencyMs, evalTokens, tokensPerSec, ok: true };
  } catch (err) {
    return {
      model,
      endpoint,
      latencyMs: Date.now() - started,
      evalTokens: 0,
      tokensPerSec: 0,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

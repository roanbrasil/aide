import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { LoadedAideProject } from "../types.js";

export type EdgeTargetPresetId =
  | "jetson-orin"
  | "raspberry-pi-5"
  | "onprem-arm64"
  | "onprem-x64"
  | "wasm-browser"
  | "mobile-onnx";

export interface EdgeTargetPreset {
  id: EdgeTargetPresetId;
  name: string;
  arch: "arm64" | "x64" | "wasm32";
  runtime: "llama.cpp" | "onnxruntime" | "webllm-wasm";
  recommendedQuant: "Q4_K_M" | "Q5_K_M" | "Q8_0" | "INT4-ONNX";
  maxRamMb: number;
  maxBundleMb: number;
  description: string;
}

export interface EdgePackageResult {
  targetId: EdgeTargetPresetId;
  outDir: string;
  manifestPath: string;
  dockerfilePath: string;
  bundleSha256: string;
  fitsMemoryBudget: boolean;
  estimatedRamMb: number;
  maxRamMb: number;
  warnings: string[];
}

export const EDGE_TARGET_PRESETS: EdgeTargetPreset[] = [
  {
    id: "jetson-orin",
    name: "NVIDIA Jetson Orin (Edge GPU)",
    arch: "arm64",
    runtime: "llama.cpp",
    recommendedQuant: "Q4_K_M",
    maxRamMb: 16384,
    maxBundleMb: 8192,
    description: "ARM64 CUDA edge appliance running quantized GGUF models completely offline.",
  },
  {
    id: "raspberry-pi-5",
    name: "Raspberry Pi 5 (8GB ARM64)",
    arch: "arm64",
    runtime: "llama.cpp",
    recommendedQuant: "Q4_K_M",
    maxRamMb: 6144,
    maxBundleMb: 3072,
    description: "Low-power ARM64 CPU target suitable for 1B–4B quantized SLMs.",
  },
  {
    id: "onprem-arm64",
    name: "On-Premises Air-Gap Appliance (ARM64)",
    arch: "arm64",
    runtime: "llama.cpp",
    recommendedQuant: "Q5_K_M",
    maxRamMb: 32768,
    maxBundleMb: 16384,
    description: "Self-contained Linux ARM64 OCI container for closed client VPCs.",
  },
  {
    id: "onprem-x64",
    name: "On-Premises Air-Gap Appliance (x86_64)",
    arch: "x64",
    runtime: "llama.cpp",
    recommendedQuant: "Q5_K_M",
    maxRamMb: 32768,
    maxBundleMb: 16384,
    description: "Self-contained Linux x86_64 OCI container with zero external egress.",
  },
  {
    id: "wasm-browser",
    name: "Browser / WebGPU WASM Bundle",
    arch: "wasm32",
    runtime: "webllm-wasm",
    recommendedQuant: "INT4-ONNX",
    maxRamMb: 2048,
    maxBundleMb: 1024,
    description: "In-browser WebGPU/WASM execution for zero-server privacy-preserving agents.",
  },
  {
    id: "mobile-onnx",
    name: "Mobile / Embedded ONNX Runtime (iOS & Android)",
    arch: "arm64",
    runtime: "onnxruntime",
    recommendedQuant: "INT4-ONNX",
    maxRamMb: 3072,
    maxBundleMb: 1536,
    description: "CoreML / NNAPI quantized ONNX package for field devices.",
  },
];

function estimateModelRamMb(modelName: string): number {
  const match = modelName.toLowerCase().match(/(\d+(?:\.\d+)?)b\b/);
  if (!match) return 2048;
  const billions = Number(match[1]);
  // ~0.65 GB per billion params at Q4_K_M + ~512 MB runtime/KV cache overhead
  return Math.round(billions * 650 + 512);
}

/**
 * Generates an edge / embedded deployment package under `deploy/edge/<targetId>/`
 * with memory-budget validation, minimal multi-arch Dockerfile, and SHA-256 manifest.
 */
export function buildEdgeDeploymentPackage(
  project: LoadedAideProject,
  targetId: EdgeTargetPresetId,
  opts: { modelOverride?: string } = {}
): EdgePackageResult {
  const preset = EDGE_TARGET_PRESETS.find((p) => p.id === targetId);
  if (!preset) throw new Error(`Unknown edge target preset "${targetId}".`);

  const modelName = opts.modelOverride ?? project.manifest.models?.[0]?.model ?? "qwen3:4b";
  const estimatedRamMb = estimateModelRamMb(modelName);
  const fitsMemoryBudget = estimatedRamMb <= preset.maxRamMb;
  const warnings: string[] = [];
  if (!fitsMemoryBudget) {
    warnings.push(
      `Model "${modelName}" (~${estimatedRamMb} MB) exceeds ${preset.name} RAM budget (${preset.maxRamMb} MB). Use a smaller quantized model.`
    );
  }

  const outDir = path.join(project.rootDir, "deploy", "edge", preset.id);
  fs.mkdirSync(outDir, { recursive: true });

  const manifest = {
    apiVersion: "aide-edge/v1",
    generatedAt: new Date().toISOString(),
    project: project.manifest.name,
    version: project.manifest.version ?? "0.1.0",
    target: preset,
    model: {
      name: modelName,
      quantization: preset.recommendedQuant,
      estimatedRamMb,
      fitsMemoryBudget,
    },
    agents: project.manifest.agents.map((a) => ({ id: a.id, entry: a.entry, runtime: a.runtime })),
    networkMode: "closed",
  };

  const manifestStr = JSON.stringify(manifest, null, 2);
  const manifestPath = path.join(outDir, "edge-manifest.json");
  fs.writeFileSync(manifestPath, manifestStr, "utf8");

  const platformFlag = preset.arch === "arm64" ? "linux/arm64" : "linux/amd64";
  const dockerfile = [
    `# AIDE Edge Deployment (${preset.name}) — zero external network egress`,
    `FROM --platform=${platformFlag} python:3.11-slim`,
    `WORKDIR /app`,
    `ENV AIDE_NETWORK_MODE=closed AIDE_EDGE_TARGET=${preset.id} AIDE_QUANT=${preset.recommendedQuant}`,
    `COPY aide.yaml /app/aide.yaml`,
    `COPY agents/ /app/agents/`,
    `COPY policies/ /app/policies/`,
    `COPY deploy/edge/${preset.id}/edge-manifest.json /app/edge-manifest.json`,
    `CMD ["python3", "-m", "http.server", "8080"]`,
    "",
  ].join("\n");
  const dockerfilePath = path.join(outDir, "Dockerfile.edge");
  fs.writeFileSync(dockerfilePath, dockerfile, "utf8");

  const bundleSha256 = crypto
    .createHash("sha256")
    .update(manifestStr)
    .update(dockerfile)
    .digest("hex");

  return {
    targetId: preset.id,
    outDir,
    manifestPath,
    dockerfilePath,
    bundleSha256,
    fitsMemoryBudget,
    estimatedRamMb,
    maxRamMb: preset.maxRamMb,
    warnings,
  };
}

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";

export type ModelRegistryStage = "dev" | "staging" | "production" | "archived";

export interface RegisteredModelVersion {
  name: string;
  version: string;
  stage: ModelRegistryStage;
  framework: "ollama" | "onnx" | "pytorch" | "sklearn" | "vllm" | "gguf";
  artifactPath?: string;
  sha256?: string;
  metrics: Record<string, number>;
  tags: string[];
  registeredAt: string;
  promotedBy?: string;
  promotedAt?: string;
}

export interface ModelRegistryFile {
  models: RegisteredModelVersion[];
}

export interface ModelVersionComparison {
  name: string;
  baselineVersion: string;
  candidateVersion: string;
  metricDeltas: Record<string, { baseline: number; candidate: number; delta: number }>;
}

function getRegistryPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "model-registry.yaml");
}

function loadRegistryFile(rootDir: string): ModelRegistryFile {
  const file = getRegistryPath(rootDir);
  if (!fs.existsSync(file)) return { models: [] };
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as Partial<ModelRegistryFile> | null;
  return { models: Array.isArray(parsed?.models) ? parsed.models : [] };
}

function saveRegistryFile(rootDir: string, data: ModelRegistryFile): void {
  const file = getRegistryPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(data), "utf8");
}

export function listRegisteredModels(rootDir: string): RegisteredModelVersion[] {
  return loadRegistryFile(rootDir).models;
}

/**
 * Registers a model version in `.aide/model-registry.yaml`, computing the real SHA-256 digest
 * when `artifactPath` points to a local file.
 */
export function registerModelVersion(
  rootDir: string,
  input: {
    name: string;
    version: string;
    framework: RegisteredModelVersion["framework"];
    artifactPath?: string;
    metrics?: Record<string, number>;
    tags?: string[];
    stage?: ModelRegistryStage;
  }
): RegisteredModelVersion {
  const reg = loadRegistryFile(rootDir);
  if (reg.models.some((m) => m.name === input.name && m.version === input.version)) {
    throw new Error(`Model "${input.name}" version "${input.version}" is already registered.`);
  }

  let sha256: string | undefined;
  if (input.artifactPath) {
    const abs = path.isAbsolute(input.artifactPath)
      ? input.artifactPath
      : path.resolve(rootDir, input.artifactPath);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      sha256 = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
    }
  }

  const entry: RegisteredModelVersion = {
    name: input.name,
    version: input.version,
    stage: input.stage ?? "dev",
    framework: input.framework,
    ...(input.artifactPath ? { artifactPath: input.artifactPath } : {}),
    ...(sha256 ? { sha256 } : {}),
    metrics: input.metrics ?? {},
    tags: input.tags ?? [],
    registeredAt: new Date().toISOString(),
  };

  reg.models.push(entry);
  saveRegistryFile(rootDir, reg);
  return entry;
}

/**
 * Promotes a model version to a target stage (`staging`, `production`, `archived`).
 * Demotes any previously-production version of the same model to `archived`.
 */
export function promoteModelVersion(
  rootDir: string,
  name: string,
  version: string,
  stage: ModelRegistryStage,
  approver: string
): RegisteredModelVersion {
  if (stage === "production" && !approver.trim()) {
    throw new Error("Promoting a model to production requires a named approver.");
  }
  const reg = loadRegistryFile(rootDir);
  const target = reg.models.find((m) => m.name === name && m.version === version);
  if (!target) throw new Error(`Model "${name}@${version}" not found in registry.`);

  if (stage === "production") {
    for (const m of reg.models) {
      if (m.name === name && m.version !== version && m.stage === "production") {
        m.stage = "archived";
      }
    }
  }

  target.stage = stage;
  target.promotedBy = approver;
  target.promotedAt = new Date().toISOString();
  saveRegistryFile(rootDir, reg);
  return target;
}

export function compareModelVersions(
  rootDir: string,
  name: string,
  baselineVersion: string,
  candidateVersion: string
): ModelVersionComparison {
  const reg = loadRegistryFile(rootDir);
  const base = reg.models.find((m) => m.name === name && m.version === baselineVersion);
  const cand = reg.models.find((m) => m.name === name && m.version === candidateVersion);
  if (!base) throw new Error(`Baseline "${name}@${baselineVersion}" not found.`);
  if (!cand) throw new Error(`Candidate "${name}@${candidateVersion}" not found.`);

  const keys = new Set([...Object.keys(base.metrics), ...Object.keys(cand.metrics)]);
  const metricDeltas: ModelVersionComparison["metricDeltas"] = {};
  for (const k of keys) {
    const b = base.metrics[k] ?? 0;
    const c = cand.metrics[k] ?? 0;
    metricDeltas[k] = { baseline: b, candidate: c, delta: Number((c - b).toFixed(6)) };
  }
  return { name, baselineVersion, candidateVersion, metricDeltas };
}

/**
 * Generates a reproducible serving config (vLLM Docker command or Ollama Modelfile) for a registered model.
 */
export function generateServingManifest(model: RegisteredModelVersion): { format: string; content: string } {
  if (model.framework === "ollama" || model.framework === "gguf") {
    return {
      format: "Modelfile",
      content: [
        `# Generated by AIDE Model Registry for ${model.name}@${model.version} (${model.stage})`,
        `FROM ${model.artifactPath ?? model.name}`,
        `PARAMETER temperature 0.2`,
        model.sha256 ? `# Artifact SHA-256: ${model.sha256}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }
  return {
    format: "vllm-serve.yaml",
    content: YAML.stringify({
      model: model.name,
      version: model.version,
      stage: model.stage,
      framework: model.framework,
      artifactPath: model.artifactPath ?? null,
      sha256: model.sha256 ?? null,
      serve: {
        host: "127.0.0.1",
        port: 8000,
        max_model_len: 8192,
      },
    }),
  };
}

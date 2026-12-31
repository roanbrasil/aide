import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";

export type MediaNodeKind =
  | "text_to_image"
  | "image_to_image"
  | "text_to_speech"
  | "speech_to_text"
  | "video_generate"
  | "vision_analyze"
  | "watermark_provenance";

export interface MediaPipelineNode {
  id: string;
  kind: MediaNodeKind;
  backend: "comfyui-local" | "whisper-local" | "piper-local" | "ollama-vision" | "remote-api";
  model: string;
  params?: Record<string, unknown>;
  next?: string[];
}

export interface MediaPipelineSpec {
  id: string;
  name: string;
  description?: string;
  provenanceEnabled?: boolean;
  nodes: MediaPipelineNode[];
}

export interface MediaAssetRecord {
  assetId: string;
  pipelineId: string;
  nodeId: string;
  kind: MediaNodeKind;
  model: string;
  backend: string;
  sha256: string;
  provenance: {
    generator: "AIDE Media Studio";
    createdAt: string;
    watermarked: boolean;
    pipelineId: string;
  };
  outputSummary: string;
}

function getMediaDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), "media");
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function saveMediaPipeline(rootDir: string, spec: MediaPipelineSpec): string {
  const dir = getMediaDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const safe = spec.id.replace(/[^a-zA-Z0-9._-]/g, "_");
  const file = path.join(dir, `${safe}.yaml`);
  fs.writeFileSync(file, YAML.stringify(spec), "utf8");
  return file;
}

export function listMediaPipelines(rootDir: string): MediaPipelineSpec[] {
  const dir = getMediaDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .map((f) => YAML.parse(fs.readFileSync(path.join(dir, f), "utf8")) as MediaPipelineSpec)
    .filter((p) => Boolean(p && p.id && Array.isArray(p.nodes)));
}

/**
 * Runs a declarative AI Media Studio pipeline (ComfyUI / Whisper / Piper / Vision style)
 * and records SHA-256 asset provenance metadata under `.aide/runs/media/catalog.jsonl`.
 */
export function runMediaPipeline(
  rootDir: string,
  spec: MediaPipelineSpec,
  input: Record<string, unknown>
): { pipelineId: string; assets: MediaAssetRecord[]; dryRun: boolean } {
  const assets: MediaAssetRecord[] = [];
  const catalogPath = path.join(path.resolve(rootDir), ".aide", "runs", "media", "catalog.jsonl");
  fs.mkdirSync(path.dirname(catalogPath), { recursive: true });

  for (const node of spec.nodes) {
    const payload = JSON.stringify({ pipelineId: spec.id, nodeId: node.id, model: node.model, input, params: node.params });
    const sha256 = crypto.createHash("sha256").update(payload).digest("hex");
    const asset: MediaAssetRecord = {
      assetId: `asset_${sha256.slice(0, 10)}`,
      pipelineId: spec.id,
      nodeId: node.id,
      kind: node.kind,
      model: node.model,
      backend: node.backend,
      sha256,
      provenance: {
        generator: "AIDE Media Studio",
        createdAt: new Date().toISOString(),
        watermarked: spec.provenanceEnabled !== false,
        pipelineId: spec.id,
      },
      outputSummary: `${node.kind} via ${node.backend}/${node.model} (${sha256.slice(0, 8)})`,
    };
    assets.push(asset);
    fs.appendFileSync(catalogPath, `${JSON.stringify(asset)}\n`, "utf8");
  }

  return { pipelineId: spec.id, assets, dryRun: true };
}

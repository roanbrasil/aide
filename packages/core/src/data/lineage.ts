import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";

export interface FeatureDefinition {
  id: string;
  name: string;
  owner: string;
  dtype: "string" | "number" | "boolean" | "timestamp" | "vector";
  source: string;
  dataset: string;
  column: string;
  piiTags?: string[];
  usedByModels?: string[];
}

export interface PointInTimeRow {
  entityId: string;
  ts: string; // ISO-8601 timestamp
  [key: string]: unknown;
}

export interface LineageNode {
  id: string;
  kind: "source" | "dataset" | "feature" | "model" | "deployment";
  label: string;
  versionHash?: string;
  piiTags: string[];
}

export interface LineageEdge {
  from: string;
  to: string;
  relation: "produces" | "derives" | "trains" | "deploys";
}

export interface DataLineageGraph {
  nodes: LineageNode[];
  edges: LineageEdge[];
  datasetVersions: Record<string, string>;
}

/** Computes a deterministic content hash (SHA-256) for dataset versioning (#131). */
export function hashDatasetFile(rootDir: string, relPath: string): string | undefined {
  const abs = path.resolve(rootDir, relPath);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return undefined;
  return crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
}

/**
 * Loads feature definitions from `data/features.yaml` (if present) and derives
 * implicit features from `contracts/*.yaml` schemas & `piiFields` (#131).
 */
export function loadFeatureDefinitions(project: LoadedAideProject): FeatureDefinition[] {
  const features: FeatureDefinition[] = [];
  const featuresPath = path.join(project.rootDir, "data", "features.yaml");
  if (fs.existsSync(featuresPath)) {
    const parsed = YAML.parse(fs.readFileSync(featuresPath, "utf8")) as { features?: FeatureDefinition[] };
    if (Array.isArray(parsed?.features)) {
      features.push(...parsed.features);
    }
  }

  // Also derive features from project contracts so existing projects get lineage automatically
  const defaultDataset = project.evals[0]?.dataset ?? "contracts";
  const defaultModel = project.manifest.models?.[0]?.id ?? project.manifest.agents[0]?.id ?? "primary-model";
  for (const contract of project.contracts ?? []) {
    const piiSet = new Set(contract.piiFields ?? []);
    const props = (contract.schema as { properties?: Record<string, { type?: string }> } | undefined)?.properties ?? {};
    for (const [col, def] of Object.entries(props)) {
      const id = `${contract.id}.${col}`;
      if (features.some((f) => f.id === id)) continue;
      features.push({
        id,
        name: col,
        owner: contract.owner ?? "data-team",
        dtype: def.type === "number" || def.type === "integer" ? "number" : def.type === "boolean" ? "boolean" : "string",
        source: contract.id,
        dataset: defaultDataset,
        column: col,
        piiTags: piiSet.has(col) ? [`PII:${col}`] : [],
        usedByModels: [defaultModel],
      });
    }
  }

  return features;
}

/**
 * Point-in-time correct join: for each entity row at `entity.ts`, attaches the
 * latest feature row for the same `entityId` with `feature.ts <= entity.ts`.
 * Strictly prevents future data leakage (#131).
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function pointInTimeJoin<T extends PointInTimeRow, F extends PointInTimeRow>(
  entityRows: T[],
  featureRows: F[],
  featureFields: string[]
): Array<T & Record<string, unknown>> {
  const byEntity = new Map<string, F[]>();
  for (const row of featureRows) {
    const list = byEntity.get(row.entityId) ?? [];
    list.push(row);
    byEntity.set(row.entityId, list);
  }
  for (const list of byEntity.values()) {
    list.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  }

  return entityRows.map((entity) => {
    const entityMs = Date.parse(entity.ts);
    const candidates = byEntity.get(entity.entityId) ?? [];
    let best: F | undefined;
    for (const cand of candidates) {
      const candMs = Date.parse(cand.ts);
      if (candMs <= entityMs) {
        best = cand;
      } else {
        break; // sorted ascending, so everything after is in the future
      }
    }
    const merged: Record<string, unknown> = { ...entity };
    for (const field of featureFields) {
      merged[field] = best ? best[field] : null;
    }
    return merged as T & Record<string, unknown>;
  });
}

/**
 * Builds the end-to-end lineage graph (source -> dataset -> feature -> model -> deployment)
 * with automatic downstream PII tag propagation (#131).
 */
export function buildDataLineageGraph(
  project: LoadedAideProject,
  extraFeatures: FeatureDefinition[] = []
): DataLineageGraph {
  const features = [...loadFeatureDefinitions(project), ...extraFeatures];
  const nodeMap = new Map<string, LineageNode>();
  const edges: LineageEdge[] = [];
  const datasetVersions: Record<string, string> = {};

  const upsert = (node: LineageNode) => {
    const existing = nodeMap.get(node.id);
    if (!existing) {
      nodeMap.set(node.id, { ...node, piiTags: Array.from(new Set(node.piiTags)) });
    } else {
      existing.piiTags = Array.from(new Set([...existing.piiTags, ...node.piiTags]));
      if (node.versionHash) existing.versionHash = node.versionHash;
    }
  };

  const addEdge = (from: string, to: string, relation: LineageEdge["relation"]) => {
    if (!edges.some((e) => e.from === from && e.to === to && e.relation === relation)) {
      edges.push({ from, to, relation });
    }
  };

  const deployTargets = project.deployTargets.map((t) => t.id);

  for (const f of features) {
    const tags = f.piiTags ?? [];
    const srcId = `source:${f.source}`;
    const dsId = `dataset:${f.dataset}`;
    const featId = `feature:${f.id}`;
    const dsHash = hashDatasetFile(project.rootDir, f.dataset);
    if (dsHash) datasetVersions[f.dataset] = dsHash;

    upsert({ id: srcId, kind: "source", label: f.source, piiTags: tags });
    upsert({ id: dsId, kind: "dataset", label: f.dataset, versionHash: dsHash, piiTags: tags });
    upsert({ id: featId, kind: "feature", label: `${f.name} (${f.column})`, piiTags: tags });

    addEdge(srcId, dsId, "produces");
    addEdge(dsId, featId, "derives");

    const models = f.usedByModels && f.usedByModels.length > 0
      ? f.usedByModels
      : [project.manifest.models?.[0]?.id ?? "primary-model"];

    for (const m of models) {
      const modelId = `model:${m}`;
      upsert({ id: modelId, kind: "model", label: m, piiTags: tags });
      addEdge(featId, modelId, "trains");

      for (const dep of deployTargets) {
        const depId = `deployment:${dep}`;
        upsert({ id: depId, kind: "deployment", label: dep, piiTags: tags });
        addEdge(modelId, depId, "deploys");
      }
    }
  }

  return {
    nodes: Array.from(nodeMap.values()),
    edges,
    datasetVersions,
  };
}

/** Answers "which models use this column?" by traversing the lineage graph (#131). */
export function findModelsUsingColumn(graph: DataLineageGraph, columnName: string): string[] {
  const needle = columnName.toLowerCase();
  const matchingFeatures = graph.nodes
    .filter((n) => n.kind === "feature" && (n.label.toLowerCase().includes(needle) || n.id.toLowerCase().endsWith(`.${needle}`)))
    .map((n) => n.id);

  const models = new Set<string>();
  for (const featId of matchingFeatures) {
    for (const e of graph.edges) {
      if (e.from === featId && e.to.startsWith("model:")) {
        models.add(e.to.slice("model:".length));
      }
    }
  }
  return Array.from(models).sort();
}

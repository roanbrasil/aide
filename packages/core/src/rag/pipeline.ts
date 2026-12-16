import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type VectorStoreProviderId = "local-json" | "pgvector" | "qdrant" | "chroma" | "milvus";

export interface VectorStoreProviderInfo {
  id: VectorStoreProviderId;
  name: string;
  airGapFriendly: boolean;
  defaultPort?: number;
  description: string;
}

export interface VectorDocumentChunk {
  id: string;
  sourcePath: string;
  chunkIndex: number;
  text: string;
  metadata: Record<string, string | number | boolean>;
  vector: number[];
}

export interface VectorCollectionIndex {
  collection: string;
  embeddingModel: string;
  embeddingBackend: "ollama" | "local-tfidf";
  dimensions: number;
  updatedAt: string;
  chunks: VectorDocumentChunk[];
}

export interface RagQueryHit {
  id: string;
  sourcePath: string;
  chunkIndex: number;
  score: number;
  text: string;
  metadata: Record<string, string | number | boolean>;
}

export interface RagIngestResult {
  collection: string;
  filesProcessed: number;
  chunksIndexed: number;
  embeddingModel: string;
  embeddingBackend: "ollama" | "local-tfidf";
  dimensions: number;
  indexPath: string;
}

export const SUPPORTED_VECTOR_STORES: VectorStoreProviderInfo[] = [
  {
    id: "local-json",
    name: "AIDE Local Vector Store (Zero-Dep JSON)",
    airGapFriendly: true,
    description: "Built-in cosine-similarity vector index stored under .aide/vectors/ with zero external services.",
  },
  {
    id: "pgvector",
    name: "PostgreSQL pgvector",
    airGapFriendly: true,
    defaultPort: 5432,
    description: "Enterprise PostgreSQL vector extension with HNSW / IVFFlat indexes (works over AIDE Cloud Tunnels).",
  },
  {
    id: "qdrant",
    name: "Qdrant",
    airGapFriendly: true,
    defaultPort: 6333,
    description: "High-performance Rust vector database with payload filtering.",
  },
  {
    id: "chroma",
    name: "ChromaDB",
    airGapFriendly: true,
    defaultPort: 8000,
    description: "Developer-friendly local and client-server embedding store.",
  },
  {
    id: "milvus",
    name: "Milvus",
    airGapFriendly: true,
    defaultPort: 19530,
    description: "Distributed billion-scale vector database for production RAG clusters.",
  },
];

/**
 * Splits text into overlapping character chunks while respecting paragraph/line boundaries when possible.
 */
export function chunkText(text: string, opts: { chunkSize?: number; overlap?: number } = {}): string[] {
  const chunkSize = Math.max(80, opts.chunkSize ?? 800);
  const overlap = Math.min(Math.floor(chunkSize / 2), Math.max(0, opts.overlap ?? 120));
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= chunkSize) return [clean];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + chunkSize);
    if (end < clean.length) {
      const lastBreak = clean.lastIndexOf("\n", end);
      if (lastBreak > start + chunkSize * 0.5) end = lastBreak;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

/**
 * Deterministic 128-dim local hashing embedding for air-gap/offline environments when Ollama is unavailable.
 */
export function computeLocalHashEmbedding(text: string, dims = 128): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  for (const tok of tokens) {
    const digest = crypto.createHash("sha256").update(tok).digest();
    const bucket = digest.readUInt16BE(0) % dims;
    const sign = (digest[2] & 1) === 0 ? 1 : -1;
    vec[bucket] += sign;
  }
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  return norm > 0 ? vec.map((v) => Number((v / norm).toFixed(6))) : vec;
}

/**
 * Embeds text using a live local Ollama `/api/embeddings` endpoint when available,
 * falling back to deterministic local hash embeddings if `allowFallback` is true.
 */
export async function embedText(
  text: string,
  opts: { model?: string; ollamaBaseUrl?: string; allowFallback?: boolean } = {}
): Promise<{ vector: number[]; backend: "ollama" | "local-tfidf" }> {
  const model = opts.model ?? "bge-m3";
  const baseUrl = (opts.ollamaBaseUrl ?? "http://127.0.0.1:11434").replace(/\/$/, "");
  try {
    const res = await fetch(`${baseUrl}/api/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, prompt: text }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = (await res.json()) as { embedding?: number[] };
      if (Array.isArray(data.embedding) && data.embedding.length > 0) {
        return { vector: data.embedding, backend: "ollama" };
      }
    }
  } catch {
    // fall through if allowed
  }
  if (opts.allowFallback === false) {
    throw new Error(`Failed to compute embedding via Ollama (${baseUrl}, model=${model})`);
  }
  return { vector: computeLocalHashEmbedding(text), backend: "local-tfidf" };
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? Number((dot / denom).toFixed(6)) : 0;
}

function getCollectionPath(rootDir: string, collection: string): string {
  const safe = collection.replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(path.resolve(rootDir), ".aide", "vectors", `${safe}.json`);
}

export function listVectorCollections(rootDir: string): Array<{
  collection: string;
  chunks: number;
  embeddingModel: string;
  embeddingBackend: string;
  dimensions: number;
  updatedAt: string;
}> {
  const dir = path.join(path.resolve(rootDir), ".aide", "vectors");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const idx = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as VectorCollectionIndex;
      return {
        collection: idx.collection,
        chunks: idx.chunks.length,
        embeddingModel: idx.embeddingModel,
        embeddingBackend: idx.embeddingBackend,
        dimensions: idx.dimensions,
        updatedAt: idx.updatedAt,
      };
    });
}

function collectTextFiles(targetPath: string, out: string[] = []): string[] {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    if (/\.(md|txt|py|ts|js|yaml|yml|json|sql|rst)$/i.test(targetPath)) out.push(targetPath);
    return out;
  }
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") continue;
    collectTextFiles(path.join(targetPath, entry.name), out);
  }
  return out;
}

/**
 * Ingests a file or directory into a persistent local vector collection under `.aide/vectors/<collection>.json`.
 */
export async function ingestRagDocuments(
  rootDir: string,
  collection: string,
  sourcePath: string,
  opts: {
    embeddingModel?: string;
    ollamaBaseUrl?: string;
    chunkSize?: number;
    overlap?: number;
    allowFallback?: boolean;
  } = {}
): Promise<RagIngestResult> {
  const absSource = path.isAbsolute(sourcePath) ? sourcePath : path.resolve(rootDir, sourcePath);
  if (!fs.existsSync(absSource)) {
    throw new Error(`RAG source path does not exist: ${absSource}`);
  }
  const files = collectTextFiles(absSource);
  const embeddingModel = opts.embeddingModel ?? "bge-m3";
  const chunks: VectorDocumentChunk[] = [];
  let backend: "ollama" | "local-tfidf" = "local-tfidf";
  let dims = 128;

  for (const file of files) {
    const raw = fs.readFileSync(file, "utf8");
    const rel = path.relative(path.resolve(rootDir), file) || path.basename(file);
    const parts = chunkText(raw, { chunkSize: opts.chunkSize, overlap: opts.overlap });
    for (let i = 0; i < parts.length; i++) {
      const emb = await embedText(parts[i], {
        model: embeddingModel,
        ollamaBaseUrl: opts.ollamaBaseUrl,
        allowFallback: opts.allowFallback,
      });
      backend = emb.backend;
      dims = emb.vector.length;
      chunks.push({
        id: `${crypto.createHash("sha1").update(`${rel}:${i}`).digest("hex").slice(0, 12)}`,
        sourcePath: rel,
        chunkIndex: i,
        text: parts[i],
        metadata: { ext: path.extname(file), chars: parts[i].length },
        vector: emb.vector,
      });
    }
  }

  const indexPath = getCollectionPath(rootDir, collection);
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  const payload: VectorCollectionIndex = {
    collection,
    embeddingModel,
    embeddingBackend: backend,
    dimensions: dims,
    updatedAt: new Date().toISOString(),
    chunks,
  };
  fs.writeFileSync(indexPath, JSON.stringify(payload, null, 2), "utf8");

  return {
    collection,
    filesProcessed: files.length,
    chunksIndexed: chunks.length,
    embeddingModel,
    embeddingBackend: backend,
    dimensions: dims,
    indexPath,
  };
}

/**
 * Queries a persisted vector collection using cosine similarity.
 */
export async function queryRagCollection(
  rootDir: string,
  collection: string,
  query: string,
  opts: { topK?: number; ollamaBaseUrl?: string } = {}
): Promise<RagQueryHit[]> {
  const indexPath = getCollectionPath(rootDir, collection);
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Vector collection "${collection}" not found. Run ingest first.`);
  }
  const index = JSON.parse(fs.readFileSync(indexPath, "utf8")) as VectorCollectionIndex;
  const queryVec =
    index.embeddingBackend === "ollama"
      ? (await embedText(query, { model: index.embeddingModel, ollamaBaseUrl: opts.ollamaBaseUrl, allowFallback: true })).vector
      : computeLocalHashEmbedding(query, index.dimensions);

  const scored = index.chunks.map((c) => ({
    id: c.id,
    sourcePath: c.sourcePath,
    chunkIndex: c.chunkIndex,
    score: cosineSimilarity(queryVec, c.vector),
    text: c.text,
    metadata: c.metadata,
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, opts.topK ?? 5));
}

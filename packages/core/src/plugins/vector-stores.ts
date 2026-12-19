import type { AidePlugin, AssistantToolAdapter } from "../types.js";
import { boundedText, trustedOrigin } from "./products.js";
import { wrapPluginOutput } from "./plugin-output.js";

/**
 * Read-only vector store inspection for RAG work: Qdrant and Chroma.
 * Enabled by AIDE_QDRANT_URL / AIDE_CHROMA_URL (HTTPS origin or loopback HTTP origin).
 * Tools only list collections and read their size and vector configuration; they never
 * write, delete or return stored payloads.
 */

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_BYTES = 256 * 1024;

function collectionName(value: unknown): string {
  if (typeof value !== "string" || !NAME_RE.test(value)) {
    throw new Error("collection must be 1-128 characters: letters, digits, dot, underscore or dash");
  }
  return value;
}

async function getJson(base: string, variable: string, route: string, headers: Headers): Promise<any> {
  const url = trustedOrigin(base, variable);
  url.pathname = route;
  const text = await boundedText(
    await fetch(url, { headers, method: "GET", redirect: "error", signal: AbortSignal.timeout(5000) }),
    MAX_BYTES
  );
  return text ? JSON.parse(text) : {};
}

export function qdrantPlugin(env: NodeJS.ProcessEnv = process.env): AidePlugin | undefined {
  const base = env.AIDE_QDRANT_URL?.trim();
  if (!base) return undefined;
  const headers = () => {
    const h = new Headers({ Accept: "application/json" });
    if (env.AIDE_QDRANT_TOKEN) h.set("api-key", env.AIDE_QDRANT_TOKEN);
    return h;
  };
  const tools: AssistantToolAdapter[] = [
    {
      name: "qdrant_collections",
      category: "read",
      description: "List Qdrant collections with point counts and vector size/distance.",
      parameters: { type: "object", additionalProperties: false, properties: {} },
      async execute() {
        const list = await getJson(base, "AIDE_QDRANT_URL", "/collections", headers());
        const names: string[] = (list.result?.collections ?? []).map((c: { name: string }) => c.name).filter((n: unknown) => typeof n === "string" && NAME_RE.test(n));
        const rows = [];
        for (const name of names.slice(0, 50)) {
          const info = await getJson(base, "AIDE_QDRANT_URL", `/collections/${encodeURIComponent(name)}`, headers()).catch(() => ({}));
          const r = info.result ?? {};
          const vectors = r.config?.params?.vectors;
          rows.push({
            name,
            status: r.status,
            points: r.points_count,
            indexedVectors: r.indexed_vectors_count,
            vectors: vectors && typeof vectors.size === "number" ? { size: vectors.size, distance: vectors.distance } : vectors,
          });
        }
        return wrapPluginOutput("qdrant", "qdrant_collections", { total: names.length, collections: rows });
      },
    },
    {
      name: "qdrant_collection_info",
      category: "read",
      description: "Show one Qdrant collection's status, point count, vector config, HNSW and optimizer settings.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: { collection: { type: "string", maxLength: 128 } },
        required: ["collection"],
      },
      async execute(_project, args) {
        const name = collectionName(args.collection);
        const info = await getJson(base, "AIDE_QDRANT_URL", `/collections/${encodeURIComponent(name)}`, headers());
        const r = info.result ?? {};
        return wrapPluginOutput("qdrant", "qdrant_collection_info", {
          name,
          status: r.status,
          optimizerStatus: r.optimizer_status,
          points: r.points_count,
          indexedVectors: r.indexed_vectors_count,
          segments: r.segments_count,
          vectors: r.config?.params?.vectors,
          hnsw: r.config?.hnsw_config,
          quantization: r.config?.quantization_config ?? null,
          payloadIndexes: Object.keys(r.payload_schema ?? {}),
        });
      },
    },
  ];
  return {
    id: "@aide-ide/plugin-qdrant",
    name: "Qdrant Vector Store",
    version: "0.1.0",
    description: "Read-only Qdrant collection inspection.",
    lifecyclePhase: "build",
    assistantTools: Object.fromEntries(tools.map((t) => [t.name, t])),
  };
}

export function chromaPlugin(env: NodeJS.ProcessEnv = process.env): AidePlugin | undefined {
  const base = env.AIDE_CHROMA_URL?.trim();
  if (!base) return undefined;
  const tenant = env.AIDE_CHROMA_TENANT?.trim() || "default_tenant";
  const database = env.AIDE_CHROMA_DATABASE?.trim() || "default_database";
  const headers = () => {
    const h = new Headers({ Accept: "application/json" });
    if (env.AIDE_CHROMA_TOKEN) h.set("x-chroma-token", env.AIDE_CHROMA_TOKEN);
    return h;
  };
  const tool: AssistantToolAdapter = {
    name: "chroma_collections",
    category: "read",
    description: "List Chroma collections (API v2) with record counts and metadata.",
    parameters: { type: "object", additionalProperties: false, properties: {} },
    async execute() {
      const prefix = `/api/v2/tenants/${encodeURIComponent(collectionName(tenant))}/databases/${encodeURIComponent(collectionName(database))}/collections`;
      const list = await getJson(base, "AIDE_CHROMA_URL", prefix, headers());
      const items: Array<Record<string, any>> = Array.isArray(list) ? list : [];
      const rows = [];
      for (const c of items.slice(0, 50)) {
        const id = typeof c.id === "string" && /^[A-Za-z0-9-]{1,64}$/.test(c.id) ? c.id : undefined;
        const count = id ? await getJson(base, "AIDE_CHROMA_URL", `${prefix}/${id}/count`, headers()).catch(() => undefined) : undefined;
        rows.push({ name: c.name, id, dimension: c.dimension ?? undefined, records: typeof count === "number" ? count : undefined, metadata: c.metadata ?? undefined });
      }
      return wrapPluginOutput("chroma", "chroma_collections", { tenant, database, total: items.length, collections: rows });
    },
  };
  return {
    id: "@aide-ide/plugin-chroma",
    name: "Chroma Vector Store",
    version: "0.1.0",
    description: "Read-only Chroma collection inspection.",
    lifecyclePhase: "build",
    assistantTools: { [tool.name]: tool },
  };
}

export function vectorStorePlugins(env: NodeJS.ProcessEnv = process.env): AidePlugin[] {
  return [qdrantPlugin(env), chromaPlugin(env)].filter((p): p is AidePlugin => Boolean(p));
}

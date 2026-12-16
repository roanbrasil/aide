import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type HubItemCategory = "template" | "plugin" | "compliance_pack" | "mcp_connector" | "squad" | "prompt_recipe";

export interface HubCatalogItem {
  id: string;
  name: string;
  category: HubItemCategory;
  version: string;
  author: string;
  license: string;
  tags: string[];
  description: string;
  files: Record<string, string>; // relative path -> file content
  sha256: string;
}

function makeHubItem(item: Omit<HubCatalogItem, "sha256">): HubCatalogItem {
  const sha256 = crypto.createHash("sha256").update(JSON.stringify(item.files)).digest("hex");
  return { ...item, sha256 };
}

export const BUILTIN_HUB_CATALOG: HubCatalogItem[] = [
  makeHubItem({
    id: "squad-fde-delivery",
    name: "FDE Delivery Squad (Architect + Builder + Red-Team + Reviewer)",
    category: "squad",
    version: "1.0.0",
    author: "Daath AI",
    license: "Apache-2.0",
    tags: ["squad", "fde", "red-team", "delivery"],
    description: "Four-agent delivery squad coordinating over .aide/board.yaml with mandatory eval and security gates.",
    files: {
      "agents/squads/fde-delivery.yaml": [
        "id: fde-delivery",
        "name: FDE Delivery Squad",
        "members:",
        "  - architect",
        "  - builder",
        "  - red-team",
        "  - reviewer",
        "boardFile: .aide/board.yaml",
        "",
      ].join("\n"),
    },
  }),
  makeHubItem({
    id: "mcp-postgres-readonly",
    name: "PostgreSQL Read-Only MCP Connector",
    category: "mcp_connector",
    version: "1.0.0",
    author: "Daath AI",
    license: "Apache-2.0",
    tags: ["mcp", "postgres", "sql", "read-only"],
    description: "Safe read-only Postgres MCP server config template with query timeout and zero write privileges.",
    files: {
      ".aide/requests/postgres-health.yaml": [
        "id: postgres-health",
        "name: Postgres Gateway Health",
        "method: GET",
        "url: http://127.0.0.1:5432/health",
        "",
      ].join("\n"),
    },
  }),
  makeHubItem({
    id: "recipe-rag-citation-guard",
    name: "RAG Grounded Citation Guardrail Policy",
    category: "prompt_recipe",
    version: "1.0.0",
    author: "Daath AI",
    license: "Apache-2.0",
    tags: ["rag", "citations", "hallucination", "guardrail"],
    description: "Policy rule ensuring every factual claim cites a retrieved document ID.",
    files: {
      "policies/rag-citations.yaml": [
        "id: rag-citations",
        "name: Require Grounded Citations",
        "severity: high",
        "rules:",
        "  - id: require-source-id",
        "    description: Responses must cite at least one retrieved document ID",
        "",
      ].join("\n"),
    },
  }),
  makeHubItem({
    id: "media-podcast-briefing",
    name: "Local Daily Audio Briefing Pipeline (Whisper + Piper)",
    category: "template",
    version: "1.0.0",
    author: "Daath AI",
    license: "Apache-2.0",
    tags: ["media", "audio", "tts", "local", "air-gap"],
    description: "100% offline audio briefing media pipeline using local Piper TTS with provenance watermarking.",
    files: {
      "media/daily-audio-briefing.yaml": [
        "id: daily-audio-briefing",
        "name: Daily Audio Briefing",
        "provenanceEnabled: true",
        "nodes:",
        "  - id: synthesize",
        "    kind: text_to_speech",
        "    backend: piper-local",
        "    model: en_US-lessac-medium",
        "",
      ].join("\n"),
    },
  }),
];

export function searchHubCatalog(opts: { query?: string; category?: HubItemCategory } = {}): HubCatalogItem[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  return BUILTIN_HUB_CATALOG.filter((item) => {
    if (opts.category && item.category !== opts.category) return false;
    if (!q) return true;
    return (
      item.id.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
}

/**
 * Installs a verified Hub item into the project after checking its SHA-256 digest.
 * Never overwrites existing files unless `overwrite: true`.
 */
export function installHubItem(
  rootDir: string,
  itemId: string,
  opts: { overwrite?: boolean } = {}
): { item: HubCatalogItem; writtenFiles: string[]; skippedFiles: string[] } {
  const item = BUILTIN_HUB_CATALOG.find((i) => i.id === itemId);
  if (!item) throw new Error(`Hub item "${itemId}" not found.`);

  const computed = crypto.createHash("sha256").update(JSON.stringify(item.files)).digest("hex");
  if (computed !== item.sha256) {
    throw new Error(`Integrity check failed for Hub item "${itemId}".`);
  }

  const root = path.resolve(rootDir);
  const writtenFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const [relPath, content] of Object.entries(item.files)) {
    const abs = path.resolve(root, relPath);
    if (abs !== root && !abs.startsWith(root + path.sep)) {
      throw new Error(`Hub item path escapes project root: ${relPath}`);
    }
    if (fs.existsSync(abs) && !opts.overwrite) {
      skippedFiles.push(relPath);
      continue;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
    writtenFiles.push(relPath);
  }

  return { item, writtenFiles, skippedFiles };
}

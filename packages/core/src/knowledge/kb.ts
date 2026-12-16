import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { ingestRagDocuments, type RagIngestResult } from "../rag/pipeline.js";

export interface KnowledgeArticle {
  id: string;
  title: string;
  tags: string[];
  updatedAt: string;
  body: string;
  filePath: string;
}

function getKbDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), "knowledge");
}

function parseMarkdownWithFrontmatter(raw: string, fallbackId: string, filePath: string): KnowledgeArticle {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const meta = (YAML.parse(fmMatch[1]) ?? {}) as Record<string, unknown>;
    return {
      id: String(meta.id ?? fallbackId),
      title: String(meta.title ?? fallbackId),
      tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
      updatedAt: String(meta.updatedAt ?? new Date().toISOString()),
      body: fmMatch[2].trim(),
      filePath,
    };
  }
  return {
    id: fallbackId,
    title: fallbackId,
    tags: [],
    updatedAt: new Date().toISOString(),
    body: raw.trim(),
    filePath,
  };
}

export function listKnowledgeArticles(rootDir: string): KnowledgeArticle[] {
  const dir = getKbDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => {
      const full = path.join(dir, f);
      const id = f.replace(/\.md$/i, "");
      return parseMarkdownWithFrontmatter(fs.readFileSync(full, "utf8"), id, full);
    });
}

export function saveKnowledgeArticle(
  rootDir: string,
  article: { id: string; title: string; tags?: string[]; body: string }
): KnowledgeArticle {
  const dir = getKbDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const safeId = article.id.replace(/[^a-zA-Z0-9._-]/g, "-");
  const filePath = path.join(dir, `${safeId}.md`);
  const updatedAt = new Date().toISOString();
  const tags = article.tags ?? [];
  const fm = YAML.stringify({ id: safeId, title: article.title, tags, updatedAt }).trim();
  const content = `---\n${fm}\n---\n\n${article.body.trim()}\n`;
  fs.writeFileSync(filePath, content, "utf8");
  return { id: safeId, title: article.title, tags, updatedAt, body: article.body.trim(), filePath };
}

export function searchKnowledgeArticles(
  rootDir: string,
  query: string,
  opts: { tag?: string } = {}
): KnowledgeArticle[] {
  const q = query.trim().toLowerCase();
  return listKnowledgeArticles(rootDir).filter((art) => {
    if (opts.tag && !art.tags.map((t) => t.toLowerCase()).includes(opts.tag.toLowerCase())) {
      return false;
    }
    if (!q) return true;
    return (
      art.title.toLowerCase().includes(q) ||
      art.body.toLowerCase().includes(q) ||
      art.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
}

/**
 * Indexes all Markdown articles in `knowledge/` into a persistent RAG vector collection.
 */
export async function syncKnowledgeBaseToRag(
  rootDir: string,
  collection = "knowledge-base",
  opts: { embeddingModel?: string; ollamaBaseUrl?: string; allowFallback?: boolean } = {}
): Promise<RagIngestResult> {
  const dir = getKbDir(rootDir);
  if (!fs.existsSync(dir)) {
    throw new Error(`Knowledge base directory not found: ${dir}`);
  }
  return ingestRagDocuments(rootDir, collection, dir, opts);
}

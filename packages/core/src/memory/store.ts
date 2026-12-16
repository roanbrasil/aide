import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface AgentMemoryEntry {
  id: string;
  agentId: string;
  kind: "episodic" | "semantic" | "preference";
  content: string;
  tags: string[];
  createdAt: string;
  expiresAt?: string;
}

export interface MemoryRecallHit extends AgentMemoryEntry {
  score: number;
}

function getMemoryFile(rootDir: string, agentId: string): string {
  const safe = agentId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(path.resolve(rootDir), ".aide", "memory", `${safe}.jsonl`);
}

export function listAgentMemories(rootDir: string, agentId: string): AgentMemoryEntry[] {
  const file = getMemoryFile(rootDir, agentId);
  if (!fs.existsSync(file)) return [];
  const now = Date.now();
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as AgentMemoryEntry)
    .filter((m) => !m.expiresAt || Date.parse(m.expiresAt) > now);
}

export function rememberAgentFact(
  rootDir: string,
  agentId: string,
  input: { content: string; kind?: AgentMemoryEntry["kind"]; tags?: string[]; ttlSeconds?: number }
): AgentMemoryEntry {
  const entry: AgentMemoryEntry = {
    id: `mem_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    agentId,
    kind: input.kind ?? "episodic",
    content: input.content.trim(),
    tags: input.tags ?? [],
    createdAt: new Date().toISOString(),
    ...(input.ttlSeconds ? { expiresAt: new Date(Date.now() + input.ttlSeconds * 1000).toISOString() } : {}),
  };
  const file = getMemoryFile(rootDir, agentId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(entry) + "\n", "utf8");
  return entry;
}

export function recallAgentMemories(
  rootDir: string,
  agentId: string,
  query: string,
  topK = 5
): MemoryRecallHit[] {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const all = listAgentMemories(rootDir, agentId);
  const scored: MemoryRecallHit[] = all.map((m) => {
    const hay = `${m.content} ${m.tags.join(" ")}`.toLowerCase();
    let matches = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) matches += 1;
    }
    const relevance = tokens.length > 0 ? matches / tokens.length : 0.5;
    const ageHours = Math.max(0, (Date.now() - Date.parse(m.createdAt)) / 3_600_000);
    const recencyBoost = 1 / (1 + ageHours / 24);
    return { ...m, score: Number((relevance * 0.8 + recencyBoost * 0.2).toFixed(4)) };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, topK));
}

export function clearAgentMemories(rootDir: string, agentId: string): boolean {
  const file = getMemoryFile(rootDir, agentId);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

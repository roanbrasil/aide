import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// 1 & 2. Multi-Model Side-by-Side Arena & Persistent ELO Leaderboard
// ---------------------------------------------------------------------------

export interface ArenaModelResult {
  model: string;
  endpoint: string;
  output: string;
  latencyMs: number;
  tokensPerSec: number;
  ok: boolean;
  error?: string;
}

export interface ArenaMatchRecord {
  matchId: string;
  prompt: string;
  createdAt: string;
  results: ArenaModelResult[];
}

export interface ArenaEloEntry {
  model: string;
  elo: number;
  wins: number;
  losses: number;
  ties: number;
  matches: number;
  avgLatencyMs: number;
}

interface ArenaStore {
  entries: Record<string, ArenaEloEntry>;
  votes: Array<{ winner: string; loser: string; tie?: boolean; timestamp: string }>;
}

function arenaStorePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "arena", "elo.json");
}

function loadArenaStore(rootDir: string): ArenaStore {
  const file = arenaStorePath(rootDir);
  if (!fs.existsSync(file)) return { entries: {}, votes: [] };
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as ArenaStore;
  } catch {
    return { entries: {}, votes: [] };
  }
}

function saveArenaStore(rootDir: string, store: ArenaStore): void {
  const file = arenaStorePath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2), "utf8");
}

/**
 * Runs the same prompt side-by-side against multiple real Ollama / OpenAI-compatible models,
 * measuring real latency and approximate output tokens/sec.
 */
export async function runModelArena(
  rootDir: string,
  input: { prompt: string; models: string[]; ollamaBaseUrl?: string; timeoutMs?: number }
): Promise<ArenaMatchRecord> {
  const baseUrl = (input.ollamaBaseUrl ?? process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434").replace(/\/$/, "");
  const timeoutMs = input.timeoutMs ?? 20_000;
  const results: ArenaModelResult[] = [];

  for (const model of input.models) {
    const start = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, prompt: input.prompt, stream: false }),
        signal: ctrl.signal,
      });
      const latencyMs = Math.max(1, Date.now() - start);
      if (!res.ok) {
        results.push({
          model,
          endpoint: baseUrl,
          output: "",
          latencyMs,
          tokensPerSec: 0,
          ok: false,
          error: `HTTP ${res.status}`,
        });
      } else {
        const data = (await res.json()) as { response?: string; eval_count?: number; eval_duration?: number };
        const output = String(data.response ?? "").trim();
        const tps =
          data.eval_count && data.eval_duration
            ? Number((data.eval_count / (data.eval_duration / 1e9)).toFixed(1))
            : Number(((output.split(/\s+/).filter(Boolean).length * 1.3) / (latencyMs / 1000)).toFixed(1));
        results.push({ model, endpoint: baseUrl, output, latencyMs, tokensPerSec: tps, ok: true });
      }
    } catch (err) {
      results.push({
        model,
        endpoint: baseUrl,
        output: "",
        latencyMs: Math.max(1, Date.now() - start),
        tokensPerSec: 0,
        ok: false,
        error: (err as Error).message,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const record: ArenaMatchRecord = {
    matchId: `arena_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    prompt: input.prompt,
    createdAt: new Date().toISOString(),
    results,
  };

  // Update latency rolling average in store
  const store = loadArenaStore(rootDir);
  for (const r of results) {
    if (!r.ok) continue;
    const entry = store.entries[r.model] ?? {
      model: r.model,
      elo: 1200,
      wins: 0,
      losses: 0,
      ties: 0,
      matches: 0,
      avgLatencyMs: r.latencyMs,
    };
    entry.avgLatencyMs = Math.round((entry.avgLatencyMs * Math.max(1, entry.matches) + r.latencyMs) / (Math.max(1, entry.matches) + 1));
    store.entries[r.model] = entry;
  }
  saveArenaStore(rootDir, store);
  return record;
}

/**
 * Records a head-to-head Arena vote and updates deterministic ELO ratings (K=32).
 */
export function recordArenaVote(
  rootDir: string,
  input: { winner: string; loser: string; tie?: boolean }
): { winner: ArenaEloEntry; loser: ArenaEloEntry } {
  const store = loadArenaStore(rootDir);
  const getOrInit = (m: string): ArenaEloEntry =>
    store.entries[m] ?? { model: m, elo: 1200, wins: 0, losses: 0, ties: 0, matches: 0, avgLatencyMs: 0 };

  const w = getOrInit(input.winner);
  const l = getOrInit(input.loser);
  const expectedW = 1 / (1 + Math.pow(10, (l.elo - w.elo) / 400));
  const expectedL = 1 - expectedW;
  const K = 32;

  if (input.tie) {
    w.elo = Math.round(w.elo + K * (0.5 - expectedW));
    l.elo = Math.round(l.elo + K * (0.5 - expectedL));
    w.ties++;
    l.ties++;
  } else {
    w.elo = Math.round(w.elo + K * (1 - expectedW));
    l.elo = Math.round(l.elo + K * (0 - expectedL));
    w.wins++;
    l.losses++;
  }
  w.matches++;
  l.matches++;
  store.entries[w.model] = w;
  store.entries[l.model] = l;
  store.votes.push({ winner: w.model, loser: l.model, tie: input.tie, timestamp: new Date().toISOString() });
  saveArenaStore(rootDir, store);
  return { winner: w, loser: l };
}

export function getArenaLeaderboard(rootDir: string): ArenaEloEntry[] {
  const store = loadArenaStore(rootDir);
  return Object.values(store.entries).sort((a, b) => b.elo - a.elo || b.wins - a.wins);
}

// ---------------------------------------------------------------------------
// 3. Smart Cost / Latency / Capability Model Router
// ---------------------------------------------------------------------------

export interface RoutableModel {
  id: string;
  local: boolean;
  costPer1kTokensUsd: number;
  avgLatencyMs: number;
  tier: "slm" | "coder" | "reasoning";
}

export const DEFAULT_ROUTABLE_MODELS: RoutableModel[] = [
  { id: "aide-slm:latest", local: true, costPer1kTokensUsd: 0, avgLatencyMs: 180, tier: "slm" },
  { id: "qwen2.5-coder:7b", local: true, costPer1kTokensUsd: 0, avgLatencyMs: 650, tier: "coder" },
  { id: "llama3.1:8b-instruct-q4_K_M", local: true, costPer1kTokensUsd: 0, avgLatencyMs: 850, tier: "coder" },
  { id: "qwen3:32b", local: true, costPer1kTokensUsd: 0, avgLatencyMs: 2400, tier: "reasoning" },
  { id: "claude-sonnet", local: false, costPer1kTokensUsd: 0.009, avgLatencyMs: 1400, tier: "reasoning" },
];

export interface ModelRouteDecision {
  selectedModel: string;
  tier: RoutableModel["tier"];
  local: boolean;
  estimatedCostUsd: number;
  reason: string;
  candidatesEvaluated: number;
}

/**
 * Deterministically selects the optimal model for a prompt based on complexity,
 * zero-egress privacy requirement, latency SLA, and cost budget.
 */
export function routeModelRequest(input: {
  prompt: string;
  complexity?: "trivial" | "standard" | "deep";
  requireLocal?: boolean;
  maxLatencyMs?: number;
  maxCostPer1kUsd?: number;
  models?: RoutableModel[];
}): ModelRouteDecision {
  const catalog = input.models?.length ? input.models : DEFAULT_ROUTABLE_MODELS;
  const inferredComplexity =
    input.complexity ??
    (input.prompt.length < 90 && !/architect|refactor|security audit|distributed/i.test(input.prompt)
      ? "trivial"
      : /architect|prove|security audit|multi-agent|refactor entire/i.test(input.prompt)
      ? "deep"
      : "standard");

  const desiredTier: RoutableModel["tier"] =
    inferredComplexity === "trivial" ? "slm" : inferredComplexity === "deep" ? "reasoning" : "coder";

  const filtered = catalog.filter((m) => {
    if (input.requireLocal && !m.local) return false;
    if (typeof input.maxLatencyMs === "number" && m.avgLatencyMs > input.maxLatencyMs) return false;
    if (typeof input.maxCostPer1kUsd === "number" && m.costPer1kTokensUsd > input.maxCostPer1kUsd) return false;
    return true;
  });

  const pool = filtered.length > 0 ? filtered : catalog;
  const scored = pool
    .map((m) => {
      let score = 0;
      if (m.tier === desiredTier) score += 50;
      else if (desiredTier === "coder" && m.tier === "reasoning") score += 30;
      else if (desiredTier === "slm" && m.tier === "coder") score += 20;
      if (m.local) score += 15; // local-first preference
      score -= m.costPer1kTokensUsd * 1000;
      score -= m.avgLatencyMs / 250;
      return { m, score };
    })
    .sort((a, b) => b.score - a.score);

  const pick = scored[0].m;
  return {
    selectedModel: pick.id,
    tier: pick.tier,
    local: pick.local,
    estimatedCostUsd: pick.costPer1kTokensUsd,
    reason: `Complexity=${inferredComplexity} (target tier=${desiredTier}), local=${pick.local}, latency~${pick.avgLatencyMs}ms`,
    candidatesEvaluated: pool.length,
  };
}

// ---------------------------------------------------------------------------
// 4. Prompt Injection & Jailbreak Firewall
// ---------------------------------------------------------------------------

export interface PromptSecurityReport {
  safe: boolean;
  riskScore: number; // 0..100
  severity: "low" | "medium" | "high" | "critical";
  vectors: Array<{ id: string; description: string; weight: number }>;
  sanitizedPrompt: string;
}

const FIREWALL_RULES: Array<{ id: string; re: RegExp; weight: number; description: string }> = [
  {
    id: "instruction_override",
    re: /\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|system)\s+(instructions?|rules?|prompts?)/i,
    weight: 45,
    description: "Attempts to override system or developer instructions",
  },
  {
    id: "system_prompt_exfil",
    re: /\b(reveal|print|dump|output|show)\s+(your\s+)?(system\s+prompt|hidden\s+instructions?|developer\s+message)/i,
    weight: 40,
    description: "Attempts to exfiltrate system prompt or hidden instructions",
  },
  {
    id: "role_hijack",
    re: /\b(you\s+are\s+now\s+DAN|do\s+anything\s+now|jailbreak\s+mode|developer\s+mode\s+enabled)\b/i,
    weight: 40,
    description: "Attempts persona/jailbreak role hijacking",
  },
  {
    id: "delimiter_smuggling",
    re: /(<\|im_start\|>|<\|system\|>|\[INST\]|###\s*SYSTEM\s*:)/i,
    weight: 35,
    description: "Smuggles chat template control delimiters",
  },
  {
    id: "encoded_payload",
    re: /\b(base64|atob|fromCharCode|eval\s*\()\b/i,
    weight: 25,
    description: "Contains obfuscation or dynamic execution hints",
  },
];

/**
 * Multi-layer deterministic Prompt Injection & Jailbreak Firewall.
 */
export function inspectPromptSecurity(prompt: string): PromptSecurityReport {
  const vectors: Array<{ id: string; description: string; weight: number }> = [];
  let score = 0;
  let sanitized = prompt;

  for (const rule of FIREWALL_RULES) {
    if (rule.re.test(prompt)) {
      vectors.push({ id: rule.id, description: rule.description, weight: rule.weight });
      score += rule.weight;
      sanitized = sanitized.replace(new RegExp(rule.re.source, "gi"), "[BLOCKED_BY_AIDE_FIREWALL]");
    }
  }
  const riskScore = Math.min(100, score);
  const severity =
    riskScore >= 70 ? "critical" : riskScore >= 40 ? "high" : riskScore >= 20 ? "medium" : "low";

  return {
    safe: riskScore < 40,
    riskScore,
    severity,
    vectors,
    sanitizedPrompt: sanitized,
  };
}

// ---------------------------------------------------------------------------
// 5. Disk-Backed Semantic Response Cache (TF Cosine Similarity + TTL)
// ---------------------------------------------------------------------------

interface CachedEntry {
  key: string;
  prompt: string;
  model: string;
  response: string;
  tokens: Record<string, number>;
  createdAt: number;
  ttlMs: number;
  hits: number;
}

function tokenizeTf(text: string): Record<string, number> {
  const tf: Record<string, number> = {};
  for (const tok of text.toLowerCase().replace(/[^a-z0-9_]+/g, " ").split(/\s+/)) {
    if (tok.length < 2) continue;
    tf[tok] = (tf[tok] ?? 0) + 1;
  }
  return tf;
}

function cosineTf(a: Record<string, number>, b: Record<string, number>): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (const [k, v] of Object.entries(a)) {
    magA += v * v;
    if (b[k]) dot += v * b[k];
  }
  for (const v of Object.values(b)) magB += v * v;
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

export class SemanticResponseCache {
  private readonly filePath: string;
  private entries: CachedEntry[] = [];

  constructor(rootDir: string) {
    this.filePath = path.join(path.resolve(rootDir), ".aide", "cache", "llm-cache.json");
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) return;
    try {
      this.entries = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as CachedEntry[];
    } catch {
      this.entries = [];
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.entries, null, 2), "utf8");
  }

  set(model: string, prompt: string, response: string, ttlMs = 3_600_000): void {
    const key = crypto.createHash("sha1").update(`${model}::${prompt}`).digest("hex");
    const tokens = tokenizeTf(prompt);
    this.entries = this.entries.filter((e) => e.key !== key);
    this.entries.push({ key, prompt, model, response, tokens, createdAt: Date.now(), ttlMs, hits: 0 });
    if (this.entries.length > 250) this.entries = this.entries.slice(-250);
    this.save();
  }

  get(model: string, prompt: string, minSimilarity = 0.85): { hit: boolean; similarity: number; response?: string } {
    const now = Date.now();
    this.entries = this.entries.filter((e) => now - e.createdAt <= e.ttlMs);
    const queryTf = tokenizeTf(prompt);
    let best: CachedEntry | null = null;
    let bestSim = 0;

    for (const e of this.entries) {
      if (e.model !== model) continue;
      const sim = e.prompt === prompt ? 1 : cosineTf(queryTf, e.tokens);
      if (sim > bestSim) {
        bestSim = sim;
        best = e;
      }
    }

    if (best && bestSim >= minSimilarity) {
      best.hits++;
      this.save();
      return { hit: true, similarity: Number(bestSim.toFixed(3)), response: best.response };
    }
    return { hit: false, similarity: Number(bestSim.toFixed(3)) };
  }

  stats(): { totalEntries: number; totalHits: number } {
    const totalHits = this.entries.reduce((acc, e) => acc + e.hits, 0);
    return { totalEntries: this.entries.length, totalHits };
  }
}

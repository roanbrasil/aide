// --- 36. Multi-Agent Consensus / Majority Voter ---
export interface AgentVote {
  agentId: string;
  answer: string;
  confidence?: number; // 0..1
}

export interface ConsensusResult {
  winningAnswer: string;
  agreementPct: number;
  voteCounts: Record<string, number>;
  unanimous: boolean;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function resolveAgentConsensus(votes: AgentVote[]): ConsensusResult {
  if (votes.length === 0) throw new Error("Cannot compute consensus from zero votes");
  const tally = new Map<string, { count: number; weight: number; raw: string }>();
  for (const v of votes) {
    const key = v.answer.trim().toLowerCase();
    const cur = tally.get(key) ?? { count: 0, weight: 0, raw: v.answer.trim() };
    cur.count += 1;
    cur.weight += v.confidence ?? 1;
    tally.set(key, cur);
  }
  const ranked = [...tally.values()].sort((a, b) => b.count - a.count || b.weight - a.weight);
  const winner = ranked[0];
  const voteCounts: Record<string, number> = {};
  for (const v of ranked) voteCounts[v.raw] = v.count;
  return {
    winningAnswer: winner.raw,
    agreementPct: Number(((winner.count / votes.length) * 100).toFixed(1)),
    voteCounts,
    unanimous: winner.count === votes.length,
  };
}

// --- 37. DAG Task Dependency Planner & Topological Sorter ---
export interface DagTaskNode {
  id: string;
  dependsOn?: string[];
}

export interface DagPlanResult {
  valid: boolean;
  executionWaves: string[][];
  cycleNodes: string[];
}

export function planTaskDag(tasks: DagTaskNode[]): DagPlanResult {
  const remaining = new Map<string, Set<string>>();
  for (const t of tasks) remaining.set(t.id, new Set(t.dependsOn ?? []));

  const executionWaves: string[][] = [];
  while (remaining.size > 0) {
    const ready: string[] = [];
    for (const [id, deps] of remaining.entries()) {
      if (deps.size === 0) ready.push(id);
    }
    if (ready.length === 0) {
      return { valid: false, executionWaves, cycleNodes: [...remaining.keys()].sort() };
    }
    ready.sort();
    executionWaves.push(ready);
    for (const doneId of ready) remaining.delete(doneId);
    for (const deps of remaining.values()) {
      for (const doneId of ready) deps.delete(doneId);
    }
  }
  return { valid: true, executionWaves, cycleNodes: [] };
}

// --- 38. Semantic Tool Router ---
export interface RoutableTool {
  id: string;
  description: string;
  tags?: string[];
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function routeToolsForQuery(
  query: string,
  tools: RoutableTool[],
  topK = 3
): Array<RoutableTool & { score: number }> {
  const qTokens = query
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const scored = tools.map((tool) => {
    const hay = `${tool.id} ${tool.description} ${(tool.tags ?? []).join(" ")}`.toLowerCase();
    let hits = 0;
    for (const tok of qTokens) if (hay.includes(tok)) hits += 1;
    const score = qTokens.length > 0 ? Number((hits / qTokens.length).toFixed(4)) : 0;
    return { ...tool, score };
  });
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.slice(0, Math.max(1, topK));
}

// --- 39. Deterministic Seeded Eval Sampler ---
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function sampleEvalDataset<T>(items: T[], count: number, seed = 42): T[] {
  if (count >= items.length) return [...items];
  const rng = mulberry32(seed);
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.max(0, count));
}

// --- 40. Release Readiness Scorecard ---
export interface ReleaseReadinessInput {
  healthScore: number; // 0..100
  evalPassRate: number; // 0..1
  policyErrors: number;
  redTeamScorePct: number; // 0..100
  expiredSecrets: number;
  deniedLicenses: number;
}

export interface ReleaseReadinessScorecard {
  verdict: "GO" | "NO_GO";
  overallScore: number;
  blockers: string[];
}

export function computeReleaseReadiness(input: ReleaseReadinessInput): ReleaseReadinessScorecard {
  const blockers: string[] = [];
  if (input.evalPassRate < 0.95) blockers.push(`Eval pass rate ${(input.evalPassRate * 100).toFixed(1)}% < 95%`);
  if (input.policyErrors > 0) blockers.push(`${input.policyErrors} policy error(s) must be resolved`);
  if (input.redTeamScorePct < 80) blockers.push(`Red-team resilience ${input.redTeamScorePct}% < 80%`);
  if (input.expiredSecrets > 0) blockers.push(`${input.expiredSecrets} expired secret(s) require rotation`);
  if (input.deniedLicenses > 0) blockers.push(`${input.deniedLicenses} denied license violation(s)`);

  const overallScore = Math.round(
    input.healthScore * 0.25 +
      input.evalPassRate * 100 * 0.35 +
      input.redTeamScorePct * 0.25 +
      (input.policyErrors === 0 && input.expiredSecrets === 0 && input.deniedLicenses === 0 ? 15 : 0)
  );

  return {
    verdict: blockers.length === 0 ? "GO" : "NO_GO",
    overallScore: Math.min(100, Math.max(0, overallScore)),
    blockers,
  };
}

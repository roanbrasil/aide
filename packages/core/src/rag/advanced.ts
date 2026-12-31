// --- 26. Hybrid BM25 + Vector Reciprocal Rank Fusion (RRF) ---
export interface RankedDocItem {
  id: string;
  text?: string;
  score?: number;
}

export interface RrfResultItem {
  id: string;
  rrfScore: number;
  ranks: Record<string, number>;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function reciprocalRankFusion(
  rankings: Record<string, RankedDocItem[]>,
  k = 60
): RrfResultItem[] {
  const scores = new Map<string, { rrfScore: number; ranks: Record<string, number> }>();
  for (const [source, list] of Object.entries(rankings)) {
    list.forEach((item, idx) => {
      const rank = idx + 1;
      const cur = scores.get(item.id) ?? { rrfScore: 0, ranks: {} };
      cur.rrfScore += 1 / (k + rank);
      cur.ranks[source] = rank;
      scores.set(item.id, cur);
    });
  }
  return [...scores.entries()]
    .map(([id, v]) => ({ id, rrfScore: Number(v.rrfScore.toFixed(6)), ranks: v.ranks }))
    .sort((a, b) => b.rrfScore - a.rrfScore);
}

// --- 27. Document Deduplicator & Near-Duplicate Detector ---
function toShingles(text: string, size = 3): Set<string> {
  const words = text.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length <= size) return new Set([words.join(" ")]);
  const out = new Set<string>();
  for (let i = 0; i <= words.length - size; i++) {
    out.add(words.slice(i, i + size).join(" "));
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function deduplicateDocuments<T extends { id: string; text: string }>(
  docs: T[],
  similarityThreshold = 0.85
): { unique: T[]; duplicatesRemoved: number; duplicateIds: string[] } {
  const unique: T[] = [];
  const uniqueShingles: Set<string>[] = [];
  const duplicateIds: string[] = [];

  for (const doc of docs) {
    const sh = toShingles(doc.text);
    const isDup = uniqueShingles.some((prev) => jaccard(prev, sh) >= similarityThreshold);
    if (isDup) {
      duplicateIds.push(doc.id);
    } else {
      unique.push(doc);
      uniqueShingles.push(sh);
    }
  }
  return { unique, duplicatesRemoved: duplicateIds.length, duplicateIds };
}

// --- 28. Citation & Grounding Verifier ---
export interface GroundingVerificationResult {
  groundedScore: number; // 0..1
  citationsFound: number[];
  unsupportedSentences: string[];
  grounded: boolean;
}

export function verifyAnswerGrounding(
  answer: string,
  sources: string[],
  minOverlap = 0.25
): GroundingVerificationResult {
  const citationsFound = [...new Set([...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  const sourceTokens = new Set(
    sources
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );
  const sentences = answer
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8);

  if (sentences.length === 0) {
    return { groundedScore: 1, citationsFound, unsupportedSentences: [], grounded: true };
  }

  const unsupported: string[] = [];
  let supportedCount = 0;
  for (const sent of sentences) {
    const toks = sent
      .toLowerCase()
      .replace(/[^a-z0-9\u00c0-\u024f]+/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    if (toks.length === 0) {
      supportedCount += 1;
      continue;
    }
    const overlap = toks.filter((t) => sourceTokens.has(t)).length / toks.length;
    if (overlap >= minOverlap) supportedCount += 1;
    else unsupported.push(sent);
  }

  const groundedScore = Number((supportedCount / sentences.length).toFixed(3));
  return { groundedScore, citationsFound, unsupportedSentences: unsupported, grounded: groundedScore >= 0.7 };
}

// --- 29. Context Window Token Budget Packer ---
export interface ContextBlock {
  id: string;
  priority: number; // higher = kept first
  text: string;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function packContextWithinBudget(
  blocks: ContextBlock[],
  maxTokens: number
): { packed: ContextBlock[]; droppedIds: string[]; usedTokens: number; maxTokens: number } {
  const sorted = [...blocks].sort((a, b) => b.priority - a.priority);
  const packed: ContextBlock[] = [];
  const droppedIds: string[] = [];
  let usedTokens = 0;

  for (const b of sorted) {
    const t = estimateTokens(b.text);
    if (usedTokens + t <= maxTokens) {
      packed.push(b);
      usedTokens += t;
    } else {
      droppedIds.push(b.id);
    }
  }
  return { packed, droppedIds, usedTokens, maxTokens };
}

// --- 30. Tabular Dataset Schema & Drift Profiler ---
export interface DatasetDriftReport {
  addedColumns: string[];
  removedColumns: string[];
  nullRateShifts: Record<string, { baseline: number; current: number; delta: number }>;
  driftDetected: boolean;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function profileDatasetDrift(
  baselineRows: Array<Record<string, unknown>>,
  currentRows: Array<Record<string, unknown>>,
  nullShiftThreshold = 0.15
): DatasetDriftReport {
  const baseCols = new Set(baselineRows.flatMap((r) => Object.keys(r)));
  const curCols = new Set(currentRows.flatMap((r) => Object.keys(r)));

  const addedColumns = [...curCols].filter((c) => !baseCols.has(c)).sort();
  const removedColumns = [...baseCols].filter((c) => !curCols.has(c)).sort();

  const nullRateShifts: DatasetDriftReport["nullRateShifts"] = {};
  for (const col of baseCols) {
    if (!curCols.has(col)) continue;
    const bNull = baselineRows.length ? baselineRows.filter((r) => r[col] === null || r[col] === undefined || r[col] === "").length / baselineRows.length : 0;
    const cNull = currentRows.length ? currentRows.filter((r) => r[col] === null || r[col] === undefined || r[col] === "").length / currentRows.length : 0;
    const delta = Number((cNull - bNull).toFixed(4));
    if (Math.abs(delta) >= nullShiftThreshold) {
      nullRateShifts[col] = { baseline: Number(bNull.toFixed(4)), current: Number(cNull.toFixed(4)), delta };
    }
  }

  return {
    addedColumns,
    removedColumns,
    nullRateShifts,
    driftDetected: addedColumns.length > 0 || removedColumns.length > 0 || Object.keys(nullRateShifts).length > 0,
  };
}

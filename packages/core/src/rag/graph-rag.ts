// Advanced RAG, BM25, Knowledge Graph & Retrieval Metrics (Features 86–90). Zero dependencies.

// --- 86. Lightweight Knowledge Graph Builder ---
export interface KnowledgeTriple {
  subject: string;
  predicate: string;
  object: string;
}

export interface KnowledgeGraphResult {
  nodes: string[];
  triples: KnowledgeTriple[];
  mermaid: string;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function buildKnowledgeGraph(triples: KnowledgeTriple[]): KnowledgeGraphResult {
  const nodes = [...new Set(triples.flatMap((t) => [t.subject.trim(), t.object.trim()]))].sort();
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9_]/g, "_");
  const lines = ["graph LR"];
  for (const t of triples) {
    lines.push(`  ${safe(t.subject)}["${t.subject}"] -->|${t.predicate}| ${safe(t.object)}["${t.object}"]`);
  }
  return { nodes, triples, mermaid: lines.join("\n") + "\n" };
}

// --- 87. Okapi BM25 Lexical Search Engine ---
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export function searchBm25<T extends { id: string; text: string }>(
  docs: T[],
  query: string,
  opts: { topK?: number; k1?: number; b?: number } = {}
): Array<T & { score: number }> {
  const k1 = opts.k1 ?? 1.5;
  const b = opts.b ?? 0.75;
  const qTerms = [...new Set(tokenize(query))];
  if (docs.length === 0 || qTerms.length === 0) return [];

  const tokenized = docs.map((d) => tokenize(d.text));
  const avgDl = tokenized.reduce((acc, t) => acc + t.length, 0) / docs.length || 1;
  const df = new Map<string, number>();
  for (const toks of tokenized) {
    for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
  }

  const scored = docs.map((doc, idx) => {
    const toks = tokenized[idx];
    const dl = toks.length || 1;
    const tfMap = new Map<string, number>();
    for (const t of toks) tfMap.set(t, (tfMap.get(t) ?? 0) + 1);

    let score = 0;
    for (const qt of qTerms) {
      const tf = tfMap.get(qt) ?? 0;
      if (tf === 0) continue;
      const n = df.get(qt) ?? 0;
      const idf = Math.log((docs.length - n + 0.5) / (n + 0.5) + 1);
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dl) / avgDl)));
    }
    return { ...doc, score: Number(score.toFixed(6)) };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, Math.max(1, opts.topK ?? 5));
}

// --- 88. Markdown-Aware Heading Chunk Splitter ---
export interface MarkdownSectionChunk {
  breadcrumb: string[];
  heading: string;
  content: string;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function splitMarkdownByHeadings(markdown: string): MarkdownSectionChunk[] {
  const lines = markdown.split(/\r?\n/);
  const stack: Array<{ level: number; title: string }> = [];
  const chunks: MarkdownSectionChunk[] = [];
  let currentHeading = "Introduction";
  let buffer: string[] = [];

  const flush = () => {
    const content = buffer.join("\n").trim();
    if (content) {
      chunks.push({
        breadcrumb: stack.map((s) => s.title),
        heading: currentHeading,
        content,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const m = line.match(/^(#{1,6})\s+(.+)$/);
    if (m) {
      flush();
      const level = m[1].length;
      const title = m[2].trim();
      while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, title });
      currentHeading = title;
    } else {
      buffer.push(line);
    }
  }
  flush();
  return chunks;
}

// --- 89. Query Expansion & Synonym Rewriter ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function expandSearchQuery(
  query: string,
  synonymMap: Record<string, string[]>
): { original: string; expandedTerms: string[]; expandedQuery: string } {
  const lower = query.toLowerCase();
  const added = new Set<string>();
  for (const [term, syns] of Object.entries(synonymMap)) {
    if (lower.includes(term.toLowerCase())) {
      for (const s of syns) if (!lower.includes(s.toLowerCase())) added.add(s);
    }
  }
  const expandedTerms = [...added];
  return {
    original: query,
    expandedTerms,
    expandedQuery: expandedTerms.length ? `${query} ${expandedTerms.join(" ")}` : query,
  };
}

// --- 90. RAG Retrieval Precision@K, Recall@K & MRR Evaluator ---
export interface RetrievalEvalMetrics {
  k: number;
  precisionAtK: number;
  recallAtK: number;
  mrr: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function evaluateRetrievalMetrics(
  retrievedIds: string[],
  relevantIds: string[],
  k = retrievedIds.length || 1
): RetrievalEvalMetrics {
  const top = retrievedIds.slice(0, k);
  const relSet = new Set(relevantIds);
  const hits = top.filter((id) => relSet.has(id)).length;
  const firstHitIdx = top.findIndex((id) => relSet.has(id));
  return {
    k,
    precisionAtK: top.length ? Number((hits / top.length).toFixed(4)) : 0,
    recallAtK: relSet.size ? Number((hits / relSet.size).toFixed(4)) : 0,
    mrr: firstHitIdx >= 0 ? Number((1 / (firstHitIdx + 1)).toFixed(4)) : 0,
  };
}

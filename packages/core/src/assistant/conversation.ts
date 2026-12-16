// Conversation intelligence utilities (Features 61–65). Deterministic, zero-dependency, offline.

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "was", "be", "it", "this", "that",
  "with", "as", "at", "by", "from", "o", "a", "os", "as", "de", "do", "da", "e", "em", "um", "uma", "para", "que",
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

// --- 61. Extractive Conversation Compactor ---
export interface CompactMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

export interface CompactionResult {
  keptMessages: CompactMessage[];
  summary: string;
  originalCount: number;
  droppedCount: number;
}

/**
 * Keeps system messages and the last `keepLast` turns verbatim, and replaces older turns
 * with an extractive summary made of their highest-scoring sentences (term-frequency based).
 */
export function compactConversation(
  messages: CompactMessage[],
  opts: { keepLast?: number; summarySentences?: number } = {}
): CompactionResult {
  const keepLast = Math.max(1, opts.keepLast ?? 4);
  const summarySentences = Math.max(1, opts.summarySentences ?? 3);
  const system = messages.filter((m) => m.role === "system");
  const rest = messages.filter((m) => m.role !== "system");
  if (rest.length <= keepLast) {
    return { keptMessages: [...messages], summary: "", originalCount: messages.length, droppedCount: 0 };
  }

  const older = rest.slice(0, rest.length - keepLast);
  const recent = rest.slice(rest.length - keepLast);

  const freq = new Map<string, number>();
  for (const m of older) for (const w of words(m.content)) freq.set(w, (freq.get(w) ?? 0) + 1);

  const sentences = older.flatMap((m) =>
    m.content
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12)
      .map((s) => ({ role: m.role, s }))
  );
  const scored = sentences.map((x, idx) => {
    const ws = words(x.s);
    const score = ws.length ? ws.reduce((acc, w) => acc + (freq.get(w) ?? 0), 0) / ws.length : 0;
    return { ...x, idx, score };
  });
  const top = [...scored]
    .sort((a, b) => b.score - a.score)
    .slice(0, summarySentences)
    .sort((a, b) => a.idx - b.idx);
  const summary = top.map((t) => `- (${t.role}) ${t.s}`).join("\n");

  const summaryMsg: CompactMessage = {
    role: "system",
    content: `Summary of ${older.length} earlier message(s):\n${summary}`,
  };
  return {
    keptMessages: [...system, summaryMsg, ...recent],
    summary,
    originalCount: messages.length,
    droppedCount: older.length,
  };
}

// --- 62. Keyword Intent Classifier ---
export interface IntentDefinition {
  id: string;
  keywords: string[];
}

export interface IntentClassification {
  intent: string;
  confidence: number;
  scores: Record<string, number>;
}

export function classifyIntent(text: string, intents: IntentDefinition[], fallback = "unknown"): IntentClassification {
  const lower = text.toLowerCase();
  const scores: Record<string, number> = {};
  for (const it of intents) {
    let hits = 0;
    for (const kw of it.keywords) if (lower.includes(kw.toLowerCase())) hits += 1;
    scores[it.id] = it.keywords.length ? Number((hits / it.keywords.length).toFixed(4)) : 0;
  }
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [bestId, bestScore] = ranked[0] ?? [fallback, 0];
  if (!bestScore) return { intent: fallback, confidence: 0, scores };
  return { intent: bestId, confidence: bestScore, scores };
}

// --- 63. Entity / Slot Extractor ---
export interface ExtractedEntities {
  emails: string[];
  urls: string[];
  isoDates: string[];
  moneyAmounts: number[];
  ticketIds: string[];
}

export function extractEntities(text: string, ticketPrefixes: string[] = ["JIRA", "FDE", "TASK", "CLM"]): ExtractedEntities {
  const uniq = <T>(xs: T[]) => [...new Set(xs)];
  const emails = uniq(text.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g) ?? []);
  const urls = uniq(text.match(/\bhttps?:\/\/[^\s)>\]]+/g) ?? []);
  const isoDates = uniq(text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []);
  const moneyAmounts = uniq(
    [...text.matchAll(/(?:\$|R\$|€|USD\s?|BRL\s?)\s?(\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/g)].map((m) => {
      const raw = m[1];
      // Treat the last separator followed by exactly 1-2 digits as decimal; strip the rest.
      const dec = raw.match(/[.,](\d{1,2})$/);
      const intPart = dec ? raw.slice(0, raw.length - dec[0].length) : raw;
      const n = Number(intPart.replace(/[.,]/g, "") + (dec ? `.${dec[1]}` : ""));
      return n;
    })
  );
  const prefixRe = new RegExp(`\\b(?:${ticketPrefixes.map((p) => p.replace(/[^A-Za-z0-9]/g, "")).join("|")})-\\d+\\b`, "g");
  const ticketIds = uniq(text.match(prefixRe) ?? []);
  return { emails, urls, isoDates, moneyAmounts, ticketIds };
}

// --- 64. Lightweight Language Detector (en / pt / es) ---
const LANG_MARKERS: Record<string, string[]> = {
  en: ["the", "and", "is", "are", "with", "you", "this", "that", "please", "what"],
  pt: ["não", "você", "para", "com", "uma", "está", "isso", "obrigado", "que", "como"],
  es: ["el", "los", "las", "está", "usted", "gracias", "por", "una", "qué", "cómo"],
};

export function detectTextLanguage(text: string): { language: "en" | "pt" | "es" | "unknown"; scores: Record<string, number> } {
  const toks = text.toLowerCase().split(/[^a-z\u00c0-\u024f]+/).filter(Boolean);
  const scores: Record<string, number> = {};
  for (const [lang, markers] of Object.entries(LANG_MARKERS)) {
    const set = new Set(markers);
    scores[lang] = toks.filter((t) => set.has(t)).length;
  }
  const [best, bestScore] = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  return { language: bestScore > 0 ? (best as "en" | "pt" | "es") : "unknown", scores };
}

// --- 65. Prompt Template Linter ---
export interface PromptLintFinding {
  severity: "error" | "warning";
  rule: string;
  message: string;
}

export function lintPromptTemplate(
  template: string,
  opts: { providedVariables?: string[]; maxChars?: number } = {}
): { passed: boolean; variables: string[]; findings: PromptLintFinding[] } {
  const findings: PromptLintFinding[] = [];
  const variables = [...new Set([...template.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)].map((m) => m[1]))].sort();

  const opens = (template.match(/\{\{/g) ?? []).length;
  const closes = (template.match(/\}\}/g) ?? []).length;
  if (opens !== closes) {
    findings.push({ severity: "error", rule: "unbalanced_braces", message: `Unbalanced template braces ({{=${opens}, }}=${closes})` });
  }
  if (opts.providedVariables) {
    const provided = new Set(opts.providedVariables);
    for (const v of variables) {
      if (!provided.has(v)) findings.push({ severity: "error", rule: "missing_variable", message: `Variable "${v}" is not provided` });
    }
    for (const p of provided) {
      if (!variables.includes(p)) findings.push({ severity: "warning", rule: "unused_variable", message: `Provided variable "${p}" is unused` });
    }
  }
  if (opts.maxChars && template.length > opts.maxChars) {
    findings.push({ severity: "warning", rule: "too_long", message: `Template is ${template.length} chars (> ${opts.maxChars})` });
  }
  if (/\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/.test(template)) {
    findings.push({ severity: "error", rule: "embedded_secret", message: "Template contains what looks like a hardcoded API key" });
  }
  return { passed: !findings.some((f) => f.severity === "error"), variables, findings };
}

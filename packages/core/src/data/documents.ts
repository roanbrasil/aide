// --- 56. Markdown Table Parser & JSON Converter ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function parseMarkdownTables(markdown: string): Array<Array<Record<string, string>>> {
  const lines = markdown.split(/\r?\n/);
  const tables: Array<Array<Record<string, string>>> = [];
  let i = 0;

  while (i < lines.length - 1) {
    if (lines[i].includes("|") && /^\s*\|?\s*:?-{3,}:?\s*\|/.test(lines[i + 1])) {
      const headers = lines[i]
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((h) => h.trim());
      i += 2;
      const rows: Array<Record<string, string>> = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        const cols = lines[i]
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
        const row: Record<string, string> = {};
        headers.forEach((h, idx) => {
          row[h] = cols[idx] ?? "";
        });
        rows.push(row);
        i += 1;
      }
      tables.push(rows);
    } else {
      i += 1;
    }
  }
  return tables;
}

// --- 57. JSONL Stream Validator & Schema Checker ---
export interface JsonlValidationReport {
  valid: boolean;
  totalLines: number;
  validRows: number;
  errors: Array<{ line: number; message: string }>;
}

export function validateJsonlDataset(raw: string, requiredKeys: string[] = []): JsonlValidationReport {
  const lines = raw.split(/\r?\n/);
  const errors: JsonlValidationReport["errors"] = [];
  let validRows = 0;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        errors.push({ line: idx + 1, message: "Row must be a JSON object" });
        return;
      }
      const missing = requiredKeys.filter((k) => !(k in parsed));
      if (missing.length > 0) {
        errors.push({ line: idx + 1, message: `Missing required keys: ${missing.join(", ")}` });
        return;
      }
      validRows += 1;
    } catch (err) {
      errors.push({ line: idx + 1, message: err instanceof Error ? err.message : String(err) });
    }
  });

  return { valid: errors.length === 0, totalLines: lines.filter((l) => l.trim()).length, validRows, errors };
}

// --- 58. Smart Code Block Extractor ---
export interface ExtractedCodeBlock {
  language: string;
  code: string;
  lineCount: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function extractFencedCodeBlocks(markdown: string): ExtractedCodeBlock[] {
  const blocks: ExtractedCodeBlock[] = [];
  for (const m of markdown.matchAll(/```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g)) {
    const code = m[2].replace(/\r?\n$/, "");
    blocks.push({
      language: (m[1] || "text").toLowerCase(),
      code,
      lineCount: code ? code.split(/\r?\n/).length : 0,
    });
  }
  return blocks;
}

// --- 59. Text Readability & Complexity Analyzer ---
export interface ReadabilityReport {
  wordCount: number;
  sentenceCount: number;
  avgWordsPerSentence: number;
  estimatedReadMinutes: number;
  fleschReadingEase: number;
}

function estimateSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (clean.length <= 3) return 1;
  const groups = clean.replace(/(?:e)$/, "").match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function analyzeTextReadability(text: string): ReadabilityReport {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const sentences = text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);
  const syllables = words.reduce((acc, w) => acc + estimateSyllables(w), 0);
  const avgWordsPerSentence = Number((wordCount / sentenceCount).toFixed(2));
  const avgSyllablesPerWord = wordCount > 0 ? syllables / wordCount : 1;
  const flesch = wordCount > 0 ? 206.835 - 1.015 * avgWordsPerSentence - 84.6 * avgSyllablesPerWord : 100;

  return {
    wordCount,
    sentenceCount: sentences.length,
    avgWordsPerSentence,
    estimatedReadMinutes: Number((wordCount / 220).toFixed(2)),
    fleschReadingEase: Number(Math.max(0, Math.min(100, flesch)).toFixed(1)),
  };
}

// --- 60. Unified Diff Patch Generator ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function generateUnifiedDiff(filePath: string, before: string, after: string): string {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const lines: string[] = [`--- a/${filePath}`, `+++ b/${filePath}`, `@@ -1,${a.length} +1,${b.length} @@`];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    const left = a[i];
    const right = b[i];
    if (left === right && left !== undefined) {
      lines.push(` ${left}`);
    } else {
      if (left !== undefined) lines.push(`-${left}`);
      if (right !== undefined) lines.push(`+${right}`);
    }
  }
  return lines.join("\n") + "\n";
}

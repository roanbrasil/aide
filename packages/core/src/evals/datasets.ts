import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { EvalDatasetCase, EvalRunResult } from "../types.js";

export interface DatasetAuditFinding {
  kind: "duplicate" | "pii";
  caseId: string;
  detail: string;
}

export interface DatasetAuditResult {
  totalCases: number;
  duplicates: number;
  piiHits: number;
  findings: DatasetAuditFinding[];
}

export interface AnnotationItem {
  id: string;
  caseId: string;
  suiteId: string;
  input: Record<string, unknown>;
  actualOutput: Record<string, unknown>;
  expected?: Record<string, unknown>;
  tags: string[];
  candidate: boolean;
  approved: boolean;
  verdict?: "correct" | "wrong";
  reviewer?: string;
  updatedAt: string;
}

const PII_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "SSN", regex: /\b\d{3}-\d{2}-\d{4}\b/ },
  { label: "CPF", regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/ },
  { label: "Email", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/ },
  { label: "API Key", regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})\b/ },
];

export function parseDatasetJsonl(raw: string): EvalDatasetCase[] {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as EvalDatasetCase);
}

/** Imports simple CSV (headers: id,input,expected,tags or arbitrary columns) into EvalDatasetCase[]. */
export function importCsvToDataset(csvText: string): EvalDatasetCase[] {
  const rows = csvText
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean);
  if (rows.length < 2) return [];

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitRow(rows[0]).map((h) => h.toLowerCase());
  const cases: EvalDatasetCase[] = [];

  for (let i = 1; i < rows.length; i++) {
    const cols = splitRow(rows[i]);
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? "";
    });

    const id = rec.id || `csv-${String(i).padStart(3, "0")}`;
    let input: Record<string, unknown>;
    try {
      input = rec.input ? (JSON.parse(rec.input) as Record<string, unknown>) : { query: rec.query ?? rec.prompt ?? cols[0] ?? "" };
    } catch {
      input = { query: rec.input };
    }
    let expected: Record<string, unknown>;
    try {
      expected = rec.expected ? (JSON.parse(rec.expected) as Record<string, unknown>) : { status: rec.status || "ok" };
    } catch {
      expected = { answer: rec.expected };
    }
    const tags = rec.tags ? rec.tags.split(/[;|]/).map((t) => t.trim()).filter(Boolean) : [];
    cases.push({ id, input, expected, ...(tags.length ? { tags } : {}) });
  }
  return cases;
}

/** Audits an eval dataset for duplicate inputs and embedded personal/secret data (#77). */
export function auditDataset(cases: EvalDatasetCase[]): DatasetAuditResult {
  const seen = new Map<string, string>();
  const findings: DatasetAuditFinding[] = [];
  let duplicates = 0;
  let piiHits = 0;

  for (const c of cases) {
    const canonical = JSON.stringify(c.input);
    const prevId = seen.get(canonical);
    if (prevId) {
      duplicates++;
      findings.push({ kind: "duplicate", caseId: c.id, detail: `Duplicate input matching case "${prevId}"` });
    } else {
      seen.set(canonical, c.id);
    }

    const fullText = JSON.stringify({ input: c.input, expected: c.expected });
    for (const pat of PII_PATTERNS) {
      if (pat.regex.test(fullText)) {
        piiHits++;
        findings.push({ kind: "pii", caseId: c.id, detail: `Potential ${pat.label} found in case "${c.id}"` });
      }
    }
  }

  return { totalCases: cases.length, duplicates, piiHits, findings };
}

/** Filters dataset by split tag (smoke, regression, adversarial) and optional deterministic sample limit. */
export function splitAndSampleDataset(
  cases: EvalDatasetCase[],
  options: { tag?: string; limit?: number } = {}
): EvalDatasetCase[] {
  let list = options.tag
    ? cases.filter((c) => (c.tags ?? []).includes(options.tag!))
    : [...cases];
  if (options.limit && options.limit > 0 && list.length > options.limit) {
    list = list.slice(0, options.limit);
  }
  return list;
}

/** Persistent annotation queue for subject-matter experts reviewing run outputs (#77). */
export class AnnotationQueue {
  private readonly storePath: string;

  constructor(private readonly rootDir: string) {
    this.storePath = path.join(path.resolve(rootDir), ".aide", "runs", "annotations.json");
  }

  private readAll(): AnnotationItem[] {
    if (!fs.existsSync(this.storePath)) return [];
    try {
      return JSON.parse(fs.readFileSync(this.storePath, "utf8")) as AnnotationItem[];
    } catch {
      return [];
    }
  }

  private writeAll(items: AnnotationItem[]): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    fs.writeFileSync(this.storePath, JSON.stringify(items, null, 2), "utf8");
  }

  enqueueFromRun(run: EvalRunResult, onlyFailed = false): AnnotationItem[] {
    const existing = this.readAll();
    const added: AnnotationItem[] = [];
    const now = new Date().toISOString();
    for (const c of run.cases) {
      if (onlyFailed && c.passed) continue;
      const item: AnnotationItem = {
        id: `ann_${crypto.randomBytes(4).toString("hex")}`,
        caseId: c.caseId,
        suiteId: run.suiteId,
        input: c.input,
        actualOutput: c.output,
        tags: [run.suiteId],
        candidate: false,
        approved: false,
        updatedAt: now,
      };
      existing.unshift(item);
      added.push(item);
    }
    this.writeAll(existing);
    return added;
  }

  enqueueFeedback(feedback: {
    agentId: string;
    input: Record<string, unknown>;
    actualOutput: Record<string, unknown>;
    rating: "positive" | "negative";
    notes?: string;
  }): AnnotationItem {
    const existing = this.readAll();
    const item: AnnotationItem = {
      id: `ann_${crypto.randomBytes(4).toString("hex")}`,
      caseId: `feedback_${Date.now()}`,
      suiteId: `published:${feedback.agentId}`,
      input: feedback.input,
      actualOutput: feedback.actualOutput,
      verdict: feedback.rating === "positive" ? "correct" : "wrong",
      tags: ["published-app", feedback.rating, feedback.agentId, ...(feedback.notes ? [`note:${feedback.notes}`] : [])],
      candidate: feedback.rating === "negative",
      approved: false,
      updatedAt: new Date().toISOString(),
    };
    existing.unshift(item);
    this.writeAll(existing);
    return item;
  }

  annotate(
    id: string,
    review: { verdict: "correct" | "wrong"; expected?: Record<string, unknown>; reviewer: string; promoteToDataset?: string }
  ): AnnotationItem {
    const items = this.readAll();
    const target = items.find((i) => i.id === id);
    if (!target) throw new Error(`Annotation "${id}" not found`);
    target.verdict = review.verdict;
    target.reviewer = review.reviewer;
    target.approved = true;
    target.expected = review.expected ?? target.actualOutput;
    target.updatedAt = new Date().toISOString();
    this.writeAll(items);

    if (review.promoteToDataset) {
      const abs = path.resolve(this.rootDir, review.promoteToDataset);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const entry: EvalDatasetCase = {
        id: target.caseId,
        input: target.input,
        expected: target.expected,
        tags: [...target.tags, "annotated"],
      };
      fs.appendFileSync(abs, `${JSON.stringify(entry)}\n`, "utf8");
    }
    return target;
  }

  list(): AnnotationItem[] {
    return this.readAll();
  }
}

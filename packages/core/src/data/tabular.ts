// Tabular data & classic ML evaluation utilities (Features 71–75). Zero dependencies.

// --- 71. RFC 4180 CSV Parser (quotes, escaped quotes, embedded newlines) ---
export function parseCsvRecords(text: string, delimiter = ","): Array<Record<string, string>> {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.some((c) => c !== "")) rows.push(row);
  }
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    header.forEach((h, idx) => (obj[h] = r[idx] ?? ""));
    return obj;
  });
}

// --- 72. Column Statistics Profiler ---
export interface ColumnProfile {
  column: string;
  inferredType: "number" | "boolean" | "string" | "empty";
  count: number;
  nullCount: number;
  uniqueCount: number;
  min?: number;
  max?: number;
  mean?: number;
  topValues: Array<{ value: string; count: number }>;
}

export function profileColumns(rows: Array<Record<string, unknown>>): ColumnProfile[] {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return cols.map((column) => {
    const values = rows.map((r) => r[column]);
    const nonNull = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
    const strs = nonNull.map((v) => String(v).trim());
    const nums = strs.map(Number).filter((n) => !Number.isNaN(n));
    const isNum = strs.length > 0 && nums.length === strs.length;
    const isBool = strs.length > 0 && strs.every((s) => /^(true|false)$/i.test(s));
    const counts = new Map<string, number>();
    for (const s of strs) counts.set(s, (counts.get(s) ?? 0) + 1);
    const topValues = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([value, count]) => ({ value, count }));
    const profile: ColumnProfile = {
      column,
      inferredType: strs.length === 0 ? "empty" : isBool ? "boolean" : isNum ? "number" : "string",
      count: values.length,
      nullCount: values.length - nonNull.length,
      uniqueCount: counts.size,
      topValues,
    };
    if (isNum && !isBool) {
      profile.min = Math.min(...nums);
      profile.max = Math.max(...nums);
      profile.mean = Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4));
    }
    return profile;
  });
}

// --- 73. Seeded Stratified Train/Test Splitter ---
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function stratifiedSplit<T extends Record<string, unknown>>(
  rows: T[],
  labelKey: string,
  testRatio = 0.2,
  seed = 42
): { train: T[]; test: T[] } {
  const rng = seededRandom(seed);
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    const k = String(r[labelKey]);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const train: T[] = [];
  const test: T[] = [];
  for (const key of [...groups.keys()].sort()) {
    const g = [...(groups.get(key) ?? [])];
    for (let i = g.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [g[i], g[j]] = [g[j], g[i]];
    }
    const nTest = g.length > 1 ? Math.max(1, Math.round(g.length * testRatio)) : 0;
    test.push(...g.slice(0, nTest));
    train.push(...g.slice(nTest));
  }
  return { train, test };
}

// --- 74. Confusion Matrix & Classification Report ---
export interface ClassificationReport {
  labels: string[];
  matrix: number[][]; // rows = actual, cols = predicted
  accuracy: number;
  perClass: Record<string, { precision: number; recall: number; f1: number; support: number }>;
  macroF1: number;
}

export function buildClassificationReport(actual: string[], predicted: string[]): ClassificationReport {
  if (actual.length !== predicted.length) throw new Error("actual and predicted must have the same length");
  const labels = [...new Set([...actual, ...predicted])].sort();
  const idx = new Map(labels.map((l, i) => [l, i]));
  const matrix = labels.map(() => labels.map(() => 0));
  let correct = 0;
  actual.forEach((a, i) => {
    matrix[idx.get(a)!][idx.get(predicted[i])!] += 1;
    if (a === predicted[i]) correct += 1;
  });
  const perClass: ClassificationReport["perClass"] = {};
  for (const l of labels) {
    const k = idx.get(l)!;
    const tp = matrix[k][k];
    const fp = labels.reduce((acc, _, r) => acc + (r !== k ? matrix[r][k] : 0), 0);
    const fn = labels.reduce((acc, _, c) => acc + (c !== k ? matrix[k][c] : 0), 0);
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    perClass[l] = {
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      f1: Number(f1.toFixed(4)),
      support: tp + fn,
    };
  }
  const macroF1 = labels.length ? labels.reduce((acc, l) => acc + perClass[l].f1, 0) / labels.length : 0;
  return {
    labels,
    matrix,
    accuracy: actual.length ? Number((correct / actual.length).toFixed(4)) : 0,
    perClass,
    macroF1: Number(macroF1.toFixed(4)),
  };
}

// --- 75. Lightweight Row Data Contract Validator ---
export interface ColumnContract {
  name: string;
  type: "string" | "number" | "boolean";
  required?: boolean;
  enum?: string[];
  min?: number;
  max?: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function validateRowsAgainstContract(
  rows: Array<Record<string, unknown>>,
  contract: ColumnContract[]
): { valid: boolean; violations: Array<{ row: number; column: string; message: string }> } {
  const violations: Array<{ row: number; column: string; message: string }> = [];
  rows.forEach((r, i) => {
    for (const c of contract) {
      const v = r[c.name];
      const empty = v === undefined || v === null || String(v).trim() === "";
      if (empty) {
        if (c.required) violations.push({ row: i + 1, column: c.name, message: "required value is missing" });
        continue;
      }
      const s = String(v).trim();
      if (c.type === "number") {
        const n = Number(s);
        if (Number.isNaN(n)) {
          violations.push({ row: i + 1, column: c.name, message: `"${s}" is not a number` });
          continue;
        }
        if (c.min !== undefined && n < c.min) violations.push({ row: i + 1, column: c.name, message: `${n} < min ${c.min}` });
        if (c.max !== undefined && n > c.max) violations.push({ row: i + 1, column: c.name, message: `${n} > max ${c.max}` });
      } else if (c.type === "boolean" && !/^(true|false)$/i.test(s)) {
        violations.push({ row: i + 1, column: c.name, message: `"${s}" is not a boolean` });
      }
      if (c.enum && !c.enum.includes(s)) {
        violations.push({ row: i + 1, column: c.name, message: `"${s}" not in enum [${c.enum.join(", ")}]` });
      }
    }
  });
  return { valid: violations.length === 0, violations };
}

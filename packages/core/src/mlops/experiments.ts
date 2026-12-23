import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// ML Experiment Tracking & Dataset Profiler (#47)
// ---------------------------------------------------------------------------

export interface MlExperimentRun {
  runId: string;
  name: string;
  algorithm: string;
  params: Record<string, string | number | boolean>;
  metrics: Record<string, number>;
  datasetSha256?: string;
  tags: string[];
  durationMs: number;
  createdAt: string;
}

function experimentsFile(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "ml", "experiments.jsonl");
}

export function logExperimentRun(
  rootDir: string,
  input: {
    name: string;
    algorithm: string;
    params?: Record<string, string | number | boolean>;
    metrics: Record<string, number>;
    datasetPath?: string;
    tags?: string[];
    durationMs?: number;
  }
): MlExperimentRun {
  const file = experimentsFile(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let datasetSha256: string | undefined;
  if (input.datasetPath && fs.existsSync(input.datasetPath)) {
    datasetSha256 = crypto.createHash("sha256").update(fs.readFileSync(input.datasetPath)).digest("hex");
  }
  const run: MlExperimentRun = {
    runId: `exp_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    name: input.name.trim(),
    algorithm: input.algorithm.trim(),
    params: input.params ?? {},
    metrics: input.metrics,
    datasetSha256,
    tags: input.tags ?? [],
    durationMs: Math.max(0, Math.round(input.durationMs ?? 0)),
    createdAt: new Date().toISOString(),
  };
  fs.appendFileSync(file, JSON.stringify(run) + "\n", "utf8");
  return run;
}

export function listExperimentRuns(rootDir: string): MlExperimentRun[] {
  const file = experimentsFile(rootDir);
  if (!fs.existsSync(file)) return [];
  const out: MlExperimentRun[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as MlExperimentRun);
    } catch {
      // skip malformed line
    }
  }
  return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function compareExperimentRuns(
  rootDir: string,
  metricKey: string,
  mode: "max" | "min" = "max"
): { metricKey: string; best: MlExperimentRun | null; ranked: MlExperimentRun[] } {
  const runs = listExperimentRuns(rootDir).filter((r) => typeof r.metrics[metricKey] === "number");
  const ranked = [...runs].sort((a, b) =>
    mode === "max" ? b.metrics[metricKey] - a.metrics[metricKey] : a.metrics[metricKey] - b.metrics[metricKey]
  );
  return { metricKey, best: ranked[0] ?? null, ranked };
}

export interface CsvColumnProfile {
  name: string;
  inferredType: "numeric" | "categorical";
  missingCount: number;
  uniqueCount: number;
  min?: number;
  max?: number;
  mean?: number;
}

export interface CsvDatasetProfile {
  rowCount: number;
  columnCount: number;
  sha256: string;
  columns: CsvColumnProfile[];
}

export function profileCsvDataset(input: { csvText?: string; csvPath?: string }): CsvDatasetProfile {
  const raw = input.csvText ?? (input.csvPath ? fs.readFileSync(path.resolve(input.csvPath), "utf8") : "");
  const sha256 = crypto.createHash("sha256").update(raw).digest("hex");
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 1) {
    throw new Error("CSV content is empty");
  }
  const headers = lines[0].split(",").map((h) => h.trim());
  const rows = lines.slice(1).map((l) => l.split(",").map((c) => c.trim()));

  const columns: CsvColumnProfile[] = headers.map((name, idx) => {
    const vals = rows.map((r) => r[idx] ?? "");
    const nonEmpty = vals.filter((v) => v !== "");
    const missingCount = vals.length - nonEmpty.length;
    const uniqueCount = new Set(nonEmpty).size;
    const nums = nonEmpty.map(Number);
    const isNumeric = nonEmpty.length > 0 && nums.every((n) => !Number.isNaN(n));
    if (isNumeric) {
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const mean = Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4));
      return { name, inferredType: "numeric", missingCount, uniqueCount, min, max, mean };
    }
    return { name, inferredType: "categorical", missingCount, uniqueCount };
  });

  return {
    rowCount: rows.length,
    columnCount: headers.length,
    sha256,
    columns,
  };
}

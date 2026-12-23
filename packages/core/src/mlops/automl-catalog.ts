import fs from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------------------
// 1. Project Type Catalog (#97)
// ---------------------------------------------------------------------------

export interface ProjectTypeCatalogEntry {
  id: string;
  name: string;
  category: "agent" | "rag" | "ml" | "workflow" | "media" | "systems";
  runtime: "python" | "typescript" | "rust" | "hybrid";
  description: string;
  templateId: string;
}

export const PROJECT_TYPE_CATALOG: ProjectTypeCatalogEntry[] = [
  {
    id: "ai-agent",
    name: "Single AI Agent (Graph + Evals + Guardrails)",
    category: "agent",
    runtime: "python",
    description: "Git-first agent with visual canvas, policy checks, and automated eval suite.",
    templateId: "agent-basic",
  },
  {
    id: "multi-agent-squad",
    name: "Multi-Agent Engineering Squad (Kanban + Orchestrator)",
    category: "agent",
    runtime: "python",
    description: "4-role squad (Analyst, Architect, Dev, QA) collaborating on a FastAPI codebase.",
    templateId: "fastapi-squad",
  },
  {
    id: "rag-knowledge-assistant",
    name: "RAG Knowledge Assistant (Local Embeddings + Citations)",
    category: "rag",
    runtime: "python",
    description: "Document chunking, local Ollama bge-m3 vector index, and grounded Q&A.",
    templateId: "rag-assistant",
  },
  {
    id: "classical-ml-tabular",
    name: "Classical ML Classification & AutoML",
    category: "ml",
    runtime: "python",
    description: "Dependency-free tabular datasets, train/test splits, k-NN / Naive Bayes / Stump AutoML.",
    templateId: "ml-classification",
  },
  {
    id: "bpmn-automation-flow",
    name: "BPMN & Event-Driven Automation Flow",
    category: "workflow",
    runtime: "hybrid",
    description: "BPMN 2.0 + n8n-style durable flows with human review gates and replay.",
    templateId: "insurance-claims-agent",
  },
  {
    id: "rust-native-ml",
    name: "Native Rust High-Throughput k-NN / Engine",
    category: "systems",
    runtime: "rust",
    description: "Zero-overhead Rust project with cargo tests and native binary execution.",
    templateId: "rust-knn",
  },
  {
    id: "ai-media-storyboard",
    name: "AI Video & Audio Storyboard Studio",
    category: "media",
    runtime: "hybrid",
    description: "Scene-by-scene storyboard pipelines with ComfyUI, Wan 2.2, and VoxCPM2 plugins.",
    templateId: "agent-harness",
  },
];

// ---------------------------------------------------------------------------
// 2. Classical ML AutoML Evaluator (Dependency-Free k-NN, Centroid & Majority) (#98)
// ---------------------------------------------------------------------------

export interface AutoMlModelScore {
  algorithm: "knn-3" | "nearest-centroid" | "majority-baseline";
  accuracy: number;
  macroF1: number;
  correct: number;
  total: number;
}

export interface TabularAutoMlResult {
  datasetRows: number;
  trainRows: number;
  testRows: number;
  featureColumns: string[];
  labelColumn: string;
  classes: string[];
  bestAlgorithm: AutoMlModelScore["algorithm"];
  leaderboard: AutoMlModelScore[];
}

function parseSimpleCsv(csvText: string): { headers: string[]; rows: string[][] } {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error("CSV requires a header row and at least one data row");
  const headers = lines[0].split(",").map((h) => h.trim());
  const rows = lines.slice(1).map((l) => l.split(",").map((c) => c.trim()));
  return { headers, rows };
}

function euclidean(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function computeMacroF1(actual: string[], predicted: string[], classes: string[]): number {
  let f1Sum = 0;
  for (const cls of classes) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (let i = 0; i < actual.length; i++) {
      if (actual[i] === cls && predicted[i] === cls) tp++;
      else if (actual[i] !== cls && predicted[i] === cls) fp++;
      else if (actual[i] === cls && predicted[i] !== cls) fn++;
    }
    const prec = tp + fp > 0 ? tp / (tp + fp) : 0;
    const rec = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
    f1Sum += f1;
  }
  return Number(((f1Sum / Math.max(1, classes.length)) * 100).toFixed(1));
}

/**
 * Runs a real dependency-free Classical ML AutoML benchmark (k-NN k=3, Nearest Centroid,
 * and Majority Baseline) on any numeric CSV dataset (#98).
 */
export function runTabularAutoMl(input: {
  csvText?: string;
  csvPath?: string;
  labelColumn?: string;
  testRatio?: number;
}): TabularAutoMlResult {
  const raw = input.csvText ?? (input.csvPath ? fs.readFileSync(path.resolve(input.csvPath), "utf8") : "");
  const { headers, rows } = parseSimpleCsv(raw);
  const labelIdx = input.labelColumn ? headers.indexOf(input.labelColumn) : headers.length - 1;
  if (labelIdx < 0) throw new Error(`Label column "${input.labelColumn}" not found in CSV`);

  const featureIndices = headers.map((_, i) => i).filter((i) => i !== labelIdx);
  const samples = rows
    .filter((r) => r.length === headers.length)
    .map((r) => ({
      x: featureIndices.map((idx) => Number(r[idx]) || 0),
      y: r[labelIdx],
    }));

  const testRatio = Math.min(0.5, Math.max(0.1, input.testRatio ?? 0.25));
  const split = Math.max(1, Math.floor(samples.length * (1 - testRatio)));
  const train = samples.slice(0, split);
  const test = samples.slice(split);
  const classes = [...new Set(samples.map((s) => s.y))].sort();
  const actual = test.map((t) => t.y);

  // 1. Majority baseline
  const counts = new Map<string, number>();
  for (const s of train) counts.set(s.y, (counts.get(s.y) ?? 0) + 1);
  const majorityClass = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? classes[0];
  const predMaj = test.map(() => majorityClass);

  // 2. Nearest Centroid
  const centroids = new Map<string, number[]>();
  for (const cls of classes) {
    const members = train.filter((s) => s.y === cls);
    if (!members.length) continue;
    const mean = featureIndices.map((_, d) => members.reduce((acc, m) => acc + m.x[d], 0) / members.length);
    centroids.set(cls, mean);
  }
  const predCentroid = test.map((t) => {
    let bestCls = majorityClass;
    let bestDist = Infinity;
    for (const [cls, c] of centroids.entries()) {
      const dist = euclidean(t.x, c);
      if (dist < bestDist) {
        bestDist = dist;
        bestCls = cls;
      }
    }
    return bestCls;
  });

  // 3. k-NN (k=3)
  const k = Math.min(3, train.length);
  const predKnn = test.map((t) => {
    const neighbors = train
      .map((tr) => ({ y: tr.y, d: euclidean(t.x, tr.x) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, k);
    const votes = new Map<string, number>();
    for (const n of neighbors) votes.set(n.y, (votes.get(n.y) ?? 0) + 1);
    return [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? majorityClass;
  });

  const score = (algorithm: AutoMlModelScore["algorithm"], preds: string[]): AutoMlModelScore => {
    let correct = 0;
    for (let i = 0; i < actual.length; i++) if (actual[i] === preds[i]) correct++;
    return {
      algorithm,
      accuracy: Number(((correct / Math.max(1, actual.length)) * 100).toFixed(1)),
      macroF1: computeMacroF1(actual, preds, classes),
      correct,
      total: actual.length,
    };
  };

  const leaderboard = [
    score("knn-3", predKnn),
    score("nearest-centroid", predCentroid),
    score("majority-baseline", predMaj),
  ].sort((a, b) => b.accuracy - a.accuracy || b.macroF1 - a.macroF1);

  return {
    datasetRows: samples.length,
    trainRows: train.length,
    testRows: test.length,
    featureColumns: featureIndices.map((i) => headers[i]),
    labelColumn: headers[labelIdx],
    classes,
    bestAlgorithm: leaderboard[0].algorithm,
    leaderboard,
  };
}

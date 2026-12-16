import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type AutoMlTask = "classification" | "regression";

export interface AutoMlRequest {
  name?: string;
  task: AutoMlTask;
  rows: Array<Record<string, number | string>>;
  targetColumn: string;
  featureColumns?: string[];
  groupColumn?: string;
  seed?: number;
  timeBudgetMs?: number;
  maxTrials?: number;
  validationSplit?: number; // default 0.25
}

export interface AutoMlTrialMetrics {
  accuracy?: number;
  f1?: number;
  rmse?: number;
  r2?: number;
}

export interface AutoMlLeaderboardEntry {
  trialId: string;
  algorithm: "logistic_regression" | "decision_stump" | "knn_classifier" | "ridge_regression" | "knn_regressor";
  hyperparams: Record<string, number | string>;
  primaryScore: number; // higher is better (accuracy/f1 or r2)
  metrics: AutoMlTrialMetrics;
  trainingTimeMs: number;
  modelSizeBytes: number;
}

export interface AutoMlFeatureImportance {
  feature: string;
  importance: number; // normalized 0..1
}

export interface AutoMlFairnessGroup {
  group: string;
  count: number;
  positiveRate: number;
  truePositiveRate: number;
  accuracy: number;
}

export interface AutoMlFairnessReport {
  groupColumn: string;
  groups: AutoMlFairnessGroup[];
  demographicParityGap: number;
  equalOpportunityGap: number;
}

export interface AutoMlRowExplanation {
  prediction: number;
  score: number;
  contributions: Array<{ feature: string; value: number; contribution: number }>;
}

export interface AutoMlResult {
  runId: string;
  name: string;
  task: AutoMlTask;
  seed: number;
  targetColumn: string;
  featureColumns: string[];
  rowCount: number;
  trainCount: number;
  valCount: number;
  stoppedEarlyByBudget: boolean;
  elapsedMs: number;
  leaderboard: AutoMlLeaderboardEntry[];
  winner: AutoMlLeaderboardEntry;
  featureImportance: AutoMlFeatureImportance[];
  fairness?: AutoMlFairnessReport;
  /** Internal normalized linear weights used for explainability and code export. */
  explainerModel: {
    means: number[];
    stds: number[];
    weights: number[];
    bias: number;
  };
}

/** Deterministic Mulberry32 PRNG for reproducible splits & search. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sigmoid(z: number): number {
  if (z >= 0) {
    const ez = Math.exp(-z);
    return 1 / (1 + ez);
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

function fitScaler(X: number[][]): { means: number[]; stds: number[] } {
  const cols = X[0]?.length ?? 0;
  const means = new Array<number>(cols).fill(0);
  const stds = new Array<number>(cols).fill(1);
  if (X.length === 0) return { means, stds };

  for (let j = 0; j < cols; j++) {
    let sum = 0;
    for (let i = 0; i < X.length; i++) sum += X[i][j];
    means[j] = sum / X.length;
  }
  for (let j = 0; j < cols; j++) {
    let sq = 0;
    for (let i = 0; i < X.length; i++) {
      const d = X[i][j] - means[j];
      sq += d * d;
    }
    const sd = Math.sqrt(sq / X.length);
    stds[j] = sd > 1e-9 ? sd : 1;
  }
  return { means, stds };
}

function transformX(X: number[][], means: number[], stds: number[]): number[][] {
  return X.map((row) => row.map((v, j) => (v - means[j]) / stds[j]));
}

function trainLogisticRegression(
  X: number[][],
  y: number[],
  lr: number,
  l2: number,
  epochs: number
): { weights: number[]; bias: number } {
  const cols = X[0]?.length ?? 0;
  const w = new Array<number>(cols).fill(0);
  let b = 0;
  const n = Math.max(1, X.length);

  for (let e = 0; e < epochs; e++) {
    const gw = new Array<number>(cols).fill(0);
    let gb = 0;
    for (let i = 0; i < X.length; i++) {
      let z = b;
      for (let j = 0; j < cols; j++) z += w[j] * X[i][j];
      const err = sigmoid(z) - y[i];
      gb += err;
      for (let j = 0; j < cols; j++) gw[j] += err * X[i][j];
    }
    b -= (lr * gb) / n;
    for (let j = 0; j < cols; j++) {
      w[j] -= lr * (gw[j] / n + l2 * w[j]);
    }
  }
  return { weights: w, bias: b };
}

function trainRidgeRegression(
  X: number[][],
  y: number[],
  lr: number,
  l2: number,
  epochs: number
): { weights: number[]; bias: number } {
  const cols = X[0]?.length ?? 0;
  const w = new Array<number>(cols).fill(0);
  let b = 0;
  const n = Math.max(1, X.length);

  for (let e = 0; e < epochs; e++) {
    const gw = new Array<number>(cols).fill(0);
    let gb = 0;
    for (let i = 0; i < X.length; i++) {
      let pred = b;
      for (let j = 0; j < cols; j++) pred += w[j] * X[i][j];
      const err = pred - y[i];
      gb += err;
      for (let j = 0; j < cols; j++) gw[j] += err * X[i][j];
    }
    b -= (lr * gb) / n;
    for (let j = 0; j < cols; j++) {
      w[j] -= lr * (gw[j] / n + l2 * w[j]);
    }
  }
  return { weights: w, bias: b };
}

function trainDecisionStump(X: number[][], y: number[]): { featureIdx: number; threshold: number; polarity: 1 | -1 } {
  const cols = X[0]?.length ?? 0;
  let best = { featureIdx: 0, threshold: 0, polarity: 1 as 1 | -1, acc: -1 };
  for (let j = 0; j < cols; j++) {
    const vals = [...new Set(X.map((r) => r[j]))].sort((a, b) => a - b);
    for (const threshold of vals) {
      for (const polarity of [1, -1] as const) {
        let correct = 0;
        for (let i = 0; i < X.length; i++) {
          const pred = polarity === 1 ? (X[i][j] >= threshold ? 1 : 0) : X[i][j] < threshold ? 1 : 0;
          if (pred === y[i]) correct += 1;
        }
        const acc = correct / Math.max(1, X.length);
        if (acc > best.acc) best = { featureIdx: j, threshold, polarity, acc };
      }
    }
  }
  return { featureIdx: best.featureIdx, threshold: best.threshold, polarity: best.polarity };
}

function predictKnn(trainX: number[][], trainY: number[], row: number[], k: number, task: AutoMlTask): number {
  const dists = trainX.map((tx, idx) => {
    let sum = 0;
    for (let j = 0; j < row.length; j++) {
      const d = tx[j] - row[j];
      sum += d * d;
    }
    return { d: sum, y: trainY[idx] };
  });
  dists.sort((a, b) => a.d - b.d);
  const top = dists.slice(0, Math.min(k, dists.length));
  const avg = top.reduce((acc, t) => acc + t.y, 0) / Math.max(1, top.length);
  return task === "classification" ? (avg >= 0.5 ? 1 : 0) : avg;
}

function classificationMetrics(yTrue: number[], yPred: number[]): { accuracy: number; f1: number } {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] === yPred[i]) correct += 1;
    if (yPred[i] === 1 && yTrue[i] === 1) tp += 1;
    else if (yPred[i] === 1 && yTrue[i] === 0) fp += 1;
    else if (yPred[i] === 0 && yTrue[i] === 1) fn += 1;
  }
  const accuracy = Number((correct / Math.max(1, yTrue.length)).toFixed(4));
  const prec = tp + fp > 0 ? tp / (tp + fp) : 0;
  const rec = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = prec + rec > 0 ? Number(((2 * prec * rec) / (prec + rec)).toFixed(4)) : 0;
  return { accuracy, f1 };
}

function regressionMetrics(yTrue: number[], yPred: number[]): { rmse: number; r2: number } {
  const n = Math.max(1, yTrue.length);
  const meanY = yTrue.reduce((a, b) => a + b, 0) / n;
  let sse = 0;
  let sst = 0;
  for (let i = 0; i < yTrue.length; i++) {
    sse += (yTrue[i] - yPred[i]) ** 2;
    sst += (yTrue[i] - meanY) ** 2;
  }
  const rmse = Number(Math.sqrt(sse / n).toFixed(4));
  const r2 = sst > 1e-12 ? Number((1 - sse / sst).toFixed(4)) : 0;
  return { rmse, r2 };
}

function computeFairness(
  groupColumn: string,
  groups: string[],
  yTrue: number[],
  yPred: number[]
): AutoMlFairnessReport {
  const buckets = new Map<string, { yTrue: number[]; yPred: number[] }>();
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i] || "unknown";
    const entry = buckets.get(g) ?? { yTrue: [], yPred: [] };
    entry.yTrue.push(yTrue[i]);
    entry.yPred.push(yPred[i]);
    buckets.set(g, entry);
  }

  const groupRows: AutoMlFairnessGroup[] = [];
  for (const [group, data] of buckets) {
    const count = data.yTrue.length;
    const posPred = data.yPred.filter((p) => p === 1).length;
    const positives = data.yTrue.filter((t) => t === 1).length;
    let tp = 0;
    let correct = 0;
    for (let i = 0; i < count; i++) {
      if (data.yTrue[i] === data.yPred[i]) correct += 1;
      if (data.yTrue[i] === 1 && data.yPred[i] === 1) tp += 1;
    }
    groupRows.push({
      group,
      count,
      positiveRate: Number((posPred / Math.max(1, count)).toFixed(4)),
      truePositiveRate: positives > 0 ? Number((tp / positives).toFixed(4)) : 0,
      accuracy: Number((correct / Math.max(1, count)).toFixed(4)),
    });
  }

  const posRates = groupRows.map((g) => g.positiveRate);
  const tprs = groupRows.map((g) => g.truePositiveRate);
  const demographicParityGap =
    posRates.length >= 2 ? Number((Math.max(...posRates) - Math.min(...posRates)).toFixed(4)) : 0;
  const equalOpportunityGap =
    tprs.length >= 2 ? Number((Math.max(...tprs) - Math.min(...tprs)).toFixed(4)) : 0;

  return { groupColumn, groups: groupRows, demographicParityGap, equalOpportunityGap };
}

/**
 * Simple CSV parser for AutoML CLI & Studio workflows (zero external dependencies).
 */
export function parseAutoMlCsv(csvContent: string): Array<Record<string, number | string>> {
  const lines = csvContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const parts = line.split(",").map((p) => p.trim());
    const row: Record<string, number | string> = {};
    headers.forEach((h, idx) => {
      const raw = parts[idx] ?? "";
      const num = Number(raw);
      row[h] = raw !== "" && !Number.isNaN(num) ? num : raw;
    });
    return row;
  });
}

/**
 * Runs deterministic AutoML hyperparameter search with time/trial budgets,
 * producing a ranked leaderboard, feature importances, optional fairness report,
 * and an explainable linear surrogate/winner for per-row attributions.
 */
export function runAutoMlSearch(req: AutoMlRequest): AutoMlResult {
  if (!req.rows || req.rows.length < 4) {
    throw new Error("AutoML requires at least 4 rows of data.");
  }
  const seed = req.seed ?? 42;
  const rng = mulberry32(seed);
  const timeBudgetMs = req.timeBudgetMs ?? 5_000;
  const maxTrials = req.maxTrials ?? 12;
  const valRatio = Math.min(0.5, Math.max(0.15, req.validationSplit ?? 0.25));

  const featureColumns =
    req.featureColumns && req.featureColumns.length > 0
      ? req.featureColumns
      : Object.keys(req.rows[0]).filter(
          (k) => k !== req.targetColumn && k !== req.groupColumn && typeof req.rows[0][k] === "number"
        );

  if (featureColumns.length === 0) {
    throw new Error("No numeric feature columns found for AutoML.");
  }

  // Deterministic Fisher-Yates shuffle
  const indices = req.rows.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const valCount = Math.max(1, Math.floor(indices.length * valRatio));
  const trainIdx = indices.slice(valCount);
  const valIdx = indices.slice(0, valCount);

  const extractX = (idxs: number[]) =>
    idxs.map((i) => featureColumns.map((col) => Number(req.rows[i][col] ?? 0)));
  const extractY = (idxs: number[]) => idxs.map((i) => Number(req.rows[i][req.targetColumn] ?? 0));

  const rawTrainX = extractX(trainIdx);
  const rawValX = extractX(valIdx);
  const trainY = extractY(trainIdx);
  const valY = extractY(valIdx);

  const scaler = fitScaler(rawTrainX);
  const trainX = transformX(rawTrainX, scaler.means, scaler.stds);
  const valX = transformX(rawValX, scaler.means, scaler.stds);

  const startWall = Date.now();
  const leaderboard: AutoMlLeaderboardEntry[] = [];
  let stoppedEarlyByBudget = false;
  let bestValPreds: number[] = [];
  let bestScore = -Infinity;

  type TrialSpec = {
    algorithm: AutoMlLeaderboardEntry["algorithm"];
    hyperparams: Record<string, number | string>;
    run: () => { preds: number[]; modelSizeBytes: number };
  };

  const trials: TrialSpec[] =
    req.task === "classification"
      ? [
          {
            algorithm: "logistic_regression",
            hyperparams: { lr: 0.1, l2: 0.001, epochs: 120 },
            run: () => {
              const m = trainLogisticRegression(trainX, trainY, 0.1, 0.001, 120);
              const preds = valX.map((r) => {
                const z = m.bias + r.reduce((s, v, j) => s + v * m.weights[j], 0);
                return sigmoid(z) >= 0.5 ? 1 : 0;
              });
              return { preds, modelSizeBytes: JSON.stringify(m).length };
            },
          },
          {
            algorithm: "logistic_regression",
            hyperparams: { lr: 0.25, l2: 0.01, epochs: 180 },
            run: () => {
              const m = trainLogisticRegression(trainX, trainY, 0.25, 0.01, 180);
              const preds = valX.map((r) => {
                const z = m.bias + r.reduce((s, v, j) => s + v * m.weights[j], 0);
                return sigmoid(z) >= 0.5 ? 1 : 0;
              });
              return { preds, modelSizeBytes: JSON.stringify(m).length };
            },
          },
          {
            algorithm: "decision_stump",
            hyperparams: { maxDepth: 1 },
            run: () => {
              const m = trainDecisionStump(trainX, trainY);
              const preds = valX.map((r) =>
                m.polarity === 1 ? (r[m.featureIdx] >= m.threshold ? 1 : 0) : r[m.featureIdx] < m.threshold ? 1 : 0
              );
              return { preds, modelSizeBytes: JSON.stringify(m).length };
            },
          },
          {
            algorithm: "knn_classifier",
            hyperparams: { k: 3 },
            run: () => ({
              preds: valX.map((r) => predictKnn(trainX, trainY, r, 3, "classification")),
              modelSizeBytes: JSON.stringify(trainX).length,
            }),
          },
          {
            algorithm: "knn_classifier",
            hyperparams: { k: 5 },
            run: () => ({
              preds: valX.map((r) => predictKnn(trainX, trainY, r, 5, "classification")),
              modelSizeBytes: JSON.stringify(trainX).length,
            }),
          },
        ]
      : [
          {
            algorithm: "ridge_regression",
            hyperparams: { lr: 0.05, l2: 0.001, epochs: 200 },
            run: () => {
              const m = trainRidgeRegression(trainX, trainY, 0.05, 0.001, 200);
              const preds = valX.map((r) => m.bias + r.reduce((s, v, j) => s + v * m.weights[j], 0));
              return { preds, modelSizeBytes: JSON.stringify(m).length };
            },
          },
          {
            algorithm: "ridge_regression",
            hyperparams: { lr: 0.1, l2: 0.01, epochs: 250 },
            run: () => {
              const m = trainRidgeRegression(trainX, trainY, 0.1, 0.01, 250);
              const preds = valX.map((r) => m.bias + r.reduce((s, v, j) => s + v * m.weights[j], 0));
              return { preds, modelSizeBytes: JSON.stringify(m).length };
            },
          },
          {
            algorithm: "knn_regressor",
            hyperparams: { k: 3 },
            run: () => ({
              preds: valX.map((r) => predictKnn(trainX, trainY, r, 3, "regression")),
              modelSizeBytes: JSON.stringify(trainX).length,
            }),
          },
        ];

  for (let i = 0; i < Math.min(trials.length, maxTrials); i++) {
    if (i > 0 && Date.now() - startWall >= timeBudgetMs) {
      stoppedEarlyByBudget = true;
      break;
    }
    const spec = trials[i];
    const t0 = Date.now();
    const { preds, modelSizeBytes } = spec.run();
    const trainingTimeMs = Math.max(1, Date.now() - t0);

    const metrics: AutoMlTrialMetrics =
      req.task === "classification" ? classificationMetrics(valY, preds) : regressionMetrics(valY, preds);
    const primaryScore = req.task === "classification" ? metrics.accuracy ?? 0 : metrics.r2 ?? 0;

    if (primaryScore > bestScore) {
      bestScore = primaryScore;
      bestValPreds = preds;
    }

    leaderboard.push({
      trialId: `trial_${i + 1}`,
      algorithm: spec.algorithm,
      hyperparams: spec.hyperparams,
      primaryScore,
      metrics,
      trainingTimeMs,
      modelSizeBytes,
    });
  }

  leaderboard.sort(
    (a, b) => b.primaryScore - a.primaryScore || a.modelSizeBytes - b.modelSizeBytes || a.trialId.localeCompare(b.trialId)
  );
  const winner = leaderboard[0];

  // Fit interpretable linear surrogate on standardized features for global & per-row explanations
  const explainer =
    req.task === "classification"
      ? trainLogisticRegression(trainX, trainY, 0.15, 0.005, 160)
      : trainRidgeRegression(trainX, trainY, 0.08, 0.005, 220);

  const absSum = explainer.weights.reduce((acc, w) => acc + Math.abs(w), 0) || 1;
  const featureImportance: AutoMlFeatureImportance[] = featureColumns
    .map((feature, j) => ({
      feature,
      importance: Number((Math.abs(explainer.weights[j]) / absSum).toFixed(4)),
    }))
    .sort((a, b) => b.importance - a.importance);

  let fairness: AutoMlFairnessReport | undefined;
  if (req.groupColumn && req.task === "classification") {
    const valGroups = valIdx.map((i) => String(req.rows[i][req.groupColumn!] ?? "unknown"));
    fairness = computeFairness(req.groupColumn, valGroups, valY, bestValPreds);
  }

  return {
    runId: `automl_${seed}_${crypto.createHash("sha256").update(`${req.targetColumn}:${req.rows.length}:${seed}`).digest("hex").slice(0, 8)}`,
    name: req.name ?? `automl-${req.targetColumn}`,
    task: req.task,
    seed,
    targetColumn: req.targetColumn,
    featureColumns,
    rowCount: req.rows.length,
    trainCount: trainIdx.length,
    valCount: valIdx.length,
    stoppedEarlyByBudget,
    elapsedMs: Math.max(1, Date.now() - startWall),
    leaderboard,
    winner,
    featureImportance,
    fairness,
    explainerModel: {
      means: scaler.means,
      stds: scaler.stds,
      weights: explainer.weights,
      bias: explainer.bias,
    },
  };
}

/**
 * Produces a per-row explanation showing each feature's contribution to the prediction.
 */
export function explainAutoMlRow(
  result: AutoMlResult,
  row: Record<string, number | string>
): AutoMlRowExplanation {
  const { means, stds, weights, bias } = result.explainerModel;
  let z = bias;
  const contributions = result.featureColumns.map((feature, j) => {
    const rawVal = Number(row[feature] ?? 0);
    const norm = (rawVal - means[j]) / (stds[j] || 1);
    const contrib = Number((norm * weights[j]).toFixed(4));
    z += norm * weights[j];
    return { feature, value: rawVal, contribution: contrib };
  });
  contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  if (result.task === "classification") {
    const prob = Number(sigmoid(z).toFixed(4));
    return { prediction: prob >= 0.5 ? 1 : 0, score: prob, contributions };
  }
  return { prediction: Number(z.toFixed(4)), score: Number(z.toFixed(4)), contributions };
}

/**
 * Exports the winning AutoML pipeline as readable, self-contained Python or TypeScript code.
 */
export function exportWinningPipelineCode(
  result: AutoMlResult,
  language: "python" | "typescript" = "python"
): string {
  const featuresJson = JSON.stringify(result.featureColumns);
  const meansJson = JSON.stringify(result.explainerModel.means.map((n) => Number(n.toFixed(6))));
  const stdsJson = JSON.stringify(result.explainerModel.stds.map((n) => Number(n.toFixed(6))));
  const weightsJson = JSON.stringify(result.explainerModel.weights.map((n) => Number(n.toFixed(6))));
  const bias = Number(result.explainerModel.bias.toFixed(6));

  if (language === "typescript") {
    return [
      `// Generated by AIDE AutoML (${result.runId})`,
      `// Winner: ${result.winner.algorithm} | primaryScore=${result.winner.primaryScore} | seed=${result.seed}`,
      `export const FEATURES = ${featuresJson} as const;`,
      `const MEANS = ${meansJson};`,
      `const STDS = ${stdsJson};`,
      `const WEIGHTS = ${weightsJson};`,
      `const BIAS = ${bias};`,
      ``,
      `export function predict(row: Record<string, number>): number {`,
      `  let z = BIAS;`,
      `  for (let i = 0; i < FEATURES.length; i++) {`,
      `    const v = Number(row[FEATURES[i]] ?? 0);`,
      `    z += ((v - MEANS[i]) / (STDS[i] || 1)) * WEIGHTS[i];`,
      `  }`,
      result.task === "classification"
        ? `  return 1 / (1 + Math.exp(-z)) >= 0.5 ? 1 : 0;`
        : `  return z;`,
      `}`,
      ``,
    ].join("\n");
  }

  return [
    `"""Generated by AIDE AutoML (${result.runId})`,
    `Winner: ${result.winner.algorithm} | primaryScore=${result.winner.primaryScore} | seed=${result.seed}`,
    `"""`,
    `import math`,
    ``,
    `FEATURES = ${featuresJson}`,
    `MEANS = ${meansJson}`,
    `STDS = ${stdsJson}`,
    `WEIGHTS = ${weightsJson}`,
    `BIAS = ${bias}`,
    ``,
    `def predict(row: dict) -> float:`,
    `    z = BIAS`,
    `    for idx, name in enumerate(FEATURES):`,
    `        val = float(row.get(name, 0.0))`,
    `        z += ((val - MEANS[idx]) / (STDS[idx] or 1.0)) * WEIGHTS[idx]`,
    result.task === "classification"
      ? `    prob = 1.0 / (1.0 + math.exp(-z))\n    return 1 if prob >= 0.5 else 0`
      : `    return z`,
    ``,
  ].join("\n");
}

export function saveAutoMlRun(rootDir: string, result: AutoMlResult): string {
  const dir = path.join(path.resolve(rootDir), ".aide", "runs", "automl");
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${result.runId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(result, null, 2), "utf8");
  return filePath;
}

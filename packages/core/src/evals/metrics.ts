function tokenizeNormalized(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0 && !["a", "an", "the"].includes(t));
}

// --- 46. ROUGE-L / LCS Overlap Scorer ---
export interface OverlapScore {
  precision: number;
  recall: number;
  f1: number;
}

export function computeRougeL(reference: string, candidate: string): OverlapScore {
  const ref = tokenizeNormalized(reference);
  const cand = tokenizeNormalized(candidate);
  if (ref.length === 0 || cand.length === 0) return { precision: 0, recall: 0, f1: 0 };

  const dp = Array.from({ length: ref.length + 1 }, () => new Array<number>(cand.length + 1).fill(0));
  for (let i = 1; i <= ref.length; i++) {
    for (let j = 1; j <= cand.length; j++) {
      dp[i][j] = ref[i - 1] === cand[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  const lcs = dp[ref.length][cand.length];
  const precision = lcs / cand.length;
  const recall = lcs / ref.length;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
  };
}

// --- 47. Exact / Normalized Token F1 Scorer (SQuAD-style) ---
export function computeTokenF1(reference: string, candidate: string): OverlapScore & { exactMatch: boolean } {
  const ref = tokenizeNormalized(reference);
  const cand = tokenizeNormalized(candidate);
  const exactMatch = ref.join(" ") === cand.join(" ");
  if (ref.length === 0 || cand.length === 0) return { precision: 0, recall: 0, f1: 0, exactMatch };

  const refCounts = new Map<string, number>();
  for (const t of ref) refCounts.set(t, (refCounts.get(t) ?? 0) + 1);
  let common = 0;
  for (const t of cand) {
    const rem = refCounts.get(t) ?? 0;
    if (rem > 0) {
      common += 1;
      refCounts.set(t, rem - 1);
    }
  }
  const precision = common / cand.length;
  const recall = common / ref.length;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    exactMatch,
  };
}

// --- 48. Hallucination & Numeric Consistency Checker ---
export interface NumericConsistencyReport {
  consistent: boolean;
  numbersInAnswer: string[];
  ungroundedNumbers: string[];
}

export function checkNumericConsistency(answer: string, sourceContext: string): NumericConsistencyReport {
  const extractNums = (s: string) =>
    [...new Set((s.match(/\b\d+(?:[.,]\d+)?%?\b/g) ?? []).map((n) => n.replace(/,/g, "")))];
  const ansNums = extractNums(answer);
  const srcSet = new Set(extractNums(sourceContext));
  const ungroundedNumbers = ansNums.filter((n) => !srcSet.has(n));
  return {
    consistent: ungroundedNumbers.length === 0,
    numbersInAnswer: ansNums,
    ungroundedNumbers,
  };
}

// --- 49. Response Conciseness & Format Compliance Evaluator ---
export interface FormatComplianceResult {
  passed: boolean;
  wordCount: number;
  missingHeadings: string[];
  violations: string[];
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function evaluateResponseFormat(
  text: string,
  opts: { maxWords?: number; minWords?: number; requiredHeadings?: string[]; forbidPhrases?: string[] } = {}
): FormatComplianceResult {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const violations: string[] = [];
  if (opts.minWords !== undefined && words.length < opts.minWords) {
    violations.push(`Word count ${words.length} below minWords (${opts.minWords})`);
  }
  if (opts.maxWords !== undefined && words.length > opts.maxWords) {
    violations.push(`Word count ${words.length} exceeds maxWords (${opts.maxWords})`);
  }
  const lower = text.toLowerCase();
  const missingHeadings = (opts.requiredHeadings ?? []).filter((h) => !lower.includes(h.toLowerCase()));
  if (missingHeadings.length > 0) {
    violations.push(`Missing required headings: ${missingHeadings.join(", ")}`);
  }
  for (const phrase of opts.forbidPhrases ?? []) {
    if (lower.includes(phrase.toLowerCase())) {
      violations.push(`Contained forbidden phrase "${phrase}"`);
    }
  }
  return { passed: violations.length === 0, wordCount: words.length, missingHeadings, violations };
}

// --- 50. A/B Experiment Statistical Significance (Two-Proportion Z-Test) ---
export interface AbSignificanceResult {
  rateA: number;
  rateB: number;
  liftPct: number;
  zScore: number;
  pValueApprox: number;
  significant: boolean;
  winner: "A" | "B" | "tie";
}

function normalCdf(z: number): number {
  // Abramowitz & Stegun approximation
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z >= 0 ? 1 - p : p;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function evaluateAbSignificance(input: {
  successA: number;
  totalA: number;
  successB: number;
  totalB: number;
  alpha?: number;
}): AbSignificanceResult {
  const nA = Math.max(1, input.totalA);
  const nB = Math.max(1, input.totalB);
  const pA = input.successA / nA;
  const pB = input.successB / nB;
  const pooled = (input.successA + input.successB) / (nA + nB);
  const se = Math.sqrt(Math.max(1e-12, pooled * (1 - pooled) * (1 / nA + 1 / nB)));
  const zScore = Number(((pB - pA) / se).toFixed(4));
  const pValueApprox = Number((2 * (1 - normalCdf(Math.abs(zScore)))).toFixed(4));
  const alpha = input.alpha ?? 0.05;
  const significant = pValueApprox < alpha;
  const winner: "A" | "B" | "tie" = !significant ? "tie" : pB > pA ? "B" : "A";
  const liftPct = pA > 0 ? Number((((pB - pA) / pA) * 100).toFixed(2)) : 0;

  return {
    rateA: Number(pA.toFixed(4)),
    rateB: Number(pB.toFixed(4)),
    liftPct,
    zScore,
    pValueApprox,
    significant,
    winner,
  };
}

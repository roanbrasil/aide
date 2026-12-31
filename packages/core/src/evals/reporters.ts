import fs from "node:fs";
import path from "node:path";
import type { EvalRunResult } from "../types.js";
import { diffEvalRuns, type EvalDiffOptions, type EvalDiffReport } from "./diff.js";

export interface ConfidenceInterval {
  lower: number;
  upper: number;
  confidence: number;
}

/**
 * Wilson score confidence interval for a binomial pass rate.
 */
export function computePassRateConfidenceInterval(
  passed: number,
  total: number,
  z = 1.96
): ConfidenceInterval {
  if (total <= 0) return { lower: 0, upper: 1, confidence: 0.95 };
  const p = passed / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return {
    lower: Number(Math.max(0, center - margin).toFixed(4)),
    upper: Number(Math.min(1, center + margin).toFixed(4)),
    confidence: z === 1.96 ? 0.95 : 0.9,
  };
}

/**
 * Resolves a stored eval run JSON by runId (or "latest") from `.aide/runs/`.
 */
export function loadEvalRunById(rootDir: string, runId: string): EvalRunResult {
  const runsDir = path.join(rootDir, ".aide", "runs");
  const targetFile =
    runId === "latest"
      ? path.join(runsDir, "latest-eval.json")
      : path.join(runsDir, runId.endsWith(".json") ? runId : `${runId}.json`);
  if (!fs.existsSync(targetFile)) {
    throw new Error(`Eval run not found: ${targetFile}`);
  }
  return JSON.parse(fs.readFileSync(targetFile, "utf8")) as EvalRunResult;
}

/**
 * Saves a committed eval baseline under `evals/baselines/<suiteId>.json`.
 */
export function saveEvalBaseline(rootDir: string, suiteId: string, run: EvalRunResult): string {
  const baselinesDir = path.join(rootDir, "evals", "baselines");
  fs.mkdirSync(baselinesDir, { recursive: true });
  const filePath = path.join(baselinesDir, `${suiteId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(run, null, 2), "utf8");
  return filePath;
}

/**
 * Loads a committed eval baseline for `suiteId` from `evals/baselines/<suiteId>.json`.
 */
export function loadEvalBaseline(rootDir: string, suiteId: string): EvalRunResult | null {
  const filePath = path.join(rootDir, "evals", "baselines", `${suiteId}.json`);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as EvalRunResult;
}

/**
 * Compares a candidate eval run against the committed baseline for its suite.
 * By default, both regressions and missing baseline cases fail the gate (`failOnRegression: true`, `failOnMissing: true`).
 */
export function checkAgainstEvalBaseline(
  rootDir: string,
  suiteId: string,
  candidate: EvalRunResult,
  opts: EvalDiffOptions = {}
): { baselinePath: string; diff: EvalDiffReport } {
  const baseline = loadEvalBaseline(rootDir, suiteId);
  if (!baseline) {
    throw new Error(
      `No baseline committed for suite "${suiteId}" at evals/baselines/${suiteId}.json (run: aide eval baseline save --suite ${suiteId})`
    );
  }
  return {
    baselinePath: path.join(rootDir, "evals", "baselines", `${suiteId}.json`),
    diff: diffEvalRuns(baseline, candidate, {
      failOnRegression: opts.failOnRegression ?? true,
      failOnMissing: opts.failOnMissing ?? true,
    }),
  };
}

export interface SideBySideComparisonRow {
  runId: string;
  suiteId: string;
  passRate: number;
  ci95: ConfidenceInterval;
  passed: number;
  total: number;
  avgLatencyMs: number;
  totalCostUsd: number;
  simulated: boolean;
}

export function compareEvalRunsSideBySide(runs: EvalRunResult[]): SideBySideComparisonRow[] {
  return runs.map((r) => ({
    runId: r.runId,
    suiteId: r.suiteId,
    passRate: r.passRate,
    ci95: computePassRateConfidenceInterval(r.passed, r.total),
    passed: r.passed,
    total: r.total,
    avgLatencyMs: r.total > 0 ? Number((r.totalLatencyMs / r.total).toFixed(1)) : 0,
    totalCostUsd: r.totalCostUsd,
    simulated: r.simulated,
  }));
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Exports an EvalRunResult as JUnit XML for CI test reporters.
 */
export function evalRunToJUnit(run: EvalRunResult, diff?: EvalDiffReport): string {
  const regressed = new Set(diff?.regressedCases ?? []);
  const lines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="${escapeXml(run.suiteName)}" tests="${run.total}" failures="${run.failed}" time="${(
      run.totalLatencyMs / 1000
    ).toFixed(3)}">`,
  ];
  for (const c of run.cases) {
    const timeSec = (c.latencyMs / 1000).toFixed(3);
    if (c.passed) {
      lines.push(`  <testcase classname="${escapeXml(run.suiteId)}" name="${escapeXml(c.caseId)}" time="${timeSec}" />`);
    } else {
      const msg = `${regressed.has(c.caseId) ? "[REGRESSION] " : ""}${c.failureReason ?? "Eval case failed"}`;
      lines.push(
        `  <testcase classname="${escapeXml(run.suiteId)}" name="${escapeXml(c.caseId)}" time="${timeSec}">`,
        `    <failure message="${escapeXml(msg)}">${escapeXml(
          `node=${c.failedNode ?? "unknown"}\n${msg}`
        )}</failure>`,
        `  </testcase>`
      );
    }
  }
  lines.push(`</testsuite>`);
  return `${lines.join("\n")}\n`;
}

/**
 * Exports an EvalRunResult as SARIF 2.1.0 for GitHub Code Scanning.
 */
export function evalRunToSarif(run: EvalRunResult, diff?: EvalDiffReport): Record<string, unknown> {
  const regressed = new Set(diff?.regressedCases ?? []);
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "aide-eval-runner",
            version: "1.0.0",
            rules: [
              { id: "eval_case_failed", shortDescription: { text: "Eval case failed assertions" } },
              { id: "eval_regression", shortDescription: { text: "Eval case regressed against baseline" } },
            ],
          },
        },
        results: run.cases
          .filter((c) => !c.passed)
          .map((c) => ({
            ruleId: regressed.has(c.caseId) ? "eval_regression" : "eval_case_failed",
            level: "error",
            message: {
              text: `[${run.suiteId}/${c.caseId}] node=${c.failedNode ?? "unknown"}: ${c.failureReason ?? "Assertion failed"}`,
            },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: `evals/${run.suiteId}.yaml` },
                  region: { startLine: 1, startColumn: 1 },
                },
              },
            ],
          })),
      },
    ],
  };
}

/**
 * Exports an EvalRunResult (and optional baseline diff) as a Markdown summary for PR comments.
 */
export function evalRunToMarkdown(run: EvalRunResult, diff?: EvalDiffReport): string {
  const ci = computePassRateConfidenceInterval(run.passed, run.total);
  const lines = [
    `## AIDE Eval Report: ${run.suiteName} (\`${run.suiteId}\`)`,
    "",
    `| Metric | Value |`,
    `| :--- | :--- |`,
    `| Run ID | \`${run.runId}\` |`,
    `| Status | **${run.status.toUpperCase()}**${run.simulated ? " (SIMULATED)" : ""} |`,
    `| Pass Rate | ${run.passed}/${run.total} (**${(run.passRate * 100).toFixed(1)}%**, 95% CI ${(ci.lower * 100).toFixed(1)}%–${(ci.upper * 100).toFixed(1)}%) |`,
    `| Threshold | ${(run.passThreshold * 100).toFixed(1)}% |`,
    `| Total Latency | ${run.totalLatencyMs} ms |`,
    `| Est. Cost | $${run.totalCostUsd} |`,
  ];
  if (diff) {
    lines.push(
      "",
      `### Baseline Diff (${diff.passedGate ? "PASS" : "REGRESSION DETECTED"})`,
      `- Delta: **${diff.passRateDeltaPct >= 0 ? "+" : ""}${diff.passRateDeltaPct}%** (${(diff.baselinePassRate * 100).toFixed(1)}% → ${(diff.candidatePassRate * 100).toFixed(1)}%)`,
      `- Coverage: ${diff.baselineCases} → ${diff.candidateCases} cases (unchanged: ${diff.unchangedCases}, removed: ${diff.removedCases.length}, added: ${diff.addedCases.length})`,
      `- Regressed cases (${diff.regressedCases.length}): ${diff.regressedCases.length ? diff.regressedCases.map((x) => `\`${x}\``).join(", ") : "none"}`,
      `- Improved cases (${diff.improvedCases.length}): ${diff.improvedCases.length ? diff.improvedCases.map((x) => `\`${x}\``).join(", ") : "none"}`,
      `- Removed cases (${diff.removedCases.length}): ${diff.removedCases.length ? diff.removedCases.map((x) => `\`${x}\``).join(", ") : "none"}`,
      `- Added cases (${diff.addedCases.length}): ${diff.addedCases.length ? diff.addedCases.map((x) => `\`${x}\``).join(", ") : "none"}`
    );
  }
  const failedCases = run.cases.filter((c) => !c.passed);
  if (failedCases.length > 0) {
    lines.push("", "### Failed Cases", "| Case | Node | Reason |", "| :--- | :--- | :--- |");
    for (const c of failedCases) {
      lines.push(`| \`${c.caseId}\` | \`${c.failedNode ?? "unknown"}\` | ${(c.failureReason ?? "").replace(/\|/g, "\\|")} |`);
    }
  }
  return `${lines.join("\n")}\n`;
}

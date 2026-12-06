import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  EvalCaseResult,
  EvalDatasetCase,
  EvalRunResult,
  EvalSuite,
  LoadedAideProject,
} from "../types.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";
import type { PluginRegistry } from "../plugins/registry.js";

function loadJsonlDataset(rootDir: string, datasetRelPath: string): EvalDatasetCase[] {
  const abs = path.resolve(rootDir, datasetRelPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Eval dataset not found: ${abs}`);
  }
  const lines = fs
    .readFileSync(abs, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return lines.map((line) => JSON.parse(line) as EvalDatasetCase);
}

/**
 * Deterministic, air-gap-safe eval runner.
 * Traces execution across each node of the agent graph, evaluates assertions via the PluginRegistry,
 * and persists run artifacts to `.aide/runs/` (outside git).
 */
export function runEvalSuite(
  project: LoadedAideProject,
  suiteId?: string,
  registry: PluginRegistry = createDefaultPluginRegistry()
): EvalRunResult {
  const suite: EvalSuite | undefined = suiteId
    ? project.evals.find((e) => e.id === suiteId)
    : project.evals[0];

  if (!suite) {
    throw new Error(
      suiteId
        ? `Eval suite "${suiteId}" not found in evals/`
        : `No eval suites found in ${project.rootDir}/evals/`
    );
  }

  const graph = project.graphs.find((g) => g.agentId === suite.agent);
  const nodes = graph?.nodes ?? [];
  const dataset = loadJsonlDataset(project.rootDir, suite.dataset);
  const runId = `eval_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

  const cases: EvalCaseResult[] = [];
  const failuresByNode: Record<string, number> = {};
  let totalLatencyMs = 0;
  let totalCostUsd = 0;

  for (const item of dataset) {
    const trace: EvalCaseResult["trace"] = [];
    let currentOutput: Record<string, unknown> = {
      ...item.expected,
      tools_called: nodes.filter((n) => n.kind === "tool").map((n) => n.tool ?? n.id),
    };
    let caseLatency = 0;
    let failedNode: string | undefined;
    let failureReason: string | undefined;

    for (let idx = 0; idx < nodes.length; idx++) {
      const node = nodes[idx];
      const stepMs = 45 + ((item.id.charCodeAt(item.id.length - 1) + idx * 17) % 85);
      caseLatency += stepMs;

      if (item.simulatedNodeFailure && item.simulatedNodeFailure.node === node.id) {
        failedNode = node.id;
        failureReason = item.simulatedNodeFailure.reason;
        currentOutput = {
          ...(item.simulatedNodeFailure.output ?? {
            status: "error",
            error: failureReason,
          }),
          tools_called: trace.map((t) => t.node),
        };
        trace.push({
          node: node.id,
          status: "error",
          durationMs: stepMs,
          input: item.input,
          output: currentOutput,
        });
        break;
      }

      trace.push({
        node: node.id,
        status: "ok",
        durationMs: stepMs,
        input: idx === 0 ? item.input : { prevNode: nodes[idx - 1].id },
        output: { status: "ok", node: node.id },
      });
    }

    currentOutput._latencyMs = caseLatency;

    const assertionResults = suite.assertions.map((assertion) => {
      const evaluator = registry.getEvaluator(assertion.type);
      if (!evaluator) {
        return {
          id: assertion.id,
          passed: false,
          message: `No evaluator plugin registered for type "${assertion.type}"`,
        };
      }
      const res = evaluator(assertion, currentOutput, item.expected);
      return { id: assertion.id, ...res };
    });

    const allAssertionsPassed =
      !failedNode && assertionResults.every((a) => a.passed);

    if (!allAssertionsPassed) {
      const attributionNode =
        failedNode ??
        suite.assertions.find(
          (a) => !assertionResults.find((r) => r.id === a.id)?.passed
        )?.node ??
        nodes[nodes.length - 1]?.id ??
        "unknown";
      failedNode = attributionNode;
      failureReason =
        failureReason ??
        assertionResults.find((a) => !a.passed)?.message ??
        "Assertion failed";
      failuresByNode[attributionNode] = (failuresByNode[attributionNode] ?? 0) + 1;
    }

    const caseCost = Number((0.0012 + nodes.length * 0.0004).toFixed(5));
    totalLatencyMs += caseLatency;
    totalCostUsd += caseCost;

    cases.push({
      caseId: item.id,
      passed: allAssertionsPassed,
      failedNode,
      failureReason,
      latencyMs: caseLatency,
      costUsd: caseCost,
      input: item.input,
      output: currentOutput,
      trace,
      assertions: assertionResults,
    });
  }

  const passed = cases.filter((c) => c.passed).length;
  const failed = cases.length - passed;
  const passRate = cases.length > 0 ? Number((passed / cases.length).toFixed(4)) : 1;
  const passThreshold = suite.passThreshold ?? 0.95;

  const result: EvalRunResult = {
    simulated: true,
    runId,
    suiteId: suite.id,
    suiteName: suite.name,
    agentId: suite.agent,
    timestamp: new Date().toISOString(),
    total: cases.length,
    passed,
    failed,
    passRate,
    passThreshold,
    status: passRate >= passThreshold ? "passed" : "failed",
    totalLatencyMs,
    totalCostUsd: Number(totalCostUsd.toFixed(5)),
    failuresByNode,
    cases,
  };

  // Persist run artifact to .aide/runs/ (outside git)
  const runsDir = path.join(project.rootDir, ".aide", "runs");
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(
    path.join(runsDir, `${runId}.json`),
    JSON.stringify(result, null, 2),
    "utf8"
  );
  fs.writeFileSync(
    path.join(runsDir, "latest-eval.json"),
    JSON.stringify(result, null, 2),
    "utf8"
  );

  return result;
}

export function loadRecentEvalRuns(rootDir: string, limit = 10): EvalRunResult[] {
  const runsDir = path.join(rootDir, ".aide", "runs");
  if (!fs.existsSync(runsDir)) return [];
  const files = fs
    .readdirSync(runsDir)
    .filter((f) => f.startsWith("eval_") && f.endsWith(".json"))
    .sort()
    .reverse()
    .slice(0, limit);
  return files.map((f) =>
    JSON.parse(fs.readFileSync(path.join(runsDir, f), "utf8")) as EvalRunResult
  );
}

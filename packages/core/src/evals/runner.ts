import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  EvalCaseResult,
  EvalDatasetCase,
  EvalRunResult,
  EvalSuite,
  LoadedAideProject,
  AgentGraph,
} from "../types.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";
import { runAgentGraph } from "../harness/run-graph.js";
import type { PluginRegistry } from "../plugins/registry.js";

function loadJsonlDataset(rootDir: string, datasetRelPath: string, suiteId: string): EvalDatasetCase[] {
  const abs = path.resolve(rootDir, datasetRelPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Eval dataset not found: ${abs}`);
  }
  const lines = fs
    .readFileSync(abs, "utf8")
    .split(/\r?\n/)
    .map((l, idx) => ({ text: l.trim(), lineNo: idx + 1 }))
    .filter((l) => l.text.length > 0);
  const seen = new Set<string>();
  return lines.map(({ text, lineNo }) => {
    const parsed = JSON.parse(text) as EvalDatasetCase;
    const id = typeof parsed?.id === "string" ? parsed.id.trim() : "";
    if (!id) {
      throw new Error(
        `Invalid eval dataset "${datasetRelPath}" in suite "${suiteId}" (line ${lineNo}): missing or blank case "id".`
      );
    }
    if (seen.has(id)) {
      throw new Error(
        `Invalid eval dataset "${datasetRelPath}" in suite "${suiteId}" (line ${lineNo}): duplicate case id "${id}".`
      );
    }
    seen.add(id);
    return { ...parsed, id };
  });
}

export interface EvalRunOptions {
  /** Old behaviour: nothing is executed and outputs come from the dataset. Marked as simulated and rejected by deploy gates. */
  simulate?: boolean;
  /** Cases running at the same time. Default 4. */
  concurrency?: number;
  /** Wall-clock limit for one case. Default 30 s. */
  caseTimeoutMs?: number;
}

interface CaseExecution {
  trace: EvalCaseResult["trace"];
  output: Record<string, unknown>;
  latencyMs: number;
  failedNode?: string;
  failureReason?: string;
}

/** Nothing runs here: kept only behind `simulate`, so a demo dataset can be shown without an agent. */
function simulateCase(item: EvalDatasetCase, nodes: AgentGraph["nodes"]): CaseExecution {
  const trace: EvalCaseResult["trace"] = [];
  let output: Record<string, unknown> = {
    ...item.expected,
    tools_called: nodes.filter((n) => n.kind === "tool").map((n) => n.tool ?? n.id),
  };
  let latencyMs = 0;
  let failedNode: string | undefined;
  let failureReason: string | undefined;
  for (let idx = 0; idx < nodes.length; idx++) {
    const node = nodes[idx];
    const stepMs = 45 + ((item.id.charCodeAt(item.id.length - 1) + idx * 17) % 85);
    latencyMs += stepMs;
    if (item.simulatedNodeFailure && item.simulatedNodeFailure.node === node.id) {
      failedNode = node.id;
      failureReason = item.simulatedNodeFailure.reason;
      output = {
        ...(item.simulatedNodeFailure.output ?? { status: "error", error: failureReason }),
        tools_called: trace.map((t) => t.node),
      };
      trace.push({ node: node.id, status: "error", durationMs: stepMs, input: item.input, output });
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
  return { trace, output, latencyMs, failedNode, failureReason };
}

/** Runs the agent for real. `expected` is never read here: the output is the final state of the run. */
async function executeCase(
  project: LoadedAideProject,
  agentId: string,
  nodes: AgentGraph["nodes"],
  item: EvalDatasetCase,
  timeoutMs: number
): Promise<CaseExecution> {
  const started = Date.now();
  const run = await runAgentGraph(project, agentId, item.input ?? {}, timeoutMs);
  const latencyMs = Date.now() - started;
  const trace: EvalCaseResult["trace"] = run.steps.map((s) => ({
    node: s.nodeId,
    status: s.status,
    durationMs: s.durationMs,
    input: s.input,
    output: s.output,
  }));
  const toolOf = new Map(nodes.filter((n) => n.kind === "tool").map((n) => [n.id, n.tool ?? n.id]));
  const state = run.state && typeof run.state === "object" ? (run.state as Record<string, unknown>) : {};
  const output = {
    ...state,
    tools_called: run.steps.filter((s) => s.status === "ok" && toolOf.has(s.nodeId)).map((s) => toolOf.get(s.nodeId)),
  };
  let failedNode: string | undefined;
  let failureReason: string | undefined;
  if (run.status === "failed") {
    failedNode = run.steps.find((s) => s.status === "error")?.nodeId ?? nodes[0]?.id ?? "unknown";
    failureReason = run.error ?? "The agent run failed";
  }
  return { trace, output, latencyMs, failedNode, failureReason };
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/**
 * Runs an eval suite against the agent: each dataset case is executed through the runtime adapter,
 * assertions are checked on what the agent returned, and run artifacts go to `.aide/runs/` (outside git).
 */
export async function runEvalSuite(
  project: LoadedAideProject,
  suiteId?: string,
  registry: PluginRegistry = createDefaultPluginRegistry(),
  options: EvalRunOptions = {}
): Promise<EvalRunResult> {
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
  const dataset = loadJsonlDataset(project.rootDir, suite.dataset, suite.id);
  const runId = `eval_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const simulate = options.simulate === true;

  const executions = simulate
    ? dataset.map((item) => simulateCase(item, nodes))
    : await mapPool(dataset, options.concurrency ?? 4, (item) =>
        executeCase(project, suite.agent, nodes, item, options.caseTimeoutMs ?? 30_000)
      );

  const cases: EvalCaseResult[] = [];
  const failuresByNode: Record<string, number> = {};
  let totalLatencyMs = 0;
  let totalCostUsd = 0;

  const contractMap: Record<string, Record<string, unknown>> = {};
  for (const c of project.contracts) {
    if (c.id && c.schema && typeof c.schema === "object") {
      contractMap[c.id] = c.schema as Record<string, unknown>;
    }
  }

  for (let i = 0; i < dataset.length; i++) {
    const item = dataset[i];
    const { trace, latencyMs: caseLatency } = executions[i];
    const currentOutput = executions[i].output;
    let { failedNode, failureReason } = executions[i];
    const trajectory = trace.map((t) => t.node);
    const toolCalls = trace
      .filter((t) => nodes.some((n) => n.id === t.node && n.kind === "tool"))
      .map((t) => {
        const nodeDef = nodes.find((n) => n.id === t.node);
        return {
          name: nodeDef?.tool ?? t.node,
          args: t.input && typeof t.input === "object" ? (t.input as Record<string, unknown>) : undefined,
        };
      });

    const evalContext: Record<string, unknown> = {
      ...currentOutput,
      _latencyMs: caseLatency,
      _contracts: contractMap,
      _trajectory: trajectory,
      _tool_calls: toolCalls,
    };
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
      // Scope evaluation to the specific node's output when `assertion.node` is set
      let scopedInput = evalContext;
      if (assertion.node) {
        const step = trace.find((t) => t.node === assertion.node);
        if (!step) {
          return {
            id: assertion.id,
            passed: false,
            message: `Assertion "${assertion.id}" scoped to node "${assertion.node}", which did not execute`,
          };
        }
        const nodeOut =
          step.output && typeof step.output === "object" && !Array.isArray(step.output)
            ? (step.output as Record<string, unknown>)
            : { value: step.output };
        scopedInput = {
          ...nodeOut,
          _latencyMs: step.durationMs,
          _contracts: contractMap,
          _trajectory: trajectory,
          _tool_calls: toolCalls,
          tools_called: evalContext.tools_called,
        };
      }
      const res = evaluator(assertion, scopedInput, item.expected);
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

    // Model usage is not measured yet, so a real run reports no cost instead of an invented one.
    const caseCost = simulate ? Number((0.0012 + nodes.length * 0.0004).toFixed(5)) : 0;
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
  const rawPassRate = cases.length > 0 ? passed / cases.length : 0;
  const passRate = cases.length > 0 ? Number(rawPassRate.toFixed(4)) : 0;
  const passThreshold = suite.passThreshold ?? 0.95;

  const result: EvalRunResult = {
    simulated: simulate,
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
    // A suite without cases checked nothing, so it fails even with a threshold of 0.
    // Compare using raw counts so rounding never turns a failing rate into a pass (#329).
    status: cases.length > 0 && rawPassRate >= passThreshold ? "passed" : "failed",
    ...(cases.length === 0 ? { statusReason: `The dataset ${suite.dataset} has no cases. Add at least one case.` } : {}),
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

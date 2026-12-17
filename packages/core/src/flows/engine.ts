import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  FlowNode,
  FlowRunResult,
  FlowSpec,
  FlowStepTrace,
  LoadedAideProject,
} from "../types.js";

function evalCondition(expression: string | undefined, context: Record<string, unknown>): boolean {
  if (!expression) return true;
  // Safe mini-evaluator supporting: "failed > 0", "severity == high", "passRate < 0.95"
  const match = expression.trim().match(/^(\w+)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
  if (!match) return Boolean(context[expression.trim()]);
  const [, key, op, rawVal] = match;
  const left = context[key];
  const rightStr = rawVal.replace(/^["']|["']$/g, "");
  const rightNum = Number(rightStr);
  const right = Number.isNaN(rightNum) ? rightStr : rightNum;

  switch (op) {
    case "==":
      return String(left) === String(right);
    case "!=":
      return String(left) !== String(right);
    case ">":
      return Number(left) > Number(right);
    case ">=":
      return Number(left) >= Number(right);
    case "<":
      return Number(left) < Number(right);
    case "<=":
      return Number(left) <= Number(right);
    default:
      return false;
  }
}

/**
 * Executes an n8n-style automation flow step-by-step with full input/output inspection.
 * Supports triggers, actions, conditionals, loops, agent invocations, human approvals, and error handlers.
 */
export function runFlow(
  project: LoadedAideProject,
  flowId: string,
  initialPayload: Record<string, unknown> = {},
  runtime: {
    execute?: (node: FlowNode, input: Record<string, unknown>) => Record<string, unknown>;
    approve?: (node: FlowNode, input: Record<string, unknown>) => { approved: boolean; approver: string };
    simulate?: boolean;
  } = {}
): FlowRunResult {
  const flow: FlowSpec | undefined = project.flows.find((f) => f.id === flowId);
  if (!flow) {
    throw new Error(`Flow "${flowId}" not found in flows/`);
  }

  const runId = `flow_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const nodeMap = new Map<string, FlowNode>(flow.nodes.map((n) => [n.id, n]));
  const startNode =
    flow.nodes.find((n) => n.type === "trigger") ?? flow.nodes[0];

  const steps: FlowStepTrace[] = [];
  const queue: Array<{ nodeId: string; data: Record<string, unknown> }> = startNode
    ? [{ nodeId: startNode.id, data: { ...initialPayload } }]
    : [];
  const visited = new Set<string>();
  let stepCounter = 0;
  let failed = false;

  while (queue.length > 0 && stepCounter < 50) {
    const current = queue.shift()!;
    if (visited.has(current.nodeId)) continue;
    visited.add(current.nodeId);

    const node = nodeMap.get(current.nodeId);
    if (!node) continue;

    stepCounter++;
    const started = Date.now();
    const input = { ...current.data };
    let output: Record<string, unknown> = { ...input };
    let status: FlowStepTrace["status"] = "ok";
    let errorMsg: string | undefined;
    let branchResult: boolean | undefined;

    try {
      if (node.type === "trigger") {
        output = {
          ...input,
          triggeredBy: flow.trigger.type,
          timestamp: new Date().toISOString(),
        };
      } else if (node.type === "condition") {
        branchResult = evalCondition(node.expression, input);
        output = { ...input, conditionResult: branchResult };
      } else if (node.type === "loop") {
        const items = Array.isArray(input[node.itemsPath ?? "items"])
          ? (input[node.itemsPath ?? "items"] as unknown[])
          : [];
        output = {
          ...input,
          loopCount: items.length,
          processedItems: items,
        };
      } else if (node.type === "action" || node.type === "agent") {
        if (runtime.simulate) {
          output = { ...input, simulatedAction: node.action ?? node.label, result: "simulated" };
        } else if (!runtime.execute && node.type === "action" && node.action === "log") {
          // Persist the log in the run trace without forwarding input to stdout.
          output = { ...input, log: { label: node.label, timestamp: new Date().toISOString() } };
        } else {
          if (!runtime.execute) throw new Error("No action executor configured");
          const result = runtime.execute(node, input);
          if (!result || typeof result.then === "function") throw new Error("Expected synchronous action output");
          output = { ...input, ...result };
        }
      } else if (node.type === "human_approval") {
        const decision = runtime.approve?.(node, input);
        if (decision?.approved !== true || !decision.approver?.trim()) {
          throw new Error("Explicit human approval required");
        }
        output = { ...input, approvalStatus: "approved", approver: decision.approver.trim() };
      } else if (node.type === "error_handler") {
        output = { ...input, handledError: true };
      }
    } catch (err) {
      status = "error";
      errorMsg = (err as Error).message;
      failed = true;
    }

    const durationMs = Math.max(1, Date.now() - started);
    steps.push({
      step: stepCounter,
      nodeId: node.id,
      label: node.label,
      type: node.type,
      status,
      durationMs,
      input,
      output,
      error: errorMsg,
    });

    if (status === "error" && node.type === "human_approval") break;
    const outgoing = flow.edges.filter((e) => e.from === node.id);
    for (const edge of outgoing) {
      if (status === "error") {
        if (edge.onError) queue.push({ nodeId: edge.to, data: output });
        continue;
      }
      if (edge.onError) continue;
      if (node.type === "condition" && edge.condition) {
        const wantTrue = edge.condition.toLowerCase() === "true";
        if (branchResult === wantTrue) {
          queue.push({ nodeId: edge.to, data: output });
        }
      } else {
        queue.push({ nodeId: edge.to, data: output });
      }
    }
  }

  const result: FlowRunResult = {
    runId,
    flowId: flow.id,
    flowName: flow.name,
    timestamp: new Date().toISOString(),
    status: failed || queue.length > 0 ? "failed" : "completed",
    steps,
  };

  const runsDir = path.join(project.rootDir, ".aide", "runs");
  fs.mkdirSync(runsDir, { recursive: true });
  fs.writeFileSync(
    path.join(runsDir, `${runId}.json`),
    JSON.stringify(result, null, 2),
    "utf8"
  );

  return result;
}

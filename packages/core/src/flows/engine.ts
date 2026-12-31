import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ApprovalQueue, type ApprovalRequest } from "../approvals/queue.js";
import { runAgentGraph } from "../harness/run-graph.js";
import type { PluginRegistry } from "../plugins/registry.js";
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

export interface FlowRuntime {
  execute?: (node: FlowNode, input: Record<string, unknown>) => Record<string, unknown>;
  approve?: (node: FlowNode, input: Record<string, unknown>) => { approved: boolean; approver: string };
  simulate?: boolean;
  queueApprovals?: boolean;
  approvalTimeoutMs?: number;
}

export interface RunFlowWithPluginsOptions {
  queueApprovals?: boolean;
  approvalTimeoutMs?: number;
  approve?: FlowRuntime["approve"];
  simulate?: boolean;
}

interface AsyncFlowRuntime extends Omit<FlowRuntime, "execute"> {
  execute?: (node: FlowNode, input: Record<string, unknown>) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

type PendingNode = { nodeId: string; data: Record<string, unknown> };
interface Checkpoint {
  run: FlowRunResult;
  fingerprint: string;
  queue: PendingNode[];
  simulate: boolean;
  approvalTimeoutMs?: number;
}

function fingerprint(value: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Store the digest separately from the resumable file, in the review record.
function reviewDigest(project: LoadedAideProject, flow: FlowSpec, runId: string,
  queue: PendingNode[], steps: FlowStepTrace[], simulate: boolean, timeoutMs?: number): string {
  return fingerprint({
    version: 1, flow, runId, queue, steps, simulate, timeoutMs,
    manifest: project.manifest, policies: project.policies, contracts: project.contracts,
    hooks: project.hooks, graphs: project.graphs,
  });
}

function save(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + "." + crypto.randomUUID();
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { flag: "wx", mode: 0o600 });
  fs.renameSync(temp, file);
}

function validateApprovalTimeout(approvalTimeoutMs?: number): void {
  if (approvalTimeoutMs !== undefined &&
      (!Number.isSafeInteger(approvalTimeoutMs) || approvalTimeoutMs <= 0 ||
       !Number.isFinite(new Date(Date.now() + approvalTimeoutMs).getTime()))) {
    throw new Error("Invalid approval timeout");
  }
}

export function runFlow(
  project: LoadedAideProject,
  flowId: string,
  initialPayload: Record<string, unknown> = {},
  runtime: FlowRuntime = {}
): FlowRunResult {
  validateApprovalTimeout(runtime.approvalTimeoutMs);
  const flow = project.flows.find((f) => f.id === flowId);
  if (!flow) throw new Error(`Flow "${flowId}" not found in flows/`);
  const runId = `flow_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
  return executeFlow(project, flow, runId, initialPayload, runtime);
}

/** Resume only the reviewed checkpoint. A new gate always gets its own decision. */
/** True while a paused flow can still be resumed with this approval. */
export function hasFlowCheckpoint(rootDir: string, approvalId: string): boolean {
  return /^apr_\d+_[a-f0-9]+$/.test(approvalId) &&
    fs.existsSync(path.join(rootDir, ".aide", "flow-checkpoints", approvalId + ".json"));
}

function claimFlowCheckpoint(
  project: LoadedAideProject,
  approvalId: string
): { flow: FlowSpec; checkpoint: Checkpoint; decision: ApprovalRequest; claimed: string } {
  if (typeof approvalId !== "string" || !/^apr_\d+_[a-f0-9]+$/.test(approvalId)) {
    throw new Error("Invalid approval ID");
  }
  const decision = new ApprovalQueue(project.rootDir).getApproval(approvalId);
  if (!decision || decision.status === "pending") throw new Error("Approval missing or pending");
  const file = path.join(project.rootDir, ".aide", "flow-checkpoints", approvalId + ".json");
  if (!fs.existsSync(file)) throw new Error("Checkpoint missing or already resumed");
  const checkpoint: Checkpoint = JSON.parse(fs.readFileSync(file, "utf8"));
  const { run, queue } = checkpoint;
  const flow = project.flows.find(f => f.id === run.flowId);
  if (!flow || fingerprint(flow) !== checkpoint.fingerprint) throw new Error("Flow changed since review");
  if (run.approvalId !== approvalId || run.runId !== decision.runId ||
      !/^flow_\d+_[a-f0-9]+$/.test(run.runId) || decision.agentId !== flow.id ||
      decision.nodeId !== queue[0]?.nodeId || run.status !== "waiting_approval" ||
      !flow.nodes.some(n => n.id === decision.nodeId && n.type === "human_approval")) {
    throw new Error("Approval does not match checkpoint");
  }
  const proposal = decision.proposedOutput as { digest?: string } | null;
  if (proposal?.digest !== reviewDigest(project, flow, run.runId, queue, run.steps,
      checkpoint.simulate, checkpoint.approvalTimeoutMs) ||
      fingerprint(decision.input) !== fingerprint(queue[0].data)) {
    throw new Error("Review context changed or missing. Request a new approval");
  }
  if (decision.expiresAt !== undefined && !(Date.parse(decision.expiresAt) > Date.now())) {
    throw new Error("Approval expired");
  }
  // Atomic claim before side effects. Preserve interrupted claims for manual reconciliation.
  const claimed = file + ".running";
  fs.renameSync(file, claimed);
  return { flow, checkpoint, decision, claimed };
}

export function resumeFlow(
  project: LoadedAideProject,
  approvalId: string,
  execute?: FlowRuntime["execute"]
): FlowRunResult {
  const { flow, checkpoint, decision, claimed } = claimFlowCheckpoint(project, approvalId);
  const result = executeFlow(project, flow, checkpoint.run.runId, {}, {
    simulate: checkpoint.simulate, queueApprovals: true, execute, approvalTimeoutMs: checkpoint.approvalTimeoutMs,
  }, checkpoint, decision);
  fs.unlinkSync(claimed);
  return result;
}

function pauseForApproval(
  project: LoadedAideProject,
  flow: FlowSpec,
  runId: string,
  node: FlowNode,
  pending: PendingNode[],
  steps: FlowStepTrace[],
  runtime: Pick<FlowRuntime, "simulate" | "approvalTimeoutMs">,
  trace: string
): FlowRunResult {
  const digest = reviewDigest(project, flow, runId, pending, steps, !!runtime.simulate, runtime.approvalTimeoutMs);
  const request = new ApprovalQueue(project.rootDir).requestApproval({
    runId, nodeId: node.id, agentId: flow.id, reason: node.label,
    input: pending[0].data, proposedOutput: { flowId: flow.id, simulate: !!runtime.simulate, digest },
    timeoutMs: runtime.approvalTimeoutMs,
  });
  const run: FlowRunResult = {
    runId, flowId: flow.id, flowName: flow.name, timestamp: new Date().toISOString(),
    status: "waiting_approval", approvalId: request.id, steps,
  };
  const state: Checkpoint = {
    run, fingerprint: fingerprint(flow), queue: pending, simulate: !!runtime.simulate,
    approvalTimeoutMs: runtime.approvalTimeoutMs,
  };
  save(path.join(project.rootDir, ".aide", "flow-checkpoints", request.id + ".json"), state);
  save(trace, run);
  return run;
}

function resolveMaxAttempts(node: FlowNode): number {
  const rawRetries = Number((node as unknown as { retries?: number }).retries ?? 0);
  return Number.isInteger(rawRetries) && rawRetries > 0 ? rawRetries + 1 : 1;
}

function enqueueOutgoingEdges(
  flow: FlowSpec,
  node: FlowNode,
  status: FlowStepTrace["status"],
  output: Record<string, unknown>,
  branchResult: boolean | undefined,
  errorMsg: string | undefined,
  queue: PendingNode[]
): void {
  const outgoing = flow.edges.filter((e) => e.from === node.id);
  for (const edge of outgoing) {
    if (status === "error") {
      if (edge.onError) {
        queue.push({
          nodeId: edge.to,
          data: { ...output, lastError: errorMsg, failedNodeId: node.id },
        });
      }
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

function executeFlow(
  project: LoadedAideProject, flow: FlowSpec, runId: string,
  initialPayload: Record<string, unknown>, runtime: FlowRuntime,
  checkpoint?: Checkpoint, decision?: ApprovalRequest
): FlowRunResult {
  const trace = path.join(project.rootDir, ".aide", "runs", runId + ".json");
  const nodeMap = new Map<string, FlowNode>(flow.nodes.map((n) => [n.id, n]));
  const startNode =
    flow.nodes.find((n) => n.type === "trigger") ?? flow.nodes[0];

  const steps: FlowStepTrace[] = checkpoint?.run.steps ?? [];
  const queue: PendingNode[] = checkpoint?.queue ?? (startNode
    ? [{ nodeId: startNode.id, data: { ...initialPayload } }]
    : []);
  const visited = new Set(steps.map(step => step.nodeId));
  let stepCounter = steps.length;
  let failed = steps.some(step => step.status === "error");

  while (queue.length > 0 && stepCounter < 50) {
    const current = queue.shift()!;
    if (visited.has(current.nodeId)) continue;
    visited.add(current.nodeId);

    const node = nodeMap.get(current.nodeId);
    if (!node) continue;

    if (node.type === "human_approval" && runtime.queueApprovals && !decision) {
      return pauseForApproval(project, flow, runId, node, [current, ...queue], steps, runtime, trace);
    }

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
        const loopResults: unknown[] = [];
        if (runtime.execute && !runtime.simulate) {
          for (let idx = 0; idx < items.length; idx++) {
            const iterRes = runtime.execute(node, { ...input, item: items[idx], index: idx });
            if (!iterRes || typeof iterRes.then === "function") {
              throw new Error("Expected synchronous loop executor output");
            }
            loopResults.push(iterRes);
          }
        }
        output = {
          ...input,
          loopCount: items.length,
          processedItems: items,
          ...(loopResults.length > 0 ? { loopResults } : {}),
        };
      } else if (node.type === "action" || node.type === "agent") {
        if (runtime.simulate) {
          output = { ...input, simulatedAction: node.action ?? node.label, result: "simulated" };
        } else if (!runtime.execute && node.type === "action" && node.action === "log") {
          // Persist the log in the run trace without forwarding input to stdout.
          output = { ...input, log: { label: node.label, timestamp: new Date().toISOString() } };
        } else {
          if (!runtime.execute) throw new Error("No action executor configured");
          const maxAttempts = resolveMaxAttempts(node);
          let lastErr: unknown;
          let succeeded = false;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              const result = runtime.execute(node, input);
              if (!result || typeof result.then === "function") throw new Error("Expected synchronous action output");
              output = { ...input, ...result, ...(maxAttempts > 1 ? { attempts: attempt } : {}) };
              succeeded = true;
              break;
            } catch (err) {
              lastErr = err;
            }
          }
          if (!succeeded) throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
        }
      } else if (node.type === "human_approval") {
        const review = decision
          ? { approved: decision.status === "approved", approver: decision.reviewer }
          : runtime.approve?.(node, input);
        if (review?.approved !== true || !review.approver?.trim()) {
          throw new Error(decision ? `Approval ${decision.status}` : "Explicit human approval required");
        }
        output = { ...input, approvalStatus: "approved", approver: review.approver.trim() };
        decision = undefined;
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
    enqueueOutgoingEdges(flow, node, status, output, branchResult, errorMsg, queue);
  }

  const result: FlowRunResult = {
    runId,
    flowId: flow.id,
    flowName: flow.name,
    timestamp: new Date().toISOString(),
    status: failed || queue.length > 0 ? "failed" : "completed",
    steps,
  };

  save(trace, result);
  return result;
}

async function executeFlowAsync(
  project: LoadedAideProject, flow: FlowSpec, runId: string,
  initialPayload: Record<string, unknown>, runtime: AsyncFlowRuntime,
  checkpoint?: Checkpoint, decision?: ApprovalRequest
): Promise<FlowRunResult> {
  const trace = path.join(project.rootDir, ".aide", "runs", runId + ".json");
  const nodeMap = new Map<string, FlowNode>(flow.nodes.map((n) => [n.id, n]));
  const startNode =
    flow.nodes.find((n) => n.type === "trigger") ?? flow.nodes[0];

  const steps: FlowStepTrace[] = checkpoint?.run.steps ?? [];
  const queue: PendingNode[] = checkpoint?.queue ?? (startNode
    ? [{ nodeId: startNode.id, data: { ...initialPayload } }]
    : []);
  const visited = new Set(steps.map(step => step.nodeId));
  let stepCounter = steps.length;
  let failed = steps.some(step => step.status === "error");

  while (queue.length > 0 && stepCounter < 50) {
    const current = queue.shift()!;
    if (visited.has(current.nodeId)) continue;
    visited.add(current.nodeId);

    const node = nodeMap.get(current.nodeId);
    if (!node) continue;

    if (node.type === "human_approval" && runtime.queueApprovals && !decision) {
      return pauseForApproval(project, flow, runId, node, [current, ...queue], steps, runtime, trace);
    }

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
        const loopResults: unknown[] = [];
        if (runtime.execute && !runtime.simulate) {
          for (let idx = 0; idx < items.length; idx++) {
            const iterRes = await runtime.execute(node, { ...input, item: items[idx], index: idx });
            if (!iterRes || typeof iterRes !== "object") {
              throw new Error("Expected loop executor output object");
            }
            loopResults.push(iterRes);
          }
        }
        output = {
          ...input,
          loopCount: items.length,
          processedItems: items,
          ...(loopResults.length > 0 ? { loopResults } : {}),
        };
      } else if (node.type === "action" || node.type === "agent") {
        if (runtime.simulate) {
          output = { ...input, simulatedAction: node.action ?? node.label, result: "simulated" };
        } else if (!runtime.execute && node.type === "action" && node.action === "log") {
          // Persist the log in the run trace without forwarding input to stdout.
          output = { ...input, log: { label: node.label, timestamp: new Date().toISOString() } };
        } else {
          if (!runtime.execute) throw new Error("No action executor configured");
          const maxAttempts = resolveMaxAttempts(node);
          let lastErr: unknown;
          let succeeded = false;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              const result = await runtime.execute(node, input);
              if (!result || typeof result !== "object") throw new Error("Expected action output object");
              output = { ...input, ...result, ...(maxAttempts > 1 ? { attempts: attempt } : {}) };
              succeeded = true;
              break;
            } catch (err) {
              lastErr = err;
            }
          }
          if (!succeeded) throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
        }
      } else if (node.type === "human_approval") {
        const review = decision
          ? { approved: decision.status === "approved", approver: decision.reviewer }
          : runtime.approve?.(node, input);
        if (review?.approved !== true || !review.approver?.trim()) {
          throw new Error(decision ? `Approval ${decision.status}` : "Explicit human approval required");
        }
        output = { ...input, approvalStatus: "approved", approver: review.approver.trim() };
        decision = undefined;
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
    enqueueOutgoingEdges(flow, node, status, output, branchResult, errorMsg, queue);
  }

  const result: FlowRunResult = {
    runId,
    flowId: flow.id,
    flowName: flow.name,
    timestamp: new Date().toISOString(),
    status: failed || queue.length > 0 ? "failed" : "completed",
    steps,
  };

  save(trace, result);
  return result;
}

function createPluginExecutor(
  project: LoadedAideProject,
  flow: FlowSpec,
  registry: PluginRegistry
): NonNullable<AsyncFlowRuntime["execute"]> {
  const agents = project.manifest?.agents ?? [];
  const hookEvent = flow.trigger?.type === "eval_failed" ? "eval.failed" : "git.commit";

  const invokeAction = async (node: FlowNode, input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (node.action) {
      const handler = registry.getHookAction(node.action);
      if (handler) {
        const hookRes = await handler(
          {
            id: node.id,
            on: hookEvent,
            action: {
              type: node.action as never,
              ...(node.config ? { params: node.config } : {}),
            },
          },
          input,
          { project }
        );
        if (!hookRes || hookRes.status === "failed") {
          throw new Error(hookRes?.message || `Action "${node.action}" failed`);
        }
        return {
          actionStatus: hookRes.status,
          actionMessage: hookRes.message,
          ...(hookRes.artifact ? { artifact: hookRes.artifact } : {}),
        };
      }
      if (node.action === "log") {
        return { log: { label: node.label, timestamp: new Date().toISOString() } };
      }
    }
    throw new Error(`No plugin or agent handler registered for node "${node.id}" (${node.action ?? node.type})`);
  };

  return async (node, input) => {
    if (node.type === "agent") {
      const targetAgent = node.action ?? agents[0]?.id;
      if (!targetAgent || !agents.some((a) => a.id === targetAgent)) {
        throw new Error(`No plugin or agent handler registered for node "${node.id}" (${node.action ?? node.type})`);
      }
      const res = await runAgentGraph(project, targetAgent, input, 30_000);
      if (res.status !== "completed") {
        throw new Error(res.error || `Agent "${targetAgent}" failed`);
      }
      return {
        agentId: targetAgent,
        agentStatus: res.status,
        ...(res.state && typeof res.state === "object" && !Array.isArray(res.state)
          ? (res.state as Record<string, unknown>)
          : {}),
      };
    }

    if (node.type === "action") {
      return invokeAction(node, input);
    }

    if (node.type === "loop") {
      if (!node.action) {
        return { item: input.item, index: input.index };
      }
      return invokeAction(node, input);
    }

    throw new Error(`No plugin or agent handler registered for node "${node.id}" (${node.action ?? node.type})`);
  };
}

/**
 * Executes a flow by lazily dispatching reached `agent` nodes to `runAgentGraph` and
 * `action` nodes to the registered `PluginRegistry` hook action handlers during traversal.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function runFlowWithPlugins(
  project: LoadedAideProject,
  flowId: string,
  initialPayload: Record<string, unknown>,
  registry: PluginRegistry,
  options: RunFlowWithPluginsOptions = {}
): Promise<FlowRunResult> {
  validateApprovalTimeout(options.approvalTimeoutMs);
  const flow = project.flows.find((f) => f.id === flowId);
  if (!flow) throw new Error(`Flow "${flowId}" not found in flows/`);
  const runId = `flow_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
  return executeFlowAsync(project, flow, runId, initialPayload, {
    queueApprovals: options.queueApprovals ?? true,
    approvalTimeoutMs: options.approvalTimeoutMs,
    approve: options.approve,
    simulate: options.simulate,
    execute: createPluginExecutor(project, flow, registry),
  });
}

/**
 * Resumes a paused plugin/agent flow from its reviewed approval checkpoint.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function resumeFlowWithPlugins(
  project: LoadedAideProject,
  approvalId: string,
  registry: PluginRegistry
): Promise<FlowRunResult> {
  const { flow, checkpoint, decision, claimed } = claimFlowCheckpoint(project, approvalId);
  const result = await executeFlowAsync(
    project,
    flow,
    checkpoint.run.runId,
    {},
    {
      simulate: checkpoint.simulate,
      queueApprovals: true,
      approvalTimeoutMs: checkpoint.approvalTimeoutMs,
      execute: createPluginExecutor(project, flow, registry),
    },
    checkpoint,
    decision
  );
  fs.unlinkSync(claimed);
  return result;
}

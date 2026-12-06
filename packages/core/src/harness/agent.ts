import fs from "node:fs";
import type { LoadedAideProject, ModelConfig } from "../types.js";
import { chat, type ChatMessage, type ToolSpec } from "../models/client.js";
import { runPolicyChecks } from "../policies/engine.js";
import { runEvalSuite } from "../evals/runner.js";
import { listProjectTree, resolveInProject, type FileNode } from "./files.js";

export interface HarnessStep {
  type: "model" | "tool";
  name: string;
  input: unknown;
  output: string;
  durationMs: number;
  ok: boolean;
}

export interface HarnessResult {
  model: string;
  answer: string;
  steps: HarnessStep[];
  inputTokens: number;
  outputTokens: number;
  stoppedBy: "answer" | "max_steps";
}

const objectSchema = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "object",
  properties,
  required,
});

/** The harness only exposes read-only tools: it can inspect and check a project, not change it. */
export const HARNESS_TOOLS: ToolSpec[] = [
  { name: "list_files", description: "List the files of the project", parameters: objectSchema() },
  {
    name: "read_file",
    description: "Read one project file",
    parameters: objectSchema({ path: { type: "string", description: "Project-relative path" } }, ["path"]),
  },
  { name: "check_policies", description: "Run the guardrail policy checks", parameters: objectSchema() },
  { name: "run_evals", description: "Run the first eval suite (simulated runner)", parameters: objectSchema() },
];

function flatten(nodes: FileNode[]): string[] {
  return nodes.flatMap((n) => (n.type === "dir" ? flatten(n.children ?? []) : [n.path]));
}

function runTool(project: LoadedAideProject, name: string, args: Record<string, unknown>): string {
  switch (name) {
    case "list_files":
      return flatten(listProjectTree(project.rootDir)).join("\n");
    case "read_file": {
      // Small models often send "/evals/x.yaml" meaning the project root.
      const rel = String(args.path ?? "").replace(/^[./\\]*\//, "");
      if (/(^|\/)\.env/.test(rel)) throw new Error("Reading .env files is not allowed");
      return fs.readFileSync(resolveInProject(project.rootDir, rel), "utf8").slice(0, 20_000);
    }
    case "check_policies":
      return JSON.stringify(runPolicyChecks(project));
    case "run_evals": {
      const r = runEvalSuite(project);
      return JSON.stringify({
        simulated: true,
        suite: r.suiteId,
        passed: r.passed,
        total: r.total,
        failuresByNode: r.failuresByNode,
      });
    }
    default:
      throw new Error(`Unknown tool "${name}"`);
  }
}

export function pickModel(project: LoadedAideProject, modelId?: string): ModelConfig {
  const models = project.manifest.models ?? [];
  const model = modelId ? models.find((m) => m.id === modelId) : models[0];
  if (!model) throw new Error(modelId ? `Model "${modelId}" not found in aide.yaml` : "No models configured in aide.yaml");
  return model;
}

/** Tool-calling agent loop over the project, bounded by `maxSteps` model turns. */
export async function runHarness(
  project: LoadedAideProject,
  history: ChatMessage[],
  options: { modelId?: string; maxSteps?: number; useTools?: boolean } = {}
): Promise<HarnessResult> {
  const model = pickModel(project, options.modelId);
  const maxSteps = Math.min(options.maxSteps ?? 6, 20);
  const tools = options.useTools === false ? [] : HARNESS_TOOLS;
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You are the AIDE assistant for the project "${project.manifest.name}". Use the tools to look at the project before answering. Answer in the user's language.\nProject files (use these exact paths):\n${flatten(listProjectTree(project.rootDir)).slice(0, 200).join("\n")}`,
    },
    ...history.filter((m) => m.role === "user" || m.role === "assistant").map((m) => ({ role: m.role, content: String(m.content) })),
  ];
  const result: HarnessResult = {
    model: model.model,
    answer: "",
    steps: [],
    inputTokens: 0,
    outputTokens: 0,
    stoppedBy: "max_steps",
  };

  for (let turn = 0; turn < maxSteps; turn++) {
    const reply = await chat(project, model, messages, tools);
    result.inputTokens += reply.inputTokens;
    result.outputTokens += reply.outputTokens;
    result.steps.push({
      type: "model",
      name: model.model,
      input: { turn: turn + 1 },
      output: reply.content || reply.toolCalls.map((c) => `→ ${c.name}`).join(", "),
      durationMs: reply.latencyMs,
      ok: true,
    });
    if (reply.toolCalls.length === 0) {
      result.answer = reply.content;
      result.stoppedBy = "answer";
      break;
    }
    messages.push({ role: "assistant", content: reply.content, toolCalls: reply.toolCalls });
    for (const call of reply.toolCalls) {
      const started = Date.now();
      let output: string;
      let ok = true;
      try {
        output = runTool(project, call.name, call.arguments);
      } catch (err) {
        output = `Error: ${(err as Error).message}`;
        ok = false;
      }
      result.steps.push({ type: "tool", name: call.name, input: call.arguments, output: output.slice(0, 4000), durationMs: Date.now() - started, ok });
      messages.push({ role: "tool", content: output, toolCallId: call.id });
    }
  }
  return result;
}

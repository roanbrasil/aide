import fs from "node:fs";
import type { LoadedAideProject, ModelConfig } from "../types.js";
import { chat, type ChatMessage, type ToolCall, type ToolSpec } from "../models/client.js";
import { runPolicyChecks } from "../policies/engine.js";
import { runEvalSuite } from "../evals/runner.js";
import { listProjectTree, resolveInProject, type FileNode } from "./files.js";
import { loadProjectRules, resolveContextMentions } from "../context/engine.js";
import { resolveHashContext } from "../context/index.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";
import type { PluginRegistry } from "../plugins/registry.js";
import { executeGatedTool } from "../assistant/lifecycle-tools.js";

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
  { name: "run_evals", description: "Run the first eval suite against the agent", parameters: objectSchema() },
];

function flatten(nodes: FileNode[]): string[] {
  return nodes.flatMap((n) => (n.type === "dir" ? flatten(n.children ?? []) : [n.path]));
}

async function runTool(project: LoadedAideProject, name: string, args: Record<string, unknown>): Promise<string> {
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
      const r = await runEvalSuite(project);
      return JSON.stringify({
        simulated: r.simulated,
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

/**
 * Detects plain-text JSON tool calls emitted by small local models (e.g. Ollama/Qwen/Llama)
 * that lack native function-calling support (#91).
 */
export function extractTextualToolCalls(
  content: string,
  knownTools: Set<string>
): { calls: ToolCall[]; looksLikeRawToolJson: boolean } {
  const trimmed = content.trim();
  if (!trimmed) return { calls: [], looksLikeRawToolJson: false };

  // Strip optional ```json ... ``` fence
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  if (!candidate.startsWith("{") && !candidate.startsWith("[")) {
    return { calls: [], looksLikeRawToolJson: false };
  }

  try {
    const parsed = JSON.parse(candidate);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const calls: ToolCall[] = [];
    let looksLikeRawToolJson = false;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const rawName = obj.name ?? obj.tool ?? (obj.function as Record<string, unknown> | undefined)?.name;
      if (typeof rawName === "string") {
        looksLikeRawToolJson = true;
        if (knownTools.has(rawName)) {
          const rawArgs =
            obj.arguments ??
            obj.args ??
            obj.parameters ??
            (obj.function as Record<string, unknown> | undefined)?.arguments ??
            {};
          const args =
            typeof rawArgs === "string"
              ? (JSON.parse(rawArgs || "{}") as Record<string, unknown>)
              : ((rawArgs as Record<string, unknown>) ?? {});
          calls.push({ id: `text_call_${i}`, name: rawName, arguments: args });
        }
      }
    }
    return { calls, looksLikeRawToolJson };
  } catch {
    return { calls: [], looksLikeRawToolJson: false };
  }
}

/** Tool-calling agent loop over the project, bounded by `maxSteps` model turns. */
export async function runHarness(
  project: LoadedAideProject,
  history: ChatMessage[],
  options: {
    modelId?: string;
    maxSteps?: number;
    useTools?: boolean;
    registry?: PluginRegistry;
    allowedTools?: string[];
    agentId?: string;
  } = {}
): Promise<HarnessResult> {
  const model = pickModel(project, options.modelId);
  const maxSteps = Math.min(options.maxSteps ?? 6, 20);
  const registry = options.registry ?? createDefaultPluginRegistry();
  const registeredTools = registry.listAssistantTools();
  const filteredTools = options.allowedTools
    ? registeredTools.filter((t) => options.allowedTools!.includes(t.name))
    : registeredTools;
  const tools: ToolSpec[] =
    options.useTools === false
      ? []
      : filteredTools.length > 0
      ? filteredTools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }))
      : HARNESS_TOOLS;
  const knownToolNames = new Set(tools.map((t) => t.name));
  const rules = loadProjectRules(project.rootDir);
  const rulesBlock = rules.length
    ? `\nProject behavioral rules:\n${rules.map((r) => `[${r.file}]\n${r.content}`).join("\n\n")}`
    : "";
  const lastUserMsg = [...history].reverse().find((m) => m.role === "user")?.content ?? "";
  const mentions = resolveContextMentions(project, String(lastUserMsg));
  const hashCtx = await resolveHashContext(project, String(lastUserMsg));
  const allCtx = [
    ...mentions.items.map((i) => `--- ${i.mention} (${i.ref}) ---\n${i.content}`),
    ...hashCtx.items.map((i) => `--- ${i.token} (${i.ref}) ---\n${i.content}`),
  ];
  const contextBlock = allCtx.length ? `\nAttached context:\n${allCtx.join("\n\n")}` : "";
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You are the AIDE assistant for the project "${project.manifest.name}". Use the tools to look at the project before answering. Answer in the user's language.\nProject files (use these exact paths):\n${flatten(listProjectTree(project.rootDir)).slice(0, 200).join("\n")}${rulesBlock}${contextBlock}`,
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

    let effectiveCalls = reply.toolCalls;
    let textualFallback = false;
    if (effectiveCalls.length === 0 && tools.length > 0) {
      const parsed = extractTextualToolCalls(reply.content, knownToolNames);
      if (parsed.calls.length > 0) {
        effectiveCalls = parsed.calls;
        textualFallback = true;
      } else if (parsed.looksLikeRawToolJson) {
        result.answer = `Model "${model.model}" emitted a raw JSON tool call instead of a final answer, which indicates limited tool-calling support. Uncheck "Tools" in the assistant or switch to a tool-capable model.`;
        result.stoppedBy = "answer";
        break;
      }
    }

    result.steps.push({
      type: "model",
      name: model.model,
      input: { turn: turn + 1 },
      output: effectiveCalls.length
        ? effectiveCalls.map((c) => `→ ${c.name}`).join(", ")
        : reply.content,
      durationMs: reply.latencyMs,
      ok: true,
    });
    if (effectiveCalls.length === 0) {
      result.answer = reply.content;
      result.stoppedBy = "answer";
      break;
    }
    messages.push({
      role: "assistant",
      content: textualFallback ? "" : reply.content,
      toolCalls: effectiveCalls,
    });
    for (const call of effectiveCalls) {
      const exec = await executeGatedTool(project, call.name, call.arguments, {
        registry,
        agentId: options.agentId,
      });
      result.steps.push({
        type: "tool",
        name: call.name,
        input: call.arguments,
        output: exec.output.slice(0, 4000),
        durationMs: exec.durationMs,
        ok: exec.ok,
      });
      messages.push({ role: "tool", content: exec.output, toolCallId: call.id });
    }
  }
  if (!result.answer && result.stoppedBy === "max_steps") {
    result.answer = `Stopped after ${maxSteps} tool steps without a final answer. Try unchecking "Tools" or using a larger tool-capable model.`;
  }
  return result;
}

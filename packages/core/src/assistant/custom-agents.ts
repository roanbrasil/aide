import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { runHarness, type HarnessResult } from "../harness/agent.js";
import type { PluginRegistry } from "../plugins/registry.js";

export interface AssistantCallConditions {
  when?: string;
  isolatedContext?: boolean;
  maxSteps?: number;
}

export interface CustomAssistantSpec {
  apiVersion: "aide/v1";
  id: string;
  name: string;
  role?: string;
  description?: string;
  model?: string;
  systemPrompt: string;
  allowedTools?: string[];
  mcpServers?: string[];
  callConditions?: AssistantCallConditions;
  file?: string;
}

export interface SquadMemberSpec {
  assistantId: string;
  role: string;
  handlesColumns?: string[];
  handoffTo?: string;
}

export interface AgentSquadSpec {
  apiVersion: "aide/v1";
  id: string;
  name: string;
  description?: string;
  reviewGate?: boolean;
  maxConcurrent?: number;
  members: SquadMemberSpec[];
  file?: string;
}

function readYamlDir(dir: string): Array<{ file: string; raw: Record<string, unknown> }> {
  if (!fs.existsSync(dir)) return [];
  const entries: Array<{ file: string; raw: Record<string, unknown> }> = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".yaml") && !name.endsWith(".yml")) continue;
    const full = path.join(dir, name);
    try {
      const parsed = YAML.parse(fs.readFileSync(full, "utf8")) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        entries.push({ file: full, raw: parsed });
      }
    } catch {
      // Skip malformed YAML
    }
  }
  return entries;
}

/**
 * Loads custom assistants from canonical `agents/assistants/*.yaml` with
 * backward-compatible fallback to legacy `subagents/*.yaml`.
 */
export function loadCustomAssistants(rootDir: string): CustomAssistantSpec[] {
  const byId = new Map<string, CustomAssistantSpec>();

  const dirs = [
    path.join(rootDir, "agents", "assistants"),
    path.join(rootDir, "subagents"),
  ];

  for (const dir of dirs) {
    for (const { file, raw } of readYamlDir(dir)) {
      const id = String(raw.id ?? path.basename(file, path.extname(file)));
      if (byId.has(id)) continue; // Canonical agents/assistants/ takes precedence
      const systemPrompt = String(raw.systemPrompt ?? raw.instructions ?? "");
      if (!systemPrompt) continue;

      byId.set(id, {
        apiVersion: "aide/v1",
        id,
        name: String(raw.name ?? id),
        role: raw.role ? String(raw.role) : undefined,
        description: raw.description ? String(raw.description) : undefined,
        model: raw.model ? String(raw.model) : undefined,
        systemPrompt,
        allowedTools: Array.isArray(raw.allowedTools)
          ? raw.allowedTools.map(String)
          : Array.isArray(raw.tools)
          ? raw.tools.map(String)
          : undefined,
        mcpServers: Array.isArray(raw.mcpServers) ? raw.mcpServers.map(String) : undefined,
        callConditions:
          raw.callConditions && typeof raw.callConditions === "object"
            ? (raw.callConditions as AssistantCallConditions)
            : { isolatedContext: true, maxSteps: 8 },
        file: path.relative(rootDir, file).replace(/\\/g, "/"),
      });
    }
  }

  return Array.from(byId.values());
}

export function getCustomAssistant(rootDir: string, id: string): CustomAssistantSpec | undefined {
  return loadCustomAssistants(rootDir).find((a) => a.id === id);
}

/** Exports a custom assistant as a single portable YAML document. */
export function exportAssistantYaml(rootDir: string, id: string): string {
  const spec = getCustomAssistant(rootDir, id);
  if (!spec) throw new Error(`Custom assistant "${id}" not found`);
  const { file: _omit, ...portable } = spec;
  return YAML.stringify(portable);
}

/** Imports a single-file YAML custom assistant into `agents/assistants/<id>.yaml`. */
export function importAssistantYaml(rootDir: string, yamlText: string): CustomAssistantSpec {
  const parsed = YAML.parse(yamlText) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || !parsed.id || !parsed.systemPrompt) {
    throw new Error("Assistant YAML must define at least `id` and `systemPrompt`");
  }
  const id = String(parsed.id).replace(/[^a-z0-9-]/gi, "-").toLowerCase();
  const normalized: CustomAssistantSpec = {
    apiVersion: "aide/v1",
    id,
    name: String(parsed.name ?? id),
    role: parsed.role ? String(parsed.role) : undefined,
    description: parsed.description ? String(parsed.description) : undefined,
    model: parsed.model ? String(parsed.model) : undefined,
    systemPrompt: String(parsed.systemPrompt),
    allowedTools: Array.isArray(parsed.allowedTools) ? parsed.allowedTools.map(String) : undefined,
    mcpServers: Array.isArray(parsed.mcpServers) ? parsed.mcpServers.map(String) : undefined,
    callConditions:
      parsed.callConditions && typeof parsed.callConditions === "object"
        ? (parsed.callConditions as AssistantCallConditions)
        : { isolatedContext: true, maxSteps: 8 },
  };
  const dir = path.join(rootDir, "agents", "assistants");
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${id}.yaml`);
  fs.writeFileSync(target, YAML.stringify(normalized), "utf8");
  return { ...normalized, file: path.relative(rootDir, target).replace(/\\/g, "/") };
}

/** Detects `@assistant-id` invocation at the start of a user prompt. */
export function parseAssistantInvocation(
  rootDir: string,
  prompt: string
): { assistant?: CustomAssistantSpec; cleanPrompt: string } {
  const match = prompt.trim().match(/^@([a-zA-Z0-9_-]+)\s+([\s\S]+)$/);
  if (!match) return { cleanPrompt: prompt };
  const assistant = getCustomAssistant(rootDir, match[1]);
  if (!assistant) return { cleanPrompt: prompt };
  return { assistant, cleanPrompt: match[2].trim() };
}

/**
 * Delegates a prompt to a custom assistant in an isolated context window,
 * applying its model override, system prompt, allowedTools, and maxSteps.
 */
export async function delegateToAssistant(
  project: LoadedAideProject,
  assistantId: string,
  prompt: string,
  options: { registry?: PluginRegistry; modelOverride?: string } = {}
): Promise<HarnessResult & { assistantId: string; isolatedContext: boolean }> {
  const spec = getCustomAssistant(project.rootDir, assistantId);
  if (!spec) throw new Error(`Custom assistant "${assistantId}" not found`);

  const modelId = options.modelOverride ?? spec.model;
  const maxSteps = spec.callConditions?.maxSteps ?? 8;
  const isolatedContext = spec.callConditions?.isolatedContext !== false;

  const framedPrompt = `[Custom Assistant: ${spec.name} (${spec.id})]\nRole Instructions:\n${spec.systemPrompt}\n\nTask:\n${prompt}`;
  const res = await runHarness(project, [{ role: "user", content: framedPrompt }], {
    modelId,
    maxSteps,
    useTools: (spec.allowedTools?.length ?? 1) > 0,
    allowedTools: spec.allowedTools,
    agentId: spec.id,
    registry: options.registry,
  });

  return {
    ...res,
    assistantId: spec.id,
    isolatedContext,
  };
}

/** Loads Agent Squads from `agents/squads/*.yaml`. */
export function loadAgentSquads(rootDir: string): AgentSquadSpec[] {
  const dir = path.join(rootDir, "agents", "squads");
  const out: AgentSquadSpec[] = [];
  for (const { file, raw } of readYamlDir(dir)) {
    const id = String(raw.id ?? path.basename(file, path.extname(file)));
    const members = Array.isArray(raw.members) ? (raw.members as SquadMemberSpec[]) : [];
    if (members.length === 0) continue;
    out.push({
      apiVersion: "aide/v1",
      id,
      name: String(raw.name ?? id),
      description: raw.description ? String(raw.description) : undefined,
      reviewGate: raw.reviewGate !== false,
      maxConcurrent: typeof raw.maxConcurrent === "number" ? raw.maxConcurrent : 3,
      members,
      file: path.relative(rootDir, file).replace(/\\/g, "/"),
    });
  }
  return out;
}

export function getAgentSquad(rootDir: string, id: string): AgentSquadSpec | undefined {
  return loadAgentSquads(rootDir).find((s) => s.id === id);
}

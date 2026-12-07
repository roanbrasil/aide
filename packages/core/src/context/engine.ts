import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { resolveInProject } from "../harness/files.js";

// --- #159: Git-Versioned Behavioral Rules (rules/*.md) ---

export interface ProjectRule {
  id: string;
  file: string;
  scope: "global" | string; // "global" or "agent:<id>"
  content: string;
}

export function loadProjectRules(rootDir: string, agentId?: string): ProjectRule[] {
  const dir = path.join(path.resolve(rootDir), "rules");
  if (!fs.existsSync(dir)) return [];

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md") || f.endsWith(".txt"))
    .sort();

  const rules: ProjectRule[] = [];
  for (const f of files) {
    const abs = path.join(dir, f);
    const raw = fs.readFileSync(abs, "utf8");
    let scope = "global";
    let body = raw;
    const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (fm) {
      try {
        const meta = YAML.parse(fm[1]) as { scope?: string };
        if (meta?.scope) scope = meta.scope;
        body = fm[2].trim();
      } catch {
        // Keep raw body
      }
    }
    const id = path.basename(f, path.extname(f));
    if (scope === "global" || !agentId || scope === `agent:${agentId}` || scope === agentId) {
      rules.push({ id, file: `rules/${f}`, scope, content: body });
    }
  }
  return rules;
}

// --- #158: Custom Sub-Agents & Shareable Agent Packs (subagents/*.yaml) ---

export interface SubAgentSpec {
  id: string;
  name: string;
  role: string;
  systemPrompt: string;
  allowedTools?: string[];
  rules?: string[];
  model?: string;
  filePath?: string;
}

export function loadSubAgents(rootDir: string): SubAgentSpec[] {
  const dir = path.join(path.resolve(rootDir), "subagents");
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
  return files.map((f) => {
    const abs = path.join(dir, f);
    const parsed = YAML.parse(fs.readFileSync(abs, "utf8")) as SubAgentSpec;
    return { ...parsed, filePath: `subagents/${f}` };
  });
}

// --- #157: @-Mention Context Picker & Resolver ---

export interface ResolvedContextItem {
  mention: string;
  kind: "file" | "eval" | "policy" | "discovery" | "contract" | "rule" | "subagent" | "mcp";
  ref: string;
  content: string;
  estimatedTokens: number;
}

export interface ContextResolutionResult {
  items: ResolvedContextItem[];
  totalEstimatedTokens: number;
  truncated: boolean;
}

export interface ContextCatalogEntry {
  mention: string;
  kind: ResolvedContextItem["kind"];
  label: string;
}

/** Lists available @-mentions for autocomplete in the AI Assistant (#157). */
export function listContextCatalog(project: LoadedAideProject): ContextCatalogEntry[] {
  const entries: ContextCatalogEntry[] = [];
  for (const a of project.manifest.agents) {
    entries.push({ mention: `@${a.entry}`, kind: "file", label: `Agent code: ${a.name}` });
  }
  for (const e of project.evals) {
    entries.push({ mention: `@eval:${e.id}`, kind: "eval", label: `Eval suite: ${e.name}` });
  }
  for (const p of project.policies) {
    entries.push({ mention: `@policy:${p.id}`, kind: "policy", label: `Policy: ${p.name}` });
  }
  for (const c of project.contracts) {
    entries.push({ mention: `@contract:${c.id}`, kind: "contract", label: `Data contract: ${c.name}` });
  }
  if (project.discovery.length > 0) {
    entries.push({ mention: "@discovery", kind: "discovery", label: `Client discovery (${project.discovery[0].systems.length} systems)` });
  }
  for (const t of project.manifest.tools ?? []) {
    entries.push({ mention: `@mcp:${t.id}`, kind: "mcp", label: `Tool/MCP: ${t.id}` });
  }
  for (const r of loadProjectRules(project.rootDir)) {
    entries.push({ mention: `@rule:${r.id}`, kind: "rule", label: `Rule: ${r.id} (${r.scope})` });
  }
  for (const s of loadSubAgents(project.rootDir)) {
    entries.push({ mention: `@subagent:${s.id}`, kind: "subagent", label: `Sub-agent: ${s.name}` });
  }
  return entries;
}

/**
 * Parses @-mentions from a user prompt and safely resolves project artifacts
 * within a configurable character/token budget (#157).
 */
export function resolveContextMentions(
  project: LoadedAideProject,
  prompt: string,
  maxChars = 16_000
): ContextResolutionResult {
  const regex = /@([A-Za-z0-9_./:-]+)/g;
  const seen = new Set<string>();
  const items: ResolvedContextItem[] = [];
  let usedChars = 0;
  let truncated = false;

  const pushItem = (mention: string, kind: ResolvedContextItem["kind"], ref: string, rawContent: string) => {
    const remaining = maxChars - usedChars;
    if (remaining <= 0) {
      truncated = true;
      return;
    }
    const content = rawContent.length > remaining ? `${rawContent.slice(0, remaining)}\n...[truncated]` : rawContent;
    if (rawContent.length > remaining) truncated = true;
    usedChars += content.length;
    items.push({
      mention,
      kind,
      ref,
      content,
      estimatedTokens: Math.ceil(content.length / 4),
    });
  };

  let match: RegExpExecArray | null;
  while ((match = regex.exec(prompt)) !== null) {
    const token = match[1];
    if (seen.has(token)) continue;
    seen.add(token);

    if (token === "discovery" && project.discovery[0]?.filePath) {
      const abs = resolveInProject(project.rootDir, project.discovery[0].filePath);
      pushItem(`@${token}`, "discovery", project.discovery[0].filePath, fs.readFileSync(abs, "utf8"));
      continue;
    }
    if (token.startsWith("eval:")) {
      const id = token.slice(5);
      const suite = project.evals.find((e) => e.id === id);
      if (suite?.filePath) {
        const abs = resolveInProject(project.rootDir, suite.filePath);
        pushItem(`@${token}`, "eval", suite.filePath, fs.readFileSync(abs, "utf8"));
      }
      continue;
    }
    if (token.startsWith("policy:")) {
      const id = token.slice(7);
      const pol = project.policies.find((p) => p.id === id);
      if (pol?.filePath) {
        const abs = resolveInProject(project.rootDir, pol.filePath);
        pushItem(`@${token}`, "policy", pol.filePath, fs.readFileSync(abs, "utf8"));
      }
      continue;
    }
    if (token.startsWith("contract:")) {
      const id = token.slice(9);
      const con = project.contracts.find((c) => c.id === id);
      if (con?.filePath) {
        const abs = resolveInProject(project.rootDir, con.filePath);
        pushItem(`@${token}`, "contract", con.filePath, fs.readFileSync(abs, "utf8"));
      }
      continue;
    }
    if (token.startsWith("rule:")) {
      const id = token.slice(5);
      const rule = loadProjectRules(project.rootDir).find((r) => r.id === id);
      if (rule) pushItem(`@${token}`, "rule", rule.file, rule.content);
      continue;
    }
    if (token.startsWith("subagent:")) {
      const id = token.slice(9);
      const sub = loadSubAgents(project.rootDir).find((s) => s.id === id);
      if (sub) pushItem(`@${token}`, "subagent", sub.filePath ?? id, JSON.stringify(sub, null, 2));
      continue;
    }
    if (token.startsWith("mcp:")) {
      const id = token.slice(4);
      const tool = project.manifest.tools?.find((t) => t.id === id);
      if (tool) pushItem(`@${token}`, "mcp", id, JSON.stringify(tool, null, 2));
      continue;
    }

    // Generic relative file path mention (blocks .env and path traversal)
    if (/(^|\/)\.env/.test(token)) continue;
    try {
      const abs = resolveInProject(project.rootDir, token);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        pushItem(`@${token}`, "file", token, fs.readFileSync(abs, "utf8"));
      }
    } catch {
      // Ignore non-file @mentions like emails or decorators
    }
  }

  return {
    items,
    totalEstimatedTokens: items.reduce((sum, i) => sum + i.estimatedTokens, 0),
    truncated,
  };
}

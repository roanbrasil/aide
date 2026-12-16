import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { LoadedAideProject, ModelConfig } from "../types.js";
import { chat as baseChat, resolveModel, type ChatMessage, type ChatResult } from "../models/client.js";
import { isLocalModel } from "../models/gateway.js";
import { loadProjectRules } from "../context/engine.js";
import {
  computeFileDiff,
  applyAcceptedHunks,
  createCheckpoint,
  rollbackCheckpoint,
  type FileEditProposal,
} from "./builder.js";

export type InlineEditAction =
  | "edit"
  | "explain"
  | "fix_problem"
  | "generate_tests"
  | "write_docstring"
  | "generate_block";

export interface InlineEditSelection {
  filePath: string; // project-relative path
  startLine?: number; // 1-based inclusive
  endLine?: number; // 1-based inclusive
}

export interface InlineEditContextRef {
  kind: "file" | "block" | "trace" | "problem";
  label: string;
  content: string;
}

export interface InlineEditRequest {
  action: InlineEditAction;
  instruction: string;
  selection?: InlineEditSelection;
  /** Additional files for multi-file edits. */
  additionalFiles?: string[];
  contextRefs?: InlineEditContextRef[];
  modelId?: string;
  /** Optional custom invoker for deterministic testing or alternative providers. */
  invoker?: (project: LoadedAideProject, model: ModelConfig, messages: ChatMessage[]) => Promise<ChatResult>;
}

export interface InlineEditDestination {
  isLocal: boolean;
  modelId: string;
  provider: string;
  endpoint: string;
  notice: string;
}

export interface InlineEditChangeSet {
  id: string;
  createdAt: string;
  action: InlineEditAction;
  instruction: string;
  destination: InlineEditDestination;
  modelCapabilityWarning?: string;
  explanation?: string;
  files: FileEditProposal[];
  status: "proposed" | "applied" | "rejected" | "undone";
  checkpointId?: string;
  appliedFiles?: string[];
}

export interface InlineEditApplyDecision {
  filePath: string;
  accepted: boolean;
  acceptedHunkIds?: string[];
}

function getInlineEditsDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "inline-edits");
}

function safeResolveInProject(rootDir: string, relPath: string): string {
  const root = path.resolve(rootDir);
  const abs = path.resolve(root, relPath);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error(`Path escapes project root: ${relPath}`);
  }
  return abs;
}

function saveChangeSet(rootDir: string, cs: InlineEditChangeSet): string {
  const dir = getInlineEditsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${cs.id}.json`);
  fs.writeFileSync(filePath, JSON.stringify(cs, null, 2), "utf8");
  return filePath;
}

export function loadInlineEditChangeSet(rootDir: string, id: string): InlineEditChangeSet {
  const safeId = id.replace(/[^a-zA-Z0-9._-]/g, "");
  const filePath = path.join(getInlineEditsDir(rootDir), `${safeId}.json`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Inline edit change set "${id}" not found.`);
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as InlineEditChangeSet;
}

export function listInlineEditChangeSets(rootDir: string): InlineEditChangeSet[] {
  const dir = getInlineEditsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as InlineEditChangeSet;
      } catch {
        return null;
      }
    })
    .filter((c): c is InlineEditChangeSet => c !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function pickEditModel(project: LoadedAideProject, modelId?: string): ModelConfig {
  const models = project.manifest.models ?? [];
  if (modelId) {
    const found = models.find((m) => m.id === modelId);
    if (!found) throw new Error(`Model "${modelId}" not found in aide.yaml`);
    return found;
  }
  const local = models.find((m) => isLocalModel(m));
  if (local) return local;
  if (models[0]) return models[0];
  return { id: "local-default", provider: "local", model: "qwen2.5-coder:7b", endpoint: "http://127.0.0.1:11434/v1" };
}

function detectSmallModelWarning(model: ModelConfig, totalChars: number, fileCount: number): string | undefined {
  const name = model.model.toLowerCase();
  const smallMatch = name.match(/(\d+(?:\.\d+)?)b\b/);
  const sizeB = smallMatch ? Number(smallMatch[1]) : null;
  if ((sizeB !== null && sizeB <= 3) || (sizeB !== null && sizeB <= 7 && (fileCount > 2 || totalChars > 12_000))) {
    return (
      `Model "${model.model}" may be too small for this ${fileCount}-file edit (${totalChars} chars). ` +
      `Review diffs carefully or switch to a larger model.`
    );
  }
  return undefined;
}

/**
 * Generates a clean Python or TypeScript `@aide.node(...)` block from a plain-English description.
 */
export function generateCanvasBlockSnippet(
  language: "python" | "typescript",
  opts: { id: string; kind?: string; description: string; nextNode?: string }
): string {
  const safeId = opts.id.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase() || "custom_block";
  const kind = opts.kind ?? "tool";
  const nextArg = opts.nextNode ? `, next="${opts.nextNode}"` : "";
  if (language === "typescript") {
    const tsNext = opts.nextNode ? `, next: "${opts.nextNode}"` : "";
    return [
      `// Generated block: ${opts.description}`,
      `export const ${safeId} = aide.node({ id: "${safeId}", kind: "${kind}"${tsNext} }, async (state) => {`,
      `  // TODO: implement — ${opts.description}`,
      `  return { ...state, ${safeId}_done: true };`,
      `});`,
      "",
    ].join("\n");
  }
  return [
    `@aide.node(id="${safeId}", kind="${kind}"${nextArg})`,
    `def ${safeId}(state: dict) -> dict:`,
    `    """${opts.description}"""`,
    `    return {**state, "${safeId}_done": True}`,
    "",
  ].join("\n");
}

function parseProposedFileEdits(
  raw: string,
  fallbackFilePath?: string
): { explanation: string; edits: Array<{ filePath: string; content: string }> } {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try {
    const parsed = JSON.parse(trimmed) as {
      explanation?: string;
      edits?: Array<{ filePath?: string; content?: string }>;
      content?: string;
    };
    if (Array.isArray(parsed.edits)) {
      return {
        explanation: parsed.explanation ?? "",
        edits: parsed.edits
          .filter((e) => typeof e.content === "string" && (e.filePath || fallbackFilePath))
          .map((e) => ({ filePath: e.filePath ?? fallbackFilePath!, content: e.content! })),
      };
    }
    if (typeof parsed.content === "string" && fallbackFilePath) {
      return {
        explanation: parsed.explanation ?? "",
        edits: [{ filePath: fallbackFilePath, content: parsed.content }],
      };
    }
  } catch {
    // Fall back to treating raw code fence as replacement for the single selected file
  }

  if (fallbackFilePath) {
    const codeMatch = raw.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
    const content = codeMatch ? codeMatch[1] : raw;
    return { explanation: "", edits: [{ filePath: fallbackFilePath, content }] };
  }
  return { explanation: raw, edits: [] };
}

/**
 * Proposes an inline AI edit (Ctrl+I / Cmd+K) as a reviewable diff change set.
 * NEVER modifies any file on disk until `applyInlineEditChangeSet` is explicitly called.
 */
export async function proposeInlineEdit(
  project: LoadedAideProject,
  req: InlineEditRequest
): Promise<InlineEditChangeSet> {
  const model = pickEditModel(project, req.modelId);
  const { endpoint } = resolveModel(model);
  const local = isLocalModel(model);

  const destination: InlineEditDestination = {
    isLocal: local,
    modelId: model.id,
    provider: model.provider,
    endpoint,
    notice: local
      ? `Local model (${model.id} @ ${endpoint}) — code stays on this machine.`
      : `Remote model (${model.id} @ ${endpoint}) — selected code will be sent to this endpoint.`,
  };

  const targetPaths = new Set<string>();
  if (req.selection?.filePath) targetPaths.add(req.selection.filePath);
  for (const extra of req.additionalFiles ?? []) targetPaths.add(extra);

  const originals = new Map<string, string>();
  let totalChars = 0;
  for (const rel of targetPaths) {
    const abs = safeResolveInProject(project.rootDir, rel);
    const content = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
    originals.set(rel, content);
    totalChars += content.length;
  }

  const rules = loadProjectRules(project.rootDir, { activeFile: req.selection?.filePath });
  const rulesBlock =
    rules.length > 0
      ? `Project rules:\n${rules.map((r) => `- [${r.id}]: ${r.content}`).join("\n")}\n\n`
      : "";

  const contextBlock =
    (req.contextRefs ?? []).length > 0
      ? `Attached context:\n${(req.contextRefs ?? [])
          .map((c) => `### [${c.kind}] ${c.label}\n${c.content}`)
          .join("\n\n")}\n\n`
      : "";

  const filesBlock = [...originals.entries()]
    .map(([rel, content]) => {
      const selNote =
        req.selection?.filePath === rel && req.selection.startLine
          ? ` (selected lines ${req.selection.startLine}-${req.selection.endLine ?? req.selection.startLine})`
          : "";
      return `=== FILE: ${rel}${selNote} ===\n${content}`;
    })
    .join("\n\n");

  const systemPrompt =
    "You are AIDE Inline Editor. Return ONLY a JSON object with keys `explanation` (string) and `edits` " +
    "(array of `{ filePath, content }` containing the full updated file content for each modified file). " +
    "For `explain` action, return `edits: []` and put the answer in `explanation`.";

  const userPrompt = `${rulesBlock}${contextBlock}Action: ${req.action}\nInstruction: ${req.instruction}\n\n${filesBlock}`;
  const invoker = req.invoker ?? baseChat;
  const res = await invoker(project, model, [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ]);

  const parsed = parseProposedFileEdits(res.content, req.selection?.filePath);
  const files: FileEditProposal[] = [];

  if (req.action !== "explain") {
    for (const edit of parsed.edits) {
      safeResolveInProject(project.rootDir, edit.filePath);
      const before = originals.get(edit.filePath) ?? (() => {
        const abs = safeResolveInProject(project.rootDir, edit.filePath);
        return fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
      })();
      if (before === edit.content) continue;
      files.push(computeFileDiff(edit.filePath, before, edit.content));
    }
  }

  const changeSet: InlineEditChangeSet = {
    id: `iedit_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    createdAt: new Date().toISOString(),
    action: req.action,
    instruction: req.instruction,
    destination,
    modelCapabilityWarning: detectSmallModelWarning(model, totalChars, Math.max(1, targetPaths.size)),
    explanation: parsed.explanation || (req.action === "explain" ? res.content : undefined),
    files,
    status: "proposed",
  };

  saveChangeSet(project.rootDir, changeSet);
  return changeSet;
}

/**
 * Applies ONLY explicitly accepted files/hunks from a proposed change set.
 * Creates a single checkpoint covering all touched files for one-step undo.
 */
export function applyInlineEditChangeSet(
  rootDir: string,
  changeSetId: string,
  decisions: InlineEditApplyDecision[]
): { changeSet: InlineEditChangeSet; appliedFiles: string[]; checkpointId?: string } {
  const cs = loadInlineEditChangeSet(rootDir, changeSetId);
  const decisionByFile = new Map(decisions.map((d) => [d.filePath, d]));

  const acceptedFiles = cs.files.filter((f) => decisionByFile.get(f.filePath)?.accepted === true);
  if (acceptedFiles.length === 0) {
    cs.status = "rejected";
    cs.appliedFiles = [];
    saveChangeSet(rootDir, cs);
    return { changeSet: cs, appliedFiles: [] };
  }

  const checkpoint = createCheckpoint(
    rootDir,
    `Inline edit ${cs.id}: ${cs.instruction.slice(0, 60)}`,
    acceptedFiles.map((f) => f.filePath)
  );

  const appliedFiles: string[] = [];
  for (const fileEdit of acceptedFiles) {
    const decision = decisionByFile.get(fileEdit.filePath)!;
    const abs = safeResolveInProject(rootDir, fileEdit.filePath);
    const updated =
      decision.acceptedHunkIds && decision.acceptedHunkIds.length > 0
        ? applyAcceptedHunks(fileEdit.originalContent, fileEdit.hunks, new Set(decision.acceptedHunkIds))
        : fileEdit.proposedContent;

    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, updated, "utf8");
    appliedFiles.push(fileEdit.filePath);
  }

  cs.status = "applied";
  cs.checkpointId = checkpoint.id;
  cs.appliedFiles = appliedFiles;
  saveChangeSet(rootDir, cs);

  return { changeSet: cs, appliedFiles, checkpointId: checkpoint.id };
}

/**
 * Undoes an entire multi-file inline edit change set in one step via its checkpoint.
 */
export function undoInlineEditChangeSet(
  rootDir: string,
  changeSetId: string
): { changeSet: InlineEditChangeSet; restoredFiles: string[] } {
  const cs = loadInlineEditChangeSet(rootDir, changeSetId);
  if (!cs.checkpointId) {
    throw new Error(`Change set "${changeSetId}" has no checkpoint to undo (status=${cs.status}).`);
  }
  const rollback = rollbackCheckpoint(rootDir, cs.checkpointId);
  cs.status = "undone";
  saveChangeSet(rootDir, cs);
  return { changeSet: cs, restoredFiles: rollback.restoredFiles };
}

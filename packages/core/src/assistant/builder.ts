import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import type { LoadedAideProject } from "../types.js";
import { resolveInProject, listProjectTree, type FileNode } from "../harness/files.js";
import { chat, type ChatMessage } from "../models/client.js";
import { resolveModelForAgent } from "../models/providers.js";
import { evaluateAssistantPolicyGates } from "./lifecycle-tools.js";
import { sanitizeTranscriptText } from "./chat.js";
import { runSecurityScan } from "../security/scanner.js";
import type { PluginRegistry } from "../plugins/registry.js";

export interface DiffHunk {
  id: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[]; // prefixed with " ", "-", "+"
}

export interface FileEditProposal {
  filePath: string;
  action: "create" | "modify" | "delete";
  originalContent: string;
  proposedContent: string;
  hunks: DiffHunk[];
  unifiedDiff: string;
  policyBlocked?: boolean;
  policyReason?: string;
}

export interface BuilderCheckpoint {
  id: string;
  label: string;
  createdAt: string;
  gitHead?: string;
  originalFiles: Record<string, string | null>; // null = file did not exist before checkpoint
}

export interface BuilderPlanStep {
  id: string;
  description: string;
  files?: string[];
  command?: string;
}

export interface BuilderTaskProposal {
  taskId: string;
  goal: string;
  createdAt: string;
  model: string;
  plan: BuilderPlanStep[];
  edits: FileEditProposal[];
  commands: Array<{ command: string; allowed: boolean; requiresApproval: boolean; reason?: string }>;
  applied: boolean;
  checkpointId?: string;
}

export interface CommandPolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason?: string;
}

const DEFAULT_DENY_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|~|\$HOME)(\s|$)/i, reason: "Destructive recursive delete on root/home" },
  { pattern: /\b(curl|wget)\b[^|]*\|\s*(ba)?sh\b/i, reason: "Piping remote script into shell is forbidden" },
  { pattern: /\bsudo\b/i, reason: "Privilege escalation (sudo) is forbidden" },
  { pattern: /\bgit\s+push\b[^\n]*(--force|-f)(\s|$)/i, reason: "Force push is forbidden" },
  { pattern: /\b(mkfs|dd\s+if=|shutdown|reboot)\b/i, reason: "Destructive system command is forbidden" },
  { pattern: /:\(\)\s*\{/, reason: "Fork bomb pattern detected" },
];

const NETWORK_COMMAND_RE = /\b(curl|wget|nc|ncat|ssh|scp|rsync|ftp|telnet)\b/i;

const DEFAULT_ALLOW_PREFIXES = [
  "pytest",
  "python",
  "python3",
  "node",
  "npm test",
  "npm run",
  "npx tsc",
  "cargo test",
  "cargo check",
  "cargo build",
  "aide",
  "git status",
  "git diff",
  "git log",
  "ls",
  "cat",
  "grep",
  "rg",
];

/**
 * Evaluates a terminal command against AIDE's denylist, air-gap network policy,
 * and configurable allowlist.
 */
export function evaluateCommandPolicy(
  project: LoadedAideProject,
  command: string,
  options: { allowlist?: string[]; denylist?: RegExp[] } = {}
): CommandPolicyDecision {
  const trimmed = command.trim();
  if (!trimmed) return { allowed: false, requiresApproval: false, reason: "Empty command" };

  for (const rule of DEFAULT_DENY_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { allowed: false, requiresApproval: false, reason: rule.reason };
    }
  }
  for (const extra of options.denylist ?? []) {
    if (extra.test(trimmed)) {
      return { allowed: false, requiresApproval: false, reason: `Matched custom denylist ${extra}` };
    }
  }
  if (project.manifest.network?.mode === "closed" && NETWORK_COMMAND_RE.test(trimmed)) {
    return {
      allowed: false,
      requiresApproval: false,
      reason: "Network command blocked because project network.mode is closed",
    };
  }

  const allowlist = options.allowlist ?? DEFAULT_ALLOW_PREFIXES;
  const isAllowlisted = allowlist.some(
    (prefix) => trimmed === prefix || trimmed.startsWith(`${prefix} `)
  );
  if (isAllowlisted) {
    return { allowed: true, requiresApproval: false };
  }
  return {
    allowed: true,
    requiresApproval: true,
    reason: `Command "${trimmed}" is not in the default allowlist and requires explicit approval`,
  };
}

/**
 * Executes a Builder terminal command after enforcing command allowlist/denylist
 * and redacting secrets from stdout/stderr.
 */
export function runBuilderCommand(
  project: LoadedAideProject,
  command: string,
  options: { autoAccept?: boolean; timeoutMs?: number; allowlist?: string[]; denylist?: RegExp[] } = {}
): { allowed: boolean; ok: boolean; exitCode: number; stdout: string; stderr: string; reason?: string } {
  const policy = evaluateCommandPolicy(project, command, options);
  if (!policy.allowed) {
    return { allowed: false, ok: false, exitCode: 126, stdout: "", stderr: "", reason: policy.reason };
  }
  if (policy.requiresApproval && !options.autoAccept) {
    return {
      allowed: false,
      ok: false,
      exitCode: 126,
      stdout: "",
      stderr: "",
      reason: policy.reason ?? "Command requires explicit approval",
    };
  }

  const res = spawnSync(command, {
    cwd: project.rootDir,
    shell: true,
    encoding: "utf8",
    timeout: options.timeoutMs ?? 30_000,
  });

  return {
    allowed: true,
    ok: res.status === 0,
    exitCode: res.status ?? 1,
    stdout: sanitizeTranscriptText(res.stdout ?? "", project).slice(0, 20_000),
    stderr: sanitizeTranscriptText(res.stderr ?? "", project).slice(0, 10_000),
  };
}

// ---------------------------------------------------------------- Pure-TS LCS Diff & Hunks

interface DiffOp {
  type: "equal" | "del" | "add";
  line: string;
}

function lcsDiffLines(oldLines: string[], newLines: string[]): DiffOp[] {
  const n = oldLines.length;
  const m = newLines.length;

  // Guard against huge files by falling back to whole-block replace
  if (n * m > 2_000_000) {
    return [
      ...oldLines.map((line) => ({ type: "del" as const, line })),
      ...newLines.map((line) => ({ type: "add" as const, line })),
    ];
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = oldLines[i] === newLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: "equal", line: oldLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", line: oldLines[i] });
      i++;
    } else {
      ops.push({ type: "add", line: newLines[j] });
      j++;
    }
  }
  while (i < n) ops.push({ type: "del", line: oldLines[i++] });
  while (j < m) ops.push({ type: "add", line: newLines[j++] });
  return ops;
}

/**
 * Computes structured per-hunk unified diff between original and proposed content.
 */
export function computeFileDiff(
  filePath: string,
  originalContent: string,
  proposedContent: string,
  contextLines = 2
): FileEditProposal {
  const action: FileEditProposal["action"] =
    originalContent === "" && proposedContent !== ""
      ? "create"
      : proposedContent === "" && originalContent !== ""
      ? "delete"
      : "modify";

  const oldLines = originalContent === "" ? [] : originalContent.split(/\r?\n/);
  const newLines = proposedContent === "" ? [] : proposedContent.split(/\r?\n/);
  const ops = lcsDiffLines(oldLines, newLines);

  // Group non-equal ops into hunks separated by > 2*contextLines equal lines
  const hunks: DiffHunk[] = [];
  let idx = 0;
  let oldLineNo = 1;
  let newLineNo = 1;
  let hunkSeq = 1;

  // Precompute line coordinates for each op
  const coords = ops.map((op) => {
    const c = { oldLine: oldLineNo, newLine: newLineNo };
    if (op.type === "equal") {
      oldLineNo++;
      newLineNo++;
    } else if (op.type === "del") {
      oldLineNo++;
    } else {
      newLineNo++;
    }
    return c;
  });

  while (idx < ops.length) {
    while (idx < ops.length && ops[idx].type === "equal") idx++;
    if (idx >= ops.length) break;

    const start = Math.max(0, idx - contextLines);
    let end = idx;
    while (end < ops.length) {
      if (ops[end].type !== "equal") {
        end++;
        continue;
      }
      // Count consecutive equals
      let eqEnd = end;
      while (eqEnd < ops.length && ops[eqEnd].type === "equal") eqEnd++;
      if (eqEnd < ops.length && eqEnd - end <= contextLines * 2) {
        end = eqEnd;
      } else {
        end = Math.min(eqEnd, end + contextLines);
        break;
      }
    }

    const slice = ops.slice(start, end);
    const oldStart = coords[start].oldLine;
    const newStart = coords[start].newLine;
    let oldCount = 0;
    let newCount = 0;
    const lines: string[] = [];
    for (const op of slice) {
      if (op.type === "equal") {
        oldCount++;
        newCount++;
        lines.push(` ${op.line}`);
      } else if (op.type === "del") {
        oldCount++;
        lines.push(`-${op.line}`);
      } else {
        newCount++;
        lines.push(`+${op.line}`);
      }
    }

    hunks.push({
      id: `${filePath}#h${hunkSeq++}`,
      oldStart,
      oldCount,
      newStart,
      newCount,
      lines,
    });

    idx = end;
  }

  const header = `--- a/${filePath}\n+++ b/${filePath}`;
  const body = hunks
    .map((h) => `@@ -${h.oldStart},${h.oldCount} +${h.newStart},${h.newCount} @@\n${h.lines.join("\n")}`)
    .join("\n");

  return {
    filePath,
    action,
    originalContent,
    proposedContent,
    hunks,
    unifiedDiff: hunks.length ? `${header}\n${body}` : "",
  };
}

/**
 * Reconstructs file content by applying ONLY the hunks whose IDs are in `acceptedHunkIds`.
 * If `acceptedHunkIds` is omitted, all hunks are applied.
 */
export function applyAcceptedHunks(
  originalContent: string,
  hunks: DiffHunk[],
  acceptedHunkIds?: Set<string>
): string {
  const oldLines = originalContent === "" ? [] : originalContent.split(/\r?\n/);
  const result: string[] = [];
  let cursor = 1; // 1-based line index into oldLines

  for (const hunk of hunks) {
    // Copy unchanged lines before this hunk
    while (cursor < hunk.oldStart && cursor <= oldLines.length) {
      result.push(oldLines[cursor - 1]);
      cursor++;
    }

    const accept = !acceptedHunkIds || acceptedHunkIds.has(hunk.id);
    if (accept) {
      for (const line of hunk.lines) {
        const prefix = line[0];
        const text = line.slice(1);
        if (prefix === " ") {
          result.push(text);
          cursor++;
        } else if (prefix === "-") {
          cursor++;
        } else if (prefix === "+") {
          result.push(text);
        }
      }
    } else {
      // Reject hunk: keep original lines covered by this hunk
      const endOld = hunk.oldStart + hunk.oldCount;
      while (cursor < endOld && cursor <= oldLines.length) {
        result.push(oldLines[cursor - 1]);
        cursor++;
      }
    }
  }

  while (cursor <= oldLines.length) {
    result.push(oldLines[cursor - 1]);
    cursor++;
  }

  return result.join("\n");
}

// ---------------------------------------------------------------- Checkpoints & 1-Step Rollback

function getCheckpointsDir(rootDir: string): string {
  return path.join(rootDir, ".aide", "runs", "checkpoints");
}

function getBuilderDir(rootDir: string): string {
  return path.join(rootDir, ".aide", "runs", "builder");
}

export function createCheckpoint(
  rootDir: string,
  label: string,
  filePaths: string[]
): BuilderCheckpoint {
  const id = `cp-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const originalFiles: Record<string, string | null> = {};

  for (const rel of filePaths) {
    const abs = resolveInProject(rootDir, rel);
    originalFiles[rel] = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
  }

  let gitHead: string | undefined;
  const gitRes = spawnSync("git", ["rev-parse", "HEAD"], { cwd: rootDir, encoding: "utf8" });
  if (gitRes.status === 0) gitHead = gitRes.stdout.trim();

  const cp: BuilderCheckpoint = {
    id,
    label,
    createdAt: new Date().toISOString(),
    gitHead,
    originalFiles,
  };

  const dir = getCheckpointsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(cp, null, 2), "utf8");
  return cp;
}

export function listCheckpoints(rootDir: string): BuilderCheckpoint[] {
  const dir = getCheckpointsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as BuilderCheckpoint)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function rollbackCheckpoint(
  rootDir: string,
  checkpointId: string
): { checkpointId: string; restoredFiles: string[]; deletedFiles: string[] } {
  const filePath = path.join(getCheckpointsDir(rootDir), `${checkpointId}.json`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Checkpoint "${checkpointId}" not found`);
  }
  const cp = JSON.parse(fs.readFileSync(filePath, "utf8")) as BuilderCheckpoint;
  const restoredFiles: string[] = [];
  const deletedFiles: string[] = [];

  for (const [rel, original] of Object.entries(cp.originalFiles)) {
    const abs = resolveInProject(rootDir, rel);
    if (original === null) {
      if (fs.existsSync(abs)) {
        fs.unlinkSync(abs);
        deletedFiles.push(rel);
      }
    } else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, original, "utf8");
      restoredFiles.push(rel);
    }
  }

  return { checkpointId, restoredFiles, deletedFiles };
}

// ---------------------------------------------------------------- Builder Task State Machine

function flattenTree(nodes: FileNode[]): string[] {
  return nodes.flatMap((n) => (n.type === "dir" ? flattenTree(n.children ?? []) : [n.path]));
}

export function saveBuilderProposal(rootDir: string, proposal: BuilderTaskProposal): string {
  const dir = getBuilderDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${proposal.taskId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(proposal, null, 2), "utf8");
  return filePath;
}

export function loadBuilderProposal(rootDir: string, taskId: string): BuilderTaskProposal {
  const filePath = path.join(getBuilderDir(rootDir), `${taskId}.json`);
  if (!fs.existsSync(filePath)) throw new Error(`Builder task "${taskId}" not found`);
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as BuilderTaskProposal;
}

/**
 * Plan-first Builder Agent: generates a structured plan, file edit proposals with
 * per-hunk unified diffs, and command policy evaluations.
 * Auto-accept is OFF by default — files are NOT modified until `applyBuilderProposal()`
 * is called (or `autoAccept: true` is explicitly passed).
 */
export async function runBuilderTask(
  project: LoadedAideProject,
  goal: string,
  options: {
    modelId?: string;
    autoAccept?: boolean;
    registry?: PluginRegistry;
  } = {}
): Promise<BuilderTaskProposal> {
  const model = resolveModelForAgent(project, { modelId: options.modelId, role: "chat" });
  const files = flattenTree(listProjectTree(project.rootDir)).slice(0, 150);

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You are the AIDE Builder Agent for "${project.manifest.name}".
Respond ONLY with a valid JSON object matching:
{
  "plan": [{ "id": "step-1", "description": "...", "files": ["..."] }],
  "edits": [{ "path": "relative/path", "content": "full new file content" }],
  "commands": ["optional verification command"]
}
Project files:
${files.join("\n")}`,
    },
    { role: "user", content: goal },
  ];

  const reply = await chat(project, model, messages, []);
  const raw = reply.content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
  let parsed: {
    plan?: BuilderPlanStep[];
    edits?: Array<{ path: string; content: string }>;
    commands?: string[];
  };
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = {
      plan: [{ id: "step-1", description: reply.content.slice(0, 500) }],
      edits: [],
      commands: [],
    };
  }

  const edits: FileEditProposal[] = [];
  for (const e of parsed.edits ?? []) {
    const rel = String(e.path ?? "").replace(/^[./\\]*\//, "");
    if (!rel) continue;
    const gate = await evaluateAssistantPolicyGates(
      project,
      { toolName: "builder_edit", category: "write", args: { path: rel } },
      options.registry
    );
    const abs = resolveInProject(project.rootDir, rel);
    const original = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
    const diff = computeFileDiff(rel, original, String(e.content ?? ""));
    if (!gate.allowed) {
      diff.policyBlocked = true;
      diff.policyReason = gate.reason;
    }
    edits.push(diff);
  }

  const commands = (parsed.commands ?? []).map((cmd) => {
    const policy = evaluateCommandPolicy(project, cmd);
    return { command: cmd, ...policy };
  });

  const proposal: BuilderTaskProposal = {
    taskId: `build-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    goal,
    createdAt: new Date().toISOString(),
    model: model.model,
    plan: parsed.plan ?? [],
    edits,
    commands,
    applied: false,
  };

  saveBuilderProposal(project.rootDir, proposal);

  if (options.autoAccept === true) {
    const applied = applyBuilderProposal(project, proposal.taskId);
    proposal.applied = true;
    proposal.checkpointId = applied.checkpointId;
  }

  return proposal;
}

/**
 * Applies accepted files/hunks from a BuilderTaskProposal after creating a
 * deterministic rollback checkpoint, then runs AIDE's static security scanner.
 */
export function applyBuilderProposal(
  project: LoadedAideProject,
  taskId: string,
  options: {
    acceptFiles?: string[];
    rejectFiles?: string[];
    acceptHunks?: string[];
  } = {}
): {
  taskId: string;
  checkpointId: string;
  appliedFiles: string[];
  skippedFiles: string[];
  securityPassed: boolean;
  securityFindingsCount: number;
} {
  const proposal = loadBuilderProposal(project.rootDir, taskId);
  const acceptFileSet = options.acceptFiles ? new Set(options.acceptFiles) : null;
  const rejectFileSet = new Set(options.rejectFiles ?? []);
  const acceptHunkSet = options.acceptHunks ? new Set(options.acceptHunks) : undefined;

  const candidateEdits = proposal.edits.filter((e) => {
    if (e.policyBlocked) return false;
    if (rejectFileSet.has(e.filePath)) return false;
    if (acceptFileSet && !acceptFileSet.has(e.filePath)) return false;
    return true;
  });

  const cp = createCheckpoint(
    project.rootDir,
    `builder:${proposal.taskId}`,
    candidateEdits.map((e) => e.filePath)
  );

  const appliedFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const edit of proposal.edits) {
    if (!candidateEdits.includes(edit)) {
      skippedFiles.push(edit.filePath);
      continue;
    }
    const abs = resolveInProject(project.rootDir, edit.filePath);
    if (edit.action === "delete" && !acceptHunkSet) {
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } else {
      const nextContent = acceptHunkSet
        ? applyAcceptedHunks(edit.originalContent, edit.hunks, acceptHunkSet)
        : edit.proposedContent;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, nextContent, "utf8");
    }
    appliedFiles.push(edit.filePath);
  }

  proposal.applied = true;
  proposal.checkpointId = cp.id;
  saveBuilderProposal(project.rootDir, proposal);

  const scan = runSecurityScan(project, { failOn: "high" });
  return {
    taskId,
    checkpointId: cp.id,
    appliedFiles,
    skippedFiles,
    securityPassed: scan.passed,
    securityFindingsCount: scan.findings.length,
  };
}

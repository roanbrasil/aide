import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createAgentWorktree, removeAgentWorktree } from "../autopilot/engine.js";

export type ManagedTaskStatus = "queued" | "running" | "waiting_approval" | "done" | "failed" | "discarded";

export interface ManagedTaskArtifacts {
  plan?: string;
  diff?: string;
  touchedFiles: string[];
  testOutput?: string;
  trace?: string;
}

export interface ManagedAgentTask {
  id: string;
  title: string;
  agentId: string;
  model?: string;
  budgetTokens?: number;
  status: ManagedTaskStatus;
  branch?: string;
  worktreePath?: string;
  artifacts: ManagedTaskArtifacts;
  comments: Array<{ ts: string; actor: string; text: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface TaskFileConflict {
  file: string;
  taskIds: string[];
}

function getTasksDir(rootDir: string): string {
  return path.join(rootDir, ".aide", "runs", "agents-manager");
}

function getTaskPath(rootDir: string, taskId: string): string {
  return path.join(getTasksDir(rootDir), `${taskId}.json`);
}

function readTasks(rootDir: string): ManagedAgentTask[] {
  const dir = getTasksDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  const out: ManagedAgentTask[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as ManagedAgentTask);
    } catch {
      // Skip malformed task file
    }
  }
  return out;
}

function saveTask(rootDir: string, task: ManagedAgentTask): void {
  const dir = getTasksDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(getTaskPath(rootDir, task.id), JSON.stringify(task, null, 2), "utf8");
}

export function listManagedAgentTasks(rootDir: string): ManagedAgentTask[] {
  return readTasks(rootDir).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Starts a coding agent task inside an isolated `git worktree` so parallel agents
 * never overwrite each other or the user's working tree (#126).
 */
export async function runManagedAgentTask(
  rootDir: string,
  spec: {
    title: string;
    agentId: string;
    model?: string;
    budgetTokens?: number;
    plan?: string;
    execute: (ctx: { worktreePath: string; branch: string }) => Promise<{ testOutput?: string; trace?: string } | void> | { testOutput?: string; trace?: string } | void;
  }
): Promise<ManagedAgentTask> {
  const now = new Date().toISOString();
  const id = `agt-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
  const { worktreePath, branch } = createAgentWorktree(rootDir, id, spec.agentId);

  const task: ManagedAgentTask = {
    id,
    title: spec.title,
    agentId: spec.agentId,
    model: spec.model,
    budgetTokens: spec.budgetTokens,
    status: "running",
    branch,
    worktreePath: path.relative(rootDir, worktreePath).replace(/\\/g, "/"),
    artifacts: { plan: spec.plan, touchedFiles: [] },
    comments: [],
    createdAt: now,
    updatedAt: now,
  };

  saveTask(rootDir, task);

  try {
    const out = await spec.execute({ worktreePath, branch });
    // Inspect modified/untracked files inside the isolated worktree
    const statusRes = spawnSync("git", ["status", "--porcelain"], { cwd: worktreePath, encoding: "utf8" });
    const touchedFiles = (statusRes.stdout ?? "")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.slice(3).trim());
    const diffRes = spawnSync("git", ["diff"], { cwd: worktreePath, encoding: "utf8" });

    task.artifacts.touchedFiles = touchedFiles;
    task.artifacts.diff = diffRes.stdout ?? "";
    task.artifacts.testOutput = out?.testOutput;
    task.artifacts.trace = out?.trace;
    task.status = "waiting_approval";
    task.updatedAt = new Date().toISOString();
  } catch (err) {
    task.status = "failed";
    task.artifacts.trace = (err as Error).message;
    task.updatedAt = new Date().toISOString();
  }

  saveTask(rootDir, task);
  return task;
}

/**
 * Detects file-level conflicts between active/reviewable parallel agent tasks (#126).
 */
export function detectTaskFileConflicts(rootDir: string): TaskFileConflict[] {
  const active = readTasks(rootDir).filter(
    (t) => t.status === "running" || t.status === "waiting_approval"
  );
  const byFile = new Map<string, string[]>();
  for (const t of active) {
    for (const file of t.artifacts.touchedFiles) {
      const list = byFile.get(file) ?? [];
      list.push(t.id);
      byFile.set(file, list);
    }
  }
  const conflicts: TaskFileConflict[] = [];
  for (const [file, taskIds] of byFile.entries()) {
    if (taskIds.length > 1) conflicts.push({ file, taskIds });
  }
  return conflicts;
}

/**
 * Discards a managed agent task, removing its isolated worktree and branch while
 * leaving the user's main working tree completely untouched (#126).
 */
export function discardManagedAgentTask(rootDir: string, taskId: string, actor = "human"): ManagedAgentTask {
  const tasks = readTasks(rootDir);
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Managed agent task "${taskId}" not found`);

  if (task.worktreePath) {
    removeAgentWorktree(rootDir, path.resolve(rootDir, task.worktreePath));
  }
  if (task.branch) {
    spawnSync("git", ["branch", "-D", task.branch], { cwd: rootDir, encoding: "utf8" });
  }

  const now = new Date().toISOString();
  task.status = "discarded";
  task.updatedAt = now;
  task.comments.push({ ts: now, actor, text: "Discarded isolated worktree and branch" });
  saveTask(rootDir, task);
  return task;
}

export function commentOnManagedTask(rootDir: string, taskId: string, actor: string, text: string): ManagedAgentTask {
  const tasks = readTasks(rootDir);
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Managed agent task "${taskId}" not found`);
  const now = new Date().toISOString();
  task.comments.push({ ts: now, actor, text });
  task.updatedAt = now;
  saveTask(rootDir, task);
  return task;
}

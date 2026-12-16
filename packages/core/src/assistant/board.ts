import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { AidePlugin, AssistantToolAdapter } from "../types.js";

export type BoardColumn = "backlog" | "ready" | "in_progress" | "review" | "blocked" | "done";
export type TaskPriority = "low" | "medium" | "high" | "critical";

export const DEFAULT_BOARD_COLUMNS: BoardColumn[] = [
  "backlog",
  "ready",
  "in_progress",
  "review",
  "blocked",
  "done",
];

export interface BoardHistoryEntry {
  ts: string;
  actor: string;
  action: "created" | "claimed" | "moved" | "comment" | "handoff";
  detail?: string;
}

export interface BoardTask {
  id: string;
  title: string;
  description?: string;
  column: BoardColumn;
  priority?: TaskPriority;
  assignee?: string;
  dependsOn?: string[];
  labels?: string[];
  branch?: string;
  checkpointId?: string;
  requiresHumanReview?: boolean;
  externalRef?: {
    provider: "github" | "gitlab" | "jira";
    externalId: string;
    url: string;
  };
  createdAt: string;
  updatedAt: string;
  history: BoardHistoryEntry[];
}

export interface BoardExternalSource {
  provider: "local" | "github" | "gitlab" | "jira";
  /** e.g. "owner/repo" for GitHub, numeric project ID or URL-encoded path for GitLab, or project key "CLM" for Jira. */
  target?: string;
  /** Optional custom base URL for self-hosted GitLab / GitHub Enterprise / Jira Data Center. */
  baseUrl?: string;
  /** Connected account ID from `.aide/accounts.yaml` (token resolved from encrypted SecretStore). */
  accountId?: string;
  /** Optional label filter when importing issues. */
  labelFilter?: string;
  lastSyncedAt?: string;
}

export interface AgentTaskBoard {
  apiVersion: "aide/v1";
  squadId?: string;
  source?: BoardExternalSource;
  columns: BoardColumn[];
  tasks: BoardTask[];
}

export function getBoardPath(rootDir: string): string {
  return path.join(rootDir, ".aide", "board.yaml");
}

export function loadBoard(rootDir: string): AgentTaskBoard {
  const filePath = getBoardPath(rootDir);
  if (!fs.existsSync(filePath)) {
    return {
      apiVersion: "aide/v1",
      columns: [...DEFAULT_BOARD_COLUMNS],
      tasks: [],
    };
  }
  const parsed = YAML.parse(fs.readFileSync(filePath, "utf8")) as Partial<AgentTaskBoard>;
  return {
    apiVersion: "aide/v1",
    squadId: parsed?.squadId,
    ...(parsed?.source ? { source: parsed.source } : {}),
    columns: Array.isArray(parsed?.columns) ? (parsed.columns as BoardColumn[]) : [...DEFAULT_BOARD_COLUMNS],
    tasks: Array.isArray(parsed?.tasks) ? (parsed.tasks as BoardTask[]) : [],
  };
}

export function saveBoard(rootDir: string, board: AgentTaskBoard): string {
  const filePath = getBoardPath(rootDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, YAML.stringify(board), "utf8");
  return filePath;
}

export function areDependenciesMet(board: AgentTaskBoard, task: BoardTask): { met: boolean; unmet: string[] } {
  const deps = task.dependsOn ?? [];
  if (deps.length === 0) return { met: true, unmet: [] };
  const byId = new Map(board.tasks.map((t) => [t.id, t]));
  const unmet = deps.filter((depId) => byId.get(depId)?.column !== "done");
  return { met: unmet.length === 0, unmet };
}

export function addBoardTask(
  rootDir: string,
  input: {
    id?: string;
    title: string;
    description?: string;
    column?: BoardColumn;
    priority?: TaskPriority;
    assignee?: string;
    dependsOn?: string[];
    labels?: string[];
    requiresHumanReview?: boolean;
    actor?: string;
  }
): BoardTask {
  const board = loadBoard(rootDir);
  const nextNum = board.tasks.length + 1;
  const id = input.id ?? `TASK-${String(nextNum).padStart(3, "0")}`;
  if (board.tasks.some((t) => t.id === id)) {
    throw new Error(`Board task "${id}" already exists`);
  }
  const now = new Date().toISOString();
  const task: BoardTask = {
    id,
    title: input.title,
    description: input.description,
    column: input.column ?? "ready",
    priority: input.priority ?? "medium",
    assignee: input.assignee,
    dependsOn: input.dependsOn,
    labels: input.labels,
    requiresHumanReview: input.requiresHumanReview ?? true,
    createdAt: now,
    updatedAt: now,
    history: [
      {
        ts: now,
        actor: input.actor ?? "human",
        action: "created",
        detail: `Created in ${input.column ?? "ready"}`,
      },
    ],
  };
  board.tasks.push(task);
  saveBoard(rootDir, board);
  return task;
}

/**
 * Race-free atomic claim for multi-agent squads (inspired by AgentBoard `if_column`):
 * - Fails with `conflict: true` if the task is already claimed by another agent,
 *   if its current column does not match `expectedColumn`, or if DAG dependencies are unmet.
 */
export function claimBoardTask(
  rootDir: string,
  taskId: string,
  actor: string,
  options: { expectedColumn?: BoardColumn } = {}
): { ok: boolean; conflict: boolean; reason?: string; task?: BoardTask } {
  const board = loadBoard(rootDir);
  const task = board.tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, conflict: false, reason: `Task "${taskId}" not found` };

  const expected = options.expectedColumn ?? "ready";
  if (task.column !== expected) {
    return {
      ok: false,
      conflict: true,
      reason: `Task "${taskId}" is in "${task.column}", expected "${expected}"`,
      task,
    };
  }
  if (task.assignee && task.assignee !== actor) {
    return {
      ok: false,
      conflict: true,
      reason: `Task "${taskId}" is already claimed by "${task.assignee}"`,
      task,
    };
  }
  const depCheck = areDependenciesMet(board, task);
  if (!depCheck.met) {
    return {
      ok: false,
      conflict: true,
      reason: `Task "${taskId}" has unmet DAG dependencies: ${depCheck.unmet.join(", ")}`,
      task,
    };
  }

  const now = new Date().toISOString();
  task.assignee = actor;
  task.column = "in_progress";
  task.updatedAt = now;
  task.history.push({
    ts: now,
    actor,
    action: "claimed",
    detail: `Claimed from ${expected} -> in_progress`,
  });
  saveBoard(rootDir, board);
  return { ok: true, conflict: false, task };
}

export function moveBoardTask(
  rootDir: string,
  taskId: string,
  toColumn: BoardColumn,
  actor: string,
  options: { detail?: string; handoffTo?: string; branch?: string; checkpointId?: string } = {}
): BoardTask {
  const board = loadBoard(rootDir);
  const task = board.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Task "${taskId}" not found`);

  const from = task.column;
  const now = new Date().toISOString();
  task.column = toColumn;
  task.updatedAt = now;
  if (options.branch) task.branch = options.branch;
  if (options.checkpointId) task.checkpointId = options.checkpointId;
  if (options.handoffTo) task.assignee = options.handoffTo;

  task.history.push({
    ts: now,
    actor,
    action: options.handoffTo ? "handoff" : "moved",
    detail: options.detail ?? `${from} -> ${toColumn}${options.handoffTo ? ` (handoff to ${options.handoffTo})` : ""}`,
  });
  saveBoard(rootDir, board);
  return task;
}

export function commentBoardTask(rootDir: string, taskId: string, actor: string, comment: string): BoardTask {
  const board = loadBoard(rootDir);
  const task = board.tasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`Task "${taskId}" not found`);

  const now = new Date().toISOString();
  task.updatedAt = now;
  task.history.push({ ts: now, actor, action: "comment", detail: comment });
  saveBoard(rootDir, board);
  return task;
}

export function listClaimableTasks(rootDir: string, actor?: string): BoardTask[] {
  const board = loadBoard(rootDir);
  return board.tasks.filter((t) => {
    if (t.column !== "ready") return false;
    if (t.assignee && actor && t.assignee !== actor) return false;
    return areDependenciesMet(board, t).met;
  });
}

// ---------------------------------------------------------------- PluginRegistry Board Tools

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "object",
  properties,
  required,
});

const boardTools: Record<string, AssistantToolAdapter> = {
  board_list: {
    name: "board_list",
    description: "List tasks on the AIDE Kanban board (.aide/board.yaml)",
    category: "read",
    parameters: obj({ column: { type: "string", description: "Optional column filter" } }),
    execute: (project, args) => {
      const board = loadBoard(project.rootDir);
      const tasks = typeof args.column === "string"
        ? board.tasks.filter((t) => t.column === args.column)
        : board.tasks;
      return JSON.stringify({ squadId: board.squadId, count: tasks.length, tasks });
    },
  },
  board_claim: {
    name: "board_claim",
    description: "Atomically claim a ready task from the AIDE Kanban board",
    category: "lifecycle",
    parameters: obj({ taskId: { type: "string" } }, ["taskId"]),
    execute: (project, args, ctx) =>
      JSON.stringify(claimBoardTask(project.rootDir, String(args.taskId), ctx?.agentId ?? "aide-assistant")),
  },
  board_move: {
    name: "board_move",
    description: "Move a task card to another column (e.g. review, blocked, done) with optional handoff",
    category: "lifecycle",
    parameters: obj(
      {
        taskId: { type: "string" },
        column: { type: "string" },
        detail: { type: "string" },
        handoffTo: { type: "string" },
      },
      ["taskId", "column"]
    ),
    execute: (project, args, ctx) =>
      JSON.stringify(
        moveBoardTask(
          project.rootDir,
          String(args.taskId),
          String(args.column) as BoardColumn,
          ctx?.agentId ?? "aide-assistant",
          {
            detail: typeof args.detail === "string" ? args.detail : undefined,
            handoffTo: typeof args.handoffTo === "string" ? args.handoffTo : undefined,
          }
        )
      ),
  },
  board_comment: {
    name: "board_comment",
    description: "Add an attributed progress comment to a Kanban board task",
    category: "lifecycle",
    parameters: obj({ taskId: { type: "string" }, comment: { type: "string" } }, ["taskId", "comment"]),
    execute: (project, args, ctx) =>
      JSON.stringify(
        commentBoardTask(project.rootDir, String(args.taskId), ctx?.agentId ?? "aide-assistant", String(args.comment))
      ),
  },
};

export const boardToolsPlugin: AidePlugin = {
  id: "@aide-ide/plugin-board",
  name: "AIDE Kanban Board & Squad Coordination Tools",
  version: "0.1.0",
  description: "Exposes Git-first Kanban task board tools (list, atomic claim, move/handoff, comment) to agent squads.",
  lifecyclePhase: "operate",
  assistantTools: boardTools,
};

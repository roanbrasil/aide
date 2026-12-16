import type { LoadedAideProject } from "../types.js";
import { assertEndpointAllowed } from "../models/network.js";
import { listConnectedAccounts } from "../connectors/accounts.js";
import { defaultSecretStore } from "../secrets/store.js";
import {
  loadBoard,
  saveBoard,
  type AgentTaskBoard,
  type BoardColumn,
  type BoardExternalSource,
  type BoardTask,
  type TaskPriority,
} from "./board.js";

export interface BoardSyncResult {
  provider: BoardExternalSource["provider"];
  target: string;
  imported: number;
  updated: number;
  totalTasks: number;
  syncedAt: string;
  board: AgentTaskBoard;
}

interface NormalizedExternalIssue {
  externalId: string;
  title: string;
  description?: string;
  state: string;
  statusName?: string;
  labels: string[];
  assignee?: string;
  url: string;
}

/**
 * Configures which external tracker (GitHub, GitLab, Jira) or local-only mode
 * backs the project's Kanban board in `.aide/board.yaml`.
 */
export function configureBoardSource(rootDir: string, source: BoardExternalSource): AgentTaskBoard {
  const board = loadBoard(rootDir);
  board.source = { ...source };
  saveBoard(rootDir, board);
  return board;
}

export function mapExternalStatusToColumn(
  state: string,
  labels: string[] = [],
  statusName?: string
): BoardColumn {
  const s = (statusName || state || "").toLowerCase();
  const lbl = labels.map((l) => l.toLowerCase());

  if (s === "closed" || s === "done" || s === "resolved" || s === "completed" || lbl.includes("done")) {
    return "done";
  }
  if (s.includes("block") || lbl.includes("blocked")) return "blocked";
  if (s.includes("review") || s.includes("qa") || lbl.includes("in-review") || lbl.includes("review")) {
    return "review";
  }
  if (s.includes("progress") || s.includes("doing") || lbl.includes("in-progress") || lbl.includes("wip")) {
    return "in_progress";
  }
  if (s.includes("ready") || s.includes("to do") || s.includes("todo") || lbl.includes("ready")) {
    return "ready";
  }
  return "backlog";
}

function inferPriority(labels: string[]): TaskPriority {
  const lower = labels.map((l) => l.toLowerCase());
  if (lower.some((l) => l === "p0" || l === "critical" || l === "urgent")) return "critical";
  if (lower.some((l) => l === "p1" || l === "high")) return "high";
  if (lower.some((l) => l === "p3" || l === "low")) return "low";
  return "medium";
}

function resolveAccountToken(rootDir: string, accountId?: string, overrideToken?: string): string | undefined {
  if (overrideToken) return overrideToken;
  if (!accountId) return undefined;
  const account = listConnectedAccounts(rootDir).find((a) => a.id === accountId && a.status === "connected");
  if (!account) return undefined;
  return defaultSecretStore.resolveSecret(account.secretKey);
}

async function fetchGitHubIssues(
  project: LoadedAideProject,
  source: BoardExternalSource,
  token?: string
): Promise<NormalizedExternalIssue[]> {
  if (!source.target) throw new Error('GitHub board sync requires target "owner/repo".');
  const base = (source.baseUrl ?? "https://api.github.com").replace(/\/+$/, "");
  const query = new URLSearchParams({ state: "all", per_page: "50" });
  if (source.labelFilter) query.set("labels", source.labelFilter);
  const url = `${base}/repos/${source.target}/issues?${query.toString()}`;
  assertEndpointAllowed(project, url);

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "AIDE-IDE",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { headers, redirect: "error" });
  if (!res.ok) throw new Error(`GitHub API error HTTP ${res.status} from ${url}`);
  const items = (await res.json()) as Array<{
    number: number;
    title: string;
    body?: string;
    state: string;
    html_url: string;
    pull_request?: unknown;
    labels?: Array<{ name?: string } | string>;
    assignee?: { login?: string } | null;
  }>;

  return items
    .filter((i) => !i.pull_request)
    .map((i) => ({
      externalId: String(i.number),
      title: i.title,
      description: i.body ?? undefined,
      state: i.state,
      labels: (i.labels ?? []).map((l) => (typeof l === "string" ? l : l.name ?? "")).filter(Boolean),
      assignee: i.assignee?.login,
      url: i.html_url,
    }));
}

async function fetchGitLabIssues(
  project: LoadedAideProject,
  source: BoardExternalSource,
  token?: string
): Promise<NormalizedExternalIssue[]> {
  if (!source.target) throw new Error('GitLab board sync requires target project ID or "group/project".');
  const base = (source.baseUrl ?? "https://gitlab.com").replace(/\/+$/, "");
  const encoded = encodeURIComponent(source.target);
  const query = new URLSearchParams({ state: "all", per_page: "50" });
  if (source.labelFilter) query.set("labels", source.labelFilter);
  const url = `${base}/api/v4/projects/${encoded}/issues?${query.toString()}`;
  assertEndpointAllowed(project, url);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers["PRIVATE-TOKEN"] = token;

  const res = await fetch(url, { headers, redirect: "error" });
  if (!res.ok) throw new Error(`GitLab API error HTTP ${res.status} from ${url}`);
  const items = (await res.json()) as Array<{
    iid: number;
    title: string;
    description?: string;
    state: string;
    web_url: string;
    labels?: string[];
    assignee?: { username?: string } | null;
  }>;

  return items.map((i) => ({
    externalId: String(i.iid),
    title: i.title,
    description: i.description ?? undefined,
    state: i.state,
    labels: i.labels ?? [],
    assignee: i.assignee?.username,
    url: i.web_url,
  }));
}

async function fetchJiraIssues(
  project: LoadedAideProject,
  source: BoardExternalSource,
  token?: string
): Promise<NormalizedExternalIssue[]> {
  if (!source.target) throw new Error('Jira board sync requires target project key (e.g. "CLM").');
  if (!source.baseUrl) throw new Error("Jira board sync requires baseUrl (e.g. https://company.atlassian.net).");
  const base = source.baseUrl.replace(/\/+$/, "");
  const jql = source.labelFilter
    ? `project = "${source.target}" AND labels = "${source.labelFilter}" ORDER BY updated DESC`
    : `project = "${source.target}" ORDER BY updated DESC`;
  const url = `${base}/rest/api/3/search?${new URLSearchParams({ jql, maxResults: "50" }).toString()}`;
  assertEndpointAllowed(project, url);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = token.includes(":") ? `Basic ${Buffer.from(token).toString("base64")}` : `Bearer ${token}`;

  const res = await fetch(url, { headers, redirect: "error" });
  if (!res.ok) throw new Error(`Jira API error HTTP ${res.status} from ${url}`);
  const payload = (await res.json()) as {
    issues?: Array<{
      key: string;
      fields: {
        summary: string;
        description?: string;
        status?: { name?: string };
        labels?: string[];
        assignee?: { displayName?: string } | null;
      };
    }>;
  };

  return (payload.issues ?? []).map((i) => ({
    externalId: i.key,
    title: i.fields.summary,
    description: typeof i.fields.description === "string" ? i.fields.description : undefined,
    state: i.fields.status?.name ?? "open",
    statusName: i.fields.status?.name,
    labels: i.fields.labels ?? [],
    assignee: i.fields.assignee?.displayName,
    url: `${base}/browse/${i.key}`,
  }));
}

/**
 * Pulls live issues/tickets from the connected external board (GitHub, GitLab, or Jira)
 * into `.aide/board.yaml`, preserving local agent assignments, branches, and checkpoints.
 */
export async function syncBoardFromExternal(
  project: LoadedAideProject,
  opts: { sourceOverride?: BoardExternalSource; token?: string } = {}
): Promise<BoardSyncResult> {
  const board = loadBoard(project.rootDir);
  const source = opts.sourceOverride ?? board.source;
  if (!source || source.provider === "local") {
    throw new Error(
      'No external board source configured. Run `aide board connect <github|gitlab|jira> --target <repo>` first.'
    );
  }

  const token = resolveAccountToken(project.rootDir, source.accountId, opts.token);
  let externalIssues: NormalizedExternalIssue[] = [];
  if (source.provider === "github") {
    externalIssues = await fetchGitHubIssues(project, source, token);
  } else if (source.provider === "gitlab") {
    externalIssues = await fetchGitLabIssues(project, source, token);
  } else if (source.provider === "jira") {
    externalIssues = await fetchJiraIssues(project, source, token);
  }

  const now = new Date().toISOString();
  let imported = 0;
  let updated = 0;

  for (const ext of externalIssues) {
    const prefix = source.provider === "github" ? "GH" : source.provider === "gitlab" ? "GL" : "JIRA";
    const taskId = source.provider === "jira" ? ext.externalId : `${prefix}-${ext.externalId}`;
    const mappedColumn = mapExternalStatusToColumn(ext.state, ext.labels, ext.statusName);

    const existing = board.tasks.find(
      (t) =>
        t.id === taskId ||
        (t.externalRef?.provider === source.provider && t.externalRef?.externalId === ext.externalId)
    );

    if (existing) {
      existing.title = ext.title;
      if (ext.description !== undefined) existing.description = ext.description;
      existing.column = mappedColumn;
      existing.labels = ext.labels;
      if (!existing.assignee && ext.assignee) existing.assignee = ext.assignee;
      existing.externalRef = { provider: source.provider, externalId: ext.externalId, url: ext.url };
      existing.updatedAt = now;
      updated += 1;
    } else {
      const task: BoardTask = {
        id: taskId,
        title: ext.title,
        description: ext.description,
        column: mappedColumn,
        priority: inferPriority(ext.labels),
        assignee: ext.assignee,
        labels: ext.labels,
        externalRef: { provider: source.provider, externalId: ext.externalId, url: ext.url },
        createdAt: now,
        updatedAt: now,
        history: [
          {
            ts: now,
            actor: `sync:${source.provider}`,
            action: "created",
            detail: `Imported from ${source.provider} (${ext.url})`,
          },
        ],
      };
      board.tasks.push(task);
      imported += 1;
    }
  }

  board.source = { ...source, lastSyncedAt: now };
  saveBoard(project.rootDir, board);

  return {
    provider: source.provider,
    target: source.target ?? "",
    imported,
    updated,
    totalTasks: board.tasks.length,
    syncedAt: now,
    board,
  };
}

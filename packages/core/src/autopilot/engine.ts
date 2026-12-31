import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { addBoardTask } from "../assistant/board.js";
import { loadAgentSquads } from "../assistant/custom-agents.js";

export type AutopilotStatus =
  | "planned"
  | "running"
  | "paused"
  | "human_takeover"
  | "review_ready"
  | "completed"
  | "failed";

export interface AutopilotWorktreeRecord {
  agentId: string;
  taskId?: string;
  model?: string;
  branch: string;
  path: string;
  status: "pending" | "running" | "completed" | "failed";
  summary?: string;
}

export interface AutopilotEvent {
  ts: string;
  actor: string;
  event: string;
  detail?: string;
}

export interface AutopilotRun {
  apiVersion: "aide/v1";
  runId: string;
  requirement: string;
  squadId?: string;
  specPath: string;
  status: AutopilotStatus;
  baseBranch: string;
  targetBranch: string;
  neverPushMain: true;
  prUrl?: string;
  worktrees: AutopilotWorktreeRecord[];
  events: AutopilotEvent[];
  createdAt: string;
  updatedAt: string;
}

const PROTECTED_BRANCHES = new Set(["main", "master", "production", "prod"]);

/** Non-negotiable F9 safety invariant: Autopilot NEVER pushes directly to main/master. */
export function assertSafeAutopilotBranch(branch: string): void {
  const clean = branch.trim();
  if (!clean || PROTECTED_BRANCHES.has(clean.toLowerCase())) {
    throw new Error(`Autopilot safety violation: direct push/target on protected branch "${branch}" is forbidden.`);
  }
}

function getAutopilotDir(rootDir: string): string {
  return path.join(rootDir, ".aide", "autopilot");
}

function getWorktreesRoot(rootDir: string, runId: string): string {
  return path.join(rootDir, ".aide", "runs", "worktrees", runId);
}

function detectCurrentBranch(rootDir: string): string {
  const res = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: rootDir, encoding: "utf8" });
  return res.status === 0 && res.stdout.trim() ? res.stdout.trim() : "main";
}

export function saveAutopilotRun(rootDir: string, run: AutopilotRun): string {
  const dir = getAutopilotDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${run.runId}.yaml`);
  fs.writeFileSync(filePath, YAML.stringify(run), "utf8");
  return filePath;
}

export function loadAutopilotRun(rootDir: string, runId: string): AutopilotRun {
  const filePath = path.join(getAutopilotDir(rootDir), `${runId}.yaml`);
  if (!fs.existsSync(filePath)) throw new Error(`Autopilot run "${runId}" not found`);
  return YAML.parse(fs.readFileSync(filePath, "utf8")) as AutopilotRun;
}

export function listAutopilotRuns(rootDir: string): AutopilotRun[] {
  const dir = getAutopilotDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .map((f) => YAML.parse(fs.readFileSync(path.join(dir, f), "utf8")) as AutopilotRun)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Starts an Autopilot run: writes a Git-versioned Markdown spec under `docs/specs/`,
 * seeds Kanban tasks into `.aide/board.yaml`, and creates a non-main target branch plan.
 */
export function startAutopilotRun(
  project: LoadedAideProject,
  requirement: string,
  options: { squadId?: string; baseBranch?: string; seedBoard?: boolean } = {}
): AutopilotRun {
  const now = new Date().toISOString();
  const slug = crypto.randomBytes(3).toString("hex");
  const runId = `auto-${now.replace(/[-:T.Z]/g, "").slice(0, 12)}-${slug}`;
  const baseBranch = options.baseBranch ?? detectCurrentBranch(project.rootDir);
  const targetBranch = `autopilot/${runId}`;
  assertSafeAutopilotBranch(targetBranch);

  const squads = loadAgentSquads(project.rootDir);
  const squad = options.squadId
    ? squads.find((s) => s.id === options.squadId)
    : squads[0];

  // 1. Write Git-versioned specification doc
  const specRel = `docs/specs/${runId}.md`;
  const specAbs = path.join(project.rootDir, specRel);
  fs.mkdirSync(path.dirname(specAbs), { recursive: true });
  const membersList = (squad?.members ?? [{ assistantId: "builder", role: "Implementation" }])
    .map((m) => `- \`@${m.assistantId}\` (${m.role})`)
    .join("\n");
  fs.writeFileSync(
    specAbs,
    `# Autopilot Specification — ${runId}

## Requirement
${requirement}

## Delivery Contract
- Base branch: \`${baseBranch}\`
- Target PR branch: \`${targetBranch}\` (direct push to \`main\` is strictly forbidden)
- Assigned Squad: \`${squad?.id ?? "default"}\`

## Participating Agents
${membersList}

## Verification Gates
- [ ] Policy & guardrail checks (\`aide policy check\`)
- [ ] Security OWASP-LLM scan (\`aide scan\`)
- [ ] Eval regression suite (\`aide eval run\`)
- [ ] Human review & PR approval
`,
    "utf8"
  );

  // 2. Optionally seed Kanban board tasks
  const seededTaskIds: string[] = [];
  if (options.seedBoard !== false) {
    const implTask = addBoardTask(project.rootDir, {
      id: `${runId.toUpperCase()}-IMPL`,
      title: `Implement: ${requirement.slice(0, 80)}`,
      description: `Autopilot run ${runId} — see ${specRel}`,
      column: "ready",
      priority: "high",
      labels: ["autopilot", runId],
      actor: "autopilot",
    });
    seededTaskIds.push(implTask.id);
    const reviewTask = addBoardTask(project.rootDir, {
      id: `${runId.toUpperCase()}-AUDIT`,
      title: `Verify & Security Audit: ${requirement.slice(0, 70)}`,
      description: `Run evals, policy checks, and security scan for ${runId}`,
      column: "ready",
      priority: "high",
      dependsOn: [implTask.id],
      labels: ["autopilot", "security", runId],
      actor: "autopilot",
    });
    seededTaskIds.push(reviewTask.id);
  }

  const run: AutopilotRun = {
    apiVersion: "aide/v1",
    runId,
    requirement,
    squadId: squad?.id,
    specPath: specRel,
    status: "planned",
    baseBranch,
    targetBranch,
    neverPushMain: true,
    worktrees: [],
    events: [
      {
        ts: now,
        actor: "autopilot",
        event: "planned",
        detail: `Created spec ${specRel} and seeded ${seededTaskIds.length} board task(s)`,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  saveAutopilotRun(project.rootDir, run);
  return run;
}

/**
 * Pause / Take-Over / Hand-Back controls for human-in-the-loop Autopilot steering.
 */
export function pauseAutopilotRun(rootDir: string, runId: string, reason = "Paused by user"): AutopilotRun {
  const run = loadAutopilotRun(rootDir, runId);
  const now = new Date().toISOString();
  run.status = "paused";
  run.updatedAt = now;
  run.events.push({ ts: now, actor: "human", event: "paused", detail: reason });
  saveAutopilotRun(rootDir, run);
  return run;
}

export function takeOverAutopilotRun(rootDir: string, runId: string, actor = "human"): AutopilotRun {
  const run = loadAutopilotRun(rootDir, runId);
  const now = new Date().toISOString();
  run.status = "human_takeover";
  run.updatedAt = now;
  run.events.push({ ts: now, actor, event: "takeover", detail: "Human took control of Autopilot workspace" });
  saveAutopilotRun(rootDir, run);
  return run;
}

export function handBackAutopilotRun(rootDir: string, runId: string, notes = "Handed back to Autopilot"): AutopilotRun {
  const run = loadAutopilotRun(rootDir, runId);
  const now = new Date().toISOString();
  run.status = "running";
  run.updatedAt = now;
  run.events.push({ ts: now, actor: "human", event: "handback", detail: notes });
  saveAutopilotRun(rootDir, run);
  return run;
}

/**
 * Creates an isolated `git worktree` on a dedicated non-main branch for a worker agent.
 */
export function createAgentWorktree(
  rootDir: string,
  runId: string,
  agentId: string,
  baseRef = "HEAD"
): { worktreePath: string; branch: string } {
  const safeAgent = agentId.replace(/[^a-zA-Z0-9_-]/g, "-");
  const branch = `autopilot/${runId}/${safeAgent}`;
  assertSafeAutopilotBranch(branch);

  const worktreePath = path.join(getWorktreesRoot(rootDir, runId), safeAgent);
  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });

  const add = spawnSync("git", ["worktree", "add", "-b", branch, worktreePath, baseRef], {
    cwd: rootDir,
    encoding: "utf8",
  });
  if (add.status !== 0) {
    throw new Error(`Failed to create git worktree for "${agentId}": ${add.stderr || add.stdout}`);
  }
  return { worktreePath, branch };
}

export function removeAgentWorktree(rootDir: string, worktreePath: string): void {
  spawnSync("git", ["worktree", "remove", "--force", worktreePath], {
    cwd: rootDir,
    encoding: "utf8",
  });
}

export interface ParallelAgentJob {
  agentId: string;
  taskId?: string;
  model?: string;
  execute: (ctx: { worktreePath: string; branch: string; agentId: string }) => Promise<string> | string;
}

/**
 * Executes multiple agents in parallel inside isolated `git worktree`s,
 * each with its own branch, model, and workspace, then transitions the run to `review_ready`.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function runParallelWorktreeAgents(
  rootDir: string,
  runId: string,
  jobs: ParallelAgentJob[],
  options: { cleanupWorktrees?: boolean } = {}
): Promise<AutopilotRun> {
  const run = loadAutopilotRun(rootDir, runId);
  if (run.status === "paused" || run.status === "human_takeover") {
    throw new Error(`Cannot execute Autopilot run "${runId}" while status is "${run.status}"`);
  }

  run.status = "running";
  run.updatedAt = new Date().toISOString();
  saveAutopilotRun(rootDir, run);

  const records = await Promise.all(
    jobs.map(async (job): Promise<AutopilotWorktreeRecord> => {
      const { worktreePath, branch } = createAgentWorktree(rootDir, runId, job.agentId);
      const record: AutopilotWorktreeRecord = {
        agentId: job.agentId,
        taskId: job.taskId,
        model: job.model,
        branch,
        path: path.relative(rootDir, worktreePath).replace(/\\/g, "/"),
        status: "running",
      };
      try {
        const summary = await job.execute({ worktreePath, branch, agentId: job.agentId });
        record.status = "completed";
        record.summary = summary;
      } catch (err) {
        record.status = "failed";
        record.summary = (err as Error).message;
      } finally {
        if (options.cleanupWorktrees !== false) {
          removeAgentWorktree(rootDir, worktreePath);
        }
      }
      return record;
    })
  );

  const now = new Date().toISOString();
  run.worktrees.push(...records);
  run.status = records.every((r) => r.status === "completed") ? "review_ready" : "failed";
  run.updatedAt = now;
  run.events.push({
    ts: now,
    actor: "autopilot",
    event: run.status,
    detail: `Ran ${records.length} parallel worktree agent(s) on branches [${records.map((r) => r.branch).join(", ")}]`,
  });
  saveAutopilotRun(rootDir, run);
  return run;
}

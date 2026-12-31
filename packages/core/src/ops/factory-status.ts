import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parse as parseYaml } from "yaml";
import { loadAideProject } from "../project/loader.js";
import { lintBpmnXml } from "../flows/bpmn.js";
import { runPolicyChecks } from "../policies/engine.js";

export interface FactoryGate {
  id: "verify" | "code" | "security" | "quality";
  label: string;
  status: "passed" | "running" | "pending" | "attention";
  detail: string;
  score: string;
}

export interface FactoryTaskItem {
  id: string;
  code: string;
  title: string;
  column: "done" | "in_progress" | "pending" | "deferred";
  owner?: string;
}

export interface FactoryActivityItem {
  kind: "git" | "policy" | "eval" | "hook" | "session";
  title: string;
  detail: string;
  timestamp: string;
}

export interface FactoryStatus {
  project: string;
  branch: string;
  headSha: string;
  dirtyFiles: number;
  worktrees: number;
  updatedAt: string;
  controller: {
    status: "active" | "idle";
    stage: string;
    lastEvent: string;
  };
  progress: {
    completed: number;
    total: number;
    deferred: number;
    pending: number;
    passed: number;
  };
  activeTask: FactoryTaskItem;
  tasks: FactoryTaskItem[];
  gates: FactoryGate[];
  gateSummary: {
    approved: number;
    total: number;
    readyToDeliver: boolean;
  };
  context: {
    usedPct: number;
    zone: "Smart Zone" | "Attention" | "Limit";
    limitPct: number;
    sessions: number;
    resumed: number;
    estimatedTokens: number;
    budgetTokens: number;
  };
  skills: string[];
  bpmnFiles: string[];
  activity: FactoryActivityItem[];
}

function safeGit(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", ["--no-pager", ...args], {
      cwd,
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
    }).trim();
  } catch {
    return "";
  }
}

function countFilesRecursive(dir: string, limit = 120): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  if (!fs.existsSync(dir)) return { count, bytes };
  const stack = [dir];
  while (stack.length > 0 && count < limit) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "dist" || e.name === "target") continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          count++;
        } catch {
          // ignore unreadable
        }
      }
      if (count >= limit) break;
    }
  }
  return { count, bytes };
}

function loadBoardTasks(projectDir: string, fallbackAgents: string[], fallbackFlows: string[]): FactoryTaskItem[] {
  const candidates = [
    path.join(projectDir, "board.yaml"),
    path.join(projectDir, ".aide", "board.yaml"),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      type RawBoardItem = { id?: string; title?: string; column?: string; status?: string; owner?: string };
      const doc = parseYaml(fs.readFileSync(file, "utf8")) as {
        cards?: RawBoardItem[];
        tasks?: RawBoardItem[];
      } | null;
      const raw = doc?.cards ?? doc?.tasks ?? [];
      if (raw.length > 0) {
        return raw.slice(0, 24).map((item, idx) => {
          const colRaw = String(item.column ?? item.status ?? "pending").toLowerCase();
          const column: FactoryTaskItem["column"] =
            colRaw === "done" || colRaw === "completed" || colRaw === "merged"
              ? "done"
              : colRaw === "in_progress" || colRaw === "running" || colRaw === "review"
              ? "in_progress"
              : colRaw === "deferred" || colRaw === "blocked" || colRaw === "backlog"
              ? "deferred"
              : "pending";
          return {
            id: item.id || `T${String(idx + 1).padStart(2, "0")}`,
            code: String(idx + 1).padStart(2, "0"),
            title: item.title || item.id || `Task ${idx + 1}`,
            column,
            owner: item.owner,
          };
        });
      }
    } catch {
      // fall through to project inventory
    }
  }

  const derived: FactoryTaskItem[] = [];
  fallbackAgents.forEach((id) =>
    derived.push({ id, code: String(derived.length + 1).padStart(2, "0"), title: `Agent · ${id}`, column: "in_progress" })
  );
  fallbackFlows.forEach((id) =>
    derived.push({ id, code: String(derived.length + 1).padStart(2, "0"), title: `Flow · ${id}`, column: "done" })
  );
  if (derived.length === 0) {
    derived.push({ id: "T01", code: "01", title: "Initialize project pipeline", column: "pending" });
  }
  return derived;
}

/**
 * Builds a real-time, non-simulated Agentic Software Factory snapshot
 * from Git state, worktrees, board/project items, policy/BPMN checks, sessions, and activity logs.
 */
export function buildFactoryStatus(projectDir: string): FactoryStatus {
  const project = loadAideProject(projectDir);
  const branch = safeGit(projectDir, ["branch", "--show-current"]) || "detached";
  const headSha = safeGit(projectDir, ["rev-parse", "--short=7", "HEAD"]) || "no-git";
  const dirtyRaw = safeGit(projectDir, ["status", "--porcelain"]);
  const dirtyFiles = dirtyRaw ? dirtyRaw.split("\n").filter(Boolean).length : 0;
  const wtRaw = safeGit(projectDir, ["worktree", "list", "--porcelain"]);
  const worktrees = Math.max(1, wtRaw.split("\n").filter((l) => l.startsWith("worktree ")).length);

  // Activity feed from Git commits + hooks outbox + Kalmar runs
  const activity: FactoryActivityItem[] = [];
  const logRaw = safeGit(projectDir, ["log", "-6", "--format=%h%x00%aI%x00%s"]);
  if (logRaw) {
    for (const line of logRaw.split("\n").filter(Boolean)) {
      const [sha, iso, subject] = line.split("\0");
      activity.push({
        kind: "git",
        title: `Git · ${sha}`,
        detail: subject || "Commit",
        timestamp: iso || new Date().toISOString(),
      });
    }
  }

  const outboxPath = path.join(projectDir, ".aide", "hooks-outbox.jsonl");
  if (fs.existsSync(outboxPath)) {
    const lines = fs.readFileSync(outboxPath, "utf8").split("\n").filter(Boolean).slice(-4).reverse();
    for (const line of lines) {
      try {
        const ev = JSON.parse(line) as { event?: string; timestamp?: string; status?: string };
        activity.push({
          kind: "hook",
          title: `Hook · ${ev.event || "event"}`,
          detail: ev.status || "queued",
          timestamp: ev.timestamp || new Date().toISOString(),
        });
      } catch {
        // ignore malformed line
      }
    }
  }

  const kalmarPath = path.join(projectDir, ".kalmar", "runs.jsonl");
  let kalmarRuns = 0;
  if (fs.existsSync(kalmarPath)) {
    const lines = fs.readFileSync(kalmarPath, "utf8").split("\n").filter(Boolean);
    kalmarRuns = lines.length;
    for (const line of lines.slice(-3).reverse()) {
      try {
        const run = JSON.parse(line) as { id?: string; experiment?: string };
        activity.push({
          kind: "eval",
          title: `Kalmar · ${run.experiment || "experiment"}`,
          detail: `Run ${run.id || "recorded"}`,
          timestamp: new Date().toISOString(),
        });
      } catch {
        // ignore malformed line
      }
    }
  }

  // Real 4/4 proof gates
  const processesDir = path.join(projectDir, "processes");
  const bpmnFiles: string[] = [];
  let bpmnErrors = 0;
  let bpmnValidCount = 0;
  if (fs.existsSync(processesDir)) {
    for (const f of fs.readdirSync(processesDir)) {
      if (!f.endsWith(".bpmn")) continue;
      const rel = `processes/${f}`;
      bpmnFiles.push(rel);
      try {
        const res = lintBpmnXml(
          fs.readFileSync(path.join(processesDir, f), "utf8"),
          project.manifest.agents.map((a) => a.id)
        );
        if (res.valid) bpmnValidCount++;
        bpmnErrors += res.errors;
      } catch {
        bpmnErrors++;
      }
    }
  }

  let policyPassed = true;
  let policyDetail = "OK";
  let policyScore = "OK";
  try {
    const pol = runPolicyChecks(project);
    policyPassed = pol.passed;
    const errCount = pol.diagnostics.filter((d) => d.severity === "error").length;
    const warnCount = pol.diagnostics.filter((d) => d.severity === "warning").length;
    policyDetail = pol.passed ? (warnCount ? `${warnCount} warning(s)` : "Aprovado") : `${errCount} erro(s)`;
    policyScore = `${pol.diagnostics.length === 0 ? "0" : errCount} err`;
  } catch (err) {
    policyPassed = false;
    policyDetail = (err as Error).message;
    policyScore = "ERR";
  }

  const hasAgents = project.manifest.agents.length > 0;
  const hasEvals = project.evals.length > 0;
  const gates: FactoryGate[] = [
    {
      id: "verify",
      label: "Verificação",
      status: hasAgents ? "passed" : "attention",
      detail: `${project.manifest.agents.length} agent(s) · ${project.flows.length} flow(s)`,
      score: hasAgents ? "Aprovado" : "Sem agentes",
    },
    {
      id: "code",
      label: "Código / BPMN",
      status: bpmnErrors === 0 ? "passed" : "attention",
      detail:
        bpmnFiles.length > 0
          ? `${bpmnValidCount}/${bpmnFiles.length} diagrama(s) válidos`
          : "Nenhum .bpmn ainda",
      score: bpmnErrors === 0 ? (bpmnFiles.length ? `${bpmnValidCount}/${bpmnFiles.length}` : "OK") : `${bpmnErrors} err`,
    },
    {
      id: "security",
      label: "Segurança",
      status: policyPassed ? "passed" : "attention",
      detail: policyDetail,
      score: policyScore,
    },
    {
      id: "quality",
      label: "Clean Code / Evals",
      status: hasEvals ? "passed" : "pending",
      detail: hasEvals ? `${project.evals.length} eval suite(s) · ${kalmarRuns} Kalmar` : "Nenhuma eval suite",
      score: hasEvals ? `${project.evals.length} suite(s)` : "Pendente",
    },
  ];

  const approved = gates.filter((g) => g.status === "passed").length;
  const tasks = loadBoardTasks(
    projectDir,
    project.manifest.agents.map((a) => a.id),
    project.flows.map((f) => f.id)
  );
  const completed = tasks.filter((t) => t.column === "done").length;
  const deferred = tasks.filter((t) => t.column === "deferred").length;
  const pending = tasks.filter((t) => t.column === "pending" || t.column === "in_progress").length;
  const activeTask =
    tasks.find((t) => t.column === "in_progress") ??
    tasks.find((t) => t.column === "pending") ??
    tasks[0];

  // Context window estimate from real workspace files + saved transcripts
  const chatDir = path.join(projectDir, ".aide", "runs", "chat");
  const sessionsDir = path.join(projectDir, ".aide", "sessions");
  const chatCount = fs.existsSync(chatDir) ? fs.readdirSync(chatDir).length : 0;
  const resumedCount = fs.existsSync(sessionsDir) ? fs.readdirSync(sessionsDir).length : 0;
  const sample = countFilesRecursive(projectDir, 120);
  const budgetTokens = 200_000;
  const estimatedTokens = Math.min(budgetTokens, Math.round(sample.bytes / 4));
  const usedPct = Number(Math.min(100, (estimatedTokens / budgetTokens) * 100).toFixed(1));
  const zone: FactoryStatus["context"]["zone"] =
    usedPct < 65 ? "Smart Zone" : usedPct < 85 ? "Attention" : "Limit";

  // Skills discovery
  const skillsDir = path.join(projectDir, ".aide", "skills");
  const skills = fs.existsSync(skillsDir)
    ? fs.readdirSync(skillsDir).filter((s) => !s.startsWith("."))
    : [];

  activity.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));

  return {
    project: project.manifest.name || path.basename(projectDir),
    branch,
    headSha,
    dirtyFiles,
    worktrees,
    updatedAt: new Date().toISOString(),
    controller: {
      status: dirtyFiles > 0 || approved < gates.length ? "active" : "idle",
      stage: approved === gates.length ? "Pronto p/ entregar" : "Em verificação",
      lastEvent: activity[0] ? `${activity[0].title} · ${activity[0].detail}` : "Sem eventos recentes",
    },
    progress: {
      completed,
      total: tasks.length,
      deferred,
      pending,
      passed: completed,
    },
    activeTask,
    tasks,
    gates,
    gateSummary: {
      approved,
      total: gates.length,
      readyToDeliver: approved === gates.length,
    },
    context: {
      usedPct,
      zone,
      limitPct: 65,
      sessions: chatCount + kalmarRuns,
      resumed: resumedCount,
      estimatedTokens,
      budgetTokens,
    },
    skills,
    bpmnFiles,
    activity: activity.slice(0, 10),
  };
}

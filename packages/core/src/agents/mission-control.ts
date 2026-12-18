import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { inspectPortableSlmStatus, runPortableSlmChat } from "../plugins/portable-slm.js";

export type ExternalAgentDriverId = "claude" | "codex" | "gemini" | "aide-slm";

export interface ExternalAgentDriverStatus {
  id: ExternalAgentDriverId;
  name: string;
  binary: string;
  installed: boolean;
  version?: string;
  color: string;
  description: string;
}

export type MissionStatus = "queued" | "running" | "needs_approval" | "completed" | "failed";

export interface MissionRecord {
  id: string;
  driver: ExternalAgentDriverId;
  title: string;
  prompt: string;
  status: MissionStatus;
  createdAt: string;
  finishedAt?: string;
  durationMs?: number;
  commandPreview: string;
  output: string;
  error?: string;
  distilled?: boolean;
}

const DRIVER_DEFS: Array<{
  id: ExternalAgentDriverId;
  name: string;
  binary: string;
  color: string;
  description: string;
}> = [
  {
    id: "aide-slm",
    name: "AIDE-SLM (Local Ollama)",
    binary: "ollama",
    color: "#10b981",
    description: "Zero-egress local Portable SLM (aide-slm:latest / Ollama) running on your CPU or GPU.",
  },
  {
    id: "claude",
    name: "Claude Code CLI",
    binary: "claude",
    color: "#f59e0b",
    description: "Anthropic Claude Code CLI orchestrated visually inside AIDE Mission Control.",
  },
  {
    id: "codex",
    name: "OpenAI Codex CLI",
    binary: "codex",
    color: "#4f8cff",
    description: "OpenAI Codex CLI orchestrated visually with isolated worktrees and diff review.",
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    binary: "gemini",
    color: "#8b5cf6",
    description: "Google Gemini CLI orchestrated visually inside AIDE Mission Control.",
  },
];

function probeCli(bin: string): { installed: boolean; version?: string } {
  const res = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 2500 });
  if (res.error || res.status !== 0) return { installed: false };
  const line = (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0];
  return { installed: true, version: line || "installed" };
}

/**
 * Probes real installed external agent CLIs (`claude`, `codex`, `gemini`) and local `aide-slm` (Ollama).
 */
export async function probeExternalAgentDrivers(): Promise<ExternalAgentDriverStatus[]> {
  const slmStatus = await inspectPortableSlmStatus().catch(() => ({ ready: false, activeModel: null }));
  return DRIVER_DEFS.map((d) => {
    if (d.id === "aide-slm") {
      return {
        ...d,
        installed: slmStatus.ready,
        version: slmStatus.activeModel ?? "not running",
      };
    }
    const p = probeCli(d.binary);
    return { ...d, installed: p.installed, ...(p.version ? { version: p.version } : {}) };
  });
}

/**
 * Builds the non-interactive argv array for an external CLI driver.
 */
export function buildExternalDriverArgv(driver: ExternalAgentDriverId, prompt: string): string[] {
  switch (driver) {
    case "claude":
      return ["claude", "-p", prompt];
    case "codex":
      return ["codex", "exec", prompt];
    case "gemini":
      return ["gemini", "-p", prompt];
    case "aide-slm":
      return ["ollama", "run", "aide-slm:latest", prompt];
  }
}

function getMissionsDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "missions");
}

function saveMission(rootDir: string, rec: MissionRecord): void {
  const dir = getMissionsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${rec.id}.json`), JSON.stringify(rec, null, 2), "utf8");
}

export function listMissions(rootDir: string): MissionRecord[] {
  const dir = getMissionsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as MissionRecord)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Runs a real mission using either local `aide-slm` (Ollama HTTP) or an installed external CLI (`claude`, `codex`, `gemini`).
 * Persists the mission record under `.aide/runs/missions/<id>.json`.
 */
export async function runAgentMission(
  rootDir: string,
  input: {
    driver: ExternalAgentDriverId;
    title?: string;
    prompt: string;
    timeoutMs?: number;
    ollamaBaseUrl?: string;
  }
): Promise<MissionRecord> {
  const id = `msn_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const argv = buildExternalDriverArgv(input.driver, input.prompt);
  const started = Date.now();
  const record: MissionRecord = {
    id,
    driver: input.driver,
    title: input.title?.trim() || input.prompt.slice(0, 64),
    prompt: input.prompt,
    status: "running",
    createdAt: new Date().toISOString(),
    commandPreview: argv.slice(0, 3).join(" "),
    output: "",
  };
  saveMission(rootDir, record);

  try {
    if (input.driver === "aide-slm") {
      const chat = await runPortableSlmChat(input.prompt, {
        ollamaBaseUrl: input.ollamaBaseUrl,
        timeoutMs: input.timeoutMs ?? 25_000,
      });
      record.output = chat.content;
      record.status = "completed";
    } else {
      const out = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
        const child = spawn(argv[0], argv.slice(1), {
          cwd: path.resolve(rootDir),
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        const timer = setTimeout(() => {
          child.kill("SIGTERM");
          reject(new Error(`Mission timed out after ${input.timeoutMs ?? 60_000}ms`));
        }, input.timeoutMs ?? 60_000);
        child.stdout.on("data", (d) => (stdout += String(d)));
        child.stderr.on("data", (d) => (stderr += String(d)));
        child.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code, stdout, stderr });
        });
      });
      record.output = (out.stdout || out.stderr).trim();
      if (out.code === 0) record.status = "completed";
      else {
        record.status = "failed";
        record.error = out.stderr.trim() || `Exited with code ${out.code}`;
      }
    }
  } catch (err) {
    record.status = "failed";
    record.error = err instanceof Error ? err.message : String(err);
  }

  record.durationMs = Date.now() - started;
  record.finishedAt = new Date().toISOString();
  saveMission(rootDir, record);
  return record;
}

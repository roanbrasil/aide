import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LoadedAideProject } from "../types.js";
import { resolveInProject } from "./files.js";
import { pythonFor } from "../toolchain/index.js";

const PY_RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../runtime/aide_runner.py");
const TS_RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../runtime/aide_runner.mjs");

export interface GraphRunResult {
  agentId: string;
  runtime?: "python" | "typescript";
  status: "completed" | "failed";
  steps: Array<{ nodeId: string; status: "ok" | "error"; input: unknown; output: unknown; error?: string; durationMs: number }>;
  state: unknown;
  error?: string;
  logs: string;
}

/** Runs the Python or TypeScript handlers of an agent graph with the given initial state (#80). */
export function runAgentGraph(
  project: LoadedAideProject,
  agentId?: string,
  input: Record<string, unknown> = {},
  timeoutMs = 30_000
): Promise<GraphRunResult> {
  const agent = agentId ? project.manifest.agents.find((a) => a.id === agentId) : project.manifest.agents[0];
  if (!agent) throw new Error(`Agent "${agentId}" not found in aide.yaml`);
  const entry = resolveInProject(project.rootDir, agent.entry);
  const isTs = agent.runtime === "typescript";
  const bin = isTs ? process.execPath : pythonFor(project.rootDir);
  const runner = isTs ? TS_RUNNER : PY_RUNNER;

  return new Promise((resolve) => {
    const child = spawn(bin, [runner, entry], {
      cwd: project.rootDir,
      timeout: timeoutMs,
      env: {
        ...process.env,
        AIDE_NETWORK_MODE: project.manifest.network?.mode ?? "closed",
      },
    });
    let stdout = "";
    let stderr = "";
    const fail = (error: string) =>
      resolve({ agentId: agent.id, runtime: agent.runtime, status: "failed", steps: [], state: input, error, logs: stderr });
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-20_000)));
    child.on("error", (err) => fail(`Could not start ${bin}: ${err.message}`));
    child.on("close", (code, signal) => {
      try {
        const out = JSON.parse(stdout);
        resolve({
          agentId: agent.id,
          runtime: agent.runtime,
          status: out.error ? "failed" : "completed",
          steps: out.steps,
          state: out.state,
          error: out.error ?? undefined,
          logs: stderr,
        });
      } catch {
        fail(signal ? `Agent timed out after ${timeoutMs}ms` : `Runner exited with code ${code}`);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(input));
  });
}

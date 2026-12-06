import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LoadedAideProject } from "../types.js";
import { resolveInProject } from "./files.js";
import { pythonFor } from "../toolchain/index.js";

const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../runtime/aide_runner.py");

export interface GraphRunResult {
  agentId: string;
  status: "completed" | "failed";
  steps: Array<{ nodeId: string; status: "ok" | "error"; input: unknown; output: unknown; error?: string; durationMs: number }>;
  state: unknown;
  error?: string;
  logs: string;
}

/** Runs the Python handlers of an agent graph with the given initial state. */
export function runAgentGraph(
  project: LoadedAideProject,
  agentId?: string,
  input: Record<string, unknown> = {},
  timeoutMs = 30_000
): Promise<GraphRunResult> {
  const agent = agentId ? project.manifest.agents.find((a) => a.id === agentId) : project.manifest.agents[0];
  if (!agent) throw new Error(`Agent "${agentId}" not found in aide.yaml`);
  if (agent.runtime !== "python") throw new Error("Running agents is only supported for Python so far");
  const entry = resolveInProject(project.rootDir, agent.entry);
  const python = pythonFor(project.rootDir);

  return new Promise((resolve) => {
    const child = spawn(python, [RUNNER, entry], { cwd: project.rootDir, timeout: timeoutMs });
    let stdout = "";
    let stderr = "";
    const fail = (error: string) =>
      resolve({ agentId: agent.id, status: "failed", steps: [], state: input, error, logs: stderr });
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-20_000)));
    child.on("error", (err) => fail(`Could not start ${python}: ${err.message}`));
    child.on("close", (code, signal) => {
      try {
        const out = JSON.parse(stdout);
        resolve({
          agentId: agent.id,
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

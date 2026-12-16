import { spawnSync } from "node:child_process";
import { inspectLocalHardware, probeLocalRuntimes } from "../models/manager.js";

export interface PreflightCheckItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface PreflightReport {
  checkedAt: string;
  readyScorePct: number;
  checks: PreflightCheckItem[];
}

function checkCmd(bin: string, args: string[]): { ok: boolean; detail: string } {
  const res = spawnSync(bin, args, { encoding: "utf8", timeout: 3000 });
  if (res.error || res.status !== 0) return { ok: false, detail: "not installed" };
  const first = (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0] || "installed";
  return { ok: true, detail: first };
}

/**
 * Runs a real environment preflight check across Node, Python, Git, Rust, Docker,
 * Ollama runtime, and local hardware (RAM + GPU).
 */
export async function runEnvironmentPreflight(): Promise<PreflightReport> {
  const hw = inspectLocalHardware();
  const runtimes = await probeLocalRuntimes();
  const ollama = runtimes.find((r) => r.id === "ollama");

  const py = checkCmd("python3", ["--version"]);
  const git = checkCmd("git", ["--version"]);
  const rust = checkCmd("rustc", ["--version"]);
  const docker = checkCmd("docker", ["--version"]);

  const checks: PreflightCheckItem[] = [
    { id: "node", label: "Node.js Runtime", ok: true, detail: process.version },
    { id: "python", label: "Python 3 Runtime", ok: py.ok, detail: py.detail },
    { id: "git", label: "Git CLI", ok: git.ok, detail: git.detail },
    { id: "rust", label: "Rust Toolchain", ok: rust.ok, detail: rust.detail },
    { id: "docker", label: "Docker / Container Engine", ok: docker.ok, detail: docker.detail },
    {
      id: "ollama",
      label: "Local Ollama Server",
      ok: Boolean(ollama?.running),
      detail: ollama?.running ? `running at ${ollama.endpoint}` : ollama?.installed ? "installed (stopped)" : "not installed",
    },
    {
      id: "memory",
      label: "Host Memory",
      ok: hw.totalRamGb >= 8,
      detail: `${hw.totalRamGb}GB total (${hw.freeRamGb}GB free)${hw.gpu ? ` · GPU ${hw.gpu.name} (${hw.gpu.vramMb}MB)` : ""}`,
    },
  ];

  const passed = checks.filter((c) => c.ok).length;
  return {
    checkedAt: new Date().toISOString(),
    readyScorePct: Math.round((passed / checks.length) * 100),
    checks,
  };
}

// Finds Python and Rust tools, sets up the project environment and runs single files.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveInProject } from "../harness/files.js";

const WIN = process.platform === "win32";
const exe = (name: string) => (WIN ? `${name}.exe` : name);

/** Looks in the project venv, then rustup/uv folders (often missing from GUI apps' PATH), then PATH. */
export function findTool(name: string, projectDir?: string): string | undefined {
  const dirs = [
    projectDir && path.join(projectDir, ".venv", WIN ? "Scripts" : "bin"),
    path.join(os.homedir(), ".cargo", "bin"),
    path.join(os.homedir(), ".local", "bin"),
    ...(process.env.PATH ?? "").split(path.delimiter),
  ].filter(Boolean) as string[];
  return dirs.map((d) => path.join(d, exe(name))).find((f) => fs.existsSync(f));
}

export function pythonFor(projectDir?: string): string {
  const venv = projectDir && path.join(projectDir, ".venv", WIN ? "Scripts" : "bin", exe("python"));
  if (process.env.AIDE_PYTHON) return process.env.AIDE_PYTHON;
  if (venv && fs.existsSync(venv)) return venv;
  return findTool(WIN ? "python" : "python3") ?? "python3";
}

export interface ToolStatus {
  id: string;
  language: "python" | "rust";
  label: string;
  path?: string;
  version?: string;
  required: boolean;
  hint: string;
}

export function checkToolchain(projectDir: string): ToolStatus[] {
  const probe = (
    id: string,
    language: ToolStatus["language"],
    label: string,
    command: string | undefined,
    required: boolean,
    hint: string,
    args = ["--version"]
  ): ToolStatus => {
    const run = command ? spawnSync(command, args, { encoding: "utf8", timeout: 10_000 }) : undefined;
    const ok = run?.status === 0;
    return {
      id,
      language,
      label,
      required,
      hint,
      path: ok ? command : undefined,
      version: ok ? (run.stdout || run.stderr).trim().split("\n")[0] : undefined,
    };
  };
  const rustHint = "Install with rustup: https://rustup.rs";
  const python = pythonFor(projectDir);
  const venv = path.join(projectDir, ".venv");
  return [
    probe("python", "python", "Python interpreter", python, true, "Install Python 3.10 or newer"),
    {
      id: "venv",
      language: "python",
      label: "Project virtual environment",
      required: false,
      path: fs.existsSync(venv) ? venv : undefined,
      version: fs.existsSync(venv) ? ".venv" : undefined,
      hint: "Use “Set up Python environment” to create .venv and install requirements.txt",
    },
    probe("uv", "python", "uv (fast installer)", findTool("uv"), false, "Optional: https://docs.astral.sh/uv/"),
    probe("ruff", "python", "ruff (formatter)", findTool("ruff", projectDir), false, "Optional: add ruff to requirements.txt"),
    probe("rustc", "rust", "Rust compiler", findTool("rustc"), true, rustHint),
    probe("cargo", "rust", "Cargo", findTool("cargo"), true, rustHint),
    probe("rustfmt", "rust", "rustfmt (formatter)", findTool("rustfmt"), false, "rustup component add rustfmt"),
    probe("clippy", "rust", "clippy (linter)", findTool("cargo"), false, "rustup component add clippy", ["clippy", "--version"]),
  ];
}

export interface RunResult {
  command: string;
  code: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
}

function exec(command: string, args: string[], cwd: string, timeout: number): Promise<RunResult> {
  const started = Date.now();
  const bin = path.dirname(command);
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, PYTHONDONTWRITEBYTECODE: "1" };
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    const done = (code: number | null) =>
      resolve({
        command: [path.basename(command), ...args.map((a) => (path.isAbsolute(a) ? path.relative(cwd, a) : a))].join(" "),
        code,
        stdout: stdout.slice(-100_000),
        stderr: stderr.slice(-100_000),
        durationMs: Date.now() - started,
      });
    const child = spawn(command, args, { cwd, env, timeout });
    child.stdout.on("data", (d) => (stdout = (stdout + d).slice(-200_000)));
    child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-200_000)));
    child.on("error", (err) => {
      stderr += err.message;
      done(null);
    });
    child.on("close", (code, signal) => {
      if (signal) stderr += `\nStopped (${signal}); the time limit is ${timeout / 1000}s.`;
      done(code);
    });
  });
}

/** Nearest folder with a Cargo.toml between the file and the project root. */
export function cargoRoot(projectDir: string, relPath: string): string | undefined {
  const root = path.resolve(projectDir);
  for (let dir = path.dirname(resolveInProject(root, relPath)); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, "Cargo.toml"))) return dir;
    if (path.relative(root, dir) === "" || dir === path.dirname(dir)) return undefined;
  }
}

const need = (name: string): string => {
  const tool = findTool(name);
  if (!tool) throw new Error(`${name} was not found. Open Tools → Toolchain for setup instructions.`);
  return tool;
};

/** Runs a .py or .rs file of the project. */
export async function runFile(projectDir: string, relPath: string, timeout = 300_000): Promise<RunResult> {
  const file = resolveInProject(projectDir, relPath);
  if (relPath.endsWith(".py") && /^@aide\.node/m.test(fs.readFileSync(file, "utf8"))) {
    throw new Error("This file defines an agent graph. Use “Run agent” (aide agent run).");
  }
  if (relPath.endsWith(".py")) return exec(pythonFor(projectDir), [file], projectDir, timeout);
  if (relPath.endsWith(".rs")) {
    const crate = cargoRoot(projectDir, relPath);
    if (crate) {
      const bin = /(?:^|\/)src\/bin\/([^/]+)\.rs$/.exec(relPath)?.[1];
      return exec(need("cargo"), ["run", "--release", ...(bin ? ["--bin", bin] : [])], crate, timeout);
    }
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "aide-rs-"));
    try {
      const binary = path.join(out, exe("main"));
      const build = await exec(need("rustc"), ["--edition", "2021", "-O", file, "-o", binary], projectDir, timeout);
      return build.code === 0 ? await exec(binary, [], projectDir, timeout) : build;
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  }
  throw new Error("Only .py and .rs files can be run");
}

/** Compiler (and clippy, when installed) diagnostics for the crate containing the file. Runs build scripts. */
export async function checkCrate(projectDir: string, relPath: string): Promise<RunResult> {
  const crate = cargoRoot(projectDir, relPath);
  if (!crate) throw new Error("This file is not inside a Cargo package (no Cargo.toml)");
  const cargo = need("cargo");
  const clippy = spawnSync(cargo, ["clippy", "--version"], { timeout: 10_000 }).status === 0;
  return exec(cargo, [clippy ? "clippy" : "check", "--all-targets"], crate, 300_000);
}

/** Creates .venv and installs requirements.txt. Downloads packages, so only call on explicit request. */
export async function setupPythonEnv(projectDir: string): Promise<RunResult> {
  const venv = path.join(projectDir, ".venv");
  const python = path.join(venv, WIN ? "Scripts" : "bin", exe("python"));
  const uv = findTool("uv");
  if (!fs.existsSync(python)) {
    const created = uv
      ? await exec(uv, ["venv", venv], projectDir, 300_000)
      : await exec(findTool(WIN ? "python" : "python3") ?? "python3", ["-m", "venv", venv], projectDir, 300_000);
    if (created.code !== 0) return created;
  }
  if (!fs.existsSync(path.join(projectDir, "requirements.txt"))) {
    return { command: "venv", code: 0, stdout: "Created .venv (no requirements.txt to install)", stderr: "", durationMs: 0 };
  }
  return uv
    ? exec(uv, ["pip", "install", "--python", python, "-r", "requirements.txt"], projectDir, 900_000)
    : exec(python, ["-m", "pip", "install", "-r", "requirements.txt"], projectDir, 900_000);
}

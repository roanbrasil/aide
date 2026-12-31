import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import type { LoadedAideProject } from "../types.js";

export interface DevContainerConfig {
  name: string;
  image?: string;
  build?: { dockerfile?: string; context?: string };
  forwardPorts?: number[];
  containerEnv?: Record<string, string>;
  postCreateCommand?: string;
  runArgs?: string[];
  remoteUser?: string;
}

export interface DevEnvInspection {
  hasDevContainer: boolean;
  configPath?: string;
  config?: DevContainerConfig;
  runtime: "docker" | "podman" | "none";
  airGapClosed: boolean;
  lockfileHashes: Record<string, string>;
}

function stripJsoncComments(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

/** Reads `.devcontainer/devcontainer.json` or `.devcontainer.json` (#133). */
export function loadDevContainer(rootDir: string): { path: string; config: DevContainerConfig } | null {
  for (const rel of [".devcontainer/devcontainer.json", ".devcontainer.json"]) {
    const abs = path.join(rootDir, rel);
    if (fs.existsSync(abs)) {
      const parsed = JSON.parse(stripJsoncComments(fs.readFileSync(abs, "utf8"))) as DevContainerConfig;
      return { path: rel, config: parsed };
    }
  }
  return null;
}

export function detectContainerRuntime(): "docker" | "podman" | "none" {
  for (const bin of ["docker", "podman"] as const) {
    const res = spawnSync(bin, ["--version"], { encoding: "utf8" });
    if (res.status === 0) return bin;
  }
  return "none";
}

function collectLockfileHashes(rootDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of ["aide.yaml", "package-lock.json", "requirements.txt", "pyproject.toml", "Cargo.lock"]) {
    const abs = path.join(rootDir, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      out[rel] = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
    }
  }
  return out;
}

export function inspectDevEnvironment(project: LoadedAideProject): DevEnvInspection {
  const loaded = loadDevContainer(project.rootDir);
  return {
    hasDevContainer: Boolean(loaded),
    configPath: loaded?.path,
    config: loaded?.config,
    runtime: detectContainerRuntime(),
    airGapClosed: project.manifest.network?.mode === "closed",
    lockfileHashes: collectLockfileHashes(project.rootDir),
  };
}

/**
 * Generates `.devcontainer/devcontainer.json` tailored to the project stack (Python / Rust / Node),
 * supporting offline local image registries and air-gap `--network=none` (#133).
 */
export function initDevContainer(
  project: LoadedAideProject,
  options: { registry?: string; write?: boolean } = {}
): { path: string; config: DevContainerConfig } {
  const hasRust = fs.existsSync(path.join(project.rootDir, "Cargo.toml"));
  const baseImage = hasRust ? "rust:1.82-bookworm" : "python:3.12-slim";
  const prefix = options.registry ? `${options.registry.replace(/\/+$/, "")}/` : "";
  const closed = project.manifest.network?.mode === "closed";

  const config: DevContainerConfig = {
    name: `${project.manifest.name} (AIDE DevContainer)`,
    image: `${prefix}${baseImage}`,
    forwardPorts: [4310],
    containerEnv: {
      AIDE_NETWORK_MODE: project.manifest.network?.mode ?? "closed",
    },
    ...(closed ? { runArgs: ["--network=none"] } : {}),
    postCreateCommand: hasRust ? "cargo --version" : "python3 --version",
  };

  const rel = ".devcontainer/devcontainer.json";
  if (options.write !== false) {
    const abs = path.join(project.rootDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JSON.stringify(config, null, 2) + "\n", "utf8");
  }
  return { path: rel, config };
}

/**
 * Builds the deterministic container execution command for running inside the DevContainer
 * without requiring host toolchains (#133).
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function buildContainerRunCommand(
  project: LoadedAideProject,
  config: DevContainerConfig,
  command: string[],
  runtime: "docker" | "podman" = "docker"
): string[] {
  const args: string[] = [runtime, "run", "--rm", "-v", `${path.resolve(project.rootDir)}:/workspace`, "-w", "/workspace"];
  if (project.manifest.network?.mode === "closed" && !(config.runArgs ?? []).includes("--network=none")) {
    args.push("--network=none");
  }
  for (const extra of config.runArgs ?? []) args.push(extra);
  for (const port of config.forwardPorts ?? []) args.push("-p", `127.0.0.1:${port}:${port}`);
  for (const [k, v] of Object.entries(config.containerEnv ?? {})) args.push("-e", `${k}=${v}`);
  args.push(config.image ?? "python:3.12-slim", ...command);
  return args;
}

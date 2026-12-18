import path from "node:path";
import { spawnSync } from "node:child_process";

export interface ContainerSandboxSpec {
  engine: "docker" | "podman";
  image: string;
  workspaceDir: string;
  command: string[];
  networkMode: "none" | "bridge";
  memoryLimit: string;
  cpuLimit: string;
  readOnlyRootFs: boolean;
  argv: string[];
}

export function probeContainerEngine(): { available: boolean; engine: "docker" | "podman" | null; version?: string } {
  for (const engine of ["docker", "podman"] as const) {
    const res = spawnSync(engine, ["--version"], { encoding: "utf8", timeout: 2500 });
    if (res.status === 0) {
      return { available: true, engine, version: (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0] };
    }
  }
  return { available: false, engine: null };
}

/**
 * Builds a hardened ephemeral container argv (`--rm --network=none --cap-drop=ALL --read-only`)
 * to isolate agent task execution to a single worktree directory.
 */
export function buildContainerSandboxSpec(opts: {
  workspaceDir: string;
  command: string[];
  image?: string;
  engine?: "docker" | "podman";
  networkMode?: "none" | "bridge";
  memoryLimit?: string;
  cpuLimit?: string;
  readOnlyRootFs?: boolean;
}): ContainerSandboxSpec {
  const engine = opts.engine ?? "docker";
  const image = opts.image ?? "python:3.11-slim";
  const workspaceDir = path.resolve(opts.workspaceDir);
  const networkMode = opts.networkMode ?? "none";
  const memoryLimit = opts.memoryLimit ?? "1g";
  const cpuLimit = opts.cpuLimit ?? "2";
  const readOnlyRootFs = opts.readOnlyRootFs !== false;

  const argv: string[] = [
    engine,
    "run",
    "--rm",
    "--init",
    `--network=${networkMode}`,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    `--memory=${memoryLimit}`,
    `--cpus=${cpuLimit}`,
    ...(readOnlyRootFs ? ["--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=128m"] : []),
    "-v",
    `${workspaceDir}:/workspace:rw`,
    "-w",
    "/workspace",
    image,
    ...opts.command,
  ];

  return {
    engine,
    image,
    workspaceDir,
    command: opts.command,
    networkMode,
    memoryLimit,
    cpuLimit,
    readOnlyRootFs,
    argv,
  };
}

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";

// Copy only the two files needed by a standalone graph. Never mount the checkout.
export function agentContainer(entry: string, runner: string, ts: boolean) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "aide-agent-"));
  const dir = path.join(base, "files");
  const name = "aide-agent-" + randomUUID();
  const cleanup = () => fs.rmSync(base, { recursive: true, force: true });
  try {
    fs.mkdirSync(dir);
    if (dir.includes(",")) throw Error("Unsupported Docker staging path");
    const file = ts
      ? entry.endsWith(".ts")
        ? "agent.ts"
        : "agent.js"
      : "agent.py";
    const script = ts ? "runner.mjs" : "runner.py";
    for (const [from, to] of [
      [entry, file],
      [runner, script],
    ] as const) {
      const dest = path.join(dir, to);
      fs.copyFileSync(from, dest);
      fs.chmodSync(dest, 0o444);
    }
    fs.chmodSync(dir, 0o711);
    const args = [
      "run",
      "--rm",
      "-i",
      "--pull=never",
      "--name",
      name,
      "--user=65534:65534",
      "--network=none",
      "--cap-drop=ALL",
      "--entrypoint=/usr/bin/setpriv",
      "--read-only",
      "--memory=512m",
      "--cpus=1",
      "--pids-limit=64",
      "--tmpfs",
      "/tmp:rw,noexec,nosuid,nodev,size=32m",
      "--mount",
      `type=bind,src=${dir},dst=/agent,readonly`,
      "-w",
      "/agent",
      "-e",
      "AIDE_NETWORK_MODE=closed",
      ...(ts
        ? ["node:22.12.0-bookworm-slim", "--no-new-privs", "node"]
        : ["python:3.12-slim", "--no-new-privs", "python", "-Bu"]),
      script,
      file,
    ];
    return {
      args,
      cleanup,
      stop: () => {
        execFile("docker", ["rm", "-f", name], { timeout: 5000 }, () => {});
      },
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

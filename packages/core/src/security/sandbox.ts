import { spawnSync } from "node:child_process";
import path from "node:path";

// This is a command filter, not isolation. An allowed interpreter such as python3 or node can still
// start other programs, read files and use the network. Run untrusted code in a container instead
// (see container-sandbox.ts).

export interface SandboxPolicy {
  allowedBinaries: string[];
  deniedBinaries?: string[];
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export interface SandboxCheckResult {
  allowed: boolean;
  binary: string;
  args: string[];
  reason?: string;
}

export interface SandboxExecResult {
  allowed: boolean;
  /** The command runs directly on the host with the user's permissions. */
  isolation: "none";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  reason?: string;
}

const DEFAULT_DENIED = ["rm", "sudo", "su", "mkfs", "dd", "shutdown", "reboot", "curl", "wget", "nc", "bash", "sh"];
const SHELL_META_REGEX = /[;&|`$<>]/;

/**
 * Checks a command array against an allowlist, blocking shell metacharacters
 * and non-allowlisted binaries before spawning any process.
 */
export function evaluateSandboxCommand(argv: string[], policy: SandboxPolicy): SandboxCheckResult {
  if (!Array.isArray(argv) || argv.length === 0) {
    return { allowed: false, binary: "", args: [], reason: "Empty command" };
  }
  const binary = path.basename(argv[0]);
  const args = argv.slice(1);
  const hasPath = /[\\/]/.test(argv[0]);
  const denied = new Set([...DEFAULT_DENIED, ...(policy.deniedBinaries ?? [])]);

  if (denied.has(binary)) {
    return { allowed: false, binary, args, reason: `Binary "${binary}" is explicitly denied by sandbox policy` };
  }
  // Otherwise ./python3 inside an untrusted project would pass as python3.
  if (hasPath && !policy.allowedBinaries.includes(argv[0])) {
    return { allowed: false, binary, args, reason: `Path "${argv[0]}" is not in allowedBinaries; use the bare name or allow this exact path` };
  }
  if (!hasPath && !policy.allowedBinaries.includes(binary)) {
    return { allowed: false, binary, args, reason: `Binary "${binary}" is not in allowedBinaries` };
  }
  for (const arg of args) {
    if (SHELL_META_REGEX.test(arg)) {
      return { allowed: false, binary, args, reason: `Shell metacharacter blocked in argument "${arg}"` };
    }
  }
  return { allowed: true, binary, args };
}

/**
 * Executes an allowlisted command directly on the host (shell: false) from `cwd` with timeout and output capping.
 */
export function runSandboxedCommand(
  cwd: string,
  argv: string[],
  policy: SandboxPolicy
): SandboxExecResult {
  const check = evaluateSandboxCommand(argv, policy);
  if (!check.allowed) {
    return { allowed: false, isolation: "none", exitCode: null, stdout: "", stderr: "", durationMs: 0, reason: check.reason };
  }
  const started = Date.now();
  const maxBytes = policy.maxOutputBytes ?? 32_768;
  const res = spawnSync(argv[0], check.args, {
    cwd: path.resolve(cwd),
    shell: false,
    encoding: "utf8",
    timeout: policy.timeoutMs ?? 5000,
    maxBuffer: maxBytes * 2,
  });
  return {
    allowed: true,
    isolation: "none",
    exitCode: res.status,
    stdout: (res.stdout ?? "").slice(0, maxBytes),
    stderr: (res.stderr ?? "").slice(0, maxBytes),
    durationMs: Date.now() - started,
    ...(res.error ? { reason: res.error.message } : {}),
  };
}

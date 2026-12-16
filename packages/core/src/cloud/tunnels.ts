import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import YAML from "yaml";

export type CloudProviderId = "aws" | "gcp" | "azure" | "kubernetes" | "cloudflare" | "private-vpc";
export type TunnelMechanism = "ssh" | "aws_ssm" | "gcp_iap" | "kubectl" | "cloudflared";
export type CloudDatabaseKind =
  | "postgres"
  | "mysql"
  | "mongodb"
  | "redis"
  | "snowflake"
  | "bigquery"
  | "redshift"
  | "clickhouse"
  | "http";

export interface CloudTunnelSpec {
  id: string;
  name: string;
  cloud: CloudProviderId;
  tunnelType: TunnelMechanism;
  databaseType: CloudDatabaseKind;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  /** SSH bastion host (for tunnelType="ssh") */
  bastionHost?: string;
  bastionUser?: string;
  sshKeyPath?: string;
  /** AWS SSM target EC2 instance id (e.g. i-0123456789abcdef0) */
  targetInstance?: string;
  region?: string;
  profile?: string;
  /** GCP IAP project/zone */
  gcpProject?: string;
  gcpZone?: string;
  /** Kubernetes namespace & service/pod target (e.g. svc/postgres) */
  namespace?: string;
  k8sTarget?: string;
  /** Optional database name for local URI helper */
  databaseName?: string;
  description?: string;
}

export interface CloudToolStatus {
  id: string;
  name: string;
  binary: string;
  category: "cloud_cli" | "tunnel" | "database_client";
  installed: boolean;
}

export interface TunnelRuntimeStatus {
  spec: CloudTunnelSpec;
  running: boolean;
  pid?: number;
  localPortOpen: boolean;
  localEndpoint: string;
  connectionUri: string;
  commandPreview: string;
  startedAt?: string;
  logPath?: string;
}

export const CLOUD_TOOLS_CATALOG: Array<{
  id: string;
  name: string;
  binary: string;
  category: CloudToolStatus["category"];
}> = [
  { id: "ssh", name: "OpenSSH (Bastion Tunnel)", binary: "ssh", category: "tunnel" },
  { id: "aws", name: "AWS CLI (SSM / RDS / EKS)", binary: "aws", category: "cloud_cli" },
  { id: "gcloud", name: "Google Cloud CLI (IAP / Cloud SQL)", binary: "gcloud", category: "cloud_cli" },
  { id: "az", name: "Azure CLI (AKS / Bastion)", binary: "az", category: "cloud_cli" },
  { id: "kubectl", name: "Kubernetes CLI (port-forward)", binary: "kubectl", category: "cloud_cli" },
  { id: "cloudflared", name: "Cloudflare Tunnel (Zero Trust TCP)", binary: "cloudflared", category: "tunnel" },
  { id: "tailscale", name: "Tailscale Mesh VPN", binary: "tailscale", category: "tunnel" },
  { id: "psql", name: "PostgreSQL Client", binary: "psql", category: "database_client" },
  { id: "mongosh", name: "MongoDB Shell", binary: "mongosh", category: "database_client" },
];

const activeProcesses = new Map<string, { proc: ChildProcess; startedAt: string; logPath: string }>();

function getTunnelsConfigPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "tunnels.yaml");
}

function commandExists(bin: string): boolean {
  const res = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" });
  return res.status === 0;
}

/**
 * Probes which real cloud CLIs, tunnel tools, and DB clients are installed on this machine.
 */
export function probeCloudTools(): CloudToolStatus[] {
  return CLOUD_TOOLS_CATALOG.map((t) => ({
    ...t,
    installed: commandExists(t.binary),
  }));
}

export function listCloudTunnels(rootDir: string): CloudTunnelSpec[] {
  const file = getTunnelsConfigPath(rootDir);
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as { tunnels?: CloudTunnelSpec[] } | null;
  return Array.isArray(parsed?.tunnels) ? parsed.tunnels : [];
}

export function saveCloudTunnel(rootDir: string, spec: CloudTunnelSpec): CloudTunnelSpec[] {
  if (!spec.id || !spec.localPort || !spec.remoteHost || !spec.remotePort) {
    throw new Error("Tunnel requires id, localPort, remoteHost, and remotePort.");
  }
  const existing = listCloudTunnels(rootDir).filter((t) => t.id !== spec.id);
  existing.push(spec);
  const file = getTunnelsConfigPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ apiVersion: "aide/v1", tunnels: existing }), "utf8");
  return existing;
}

export function removeCloudTunnel(rootDir: string, tunnelId: string): boolean {
  stopTunnelProcess(tunnelId);
  const existing = listCloudTunnels(rootDir);
  const next = existing.filter((t) => t.id !== tunnelId);
  if (next.length === existing.length) return false;
  const file = getTunnelsConfigPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ apiVersion: "aide/v1", tunnels: next }), "utf8");
  return true;
}

/**
 * Builds a safe `{ bin, args }` argv array (no shell interpolation) for the chosen
 * cloud tunnel mechanism (SSH Bastion, AWS SSM, GCP IAP, kubectl, or Cloudflare Access).
 */
export function buildTunnelCommand(spec: CloudTunnelSpec): { bin: string; args: string[]; preview: string } {
  let bin = "";
  let args: string[] = [];

  switch (spec.tunnelType) {
    case "ssh": {
      if (!spec.bastionHost) throw new Error(`SSH tunnel "${spec.id}" requires bastionHost.`);
      bin = "ssh";
      args = [
        "-N",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "ServerAliveInterval=30",
        "-L",
        `127.0.0.1:${spec.localPort}:${spec.remoteHost}:${spec.remotePort}`,
      ];
      if (spec.sshKeyPath) args.push("-i", spec.sshKeyPath);
      const target = spec.bastionUser ? `${spec.bastionUser}@${spec.bastionHost}` : spec.bastionHost;
      args.push(target);
      break;
    }
    case "aws_ssm": {
      if (!spec.targetInstance) throw new Error(`AWS SSM tunnel "${spec.id}" requires targetInstance (e.g. i-0123...).`);
      bin = "aws";
      args = [
        "ssm",
        "start-session",
        "--target",
        spec.targetInstance,
        "--document-name",
        "AWS-StartPortForwardingSessionToRemoteHost",
        "--parameters",
        JSON.stringify({
          host: [spec.remoteHost],
          portNumber: [String(spec.remotePort)],
          localPortNumber: [String(spec.localPort)],
        }),
      ];
      if (spec.region) args.push("--region", spec.region);
      if (spec.profile) args.push("--profile", spec.profile);
      break;
    }
    case "gcp_iap": {
      if (!spec.targetInstance) throw new Error(`GCP IAP tunnel "${spec.id}" requires targetInstance.`);
      bin = "gcloud";
      args = [
        "compute",
        "start-iap-tunnel",
        spec.targetInstance,
        String(spec.remotePort),
        `--local-host-port=127.0.0.1:${spec.localPort}`,
      ];
      if (spec.gcpProject) args.push("--project", spec.gcpProject);
      if (spec.gcpZone) args.push("--zone", spec.gcpZone);
      break;
    }
    case "kubectl": {
      const target = spec.k8sTarget ?? `svc/${spec.remoteHost}`;
      bin = "kubectl";
      args = ["port-forward"];
      if (spec.namespace) args.push("-n", spec.namespace);
      args.push(target, `${spec.localPort}:${spec.remotePort}`);
      break;
    }
    case "cloudflared": {
      bin = "cloudflared";
      args = [
        "access",
        "tcp",
        "--hostname",
        spec.remoteHost,
        "--url",
        `127.0.0.1:${spec.localPort}`,
      ];
      break;
    }
  }

  return { bin, args, preview: [bin, ...args].join(" ") };
}

/**
 * Generates a ready-to-use localhost connection URI routed through the secure tunnel
 * (never contains plaintext passwords — credentials belong in SecretStore).
 */
export function buildLocalConnectionUri(spec: CloudTunnelSpec, username = "USER"): string {
  const db = spec.databaseName ?? "app";
  switch (spec.databaseType) {
    case "postgres":
    case "redshift":
      return `postgresql://${username}@127.0.0.1:${spec.localPort}/${db}`;
    case "mysql":
      return `mysql://${username}@127.0.0.1:${spec.localPort}/${db}`;
    case "mongodb":
      return `mongodb://${username}@127.0.0.1:${spec.localPort}/${db}`;
    case "redis":
      return `redis://127.0.0.1:${spec.localPort}`;
    case "clickhouse":
      return `http://127.0.0.1:${spec.localPort}`;
    case "http":
      return `http://127.0.0.1:${spec.localPort}`;
    default:
      return `tcp://127.0.0.1:${spec.localPort}`;
  }
}

/**
 * Probes whether a local TCP port (`127.0.0.1:<port>`) is currently accepting connections.
 */
export function probeLocalTcpPort(port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, "127.0.0.1");
  });
}

/**
 * Starts a configured cloud database tunnel as a managed background child process
 * (using direct `spawn(bin, args)` with `shell: false`) and logs output to `.aide/runs/tunnels/<id>.log`.
 */
export function startTunnelProcess(rootDir: string, tunnelId: string): {
  tunnelId: string;
  pid?: number;
  commandPreview: string;
  logPath: string;
} {
  const spec = listCloudTunnels(rootDir).find((t) => t.id === tunnelId);
  if (!spec) throw new Error(`Tunnel "${tunnelId}" not found in .aide/tunnels.yaml.`);

  if (activeProcesses.has(tunnelId)) {
    const existing = activeProcesses.get(tunnelId)!;
    return {
      tunnelId,
      pid: existing.proc.pid,
      commandPreview: buildTunnelCommand(spec).preview,
      logPath: existing.logPath,
    };
  }

  const { bin, args, preview } = buildTunnelCommand(spec);
  if (!commandExists(bin)) {
    throw new Error(`Required CLI "${bin}" is not installed on this machine.`);
  }

  const logDir = path.join(path.resolve(rootDir), ".aide", "runs", "tunnels");
  fs.mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, `${spec.id.replace(/[^a-zA-Z0-9._-]/g, "_")}.log`);
  const outFd = fs.openSync(logPath, "a");

  const proc = spawn(bin, args, {
    stdio: ["ignore", outFd, outFd],
    shell: false,
  });
  fs.closeSync(outFd);

  proc.once("exit", () => {
    activeProcesses.delete(tunnelId);
  });

  activeProcesses.set(tunnelId, { proc, startedAt: new Date().toISOString(), logPath });
  return { tunnelId, pid: proc.pid, commandPreview: preview, logPath };
}

export function stopTunnelProcess(tunnelId: string): boolean {
  const entry = activeProcesses.get(tunnelId);
  if (!entry) return false;
  try {
    entry.proc.kill("SIGTERM");
  } catch {
    // Ignore already exited
  }
  activeProcesses.delete(tunnelId);
  return true;
}

export async function listTunnelStatuses(rootDir: string): Promise<TunnelRuntimeStatus[]> {
  const specs = listCloudTunnels(rootDir);
  const statuses: TunnelRuntimeStatus[] = [];
  for (const spec of specs) {
    const active = activeProcesses.get(spec.id);
    const localPortOpen = await probeLocalTcpPort(spec.localPort);
    const cmd = buildTunnelCommand(spec);
    statuses.push({
      spec,
      running: Boolean(active),
      pid: active?.proc.pid,
      localPortOpen,
      localEndpoint: `127.0.0.1:${spec.localPort}`,
      connectionUri: buildLocalConnectionUri(spec),
      commandPreview: cmd.preview,
      startedAt: active?.startedAt,
      logPath: active?.logPath,
    });
  }
  return statuses;
}

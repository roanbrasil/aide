import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

// ---------------------------------------------------------------------------
// Multi-Environment Targets: Local, On-Premises & Cloud (#58)
// ---------------------------------------------------------------------------

export type EnvironmentKind = "local" | "on-prem" | "cloud";
export type EnvironmentNetworkMode = "closed" | "allowlist" | "open";

export interface AideEnvironmentTarget {
  id: string;
  name: string;
  kind: EnvironmentKind;
  baseUrl: string;
  healthPath?: string;
  networkMode: EnvironmentNetworkMode;
  requiredEnvVars?: string[];
  timeoutMs?: number;
  description?: string;
}

export interface EnvironmentsConfig {
  apiVersion: "aide-env/v1";
  activeEnv: string;
  environments: AideEnvironmentTarget[];
}

export interface EnvironmentProbeResult {
  envId: string;
  kind: EnvironmentKind;
  url: string;
  reachable: boolean;
  statusCode?: number;
  latencyMs: number;
  missingEnvVars: string[];
  policyAllowed: boolean;
  policyReason?: string;
  error?: string;
}

function envConfigPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "environments.yaml");
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

export function loadEnvironmentsConfig(rootDir: string): EnvironmentsConfig {
  const file = envConfigPath(rootDir);
  if (!fs.existsSync(file)) {
    return {
      apiVersion: "aide-env/v1",
      activeEnv: "local",
      environments: [
        {
          id: "local",
          name: "Local Workstation",
          kind: "local",
          baseUrl: "http://127.0.0.1:4310",
          healthPath: "/healthz",
          networkMode: "closed",
          requiredEnvVars: [],
          timeoutMs: 3000,
        },
      ],
    };
  }
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as Partial<EnvironmentsConfig>;
  return {
    apiVersion: "aide-env/v1",
    activeEnv: parsed.activeEnv || "local",
    environments: Array.isArray(parsed.environments) ? parsed.environments : [],
  };
}

export function saveEnvironmentTarget(rootDir: string, target: AideEnvironmentTarget): EnvironmentsConfig {
  const id = target.id.trim().replace(/[^a-zA-Z0-9._-]/g, "-");
  if (!id) throw new Error("Environment id is required");
  // Validate URL shape without storing credentials in URL
  const parsedUrl = new URL(target.baseUrl);
  if (parsedUrl.username || parsedUrl.password) {
    throw new Error("Do not embed credentials inside environment baseUrl; reference env var names in requiredEnvVars instead");
  }
  const cfg = loadEnvironmentsConfig(rootDir);
  const normalized: AideEnvironmentTarget = {
    ...target,
    id,
    healthPath: target.healthPath || "/healthz",
    timeoutMs: Math.max(500, Math.min(target.timeoutMs ?? 4000, 30_000)),
    requiredEnvVars: target.requiredEnvVars ?? [],
  };
  cfg.environments = cfg.environments.filter((e) => e.id !== id);
  cfg.environments.push(normalized);
  const file = envConfigPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(cfg), "utf8");
  return cfg;
}

export function setActiveEnvironment(rootDir: string, envId: string): EnvironmentsConfig {
  const cfg = loadEnvironmentsConfig(rootDir);
  if (!cfg.environments.some((e) => e.id === envId)) {
    throw new Error(`Unknown environment "${envId}"`);
  }
  cfg.activeEnv = envId;
  const file = envConfigPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(cfg), "utf8");
  return cfg;
}

/**
 * Checks network-policy isolation & required env var presence, then performs a real
 * HTTP health probe against the configured `local`, `on-prem`, or `cloud` environment.
 */
export async function probeEnvironmentTarget(
  rootDir: string,
  envId?: string,
  runtimeEnv: NodeJS.ProcessEnv = process.env
): Promise<EnvironmentProbeResult> {
  const cfg = loadEnvironmentsConfig(rootDir);
  const targetId = envId || cfg.activeEnv;
  const target = cfg.environments.find((e) => e.id === targetId);
  if (!target) {
    throw new Error(`Environment "${targetId}" not found in .aide/environments.yaml`);
  }

  const missingEnvVars = (target.requiredEnvVars ?? []).filter((name) => !runtimeEnv[name]);
  const urlObj = new URL(target.baseUrl);
  urlObj.pathname = target.healthPath || "/healthz";
  const url = urlObj.toString();

  // Enforce closed-network isolation: non-loopback endpoints are blocked when mode is closed
  if (target.networkMode === "closed" && !isLoopbackUrl(target.baseUrl)) {
    return {
      envId: target.id,
      kind: target.kind,
      url,
      reachable: false,
      latencyMs: 0,
      missingEnvVars,
      policyAllowed: false,
      policyReason: `Closed network mode blocks non-loopback target "${target.baseUrl}"`,
    };
  }

  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(target.timeoutMs ?? 4000),
    });
    return {
      envId: target.id,
      kind: target.kind,
      url,
      reachable: res.ok,
      statusCode: res.status,
      latencyMs: Date.now() - start,
      missingEnvVars,
      policyAllowed: true,
    };
  } catch (err) {
    return {
      envId: target.id,
      kind: target.kind,
      url,
      reachable: false,
      latencyMs: Date.now() - start,
      missingEnvVars,
      policyAllowed: true,
      error: (err as Error).message,
    };
  }
}

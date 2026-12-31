import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

export type RbacRole = "viewer" | "developer" | "reviewer" | "release_manager" | "admin";

export type RbacPermission =
  | "read_project"
  | "edit_code"
  | "run_evals"
  | "approve_hitl"
  | "promote_production"
  | "manage_secrets"
  | "manage_auth";

export interface SsoProviderConfig {
  protocol: "oidc" | "saml";
  issuer: string;
  clientId: string;
  scopes?: string[];
  allowedDomains?: string[];
  sessionTimeoutMinutes?: number;
}

export interface AuthPrincipal {
  subject: string;
  email: string;
  role: RbacRole;
  provider?: string;
}

export interface AuthConfig {
  version: string;
  ssoEnabled: boolean;
  provider?: SsoProviderConfig;
  roleBindings: Record<string, RbacRole>; // email or domain -> role
  defaultRole: RbacRole;
}

export interface AuthAuditEntry {
  timestamp: string;
  subject: string;
  email: string;
  role: RbacRole;
  permission: RbacPermission;
  allowed: boolean;
  resource?: string;
}

const ROLE_PERMISSIONS: Record<RbacRole, Set<RbacPermission>> = {
  viewer: new Set(["read_project"]),
  developer: new Set(["read_project", "edit_code", "run_evals"]),
  reviewer: new Set(["read_project", "run_evals", "approve_hitl"]),
  release_manager: new Set(["read_project", "run_evals", "approve_hitl", "promote_production"]),
  admin: new Set([
    "read_project",
    "edit_code",
    "run_evals",
    "approve_hitl",
    "promote_production",
    "manage_secrets",
    "manage_auth",
  ]),
};

function getAuthConfigPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "auth.yaml");
}

function getAuthAuditPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "auth-audit.jsonl");
}

export function loadAuthConfig(rootDir: string): AuthConfig {
  const file = getAuthConfigPath(rootDir);
  if (!fs.existsSync(file)) {
    return { version: "1", ssoEnabled: false, roleBindings: {}, defaultRole: "developer" };
  }
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as Partial<AuthConfig> | null;
  return {
    version: parsed?.version ?? "1",
    ssoEnabled: Boolean(parsed?.ssoEnabled),
    provider: parsed?.provider,
    roleBindings: parsed?.roleBindings ?? {},
    defaultRole: parsed?.defaultRole ?? "viewer",
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function saveAuthConfig(rootDir: string, cfg: AuthConfig): string {
  const file = getAuthConfigPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(cfg), "utf8");
  return file;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function resolvePrincipalRole(cfg: AuthConfig, email: string): RbacRole {
  const lower = email.toLowerCase();
  if (cfg.roleBindings[lower]) return cfg.roleBindings[lower];
  const domain = lower.includes("@") ? `@${lower.split("@")[1]}` : "";
  if (domain && cfg.roleBindings[domain]) return cfg.roleBindings[domain];
  return cfg.defaultRole;
}

/**
 * Checks RBAC authorization for a principal and appends an immutable audit record.
 */
export function authorizeAction(
  rootDir: string,
  principal: AuthPrincipal,
  permission: RbacPermission,
  resource?: string
): { allowed: boolean; reason: string } {
  const perms = ROLE_PERMISSIONS[principal.role] ?? new Set<RbacPermission>();
  const allowed = perms.has(permission);
  const entry: AuthAuditEntry = {
    timestamp: new Date().toISOString(),
    subject: principal.subject,
    email: principal.email,
    role: principal.role,
    permission,
    allowed,
    resource,
  };
  const auditFile = getAuthAuditPath(rootDir);
  fs.mkdirSync(path.dirname(auditFile), { recursive: true });
  fs.appendFileSync(auditFile, `${JSON.stringify(entry)}\n`, "utf8");
  return {
    allowed,
    reason: allowed
      ? `Allowed: role "${principal.role}" grants "${permission}".`
      : `Denied: role "${principal.role}" does not grant "${permission}".`,
  };
}

export function readAuthAuditLog(rootDir: string): AuthAuditEntry[] {
  const auditFile = getAuthAuditPath(rootDir);
  if (!fs.existsSync(auditFile)) return [];
  return fs
    .readFileSync(auditFile, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as AuthAuditEntry);
}

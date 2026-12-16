import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { defaultSecretStore } from "../secrets/store.js";

export interface PlatformProviderSpec {
  id: string;
  name: string;
  category: "code" | "issue_tracking" | "messaging" | "workspace" | "crm" | "database" | "streaming";
  authType: "oauth2" | "api_token" | "connection_string";
  defaultScopes: string[];
  docsUrl: string;
}

export interface ConnectedAccount {
  id: string;
  provider: string;
  label: string;
  accountIdentifier: string; // e.g. email, org, workspace
  scopes: string[];
  secretKey: string; // key in encrypted SecretStore (never plaintext in Git)
  status: "connected" | "revoked" | "needs_reauth";
  connectedAt: string;
  lastCheckedAt?: string;
}

export const SUPPORTED_ACCOUNT_PROVIDERS: PlatformProviderSpec[] = [
  { id: "github", name: "GitHub", category: "code", authType: "oauth2", defaultScopes: ["repo", "read:user"], docsUrl: "https://docs.github.com" },
  { id: "gitlab", name: "GitLab", category: "code", authType: "oauth2", defaultScopes: ["read_api", "write_repository"], docsUrl: "https://docs.gitlab.com" },
  { id: "jira", name: "Atlassian Jira", category: "issue_tracking", authType: "oauth2", defaultScopes: ["read:jira-work", "write:jira-work"], docsUrl: "https://developer.atlassian.com" },
  { id: "linear", name: "Linear", category: "issue_tracking", authType: "api_token", defaultScopes: ["read", "write"], docsUrl: "https://developers.linear.app" },
  { id: "servicenow", name: "ServiceNow", category: "issue_tracking", authType: "oauth2", defaultScopes: ["useraccount"], docsUrl: "https://developer.servicenow.com" },
  { id: "slack", name: "Slack", category: "messaging", authType: "oauth2", defaultScopes: ["channels:read", "chat:write"], docsUrl: "https://api.slack.com" },
  { id: "teams", name: "Microsoft Teams", category: "messaging", authType: "oauth2", defaultScopes: ["ChannelMessage.Send"], docsUrl: "https://learn.microsoft.com" },
  { id: "google-workspace", name: "Google Workspace", category: "workspace", authType: "oauth2", defaultScopes: ["gmail.readonly", "calendar.readonly"], docsUrl: "https://developers.google.com" },
  { id: "microsoft-365", name: "Microsoft 365", category: "workspace", authType: "oauth2", defaultScopes: ["Mail.Read", "Calendars.Read"], docsUrl: "https://learn.microsoft.com" },
  { id: "notion", name: "Notion", category: "workspace", authType: "oauth2", defaultScopes: ["read_content", "update_content"], docsUrl: "https://developers.notion.com" },
  { id: "salesforce", name: "Salesforce", category: "crm", authType: "oauth2", defaultScopes: ["api", "refresh_token"], docsUrl: "https://developer.salesforce.com" },
  { id: "postgres", name: "PostgreSQL", category: "database", authType: "connection_string", defaultScopes: ["read_only"], docsUrl: "https://www.postgresql.org/docs" },
  { id: "snowflake", name: "Snowflake", category: "database", authType: "api_token", defaultScopes: ["session:role:ANALYST"], docsUrl: "https://docs.snowflake.com" },
  { id: "kafka", name: "Apache Kafka / Confluent", category: "streaming", authType: "api_token", defaultScopes: ["topic:read", "topic:write"], docsUrl: "https://kafka.apache.org/documentation" },
];

function getAccountsPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "accounts.yaml");
}

export function listConnectedAccounts(rootDir: string): ConnectedAccount[] {
  const file = getAccountsPath(rootDir);
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as { accounts?: ConnectedAccount[] } | null;
  return Array.isArray(parsed?.accounts) ? parsed.accounts : [];
}

function saveConnectedAccounts(rootDir: string, accounts: ConnectedAccount[]): void {
  const file = getAccountsPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ version: "1", accounts }), "utf8");
}

/**
 * Connects an external account by storing its credential in the encrypted SecretStore
 * outside the repo and recording ONLY non-secret metadata in `.aide/accounts.yaml`.
 */
export function connectAccount(
  rootDir: string,
  input: {
    id: string;
    provider: string;
    label: string;
    accountIdentifier: string;
    scopes?: string[];
    token: string;
  }
): ConnectedAccount {
  const spec = SUPPORTED_ACCOUNT_PROVIDERS.find((p) => p.id === input.provider);
  if (!spec) {
    throw new Error(`Unsupported provider "${input.provider}".`);
  }
  const secretKey = `account.${input.provider}.${input.id}`;
  defaultSecretStore.setSecret(secretKey, input.token);

  const accounts = listConnectedAccounts(rootDir).filter((a) => a.id !== input.id);
  const record: ConnectedAccount = {
    id: input.id,
    provider: input.provider,
    label: input.label,
    accountIdentifier: input.accountIdentifier,
    scopes: input.scopes && input.scopes.length > 0 ? input.scopes : [...spec.defaultScopes],
    secretKey,
    status: "connected",
    connectedAt: new Date().toISOString(),
  };
  accounts.push(record);
  saveConnectedAccounts(rootDir, accounts);
  return record;
}

/**
 * Revokes an account in one step: deletes its secret from the encrypted store
 * and marks the account as `revoked` in `.aide/accounts.yaml`.
 */
export function revokeConnectedAccount(rootDir: string, accountId: string): ConnectedAccount {
  const accounts = listConnectedAccounts(rootDir);
  const target = accounts.find((a) => a.id === accountId);
  if (!target) throw new Error(`Connected account "${accountId}" not found.`);
  defaultSecretStore.deleteSecret(target.secretKey);
  target.status = "revoked";
  target.lastCheckedAt = new Date().toISOString();
  saveConnectedAccounts(rootDir, accounts);
  return target;
}

export function checkConnectedAccountHealth(rootDir: string, accountId: string): {
  accountId: string;
  healthy: boolean;
  reason: string;
} {
  const target = listConnectedAccounts(rootDir).find((a) => a.id === accountId);
  if (!target) throw new Error(`Connected account "${accountId}" not found.`);
  if (target.status === "revoked") {
    return { accountId, healthy: false, reason: "Account has been revoked." };
  }
  const hasSecret = defaultSecretStore.resolveSecret(target.secretKey) !== undefined;
  return hasSecret
    ? { accountId, healthy: true, reason: "Credential present in encrypted SecretStore." }
    : { accountId, healthy: false, reason: "Credential missing from SecretStore — re-authentication required." };
}

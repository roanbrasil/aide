import type { LoadedAideProject } from "../types.js";

export type ConnectorCategory = "mcp" | "ticketing_docs" | "messaging_oncall" | "data_cloud";

export interface EnterpriseConnectorDescriptor {
  id: string;
  name: string;
  category: ConnectorCategory;
  airGapSafe: boolean;
  requiredEnv: string[];
  description: string;
}

export const ENTERPRISE_CONNECTOR_CATALOG: EnterpriseConnectorDescriptor[] = [
  { id: "mcp-stdio", name: "MCP (stdio)", category: "mcp", airGapSafe: true, requiredEnv: [], description: "Local stdio Model Context Protocol server" },
  { id: "mcp-http", name: "MCP (HTTP/SSE)", category: "mcp", airGapSafe: false, requiredEnv: [], description: "Remote streamable HTTP MCP server" },
  { id: "jira", name: "Jira", category: "ticketing_docs", airGapSafe: false, requiredEnv: ["JIRA_URL", "JIRA_TOKEN"], description: "Jira Cloud & Data Center issue tracking" },
  { id: "linear", name: "Linear", category: "ticketing_docs", airGapSafe: false, requiredEnv: ["LINEAR_API_KEY"], description: "Linear engineering issues & cycles" },
  { id: "servicenow", name: "ServiceNow", category: "ticketing_docs", airGapSafe: false, requiredEnv: ["SERVICENOW_URL", "SERVICENOW_TOKEN"], description: "ITSM tickets & change management" },
  { id: "notion", name: "Notion", category: "ticketing_docs", airGapSafe: false, requiredEnv: ["NOTION_TOKEN"], description: "Knowledge base & spec sync" },
  { id: "confluence", name: "Confluence", category: "ticketing_docs", airGapSafe: false, requiredEnv: ["CONFLUENCE_URL", "CONFLUENCE_TOKEN"], description: "Enterprise documentation wiki" },
  { id: "slack", name: "Slack", category: "messaging_oncall", airGapSafe: false, requiredEnv: ["SLACK_BOT_TOKEN"], description: "Channel alerts & HITL approval threads" },
  { id: "teams", name: "Microsoft Teams", category: "messaging_oncall", airGapSafe: false, requiredEnv: ["TEAMS_WEBHOOK_URL"], description: "Incoming webhook notifications" },
  { id: "pagerduty", name: "PagerDuty", category: "messaging_oncall", airGapSafe: false, requiredEnv: ["PAGERDUTY_ROUTING_KEY"], description: "Incident escalation & on-call alerts" },
  { id: "opsgenie", name: "Opsgenie", category: "messaging_oncall", airGapSafe: false, requiredEnv: ["OPSGENIE_API_KEY"], description: "Alert routing & schedules" },
  { id: "postgres", name: "PostgreSQL", category: "data_cloud", airGapSafe: true, requiredEnv: ["DATABASE_URL"], description: "Relational & pgvector store" },
  { id: "snowflake", name: "Snowflake", category: "data_cloud", airGapSafe: false, requiredEnv: ["SNOWFLAKE_ACCOUNT"], description: "Enterprise cloud data warehouse" },
  { id: "bigquery", name: "BigQuery", category: "data_cloud", airGapSafe: false, requiredEnv: ["GOOGLE_CLOUD_PROJECT"], description: "GCP analytics warehouse" },
  { id: "s3", name: "S3 / Object Storage", category: "data_cloud", airGapSafe: true, requiredEnv: ["AWS_REGION"], description: "S3 or MinIO air-gapped object storage" },
  { id: "kubernetes", name: "Kubernetes", category: "data_cloud", airGapSafe: true, requiredEnv: [], description: "Cluster deployment & probes" },
  { id: "docker", name: "Docker / OCI", category: "data_cloud", airGapSafe: true, requiredEnv: [], description: "Local or private OCI container registry" },
  { id: "github-ci", name: "GitHub / GitLab CI", category: "data_cloud", airGapSafe: false, requiredEnv: ["GITHUB_TOKEN"], description: "PR checks, issues & release gates" },
];

export interface EnterpriseHubAuditRow {
  id: string;
  name: string;
  category: ConnectorCategory;
  declared: boolean;
  airGapSafe: boolean;
  networkAllowed: boolean;
  missingEnv: string[];
  status: "ready" | "blocked_by_network" | "missing_env" | "available";
}

function isHostAllowlisted(endpoint: string, allowlist: string[]): boolean {
  try {
    const parsed = new URL(endpoint);
    if (["127.0.0.1", "localhost", "::1"].includes(parsed.hostname)) return true;
    return allowlist.some((a) => endpoint.startsWith(a) || parsed.hostname === a);
  } catch {
    return false;
  }
}

/**
 * Audits the Universal Enterprise Connector Hub against the project's declared `connectors[]`,
 * `network.mode` / `allowedEndpoints`, and host environment variables (never reads secret values).
 */
export function auditEnterpriseConnectorHub(
  project: LoadedAideProject,
  env: Record<string, string | undefined> = process.env
): { networkMode: string; totalCatalog: number; rows: EnterpriseHubAuditRow[] } {
  const networkMode = project.manifest.network?.mode ?? "closed";
  const allowlist = project.manifest.network?.allowedEndpoints ?? [];
  const declaredList = project.manifest.connectors ?? [];

  const rows: EnterpriseHubAuditRow[] = ENTERPRISE_CONNECTOR_CATALOG.map((desc) => {
    const match = declaredList.find(
      (c) =>
        c.id.toLowerCase() === desc.id ||
        c.type.toLowerCase() === desc.id ||
        c.type.toLowerCase().includes(desc.id.split("-")[0])
    );
    const declared = Boolean(match);
    const endpoint = match?.endpoint;
    const networkAllowed =
      networkMode === "open"
        ? true
        : desc.airGapSafe
        ? true
        : Boolean(endpoint && isHostAllowlisted(endpoint, allowlist));
    const missingEnv = declared
      ? desc.requiredEnv.filter((k) => !env[k] || env[k]!.trim().length === 0)
      : [];

    let status: EnterpriseHubAuditRow["status"] = "available";
    if (declared) {
      if (!networkAllowed) status = "blocked_by_network";
      else if (missingEnv.length > 0) status = "missing_env";
      else status = "ready";
    }

    return {
      id: desc.id,
      name: desc.name,
      category: desc.category,
      declared,
      airGapSafe: desc.airGapSafe,
      networkAllowed,
      missingEnv,
      status,
    };
  });

  return {
    networkMode,
    totalCatalog: ENTERPRISE_CONNECTOR_CATALOG.length,
    rows,
  };
}

import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { assertEndpointAllowed } from "../models/network.js";

export interface SavedHttpRequest {
  id: string;
  name: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  graphqlQuery?: string;
  graphqlVariables?: Record<string, unknown>;
  description?: string;
}

export interface HttpExplorerResult {
  requestId: string;
  url: string;
  method: string;
  status: number;
  ok: boolean;
  latencyMs: number;
  headers: Record<string, string>;
  bodyText: string;
  bodyJson?: unknown;
}

export interface SqlTableSchema {
  tableName: string;
  columns: Array<{ name: string; type: string; nullable: boolean }>;
  rowCountEstimate?: number;
}

function getRequestsDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "requests");
}

export function interpolateVariables(input: string, vars: Record<string, string>): string {
  return input.replace(/\{\{\s*([a-zA-Z0-9_.:-]+)\s*\}\}/g, (_match, key: string) => vars[key] ?? "");
}

export function saveHttpRequest(rootDir: string, req: SavedHttpRequest): string {
  const dir = getRequestsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const safe = req.id.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = path.join(dir, `${safe}.yaml`);
  fs.writeFileSync(filePath, YAML.stringify(req), "utf8");
  return filePath;
}

export function listSavedHttpRequests(rootDir: string): SavedHttpRequest[] {
  const dir = getRequestsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .map((f) => YAML.parse(fs.readFileSync(path.join(dir, f), "utf8")) as SavedHttpRequest)
    .filter((r) => Boolean(r && r.id && r.url));
}

/**
 * Executes a REST or GraphQL request through AIDE's network policy guard.
 */
export async function executeHttpRequest(
  project: LoadedAideProject,
  req: SavedHttpRequest,
  variables: Record<string, string> = {}
): Promise<HttpExplorerResult> {
  const resolvedUrl = interpolateVariables(req.url, variables);
  assertEndpointAllowed(project, resolvedUrl);

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    headers[k] = interpolateVariables(v, variables);
  }

  let bodyStr: string | undefined;
  if (req.graphqlQuery) {
    headers["Content-Type"] ??= "application/json";
    bodyStr = JSON.stringify({ query: req.graphqlQuery, variables: req.graphqlVariables ?? {} });
  } else if (req.body !== undefined && req.method !== "GET") {
    headers["Content-Type"] ??= "application/json";
    bodyStr = typeof req.body === "string" ? interpolateVariables(req.body, variables) : JSON.stringify(req.body);
  }

  const start = Date.now();
  const res = await fetch(resolvedUrl, {
    method: req.graphqlQuery ? "POST" : req.method,
    headers,
    body: bodyStr,
    redirect: "error",
  });
  const latencyMs = Date.now() - start;
  const bodyText = await res.text();
  let bodyJson: unknown;
  try {
    bodyJson = JSON.parse(bodyText);
  } catch {
    bodyJson = undefined;
  }

  const respHeaders: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    respHeaders[k] = v;
  });

  return {
    requestId: req.id,
    url: resolvedUrl,
    method: req.graphqlQuery ? "POST" : req.method,
    status: res.status,
    ok: res.ok,
    latencyMs,
    headers: respHeaders,
    bodyText,
    bodyJson,
  };
}

/**
 * Generates an agent tool wrapper (Python or TypeScript) from a saved API Explorer request.
 */
export function generateToolFromHttpRequest(
  req: SavedHttpRequest,
  language: "python" | "typescript" = "python"
): string {
  const fn = req.id.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase();
  if (language === "typescript") {
    return [
      `// Generated from API Explorer request: ${req.name}`,
      `export async function ${fn}(params: Record<string, unknown> = {}) {`,
      `  const res = await fetch(${JSON.stringify(req.url)}, {`,
      `    method: ${JSON.stringify(req.method)},`,
      `    headers: { "Content-Type": "application/json" },`,
      req.method === "GET" ? `  });` : `    body: JSON.stringify(params),`,
      req.method === "GET" ? `` : `  });`,
      `  return res.json();`,
      `}`,
      ``,
    ]
      .filter((l) => l !== undefined)
      .join("\n");
  }
  return [
    `# Generated from API Explorer request: ${req.name}`,
    `import json, urllib.request`,
    ``,
    `def ${fn}(params: dict | None = None) -> dict:`,
    `    req = urllib.request.Request(`,
    `        ${JSON.stringify(req.url)},`,
    `        data=None if ${JSON.stringify(req.method)} == "GET" else json.dumps(params or {}).encode("utf-8"),`,
    `        headers={"Content-Type": "application/json"},`,
    `        method=${JSON.stringify(req.method)},`,
    `    )`,
    `    with urllib.request.urlopen(req, timeout=15) as resp:`,
    `        return json.loads(resp.read().decode("utf-8"))`,
    ``,
  ].join("\n");
}

/**
 * Parses SQL `CREATE TABLE` DDL statements into structured table schemas for
 * database exploration and Data Contract generation.
 */
export function inspectSqlDdlSchemas(sqlText: string): SqlTableSchema[] {
  const schemas: SqlTableSchema[] = [];
  const tableRegex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([a-zA-Z0-9_.-]+)["`]?\s*\(([\s\S]*?)\);/gi;
  let match: RegExpExecArray | null;
  while ((match = tableRegex.exec(sqlText)) !== null) {
    const tableName = match[1];
    const body = match[2];
    const columns: SqlTableSchema["columns"] = [];
    for (const rawLine of body.split(",")) {
      const line = rawLine.trim();
      if (!line || /^(PRIMARY|FOREIGN|UNIQUE|CONSTRAINT|CHECK|KEY)\b/i.test(line)) continue;
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;
      const name = parts[0].replace(/["`]/g, "");
      const type = parts[1].toUpperCase();
      const nullable = !/\bNOT\s+NULL\b/i.test(line);
      columns.push({ name, type, nullable });
    }
    schemas.push({ tableName, columns });
  }
  return schemas;
}

import fs from "node:fs";
import YAML from "yaml";

export interface GeneratedOpenApiTool {
  id: string;
  method: string;
  path: string;
  summary: string;
  requiresApproval: boolean;
}

export interface OpenApiToolsBundle {
  apiTitle: string;
  baseUrl: string;
  tools: GeneratedOpenApiTool[];
  aideYamlToolsSnippet: string;
  pythonClientStub: string;
}

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

/**
 * Parses an OpenAPI 3.x specification (JSON or YAML) and generates AIDE tool declarations
 * plus a typed Python `requests` client stub ready for agents to call.
 */
export function generateToolsFromOpenApiSpec(specContent: string): OpenApiToolsBundle {
  const trimmed = specContent.trim();
  const doc = (trimmed.startsWith("{") ? JSON.parse(trimmed) : YAML.parse(trimmed)) as {
    info?: { title?: string };
    servers?: Array<{ url?: string }>;
    paths?: Record<string, Record<string, { operationId?: string; summary?: string }>>;
  };

  const apiTitle = doc.info?.title ?? "External API";
  const baseUrl = doc.servers?.[0]?.url ?? "http://127.0.0.1:8080";
  const tools: GeneratedOpenApiTool[] = [];

  for (const [routePath, methods] of Object.entries(doc.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const op = methods?.[method];
      if (!op) continue;
      const rawId =
        op.operationId ??
        `${method}_${routePath.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`;
      const id = rawId.toLowerCase().replace(/[^a-z0-9_]/g, "_");
      tools.push({
        id,
        method: method.toUpperCase(),
        path: routePath,
        summary: op.summary ?? `${method.toUpperCase()} ${routePath}`,
        requiresApproval: method === "delete" || method === "post" || method === "put",
      });
    }
  }

  const aideYamlToolsSnippet = YAML.stringify({
    tools: tools.map((t) => ({
      id: t.id,
      type: "http",
      endpoint: `${baseUrl.replace(/\/$/, "")}${t.path}`,
      description: t.summary,
      requiresApproval: t.requiresApproval,
    })),
  });

  const pyFns = tools.map(
    (t) =>
      `def ${t.id}(base_url: str = ${JSON.stringify(baseUrl)}, payload: dict | None = None) -> dict:\n` +
      `    """${t.summary}"""\n` +
      `    res = requests.request(${JSON.stringify(t.method)}, f"{base_url.rstrip('/')}${t.path}", json=payload, timeout=15)\n` +
      `    res.raise_for_status()\n` +
      `    return res.json() if res.content else {"status": res.status_code}\n`
  );

  const pythonClientStub = [
    `"""Auto-generated AIDE OpenAPI tool stubs for ${apiTitle}."""`,
    "import requests",
    "",
    ...pyFns,
  ].join("\n");

  return { apiTitle, baseUrl, tools, aideYamlToolsSnippet, pythonClientStub };
}

export function generateToolsFromOpenApiFile(specPath: string): OpenApiToolsBundle {
  return generateToolsFromOpenApiSpec(fs.readFileSync(specPath, "utf8"));
}

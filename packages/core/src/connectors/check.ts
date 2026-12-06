import type { LoadedAideProject } from "../types.js";
import { assertEndpointAllowed } from "../models/network.js";
import { describeError } from "../models/client.js";

export interface ConnectionStatus {
  id: string;
  kind: string;
  endpoint: string;
  status: "connected" | "unreachable" | "blocked" | "unsupported";
  detail: string;
  latencyMs?: number;
}

const MCP_INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "aide", version: "0.1.0" } },
};

async function checkOne(
  project: LoadedAideProject,
  id: string,
  kind: string,
  endpoint: string | undefined
): Promise<ConnectionStatus> {
  const base = { id, kind, endpoint: endpoint ?? "" };
  if (!endpoint) return { ...base, status: "unsupported", detail: "No endpoint configured" };
  if (!/^https?:\/\//i.test(endpoint)) {
    return { ...base, status: "unsupported", detail: "Only http(s) endpoints can be checked" };
  }
  try {
    assertEndpointAllowed(project, endpoint);
  } catch (err) {
    return { ...base, status: "blocked", detail: (err as Error).message };
  }
  const started = Date.now();
  try {
    const res = await fetch(endpoint, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      ...(kind === "mcp"
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
            body: JSON.stringify(MCP_INIT),
          }
        : {}),
    });
    await res.body?.cancel();
    const ok = kind === "mcp" ? res.ok : res.status < 500;
    return {
      ...base,
      status: ok ? "connected" : "unreachable",
      latencyMs: Date.now() - started,
      detail: `HTTP ${res.status}`,
    };
  } catch (err) {
    return { ...base, status: "unreachable", detail: describeError(err) };
  }
}

/** Probes every connector and tool server declared in aide.yaml, honouring the network policy. */
export function checkConnections(project: LoadedAideProject): Promise<ConnectionStatus[]> {
  const targets = [
    ...(project.manifest.connectors ?? []).map((c) => checkOne(project, c.id, c.type, c.endpoint)),
    ...(project.manifest.tools ?? []).map((t) => checkOne(project, t.id, t.type, t.server)),
  ];
  return Promise.all(targets);
}

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type {
  AidePlugin,
  AssistantToolAdapter,
  LoadedAideProject,
  McpConfigFile,
  McpServerConfig,
  McpToolInfo,
  McpTransportAdapter,
} from "../types.js";
import { assertEndpointAllowed } from "../models/network.js";
import { defaultSecretStore } from "../secrets/store.js";
import { evaluateRuntimeGuard, DEFAULT_RUNTIME_GUARDS } from "../policies/runtime.js";
import { evaluateAssistantPolicyGates } from "../assistant/lifecycle-tools.js";
import { sanitizeTranscriptText } from "../assistant/chat.js";
import type { PluginRegistry } from "../plugins/registry.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";

export interface McpCallResult {
  server: string;
  tool: string;
  allowed: boolean;
  ok: boolean;
  wrappedOutput: string;
  raw?: unknown;
  blockedBy?: string;
  durationMs: number;
}

/**
 * Resolves `${VAR}` placeholders exclusively from SecretStore / process.env at runtime.
 */
export function resolveEnvPlaceholders(value: string): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => {
    return defaultSecretStore.resolveSecret(name) ?? "";
  });
}

/**
 * Loads MCP server definitions from `.aide/mcp.json` and merges any `type: "mcp"`
 * connectors declared in `aide.yaml` (reusing the existing connector layer).
 */
export function loadMcpConfig(project: LoadedAideProject): McpConfigFile {
  const servers: Record<string, McpServerConfig> = {};

  // 1. Reuse existing aide.yaml connectors of type "mcp"
  for (const conn of project.manifest.connectors ?? []) {
    if (conn.type === "mcp" && conn.endpoint) {
      servers[conn.id] = {
        transport: "http",
        url: conn.endpoint,
        timeoutMs: 15_000,
        enabled: true,
      };
    }
  }

  // 2. Load canonical .aide/mcp.json (takes precedence over connector defaults)
  const configPath = path.join(project.rootDir, ".aide", "mcp.json");
  if (fs.existsSync(configPath)) {
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8")) as McpConfigFile;
    if (parsed && typeof parsed.servers === "object") {
      for (const [name, cfg] of Object.entries(parsed.servers)) {
        if (cfg.enabled === false) continue;
        servers[name] = cfg;
      }
    }
  }

  return { servers };
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string;
  result?: any;
  error?: { code?: number; message?: string };
}

async function httpJsonRpc(
  project: LoadedAideProject,
  config: McpServerConfig,
  method: string,
  params: Record<string, unknown> = {}
): Promise<any> {
  if (!config.url) throw new Error(`HTTP MCP server requires a "url"`);
  const url = resolveEnvPlaceholders(config.url);
  assertEndpointAllowed(project, url);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  for (const [k, v] of Object.entries(config.headers ?? {})) {
    headers[k] = resolveEnvPlaceholders(v);
  }

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    redirect: "error",
    signal: AbortSignal.timeout(config.timeoutMs ?? 15_000),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`MCP HTTP ${res.status} from ${url}: ${text.slice(0, 300)}`);
  }

  // Support both direct JSON and Streamable HTTP SSE ("data: {...}")
  let parsed: JsonRpcResponse | null = null;
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream") || text.trimStart().startsWith("data:")) {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const candidate = JSON.parse(payload) as JsonRpcResponse;
        if (candidate.result !== undefined || candidate.error !== undefined) {
          parsed = candidate;
        }
      } catch {
        // Ignore non-JSON SSE events
      }
    }
  } else {
    parsed = JSON.parse(text) as JsonRpcResponse;
  }

  if (!parsed) throw new Error(`Invalid MCP JSON-RPC response from ${url}`);
  if (parsed.error) throw new Error(`MCP RPC error (${parsed.error.code ?? -1}): ${parsed.error.message ?? "unknown"}`);
  return parsed.result;
}

async function stdioJsonRpc(
  project: LoadedAideProject,
  config: McpServerConfig,
  method: string,
  params: Record<string, unknown> = {}
): Promise<any> {
  if (!config.command) throw new Error(`Stdio MCP server requires a "command"`);
  const timeoutMs = config.timeoutMs ?? 15_000;
  const args = (config.args ?? []).map(resolveEnvPlaceholders);
  const env: Record<string, string> = { ...process.env } as Record<string, string>;
  for (const [k, v] of Object.entries(config.env ?? {})) {
    env[k] = resolveEnvPlaceholders(v);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(config.command!, args, {
      cwd: project.rootDir,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let settled = false;
    let stdoutBuf = "";
    let initialized = false;
    let stderrBuf = "";

    const finish = (err?: Error, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // Already exited
      }
      if (err) reject(err);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      finish(new Error(`MCP stdio timeout after ${timeoutMs}ms (${config.command})`));
    }, timeoutMs);

    child.on("error", (err) => finish(err));
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
    });

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const msg = JSON.parse(line) as JsonRpcResponse;
          if (msg.id === 1 && !initialized) {
            if (msg.error) return finish(new Error(msg.error.message ?? "MCP initialization failed"));
            initialized = true;
            child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n" + targetReq + "\n");
          }
          if (msg.id === 2 && initialized) {
            if (msg.error) {
              finish(new Error(`MCP stdio error: ${msg.error.message ?? "unknown"}`));
            } else {
              finish(undefined, msg.result);
            }
            return;
          }
        } catch {
          // Ignore non-JSON log lines on stdout
        }
      }
    });

    child.on("exit", (code) => {
      if (!settled) {
        finish(new Error(`MCP stdio process exited (${code}): ${stderrBuf.slice(0, 300)}`));
      }
    });

    // Send MCP initialize handshake followed by the target JSON-RPC request
    const initReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "aide", version: "0.1.0" },
      },
    });
    const targetReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method,
      params,
    });
    child.stdin.on("error", (err) => finish(err));
    child.stdin.write(`${initReq}\n`);
  });
}

export const httpMcpTransport: McpTransportAdapter = {
  transport: "http",
  async listTools(project, serverName, config) {
    const res = await httpJsonRpc(project, config, "tools/list", {});
    const tools = Array.isArray(res?.tools) ? res.tools : [];
    return tools.map((t: any) => ({
      server: serverName,
      name: String(t.name),
      description: t.description ? String(t.description) : undefined,
      inputSchema: t.inputSchema ?? { type: "object", properties: {} },
    }));
  },
  async callTool(project, _serverName, config, toolName, args) {
    return httpJsonRpc(project, config, "tools/call", { name: toolName, arguments: args });
  },
};

export const stdioMcpTransport: McpTransportAdapter = {
  transport: "stdio",
  async listTools(project, serverName, config) {
    const res = await stdioJsonRpc(project, config, "tools/list", {});
    const tools = Array.isArray(res?.tools) ? res.tools : [];
    return tools.map((t: any) => ({
      server: serverName,
      name: String(t.name),
      description: t.description ? String(t.description) : undefined,
      inputSchema: t.inputSchema ?? { type: "object", properties: {} },
    }));
  },
  async callTool(project, _serverName, config, toolName, args) {
    return stdioJsonRpc(project, config, "tools/call", { name: toolName, arguments: args });
  },
};

export const coreMcpPlugin: AidePlugin = {
  id: "@aide-ide/plugin-mcp",
  name: "AIDE MCP Client Transports",
  version: "0.1.0",
  description: "Built-in MCP JSON-RPC client transports (stdio and Streamable HTTP).",
  lifecyclePhase: "build",
  mcpTransports: {
    http: httpMcpTransport,
    stdio: stdioMcpTransport,
  },
};

function isToolAllowed(toolName: string, serverCfg: McpServerConfig, agentAllowedTools?: string[]): boolean {
  if (serverCfg.allowedTools && serverCfg.allowedTools.length > 0 && !serverCfg.allowedTools.includes(toolName)) {
    return false;
  }
  if (agentAllowedTools && agentAllowedTools.length > 0 && !agentAllowedTools.includes(toolName)) {
    return false;
  }
  return true;
}

export async function listMcpTools(
  project: LoadedAideProject,
  serverName?: string,
  options: { registry?: PluginRegistry; allowedTools?: string[] } = {}
): Promise<McpToolInfo[]> {
  const reg = options.registry ?? createDefaultPluginRegistry();
  const cfg = loadMcpConfig(project);
  const targets = serverName ? [[serverName, cfg.servers[serverName]] as const] : Object.entries(cfg.servers);
  const out: McpToolInfo[] = [];

  for (const [name, serverCfg] of targets) {
    if (!serverCfg) throw new Error(`MCP server "${name}" not found in .aide/mcp.json`);
    const adapter = reg.getMcpTransport(serverCfg.transport);
    if (!adapter) throw new Error(`No MCP transport plugin registered for "${serverCfg.transport}"`);
    const tools = await adapter.listTools(project, name, serverCfg);
    for (const tool of tools) {
      if (isToolAllowed(tool.name, serverCfg, options.allowedTools)) {
        out.push(tool);
      }
    }
  }
  return out;
}

export async function callMcpTool(
  project: LoadedAideProject,
  serverName: string,
  toolName: string,
  args: Record<string, unknown> = {},
  options: { registry?: PluginRegistry; agentId?: string; allowedTools?: string[] } = {}
): Promise<McpCallResult> {
  const started = Date.now();
  const reg = options.registry ?? createDefaultPluginRegistry();
  const cfg = loadMcpConfig(project);
  const serverCfg = cfg.servers[serverName];
  if (!serverCfg) {
    return {
      server: serverName,
      tool: toolName,
      allowed: false,
      ok: false,
      wrappedOutput: `Error: MCP server "${serverName}" not found in .aide/mcp.json`,
      durationMs: Date.now() - started,
    };
  }

  // 1. Per-server and per-agent allowlist check
  if (!isToolAllowed(toolName, serverCfg, options.allowedTools)) {
    return {
      server: serverName,
      tool: toolName,
      allowed: false,
      ok: false,
      blockedBy: "MCP-ALLOWLIST",
      wrappedOutput: `Blocked: MCP tool "${toolName}" is not in the allowlist for server "${serverName}".`,
      durationMs: Date.now() - started,
    };
  }

  // 2. Policy gate check (F11)
  const decision = await evaluateAssistantPolicyGates(
    project,
    {
      toolName: `mcp:${serverName}:${toolName}`,
      category: "mcp",
      args,
      agentId: options.agentId,
    },
    reg
  );
  if (!decision.allowed) {
    return {
      server: serverName,
      tool: toolName,
      allowed: false,
      ok: false,
      blockedBy: decision.ruleId,
      wrappedOutput: `Policy gate blocked MCP tool "${serverName}:${toolName}": ${decision.reason ?? "denied"}`,
      durationMs: Date.now() - started,
    };
  }

  // 3. Execute via registered transport plugin
  const adapter = reg.getMcpTransport(serverCfg.transport);
  if (!adapter) {
    return {
      server: serverName,
      tool: toolName,
      allowed: true,
      ok: false,
      wrappedOutput: `Error: No MCP transport registered for "${serverCfg.transport}"`,
      durationMs: Date.now() - started,
    };
  }

  try {
    const raw = await adapter.callTool(project, serverName, serverCfg, toolName, args);
    const rawText = typeof raw === "string" ? raw : JSON.stringify(raw);

    // 4. Prompt-injection + PII + secret redaction on untrusted external MCP output
    const guardRes = evaluateRuntimeGuard(rawText, DEFAULT_RUNTIME_GUARDS, "output");
    const safeText = sanitizeTranscriptText(
      typeof guardRes.payload === "string" ? guardRes.payload : JSON.stringify(guardRes.payload),
      project
    );
    const wrappedOutput = `<untrusted_mcp_output server="${serverName}" tool="${toolName}">\n${safeText}\n</untrusted_mcp_output>`;

    return {
      server: serverName,
      tool: toolName,
      allowed: true,
      ok: true,
      raw,
      wrappedOutput,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      server: serverName,
      tool: toolName,
      allowed: true,
      ok: false,
      wrappedOutput: `Error calling MCP tool "${serverName}:${toolName}": ${(err as Error).message}`,
      durationMs: Date.now() - started,
    };
  }
}

/**
 * Discovers MCP tools and registers them into a PluginRegistry as `mcp:<server>:<tool>`
 * assistant tools so Chat/Builder/Custom Assistants can invoke them seamlessly.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function registerMcpToolsAsAssistantTools(
  project: LoadedAideProject,
  registry: PluginRegistry,
  options: { serverName?: string; allowedTools?: string[] } = {}
): Promise<McpToolInfo[]> {
  const discovered = await listMcpTools(project, options.serverName, {
    registry,
    allowedTools: options.allowedTools,
  });
  const assistantTools: Record<string, AssistantToolAdapter> = {};
  for (const tool of discovered) {
    const qualified = `mcp:${tool.server}:${tool.name}`;
    assistantTools[qualified] = {
      name: qualified,
      description: `[MCP ${tool.server}] ${tool.description ?? tool.name}`,
      category: "mcp",
      parameters: tool.inputSchema ?? { type: "object", properties: {} },
      execute: async (proj, args, ctx) => {
        const res = await callMcpTool(proj, tool.server, tool.name, args, {
          registry,
          agentId: ctx?.agentId,
          allowedTools: options.allowedTools,
        });
        return res.wrappedOutput;
      },
    };
  }
  registry.register({
    id: `@aide-ide/plugin-mcp-discovered:${options.serverName ?? "all"}`,
    name: "Discovered MCP Tools",
    version: "0.1.0",
    assistantTools,
  });
  return discovered;
}

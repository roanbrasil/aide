import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { validateAideProject } from "../project/validator.js";
import { scanProjectOwaspRulePacks, runCiComplianceGate, generateSignedEvidenceBundle } from "../governance/owasp-bom-ci.js";
import { analyzeBlastRadius } from "../devex/mobile-voice-git.js";

// ---------------------------------------------------------------------------
// 1. MCP Inspector (2026-07-28 Spec) & AIDE MCP Server Bridge (#39, #29)
// ---------------------------------------------------------------------------

export const MCP_SPEC_VERSION = "2026-07-28" as const;

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerManifest {
  protocolVersion: string;
  serverInfo: { name: string; version: string };
  capabilities: {
    tools: { listChanged: boolean };
    resources: { subscribe: boolean };
    elicitation?: boolean;
  };
  tools: McpToolSpec[];
}

export function buildAideMcpServerManifest(): McpServerManifest {
  return {
    protocolVersion: MCP_SPEC_VERSION,
    serverInfo: { name: "aide-mcp-server", version: "1.0.0" },
    capabilities: {
      tools: { listChanged: true },
      resources: { subscribe: true },
      elicitation: true,
    },
    tools: [
      {
        name: "aide_validate",
        description: "Validate an AIDE project manifest and all YAML schemas",
        inputSchema: { type: "object", properties: { projectDir: { type: "string" } } },
      },
      {
        name: "aide_owasp_scan",
        description: "Scan project code against versioned OWASP LLM & Agentic Top 10 rule packs",
        inputSchema: { type: "object", properties: { projectDir: { type: "string" } } },
      },
      {
        name: "aide_ci_gate",
        description: "Run the AIDE CI compliance gate (schema + OWASP + env hygiene)",
        inputSchema: { type: "object", properties: { projectDir: { type: "string" } } },
      },
      {
        name: "aide_blast_radius",
        description: "Compute direct & transitive dependents and recommended tests for a changed file",
        inputSchema: {
          type: "object",
          required: ["targetFile"],
          properties: { targetFile: { type: "string" } },
        },
      },
    ],
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function validateMcpManifest2026(manifest: Partial<McpServerManifest>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (manifest.protocolVersion !== MCP_SPEC_VERSION) {
    errors.push(`Expected protocolVersion "${MCP_SPEC_VERSION}", got "${String(manifest.protocolVersion ?? "")}"`);
  }
  if (!manifest.serverInfo?.name || !manifest.serverInfo?.version) {
    errors.push("Missing serverInfo.name or serverInfo.version");
  }
  if (!Array.isArray(manifest.tools)) {
    errors.push("Missing tools array");
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Handles a real JSON-RPC 2.0 MCP request against AIDE's built-in toolset (#29, #39).
 */
export function handleAideMcpJsonRpc(
  projectDir: string,
  rpc: { jsonrpc?: string; id?: unknown; method: string; params?: Record<string, unknown> }
): Record<string, unknown> {
  const id = rpc.id ?? 1;
  const manifest = buildAideMcpServerManifest();
  if (rpc.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: manifest.protocolVersion,
        serverInfo: manifest.serverInfo,
        capabilities: manifest.capabilities,
      },
    };
  }
  if (rpc.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: manifest.tools } };
  }
  if (rpc.method === "tools/call") {
    const name = String(rpc.params?.name ?? "");
    const args = (rpc.params?.arguments ?? {}) as Record<string, unknown>;
    const dir = typeof args.projectDir === "string" ? path.resolve(args.projectDir) : path.resolve(projectDir);
    if (name === "aide_validate") return { jsonrpc: "2.0", id, result: validateAideProject(dir) };
    if (name === "aide_owasp_scan") return { jsonrpc: "2.0", id, result: scanProjectOwaspRulePacks(dir) };
    if (name === "aide_ci_gate") return { jsonrpc: "2.0", id, result: runCiComplianceGate(dir) };
    if (name === "aide_blast_radius") {
      return { jsonrpc: "2.0", id, result: analyzeBlastRadius(dir, String(args.targetFile ?? "")) };
    }
    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown MCP tool "${name}"` } };
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unsupported MCP method "${rpc.method}"` } };
}

// ---------------------------------------------------------------------------
// 2. Debug Data Pinning & Re-Run From Any Step (#38)
// ---------------------------------------------------------------------------

export interface PinnedStepRecord {
  nodeId: string;
  output: unknown;
  pinnedAt: string;
  note?: string;
}

function pinsPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "debug", "pins.json");
}

export function listPinnedSteps(rootDir: string): Record<string, PinnedStepRecord> {
  const file = pinsPath(rootDir);
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, PinnedStepRecord>;
  } catch {
    return {};
  }
}

export function pinStepOutput(
  rootDir: string,
  nodeId: string,
  output: unknown,
  note?: string
): PinnedStepRecord {
  const pins = listPinnedSteps(rootDir);
  const rec: PinnedStepRecord = { nodeId, output, pinnedAt: new Date().toISOString(), note };
  pins[nodeId] = rec;
  const file = pinsPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(pins, null, 2), "utf8");
  return rec;
}

export function clearPinnedStep(rootDir: string, nodeId: string): boolean {
  const pins = listPinnedSteps(rootDir);
  if (!(nodeId in pins)) return false;
  delete pins[nodeId];
  fs.writeFileSync(pinsPath(rootDir), JSON.stringify(pins, null, 2), "utf8");
  return true;
}

/**
 * Replays a sequence of named step handlers, substituting pinned outputs for frozen
 * upstream steps and executing real handlers from `fromStepId` onward (#38).
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function replayStepsWithPins(
  rootDir: string,
  steps: Array<{ id: string; run: (state: Record<string, unknown>) => Promise<unknown> | unknown }>,
  opts: { fromStepId?: string; initialState?: Record<string, unknown> } = {}
): Promise<{
  state: Record<string, unknown>;
  trace: Array<{ id: string; source: "pinned" | "executed"; output: unknown }>;
}> {
  const pins = listPinnedSteps(rootDir);
  const state: Record<string, unknown> = { ...(opts.initialState ?? {}) };
  const trace: Array<{ id: string; source: "pinned" | "executed"; output: unknown }> = [];
  let reachedStart = !opts.fromStepId;

  for (const s of steps) {
    if (s.id === opts.fromStepId) reachedStart = true;
    if (!reachedStart && s.id in pins) {
      state[s.id] = pins[s.id].output;
      trace.push({ id: s.id, source: "pinned", output: pins[s.id].output });
    } else if (reachedStart || !(s.id in pins)) {
      const out = await s.run(state);
      state[s.id] = out;
      trace.push({ id: s.id, source: "executed", output: out });
    }
  }
  return { state, trace };
}

// ---------------------------------------------------------------------------
// 3. Secure Remote Access via Cloudflare Tunnel (#42)
// ---------------------------------------------------------------------------

export interface CloudflareTunnelProbe {
  installed: boolean;
  version?: string;
}

export function probeCloudflared(): CloudflareTunnelProbe {
  const res = spawnSync("cloudflared", ["--version"], { encoding: "utf8", timeout: 3000 });
  if (res.status === 0) {
    return { installed: true, version: (res.stdout || res.stderr).trim().split("\n")[0] };
  }
  return { installed: false };
}

export function buildCloudflareTunnelSpec(localPort = 4310): {
  command: string;
  args: string[];
  localUrl: string;
  requiresSessionToken: true;
} {
  const localUrl = `http://127.0.0.1:${localPort}`;
  return {
    command: "cloudflared",
    args: ["tunnel", "--url", localUrl, "--no-autoupdate"],
    localUrl,
    requiresSessionToken: true,
  };
}

// ---------------------------------------------------------------------------
// 4. Two-Way External AI Governance Connector (NIST AI RMF / EU AI Act) (#55)
// ---------------------------------------------------------------------------

export interface ExternalGovernanceAttestation {
  attestationId: string;
  platform: string;
  framework: "NIST-AI-RMF" | "EU-AI-ACT" | "ISO-42001";
  status: "approved" | "conditional" | "rejected";
  reviewer: string;
  issuedAt: string;
  expiresAt?: string;
  evidenceSha256: string;
}

export function exportGovernanceSyncPayload(
  rootDir: string,
  framework: ExternalGovernanceAttestation["framework"] = "EU-AI-ACT"
) {
  const evidence = generateSignedEvidenceBundle(rootDir);
  return {
    schema: "aide-governance-sync/v1",
    framework,
    exportedAt: new Date().toISOString(),
    project: evidence.projectName,
    evidenceSha256: evidence.bundleSha256,
    owaspPassed: evidence.owaspSummary.passed,
    componentCount: evidence.components.length,
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function importGovernanceAttestation(rootDir: string, att: ExternalGovernanceAttestation): string {
  const dir = path.join(path.resolve(rootDir), ".aide", "governance", "attestations");
  fs.mkdirSync(dir, { recursive: true });
  const safe = att.attestationId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const file = path.join(dir, `${safe}.json`);
  fs.writeFileSync(file, JSON.stringify(att, null, 2), "utf8");
  return file;
}

// ---------------------------------------------------------------------------
// 5. Client System Discovery Scanner & Contract Map Generator (#28)
// ---------------------------------------------------------------------------

export interface DiscoveredSystemMap {
  scannedFiles: number;
  httpEndpoints: Array<{ method: string; path: string; file: string }>;
  sqlTables: Array<{ table: string; file: string }>;
  outputFile: string;
}

const DISC_SKIP = new Set([".git", "node_modules", "dist", "target", ".aide", "__pycache__", "site"]);

function walkDiscoverFiles(root: string, dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (DISC_SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkDiscoverFiles(root, full, out);
    else if (/\.(py|ts|js|sql)$/i.test(e.name)) {
      out.push(path.relative(root, full).replace(/\\/g, "/"));
    }
  }
}

export function scanClientSystemDiscovery(rootDir: string): DiscoveredSystemMap {
  const root = path.resolve(rootDir);
  const files: string[] = [];
  walkDiscoverFiles(root, root, files);

  const httpEndpoints: DiscoveredSystemMap["httpEndpoints"] = [];
  const sqlTables: DiscoveredSystemMap["sqlTables"] = [];

  const pyRouteRe = /@(?:app|router)\.(get|post|put|delete|patch)\s*\(\s*["']([^"']+)["']/gi;
  const jsRouteRe = /\b(?:app|router)\.(get|post|put|delete|patch)\s*\(\s*["']([^"']+)["']/gi;
  const sqlTableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?/gi;

  for (const rel of files) {
    const content = fs.readFileSync(path.join(root, rel), "utf8");
    let m: RegExpExecArray | null;
    if (rel.endsWith(".py")) {
      while ((m = pyRouteRe.exec(content)) !== null) {
        httpEndpoints.push({ method: m[1].toUpperCase(), path: m[2], file: rel });
      }
    } else if (rel.endsWith(".ts") || rel.endsWith(".js")) {
      while ((m = jsRouteRe.exec(content)) !== null) {
        httpEndpoints.push({ method: m[1].toUpperCase(), path: m[2], file: rel });
      }
    }
    while ((m = sqlTableRe.exec(content)) !== null) {
      sqlTables.push({ table: m[1], file: rel });
    }
  }

  const outputFile = path.join(root, ".aide", "discovery", "system-map.yaml");
  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(
    outputFile,
    YAML.stringify({
      apiVersion: "aide/v1",
      kind: "DiscoveryMap",
      scannedAt: new Date().toISOString(),
      httpEndpoints,
      sqlTables,
    }),
    "utf8"
  );

  return { scannedFiles: files.length, httpEndpoints, sqlTables, outputFile };
}

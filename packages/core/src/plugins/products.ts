import { artifacts, artifactTool } from "./artifacts.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AidePlugin, AssistantToolAdapter } from "../types.js";

const services = [
  ["chaski", "Chaski", "db_stats", "/v1/db/stats", "Read semantic database statistics"],
  ["ayllu", "Ayllu", "status", "/v1/status", "Inspect Ayllu multi-agent coordination status"],
  ["anp", "AI-Native-Protocol", "agent_card", "/.well-known/anp.json", "Read AI-Native-Protocol (ANP) agent descriptor"],
  ["ai_security_shield", "AI Security Shield", "key_status", "/v1/shield/keys/status", "Inspect key rotation status"],
  ["svalba", "Svalba", "cache_stats", "/api/ai/cache/stats", "Inspect AI cache statistics"],
  ["tempera", "Têmpera", "algorithms", "/api/v1/algorithms", "List training algorithms"],
  ["sinew", "Sinew Scope", "metrics", "/api/metrics", "Inspect agent execution metrics"],
  ["khipa", "Khipa", "health", "/healthz", "Check process reachability only"],
  ["urdime", "Urdime", "search", "/v1/search", "Search enterprise documents as the configured principal"],
] as const;

function plugin(id: string, name: string, tool: AssistantToolAdapter): AidePlugin {
  return { id: "@aide-ide/plugin-" + id.replaceAll("_", "-"), name, version: "0.1.0",
    assistantTools: { [tool.name]: tool } };
}

export async function boundedText(response: Response, maxBytes = 16384): Promise<string> {
  if (!response.ok) throw new Error("Service returned HTTP " + response.status);
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks).toString("utf8");
      size += value.length;
      if (size > maxBytes) throw new Error(`Service response exceeds ${Math.round(maxBytes / 1024)} KiB`);
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
}

/** Accepts only an HTTPS origin or a loopback HTTP origin, without credentials or path. */
export function trustedOrigin(base: string, variable: string): URL {
  const url = new URL(base);
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      !(url.protocol === "https:" || (local && url.protocol === "http:"))) {
    throw new Error(variable + " must be an HTTPS origin or loopback HTTP origin");
  }
  return url;
}

export function productPlugins(env = process.env): AidePlugin[] {
  const plugins: AidePlugin[] = [];
  for (const [id, name, action, route, description] of services) {
    const prefix = "AIDE_" + id.toUpperCase();
    const base = env[prefix + "_URL"];
    if (!base) continue;
    const search = id === "urdime";
    plugins.push(plugin(id, name, {
      name: id + "_" + action, description, category: "read",
      parameters: { type: "object", additionalProperties: false,
        properties: search ? { query: { type: "string", maxLength: 500 } } : {},
        required: search ? ["query"] : [] },
      async execute(_, args) {
        const url = trustedOrigin(base, prefix + "_URL");
        url.pathname = route;
        const headers = new Headers();
        const token = env[prefix + "_TOKEN"];
        if (token) headers.set("Authorization", "Bearer " + token);
        let body: string | undefined;
        if (search) {
          const user = env.AIDE_URDIME_USER;
          if (!user || typeof args.query !== "string" || !args.query.trim() || args.query.length > 500)
            throw new Error("Urdime requires AIDE_URDIME_USER and a query of 1–500 characters");
          headers.set("X-Urdime-User", user);
          headers.set("Content-Type", "application/json");
          body = JSON.stringify({ query: args.query, limit: 5 });
        }
        const result = await boundedText(await fetch(url, {
          headers, body, method: search ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(5000),
        }));
        return id === "khipa" ? "Khipa is reachable" : result;
      },
    }));
  }
  const root = env.AIDE_AGENTIC_DESIGN_PATTERNS_DIR;
  if (root) {
    const guides = ["FAILURE-MAP", "PRODUCTION-PLAYBOOK", "RAG-AND-CONTEXT-GUIDE", "AI-THREAT-MODELING-GUIDE"];
    plugins.push(plugin("agentic_design_patterns", "Agentic Design Patterns", {
      name: "agentic_design_patterns_guide", category: "read", description: "Read a local design guide excerpt",
      parameters: { type: "object", properties: { guide: { type: "string", enum: guides } }, required: ["guide"] },
      async execute(_, { guide }) {
        if (typeof guide !== "string" || !guides.includes(guide)) throw new Error("Unknown guide");
        return (await readFile(join(root, "patterns", guide + ".md"), "utf8")).slice(0, 8000);
      },
    }));
  }
  for (const [id, name, action, description, search] of artifacts) {
    const path = env["AIDE_" + id.toUpperCase() + "_FILE"];
    if (path) plugins.push(plugin(id, name, artifactTool(path, action, description, search)));
  }
  return plugins;
}

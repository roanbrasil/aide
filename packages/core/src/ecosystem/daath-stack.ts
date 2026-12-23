import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import { trustedOrigin } from "../plugins/products.js";

// ===========================================================================
// 1. AYLLU — Multi-Agent Discussion, Debate, Routing & Shared Memory Hub
// ===========================================================================

export interface AylluMessage {
  id: string;
  sender: string;
  role: "architect" | "developer" | "reviewer" | "qa" | "coordinator" | "user";
  content: string;
  timestamp: string;
}

export interface AylluDiscussion {
  id: string;
  topic: string;
  status: "open" | "resolved";
  createdAt: string;
  participants: string[];
  messages: AylluMessage[];
}

export interface AylluMemoryFact {
  id: string;
  key: string;
  value: string;
  tags: string[];
  author: string;
  createdAt: string;
}

function aylluDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "ayllu");
}

export function startAylluDiscussion(
  rootDir: string,
  input: { topic: string; participants?: string[]; openingMessage?: string; author?: string }
): AylluDiscussion {
  const dir = path.join(aylluDir(rootDir), "discussions");
  fs.mkdirSync(dir, { recursive: true });
  const id = `ayllu_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const now = new Date().toISOString();
  const disc: AylluDiscussion = {
    id,
    topic: input.topic.trim(),
    status: "open",
    createdAt: now,
    participants: input.participants?.length ? input.participants : ["architect", "developer", "qa"],
    messages: input.openingMessage
      ? [
          {
            id: `msg_${crypto.randomBytes(3).toString("hex")}`,
            sender: input.author ?? "coordinator",
            role: "coordinator",
            content: input.openingMessage,
            timestamp: now,
          },
        ]
      : [],
  };
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(disc, null, 2), "utf8");
  return disc;
}

export function postAylluMessage(
  rootDir: string,
  discussionId: string,
  input: { sender: string; role?: AylluMessage["role"]; content: string }
): AylluDiscussion {
  const file = path.join(aylluDir(rootDir), "discussions", `${discussionId.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`);
  if (!fs.existsSync(file)) throw new Error(`Ayllu discussion "${discussionId}" not found`);
  const disc = JSON.parse(fs.readFileSync(file, "utf8")) as AylluDiscussion;
  disc.messages.push({
    id: `msg_${crypto.randomBytes(3).toString("hex")}`,
    sender: input.sender,
    role: input.role ?? "developer",
    content: input.content,
    timestamp: new Date().toISOString(),
  });
  if (!disc.participants.includes(input.sender)) disc.participants.push(input.sender);
  fs.writeFileSync(file, JSON.stringify(disc, null, 2), "utf8");
  return disc;
}

export function listAylluDiscussions(rootDir: string): AylluDiscussion[] {
  const dir = path.join(aylluDir(rootDir), "discussions");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as AylluDiscussion)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function rememberAylluFact(
  rootDir: string,
  input: { key: string; value: string; tags?: string[]; author?: string }
): AylluMemoryFact {
  const file = path.join(aylluDir(rootDir), "memory.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fact: AylluMemoryFact = {
    id: `mem_${crypto.randomBytes(4).toString("hex")}`,
    key: input.key.trim(),
    value: input.value.trim(),
    tags: input.tags ?? [],
    author: input.author ?? "aide",
    createdAt: new Date().toISOString(),
  };
  fs.appendFileSync(file, JSON.stringify(fact) + "\n", "utf8");
  return fact;
}

export function recallAylluFacts(rootDir: string, query: string): AylluMemoryFact[] {
  const file = path.join(aylluDir(rootDir), "memory.jsonl");
  if (!fs.existsSync(file)) return [];
  const q = query.trim().toLowerCase();
  const facts: AylluMemoryFact[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const f = JSON.parse(line) as AylluMemoryFact;
      const hay = `${f.key} ${f.value} ${f.tags.join(" ")}`.toLowerCase();
      if (!q || hay.includes(q)) facts.push(f);
    } catch {
      // skip malformed
    }
  }
  return facts.reverse();
}

export function routeAylluWork(taskDescription: string): {
  recommendedRole: AylluMessage["role"];
  driver: "aide-slm" | "claude" | "codex" | "gemini";
  rationale: string;
} {
  const low = taskDescription.toLowerCase();
  if (/architect|design|schema|contract|protocol|anp/.test(low)) {
    return { recommendedRole: "architect", driver: "claude", rationale: "Architecture/protocol design routed to Architect." };
  }
  if (/test|qa|eval|security|owasp|audit/.test(low)) {
    return { recommendedRole: "qa", driver: "gemini", rationale: "Verification/security task routed to QA." };
  }
  if (/quick|typo|format|summary|classify/.test(low)) {
    return { recommendedRole: "developer", driver: "aide-slm", rationale: "Lightweight task routed to local zero-egress AIDE-SLM." };
  }
  return { recommendedRole: "developer", driver: "codex", rationale: "Implementation task routed to Developer." };
}

// ===========================================================================
// 2. CHASKI — Semantic Database Connector & Local Zero-Setup Collection Store
// ===========================================================================

export interface ChaskiDocument {
  id: string;
  collection: string;
  text: string;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

export interface ChaskiQueryHit {
  id: string;
  collection: string;
  score: number;
  text: string;
  metadata: Record<string, unknown>;
}

function chaskiStorePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "chaski", "collections.json");
}

function loadChaskiDocs(rootDir: string): ChaskiDocument[] {
  const file = chaskiStorePath(rootDir);
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as ChaskiDocument[];
  } catch {
    return [];
  }
}

export function chaskiUpsertDocument(
  rootDir: string,
  input: { id?: string; collection: string; text: string; metadata?: Record<string, unknown> }
): ChaskiDocument {
  const docs = loadChaskiDocs(rootDir);
  const id = input.id?.trim() || `chk_${crypto.randomBytes(4).toString("hex")}`;
  const doc: ChaskiDocument = {
    id,
    collection: input.collection.trim() || "default",
    text: input.text,
    metadata: input.metadata ?? {},
    updatedAt: new Date().toISOString(),
  };
  const next = docs.filter((d) => !(d.id === doc.id && d.collection === doc.collection));
  next.push(doc);
  const file = chaskiStorePath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), "utf8");
  return doc;
}

export function chaskiSemanticQuery(
  rootDir: string,
  input: { collection?: string; query: string; limit?: number }
): ChaskiQueryHit[] {
  const docs = loadChaskiDocs(rootDir).filter((d) => !input.collection || d.collection === input.collection);
  const terms = input.query
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const limit = Math.max(1, Math.min(input.limit ?? 5, 50));

  return docs
    .map((d) => {
      const low = d.text.toLowerCase();
      let hits = 0;
      for (const t of terms) if (low.includes(t)) hits++;
      const score = terms.length > 0 ? Number((hits / terms.length).toFixed(3)) : 0;
      return { id: d.id, collection: d.collection, score, text: d.text, metadata: d.metadata };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function getChaskiStats(rootDir: string, env = process.env): Promise<{
  mode: "remote" | "local";
  collections: Record<string, number>;
  totalDocuments: number;
  remoteStats?: unknown;
}> {
  const docs = loadChaskiDocs(rootDir);
  const collections: Record<string, number> = {};
  for (const d of docs) collections[d.collection] = (collections[d.collection] ?? 0) + 1;

  if (env.AIDE_CHASKI_URL) {
    try {
      const url = trustedOrigin(env.AIDE_CHASKI_URL, "AIDE_CHASKI_URL");
      url.pathname = "/v1/db/stats";
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        return { mode: "remote", collections, totalDocuments: docs.length, remoteStats: await res.json() };
      }
    } catch {
      // fall back cleanly to local store stats
    }
  }
  return { mode: "local", collections, totalDocuments: docs.length };
}

// ===========================================================================
// 3. AI-NATIVE-PROTOCOL (ANP) — Agent DID Card, Discovery & Signed Envelopes
// ===========================================================================

export const ANP_PROTOCOL_VERSION = "anp/1.0" as const;

export interface AnpAgentCard {
  protocol: typeof ANP_PROTOCOL_VERSION;
  did: string;
  name: string;
  description: string;
  capabilities: string[];
  protocolsSupported: Array<"anp/1.0" | "mcp/2026-07-28" | "a2a/1.0" | "a2ui/v1">;
  endpoints: {
    inbox: string;
    mcp: string;
    health: string;
  };
  issuedAt: string;
}

export interface AnpEnvelope {
  protocol: typeof ANP_PROTOCOL_VERSION;
  messageId: string;
  fromDid: string;
  toDid: string;
  intent: string;
  payload: Record<string, unknown>;
  timestamp: string;
  signature: string;
}

export function buildAnpAgentCard(input: {
  projectName: string;
  description?: string;
  baseUrl?: string;
  capabilities?: string[];
}): AnpAgentCard {
  const slug = input.projectName.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "aide-agent";
  const base = (input.baseUrl ?? "http://127.0.0.1:4310").replace(/\/$/, "");
  return {
    protocol: ANP_PROTOCOL_VERSION,
    did: `did:aide:${slug}`,
    name: input.projectName,
    description: input.description ?? `AI-Native-Protocol agent hosted by AIDE (${slug})`,
    capabilities: input.capabilities ?? ["ayllu.collaborate", "chaski.semantic_query", "aide.validate", "aide.ci_gate"],
    protocolsSupported: ["anp/1.0", "mcp/2026-07-28", "a2a/1.0", "a2ui/v1"],
    endpoints: {
      inbox: `${base}/api/ecosystem/anp/envelope`,
      mcp: `${base}/api/mcp/rpc`,
      health: `${base}/healthz`,
    },
    issuedAt: new Date().toISOString(),
  };
}

export function createAnpEnvelope(input: {
  fromDid: string;
  toDid: string;
  intent: string;
  payload: Record<string, unknown>;
  signingSecret: string;
}): AnpEnvelope {
  const messageId = `anp_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const timestamp = new Date().toISOString();
  const canonical = JSON.stringify({
    protocol: ANP_PROTOCOL_VERSION,
    messageId,
    fromDid: input.fromDid,
    toDid: input.toDid,
    intent: input.intent,
    payload: input.payload,
    timestamp,
  });
  const signature = crypto.createHmac("sha256", input.signingSecret).update(canonical).digest("hex");
  return {
    protocol: ANP_PROTOCOL_VERSION,
    messageId,
    fromDid: input.fromDid,
    toDid: input.toDid,
    intent: input.intent,
    payload: input.payload,
    timestamp,
    signature,
  };
}

export function verifyAnpEnvelope(envelope: AnpEnvelope, signingSecret: string): { valid: boolean; reason?: string } {
  if (envelope.protocol !== ANP_PROTOCOL_VERSION) {
    return { valid: false, reason: `Unsupported ANP protocol "${String(envelope.protocol)}"` };
  }
  const canonical = JSON.stringify({
    protocol: envelope.protocol,
    messageId: envelope.messageId,
    fromDid: envelope.fromDid,
    toDid: envelope.toDid,
    intent: envelope.intent,
    payload: envelope.payload,
    timestamp: envelope.timestamp,
  });
  const expected = crypto.createHmac("sha256", signingSecret).update(canonical).digest("hex");
  const a = Buffer.from(envelope.signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "Invalid ANP envelope HMAC signature" };
  }
  return { valid: true };
}

// ===========================================================================
// 4. IDEA-TO-PROJECT FULL-STACK GENERATOR (AIDE + Ayllu + Chaski + ANP)
// ===========================================================================

export interface IdeaScaffoldResult {
  projectDir: string;
  projectName: string;
  filesCreated: string[];
  anpDid: string;
}

/**
 * Turns any plain-language project idea into a complete, schema-valid AIDE project
 * pre-wired with Ayllu multi-agent charter, Chaski semantic collection schema,
 * AI-Native-Protocol (ANP) DID agent card, OWASP-clean Python agent, policy & evals.
 */
export function scaffoldProjectFromIdea(input: {
  idea: string;
  targetDir: string;
  projectName?: string;
}): IdeaScaffoldResult {
  const root = path.resolve(input.targetDir);
  const derivedName = (
    input.projectName ??
    input.idea
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 36)
  ) || "aide-idea-project";

  const files: Array<[string, string]> = [];

  const manifest = {
    apiVersion: "aide/v1",
    name: derivedName,
    version: "0.1.0",
    description: input.idea.trim(),
    network: { mode: "closed" },
    models: [
      { id: "local-slm", provider: "local", model: "aide-slm:latest", role: "chat" },
    ],
    agents: [
      { id: "main-agent", name: `${derivedName} Agent`, entry: "agents/main_agent.py", runtime: "python", model: "local-slm" },
    ],
  };
  files.push(["aide.yaml", YAML.stringify(manifest)]);

  files.push([
    "agents/main_agent.py",
    `# Auto-generated by AIDE Idea-to-Project Studio\n# Idea: ${input.idea.trim()}\n\ndef intake(state):\n    return {"query": state.get("query", ""), "status": "received"}\n\ndef respond(state):\n    return {"answer": f"Processed locally via AIDE+Ayllu+Chaski+ANP: {state.get('query', '')}", "ok": True}\n`,
  ]);

  files.push([
    "policies/safety.yaml",
    YAML.stringify({
      apiVersion: "aide/v1",
      id: "default-safety",
      name: "Default Safety & Secret Guardrails",
      rules: [
        { id: "no-secrets", severity: "error", type: "forbidden_pattern", patterns: ["sk-[A-Za-z0-9]{20,}"] },
      ],
    }),
  ]);

  files.push([
    "datasets/smoke.jsonl",
    JSON.stringify({ id: "basic_ok", input: { query: "hello" }, expected: { ok: true } }) + "\n",
  ]);

  files.push([
    "evals/smoke.yaml",
    YAML.stringify({
      apiVersion: "aide/v1",
      id: "smoke",
      name: "Idea Smoke Evaluation",
      agent: "main-agent",
      dataset: "datasets/smoke.jsonl",
      passThreshold: 1,
      assertions: [
        { id: "no-pii", type: "no_pii_leak" },
      ],
    }),
  ]);

  const card = buildAnpAgentCard({ projectName: derivedName, description: input.idea.trim() });
  files.push([".aide/anp/agent-card.json", JSON.stringify(card, null, 2)]);

  files.push([
    ".aide/ayllu/charter.json",
    JSON.stringify(
      {
        project: derivedName,
        idea: input.idea.trim(),
        roles: ["architect", "developer", "reviewer", "qa"],
        consensusThresholdPct: 67,
      },
      null,
      2
    ),
  ]);

  files.push([
    ".aide/chaski/schema.json",
    JSON.stringify(
      {
        collections: [
          { name: "knowledge", description: `Semantic documents for ${derivedName}`, embeddingModel: "bge-m3" },
          { name: "decisions", description: "Ayllu architecture & consensus records", embeddingModel: "bge-m3" },
        ],
      },
      null,
      2
    ),
  ]);

  files.push([
    "README.md",
    `# ${derivedName}\n\n> Generated from idea with **AIDE + Ayllu + Chaski + AI-Native-Protocol (ANP)**.\n\n## Idea\n${input.idea.trim()}\n\n## Quick Start\n\`\`\`bash\naide validate --project .\naide ci-gate --project .\naide studio --project .\n\`\`\`\n`,
  ]);

  const filesCreated: string[] = [];
  for (const [rel, content] of files) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
    filesCreated.push(rel);
  }

  return {
    projectDir: root,
    projectName: derivedName,
    filesCreated,
    anpDid: card.did,
  };
}

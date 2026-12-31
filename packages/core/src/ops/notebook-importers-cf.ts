import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

// ---------------------------------------------------------------------------
// 4. Source-Grounded Research Notebook (NotebookLM-Style, 100% Local) (#49)
// ---------------------------------------------------------------------------

export interface ResearchSourceChunk {
  sourcePath: string;
  startLine: number;
  endLine: number;
  text: string;
}

export interface ResearchNotebook {
  id: string;
  title: string;
  createdAt: string;
  sources: string[];
  chunks: ResearchSourceChunk[];
}

export interface GroundedAnswerHit {
  citation: string;
  score: number;
  excerpt: string;
}

function notebookPath(rootDir: string, id: string): string {
  const safe = id.replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(path.resolve(rootDir), ".aide", "research-notebooks", `${safe}.json`);
}

export function createResearchNotebook(
  rootDir: string,
  input: { id: string; title: string; sourceFiles: string[] }
): ResearchNotebook {
  const root = path.resolve(rootDir);
  const chunks: ResearchSourceChunk[] = [];
  const sources: string[] = [];

  for (const rel of input.sourceFiles) {
    const abs = path.resolve(root, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const normRel = path.relative(root, abs).replace(/\\/g, "/");
    sources.push(normRel);
    const lines = fs.readFileSync(abs, "utf8").split("\n");
    const step = 12;
    for (let i = 0; i < lines.length; i += step) {
      const slice = lines.slice(i, i + step).join("\n").trim();
      if (!slice) continue;
      chunks.push({
        sourcePath: normRel,
        startLine: i + 1,
        endLine: Math.min(lines.length, i + step),
        text: slice,
      });
    }
  }

  const nb: ResearchNotebook = {
    id: input.id.replace(/[^a-zA-Z0-9._-]/g, "_"),
    title: input.title,
    createdAt: new Date().toISOString(),
    sources,
    chunks,
  };
  const file = notebookPath(root, nb.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(nb, null, 2), "utf8");
  return nb;
}

export function queryResearchNotebook(
  rootDir: string,
  notebookId: string,
  question: string,
  topK = 4
): { notebookId: string; question: string; hits: GroundedAnswerHit[]; studyBriefMarkdown: string } {
  const file = notebookPath(rootDir, notebookId);
  if (!fs.existsSync(file)) throw new Error(`Research notebook "${notebookId}" not found`);
  const nb = JSON.parse(fs.readFileSync(file, "utf8")) as ResearchNotebook;
  const terms = question
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const scored = nb.chunks
    .map((c) => {
      const low = c.text.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (low.includes(t)) score += 1;
      }
      return { chunk: c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  const hits: GroundedAnswerHit[] = scored.map(({ chunk, score }) => ({
    citation: `[${chunk.sourcePath}:${chunk.startLine}-${chunk.endLine}]`,
    score,
    excerpt: chunk.text.slice(0, 260),
  }));

  const studyBriefMarkdown = [
    `# Study Brief — ${nb.title}`,
    "",
    `**Question**: ${question}`,
    `**Sources Indexed**: ${nb.sources.length} (${nb.chunks.length} chunks)`,
    "",
    "## Grounded Citations",
    ...hits.map((h) => `- ${h.citation}: ${h.excerpt.replace(/\n/g, " ")}`),
  ].join("\n") + "\n";

  return { notebookId: nb.id, question, hits, studyBriefMarkdown };
}

// ---------------------------------------------------------------------------
// 5. Cloudflare Workers Deployment Target for Agents & MCP Servers (#45)
// ---------------------------------------------------------------------------

export function generateCloudflareWorkerTarget(
  rootDir: string,
  opts: { workerName?: string; outDir?: string } = {}
): { outDir: string; files: string[] } {
  const root = path.resolve(rootDir);
  const name = (opts.workerName ?? path.basename(root)).toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const outDir = path.resolve(opts.outDir ?? path.join(root, "deploy", "cloudflare-worker"));
  fs.mkdirSync(path.join(outDir, "src"), { recursive: true });

  const wranglerToml = [
    `name = "${name}"`,
    `main = "src/worker.ts"`,
    `compatibility_date = "2026-01-01"`,
    "",
    "[vars]",
    `AIDE_PROJECT = "${name}"`,
    'AIDE_RUNTIME = "cloudflare-workers"',
    "",
  ].join("\n");

  const workerTs = `export interface Env {
  AIDE_PROJECT: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      return Response.json({ status: "ok", runtime: "cloudflare-workers", project: env.AIDE_PROJECT });
    }
    if (url.pathname === "/mcp" && request.method === "POST") {
      const rpc = (await request.json()) as { id?: unknown; method?: string };
      if (rpc.method === "tools/list") {
        return Response.json({ jsonrpc: "2.0", id: rpc.id ?? 1, result: { tools: [{ name: "aide_health", description: "Check agent worker health" }] } });
      }
      return Response.json({ jsonrpc: "2.0", id: rpc.id ?? 1, result: { ok: true, project: env.AIDE_PROJECT } });
    }
    return Response.json({ project: env.AIDE_PROJECT, endpoints: ["/healthz", "/mcp"] });
  },
};
`;

  const f1 = path.join(outDir, "wrangler.toml");
  const f2 = path.join(outDir, "src", "worker.ts");
  fs.writeFileSync(f1, wranglerToml, "utf8");
  fs.writeFileSync(f2, workerTs, "utf8");
  return { outDir, files: ["wrangler.toml", "src/worker.ts"] };
}

// ---------------------------------------------------------------------------
// 6. Agent Framework Importer (LangGraph & CrewAI -> AIDE Graph + Manifest) (#30)
// ---------------------------------------------------------------------------

export interface ImportedAgentGraph {
  framework: "langgraph" | "crewai" | "unknown";
  nodes: Array<{ id: string; kind: string }>;
  edges: Array<{ from: string; to: string }>;
  generatedManifestYaml: string;
}

export function importExternalAgentFramework(sourceCode: string, entryFile = "agent.py"): ImportedAgentGraph {
  const nodes: Array<{ id: string; kind: string }> = [];
  const edges: Array<{ from: string; to: string }> = [];
  let framework: ImportedAgentGraph["framework"] = "unknown";

  if (/StateGraph|add_node\s*\(/i.test(sourceCode)) {
    framework = "langgraph";
    const nodeRe = /\.add_node\s*\(\s*["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = nodeRe.exec(sourceCode)) !== null) {
      nodes.push({ id: m[1], kind: "handler" });
    }
    const edgeRe = /\.add_edge\s*\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']\s*\)/g;
    while ((m = edgeRe.exec(sourceCode)) !== null) {
      edges.push({ from: m[1], to: m[2] });
    }
  } else if (/Agent\s*\(|Crew\s*\(/i.test(sourceCode)) {
    framework = "crewai";
    const roleRe = /role\s*=\s*["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = roleRe.exec(sourceCode)) !== null) {
      const id = m[1].toLowerCase().replace(/[^a-z0-9]+/g, "_");
      nodes.push({ id, kind: "agent" });
    }
    for (let i = 0; i + 1 < nodes.length; i++) {
      edges.push({ from: nodes[i].id, to: nodes[i + 1].id });
    }
  }

  const manifest = {
    apiVersion: "aide/v1",
    kind: "Project",
    name: `imported-${framework}-agent`,
    agents: [
      {
        id: `${framework}-agent`,
        entry: entryFile,
        runtime: "python",
      },
    ],
  };

  return {
    framework,
    nodes,
    edges,
    generatedManifestYaml: YAML.stringify(manifest),
  };
}

// ---------------------------------------------------------------------------
// 7. Production Trace Ingest (OTLP JSON -> Regression Eval Cases) (#27)
// ---------------------------------------------------------------------------

export interface OtlpSpanLike {
  name: string;
  status?: { code?: string | number; message?: string };
  durationMs?: number;
  attributes?: Record<string, unknown>;
}

export interface TraceToEvalResult {
  totalSpans: number;
  failingSpans: number;
  outputFile: string;
  casesGenerated: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function ingestOtlpTracesToEvals(
  rootDir: string,
  spans: OtlpSpanLike[],
  opts: { latencyThresholdMs?: number } = {}
): TraceToEvalResult {
  const maxMs = opts.latencyThresholdMs ?? 5000;
  const failing = spans.filter(
    (s) =>
      s.status?.code === "ERROR" ||
      s.status?.code === 2 ||
      (typeof s.durationMs === "number" && s.durationMs > maxMs)
  );

  const cases = failing.map((s, idx) => ({
    id: `trace_reg_${idx + 1}_${s.name.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
    description: `Regression from production span "${s.name}" (${s.status?.message ?? `duration=${s.durationMs ?? 0}ms`})`,
    input: s.attributes ?? { span: s.name },
    expect: { status: "ok", maxLatencyMs: maxMs },
  }));

  const outFile = path.join(path.resolve(rootDir), "evals", "from-traces.yaml");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(
    outFile,
    YAML.stringify({ apiVersion: "aide/v1", kind: "EvalSuite", id: "from-traces", cases }),
    "utf8"
  );

  return {
    totalSpans: spans.length,
    failingSpans: failing.length,
    outputFile: outFile,
    casesGenerated: cases.length,
  };
}

// ---------------------------------------------------------------------------
// 8. Studio Ergonomics — Recent Projects & Layout Persistence (#40)
// ---------------------------------------------------------------------------

export interface StudioUserState {
  recentProjects: string[];
  layout: { sidebarWidth: number; splitRatio: number; activeWorkspace: string };
  updatedAt: string;
}

function studioStatePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "studio-state.json");
}

export function loadStudioUserState(rootDir: string): StudioUserState {
  const file = studioStatePath(rootDir);
  if (!fs.existsSync(file)) {
    return {
      recentProjects: [path.resolve(rootDir)],
      layout: { sidebarWidth: 240, splitRatio: 0.5, activeWorkspace: "home" },
      updatedAt: new Date().toISOString(),
    };
  }
  return JSON.parse(fs.readFileSync(file, "utf8")) as StudioUserState;
}

export function saveStudioUserState(
  rootDir: string,
  patch: Partial<Pick<StudioUserState, "recentProjects" | "layout">>
): StudioUserState {
  const current = loadStudioUserState(rootDir);
  const next: StudioUserState = {
    recentProjects: patch.recentProjects ? [...new Set(patch.recentProjects)].slice(0, 12) : current.recentProjects,
    layout: { ...current.layout, ...(patch.layout ?? {}) },
    updatedAt: new Date().toISOString(),
  };
  const file = studioStatePath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), "utf8");
  return next;
}

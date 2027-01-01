import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AidePlugin, ContextProviderResult, LoadedAideProject } from "../types.js";
import { resolveInProject, listProjectTree } from "../harness/files.js";
import { runPolicyChecks } from "../policies/engine.js";
import { runSecurityScan } from "../security/scanner.js";
import type { PluginRegistry } from "../plugins/registry.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";

export interface IndexedSymbol {
  name: string;
  kind: "function" | "class" | "node" | "interface" | "type" | "struct";
  file: string;
  line: number;
  signature: string;
}

export interface IndexedFileEntry {
  path: string;
  mtimeMs: number;
  size: number;
  symbols: IndexedSymbol[];
  tokens: Record<string, number>;
  length: number;
}

export interface CodebaseIndexData {
  version: 1;
  updatedAt: string;
  files: Record<string, IndexedFileEntry>;
}

export interface IndexQueryHit {
  file: string;
  score: number;
  symbols: IndexedSymbol[];
}

const IGNORED_DIRS = new Set([".git", "node_modules", ".aide", "dist", "target", "__pycache__", "bundles", "release", "vendor"]);
const INDEXABLE_EXTS = new Set([".py", ".ts", ".js", ".mjs", ".rs", ".yaml", ".yml", ".md", ".json", ".toml"]);
const RETRYABLE_FS_CODES = new Set(["EBUSY", "EPERM"]);
const SAVE_MAX_RETRIES = 5;
const SAVE_BASE_DELAY_MS = 15;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isRetryableFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === "string" && RETRYABLE_FS_CODES.has(code);
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2 && t.length <= 48);
}

function extractSymbols(relPath: string, content: string): IndexedSymbol[] {
  const symbols: IndexedSymbol[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^\s*(?:async\s+)?def\s+(\w+)\s*\(/))) {
      symbols.push({ name: m[1], kind: "function", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    } else if ((m = line.match(/^\s*class\s+(\w+)/))) {
      symbols.push({ name: m[1], kind: "class", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    } else if ((m = line.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(/))) {
      symbols.push({ name: m[1], kind: "function", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    } else if ((m = line.match(/^\s*(?:export\s+)?interface\s+(\w+)/))) {
      symbols.push({ name: m[1], kind: "interface", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    } else if ((m = line.match(/^\s*(?:export\s+)?type\s+(\w+)\s*=/))) {
      symbols.push({ name: m[1], kind: "type", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    } else if ((m = line.match(/^\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/))) {
      symbols.push({ name: m[1], kind: "function", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    } else if ((m = line.match(/^\s*(?:pub\s+)?struct\s+(\w+)/))) {
      symbols.push({ name: m[1], kind: "struct", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    } else if ((m = line.match(/@aide\.node\([^)]*id=["']([^"']+)["']/))) {
      symbols.push({ name: m[1], kind: "node", file: relPath, line: lineNo, signature: line.trim().slice(0, 120) });
    }
  });
  return symbols;
}

function walkIndexable(rootDir: string, rel = "", out: string[] = []): string[] {
  const abs = path.join(rootDir, rel);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    if (entry.name.startsWith(".env")) continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walkIndexable(rootDir, childRel, out);
    else if (INDEXABLE_EXTS.has(path.extname(entry.name).toLowerCase())) out.push(childRel);
  }
  return out;
}

/**
 * Incremental Local Codebase Index persisted at `.aide/index/index.json` (#F3).
 * Uses BM25 lexical scoring + symbol extraction, working 100% offline.
 */
export class CodebaseIndex {
  private readonly indexPath: string;

  constructor(private readonly rootDir: string) {
    this.indexPath = path.join(path.resolve(rootDir), ".aide", "index", "index.json");
  }

  private load(): CodebaseIndexData {
    if (!fs.existsSync(this.indexPath)) {
      return { version: 1, updatedAt: "", files: {} };
    }
    try {
      return JSON.parse(fs.readFileSync(this.indexPath, "utf8")) as CodebaseIndexData;
    } catch {
      return { version: 1, updatedAt: "", files: {} };
    }
  }

  private save(data: CodebaseIndexData): void {
    const dir = path.dirname(this.indexPath);
    fs.mkdirSync(dir, { recursive: true });
    const payload = JSON.stringify(data);
    const tmpPath = `${this.indexPath}.${process.pid}.${crypto.randomUUID()}.tmp`;

    try {
      fs.writeFileSync(tmpPath, payload, "utf8");
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup errors
      }
      throw err;
    }

    for (let attempt = 0; attempt <= SAVE_MAX_RETRIES; attempt++) {
      try {
        fs.renameSync(tmpPath, this.indexPath);
        return;
      } catch (err) {
        if (!isRetryableFsError(err)) {
          try {
            fs.unlinkSync(tmpPath);
          } catch {
            // Ignore cleanup errors
          }
          throw err;
        }
        if (attempt < SAVE_MAX_RETRIES) {
          sleepSync(SAVE_BASE_DELAY_MS * (attempt + 1));
        }
      }
    }

    // All atomic rename attempts hit EBUSY/EPERM (e.g. transient Windows lock):
    // clean up the temp file and fall back to a direct write.
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors
    }

    try {
      fs.writeFileSync(this.indexPath, payload, "utf8");
    } catch (fallbackErr) {
      if (isRetryableFsError(fallbackErr)) {
        // Index is an incremental cache; avoid failing callers on persistent Windows locks.
        return;
      }
      throw fallbackErr;
    }
  }

  /** Incrementally updates only changed/added/deleted files. */
  build(): { totalFiles: number; updatedFiles: number; totalSymbols: number } {
    const data = this.load();
    const currentFiles = new Set(walkIndexable(this.rootDir));
    let updatedFiles = 0;

    // Remove deleted files
    for (const existing of Object.keys(data.files)) {
      if (!currentFiles.has(existing)) {
        delete data.files[existing];
        updatedFiles++;
      }
    }

    for (const rel of currentFiles) {
      const abs = path.join(this.rootDir, rel);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      if (stat.size > 500_000) continue;
      const prev = data.files[rel];
      if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) {
        continue; // Unchanged — skip!
      }
      const content = fs.readFileSync(abs, "utf8");
      const toks = tokenize(content);
      const tf: Record<string, number> = {};
      for (const t of toks) tf[t] = (tf[t] ?? 0) + 1;

      data.files[rel] = {
        path: rel,
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        symbols: extractSymbols(rel, content),
        tokens: tf,
        length: toks.length,
      };
      updatedFiles++;
    }

    data.updatedAt = new Date().toISOString();
    this.save(data);

    const allEntries = Object.values(data.files);
    return {
      totalFiles: allEntries.length,
      updatedFiles,
      totalSymbols: allEntries.reduce((s, e) => s + e.symbols.length, 0),
    };
  }

  findSymbols(nameQuery: string, limit = 20): IndexedSymbol[] {
    this.build();
    const data = this.load();
    const q = nameQuery.toLowerCase();
    const hits: IndexedSymbol[] = [];
    for (const entry of Object.values(data.files)) {
      for (const sym of entry.symbols) {
        if (sym.name.toLowerCase().includes(q)) {
          hits.push(sym);
          if (hits.length >= limit) return hits;
        }
      }
    }
    return hits;
  }

  query(queryText: string, limit = 8, pathPrefix?: string): IndexQueryHit[] {
    this.build();
    const data = this.load();
    const terms = tokenize(queryText);
    if (terms.length === 0) return [];

    const docs = Object.values(data.files).filter(
      (d) => !pathPrefix || d.path.startsWith(pathPrefix)
    );
    const N = docs.length || 1;
    const avgLen = docs.reduce((s, d) => s + d.length, 0) / N || 1;
    const k1 = 1.5;
    const b = 0.75;

    const df: Record<string, number> = {};
    for (const t of terms) {
      df[t] = docs.filter((d) => (d.tokens[t] ?? 0) > 0).length;
    }

    const scored: IndexQueryHit[] = [];
    for (const d of docs) {
      let score = 0;
      for (const t of terms) {
        const freq = d.tokens[t] ?? 0;
        if (freq === 0) continue;
        const idf = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
        score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * d.length) / avgLen)));
      }
      if (score > 0) {
        scored.push({ file: d.path, score: Number(score.toFixed(4)), symbols: d.symbols });
      }
    }

    return scored.sort((a, b2) => b2.score - a.score).slice(0, limit);
  }
}

/** Built-in pluggable #context providers (#file, #folder, #symbol, #problems, #doc, #web) (#F3). */
export const coreContextPlugin: AidePlugin = {
  id: "@aide-ide/plugin-context-core",
  name: "AIDE Core Context Providers",
  version: "0.1.0",
  description: "Built-in #file, #folder, #symbol, #problems, #doc, and air-gap-gated #web context providers",
  contextProviders: {
    file: {
      kind: "file",
      description: "Attach a project file (#file:path/to/file)",
      resolve(project, arg, opts) {
        if (!arg || /(^|\/)\.env/.test(arg)) return null;
        try {
          const abs = resolveInProject(project.rootDir, arg);
          if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
          const raw = fs.readFileSync(abs, "utf8");
          const limit = opts?.maxChars ?? 12_000;
          const content = raw.length > limit ? `${raw.slice(0, limit)}\n...[truncated]` : raw;
          return { ref: arg, content, estimatedTokens: Math.ceil(content.length / 4) };
        } catch {
          return null;
        }
      },
    },
    folder: {
      kind: "folder",
      description: "Attach a folder listing (#folder:agents)",
      resolve(project, arg) {
        try {
          const abs = resolveInProject(project.rootDir, arg || ".");
          if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return null;
          const tree = listProjectTree(abs);
          const content = JSON.stringify(tree, null, 2);
          return { ref: arg || ".", content, estimatedTokens: Math.ceil(content.length / 4) };
        } catch {
          return null;
        }
      },
    },
    symbol: {
      kind: "symbol",
      description: "Find symbol definitions in the local codebase index (#symbol:lookup_policy)",
      resolve(project, arg) {
        if (!arg) return null;
        const idx = new CodebaseIndex(project.rootDir);
        const syms = idx.findSymbols(arg, 15);
        const content = syms.length
          ? syms.map((s) => `${s.file}:${s.line} [${s.kind}] ${s.signature}`).join("\n")
          : `No symbol matching "${arg}" found.`;
        return { ref: `symbol:${arg}`, content, estimatedTokens: Math.ceil(content.length / 4) };
      },
    },
    problems: {
      kind: "problems",
      description: "Attach current policy and security diagnostics (#problems)",
      resolve(project) {
        const pol = runPolicyChecks(project);
        const sec = runSecurityScan(project);
        const lines = [
          ...pol.diagnostics.map((d) => `[policy:${d.ruleId}] ${d.file}:${d.line} ${d.message}`),
          ...sec.findings.map((f) => `[security:${f.ruleId} ${f.owasp}] ${f.file}:${f.line} ${f.message}`),
        ];
        const content = lines.length ? lines.join("\n") : "No policy or security problems found.";
        return { ref: "problems", content, estimatedTokens: Math.ceil(content.length / 4) };
      },
    },
    doc: {
      kind: "doc",
      description: "Search indexed local docs & knowledge (#doc:query)",
      resolve(project, arg) {
        if (!arg) return null;
        const idx = new CodebaseIndex(project.rootDir);
        const hits = idx.query(arg, 5).filter((h) => h.file.endsWith(".md") || h.file.startsWith("docs/") || h.file.startsWith("knowledge/"));
        const content = hits.length
          ? hits.map((h) => `${h.file} (score=${h.score})`).join("\n")
          : `No local docs matching "${arg}".`;
        return { ref: `doc:${arg}`, content, estimatedTokens: Math.ceil(content.length / 4) };
      },
    },
    web: {
      kind: "web",
      description: "Web search context (disabled automatically in air-gap/closed mode)",
      resolve(project, arg) {
        const mode = project.manifest.network?.mode ?? "closed";
        if (mode === "closed") {
          const content = `[AIR-GAP BLOCKED] #web:${arg} is disabled because aide.yaml network.mode is "closed".`;
          return { ref: `web:${arg}`, content, estimatedTokens: Math.ceil(content.length / 4) };
        }
        const content = `[UNTRUSTED_WEB_CONTEXT] Query "${arg}" allowed under network.mode="${mode}".`;
        return { ref: `web:${arg}`, content, estimatedTokens: Math.ceil(content.length / 4) };
      },
    },
  },
};

export interface HashContextResolution {
  items: Array<{ token: string; kind: string } & ContextProviderResult>;
  totalEstimatedTokens: number;
}

/**
 * Resolves `#kind` and `#kind:arg` context tokens through PluginRegistry (#F3).
 */
export async function resolveHashContext(
  project: LoadedAideProject,
  prompt: string,
  options: { activeFile?: string; maxChars?: number; registry?: PluginRegistry } = {}
): Promise<HashContextResolution> {
  const registry = options.registry ?? createDefaultPluginRegistry();
  const re = /#([a-z]+)(?::([^\s]+))?/gi;
  const seen = new Set<string>();
  const items: HashContextResolution["items"] = [];
  let match: RegExpExecArray | null;

  while ((match = re.exec(prompt)) !== null) {
    const token = match[0];
    if (seen.has(token)) continue;
    seen.add(token);
    const kind = match[1].toLowerCase();
    const arg = match[2] ?? "";
    const provider = registry.getContextProvider(kind);
    if (!provider) continue;
    const res = await provider.resolve(project, arg, options);
    if (res) {
      items.push({ token, kind, ...res });
    }
  }

  return {
    items,
    totalEstimatedTokens: items.reduce((s, i) => s + i.estimatedTokens, 0),
  };
}

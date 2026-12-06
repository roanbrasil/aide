import fs from "node:fs";
import path from "node:path";
import { resolveInProject } from "../harness/files.js";

export interface SearchMatch {
  file: string;
  line: number;
  column: number;
  preview: string;
  matchText: string;
}

export interface SearchResult {
  query: string;
  filesSearched: number;
  filesMatched: number;
  totalMatches: number;
  truncated: boolean;
  matches: SearchMatch[];
}

export interface SearchOptions {
  regex?: boolean;
  caseSensitive?: boolean;
  includeGlob?: string;
  excludeGlob?: string;
  maxMatches?: number;
  buffers?: Record<string, string>;
}

export interface ReplaceResult {
  dryRun: boolean;
  filesModified: number;
  totalReplacements: number;
  changes: Array<{ file: string; replacements: number }>;
}

const IGNORED_DIRS = new Set([".git", "node_modules", ".aide", "dist", "target", "__pycache__", "bundles", "release", "vendor"]);

function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

function isBinaryBuffer(buf: Buffer): boolean {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function buildMatcher(query: string, opts: SearchOptions): RegExp {
  const flags = opts.caseSensitive ? "g" : "gi";
  if (opts.regex) {
    return new RegExp(query, flags);
  }
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
}

function walkFiles(rootDir: string, rel = "", out: string[] = []): string[] {
  const abs = path.join(rootDir, rel);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      walkFiles(rootDir, childRel, out);
    } else {
      out.push(childRel);
    }
  }
  return out;
}

/**
 * Project-wide Find in Files (#72).
 * Supports plain text, regex, case sensitivity, globs, binary detection, and unsaved editor buffers.
 */
export function searchProject(
  rootDir: string,
  query: string,
  options: SearchOptions = {}
): SearchResult {
  const trimmed = query ?? "";
  if (!trimmed) {
    return { query: trimmed, filesSearched: 0, filesMatched: 0, totalMatches: 0, truncated: false, matches: [] };
  }

  const maxMatches = options.maxMatches ?? 500;
  const includeRe = options.includeGlob ? globToRegex(options.includeGlob) : null;
  const excludeRe = options.excludeGlob ? globToRegex(options.excludeGlob) : null;
  const matcher = buildMatcher(trimmed, options);
  const buffers = options.buffers ?? {};

  const diskFiles = walkFiles(rootDir);
  const allFiles = Array.from(new Set([...diskFiles, ...Object.keys(buffers)])).sort();

  const matches: SearchMatch[] = [];
  const matchedFiles = new Set<string>();
  let filesSearched = 0;
  let truncated = false;

  for (const rel of allFiles) {
    if (includeRe && !includeRe.test(rel)) continue;
    if (excludeRe && excludeRe.test(rel)) continue;

    let content: string;
    if (Object.prototype.hasOwnProperty.call(buffers, rel)) {
      content = buffers[rel];
    } else {
      const abs = path.join(rootDir, rel);
      try {
        const stat = fs.statSync(abs);
        if (stat.size > 1_500_000) continue;
        const buf = fs.readFileSync(abs);
        if (isBinaryBuffer(buf)) continue;
        content = buf.toString("utf8");
      } catch {
        continue;
      }
    }

    filesSearched++;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      matcher.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = matcher.exec(lineText)) !== null) {
        if (m[0].length === 0) {
          matcher.lastIndex++;
          continue;
        }
        matchedFiles.add(rel);
        matches.push({
          file: rel,
          line: i + 1,
          column: m.index + 1,
          preview: lineText.trim().slice(0, 200),
          matchText: m[0],
        });
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
      }
      if (truncated) break;
    }
    if (truncated) break;
  }

  return {
    query: trimmed,
    filesSearched,
    filesMatched: matchedFiles.size,
    totalMatches: matches.length,
    truncated,
    matches,
  };
}

/**
 * Project-wide Replace in Files with dry-run preview support (#72).
 */
export function replaceInProject(
  rootDir: string,
  query: string,
  replacement: string,
  options: SearchOptions & { dryRun?: boolean } = {}
): ReplaceResult {
  const searchRes = searchProject(rootDir, query, { ...options, maxMatches: 10_000 });
  const files = Array.from(new Set(searchRes.matches.map((m) => m.file)));
  const matcher = buildMatcher(query, options);
  const dryRun = Boolean(options.dryRun);
  const changes: Array<{ file: string; replacements: number }> = [];
  let totalReplacements = 0;

  for (const rel of files) {
    const abs = resolveInProject(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    const original = fs.readFileSync(abs, "utf8");
    let count = 0;
    const updated = original.replace(matcher, () => {
      count++;
      return replacement;
    });
    if (count > 0) {
      if (!dryRun) {
        fs.writeFileSync(abs, updated, "utf8");
      }
      changes.push({ file: rel, replacements: count });
      totalReplacements += count;
    }
  }

  return {
    dryRun,
    filesModified: changes.length,
    totalReplacements,
    changes,
  };
}

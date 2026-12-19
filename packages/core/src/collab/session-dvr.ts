import fs from "node:fs";
import path from "node:path";

export type DvrFrameKind = "edit" | "cursor" | "agent_step" | "checkpoint" | "mission" | "follow";

export interface DvrFrameInput {
  kind: DvrFrameKind;
  actor: string;
  relPath?: string;
  line?: number;
  col?: number;
  content?: string;
  summary: string;
  meta?: Record<string, unknown>;
}

export interface DvrFrame extends DvrFrameInput {
  index: number;
  timestamp: string;
}

export interface DvrSessionSummary {
  sessionId: string;
  frameCount: number;
  actors: string[];
  filesTouched: string[];
  startedAt: string;
  endedAt: string;
  durationMs: number;
}

export interface DvrSnapshot {
  sessionId: string;
  atIndex: number;
  totalFrames: number;
  activeFrame?: DvrFrame;
  files: Record<string, string>;
  cursors: Record<string, { relPath?: string; line?: number; col?: number; updatedAt: string }>;
}

export interface DvrFrameDiff {
  sessionId: string;
  fromIndex: number;
  toIndex: number;
  relPath: string;
  added: number;
  removed: number;
  lines: Array<{ op: " " | "+" | "-"; lineNumber: number; text: string }>;
}

function sanitizeSessionId(sessionId: string): string {
  const clean = sessionId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  return clean || "default";
}

function dvrDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "dvr");
}

function dvrFilePath(rootDir: string, sessionId: string): string {
  return path.join(dvrDir(rootDir), `${sanitizeSessionId(sessionId)}.jsonl`);
}

/**
 * Appends a real timestamped frame to a durable JSONL Session DVR recording.
 */
export function recordDvrFrame(rootDir: string, sessionId: string, input: DvrFrameInput): DvrFrame {
  const dir = dvrDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = dvrFilePath(rootDir, sessionId);
  let nextIndex = 0;
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, "utf8");
    const lines = raw.split("\n").filter((l) => l.trim().length > 0);
    nextIndex = lines.length;
  }
  const frame: DvrFrame = {
    index: nextIndex,
    timestamp: new Date().toISOString(),
    kind: input.kind,
    actor: input.actor,
    relPath: input.relPath,
    line: input.line,
    col: input.col,
    content: input.content,
    summary: input.summary,
    meta: input.meta,
  };
  fs.appendFileSync(file, JSON.stringify(frame) + "\n", "utf8");
  return frame;
}

/**
 * Loads all frames recorded in a Session DVR file.
 */
export function loadDvrFrames(rootDir: string, sessionId: string): DvrFrame[] {
  const file = dvrFilePath(rootDir, sessionId);
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, "utf8");
  const frames: DvrFrame[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      frames.push(JSON.parse(line) as DvrFrame);
    } catch {
      // ignore corrupted trailing lines
    }
  }
  return frames;
}

/**
 * Lists all recorded Session DVR timelines in the project.
 */
export function listDvrSessions(rootDir: string): DvrSessionSummary[] {
  const dir = dvrDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  const summaries: DvrSessionSummary[] = [];

  for (const f of files) {
    const sessionId = f.replace(/\.jsonl$/, "");
    const frames = loadDvrFrames(rootDir, sessionId);
    if (frames.length === 0) continue;
    const actors = [...new Set(frames.map((fr) => fr.actor))];
    const filesTouched = [...new Set(frames.map((fr) => fr.relPath).filter((p): p is string => Boolean(p)))];
    const startedAt = frames[0].timestamp;
    const endedAt = frames[frames.length - 1].timestamp;
    const durationMs = Math.max(0, Date.parse(endedAt) - Date.parse(startedAt));
    summaries.push({
      sessionId,
      frameCount: frames.length,
      actors,
      filesTouched,
      startedAt,
      endedAt,
      durationMs,
    });
  }
  return summaries.sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
}

/**
 * Reconstructs the exact workspace file contents and peer cursor positions at frame `atIndex`.
 */
export function scrubDvrSession(rootDir: string, sessionId: string, atIndex?: number): DvrSnapshot {
  const frames = loadDvrFrames(rootDir, sessionId);
  const totalFrames = frames.length;
  if (totalFrames === 0) {
    return { sessionId, atIndex: -1, totalFrames: 0, files: {}, cursors: {} };
  }
  const target =
    typeof atIndex === "number" && Number.isFinite(atIndex)
      ? Math.max(0, Math.min(Math.floor(atIndex), totalFrames - 1))
      : totalFrames - 1;

  const files: Record<string, string> = {};
  const cursors: Record<string, { relPath?: string; line?: number; col?: number; updatedAt: string }> = {};

  for (let i = 0; i <= target; i++) {
    const fr = frames[i];
    if (fr.relPath && typeof fr.content === "string") {
      files[fr.relPath] = fr.content;
    }
    if (fr.kind === "cursor" || fr.line !== undefined || fr.relPath) {
      cursors[fr.actor] = {
        relPath: fr.relPath ?? cursors[fr.actor]?.relPath,
        line: fr.line ?? cursors[fr.actor]?.line,
        col: fr.col ?? cursors[fr.actor]?.col,
        updatedAt: fr.timestamp,
      };
    }
  }

  return {
    sessionId,
    atIndex: target,
    totalFrames,
    activeFrame: frames[target],
    files,
    cursors,
  };
}

/**
 * Computes a deterministic line-by-line diff of a file between two DVR frame indices.
 */
export function diffDvrFrames(
  rootDir: string,
  sessionId: string,
  fromIndex: number,
  toIndex: number,
  relPath: string
): DvrFrameDiff {
  const snapA = scrubDvrSession(rootDir, sessionId, fromIndex);
  const snapB = scrubDvrSession(rootDir, sessionId, toIndex);
  const linesA = (snapA.files[relPath] ?? "").split("\n");
  const linesB = (snapB.files[relPath] ?? "").split("\n");
  const maxLen = Math.max(linesA.length, linesB.length);
  const out: Array<{ op: " " | "+" | "-"; lineNumber: number; text: string }> = [];
  let added = 0;
  let removed = 0;

  for (let i = 0; i < maxLen; i++) {
    const a = linesA[i];
    const b = linesB[i];
    if (a === b) {
      if (a !== undefined) out.push({ op: " ", lineNumber: i + 1, text: a });
    } else {
      if (a !== undefined) {
        out.push({ op: "-", lineNumber: i + 1, text: a });
        removed++;
      }
      if (b !== undefined) {
        out.push({ op: "+", lineNumber: i + 1, text: b });
        added++;
      }
    }
  }

  return {
    sessionId,
    fromIndex: snapA.atIndex,
    toIndex: snapB.atIndex,
    relPath,
    added,
    removed,
    lines: out,
  };
}

/**
 * Exports a recorded DVR session as a Markdown timeline report.
 */
export function exportDvrMarkdown(rootDir: string, sessionId: string): string {
  const frames = loadDvrFrames(rootDir, sessionId);
  const lines: string[] = [
    `# AIDE Session DVR Replay — \`${sessionId}\``,
    "",
    `- **Total Frames**: ${frames.length}`,
  ];
  if (frames.length > 0) {
    const actors = [...new Set(frames.map((f) => f.actor))];
    lines.push(`- **Actors**: ${actors.join(", ")}`);
    lines.push(`- **Window**: ${frames[0].timestamp} → ${frames[frames.length - 1].timestamp}`);
  }
  lines.push("", "## Timeline", "", "| # | Time | Kind | Actor | File | Summary |", "|---:|---|---|---|---|---|");
  for (const fr of frames) {
    const loc = fr.relPath ? `\`${fr.relPath}${fr.line ? `:${fr.line}` : ""}\`` : "—";
    lines.push(`| ${fr.index} | ${fr.timestamp} | \`${fr.kind}\` | ${fr.actor} | ${loc} | ${fr.summary.replace(/\|/g, "\\|")} |`);
  }
  return lines.join("\n") + "\n";
}

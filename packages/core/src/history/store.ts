import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { resolveInProject } from "../harness/files.js";

export interface LocalHistoryEntry {
  id: string;
  ts: string;
  relPath: string;
  sha256: string;
  bytes: number;
  reason: string;
}

export interface LocalCheckpointRecord {
  id: string;
  label: string;
  ts: string;
  files: Record<string, string | null>; // relPath -> sha256 | null (did not exist)
}

export interface LocalHistoryOptions {
  storeRoot?: string;
  maxFileBytes?: number;
  maxTimelineEntries?: number;
}

const EXCLUDED_SECRET_RE = /(^|\/)(\.env(\..+)?|.*\.pem|.*\.key|id_rsa(\.pub)?|secrets\.enc\.json|credentials\.json)$/i;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_ENTRIES = 500;

function defaultStoreRoot(): string {
  const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(xdg, "aide", "history");
}

function projectHistoryDir(rootDir: string, storeRoot?: string): string {
  const hash = crypto.createHash("sha256").update(path.resolve(rootDir)).digest("hex").slice(0, 16);
  return path.join(storeRoot ?? defaultStoreRoot(), hash);
}

function blobsDir(histDir: string): string {
  return path.join(histDir, "blobs");
}

function timelinePath(histDir: string): string {
  return path.join(histDir, "timeline.jsonl");
}

function checkpointsDir(histDir: string): string {
  return path.join(histDir, "checkpoints");
}

function normalizeRel(relPath: string): string {
  return relPath.replace(/\\/g, "/").replace(/^\.\/+/, "");
}

function writeBlob(histDir: string, content: Buffer): string {
  const sha256 = crypto.createHash("sha256").update(content).digest("hex");
  const dir = blobsDir(histDir);
  fs.mkdirSync(dir, { recursive: true });
  const blobFile = path.join(dir, sha256);
  if (!fs.existsSync(blobFile)) {
    fs.writeFileSync(blobFile, content);
  }
  return sha256;
}

function readBlob(histDir: string, sha256: string): Buffer {
  const blobFile = path.join(blobsDir(histDir), sha256);
  if (!fs.existsSync(blobFile)) throw new Error(`History blob "${sha256}" not found`);
  return fs.readFileSync(blobFile);
}

function readTimeline(histDir: string): LocalHistoryEntry[] {
  const file = timelinePath(histDir);
  if (!fs.existsSync(file)) return [];
  const entries: LocalHistoryEntry[] = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean)) {
    try {
      entries.push(JSON.parse(line) as LocalHistoryEntry);
    } catch {
      // Skip malformed line
    }
  }
  return entries;
}

/**
 * Snapshots a single project file into the content-addressed Local History store
 * outside the project directory (never stores secrets or oversized files) (#128).
 */
export function snapshotFile(
  rootDir: string,
  relPath: string,
  reason = "save",
  options: LocalHistoryOptions = {}
): { stored: boolean; reason?: string; entry?: LocalHistoryEntry } {
  const rel = normalizeRel(relPath);
  if (EXCLUDED_SECRET_RE.test(rel)) {
    return { stored: false, reason: "excluded_secret" };
  }

  const abs = resolveInProject(rootDir, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return { stored: false, reason: "not_found" };
  }

  const maxBytes = options.maxFileBytes ?? DEFAULT_MAX_BYTES;
  const buf = fs.readFileSync(abs);
  if (buf.length > maxBytes) {
    return { stored: false, reason: "file_too_large" };
  }

  const histDir = projectHistoryDir(rootDir, options.storeRoot);
  fs.mkdirSync(histDir, { recursive: true });
  const sha256 = writeBlob(histDir, buf);

  const entry: LocalHistoryEntry = {
    id: `lh-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    ts: new Date().toISOString(),
    relPath: rel,
    sha256,
    bytes: buf.length,
    reason,
  };

  const tPath = timelinePath(histDir);
  fs.appendFileSync(tPath, `${JSON.stringify(entry)}\n`, "utf8");

  // Enforce retention cap
  const maxEntries = options.maxTimelineEntries ?? DEFAULT_MAX_ENTRIES;
  const all = readTimeline(histDir);
  if (all.length > maxEntries) {
    const trimmed = all.slice(-maxEntries);
    fs.writeFileSync(tPath, trimmed.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  }

  return { stored: true, entry };
}

export function listLocalHistory(
  rootDir: string,
  relPath?: string,
  options: LocalHistoryOptions = {}
): LocalHistoryEntry[] {
  const histDir = projectHistoryDir(rootDir, options.storeRoot);
  let entries = readTimeline(histDir);
  if (relPath) {
    const norm = normalizeRel(relPath);
    entries = entries.filter((e) => e.relPath === norm);
  }
  return entries.reverse(); // newest first
}

/**
 * Restores a file snapshot by ID — works even if the file was deleted from disk (#128).
 */
export function restoreFileSnapshot(
  rootDir: string,
  snapshotId: string,
  options: LocalHistoryOptions = {}
): { restoredPath: string; snapshotId: string; bytes: number } {
  const histDir = projectHistoryDir(rootDir, options.storeRoot);
  const entry = readTimeline(histDir).find((e) => e.id === snapshotId);
  if (!entry) throw new Error(`Local history snapshot "${snapshotId}" not found`);

  // Snapshot current state before restoring if file still exists
  snapshotFile(rootDir, entry.relPath, "before-restore", options);

  const data = readBlob(histDir, entry.sha256);
  const abs = resolveInProject(rootDir, entry.relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  return { restoredPath: entry.relPath, snapshotId, bytes: data.length };
}

/**
 * Creates a named multi-file checkpoint independent of Git (#128).
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function createLocalCheckpoint(
  rootDir: string,
  label: string,
  relPaths: string[],
  options: LocalHistoryOptions = {}
): LocalCheckpointRecord {
  const histDir = projectHistoryDir(rootDir, options.storeRoot);
  const files: Record<string, string | null> = {};

  for (const rawRel of relPaths) {
    const rel = normalizeRel(rawRel);
    if (EXCLUDED_SECRET_RE.test(rel)) continue;
    const abs = resolveInProject(rootDir, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const buf = fs.readFileSync(abs);
      if (buf.length <= (options.maxFileBytes ?? DEFAULT_MAX_BYTES)) {
        files[rel] = writeBlob(histDir, buf);
      }
    } else {
      files[rel] = null;
    }
  }

  const record: LocalCheckpointRecord = {
    id: `lcp-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    label,
    ts: new Date().toISOString(),
    files,
  };

  const cpDir = checkpointsDir(histDir);
  fs.mkdirSync(cpDir, { recursive: true });
  fs.writeFileSync(path.join(cpDir, `${record.id}.json`), JSON.stringify(record, null, 2), "utf8");
  return record;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function restoreLocalCheckpoint(
  rootDir: string,
  checkpointId: string,
  options: LocalHistoryOptions = {}
): { checkpointId: string; restored: string[]; deleted: string[] } {
  const histDir = projectHistoryDir(rootDir, options.storeRoot);
  const cpPath = path.join(checkpointsDir(histDir), `${checkpointId}.json`);
  if (!fs.existsSync(cpPath)) throw new Error(`Local checkpoint "${checkpointId}" not found`);
  const record = JSON.parse(fs.readFileSync(cpPath, "utf8")) as LocalCheckpointRecord;

  const restored: string[] = [];
  const deleted: string[] = [];
  for (const [rel, sha] of Object.entries(record.files)) {
    const abs = resolveInProject(rootDir, rel);
    if (sha === null) {
      if (fs.existsSync(abs)) {
        fs.unlinkSync(abs);
        deleted.push(rel);
      }
    } else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, readBlob(histDir, sha));
      restored.push(rel);
    }
  }

  return { checkpointId, restored, deleted };
}

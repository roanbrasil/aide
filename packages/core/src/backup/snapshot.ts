import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface BackupFileEntry {
  relPath: string;
  sha256: string;
  sizeBytes: number;
  contentBase64: string;
}

export interface WorkspaceBackupSnapshot {
  backupId: string;
  createdAt: string;
  projectName: string;
  fileCount: number;
  manifestSha256: string;
  files: BackupFileEntry[];
}

const EXCLUDED_DIRS = new Set([".git", "node_modules", "dist", "__pycache__", ".venv", "venv"]);
const SECRET_FILE_REGEX = /(?:^|\/)(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx)|secrets\.json)$/i;

function walkSafeFiles(rootDir: string, curDir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(curDir, { withFileTypes: true })) {
    if (EXCLUDED_DIRS.has(entry.name)) continue;
    const full = path.join(curDir, entry.name);
    const rel = path.relative(rootDir, full).replace(/\\/g, "/");
    if (rel.startsWith(".aide/runs") || rel.startsWith(".aide/backups")) continue;
    if (entry.isDirectory()) {
      walkSafeFiles(rootDir, full, out);
    } else if (entry.isFile() && !SECRET_FILE_REGEX.test(rel)) {
      const stat = fs.statSync(full);
      if (stat.size <= 512 * 1024) out.push(rel);
    }
  }
  return out;
}

/**
 * Creates a portable, secret-free JSON backup snapshot under `.aide/backups/`
 * with per-file and whole-manifest SHA-256 integrity hashes.
 */
export function createWorkspaceBackup(rootDir: string, projectName = "aide-project"): {
  snapshot: WorkspaceBackupSnapshot;
  backupPath: string;
} {
  const absRoot = path.resolve(rootDir);
  const relFiles = walkSafeFiles(absRoot, absRoot).sort();
  const files: BackupFileEntry[] = relFiles.map((relPath) => {
    const buf = fs.readFileSync(path.join(absRoot, relPath));
    return {
      relPath,
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      sizeBytes: buf.length,
      contentBase64: buf.toString("base64"),
    };
  });

  const manifestSha256 = crypto
    .createHash("sha256")
    .update(files.map((f) => `${f.relPath}:${f.sha256}`).join("\n"))
    .digest("hex");

  const backupId = `bkp_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const snapshot: WorkspaceBackupSnapshot = {
    backupId,
    createdAt: new Date().toISOString(),
    projectName,
    fileCount: files.length,
    manifestSha256,
    files,
  };

  const outDir = path.join(absRoot, ".aide", "backups");
  fs.mkdirSync(outDir, { recursive: true });
  const backupPath = path.join(outDir, `${backupId}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(snapshot, null, 2), "utf8");
  return { snapshot, backupPath };
}

/**
 * Verifies every file hash and the manifest SHA-256 of a backup snapshot.
 */
export function verifyWorkspaceBackup(backupPath: string): { valid: boolean; fileCount: number; errors: string[] } {
  const snapshot = JSON.parse(fs.readFileSync(backupPath, "utf8")) as WorkspaceBackupSnapshot;
  const errors: string[] = [];
  for (const f of snapshot.files) {
    const buf = Buffer.from(f.contentBase64, "base64");
    const actual = crypto.createHash("sha256").update(buf).digest("hex");
    if (actual !== f.sha256) errors.push(`Hash mismatch for ${f.relPath}`);
  }
  const recomputed = crypto
    .createHash("sha256")
    .update(snapshot.files.map((f) => `${f.relPath}:${f.sha256}`).join("\n"))
    .digest("hex");
  if (recomputed !== snapshot.manifestSha256) {
    errors.push("Manifest SHA-256 mismatch");
  }
  return { valid: errors.length === 0, fileCount: snapshot.files.length, errors };
}

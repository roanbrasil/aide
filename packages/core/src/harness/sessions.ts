import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// ---------------------------------------------------------------------------
// Resumable Harness Sessions, Permissions & Checkpoints (#37)
// ---------------------------------------------------------------------------

export type HarnessPermission = "fs:read" | "fs:write" | "exec:shell" | "net:http";

export interface HarnessCheckpoint {
  checkpointId: string;
  label: string;
  state: Record<string, unknown>;
  createdAt: string;
}

export interface HarnessSessionRecord {
  sessionId: string;
  goal: string;
  status: "active" | "awaiting_approval" | "completed" | "paused";
  grantedPermissions: HarnessPermission[];
  pendingApproval?: { permission: HarnessPermission; reason: string; requestedAt: string };
  currentState: Record<string, unknown>;
  checkpoints: HarnessCheckpoint[];
  createdAt: string;
  updatedAt: string;
}

function sessionFilePath(rootDir: string, sessionId: string): string {
  const safe = sessionId.replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(path.resolve(rootDir), ".aide", "harness", "sessions", `${safe}.json`);
}

function saveSession(rootDir: string, rec: HarnessSessionRecord): HarnessSessionRecord {
  rec.updatedAt = new Date().toISOString();
  const file = sessionFilePath(rootDir, rec.sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rec, null, 2), "utf8");
  return rec;
}

export function createHarnessSession(
  rootDir: string,
  input: { goal: string; permissions?: HarnessPermission[]; initialState?: Record<string, unknown> }
): HarnessSessionRecord {
  const now = new Date().toISOString();
  const rec: HarnessSessionRecord = {
    sessionId: `hs_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    goal: input.goal.trim(),
    status: "active",
    grantedPermissions: [...new Set<HarnessPermission>(input.permissions ?? ["fs:read"])],
    currentState: { ...(input.initialState ?? {}) },
    checkpoints: [],
    createdAt: now,
    updatedAt: now,
  };
  return saveSession(rootDir, rec);
}

export function loadHarnessSession(rootDir: string, sessionId: string): HarnessSessionRecord {
  const file = sessionFilePath(rootDir, sessionId);
  if (!fs.existsSync(file)) throw new Error(`Harness session "${sessionId}" not found`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as HarnessSessionRecord;
}

export function listHarnessSessions(rootDir: string): HarnessSessionRecord[] {
  const dir = path.join(path.resolve(rootDir), ".aide", "harness", "sessions");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as HarnessSessionRecord)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function checkOrRequestHarnessPermission(
  rootDir: string,
  sessionId: string,
  permission: HarnessPermission,
  reason: string
): { allowed: boolean; session: HarnessSessionRecord } {
  const rec = loadHarnessSession(rootDir, sessionId);
  if (rec.grantedPermissions.includes(permission)) {
    return { allowed: true, session: rec };
  }
  rec.status = "awaiting_approval";
  rec.pendingApproval = { permission, reason, requestedAt: new Date().toISOString() };
  return { allowed: false, session: saveSession(rootDir, rec) };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function grantHarnessPermission(
  rootDir: string,
  sessionId: string,
  permission: HarnessPermission
): HarnessSessionRecord {
  const rec = loadHarnessSession(rootDir, sessionId);
  if (!rec.grantedPermissions.includes(permission)) {
    rec.grantedPermissions.push(permission);
  }
  if (rec.pendingApproval?.permission === permission) {
    rec.pendingApproval = undefined;
    rec.status = "active";
  }
  return saveSession(rootDir, rec);
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function saveHarnessCheckpoint(
  rootDir: string,
  sessionId: string,
  label: string,
  statePatch: Record<string, unknown>
): { checkpoint: HarnessCheckpoint; session: HarnessSessionRecord } {
  const rec = loadHarnessSession(rootDir, sessionId);
  rec.currentState = { ...rec.currentState, ...statePatch };
  const checkpoint: HarnessCheckpoint = {
    checkpointId: `cp_${crypto.randomBytes(3).toString("hex")}`,
    label,
    state: JSON.parse(JSON.stringify(rec.currentState)) as Record<string, unknown>,
    createdAt: new Date().toISOString(),
  };
  rec.checkpoints.push(checkpoint);
  return { checkpoint, session: saveSession(rootDir, rec) };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function resumeHarnessFromCheckpoint(
  rootDir: string,
  sessionId: string,
  checkpointId: string
): HarnessSessionRecord {
  const rec = loadHarnessSession(rootDir, sessionId);
  const cp = rec.checkpoints.find((c) => c.checkpointId === checkpointId);
  if (!cp) throw new Error(`Checkpoint "${checkpointId}" not found in session "${sessionId}"`);
  rec.currentState = JSON.parse(JSON.stringify(cp.state)) as Record<string, unknown>;
  rec.status = "active";
  rec.pendingApproval = undefined;
  return saveSession(rootDir, rec);
}

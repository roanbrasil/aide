import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

// ===========================================================================
// Ayllu Mission Operations Engine (docs/design/ayllu-mission-control.md)
// ===========================================================================
// Implements deterministic coordination invariants:
// 1. Real Git candidate snapshot (branch, full SHA, dirty count)
// 2. Single-owner ticket leases with expiration & receipt-verified handoff
// 3. Separate timestamps for transport connectivity, worker heartbeat & progress
//    (a responsive connector never proves the model is working)
// 4. Three independent reviewer approvals bound to the same clean candidate SHA
//    (never converts a summary or heartbeat into a vote)

export interface GitCandidateSnapshot {
  isGitRepo: boolean;
  branch: string;
  commitSha: string;
  dirtyFiles: string[];
  clean: boolean;
  capturedAt: string;
}

export interface TicketLease {
  ticketId: string;
  owner: string;
  sessionId: string;
  worktree?: string;
  candidateSha: string;
  acquiredAt: string;
  expiresAt: string;
  transportAt: string;
  workerHeartbeatAt: string;
  progressAt: string;
  lastCursor?: string;
  pendingQuestion?: string;
  responseDeadline?: string;
  status: "active" | "handed_off";
}

export interface HandoffReceipt {
  receiptId: string;
  ticketId: string;
  fromOwner: string;
  fromSessionId: string;
  toOwner: string;
  toSessionId: string;
  patchRef?: string;
  testsSummary?: string;
  nextAction: string;
  lastCursor?: string;
  acknowledgedAt: string;
}

export interface CandidateReview {
  reviewId: string;
  candidateSha: string;
  reviewer: string;
  verdict: "approve" | "reject";
  note?: string;
  reviewedAt: string;
}

export interface ReleaseGateEvaluation {
  candidateSha: string;
  cleanCandidate: boolean;
  requiredApprovals: number;
  validApprovals: CandidateReview[];
  rejections: CandidateReview[];
  staleReviews: CandidateReview[];
  allowed: boolean;
  blockers: string[];
}

export interface AylluOpsSnapshot {
  candidate: GitCandidateSnapshot;
  leases: Array<
    TicketLease & {
      leaseExpired: boolean;
      heartbeatStale: boolean;
      progressStale: boolean;
      transportFresh: boolean;
      unansweredDeadlineMissed: boolean;
    }
  >;
  receipts: HandoffReceipt[];
  reviews: CandidateReview[];
  releaseGate: ReleaseGateEvaluation;
  checkedAt: string;
}

interface OpsStore {
  leases: Record<string, TicketLease>;
  receipts: HandoffReceipt[];
  reviews: CandidateReview[];
}

function opsStorePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "ayllu", "mission-ops.json");
}

function loadOpsStore(rootDir: string): OpsStore {
  const file = opsStorePath(rootDir);
  if (!fs.existsSync(file)) return { leases: {}, receipts: [], reviews: [] };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<OpsStore>;
    return {
      leases: parsed.leases && typeof parsed.leases === "object" ? parsed.leases : {},
      receipts: Array.isArray(parsed.receipts) ? parsed.receipts : [],
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
    };
  } catch {
    return { leases: {}, receipts: [], reviews: [] };
  }
}

function saveOpsStore(rootDir: string, store: OpsStore): void {
  const file = opsStorePath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2), "utf8");
}

function runGit(rootDir: string, args: string[]): { ok: boolean; out: string } {
  const res = spawnSync("git", args, {
    cwd: path.resolve(rootDir),
    encoding: "utf8",
    timeout: 5000,
  });
  return { ok: res.status === 0, out: (res.stdout ?? "").trim() };
}

/**
 * Captures the real Git branch, full commit SHA, and dirty file list for `rootDir`.
 */
export function getGitCandidateSnapshot(rootDir: string): GitCandidateSnapshot {
  const capturedAt = new Date().toISOString();
  const sha = runGit(rootDir, ["rev-parse", "HEAD"]);
  if (!sha.ok) {
    return { isGitRepo: false, branch: "", commitSha: "", dirtyFiles: [], clean: false, capturedAt };
  }
  const branch = runGit(rootDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const status = runGit(rootDir, ["status", "--porcelain"]);
  const dirtyFiles = status.out
    ? status.out
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
  return {
    isGitRepo: true,
    branch: branch.ok ? branch.out : "HEAD",
    commitSha: sha.out,
    dirtyFiles,
    clean: dirtyFiles.length === 0,
    capturedAt,
  };
}

/**
 * Acquires or renews a single-owner lease for `ticketId`.
 * Rejects duplicate active ownership by a different owner/session until expired or handed off.
 */
export function claimTicketLease(
  rootDir: string,
  input: {
    ticketId: string;
    owner: string;
    sessionId: string;
    leaseSeconds?: number;
    worktree?: string;
    candidateSha?: string;
    lastCursor?: string;
    pendingQuestion?: string;
    responseDeadline?: string;
  }
): TicketLease {
  const ticketId = input.ticketId.trim();
  const owner = input.owner.trim();
  const sessionId = input.sessionId.trim();
  if (!ticketId || !owner || !sessionId) {
    throw new Error("ticketId, owner, and sessionId are required");
  }
  const store = loadOpsStore(rootDir);
  const nowMs = Date.now();
  const existing = store.leases[ticketId];
  if (
    existing &&
    existing.status === "active" &&
    Date.parse(existing.expiresAt) > nowMs &&
    (existing.owner !== owner || existing.sessionId !== sessionId)
  ) {
    throw new Error(
      `Ticket "${ticketId}" is already leased by ${existing.owner} (${existing.sessionId}) until ${existing.expiresAt}`
    );
  }

  const nowIso = new Date(nowMs).toISOString();
  const ttlSec = Math.max(30, Math.min(input.leaseSeconds ?? 900, 86_400));
  const candidateSha = input.candidateSha?.trim() || getGitCandidateSnapshot(rootDir).commitSha || "uncommitted";

  const lease: TicketLease = {
    ticketId,
    owner,
    sessionId,
    worktree: input.worktree,
    candidateSha,
    acquiredAt: existing && existing.owner === owner && existing.sessionId === sessionId ? existing.acquiredAt : nowIso,
    expiresAt: new Date(nowMs + ttlSec * 1000).toISOString(),
    transportAt: nowIso,
    workerHeartbeatAt: nowIso,
    progressAt: nowIso,
    lastCursor: input.lastCursor ?? existing?.lastCursor,
    pendingQuestion: input.pendingQuestion,
    responseDeadline: input.responseDeadline,
    status: "active",
  };
  store.leases[ticketId] = lease;
  saveOpsStore(rootDir, store);
  return lease;
}

/**
 * Updates one specific liveness timestamp without falsely advancing the others.
 * A transport ping never updates `workerHeartbeatAt` or `progressAt`.
 */
export function recordLeaseSignal(
  rootDir: string,
  input: {
    ticketId: string;
    owner: string;
    sessionId: string;
    kind: "transport" | "heartbeat" | "progress";
    lastCursor?: string;
    atIso?: string;
  }
): TicketLease {
  const store = loadOpsStore(rootDir);
  const lease = store.leases[input.ticketId];
  if (!lease) throw new Error(`No lease found for ticket "${input.ticketId}"`);
  if (lease.owner !== input.owner || lease.sessionId !== input.sessionId) {
    throw new Error(`Lease "${input.ticketId}" is owned by ${lease.owner} (${lease.sessionId})`);
  }
  const ts = input.atIso ?? new Date().toISOString();
  if (input.kind === "transport") lease.transportAt = ts;
  else if (input.kind === "heartbeat") lease.workerHeartbeatAt = ts;
  else if (input.kind === "progress") {
    lease.progressAt = ts;
    if (input.lastCursor !== undefined) lease.lastCursor = input.lastCursor;
  }
  store.leases[input.ticketId] = lease;
  saveOpsStore(rootDir, store);
  return lease;
}

/**
 * Hands off a ticket from the current owner session to a new session.
 * Requires explicit `acknowledged: true` receipt before retiring the previous owner.
 */
export function handoffTicketLease(
  rootDir: string,
  input: {
    ticketId: string;
    fromOwner: string;
    fromSessionId: string;
    toOwner: string;
    toSessionId: string;
    nextAction: string;
    patchRef?: string;
    testsSummary?: string;
    acknowledged: boolean;
    leaseSeconds?: number;
  }
): { lease: TicketLease; receipt: HandoffReceipt } {
  if (!input.acknowledged) {
    throw new Error("Handoff requires explicit receipt (acknowledged: true) before retiring the previous session");
  }
  const store = loadOpsStore(rootDir);
  const existing = store.leases[input.ticketId];
  if (!existing) throw new Error(`No lease found for ticket "${input.ticketId}"`);
  if (existing.owner !== input.fromOwner || existing.sessionId !== input.fromSessionId) {
    throw new Error(`Cannot hand off "${input.ticketId}": current owner is ${existing.owner} (${existing.sessionId})`);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const ttlSec = Math.max(30, Math.min(input.leaseSeconds ?? 900, 86_400));

  const receipt: HandoffReceipt = {
    receiptId: `rcpt_${crypto.randomBytes(4).toString("hex")}`,
    ticketId: input.ticketId,
    fromOwner: existing.owner,
    fromSessionId: existing.sessionId,
    toOwner: input.toOwner.trim(),
    toSessionId: input.toSessionId.trim(),
    patchRef: input.patchRef,
    testsSummary: input.testsSummary,
    nextAction: input.nextAction.trim(),
    lastCursor: existing.lastCursor,
    acknowledgedAt: nowIso,
  };

  const nextLease: TicketLease = {
    ...existing,
    owner: receipt.toOwner,
    sessionId: receipt.toSessionId,
    acquiredAt: nowIso,
    expiresAt: new Date(nowMs + ttlSec * 1000).toISOString(),
    transportAt: nowIso,
    workerHeartbeatAt: nowIso,
    progressAt: nowIso,
    status: "active",
  };

  store.leases[input.ticketId] = nextLease;
  store.receipts.push(receipt);
  saveOpsStore(rootDir, store);
  return { lease: nextLease, receipt };
}

/**
 * Records an explicit human/agent reviewer verdict against a specific full candidate SHA.
 */
export function recordCandidateReview(
  rootDir: string,
  input: { candidateSha: string; reviewer: string; verdict: "approve" | "reject"; note?: string }
): CandidateReview {
  const sha = input.candidateSha.trim();
  const reviewer = input.reviewer.trim();
  if (!sha || !reviewer) throw new Error("candidateSha and reviewer are required");
  if (input.verdict !== "approve" && input.verdict !== "reject") {
    throw new Error('verdict must be "approve" or "reject" (summaries/heartbeats cannot be votes)');
  }
  const store = loadOpsStore(rootDir);
  const review: CandidateReview = {
    reviewId: `rev_${crypto.randomBytes(4).toString("hex")}`,
    candidateSha: sha,
    reviewer,
    verdict: input.verdict,
    note: input.note,
    reviewedAt: new Date().toISOString(),
  };
  store.reviews.push(review);
  saveOpsStore(rootDir, store);
  return review;
}

/**
 * Evaluates the 3-independent-review release gate on a clean candidate SHA.
 */
export function evaluateAylluReleaseGate(
  rootDir: string,
  candidateSha?: string,
  requiredApprovals = 3
): ReleaseGateEvaluation {
  const candidate = getGitCandidateSnapshot(rootDir);
  const targetSha = candidateSha?.trim() || candidate.commitSha;
  const store = loadOpsStore(rootDir);

  const staleReviews = store.reviews.filter((r) => r.candidateSha !== targetSha);
  const matching = store.reviews.filter((r) => r.candidateSha === targetSha);

  // Keep only each reviewer's latest explicit verdict on targetSha
  const latestByReviewer = new Map<string, CandidateReview>();
  for (const r of matching) latestByReviewer.set(r.reviewer.toLowerCase(), r);

  const validApprovals = [...latestByReviewer.values()].filter((r) => r.verdict === "approve");
  const rejections = [...latestByReviewer.values()].filter((r) => r.verdict === "reject");

  const blockers: string[] = [];
  if (!targetSha) blockers.push("No Git candidate commit SHA found");
  if (candidate.isGitRepo && !candidate.clean) {
    blockers.push(`Working tree has ${candidate.dirtyFiles.length} uncommitted change(s)`);
  }
  if (rejections.length > 0) {
    blockers.push(`${rejections.length} explicit rejection(s) on candidate ${targetSha.slice(0, 8)}`);
  }
  if (validApprovals.length < requiredApprovals) {
    blockers.push(`Needs ${requiredApprovals} independent approvals on ${targetSha.slice(0, 8)} (have ${validApprovals.length})`);
  }

  return {
    candidateSha: targetSha,
    cleanCandidate: candidate.isGitRepo ? candidate.clean : false,
    requiredApprovals,
    validApprovals,
    rejections,
    staleReviews,
    allowed: blockers.length === 0,
    blockers,
  };
}

/**
 * Returns the full Ayllu Mission Operations snapshot with stale heartbeat/progress flags.
 */
export function getAylluOpsSnapshot(
  rootDir: string,
  opts: { staleHeartbeatMs?: number; staleProgressMs?: number; nowMs?: number } = {}
): AylluOpsSnapshot {
  const nowMs = opts.nowMs ?? Date.now();
  const staleHb = opts.staleHeartbeatMs ?? 120_000;
  const staleProg = opts.staleProgressMs ?? 600_000;
  const store = loadOpsStore(rootDir);
  const candidate = getGitCandidateSnapshot(rootDir);

  const leases = Object.values(store.leases).map((l) => ({
    ...l,
    leaseExpired: Date.parse(l.expiresAt) <= nowMs,
    transportFresh: nowMs - Date.parse(l.transportAt) <= staleHb,
    heartbeatStale: nowMs - Date.parse(l.workerHeartbeatAt) > staleHb,
    progressStale: nowMs - Date.parse(l.progressAt) > staleProg,
    unansweredDeadlineMissed: Boolean(l.pendingQuestion && l.responseDeadline && Date.parse(l.responseDeadline) <= nowMs),
  }));

  return {
    candidate,
    leases,
    receipts: store.receipts.slice(-20).reverse(),
    reviews: store.reviews.slice(-30).reverse(),
    releaseGate: evaluateAylluReleaseGate(rootDir, candidate.commitSha),
    checkedAt: new Date(nowMs).toISOString(),
  };
}

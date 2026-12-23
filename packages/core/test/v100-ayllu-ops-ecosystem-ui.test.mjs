import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  getGitCandidateSnapshot,
  claimTicketLease,
  recordLeaseSignal,
  handoffTicketLease,
  recordCandidateReview,
  evaluateAylluReleaseGate,
  getAylluOpsSnapshot,
  scaffoldProjectFromIdea,
  runCiComplianceGate,
} from "../dist/index.js";
import { startStudioServer } from "../../studio/dist/server.js";

function initGitRepo(dir) {
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "ci@daath.ai"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "AIDE Test"], { cwd: dir, stdio: "ignore" });
  fs.writeFileSync(path.join(dir, "README.md"), "# Test Repo\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
}

test("Ayllu Mission Operations enforces single-owner leases, separate liveness timestamps, receipt-gated handoffs, and 3-review clean-SHA release gates", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-ayllu-ops-"));
  try {
    initGitRepo(tmp);
    const snap1 = getGitCandidateSnapshot(tmp);
    assert.equal(snap1.isGitRepo, true);
    assert.equal(snap1.branch, "main");
    assert.equal(snap1.clean, true);
    assert.match(snap1.commitSha, /^[0-9a-f]{40}$/);

    // 1. Claim single-owner lease & reject duplicate ownership
    const lease = claimTicketLease(tmp, {
      ticketId: "AYLLU-101",
      owner: "alice",
      sessionId: "sess_a1",
      leaseSeconds: 600,
      lastCursor: "src/main.ts:42",
      pendingQuestion: "Confirm schema migration?",
      responseDeadline: new Date(Date.now() - 10_000).toISOString(),
    });
    assert.equal(lease.owner, "alice");
    assert.throws(
      () => claimTicketLease(tmp, { ticketId: "AYLLU-101", owner: "bob", sessionId: "sess_b1" }),
      /already leased by alice/
    );

    // 2. Responsive transport does NOT make stale worker heartbeat look fresh
    const oldTs = new Date(Date.now() - 900_000).toISOString();
    const freshTs = new Date().toISOString();
    recordLeaseSignal(tmp, { ticketId: "AYLLU-101", owner: "alice", sessionId: "sess_a1", kind: "heartbeat", atIso: oldTs });
    recordLeaseSignal(tmp, { ticketId: "AYLLU-101", owner: "alice", sessionId: "sess_a1", kind: "progress", atIso: oldTs });
    recordLeaseSignal(tmp, { ticketId: "AYLLU-101", owner: "alice", sessionId: "sess_a1", kind: "transport", atIso: freshTs });

    const opsState = getAylluOpsSnapshot(tmp);
    const l = opsState.leases.find((x) => x.ticketId === "AYLLU-101");
    assert.equal(l.transportFresh, true);
    assert.equal(l.heartbeatStale, true);
    assert.equal(l.progressStale, true);
    assert.equal(l.unansweredDeadlineMissed, true);

    // 3. Handoff requires explicit receipt (acknowledged: true)
    assert.throws(
      () =>
        handoffTicketLease(tmp, {
          ticketId: "AYLLU-101",
          fromOwner: "alice",
          fromSessionId: "sess_a1",
          toOwner: "bob",
          toSessionId: "sess_b1",
          nextAction: "Run parity tests",
          acknowledged: false,
        }),
      /explicit receipt/
    );

    const handed = handoffTicketLease(tmp, {
      ticketId: "AYLLU-101",
      fromOwner: "alice",
      fromSessionId: "sess_a1",
      toOwner: "bob",
      toSessionId: "sess_b1",
      nextAction: "Run parity tests",
      patchRef: "patch/ayllu-101.diff",
      testsSummary: "255/255 passing",
      acknowledged: true,
    });
    assert.equal(handed.lease.owner, "bob");
    assert.equal(handed.receipt.lastCursor, "src/main.ts:42");
    assert.equal(handed.receipt.fromOwner, "alice");

    // 4. Ignore .aide/ state in git so we test clean vs dirty candidate deterministically
    fs.writeFileSync(path.join(tmp, ".gitignore"), ".aide/\n", "utf8");
    execFileSync("git", ["add", ".gitignore"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "gitignore"], { cwd: tmp, stdio: "ignore" });
    const cleanSha = getGitCandidateSnapshot(tmp).commitSha;

    // Review on OLD SHA becomes stale when candidate changes
    recordCandidateReview(tmp, { candidateSha: snap1.commitSha, reviewer: "rev1", verdict: "approve" });
    let gate = evaluateAylluReleaseGate(tmp, cleanSha);
    assert.equal(gate.allowed, false);
    assert.equal(gate.staleReviews.length, 1);
    assert.equal(gate.validApprovals.length, 0);

    // Duplicate approvals from same reviewer count only once; rejection blocks release
    recordCandidateReview(tmp, { candidateSha: cleanSha, reviewer: "rev1", verdict: "approve" });
    recordCandidateReview(tmp, { candidateSha: cleanSha, reviewer: "rev1", verdict: "approve" });
    recordCandidateReview(tmp, { candidateSha: cleanSha, reviewer: "rev2", verdict: "approve" });
    assert.equal(evaluateAylluReleaseGate(tmp, cleanSha).allowed, false);

    recordCandidateReview(tmp, { candidateSha: cleanSha, reviewer: "rev3", verdict: "reject", note: "needs check" });
    gate = evaluateAylluReleaseGate(tmp, cleanSha);
    assert.equal(gate.allowed, false);
    assert.equal(gate.rejections.length, 1);

    // All 3 distinct reviewers approving clean SHA unlocks release gate
    recordCandidateReview(tmp, { candidateSha: cleanSha, reviewer: "rev3", verdict: "approve" });
    gate = evaluateAylluReleaseGate(tmp, cleanSha);
    assert.equal(gate.allowed, true);
    assert.equal(gate.validApprovals.length, 3);
    assert.equal(gate.blockers.length, 0);

    // Uncommitted change blocks release even with 3 approvals
    fs.writeFileSync(path.join(tmp, "dirty.txt"), "wip\n", "utf8");
    gate = evaluateAylluReleaseGate(tmp, cleanSha);
    assert.equal(gate.allowed, false);
    assert.ok(gate.blockers.some((b) => b.includes("uncommitted")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Ecosystem HTTP API serves Ayllu Ops (409 conflict, 400 unacked handoff) and Idea-to-Project passes CI gate", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-eco-http-"));
  const ideaDir = path.join(tmp, "my-idea-app");
  scaffoldProjectFromIdea({
    idea: "Customer billing auditor with Ayllu debate, Chaski search, and ANP identity",
    targetDir: ideaDir,
    projectName: "billing-auditor",
  });

  // Verify scaffolded project passes FULL AIDE CI Compliance Gate (including schema validation!) right out of the box
  const ci = runCiComplianceGate(ideaDir);
  assert.equal(ci.passed, true, `Expected generated project CI gate to pass: ${ci.stepSummaryMarkdown}`);
  assert.equal(ci.checks.find((c) => c.id === "schema-validation")?.passed, true);
  assert.equal(ci.checks.find((c) => c.id === "owasp-llm-agentic")?.passed, true);

  initGitRepo(ideaDir);
  fs.writeFileSync(path.join(ideaDir, ".gitignore"), ".aide/\n", "utf8");
  execFileSync("git", ["add", ".gitignore"], { cwd: ideaDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "ignore aide state"], { cwd: ideaDir, stdio: "ignore" });

  const { server, url } = await startStudioServer({ projectDir: ideaDir, port: 0 });
  const parsed = new URL(url);
  const base = parsed.origin;
  const token = parsed.hash.replace(/^#token=/, "");
  const headers = { "X-AIDE-Token": token, "Content-Type": "application/json" };

  try {
    // 1. GET /api/ecosystem/ayllu/ops returns real git snapshot
    const ops = await (await fetch(`${base}/api/ecosystem/ayllu/ops`, { headers })).json();
    assert.equal(ops.candidate.isGitRepo, true);
    assert.equal(ops.releaseGate.allowed, false);

    // 2. Claim lease succeeds; duplicate claim returns HTTP 409
    const r1 = await fetch(`${base}/api/ecosystem/ayllu/lease`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ticketId: "ECO-1", owner: "alice", sessionId: "s1" }),
    });
    assert.equal(r1.status, 200);

    const rConflict = await fetch(`${base}/api/ecosystem/ayllu/lease`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ticketId: "ECO-1", owner: "bob", sessionId: "s2" }),
    });
    assert.equal(rConflict.status, 409);

    // 3. Unacknowledged handoff returns HTTP 400
    const rBadHandoff = await fetch(`${base}/api/ecosystem/ayllu/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ticketId: "ECO-1", fromOwner: "alice", fromSessionId: "s1", toOwner: "bob", toSessionId: "s2", nextAction: "review", acknowledged: false }),
    });
    assert.equal(rBadHandoff.status, 400);

    // 4. Static Ecosystem UI module is served cleanly
    const uiRes = await fetch(`${base}/ecosystem.js`);
    assert.equal(uiRes.status, 200);
    const uiCode = await uiRes.text();
    assert.match(uiCode, /export async function ecosystemPage/);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

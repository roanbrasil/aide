import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CollabWorkspaceSession,
  recordDvrFrame,
  listDvrSessions,
  loadDvrFrames,
  scrubDvrSession,
  diffDvrFrames,
  exportDvrMarkdown,
} from "../dist/index.js";

test("Time-Travel Session DVR records, scrubs, diffs, and exports Markdown replays", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-dvr-"));
  try {
    const f0 = recordDvrFrame(tmp, "demo-session", {
      kind: "edit",
      actor: "Alice",
      relPath: "app.py",
      line: 1,
      col: 1,
      content: "x = 1\ny = 2\n",
      summary: "Initial version",
    });
    assert.equal(f0.index, 0);

    recordDvrFrame(tmp, "demo-session", {
      kind: "cursor",
      actor: "Bob",
      relPath: "app.py",
      line: 2,
      col: 5,
      summary: "Bob inspected line 2",
    });

    const f2 = recordDvrFrame(tmp, "demo-session", {
      kind: "edit",
      actor: "Alice",
      relPath: "app.py",
      line: 2,
      col: 1,
      content: "x = 1\ny = 42\nz = x + y\n",
      summary: "Updated y and added z",
    });
    assert.equal(f2.index, 2);

    const sessions = listDvrSessions(tmp);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].sessionId, "demo-session");
    assert.equal(sessions[0].frameCount, 3);
    assert.deepEqual(sessions[0].actors.sort(), ["Alice", "Bob"]);

    const frames = loadDvrFrames(tmp, "demo-session");
    assert.equal(frames.length, 3);

    // Scrub back to frame 0 -> must restore original file content
    const snap0 = scrubDvrSession(tmp, "demo-session", 0);
    assert.equal(snap0.files["app.py"], "x = 1\ny = 2\n");
    assert.equal(snap0.atIndex, 0);

    // Scrub to latest frame 2 -> must show updated file + Bob's cursor
    const snap2 = scrubDvrSession(tmp, "demo-session", 2);
    assert.equal(snap2.files["app.py"], "x = 1\ny = 42\nz = x + y\n");
    assert.equal(snap2.cursors.Bob.line, 2);
    assert.equal(snap2.cursors.Bob.col, 5);

    // Diff frame 0 -> frame 2
    const diff = diffDvrFrames(tmp, "demo-session", 0, 2, "app.py");
    assert.ok(diff.added >= 2);
    assert.ok(diff.removed >= 1);

    // Export Markdown
    const md = exportDvrMarkdown(tmp, "demo-session");
    assert.match(md, /# AIDE Session DVR Replay/);
    assert.match(md, /Updated y and added z/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("CollabWorkspaceSession supports colored cursors, selections, Follow User mode, and auto-DVR", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-collab-follow-"));
  try {
    fs.writeFileSync(path.join(tmp, "main.py"), "print('v1')\n", "utf8");
    const session = new CollabWorkspaceSession(tmp);
    session.attachDvr("live-pair");

    const events = [];
    session.subscribe((ev) => events.push(ev));

    const alice = session.joinPeer({ peerId: "p_alice", name: "Alice" });
    const bob = session.joinPeer({ peerId: "p_bob", name: "Bob" });
    assert.notEqual(alice.color, bob.color);

    // Bob follows Alice
    const updatedBob = session.setFollowTarget("p_bob", "p_alice");
    assert.equal(updatedBob?.followingPeerId, "p_alice");
    assert.equal(session.getFollowersOf("p_alice").length, 1);
    assert.ok(events.some((e) => e.type === "peer.following" && e.targetPeerId === "p_alice"));

    // Alice moves cursor with a selection range and edits main.py
    const moved = session.updateCursor("p_alice", {
      activeFile: "main.py",
      cursorLine: 1,
      cursorCol: 7,
      selectionEndLine: 1,
      selectionEndCol: 11,
    });
    assert.equal(moved?.selectionEndCol, 11);

    session.applyEdit({
      relPath: "main.py",
      content: "print('v2')\n",
      peerId: "p_alice",
    });

    // Verify auto-DVR captured follow, cursor, and edit frames
    const frames = loadDvrFrames(tmp, "live-pair");
    assert.equal(frames.length, 3);
    assert.deepEqual(
      frames.map((f) => f.kind),
      ["follow", "cursor", "edit"]
    );
    const latest = scrubDvrSession(tmp, "live-pair");
    assert.equal(latest.files["main.py"], "print('v2')\n");

    // When Alice leaves, Bob's follow target clears cleanly
    session.leavePeer("p_alice");
    assert.equal(session.getFollowersOf("p_alice").length, 0);
    const bobAfter = session.listPeers().find((p) => p.peerId === "p_bob");
    assert.equal(bobAfter?.followingPeerId, null);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

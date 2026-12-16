import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CollabWorkspaceSession, threeWayMergeLines } from "../dist/index.js";

test("Real-time Collab 3-way merge preserves concurrent edits on different lines", () => {
  const base = "line1\nline2\nline3";
  const peerA = "LINE_ONE_BY_A\nline2\nline3";
  const peerB = "line1\nline2\nLINE_THREE_BY_B";
  const merged = threeWayMergeLines(base, peerA, peerB);
  assert.equal(merged.merged, true);
  assert.equal(merged.conflictLines.length, 0);
  assert.equal(merged.content, "LINE_ONE_BY_A\nline2\nLINE_THREE_BY_B");
});

test("Real-time Collab Workspace tracks live presence, cursors, concurrent edits on disk, and broadcasts events", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-collab-"));
  try {
    fs.writeFileSync(path.join(dir, "main.py"), "a = 1\nb = 2\nc = 3\n", "utf8");
    const session = new CollabWorkspaceSession(dir);
    const events = [];
    const unsub = session.subscribe((ev) => events.push(ev));

    const alice = session.joinPeer({ peerId: "alice", name: "Alice" });
    const bob = session.joinPeer({ peerId: "bob", name: "Bob" });
    assert.equal(session.listPeers().length, 2);
    assert.notEqual(alice.color, bob.color);

    session.updateCursor("alice", { activeFile: "main.py", cursorLine: 1, cursorCol: 5 });
    const doc = session.openDocument("main.py");
    assert.equal(doc.revision, 1);

    // Alice edits line 1 from rev 1
    const r1 = session.applyEdit({
      relPath: "main.py",
      content: "a = 100\nb = 2\nc = 3\n",
      baseRevision: 1,
      peerId: "alice",
    });
    assert.equal(r1.revision, 2);
    assert.equal(r1.merged, false);

    // Bob concurrently edits line 3 still based on rev 1 -> auto 3-way merge!
    const r2 = session.applyEdit({
      relPath: "main.py",
      content: "a = 1\nb = 2\nc = 300\n",
      baseRevision: 1,
      peerId: "bob",
    });
    assert.equal(r2.revision, 3);
    assert.equal(r2.merged, true);
    assert.equal(r2.conflictLines.length, 0);
    assert.equal(r2.content, "a = 100\nb = 2\nc = 300\n");

    // Verify Git-backed file on disk has both Alice's and Bob's edits
    assert.equal(fs.readFileSync(path.join(dir, "main.py"), "utf8"), "a = 100\nb = 2\nc = 300\n");
    assert.ok(events.some((e) => e.type === "doc.updated" && e.peerId === "bob" && e.merged === true));

    session.leavePeer("bob");
    assert.equal(session.listPeers().length, 1);
    unsub();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

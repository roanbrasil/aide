import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { resolveInProject } from "../harness/files.js";
import { recordDvrFrame } from "./session-dvr.js";

export interface CollabPeer {
  peerId: string;
  name: string;
  color: string;
  activeFile?: string;
  cursorLine?: number;
  cursorCol?: number;
  selectionEndLine?: number;
  selectionEndCol?: number;
  followingPeerId?: string | null;
  joinedAt: string;
  lastSeen: string;
}

export interface CollabDocumentState {
  relPath: string;
  content: string;
  revision: number;
  lastEditor?: string;
  updatedAt: string;
}

export interface CollabEditResult {
  relPath: string;
  content: string;
  revision: number;
  merged: boolean;
  conflictLines: number[];
  peerId: string;
}

export type CollabEvent =
  | { type: "presence.snapshot"; peers: CollabPeer[] }
  | { type: "peer.joined"; peer: CollabPeer; peers: CollabPeer[] }
  | { type: "peer.left"; peerId: string; peers: CollabPeer[] }
  | { type: "cursor.moved"; peer: CollabPeer; peers: CollabPeer[] }
  | { type: "peer.following"; peerId: string; targetPeerId: string | null; peers: CollabPeer[] }
  | { type: "doc.updated"; relPath: string; content: string; revision: number; peerId: string; peerName: string; merged: boolean };

const PEER_COLORS = ["#4f8cff", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4", "#ef4444", "#84cc16"];

/**
 * Performs a deterministic 3-way line merge when two collaborators edit different lines
 * from the same `baseContent` concurrently.
 */
export function threeWayMergeLines(
  baseContent: string,
  currentContent: string,
  incomingContent: string
): { content: string; merged: boolean; conflictLines: number[] } {
  const base = baseContent.split("\n");
  const cur = currentContent.split("\n");
  const inc = incomingContent.split("\n");
  const maxLen = Math.max(base.length, cur.length, inc.length);
  const out: string[] = [];
  const conflictLines: number[] = [];

  for (let i = 0; i < maxLen; i++) {
    const b = base[i];
    const c = cur[i];
    const n = inc[i];
    if (c === n) {
      if (c !== undefined) out.push(c);
    } else if (c === b) {
      if (n !== undefined) out.push(n);
    } else if (n === b) {
      if (c !== undefined) out.push(c);
    } else {
      // Both peers modified the same line concurrently: keep incoming (last-write-wins) and record conflict line
      conflictLines.push(i + 1);
      if (n !== undefined) out.push(n);
      else if (c !== undefined) out.push(c);
    }
  }
  return { content: out.join("\n"), merged: true, conflictLines };
}

/**
 * Real-time Google Docs-style collaborative workspace manager backed directly by project files on disk.
 */
export class CollabWorkspaceSession {
  private readonly rootDir: string;
  private readonly peers = new Map<string, CollabPeer>();
  private readonly docs = new Map<string, CollabDocumentState>();
  private readonly revHistory = new Map<string, Map<number, string>>();
  private readonly listeners = new Set<(event: CollabEvent) => void>();
  private colorCursor = 0;
  private dvrSessionId: string | null = null;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  /**
   * Attaches a Session DVR recording ID so edits, cursors, and follow changes are persisted to `.aide/runs/dvr/`.
   */
  attachDvr(sessionId: string | null): void {
    this.dvrSessionId = sessionId ? sessionId.trim() : null;
  }

  getDvrSessionId(): string | null {
    return this.dvrSessionId;
  }

  subscribe(listener: (event: CollabEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: CollabEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  listPeers(): CollabPeer[] {
    return [...this.peers.values()];
  }

  joinPeer(input: { peerId?: string; name?: string } = {}): CollabPeer {
    const peerId = input.peerId?.trim() || `peer_${crypto.randomBytes(4).toString("hex")}`;
    const existing = this.peers.get(peerId);
    const now = new Date().toISOString();
    if (existing) {
      existing.name = input.name?.trim() || existing.name;
      existing.lastSeen = now;
      this.emit({ type: "presence.snapshot", peers: this.listPeers() });
      return existing;
    }
    const color = PEER_COLORS[this.colorCursor++ % PEER_COLORS.length];
    const peer: CollabPeer = {
      peerId,
      name: input.name?.trim() || `User-${peerId.slice(-4)}`,
      color,
      joinedAt: now,
      lastSeen: now,
    };
    this.peers.set(peerId, peer);
    this.emit({ type: "peer.joined", peer, peers: this.listPeers() });
    return peer;
  }

  leavePeer(peerId: string): boolean {
    const existed = this.peers.delete(peerId);
    if (existed) {
      for (const peer of this.peers.values()) {
        if (peer.followingPeerId === peerId) peer.followingPeerId = null;
      }
      this.emit({ type: "peer.left", peerId, peers: this.listPeers() });
    }
    return existed;
  }

  updateCursor(
    peerId: string,
    cursor: {
      activeFile?: string;
      cursorLine?: number;
      cursorCol?: number;
      selectionEndLine?: number;
      selectionEndCol?: number;
    }
  ): CollabPeer | undefined {
    const peer = this.peers.get(peerId);
    if (!peer) return undefined;
    peer.activeFile = cursor.activeFile ?? peer.activeFile;
    peer.cursorLine = cursor.cursorLine ?? peer.cursorLine;
    peer.cursorCol = cursor.cursorCol ?? peer.cursorCol;
    peer.selectionEndLine = cursor.selectionEndLine;
    peer.selectionEndCol = cursor.selectionEndCol;
    peer.lastSeen = new Date().toISOString();
    this.emit({ type: "cursor.moved", peer, peers: this.listPeers() });
    if (this.dvrSessionId) {
      recordDvrFrame(this.rootDir, this.dvrSessionId, {
        kind: "cursor",
        actor: peer.name,
        relPath: peer.activeFile,
        line: peer.cursorLine,
        col: peer.cursorCol,
        summary: `${peer.name} moved cursor to ${peer.activeFile ?? "?"}:${peer.cursorLine ?? 1}:${peer.cursorCol ?? 1}`,
      });
    }
    return peer;
  }

  /**
   * Enables or disables Follow User mode for `peerId`.
   */
  setFollowTarget(peerId: string, targetPeerId: string | null): CollabPeer | undefined {
    const peer = this.peers.get(peerId);
    if (!peer) return undefined;
    const validTarget = targetPeerId && targetPeerId !== peerId && this.peers.has(targetPeerId) ? targetPeerId : null;
    peer.followingPeerId = validTarget;
    peer.lastSeen = new Date().toISOString();
    this.emit({ type: "peer.following", peerId, targetPeerId: validTarget, peers: this.listPeers() });
    if (this.dvrSessionId) {
      const targetName = validTarget ? this.peers.get(validTarget)?.name ?? validTarget : "none";
      recordDvrFrame(this.rootDir, this.dvrSessionId, {
        kind: "follow",
        actor: peer.name,
        summary: validTarget ? `${peer.name} started following ${targetName}` : `${peer.name} stopped following`,
        meta: { targetPeerId: validTarget },
      });
    }
    return peer;
  }

  getFollowersOf(targetPeerId: string): CollabPeer[] {
    return [...this.peers.values()].filter((p) => p.followingPeerId === targetPeerId);
  }

  openDocument(relPath: string): CollabDocumentState {
    const abs = resolveInProject(this.rootDir, relPath);
    const diskContent = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
    const existing = this.docs.get(relPath);
    if (existing && existing.content === diskContent) return existing;

    const doc: CollabDocumentState = {
      relPath,
      content: diskContent,
      revision: existing ? existing.revision + 1 : 1,
      updatedAt: new Date().toISOString(),
    };
    this.docs.set(relPath, doc);
    const hist = this.revHistory.get(relPath) ?? new Map<number, string>();
    hist.set(doc.revision, doc.content);
    this.revHistory.set(relPath, hist);
    return doc;
  }

  applyEdit(input: {
    relPath: string;
    content: string;
    baseRevision?: number;
    peerId: string;
    peerName?: string;
  }): CollabEditResult {
    const abs = resolveInProject(this.rootDir, input.relPath);
    const current = this.openDocument(input.relPath);
    const hist = this.revHistory.get(input.relPath) ?? new Map<number, string>();

    let finalContent = input.content;
    let merged = false;
    let conflictLines: number[] = [];

    if (
      typeof input.baseRevision === "number" &&
      input.baseRevision < current.revision &&
      hist.has(input.baseRevision)
    ) {
      const baseContent = hist.get(input.baseRevision)!;
      const m = threeWayMergeLines(baseContent, current.content, input.content);
      finalContent = m.content;
      merged = m.merged;
      conflictLines = m.conflictLines;
    }

    const nextRev = current.revision + 1;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, finalContent, "utf8");

    const peer = this.peers.get(input.peerId);
    const peerName = input.peerName ?? peer?.name ?? input.peerId;
    const updated: CollabDocumentState = {
      relPath: input.relPath,
      content: finalContent,
      revision: nextRev,
      lastEditor: peerName,
      updatedAt: new Date().toISOString(),
    };
    this.docs.set(input.relPath, updated);
    hist.set(nextRev, finalContent);
    if (hist.size > 30) {
      const oldest = Math.min(...hist.keys());
      hist.delete(oldest);
    }
    this.revHistory.set(input.relPath, hist);

    this.emit({
      type: "doc.updated",
      relPath: input.relPath,
      content: finalContent,
      revision: nextRev,
      peerId: input.peerId,
      peerName,
      merged,
    });

    if (this.dvrSessionId) {
      recordDvrFrame(this.rootDir, this.dvrSessionId, {
        kind: "edit",
        actor: peerName,
        relPath: input.relPath,
        content: finalContent,
        summary: `${peerName} edited ${input.relPath} (rev ${nextRev}${merged ? ", merged" : ""})`,
        meta: { revision: nextRev, merged, conflictLines },
      });
    }

    return {
      relPath: input.relPath,
      content: finalContent,
      revision: nextRev,
      merged,
      conflictLines,
      peerId: input.peerId,
    };
  }
}

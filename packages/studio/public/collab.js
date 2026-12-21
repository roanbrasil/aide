import { api, h, toast } from "./ui.js";

/**
 * Real-time Google Docs-style collaboration client for AIDE Studio Web.
 * - Connects over SSE (`/api/collab/stream`)
 * - Renders live peer presence avatars in `#toolbar` with click-to-Follow User mode
 * - Renders colored remote cursors & selections inline in Monaco via `deltaDecorations`
 * - Syncs concurrent file edits with 3-way merge
 * - Includes an interactive Time-Travel Session DVR recorder & frame-by-frame scrubber
 */
export function initRealtimeCollab({ getEditor, getActivePath, getOpenFile, openFile, onRemoteFileUpdate }) {
  const peerId = sessionStorage.getItem("aide.collab.peerId") || `u_${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem("aide.collab.peerId", peerId);
  let displayName = localStorage.getItem("aide.collab.name") || `Dev-${peerId.slice(-4)}`;
  const revisions = new Map();
  let peers = [];
  let followingPeerId = null;
  let dvrRecordingSession = null;
  let applyingRemote = false;
  let editTimer = null;
  let cursorDecorationIds = [];

  const styleEl = document.createElement("style");
  styleEl.id = "aide-collab-cursor-styles";
  document.head.appendChild(styleEl);

  const bar = h("div", {
    id: "collab-bar",
    style: "display:inline-flex;align-items:center;gap:6px;margin-left:auto;padding-right:8px;max-width:32vw;overflow-x:auto;",
  });

  function safeCssId(id) {
    return String(id || "x").replace(/[^a-zA-Z0-9_-]/g, "_");
  }

  function updateCursorStyles() {
    const rules = peers
      .filter((p) => p.peerId !== peerId)
      .map((p) => {
        const cls = safeCssId(p.peerId);
        const label = JSON.stringify(` ${p.name} `);
        return `
.aide-rc-${cls} { border-left: 2px solid ${p.color}; margin-left: -1px; }
.aide-rc-tag-${cls}::after {
  content: ${label};
  background: ${p.color};
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  padding: 0 4px;
  border-radius: 3px;
  margin-left: 2px;
  vertical-align: top;
  pointer-events: none;
}
.aide-rsel-${cls} { background: ${p.color}33; }`;
      });
    styleEl.textContent = rules.join("\n");
  }

  function renderRemoteCursors() {
    const editor = getEditor?.();
    const activePath = getActivePath?.();
    if (!editor || !activePath || typeof monaco === "undefined") return;
    updateCursorStyles();

    const decorations = [];
    for (const p of peers) {
      if (p.peerId === peerId) continue;
      if (p.activeFile !== activePath || !p.cursorLine) continue;
      const cls = safeCssId(p.peerId);
      const line = Math.max(1, p.cursorLine);
      const col = Math.max(1, p.cursorCol || 1);

      decorations.push({
        range: new monaco.Range(line, col, line, col),
        options: {
          className: `aide-rc-${cls}`,
          afterContentClassName: `aide-rc-tag-${cls}`,
          hoverMessage: { value: `**${p.name}** (line ${line}, col ${col})` },
          stickiness: 1,
        },
      });

      if (
        p.selectionEndLine &&
        p.selectionEndCol &&
        (p.selectionEndLine !== line || p.selectionEndCol !== col)
      ) {
        const startLine = Math.min(line, p.selectionEndLine);
        const endLine = Math.max(line, p.selectionEndLine);
        const startCol = line <= p.selectionEndLine ? col : p.selectionEndCol;
        const endCol = line <= p.selectionEndLine ? p.selectionEndCol : col;
        decorations.push({
          range: new monaco.Range(startLine, startCol, endLine, endCol),
          options: { className: `aide-rsel-${cls}` },
        });
      }
    }

    cursorDecorationIds = editor.deltaDecorations(cursorDecorationIds, decorations);
  }

  async function followPeerCursor(peer) {
    if (!peer || peer.peerId !== followingPeerId) return;
    if (peer.activeFile && peer.activeFile !== getActivePath?.() && typeof openFile === "function") {
      try {
        await openFile(peer.activeFile);
      } catch {
        // ignore if file cannot be opened
      }
    }
    const editor = getEditor?.();
    if (editor && peer.cursorLine) {
      editor.revealLineInCenter(peer.cursorLine);
    }
  }

  function toggleFollow(targetId) {
    followingPeerId = followingPeerId === targetId ? null : targetId;
    api("/api/collab/follow", { peerId, targetPeerId: followingPeerId }, "POST").catch(() => {});
    const target = peers.find((p) => p.peerId === followingPeerId);
    if (target) {
      toast(`Following ${target.name} — editor will track their file & cursor.`);
      followPeerCursor(target);
    } else {
      toast("Stopped following collaborator.");
    }
    renderPresence();
  }

  function openDvrModal() {
    document.getElementById("aide-dvr-modal")?.remove();
    let currentSessionId = dvrRecordingSession || "";
    let totalFrames = 0;
    let currentIdx = 0;
    let playTimer = null;

    const statusEl = h("div", { style: "font-size:12px;opacity:.8;" }, "Select or record a Session DVR timeline.");
    const sessionSelect = h("select", { style: "padding:4px 8px;border-radius:6px;background:var(--bg);color:var(--fg);border:1px solid var(--border);" });
    const slider = h("input", { type: "range", min: "0", max: "0", value: "0", style: "width:100%;" });
    const frameMetaEl = h("div", { style: "font-size:12px;font-family:monospace;padding:6px 8px;background:rgba(255,255,255,.04);border-radius:6px;" }, "No frame loaded.");
    const fileSelect = h("select", { style: "padding:4px 8px;border-radius:6px;background:var(--bg);color:var(--fg);border:1px solid var(--border);" });
    const previewEl = h("pre", { style: "max-height:280px;overflow:auto;font-size:12px;padding:10px;background:#0d1016;color:#e5e7eb;border-radius:6px;margin:0;white-space:pre-wrap;" }, "");
    let latestSnapshot = null;

    function renderSelectedFile() {
      if (!latestSnapshot) return;
      const f = fileSelect.value || Object.keys(latestSnapshot.files || {})[0];
      previewEl.textContent = f ? latestSnapshot.files[f] ?? "" : "(No file snapshots at this frame)";
    }

    async function loadFrame(idx) {
      if (!currentSessionId) return;
      const snap = await api(`/api/dvr/scrub?sessionId=${encodeURIComponent(currentSessionId)}&at=${idx}`);
      latestSnapshot = snap;
      totalFrames = snap.totalFrames || 0;
      currentIdx = Math.max(0, snap.atIndex ?? 0);
      slider.max = String(Math.max(0, totalFrames - 1));
      slider.value = String(currentIdx);
      const fr = snap.activeFrame;
      frameMetaEl.textContent = fr
        ? `Frame ${currentIdx + 1}/${totalFrames} • [${fr.kind}] ${fr.actor} @ ${fr.timestamp} — ${fr.summary}`
        : "Empty session";
      const fileKeys = Object.keys(snap.files || {});
      const prev = fileSelect.value;
      fileSelect.replaceChildren(...fileKeys.map((k) => h("option", { value: k }, k)));
      if (prev && fileKeys.includes(prev)) fileSelect.value = prev;
      else if (fr?.relPath && fileKeys.includes(fr.relPath)) fileSelect.value = fr.relPath;
      renderSelectedFile();
    }

    async function refreshSessions() {
      const data = await api("/api/dvr/sessions");
      dvrRecordingSession = data.activeSessionId || null;
      const list = data.sessions || [];
      sessionSelect.replaceChildren(
        ...list.map((s) => h("option", { value: s.sessionId }, `${s.sessionId} (${s.frameCount} frames)`))
      );
      if (list.length > 0) {
        currentSessionId = currentSessionId && list.some((s) => s.sessionId === currentSessionId) ? currentSessionId : list[0].sessionId;
        sessionSelect.value = currentSessionId;
        await loadFrame(list.find((s) => s.sessionId === currentSessionId)?.frameCount - 1 || 0);
      }
      statusEl.textContent = dvrRecordingSession
        ? `● Recording live to "${dvrRecordingSession}"`
        : `${list.length} recorded session(s) available.`;
      renderPresence();
    }

    sessionSelect.onchange = () => {
      currentSessionId = sessionSelect.value;
      loadFrame(0);
    };
    fileSelect.onchange = renderSelectedFile;
    slider.oninput = () => loadFrame(Number(slider.value));

    const recBtn = h(
      "button",
      {
        class: "btn",
        onclick: async () => {
          const next = dvrRecordingSession ? null : `session_${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
          await api("/api/dvr/attach", { sessionId: next }, "POST");
          dvrRecordingSession = next;
          toast(next ? `Session DVR recording started (${next})` : "Session DVR recording stopped");
          await refreshSessions();
        },
      },
      dvrRecordingSession ? "■ Stop Rec" : "● Start Rec"
    );

    const playBtn = h(
      "button",
      {
        class: "btn",
        onclick: () => {
          if (playTimer) {
            clearInterval(playTimer);
            playTimer = null;
            playBtn.textContent = "▶ Play";
            return;
          }
          playBtn.textContent = "⏸ Pause";
          playTimer = setInterval(() => {
            if (currentIdx + 1 >= totalFrames) {
              clearInterval(playTimer);
              playTimer = null;
              playBtn.textContent = "▶ Play";
              return;
            }
            loadFrame(currentIdx + 1);
          }, 550);
        },
      },
      "▶ Play"
    );

    const exportBtn = h(
      "button",
      {
        class: "btn",
        onclick: async () => {
          if (!currentSessionId) return;
          const res = await api(`/api/dvr/export?sessionId=${encodeURIComponent(currentSessionId)}`);
          navigator.clipboard?.writeText(res.markdown || "").catch(() => {});
          toast("DVR Markdown timeline copied to clipboard!");
        },
      },
      "Export MD"
    );

    const closeBtn = h(
      "button",
      {
        class: "btn",
        onclick: () => {
          if (playTimer) clearInterval(playTimer);
          modal.remove();
        },
      },
      "Close"
    );

    const modal = h(
      "div",
      {
        id: "aide-dvr-modal",
        style:
          "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;",
      },
      h(
        "div",
        {
          style:
            "width:min(820px,95vw);background:var(--panel,#171b24);border:1px solid var(--border,#2a3140);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px;box-shadow:0 20px 50px rgba(0,0,0,.5);",
        },
        h(
          "div",
          { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;" },
          h("strong", { style: "font-size:15px;" }, "⏱ Time-Travel Session DVR"),
          h("div", { style: "display:flex;gap:6px;" }, recBtn, exportBtn, closeBtn)
        ),
        statusEl,
        h("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap;" }, sessionSelect, playBtn, fileSelect),
        slider,
        frameMetaEl,
        previewEl
      )
    );
    document.body.appendChild(modal);
    refreshSessions().catch(() => {});
  }

  function renderPresence() {
    const initials = (n) => (n || "?").trim().slice(0, 2).toUpperCase();
    const pills = peers.map((p) => {
      const isMe = p.peerId === peerId;
      const isFollowing = p.peerId === followingPeerId;
      const tip = `${p.name}${p.activeFile ? ` — ${p.activeFile}${p.cursorLine ? `:${p.cursorLine}` : ""}` : ""}${isMe ? " (you)" : isFollowing ? " (Following — click to stop)" : " (Click to Follow)"}`;
      return h(
        "span",
        {
          title: tip,
          onclick: isMe ? undefined : () => toggleFollow(p.peerId),
          style: `display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:999px;background:${p.color};color:#fff;font-size:11px;font-weight:700;border:${isFollowing ? "2px solid #f59e0b" : isMe ? "2px solid #fff" : "1px solid rgba(255,255,255,.3)"};cursor:${isMe ? "default" : "pointer"};box-shadow:${isFollowing ? "0 0 0 2px rgba(245,158,11,.45)" : "none"};`,
        },
        initials(p.name)
      );
    });

    const followingPeer = peers.find((p) => p.peerId === followingPeerId);
    const followBadge = followingPeer
      ? h(
          "button",
          {
            class: "btn",
            title: "Click to stop following",
            style: `font-size:11px;padding:3px 7px;border-color:${followingPeer.color};color:${followingPeer.color};`,
            onclick: () => toggleFollow(followingPeerId),
          },
          `Following ${followingPeer.name} ×`
        )
      : null;

    const dvrBtn = h(
      "button",
      {
        class: "btn",
        title: "Open Time-Travel Session DVR (Record & Replay edits/cursors)",
        style: `font-size:11px;padding:3px 7px;${dvrRecordingSession ? "border-color:#ef4444;color:#ef4444;" : ""}`,
        onclick: openDvrModal,
      },
      dvrRecordingSession ? "● DVR" : "DVR"
    );

    const renameBtn = h(
      "button",
      {
        class: "btn",
        title: "Change your collaboration display name",
        style: "font-size:11px;padding:3px 7px;",
        onclick: () => {
          const next = window.prompt("Your display name for live collaboration:", displayName);
          if (next && next.trim()) {
            displayName = next.trim();
            localStorage.setItem("aide.collab.name", displayName);
            api("/api/collab/join", { peerId, name: displayName }, "POST").catch(() => {});
          }
        },
      },
      `Live (${peers.length})`
    );

    const shareBtn = h(
      "button",
      {
        class: "btn",
        title: "Copy Studio URL to collaborate in another browser tab or machine",
        style: "font-size:11px;padding:3px 7px;",
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(location.origin + location.pathname);
            toast("Studio address copied. Collaborators need their own access.");
          } catch {
            toast("Clipboard unavailable. Share the Studio address without the session token.");
          }
        },
      },
      "Share"
    );

    const items = [...pills];
    if (followBadge) items.push(followBadge);
    items.push(dvrBtn, renameBtn, shareBtn);
    bar.replaceChildren(...items);
  }

  const toolbar = document.getElementById("toolbar");
  if (toolbar) toolbar.appendChild(bar);

  const token = sessionStorage.getItem("aide.token") || "";
  const streamUrl = `/api/collab/stream?peerId=${encodeURIComponent(peerId)}&name=${encodeURIComponent(displayName)}&token=${encodeURIComponent(token)}`;
  const es = new EventSource(streamUrl);

  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (Array.isArray(msg.peers)) {
        peers = msg.peers;
        if (followingPeerId && !peers.some((p) => p.peerId === followingPeerId)) {
          followingPeerId = null;
        }
        renderPresence();
        renderRemoteCursors();
      }
      if (msg.type === "cursor.moved" && msg.peer && msg.peer.peerId === followingPeerId) {
        followPeerCursor(msg.peer);
      }
      if (msg.type === "doc.updated") {
        revisions.set(msg.relPath, msg.revision);
        if (msg.peerId !== peerId) {
          applyingRemote = true;
          try {
            onRemoteFileUpdate?.(msg.relPath, msg.content, msg.peerName, msg.revision);
          } finally {
            applyingRemote = false;
          }
          toast(`${msg.peerName} updated ${msg.relPath} (rev ${msg.revision}${msg.merged ? ", merged" : ""})`);
        }
      }
    } catch {
      // ignore malformed frames
    }
  };

  window.addEventListener("beforeunload", () => {
    navigator.sendBeacon?.("/api/collab/leave", JSON.stringify({ peerId }));
    es.close();
  });

  function notifyLocalEdit(relPath, content) {
    if (applyingRemote || !relPath) return;
    if (editTimer) clearTimeout(editTimer);
    editTimer = setTimeout(async () => {
      try {
        const res = await api(
          "/api/collab/edit",
          { relPath, content, baseRevision: revisions.get(relPath), peerId, peerName: displayName },
          "POST"
        );
        if (res?.revision) revisions.set(relPath, res.revision);
      } catch {
        // non-blocking sync
      }
    }, 280);
  }

  function notifyCursor(relPath, line, col, selEndLine, selEndCol) {
    if (!relPath) return;
    api(
      "/api/collab/cursor",
      {
        peerId,
        activeFile: relPath,
        cursorLine: line,
        cursorCol: col,
        selectionEndLine: selEndLine,
        selectionEndCol: selEndCol,
      },
      "POST"
    ).catch(() => {});
  }

  function attachEditor(editor) {
    if (!editor) return;
    editor.onDidChangeModelContent(() => {
      const p = getActivePath?.();
      const f = getOpenFile?.(p);
      if (p && f?.model) notifyLocalEdit(p, f.model.getValue());
    });
    editor.onDidChangeModel(() => {
      renderRemoteCursors();
    });
    editor.onDidChangeCursorPosition((e) => {
      const p = getActivePath?.();
      if (p && e?.position) notifyCursor(p, e.position.lineNumber, e.position.column);
    });
    editor.onDidChangeCursorSelection?.((e) => {
      const p = getActivePath?.();
      const s = e?.selection;
      if (p && s) {
        notifyCursor(p, s.positionLineNumber, s.positionColumn, s.selectionStartLineNumber, s.selectionStartColumn);
      }
    });
  }

  renderPresence();
  return { peerId, attachEditor, notifyLocalEdit, notifyCursor, toggleFollow, openDvrModal };
}

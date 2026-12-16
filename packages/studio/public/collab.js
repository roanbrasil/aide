import { api, h, toast } from "./ui.js";

/**
 * Real-time Google Docs-style collaboration client for AIDE Studio Web.
 * Connects over SSE (`/api/collab/stream`), renders live peer presence avatars in `#toolbar`,
 * and syncs concurrent file edits with the active Monaco editor.
 */
export function initRealtimeCollab({ getEditor, getActivePath, getOpenFile, onRemoteFileUpdate }) {
  const peerId = sessionStorage.getItem("aide.collab.peerId") || `u_${Math.random().toString(36).slice(2, 8)}`;
  sessionStorage.setItem("aide.collab.peerId", peerId);
  let displayName = localStorage.getItem("aide.collab.name") || `Dev-${peerId.slice(-4)}`;
  const revisions = new Map();
  let peers = [];
  let applyingRemote = false;
  let editTimer = null;

  const bar = h("div", {
    id: "collab-bar",
    style: "display:inline-flex;align-items:center;gap:6px;margin-left:auto;padding-right:8px;",
  });

  function renderPresence() {
    const initials = (n) => (n || "?").trim().slice(0, 2).toUpperCase();
    const pills = peers.map((p) => {
      const tip = `${p.name}${p.activeFile ? ` — ${p.activeFile}${p.cursorLine ? `:${p.cursorLine}` : ""}` : ""}`;
      return h(
        "span",
        {
          title: tip,
          style: `display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:999px;background:${p.color};color:#fff;font-size:11px;font-weight:700;border:${p.peerId === peerId ? "2px solid #fff" : "1px solid rgba(255,255,255,.3)"};cursor:default;`,
        },
        initials(p.name)
      );
    });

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
        onclick: () => {
          navigator.clipboard?.writeText(location.href).catch(() => {});
          toast("Live collaboration link copied! Open in another tab to edit together.");
        },
      },
      "Share"
    );

    bar.replaceChildren(...pills, renameBtn, shareBtn);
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
        renderPresence();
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

  function notifyCursor(relPath, line, col) {
    if (!relPath) return;
    api("/api/collab/cursor", { peerId, activeFile: relPath, cursorLine: line, cursorCol: col }, "POST").catch(() => {});
  }

  function attachEditor(editor) {
    if (!editor) return;
    editor.onDidChangeModelContent(() => {
      const p = getActivePath?.();
      const f = getOpenFile?.(p);
      if (p && f?.model) notifyLocalEdit(p, f.model.getValue());
    });
    editor.onDidChangeCursorPosition((e) => {
      const p = getActivePath?.();
      if (p && e?.position) notifyCursor(p, e.position.lineNumber, e.position.column);
    });
  }

  renderPresence();
  return { peerId, attachEditor, notifyLocalEdit, notifyCursor };
}

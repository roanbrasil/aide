const state = {
  phase: "evaluate",
  rightTool: "inspector", // "inspector" | "chat" | "harness" | "models" | "git"
  canvasMode: "agent", // "agent" | "flow"
  data: null,
  git: null,
  chatHistory: [
    {
      role: "assistant",
      provider: "aide-coworker",
      text: "Hi! I'm your AIDE Coworker. Ask about your agent graph, how to configure SonarQube-style Eval Gates in YAML, guardrails, or connect Claude/Gemini/Ollama in the Models tab.",
    },
  ],
  termHistory: [],
  termHistoryIdx: -1,
  collapsedDirs: new Set(),
  openTabs: [],
  activeFile: null,
  evalRun: null,
  harnessFilter: "all",
  flowRun: null,
  deployResult: null,
  hookLog: [],
  pingResults: {},
  newFileMode: "file",
  autoSave: localStorage.getItem("aide.autoSave") !== "false",
  dirty: false,
  autoSaveTimer: null,
  zoom: 1,
  dragging: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  $("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

function logTerminal(msg) {
  $("terminal-output").textContent = msg;
}

function updateLineNumbers() {
  const lines = $("code-editor").value.split("\n").length;
  $("line-numbers").textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
}

function setPhase(phase) {
  state.phase = phase;
  state.rightTool = "inspector";
  $("lifecycle-tabs").querySelectorAll(".phase-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.phase === phase);
  });
  syncRightToolTabs();
  $("status-phase").textContent = phase[0].toUpperCase() + phase.slice(1);
  renderRightPanel();
}

async function setRightTool(tool) {
  state.rightTool = tool;
  syncRightToolTabs();
  if (tool === "git") {
    state.git = await api("/api/git/status");
  }
  renderRightPanel();
}

function syncRightToolTabs() {
  $("right-tool-tabs").querySelectorAll(".tool-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tool === state.rightTool);
  });
}

// --- Real Recursive File Explorer ---

function fileIcon(name) {
  if (name.endsWith(".py")) return "🐍";
  if (name.endsWith(".ts") || name.endsWith(".js")) return "TS";
  if (name.endsWith(".yaml") || name.endsWith(".yml")) return "⚙";
  if (name.endsWith(".jsonl") || name.endsWith(".json")) return "{}";
  return "📄";
}

function renderTreeNodes(nodes, depth = 0) {
  return nodes
    .map((node) => {
      const pad = 8 + depth * 14;
      if (node.type === "dir") {
        const collapsed = state.collapsedDirs.has(node.path);
        const arrow = collapsed ? "▸" : "▾";
        return `
          <div class="tree-dir-row" data-dir="${node.path}" title="${node.path}/" style="padding-left:${pad}px">
            <span class="tree-label"><span>${arrow}</span><span>${node.name}</span></span>
          </div>
          ${collapsed ? "" : renderTreeNodes(node.children ?? [], depth + 1)}
        `;
      }
      return `
        <div class="tree-file-row ${node.path === state.activeFile ? "active" : ""}" data-file="${node.path}" title="${node.path}" style="padding-left:${pad + 10}px">
          <span class="tree-label"><span class="muted">${fileIcon(node.name)}</span><span>${node.name}</span></span>
          ${node.path !== "aide.yaml" ? `<button class="tree-del" data-del="${node.path}" title="Delete file">×</button>` : ""}
        </div>
      `;
    })
    .join("");
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`Copied ${label}: ${text}`);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    tmp.remove();
    toast(`Copied ${label}: ${text}`);
  }
}

function hideContextMenu() {
  $("context-menu").classList.add("hidden");
}

function showContextMenu(x, y, items) {
  const menu = $("context-menu");
  menu.innerHTML = items
    .map((it, idx) =>
      it.sep
        ? `<div class="ctx-sep"></div>`
        : `<button class="ctx-item ${it.danger ? "ctx-danger" : ""}" data-ctx-idx="${idx}"><span>${escapeHtml(it.label)}</span>${it.hint ? `<span class="muted">${escapeHtml(it.hint)}</span>` : ""}</button>`
    )
    .join("");
  menu.classList.remove("hidden");
  const maxX = window.innerWidth - 210;
  const maxY = window.innerHeight - 240;
  menu.style.left = `${Math.min(x, maxX)}px`;
  menu.style.top = `${Math.min(y, maxY)}px`;

  menu.querySelectorAll(".ctx-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = items[Number(btn.dataset.ctxIdx)];
      hideContextMenu();
      item.run();
    });
  });
}

async function promptRename(relPath) {
  const next = prompt("Rename / Move to (relative path):", relPath);
  if (!next || next.trim() === relPath) return;
  try {
    const res = await api("/api/file/rename", {
      method: "POST",
      body: JSON.stringify({ oldPath: relPath, newPath: next.trim() }),
    });
    state.data.project = res.project;
    state.data.tree = res.tree;
    state.openTabs = state.openTabs.map((t) => (t === relPath ? res.newPath : t));
    if (state.activeFile === relPath) state.activeFile = res.newPath;
    renderFileTree();
    renderEditorTabs();
    toast(`Renamed → ${res.newPath}`);
  } catch (err) {
    toast(err.message);
  }
}

function openCreateModalForDir(mode, dirPath = "") {
  state.newFileMode = mode;
  $("modal-file-title").textContent = mode === "dir" ? "New Folder" : "New File";
  $("new-file-name-label").textContent = mode === "dir" ? "Folder Name" : "File Name";
  const select = $("new-file-dir");
  if (dirPath && !Array.from(select.options).some((o) => o.value === dirPath)) {
    const opt = document.createElement("option");
    opt.value = dirPath;
    opt.textContent = `${dirPath}/`;
    select.appendChild(opt);
  }
  select.value = dirPath;
  $("new-file-name").value = "";
  $("modal-new-file").classList.remove("hidden");
  $("new-file-name").focus();
}

function renderFileTree() {
  const tree = state.data.tree ?? [];
  const rootDir = state.data.project?.rootDir ?? "";
  $("file-tree").innerHTML = renderTreeNodes(tree, 0);

  $("file-tree").querySelectorAll(".tree-dir-row").forEach((el) => {
    const dirPath = el.dataset.dir;
    el.addEventListener("click", () => {
      if (state.collapsedDirs.has(dirPath)) state.collapsedDirs.delete(dirPath);
      else state.collapsedDirs.add(dirPath);
      renderFileTree();
    });
    el.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      showContextMenu(ev.clientX, ev.clientY, [
        { label: "New File Here…", run: () => openCreateModalForDir("file", dirPath) },
        { label: "New Subfolder…", run: () => openCreateModalForDir("dir", dirPath) },
        { sep: true },
        { label: "Copy Relative Path", hint: dirPath, run: () => copyText(dirPath, "relative path") },
        { label: "Copy Absolute Path", run: () => copyText(`${rootDir}/${dirPath}`, "absolute path") },
        { sep: true },
        { label: "Rename Folder…", run: () => promptRename(dirPath) },
        {
          label: "Delete Folder",
          danger: true,
          run: async () => {
            if (!confirm(`Delete folder "${dirPath}" and its contents?`)) return;
            const res = await api(`/api/file?path=${encodeURIComponent(dirPath)}`, { method: "DELETE" });
            state.data.project = res.project;
            state.data.tree = res.tree;
            renderFileTree();
            toast(`Deleted ${dirPath}/`);
          },
        },
      ]);
    });
  });

  $("file-tree").querySelectorAll(".tree-file-row").forEach((el) => {
    const filePath = el.dataset.file;
    el.addEventListener("click", (ev) => {
      if (ev.target.dataset.del) return;
      openFile(filePath);
    });
    el.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      const items = [
        { label: "Open in Editor", run: () => openFile(filePath) },
        { sep: true },
        { label: "Copy Relative Path", run: () => copyText(filePath, "relative path") },
        { label: "Copy Absolute Path", run: () => copyText(`${rootDir}/${filePath}`, "absolute path") },
      ];
      if (filePath !== "aide.yaml") {
        items.push(
          { sep: true },
          { label: "Rename…", run: () => promptRename(filePath) },
          {
            label: "Delete",
            danger: true,
            run: async () => {
              if (!confirm(`Delete ${filePath}?`)) return;
              const res = await api(`/api/file?path=${encodeURIComponent(filePath)}`, { method: "DELETE" });
              state.data.project = res.project;
              state.data.tree = res.tree;
              state.openTabs = state.openTabs.filter((t) => t !== filePath);
              if (state.activeFile === filePath && state.openTabs.length > 0) await openFile(state.openTabs[0]);
              renderFileTree();
              renderEditorTabs();
              toast(`Deleted ${filePath}`);
            },
          }
        );
      }
      showContextMenu(ev.clientX, ev.clientY, items);
    });
  });

  $("file-tree").querySelectorAll(".tree-del").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const target = btn.dataset.del;
      if (!confirm(`Delete ${target}?`)) return;
      const res = await api(`/api/file?path=${encodeURIComponent(target)}`, { method: "DELETE" });
      state.data.project = res.project;
      state.data.tree = res.tree;
      state.openTabs = state.openTabs.filter((t) => t !== target);
      if (state.activeFile === target && state.openTabs.length > 0) {
        await openFile(state.openTabs[0]);
      }
      renderFileTree();
      renderEditorTabs();
      toast(`Deleted ${target}`);
    });
  });
}

function renderSidebarMeta() {
  const { project } = state.data;
  $("project-name").textContent = project.manifest.name;
  const netMode = project.manifest.network?.mode ?? "closed";
  $("status-network").textContent = `VPC: ${netMode}`;

  const disc = project.discovery[0];
  const cells = [
    ["Systems", disc ? disc.systems.length : 0],
    ["Models", project.manifest.models?.length ?? 0],
    ["Tools/MCP", (project.manifest.tools?.length ?? 0) + (project.manifest.connectors?.length ?? 0)],
    ["Ticket", disc?.ticketRef ?? "—"],
  ];
  $("client-env-list").innerHTML = cells
    .map(([k, v]) => `<div class="env-cell"><span class="muted">${k}</span><strong>${v}</strong></div>`)
    .join("");
}

// --- Editor Tabs ---

function renderEditorTabs() {
  const rootDir = state.data?.project?.rootDir ?? "";
  $("editor-tabs").innerHTML = state.openTabs
    .map(
      (f) => `
      <button class="editor-tab ${f === state.activeFile ? "active" : ""}" data-tab="${f}" title="${f}">
        <span>${f.split("/").pop()}${f === state.activeFile && state.dirty ? '<span class="dirty-dot">●</span>' : ""}</span>
        <span class="close-x" data-close="${f}">✕</span>
      </button>`
    )
    .join("");

  $("editor-tabs").querySelectorAll(".editor-tab").forEach((el) => {
    const tabPath = el.dataset.tab;
    el.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      showContextMenu(ev.clientX, ev.clientY, [
        { label: "Copy Relative Path", run: () => copyText(tabPath, "relative path") },
        { label: "Copy Absolute Path", run: () => copyText(`${rootDir}/${tabPath}`, "absolute path") },
      ]);
    });
    el.addEventListener("click", (ev) => {
      if (ev.target.dataset.close) {
        const t = ev.target.dataset.close;
        state.openTabs = state.openTabs.filter((x) => x !== t);
        if (state.activeFile === t && state.openTabs.length > 0) {
          openFile(state.openTabs[state.openTabs.length - 1]);
        } else {
          renderEditorTabs();
        }
        return;
      }
      openFile(tabPath);
    });
  });
}

async function openFile(relPath, focusLine = 1) {
  const file = await api(`/api/file?path=${encodeURIComponent(relPath)}`);
  state.activeFile = relPath;
  if (!state.openTabs.includes(relPath)) state.openTabs.push(relPath);
  $("code-editor").value = file.content;
  $("status-cursor").textContent = `Ln ${focusLine}, Col 1`;
  updateLineNumbers();
  renderEditorTabs();
  renderFileTree();
  renderDiagnosticBanner();
  $("code-editor").scrollTop = Math.max(0, (focusLine - 3) * 18);
}

function renderDiagnosticBanner() {
  const banner = $("diagnostic-banner");
  const issues = (state.data?.policy?.diagnostics ?? []).filter((d) => d.file === state.activeFile);
  if (issues.length === 0) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  banner.textContent = issues.map((i) => `L${i.line} [${i.ruleId}]: ${i.message}`).join(" · ");
}

// --- Visual Canvas (Agent Graph + n8n Flows) ---

function applyZoom() {
  const w = Math.round(920 / state.zoom);
  const h = Math.round(260 / state.zoom);
  $("graph-svg").setAttribute("viewBox", `0 0 ${w} ${h}`);
  $("zoom-label").textContent = `${Math.round(state.zoom * 100)}%`;
}

function renderCanvas() {
  const svg = $("graph-svg");
  const { project } = state.data;
  applyZoom();

  if (state.canvasMode === "agent") {
    $("btn-add-node").classList.remove("hidden");
    $("btn-run-flow").classList.add("hidden");
    const graph = project.graphs[0];
    if (!graph) {
      svg.innerHTML = `<text x="30" y="100" fill="#868a91">No agent graph found.</text>`;
      return;
    }

    const failures = state.evalRun?.failuresByNode ?? {};
    const posMap = new Map(graph.nodes.map((n) => [n.id, n.position]));

    const defs = `<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#6b7280"/></marker></defs>`;
    const edges = graph.edges
      .map((e) => {
        const a = posMap.get(e.from);
        const b = posMap.get(e.to);
        if (!a || !b) return "";
        const x1 = a.x + 178, y1 = a.y + 38, x2 = b.x - 5, y2 = b.y + 38, mx = (x1 + x2) / 2;
        return `<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="#6b7280" stroke-width="1.8" marker-end="url(#arr)"/>`;
      })
      .join("");

    const nodes = graph.nodes
      .map((n) => {
        const fail = failures[n.id] ?? 0;
        const stroke = fail > 0 ? "#db5c5c" : n.kind === "tool" ? "#3574f0" : n.kind === "model" ? "#57965c" : "#a78bfa";
        return `
          <g class="node-box" data-node-id="${n.id}" data-line="${n.line}" transform="translate(${n.position.x}, ${n.position.y})">
            <rect width="178" height="76" rx="6" fill="#25272b" stroke="${stroke}" stroke-width="${fail > 0 ? 2 : 1.3}"/>
            <rect x="0" y="0" width="4" height="76" rx="2" fill="${stroke}"/>
            <circle cx="0" cy="38" r="3.5" fill="${stroke}"/>
            <circle cx="178" cy="38" r="3.5" fill="${stroke}"/>
            <text x="12" y="20" fill="${stroke}" font-size="9.5" font-weight="700">${n.kind.toUpperCase()}</text>
            ${fail > 0 ? `<rect x="118" y="8" width="50" height="16" rx="3" fill="#db5c5c"/><text x="143" y="19" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="700">${fail} FAIL</text>` : ""}
            <text x="12" y="42" fill="#dfe1e5" font-size="12.5" font-weight="600">${n.label}</text>
            <text x="12" y="61" fill="#868a91" font-size="10" font-family="monospace">${n.handler}() · L${n.line}</text>
          </g>`;
      })
      .join("");

    svg.innerHTML = defs + edges + nodes;
    svg.querySelectorAll(".node-box").forEach((el) => {
      el.addEventListener("mousedown", (ev) => {
        const node = graph.nodes.find((n) => n.id === el.dataset.nodeId);
        if (!node) return;
        state.dragging = { id: node.id, startX: ev.clientX, startY: ev.clientY, origX: node.position.x, origY: node.position.y, moved: false };
      });
    });
  } else {
    $("btn-add-node").classList.add("hidden");
    $("btn-run-flow").classList.remove("hidden");
    const flow = project.flows[0];
    if (!flow) {
      svg.innerHTML = `<text x="30" y="100" fill="#868a91">No flows found in flows/.</text>`;
      return;
    }
    const execMap = new Map((state.flowRun?.steps ?? []).map((s) => [s.nodeId, s]));
    const posMap = new Map(flow.nodes.map((n, i) => [n.id, n.position ?? { x: 30 + i * 180, y: 85 }]));
    const defs = `<defs><marker id="farr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#3574f0"/></marker></defs>`;
    const edges = flow.edges
      .map((e) => {
        const a = posMap.get(e.from), b = posMap.get(e.to);
        if (!a || !b) return "";
        const x1 = a.x + 150, y1 = a.y + 34, x2 = b.x - 5, y2 = b.y + 34, mx = (x1 + x2) / 2;
        return `<path d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" fill="none" stroke="#3574f0" stroke-width="1.8" marker-end="url(#farr)"/>`;
      })
      .join("");
    const nodes = flow.nodes
      .map((n) => {
        const p = posMap.get(n.id);
        const step = execMap.get(n.id);
        const stroke = step ? (step.status === "ok" ? "#57965c" : "#db5c5c") : "#525660";
        return `
          <g class="node-box" transform="translate(${p.x}, ${p.y})">
            <rect width="150" height="68" rx="6" fill="#25272b" stroke="${stroke}" stroke-width="1.6"/>
            <text x="10" y="19" fill="#e09f3e" font-size="9" font-weight="700">${n.type.toUpperCase()}</text>
            <text x="10" y="39" fill="#dfe1e5" font-size="12" font-weight="600">${n.label}</text>
            <text x="10" y="56" fill="#868a91" font-size="10">${step ? `✓ Step #${step.step} · ${step.durationMs}ms` : "Ready"}</text>
          </g>`;
      })
      .join("");
    svg.innerHTML = defs + edges + nodes;
  }
}

// --- Right Tool Window Renderer (Inspector / Harness / Models & MCP / Git) ---

function renderRightPanel() {
  if (state.rightTool === "chat") return renderChatTool();
  if (state.rightTool === "harness") return renderHarnessTool();
  if (state.rightTool === "models") return renderModelsTool();
  if (state.rightTool === "git") return renderGitTool();
  return renderLifecycleInspector();
}

function renderChatTool() {
  $("inspector-title").textContent = "AI Coworker Chat";
  $("inspector-subtitle").textContent = "Claude · Gemini · Local Ollama · Client VPC";
  const models = state.data.project.manifest.models ?? [];
  const options = [
    ...models.map((m) => `<option value="${m.id}">${m.id} (${m.provider}: ${m.model})</option>`),
    `<option value="claude-sonnet">Claude Sonnet (Anthropic)</option>`,
    `<option value="gemini-pro">Gemini Pro (Google)</option>`,
  ].join("");

  $("inspector-content").innerHTML = `
    <div class="panel-box" style="display:flex;flex-direction:column;gap:6px;flex:1;">
      <select id="chat-model-select" class="ide-select">${options}</select>
      <div id="chat-messages" style="display:flex;flex-direction:column;gap:6px;flex:1;overflow-y:auto;max-height:420px;">
        ${state.chatHistory
          .map(
            (m) => `
          <div class="panel-box ${m.role === "user" ? "" : "box-ok"}" style="background:var(--bg);margin:0;">
            <div class="muted" style="margin-bottom:3px;font-weight:700;">${m.role === "user" ? "You" : `AI (${escapeHtml(m.provider || "aide")})`}</div>
            <div style="white-space:pre-wrap;font-size:11.5px;line-height:1.45;user-select:text;">${escapeHtml(m.text)}</div>
          </div>`
          )
          .join("")}
      </div>
      <div class="form-stack">
        <input id="chat-input" class="ide-input" placeholder="Ask Claude/Gemini/AIDE Coworker… (Press Enter)" />
        <button id="btn-chat-send" class="tb-btn tb-primary">Send Message</button>
      </div>
    </div>`;

  const sendChat = async () => {
    const input = $("chat-input");
    const msg = input.value.trim();
    if (!msg) return;
    const modelId = $("chat-model-select").value;
    state.chatHistory.push({ role: "user", text: msg });
    input.value = "";
    renderChatTool();
    try {
      const res = await api("/api/chat", {
        method: "POST",
        body: JSON.stringify({ message: msg, modelId, activeFile: state.activeFile }),
      });
      state.chatHistory.push({ role: "assistant", provider: res.provider, text: res.reply });
    } catch (err) {
      state.chatHistory.push({ role: "assistant", provider: "error", text: err.message });
    }
    renderChatTool();
    const box = $("chat-messages");
    if (box) box.scrollTop = box.scrollHeight;
  };

  $("btn-chat-send")?.addEventListener("click", sendChat);
  $("chat-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); sendChat(); }
  });
}

function renderLifecycleInspector() {
  const { project, policy } = state.data;
  const el = $("inspector-content");
  const title = $("inspector-title");
  const sub = $("inspector-subtitle");

  if (state.phase === "discover") {
    title.textContent = "1. Discover";
    sub.textContent = "Client systems, datasets & IAM permissions";
    const disc = project.discovery[0];
    el.innerHTML = `
      <div class="panel-box">
        <h4>Client Systems (${disc?.systems.length ?? 0})</h4>
        ${(disc?.systems ?? [])
          .map((s) => `<div class="kv-row"><span><strong>${s.name}</strong> <span class="muted">${s.kind}</span></span><span class="status-tag ${s.pii ? "tag-warn" : "tag-ok"}">${s.access}${s.pii ? " · PII" : ""}</span></div>`)
          .join("")}
      </div>
      <div class="panel-box">
        <h4>IAM Permissions</h4>
        ${(disc?.permissions ?? [])
          .map((p) => `<div class="kv-row"><span>${p.system}</span><span class="status-tag ${p.status === "approved" ? "tag-ok" : "tag-warn"}">${p.status}</span></div>`)
          .join("")}
      </div>`;
    return;
  }

  if (state.phase === "build") {
    title.textContent = "2. Build — Flow Step I/O";
    sub.textContent = "Canvas ↔ Code sync & formatted JSON inspection";
    const graph = project.graphs[0];
    el.innerHTML = `
      <div class="panel-box">
        <h4>Agent Graph (${graph?.entryFile ?? "—"})</h4>
        <div class="kv-row"><span>Nodes / Edges</span><strong>${graph?.nodes.length ?? 0} / ${graph?.edges.length ?? 0}</strong></div>
        <div class="kv-row"><span>Runtime</span><strong>${graph?.runtime ?? "—"}</strong></div>
      </div>
      <div class="panel-box">
        <h4>n8n Flow Step I/O <button id="btn-run-flow-inline" class="mini-btn mini-run">▶ Run</button></h4>
        ${
          state.flowRun
            ? state.flowRun.steps
                .map(
                  (s) => `
              <details class="step-accordion" open>
                <summary>
                  <span>#${s.step} ${escapeHtml(s.label)} <span class="muted">(${s.type})</span></span>
                  <span class="status-tag tag-ok">${s.durationMs}ms</span>
                </summary>
                <div class="step-io-body">
                  <div class="io-label">Input</div>
                  <pre class="json-box">${escapeHtml(JSON.stringify(s.input, null, 2))}</pre>
                  <div class="io-label">Output</div>
                  <pre class="json-box">${escapeHtml(JSON.stringify(s.output, null, 2))}</pre>
                </div>
              </details>`
                )
                .join("")
            : `<p class="muted">Click "▶ Run" to execute the n8n flow and inspect formatted Input/Output JSON per step.</p>`
        }
      </div>`;
    $("btn-run-flow-inline")?.addEventListener("click", () => $("btn-run-flow").click());
    return;
  }

  if (state.phase === "evaluate") {
    title.textContent = "3. Evaluate";
    sub.textContent = "Regression suite & canvas node attribution";
    const run = state.evalRun;
    if (!run) {
      el.innerHTML = `<div class="panel-box"><p class="muted">Click "Run Evals" in the toolbar.</p></div>`;
      return;
    }
    const pct = Math.round(run.passRate * 100);
    const topFailure = Object.entries(run.failuresByNode)[0];
    el.innerHTML = `
      <div class="panel-box ${run.status === "passed" ? "box-ok" : "box-err"}">
        <h4>${run.suiteName} <span class="status-tag ${run.status === "passed" ? "tag-ok" : "tag-err"}">${pct}%</span></h4>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%;background:${run.status === "passed" ? "var(--green)" : "var(--red)"}"></div></div>
        <div class="kv-row"><span>Passed</span><strong>${run.passed} / ${run.total}</strong></div>
        <div class="kv-row"><span>Threshold</span><strong>${Math.round(run.passThreshold * 100)}%</strong></div>
        <div class="kv-row"><span>Latency / Cost</span><strong>${run.totalLatencyMs}ms · $${run.totalCostUsd}</strong></div>
        <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;">
          <button id="btn-open-harness-link" class="tb-btn tb-primary">Open Harness</button>
          <button id="btn-edit-eval-yaml" class="tb-btn">Edit Eval Gate (YAML)</button>
          ${topFailure ? `<button id="btn-jira-hook" class="tb-btn">Open Jira Ticket</button>` : ""}
        </div>
      </div>
      <div class="panel-box ${policy.passed ? "box-ok" : "box-err"}">
        <h4>Guardrails &amp; PII <span class="status-tag ${policy.passed ? "tag-ok" : "tag-err"}">${policy.passed ? "OK" : `${policy.errors} ERR`}</span></h4>
        <p class="muted">${policy.checkedRules} policy rules checked across policies/</p>
      </div>`;
    $("btn-open-harness-link")?.addEventListener("click", () => setRightTool("harness"));
    $("btn-edit-eval-yaml")?.addEventListener("click", () => {
      const evalPath = project.evals[0]?.filePath ?? "evals/claims.yaml";
      openFile(evalPath, 1);
    });
    $("btn-jira-hook")?.addEventListener("click", async () => {
      const res = await api("/api/hooks/trigger", {
        method: "POST",
        body: JSON.stringify({ event: "eval.failed", payload: { suiteId: run.suiteId, node: topFailure[0], failed: topFailure[1] } }),
      });
      toast(res.results[0]?.message ?? "Jira hook triggered");
    });
    return;
  }

  if (state.phase === "harden") {
    title.textContent = "4. Harden";
    sub.textContent = "Guardrails, policies & data contracts";
    el.innerHTML = `
      <div class="panel-box ${policy.passed ? "box-ok" : "box-err"}">
        <h4>Guardrail Summary</h4>
        <div class="kv-row"><span>Rules Checked</span><strong>${policy.checkedRules}</strong></div>
        <div class="kv-row"><span>Errors / Warnings</span><strong>${policy.errors} / ${policy.warnings}</strong></div>
      </div>
      <div class="panel-box">
        <h4>Data Contracts (${project.contracts.length})</h4>
        ${project.contracts.map((c) => `<div class="kv-row"><span>${c.name}</span><span class="muted">v${c.version}</span></div>`).join("")}
      </div>`;
    return;
  }

  if (state.phase === "deploy") {
    title.textContent = "5. Deploy";
    sub.textContent = "Release gates & air-gap VPC packaging";
    const target = project.deployTargets[0];
    el.innerHTML = `
      <div class="panel-box">
        <h4>Target: ${target?.name ?? "—"}</h4>
        <div class="kv-row"><span>Environment</span><strong>${target?.environment ?? "—"}</strong></div>
        <div class="kv-row"><span>Namespace</span><strong>${target?.namespace ?? "—"}</strong></div>
        <div style="display:flex;gap:6px;margin-top:8px;">
          <button id="btn-deploy-pack" class="tb-btn tb-primary">Pack Release</button>
          <button id="btn-deploy-force" class="tb-btn">Force Pack</button>
        </div>
      </div>
      ${
        state.deployResult
          ? `<div class="panel-box ${state.deployResult.status === "packaged" ? "box-ok" : "box-err"}">
              <h4>Status: ${state.deployResult.status}</h4>
              ${state.deployResult.gates.map((g) => `<div class="kv-row"><span>${g.name}</span><span class="status-tag ${g.passed ? "tag-ok" : "tag-err"}">${g.passed ? "PASS" : "BLOCKED"}</span></div>`).join("")}
              ${state.deployResult.files.length ? `<pre class="json-box" style="margin-top:6px;">${state.deployResult.files.join("\n")}</pre>` : ""}
            </div>`
          : ""
      }`;
    $("btn-deploy-pack")?.addEventListener("click", () => runDeploy(false));
    $("btn-deploy-force")?.addEventListener("click", () => runDeploy(true));
    return;
  }

  if (state.phase === "operate") {
    title.textContent = "6. Operate";
    sub.textContent = "Recent traces & cost telemetry";
    const runs = state.data.recentRuns ?? [];
    el.innerHTML = `
      <div class="panel-box">
        <h4>Recent Eval Runs (${runs.length})</h4>
        ${runs.map((r) => `<div class="kv-row"><span>${r.suiteId}</span><span>${r.passed}/${r.total} · $${r.totalCostUsd}</span></div>`).join("") || `<p class="muted">No runs recorded yet.</p>`}
      </div>`;
  }
}

function renderHarnessTool() {
  $("inspector-title").textContent = "Test & Eval Harness";
  $("inspector-subtitle").textContent = "Inspect individual test cases, inputs & node traces";
  const run = state.evalRun;
  if (!run) {
    $("inspector-content").innerHTML = `<div class="panel-box"><p class="muted">Run Evals first to inspect test cases.</p></div>`;
    return;
  }
  const filtered = run.cases.filter((c) =>
    state.harnessFilter === "failed" ? !c.passed : state.harnessFilter === "passed" ? c.passed : true
  );
  $("inspector-content").innerHTML = `
    <div class="panel-box">
      <h4>
        <span>Cases (${filtered.length}/${run.total})</span>
        <div class="pane-actions">
          <button class="mini-btn ${state.harnessFilter === "all" ? "mini-primary" : ""}" data-hf="all">All</button>
          <button class="mini-btn ${state.harnessFilter === "passed" ? "mini-primary" : ""}" data-hf="passed">Pass</button>
          <button class="mini-btn ${state.harnessFilter === "failed" ? "mini-primary" : ""}" data-hf="failed">Fail</button>
        </div>
      </h4>
      ${filtered
        .slice(0, 15)
        .map(
          (c) => `
        <details class="step-accordion">
          <summary>
            <span>${c.caseId} <span class="muted">(${c.latencyMs}ms)</span></span>
            <span class="status-tag ${c.passed ? "tag-ok" : "tag-err"}">${c.passed ? "PASS" : "FAIL"}</span>
          </summary>
          <div class="step-io-body">
            <div class="io-label">Input</div>
            <pre class="json-box">${escapeHtml(JSON.stringify(c.input, null, 2))}</pre>
            <div class="io-label">Output</div>
            <pre class="json-box">${escapeHtml(JSON.stringify(c.output, null, 2))}</pre>
          </div>
        </details>`
        )
        .join("")}
    </div>`;

  $("inspector-content").querySelectorAll("[data-hf]").forEach((b) => {
    b.addEventListener("click", () => {
      state.harnessFilter = b.dataset.hf;
      renderHarnessTool();
    });
  });
}

function renderModelsTool() {
  $("inspector-title").textContent = "Models & MCP Connectivity";
  $("inspector-subtitle").textContent = "Configure LLMs, VPC endpoints & MCP servers in aide.yaml";
  const { manifest } = state.data.project;
  const models = manifest.models ?? [];
  const connectors = [...(manifest.tools ?? []), ...(manifest.connectors ?? [])];

  $("inspector-content").innerHTML = `
    <div class="panel-box">
      <h4>LLM Models (${models.length})</h4>
      ${models
        .map((m) => {
          const ping = state.pingResults[m.id];
          return `
            <div class="kv-row">
              <span><strong>${m.id}</strong> <span class="muted">${m.provider} · ${m.model}</span></span>
              <button class="mini-btn" data-ping-id="${m.id}" data-ping-url="${m.endpoint ?? ""}">Ping</button>
            </div>
            ${ping ? `<div class="muted" style="padding-bottom:4px;color:${ping.ok ? "#74c476" : "var(--red)"}">${ping.detail} (${ping.latencyMs}ms)</div>` : ""}
          `;
        })
        .join("")}
      <div class="form-stack">
        <input id="add-model-id" class="ide-input" placeholder="Model ID (e.g. ollama-local)" />
        <select id="add-model-provider" class="ide-select">
          <option value="local">Local (Ollama / vLLM)</option>
          <option value="client_endpoint">Client VPC Endpoint</option>
          <option value="anthropic">Anthropic</option>
          <option value="openai">OpenAI</option>
          <option value="google">Google Gemini</option>
        </select>
        <input id="add-model-name" class="ide-input" placeholder="Model name (e.g. qwen2.5-coder:32b)" />
        <input id="add-model-endpoint" class="ide-input" placeholder="Endpoint (e.g. http://127.0.0.1:11434/v1)" />
        <button id="btn-add-model" class="tb-btn tb-primary">+ Add Model to aide.yaml</button>
      </div>
    </div>

    <div class="panel-box">
      <h4>Tools &amp; MCP Connectors (${connectors.length})</h4>
      ${connectors
        .map((c) => {
          const ep = c.endpoint ?? c.server ?? "";
          const ping = state.pingResults[c.id];
          return `
            <div class="kv-row">
              <span><strong>${c.id}</strong> <span class="muted">${c.type}</span></span>
              <button class="mini-btn" data-ping-id="${c.id}" data-ping-url="${ep}">Test</button>
            </div>
            ${ping ? `<div class="muted" style="padding-bottom:4px;color:${ping.ok ? "#74c476" : "var(--red)"}">${ping.detail} (${ping.latencyMs}ms)</div>` : ""}
          `;
        })
        .join("")}
      <div class="form-stack">
        <input id="add-conn-id" class="ide-input" placeholder="Connector ID (e.g. github-mcp)" />
        <select id="add-conn-type" class="ide-select">
          <option value="mcp">MCP Server</option>
          <option value="jira">Jira</option>
          <option value="slack">Slack</option>
          <option value="git">Git</option>
          <option value="otel">OpenTelemetry</option>
          <option value="webhook">Webhook</option>
        </select>
        <input id="add-conn-endpoint" class="ide-input" placeholder="Endpoint / URL" />
        <button id="btn-add-conn" class="tb-btn tb-primary">+ Add Connector</button>
      </div>
    </div>`;

  $("inspector-content").querySelectorAll("[data-ping-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await api("/api/connectivity/test", {
        method: "POST",
        body: JSON.stringify({ id: btn.dataset.pingId, endpoint: btn.dataset.pingUrl }),
      });
      state.pingResults[btn.dataset.pingId] = res;
      renderModelsTool();
    });
  });

  $("btn-add-model")?.addEventListener("click", async () => {
    const id = $("add-model-id").value.trim();
    const model = $("add-model-name").value.trim();
    if (!id || !model) return toast("Model ID and name are required");
    const res = await api("/api/models/add", {
      method: "POST",
      body: JSON.stringify({
        id,
        provider: $("add-model-provider").value,
        model,
        endpoint: $("add-model-endpoint").value.trim() || undefined,
      }),
    });
    state.data.project = res.project;
    renderSidebarMeta();
    renderModelsTool();
    toast(`Added model "${id}" to aide.yaml`);
  });

  $("btn-add-conn")?.addEventListener("click", async () => {
    const id = $("add-conn-id").value.trim();
    if (!id) return toast("Connector ID is required");
    const res = await api("/api/connectors/add", {
      method: "POST",
      body: JSON.stringify({
        id,
        type: $("add-conn-type").value,
        endpoint: $("add-conn-endpoint").value.trim() || undefined,
      }),
    });
    state.data.project = res.project;
    renderSidebarMeta();
    renderModelsTool();
    toast(`Added connector "${id}" to aide.yaml`);
  });
}

function renderGitTool() {
  $("inspector-title").textContent = "Git Version Control";
  const g = state.git ?? { isRepo: false, branch: "—", changes: [], commits: [], diff: "" };
  $("inspector-subtitle").textContent = g.isRepo ? `Branch: ${g.branch}` : "Not a git repository";
  $("git-branch-top").textContent = `⎇ ${g.branch}`;
  $("status-branch").textContent = `⎇ ${g.branch}`;

  if (!g.isRepo) {
    $("inspector-content").innerHTML = `<div class="panel-box"><p class="muted">Initialize git in this project folder to enable Source Control.</p></div>`;
    return;
  }

  $("inspector-content").innerHTML = `
    <div class="panel-box">
      <h4>Changes (${g.changes.length}) <button id="btn-git-refresh" class="mini-btn">↻</button></h4>
      ${
        g.changes.length === 0
          ? `<p class="muted">Working tree clean.</p>`
          : g.changes
              .map((c) => `<div class="kv-row"><span style="font-family:var(--font-mono);font-size:11px;">${escapeHtml(c.file)}</span><span class="status-tag tag-warn">${escapeHtml(c.code)}</span></div>`)
              .join("")
      }
      <div class="form-stack">
        <input id="git-commit-msg" class="ide-input" placeholder="Commit message (e.g. feat: update policy)" />
        <button id="btn-git-commit" class="tb-btn tb-primary">Commit All Changes</button>
      </div>
    </div>
    ${
      g.diff
        ? `<div class="panel-box"><h4>Working Diff</h4><pre class="json-box">${escapeHtml(g.diff)}</pre></div>`
        : ""
    }
    <div class="panel-box">
      <h4>Recent Commits</h4>
      ${g.commits
        .map((c) => `<div class="kv-row"><span><strong style="font-family:var(--font-mono);color:var(--accent)">${c.hash}</strong> ${escapeHtml(c.message)}</span><span class="muted">${c.when}</span></div>`)
        .join("")}
    </div>`;

  $("btn-git-refresh")?.addEventListener("click", () => setRightTool("git"));
  $("btn-git-commit")?.addEventListener("click", async () => {
    const message = $("git-commit-msg").value.trim();
    if (!message) return toast("Enter a commit message");
    try {
      await api("/api/git/commit", { method: "POST", body: JSON.stringify({ message }) });
      toast(`Committed: ${message}`);
      await setRightTool("git");
    } catch (err) {
      toast(err.message);
    }
  });
}

// --- Actions ---

async function runEvals() {
  logTerminal("$ aide eval run --suite claims\nRunning...");
  const run = await api("/api/eval/run", {
    method: "POST",
    body: JSON.stringify({ suiteId: state.data.project.evals[0]?.id }),
  });
  state.evalRun = run;
  state.data = await api("/api/project");
  $("status-eval").textContent = `Evals: ${run.passed}/${run.total} (${Math.round(run.passRate * 100)}%)`;
  logTerminal(`$ aide eval run --suite ${run.suiteId}\nResult: ${run.passed}/${run.total} passed (${Math.round(run.passRate * 100)}%) — ${run.status.toUpperCase()}`);
  renderCanvas();
  renderRightPanel();
}

async function runDeploy(force) {
  const targetId = state.data.project.deployTargets[0]?.id;
  const res = await api("/api/deploy/pack", { method: "POST", body: JSON.stringify({ targetId, force }) });
  state.deployResult = res;
  toast(`Deploy pack: ${res.status}`);
  renderRightPanel();
}

async function saveCurrentFile(silent = false) {
  if (!state.activeFile) return;
  if (state.autoSaveTimer) {
    clearTimeout(state.autoSaveTimer);
    state.autoSaveTimer = null;
  }
  const res = await api("/api/file", {
    method: "PUT",
    body: JSON.stringify({ path: state.activeFile, content: $("code-editor").value }),
  });
  state.dirty = false;
  state.data.project = res.project;
  state.data.policy = res.policy;
  renderEditorTabs();
  renderDiagnosticBanner();
  renderCanvas();
  renderRightPanel();
  $("sync-indicator").textContent = "Saved";
  if (!silent) toast(`Saved ${state.activeFile}`);
}

function setupDragAndResize() {
  window.addEventListener("mousemove", (ev) => {
    if (!state.dragging) return;
    const dx = (ev.clientX - state.dragging.startX) / state.zoom;
    const dy = (ev.clientY - state.dragging.startY) / state.zoom;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) state.dragging.moved = true;
    const graph = state.data.project.graphs[0];
    const node = graph.nodes.find((n) => n.id === state.dragging.id);
    if (node) {
      node.position.x = Math.max(10, Math.round(state.dragging.origX + dx));
      node.position.y = Math.max(10, Math.round(state.dragging.origY + dy));
      renderCanvas();
    }
  });

  window.addEventListener("mouseup", async () => {
    if (!state.dragging) return;
    const d = state.dragging;
    state.dragging = null;
    const graph = state.data.project.graphs[0];
    const node = graph.nodes.find((n) => n.id === d.id);
    if (!node) return;
    if (!d.moved) {
      openFile(graph.entryFile, node.line);
      return;
    }
    const res = await api("/api/graph", { method: "PUT", body: JSON.stringify(graph) });
    state.data.project = res.project;
    if (state.activeFile === graph.entryFile) {
      $("code-editor").value = res.updatedSource;
      updateLineNumbers();
    }
    toast(`Synced "${node.label}" → ${graph.entryFile}`);
  });

  let resizing = false;
  $("resizer-canvas").addEventListener("mousedown", () => { resizing = true; });
  window.addEventListener("mousemove", (ev) => {
    if (!resizing) return;
    const top = $("canvas-panel").getBoundingClientRect().top;
    $("canvas-panel").style.height = `${Math.max(150, Math.min(500, ev.clientY - top))}px`;
  });
  window.addEventListener("mouseup", () => { resizing = false; });
}

function setupModalsAndShortcuts() {
  $("btn-new-file").addEventListener("click", () => openCreateModalForDir("file", ""));
  $("btn-new-folder").addEventListener("click", () => openCreateModalForDir("dir", ""));
  window.addEventListener("click", hideContextMenu);
  window.addEventListener("scroll", hideContextMenu, true);
  $("close-new-file").addEventListener("click", () => $("modal-new-file").classList.add("hidden"));
  $("cancel-new-file").addEventListener("click", () => $("modal-new-file").classList.add("hidden"));
  $("confirm-new-file").addEventListener("click", async () => {
    const dir = $("new-file-dir").value;
    const name = $("new-file-name").value.trim();
    if (!name) return toast("Enter a name");
    const relPath = dir ? `${dir}/${name}` : name;
    const res = await api("/api/file/create", {
      method: "POST",
      body: JSON.stringify({ path: relPath, type: state.newFileMode }),
    });
    state.data.project = res.project;
    state.data.tree = res.tree;
    $("modal-new-file").classList.add("hidden");
    renderFileTree();
    if (state.newFileMode === "file") await openFile(relPath);
    toast(`Created ${relPath}`);
  });

  $("btn-refresh-tree").addEventListener("click", async () => {
    const res = await api("/api/tree");
    state.data.tree = res.tree;
    renderFileTree();
    toast("Refreshed project files");
  });

  // Command Palette
  const modal = $("modal-palette");
  const input = $("palette-input");
  const list = $("palette-list");
  const commands = [
    { label: "New File…", hint: "Explorer", run: () => openCreateModalForDir("file", "") },
    { label: "Run Eval Suite", hint: "Evaluate", run: runEvals },
    { label: "Open Test Harness", hint: "Harness", run: () => setRightTool("harness") },
    { label: "Open Models & MCP Connectivity", hint: "Models", run: () => setRightTool("models") },
    { label: "Open Git Version Control", hint: "Git", run: () => setRightTool("git") },
    { label: "Check Guardrails & Policies", hint: "Harden", run: () => $("btn-check-policy").click() },
    { label: "Switch to n8n Automation Flow", hint: "Canvas", run: () => $("mode-flow-canvas").click() },
    { label: "Toggle Dark / Light Theme", hint: "UI", run: () => $("btn-theme").click() },
  ];

  const renderPalette = () => {
    const q = input.value.toLowerCase();
    const items = commands.filter((c) => c.label.toLowerCase().includes(q));
    list.innerHTML = items.map((c, i) => `<li class="palette-item" data-idx="${i}"><span>${c.label}</span><span class="muted">${c.hint}</span></li>`).join("");
    list.querySelectorAll(".palette-item").forEach((el) => {
      el.addEventListener("click", () => {
        modal.classList.add("hidden");
        items[Number(el.dataset.idx)].run();
      });
    });
  };
  const openPalette = () => { modal.classList.remove("hidden"); input.value = ""; renderPalette(); input.focus(); };
  $("btn-cmd-palette").addEventListener("click", openPalette);
  input.addEventListener("input", renderPalette);
  modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.add("hidden"); });

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveCurrentFile(); }
    else if (e.key === "Escape") {
      modal.classList.add("hidden");
      $("modal-new-file").classList.add("hidden");
      $("modal-add-node").classList.add("hidden");
    }
  });
}

async function init() {
  state.data = await api("/api/project");
  state.git = await api("/api/git/status");
  if (state.git?.branch) {
    $("git-branch-top").textContent = `⎇ ${state.git.branch}`;
    $("status-branch").textContent = `⎇ ${state.git.branch}`;
  }

  renderSidebarMeta();
  renderFileTree();
  await openFile(state.data.project.manifest.agents[0]?.entry ?? "aide.yaml", 1);

  const diagCount = state.data.policy.diagnostics.length;
  $("diagnostics-badge").textContent = `${diagCount} issues`;
  $("diagnostics-badge").className = `status-tag ${diagCount === 0 ? "tag-ok" : "tag-err"}`;
  $("status-policy").textContent = `Guardrails: ${state.data.policy.passed ? "OK" : `${state.data.policy.errors} err`}`;

  await runEvals();
  setupDragAndResize();
  setupModalsAndShortcuts();

  // Bind Toolbar, Rail & Right Tabs
  $("lifecycle-tabs").querySelectorAll(".phase-btn").forEach((b) => b.addEventListener("click", () => setPhase(b.dataset.phase)));
  $("right-tool-tabs").querySelectorAll(".tool-tab").forEach((b) => b.addEventListener("click", () => setRightTool(b.dataset.tool)));
  $("activity-bar").querySelectorAll(".rail-btn").forEach((b) => {
    b.addEventListener("click", () => {
      if (b.dataset.tool) setRightTool(b.dataset.tool);
      else if (b.dataset.phase) setPhase(b.dataset.phase);
    });
  });

  $("btn-open-models").addEventListener("click", () => setRightTool("models"));
  $("btn-open-harness").addEventListener("click", () => setRightTool("harness"));
  $("btn-open-git").addEventListener("click", () => setRightTool("git"));
  $("btn-theme").addEventListener("click", () => {
    document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  });

  $("mode-agent-graph").addEventListener("click", () => {
    state.canvasMode = "agent";
    $("mode-agent-graph").classList.add("active");
    $("mode-flow-canvas").classList.remove("active");
    renderCanvas();
  });
  $("mode-flow-canvas").addEventListener("click", () => {
    state.canvasMode = "flow";
    $("mode-flow-canvas").classList.add("active");
    $("mode-agent-graph").classList.remove("active");
    renderCanvas();
  });

  $("zoom-in").addEventListener("click", () => { state.zoom = Math.min(1.6, +(state.zoom + 0.1).toFixed(1)); applyZoom(); });
  $("zoom-out").addEventListener("click", () => { state.zoom = Math.max(0.6, +(state.zoom - 0.1).toFixed(1)); applyZoom(); });
  $("zoom-reset").addEventListener("click", () => { state.zoom = 1; applyZoom(); });

  $("btn-add-node").addEventListener("click", () => {
    const graph = state.data.project.graphs[0];
    $("new-node-from").innerHTML = graph.nodes.map((n) => `<option value="${n.id}">${n.label}</option>`).join("");
    $("new-node-from").value = graph.nodes[graph.nodes.length - 1]?.id ?? "";
    $("modal-add-node").classList.remove("hidden");
  });
  $("close-add-node").addEventListener("click", () => $("modal-add-node").classList.add("hidden"));
  $("cancel-add-node").addEventListener("click", () => $("modal-add-node").classList.add("hidden"));
  $("confirm-add-node").addEventListener("click", async () => {
    const label = $("new-node-label").value.trim() || "New Node";
    const kind = $("new-node-kind").value;
    const fromId = $("new-node-from").value;
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const graph = structuredClone(state.data.project.graphs[0]);
    const last = graph.nodes[graph.nodes.length - 1];
    graph.nodes.push({ id, label, kind, handler: id, line: 0, position: { x: (last?.position.x ?? 60) + 215, y: 95 } });
    if (fromId) graph.edges.push({ from: fromId, to: id });
    const res = await api("/api/graph", { method: "PUT", body: JSON.stringify(graph) });
    state.data.project = res.project;
    if (state.activeFile === graph.entryFile) { $("code-editor").value = res.updatedSource; updateLineNumbers(); }
    $("modal-add-node").classList.add("hidden");
    renderCanvas();
    toast(`Added "${label}" & synced`);
  });

  $("btn-run-eval").addEventListener("click", runEvals);
  $("btn-check-policy").addEventListener("click", async () => {
    const res = await api("/api/policy/check", { method: "POST" });
    state.data.policy = res;
    $("diagnostics-badge").textContent = `${res.diagnostics.length} issues`;
    $("diagnostics-badge").className = `status-tag ${res.errors === 0 ? "tag-ok" : "tag-err"}`;
    $("status-policy").textContent = `Guardrails: ${res.passed ? "OK" : `${res.errors} err`}`;
    renderDiagnosticBanner();
    renderRightPanel();
    toast(`Guardrails: ${res.passed ? "PASSED" : "FAILED"}`);
  });

  $("btn-run-flow").addEventListener("click", async () => {
    const flowId = state.data.project.flows[0]?.id;
    const res = await api("/api/flow/run", { method: "POST", body: JSON.stringify({ flowId, payload: { failed: 0, suiteId: "claims" } }) });
    state.flowRun = res;
    renderCanvas();
    setPhase("build");
    toast(`Flow completed (${res.steps.length} steps)`);
  });

  $("btn-save-file").addEventListener("click", () => saveCurrentFile(false));

  const syncAutoSaveBtn = () => {
    const btn = $("btn-autosave");
    btn.textContent = state.autoSave ? "Auto Save: ON" : "Auto Save: OFF";
    btn.className = `mini-btn ${state.autoSave ? "mini-run" : ""}`;
  };
  syncAutoSaveBtn();
  $("btn-autosave").addEventListener("click", () => {
    state.autoSave = !state.autoSave;
    localStorage.setItem("aide.autoSave", String(state.autoSave));
    syncAutoSaveBtn();
    toast(`Auto Save ${state.autoSave ? "enabled" : "disabled"}`);
  });

  $("code-editor").addEventListener("input", () => {
    updateLineNumbers();
    if (!state.dirty) {
      state.dirty = true;
      renderEditorTabs();
    }
    if (state.autoSave) {
      $("sync-indicator").textContent = "Saving…";
      if (state.autoSaveTimer) clearTimeout(state.autoSaveTimer);
      state.autoSaveTimer = setTimeout(() => {
        void saveCurrentFile(true);
      }, 800);
    }
  });
  $("code-editor").addEventListener("blur", () => {
    if (state.autoSave && state.dirty) void saveCurrentFile(true);
  });

  const execTerminalCommand = async () => {
    const input = $("terminal-cmd");
    const cmd = input.value.trim();
    if (!cmd) return;
    if (cmd === "clear") {
      $("terminal-output").textContent = "";
      input.value = "";
      return;
    }
    state.termHistory.unshift(cmd);
    state.termHistoryIdx = -1;
    const prev = $("terminal-output").textContent;
    $("terminal-output").textContent = `${prev}\n$ ${cmd}\n...`;
    input.value = "";
    try {
      const res = await api("/api/terminal/exec", {
        method: "POST",
        body: JSON.stringify({ command: cmd }),
      });
      const out = res.output ? res.output : `(exit ${res.exitCode})`;
      $("terminal-output").textContent = `${prev}\n$ ${cmd}\n${out}`.trim();
    } catch (err) {
      $("terminal-output").textContent = `${prev}\n$ ${cmd}\nError: ${err.message}`;
    }
    $("terminal-output").scrollTop = $("terminal-output").scrollHeight;
  };

  $("btn-run-cmd").addEventListener("click", execTerminalCommand);
  $("terminal-cmd").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      execTerminalCommand();
    } else if (e.key === "ArrowUp" && state.termHistory.length > 0) {
      e.preventDefault();
      state.termHistoryIdx = Math.min(state.termHistory.length - 1, state.termHistoryIdx + 1);
      $("terminal-cmd").value = state.termHistory[state.termHistoryIdx];
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      state.termHistoryIdx = Math.max(-1, state.termHistoryIdx - 1);
      $("terminal-cmd").value = state.termHistoryIdx >= 0 ? state.termHistory[state.termHistoryIdx] : "";
    }
  });
}

init().catch((err) => logTerminal(`Error: ${err.message}`));

const state = {
  phase: "evaluate",
  canvasMode: "agent", // "agent" | "flow"
  data: null,
  openTabs: [],
  activeFile: null,
  evalRun: null,
  flowRun: null,
  selectedFlowStep: null,
  deployResult: null,
  hookLog: [],
  zoom: 1,
  dragging: null,
};

const $ = (id) => document.getElementById(id);

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

const KIND_COLORS = {
  router: { bg: "#1c2541", accent: "#a78bfa" },
  tool: { bg: "#18283b", accent: "#38bdf8" },
  model: { bg: "#192b24", accent: "#22c55e" },
  memory: { bg: "#2b2416", accent: "#f5b700" },
  human_in_loop: { bg: "#2e1c2b", accent: "#f472b6" },
};

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  $("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 3200);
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
  $("lifecycle-tabs").querySelectorAll(".tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.phase === phase);
  });
  $("activity-bar").querySelectorAll(".rail-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.rail === phase);
  });
  $("status-phase").textContent = `Phase: ${phase[0].toUpperCase() + phase.slice(1)}`;
  renderInspector();
}

function renderEditorTabs() {
  $("editor-tabs").innerHTML = state.openTabs
    .map(
      (f) => `
      <button class="editor-tab ${f === state.activeFile ? "active" : ""}" data-tab="${esc(f)}">
        <span>${esc(f.split("/").pop())}</span>
        <span class="close-x" data-close="${esc(f)}">✕</span>
      </button>`
    )
    .join("");

  $("editor-tabs").querySelectorAll(".editor-tab").forEach((el) => {
    el.addEventListener("click", (ev) => {
      if (ev.target.dataset.close) {
        const target = ev.target.dataset.close;
        state.openTabs = state.openTabs.filter((x) => x !== target);
        if (state.activeFile === target && state.openTabs.length > 0) {
          openFile(state.openTabs[state.openTabs.length - 1]);
        } else {
          renderEditorTabs();
        }
        return;
      }
      openFile(el.dataset.tab);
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

  const editor = $("code-editor");
  editor.scrollTop = Math.max(0, (focusLine - 3) * 19);
}

function renderDiagnosticBanner() {
  const banner = $("diagnostic-banner");
  const issues = (state.data?.policy?.diagnostics ?? []).filter(
    (d) => d.file === state.activeFile
  );
  if (issues.length === 0) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  banner.textContent = issues
    .map((i) => `L${i.line} [${i.ruleId}]: ${i.message}`)
    .join(" · ");
}

function fileColor(path) {
  if (path.endsWith(".py")) return "#4f8cff";
  if (path.endsWith(".ts")) return "#38bdf8";
  if (path.startsWith("evals/")) return "#f5b700";
  if (path.startsWith("policies/")) return "#22c55e";
  if (path.startsWith("flows/")) return "#a78bfa";
  if (path.startsWith("deploy/")) return "#f97316";
  return "#8b93a7";
}

function renderSidebar() {
  const { project, plugins } = state.data;
  $("project-name").textContent = `${project.manifest.name}`;
  const netMode = project.manifest.network?.mode ?? "closed";
  $("network-badge").textContent = `${netMode} vpc`;
  $("status-network").textContent = `Air-Gap: ${netMode}`;

  const disc = project.discovery[0];
  const tiles = [
    ["Systems", disc ? disc.systems.length : 0],
    ["Contracts", project.contracts.length],
    ["Perms", disc?.permissions?.length ?? 0],
    ["Jira", disc?.ticketRef ?? project.manifest.client?.ticketPrefix ?? "—"],
  ];
  $("client-env-list").innerHTML = tiles
    .map(([k, v]) => `<div class="env-tile"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`)
    .join("");

  $("plugin-list").innerHTML = plugins
    .map((p) => `<li class="plugin-item"><span>${esc(p.name)}</span><span>v${esc(p.version)}</span></li>`)
    .join("");

  renderFileTree();
}

function renderFileTree() {
  const { project } = state.data;
  const groups = [
    ["Manifest & Agents", ["aide.yaml", ...project.manifest.agents.map((a) => a.entry)]],
    ["Discovery & Contracts", [...project.discovery.map((d) => d.filePath), ...project.contracts.map((c) => c.filePath)]],
    ["Evals & Policies", [...project.evals.map((e) => e.filePath), ...project.policies.map((p) => p.filePath)]],
    ["Flows, Hooks & Deploy", [...project.flows.map((f) => f.filePath), ...project.hooks.map((h) => h.filePath), ...project.deployTargets.map((d) => d.filePath)]],
  ];

  $("file-tree").innerHTML = groups
    .map(([title, files]) => {
      const clean = files.filter(Boolean);
      if (clean.length === 0) return "";
      return `
        <div class="file-group-title">${esc(title)}</div>
        ${clean
          .map(
            (f) => `
          <div class="file-item ${f === state.activeFile ? "active" : ""}" data-file="${esc(f)}">
            <span class="file-dot" style="background:${fileColor(f)}"></span>
            <span>${esc(f)}</span>
          </div>`
          )
          .join("")}
      `;
    })
    .join("");

  $("file-tree").querySelectorAll(".file-item").forEach((el) => {
    el.addEventListener("click", () => openFile(el.dataset.file));
  });
}

function applyZoom() {
  const svg = $("graph-svg");
  const nodes =
    (state.canvasMode === "agent"
      ? state.data?.project.graphs[0]?.nodes
      : state.data?.project.flows[0]?.nodes) ?? [];
  const maxX = Math.max(0, ...nodes.map((n) => n.position?.x ?? 0)) + 220;
  const maxY = Math.max(0, ...nodes.map((n) => n.position?.y ?? 0)) + 110;
  const w = Math.round(Math.max(920, maxX) / state.zoom);
  const h = Math.round(Math.max(270, maxY) / state.zoom);
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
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
      svg.innerHTML = `<text x="40" y="120" fill="#8b93a7">No agent graph found.</text>`;
      return;
    }

    const failures = state.evalRun?.failuresByNode ?? {};
    const nodePos = new Map(graph.nodes.map((n) => [n.id, n.position]));

    const defs = `
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#528bff" />
        </marker>
        <filter id="glow-warn" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#f97316" flood-opacity="0.55"/>
        </filter>
      </defs>`;

    const edgesSvg = graph.edges
      .map((e) => {
        const a = nodePos.get(e.from);
        const b = nodePos.get(e.to);
        if (!a || !b) return "";
        const x1 = a.x + 188;
        const y1 = a.y + 42;
        const x2 = b.x - 6;
        const y2 = b.y + 42;
        const midX = (x1 + x2) / 2;
        return `
          <path d="M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}"
                fill="none" stroke="#528bff" stroke-width="2" class="animated-edge" marker-end="url(#arrow)" />
          ${e.condition ? `<text x="${midX}" y="${Math.min(y1, y2) - 8}" text-anchor="middle" fill="#8b93a7" font-size="10">${esc(e.condition)}</text>` : ""}
        `;
      })
      .join("");

    const nodesSvg = graph.nodes
      .map((n) => {
        const failCount = failures[n.id] ?? 0;
        const palette = KIND_COLORS[n.kind] ?? KIND_COLORS.model;
        const fill = failCount > 0 ? "#381c0f" : palette.bg;
        const stroke = failCount > 0 ? "#f97316" : palette.accent;
        return `
          <g class="node-box" data-node-id="${esc(n.id)}" data-line="${esc(n.line)}" transform="translate(${n.position.x}, ${n.position.y})" ${failCount > 0 ? 'filter="url(#glow-warn)"' : ""}>
            <rect class="node-card" width="188" height="84" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="${failCount > 0 ? 2.4 : 1.5}" />
            <circle cx="0" cy="42" r="4.5" fill="${stroke}" />
            <circle cx="188" cy="42" r="4.5" fill="${stroke}" />
            <rect x="12" y="11" width="74" height="17" rx="5" fill="${stroke}" opacity="0.2" />
            <text x="18" y="23" fill="${stroke}" font-size="9.5" font-weight="700">${esc(n.kind.toUpperCase())}</text>
            ${
              failCount > 0
                ? `<rect x="124" y="11" width="52" height="17" rx="5" fill="#f97316"/><text x="150" y="23" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="800">${failCount} FAIL</text>`
                : ""
            }
            <text x="12" y="48" fill="#e8ecf6" font-size="13.5" font-weight="700">${esc(n.label)}</text>
            <text x="12" y="68" fill="${failCount > 0 ? "#fdba74" : "#94a3b8"}" font-size="10.5" font-family="monospace">
              def ${esc(n.handler)}() · L${esc(n.line)}
            </text>
          </g>
        `;
      })
      .join("");

    svg.innerHTML = defs + edgesSvg + nodesSvg;

    // Bind Drag & Click on Agent Graph Nodes
    svg.querySelectorAll(".node-box").forEach((el) => {
      el.addEventListener("mousedown", (ev) => {
        const id = el.dataset.nodeId;
        const node = graph.nodes.find((n) => n.id === id);
        if (!node) return;
        state.dragging = {
          id,
          startX: ev.clientX,
          startY: ev.clientY,
          origX: node.position.x,
          origY: node.position.y,
          moved: false,
        };
      });
    });
  } else {
    // n8n-style Automation Flow Canvas
    $("btn-add-node").classList.add("hidden");
    $("btn-run-flow").classList.remove("hidden");
    const flow = project.flows[0];
    if (!flow) {
      svg.innerHTML = `<text x="40" y="120" fill="#8b93a7">No automation flows in flows/.</text>`;
      return;
    }

    const executedMap = new Map((state.flowRun?.steps ?? []).map((s) => [s.nodeId, s]));
    const posMap = new Map(
      flow.nodes.map((n, idx) => [n.id, n.position ?? { x: 35 + idx * 185, y: 95 }])
    );

    const defs = `
      <defs>
        <marker id="farrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#f5b700" />
        </marker>
      </defs>`;

    const edgesSvg = flow.edges
      .map((e) => {
        const a = posMap.get(e.from);
        const b = posMap.get(e.to);
        if (!a || !b) return "";
        const x1 = a.x + 158;
        const y1 = a.y + 36;
        const x2 = b.x - 5;
        const y2 = b.y + 36;
        const midX = (x1 + x2) / 2;
        return `<path d="M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}"
                      fill="none" stroke="${e.onError ? "#f97316" : "#f5b700"}" stroke-width="2" class="animated-edge" marker-end="url(#farrow)" />`;
      })
      .join("");

    const nodesSvg = flow.nodes
      .map((n) => {
        const p = posMap.get(n.id);
        const step = executedMap.get(n.id);
        const stroke = step ? (step.status === "ok" ? "#22c55e" : "#f97316") : "#4f8cff";
        return `
          <g class="node-box" data-flow-node="${esc(n.id)}" transform="translate(${p.x}, ${p.y})">
            <rect class="node-card" width="158" height="72" rx="11" fill="#161b2a" stroke="${stroke}" stroke-width="2" />
            <text x="11" y="21" fill="#f5b700" font-size="9.5" font-weight="700">${esc(n.type.toUpperCase())}</text>
            <text x="11" y="42" fill="#e8ecf6" font-size="12.5" font-weight="700">${esc(n.label)}</text>
            <text x="11" y="59" fill="#94a3b8" font-size="10">${step ? `✓ Step #${step.step} · ${step.durationMs}ms` : "Click Run Flow"}</text>
          </g>
        `;
      })
      .join("");

    svg.innerHTML = defs + edgesSvg + nodesSvg;
    svg.querySelectorAll(".node-box").forEach((el) => {
      el.addEventListener("click", () => {
        const step = executedMap.get(el.dataset.flowNode);
        if (step) {
          state.selectedFlowStep = step;
          setPhase("build");
        }
      });
    });
  }
}

function renderInspector() {
  const { project, policy } = state.data;
  const content = $("inspector-content");
  const title = $("inspector-title");
  const sub = $("inspector-subtitle");

  if (state.phase === "discover") {
    title.textContent = "1. Discover";
    sub.textContent = "Living map of client systems, data & IAM";
    const disc = project.discovery[0];
    content.innerHTML = `
      <div class="card">
        <h4>Client: ${esc(disc?.client ?? "—")} (${disc?.systems.length ?? 0} systems)</h4>
        ${(disc?.systems ?? [])
          .map(
            (s) => `
          <div class="metric-row">
            <span><strong>${esc(s.name)}</strong> <span class="muted">(${esc(s.kind)})</span></span>
            <span class="pill ${s.pii ? "pill-warn" : "pill-safe"}">${esc(s.access)}${s.pii ? " · PII" : ""}</span>
          </div>`
          )
          .join("")}
      </div>
      <div class="card">
        <h4>IAM Permissions</h4>
        ${(disc?.permissions ?? [])
          .map(
            (p) => `
          <div class="metric-row">
            <span>${esc(p.principal)} → ${esc(p.system)}</span>
            <span class="pill ${p.status === "approved" ? "pill-ok" : "pill-warn"}">${esc(p.status)}</span>
          </div>`
          )
          .join("")}
      </div>
    `;
    return;
  }

  if (state.phase === "build") {
    title.textContent = "2. Build";
    sub.textContent = "Canvas ↔ Code sync & Flow Step Inspector";
    const graph = project.graphs[0];
    content.innerHTML = `
      <div class="card">
        <h4>Agent Graph (${esc(graph?.entryFile ?? "—")})</h4>
        <div class="metric-row"><span>Nodes</span><strong>${graph?.nodes.length ?? 0}</strong></div>
        <div class="metric-row"><span>Edges</span><strong>${graph?.edges.length ?? 0}</strong></div>
        <div class="metric-row"><span>Runtime</span><strong>${esc(graph?.runtime ?? "—")}</strong></div>
      </div>
      <div class="card">
        <h4>n8n Flow Step I/O Inspector</h4>
        ${
          state.flowRun
            ? state.flowRun.steps
                .map(
                  (s) => `
            <div class="trace-item">
              <strong>#${s.step} ${esc(s.label)}</strong> (${esc(s.type)}, ${s.durationMs}ms)<br/>
              <span class="muted">in:</span> ${esc(JSON.stringify(s.input).slice(0, 95))}<br/>
              <span class="muted">out:</span> ${esc(JSON.stringify(s.output).slice(0, 95))}
            </div>`
                )
                .join("")
            : `<p class="muted">Switch to "Automation Flow (n8n)" and click "▶ Run Flow" to inspect step-by-step I/O.</p>`
        }
      </div>
    `;
    return;
  }

  if (state.phase === "evaluate") {
    title.textContent = "3. Evaluate";
    sub.textContent = "Regression linked to canvas & code";
    const run = state.evalRun;
    if (!run) {
      content.innerHTML = `<div class="card"><p class="muted">Click "▶ Run Evals" to execute the suite.</p></div>`;
      return;
    }
    const pct = Math.round(run.passRate * 100);
    const topFailure = Object.entries(run.failuresByNode)[0];
    const failedCases = run.cases.filter((c) => !c.passed).slice(0, 4);

    content.innerHTML = `
      <div class="card">
        <h4>${esc(run.suiteName)}</h4>
        <div class="metric-row"><span>Pass Rate</span><strong>${run.passed} / ${run.total} (${pct}%)</strong></div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${pct}%;background:${run.status === "passed" ? "var(--ok)" : "var(--danger)"}"></div>
        </div>
        <div class="metric-row"><span>Gate Threshold</span><strong>${Math.round(run.passThreshold * 100)}%</strong></div>
        <div class="metric-row"><span>Total Cost / Latency</span><strong>$${run.totalCostUsd} · ${run.totalLatencyMs}ms</strong></div>
      </div>
      ${
        topFailure
          ? `
        <div class="card card-warn">
          <h4>⚠ ${topFailure[1]} failures in "${esc(topFailure[0])}"</h4>
          <p class="muted" style="margin-bottom:9px;color:var(--text-soft);">
            Highlighted on the canvas. Click the node to open its exact line in code, or open a Jira ticket:
          </p>
          <button id="btn-jira-hook" class="btn btn-warning">Open Jira Ticket</button>
        </div>`
          : `<div class="card card-ok"><h4>✓ All eval assertions passed</h4></div>`
      }
      <div class="card ${policy.passed ? "card-ok" : "card-warn"}">
        <h4>Guardrails &amp; PII Policy: ${policy.passed ? "OK" : `${policy.errors} error(s)`}</h4>
        <p class="muted">${policy.checkedRules} rules evaluated across policies/</p>
      </div>
      ${
        failedCases.length > 0
          ? `<div class="card"><h4>Sample Failing Cases</h4>${failedCases
              .map(
                (c) => `<div class="trace-item"><strong>${esc(c.caseId)}</strong> [${esc(c.failedNode)}]<br/>${esc(c.failureReason)}</div>`
              )
              .join("")}</div>`
          : ""
      }
      ${
        state.hookLog.length > 0
          ? `<div class="card"><h4>Hook Activity</h4>${state.hookLog
              .map((h) => `<div class="trace-item">${esc(h.message)}</div>`)
              .join("")}</div>`
          : ""
      }
    `;

    $("btn-jira-hook")?.addEventListener("click", async () => {
      const res = await api("/api/hooks/trigger", {
        method: "POST",
        body: JSON.stringify({
          event: "eval.failed",
          payload: {
            suiteId: run.suiteId,
            node: topFailure[0],
            failed: topFailure[1],
            summary: `${topFailure[1]} eval failures in ${topFailure[0]} (${run.suiteId})`,
          },
        }),
      });
      state.hookLog = [...res.results, ...state.hookLog];
      logTerminal(res.results.map((r) => `[hook:${r.hookId}] ${r.message}`).join("\n"));
      toast(res.results[0]?.message ?? "Hook executed");
      renderInspector();
    });
    return;
  }

  if (state.phase === "harden") {
    title.textContent = "4. Harden";
    sub.textContent = "Guardrails, policies & data contracts";
    content.innerHTML = `
      <div class="card ${policy.passed ? "card-ok" : "card-warn"}">
        <h4>Policy Check: ${policy.passed ? "PASSED" : "FAILED"}</h4>
        <div class="metric-row"><span>Policies</span><strong>${policy.checkedPolicies}</strong></div>
        <div class="metric-row"><span>Rules checked</span><strong>${policy.checkedRules}</strong></div>
        <div class="metric-row"><span>Errors / Warnings</span><strong>${policy.errors} / ${policy.warnings}</strong></div>
      </div>
      <div class="card">
        <h4>Data Contracts (${project.contracts.length})</h4>
        ${project.contracts
          .map(
            (c) => `
          <div class="metric-row">
            <span>${esc(c.name)} (v${esc(c.version)})</span>
            <span class="pill pill-safe">${(c.piiFields ?? []).length} PII fields</span>
          </div>`
          )
          .join("")}
      </div>
      ${
        policy.diagnostics.length > 0
          ? `<div class="card card-warn"><h4>Inline Diagnostics</h4>${policy.diagnostics
              .map((d) => `<div class="trace-item">${esc(d.file)}:${d.line} [${esc(d.ruleId)}] ${esc(d.message)}</div>`)
              .join("")}</div>`
          : ""
      }
    `;
    return;
  }

  if (state.phase === "deploy") {
    title.textContent = "5. Deploy";
    sub.textContent = "Package & deliver inside client VPC";
    const target = project.deployTargets[0];
    content.innerHTML = `
      <div class="card">
        <h4>Target: ${esc(target?.name ?? "—")}</h4>
        <div class="metric-row"><span>Environment</span><strong>${esc(target?.environment ?? "—")}</strong></div>
        <div class="metric-row"><span>Strategy</span><strong>${esc(target?.strategy ?? "—")}</strong></div>
        <div class="metric-row"><span>Namespace</span><strong>${esc(target?.namespace ?? "—")}</strong></div>
        <div style="display:flex;gap:8px;margin-top:10px;">
          <button id="btn-deploy-pack" class="btn btn-primary">Pack Release</button>
          <button id="btn-deploy-force" class="btn">Force Pack</button>
        </div>
      </div>
      ${
        state.deployResult
          ? `
        <div class="card ${state.deployResult.status === "packaged" ? "card-ok" : "card-warn"}">
          <h4>Status: ${esc(state.deployResult.status)}</h4>
          ${state.deployResult.gates
            .map(
              (g) => `
            <div class="metric-row">
              <span>${esc(g.name)}</span>
              <span class="pill ${g.passed ? "pill-ok" : "pill-warn"}">${g.passed ? "PASS" : "BLOCKED"}</span>
            </div>
            <div class="muted" style="margin-bottom:4px;">${esc(g.detail)}</div>`
            )
            .join("")}
          ${
            state.deployResult.files.length > 0
              ? `<div class="trace-item">Artifacts: ${esc(state.deployResult.files.join(", "))}</div>`
              : ""
          }
        </div>`
          : ""
      }
    `;
    $("btn-deploy-pack")?.addEventListener("click", () => runDeploy(false));
    $("btn-deploy-force")?.addEventListener("click", () => runDeploy(true));
    return;
  }

  if (state.phase === "operate") {
    title.textContent = "6. Operate";
    sub.textContent = "Traces, cost & incidents back in the IDE";
    const runs = state.data.recentRuns ?? [];
    content.innerHTML = `
      <div class="card">
        <h4>Recent Eval &amp; Telemetry Runs (${runs.length})</h4>
        ${
          runs.length === 0
            ? `<p class="muted">No runs recorded yet in .aide/runs/</p>`
            : runs
                .map(
                  (r) => `
            <div class="trace-item">
              <strong>${esc(r.suiteId)}</strong> · ${r.passed}/${r.total} passed · ${r.totalLatencyMs}ms · $${r.totalCostUsd}
            </div>`
                )
                .join("")
        }
      </div>
    `;
  }
}

async function runEvals() {
  logTerminal("$ aide eval run --suite claims\nRunning eval suite...");
  const run = await api("/api/eval/run", {
    method: "POST",
    body: JSON.stringify({ suiteId: state.data.project.evals[0]?.id }),
  });
  state.evalRun = run;
  state.data = await api("/api/project");
  $("status-eval").textContent = `Evals: ${run.passed}/${run.total} (${Math.round(run.passRate * 100)}%)`;
  logTerminal(
    `$ aide eval run --suite ${run.suiteId}\n` +
      `Result: ${run.passed}/${run.total} passed (${Math.round(run.passRate * 100)}%) | Cost: $${run.totalCostUsd} | Latency: ${run.totalLatencyMs}ms\n` +
      `Failures by node: ${JSON.stringify(run.failuresByNode)}`
  );
  renderCanvas();
  renderInspector();
}

async function runDeploy(force) {
  const targetId = state.data.project.deployTargets[0]?.id;
  const res = await api("/api/deploy/pack", {
    method: "POST",
    body: JSON.stringify({ targetId, force }),
  });
  state.deployResult = res;
  toast(`Deploy pack: ${res.status}`);
  logTerminal(`$ aide deploy pack --target ${targetId}${force ? " --force" : ""}\nStatus: ${res.status}`);
  renderInspector();
}

async function saveCurrentFile() {
  if (!state.activeFile) return;
  const content = $("code-editor").value;
  const res = await api("/api/file", {
    method: "PUT",
    body: JSON.stringify({ path: state.activeFile, content }),
  });
  state.data.project = res.project;
  state.data.policy = res.policy;
  renderDiagnosticBanner();
  renderCanvas();
  renderInspector();
  toast(`Saved & synced ${state.activeFile}`);
  logTerminal(`Saved ${state.activeFile} and synchronized canvas.`);
}

function setupDragAndResize() {
  // Dragging nodes on SVG canvas -> auto-sync coordinates back to code!
  window.addEventListener("mousemove", (ev) => {
    if (!state.dragging) return;
    const dx = (ev.clientX - state.dragging.startX) / state.zoom;
    const dy = (ev.clientY - state.dragging.startY) / state.zoom;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) state.dragging.moved = true;
    const graph = state.data.project.graphs[0];
    const node = graph.nodes.find((n) => n.id === state.dragging.id);
    if (node) {
      node.position.x = Math.max(12, Math.round(state.dragging.origX + dx));
      node.position.y = Math.max(12, Math.round(state.dragging.origY + dy));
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
    toast(`Synced "${node.label}" position → ${graph.entryFile}`);
  });

  // Resizable split between Canvas and Editor
  let resizing = false;
  $("resizer-canvas").addEventListener("mousedown", () => { resizing = true; });
  window.addEventListener("mousemove", (ev) => {
    if (!resizing) return;
    const topOffset = $("canvas-panel").getBoundingClientRect().top;
    const nextH = Math.max(170, Math.min(520, ev.clientY - topOffset));
    $("canvas-panel").style.height = `${nextH}px`;
  });
  window.addEventListener("mouseup", () => { resizing = false; });
}

function setupCommandPalette() {
  const modal = $("modal-palette");
  const input = $("palette-input");
  const list = $("palette-list");

  const getCommands = () => [
    { label: "Run Eval Suite (claims)", hint: "Evaluate", run: runEvals },
    { label: "Check Guardrails & Policies", hint: "Harden", run: () => $("btn-check-policy").click() },
    { label: "Switch to Agent Graph Canvas", hint: "Canvas", run: () => $("mode-agent-graph").click() },
    { label: "Switch to n8n Automation Flow", hint: "Canvas", run: () => $("mode-flow-canvas").click() },
    { label: "Add Node to Agent Graph", hint: "Build", run: () => $("btn-add-node").click() },
    { label: "Toggle Dark / Light Theme", hint: "UI", run: () => $("btn-theme").click() },
    ...["discover", "build", "evaluate", "harden", "deploy", "operate"].map((p) => ({
      label: `Go to Phase: ${p[0].toUpperCase() + p.slice(1)}`,
      hint: "Lifecycle",
      run: () => setPhase(p),
    })),
  ];

  const renderPalette = () => {
    const q = input.value.toLowerCase();
    const items = getCommands().filter((c) => c.label.toLowerCase().includes(q));
    list.innerHTML = items
      .map(
        (c, i) => `<li class="palette-item" data-idx="${i}"><span>${esc(c.label)}</span><span class="muted">${esc(c.hint)}</span></li>`
      )
      .join("");
    list.querySelectorAll(".palette-item").forEach((el) => {
      el.addEventListener("click", () => {
        modal.classList.add("hidden");
        items[Number(el.dataset.idx)].run();
      });
    });
  };

  const openPalette = () => {
    modal.classList.remove("hidden");
    input.value = "";
    renderPalette();
    input.focus();
  };

  $("btn-cmd-palette").addEventListener("click", openPalette);
  input.addEventListener("input", renderPalette);
  modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.add("hidden"); });

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openPalette();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveCurrentFile();
    } else if (e.key === "Escape") {
      modal.classList.add("hidden");
      $("modal-add-node").classList.add("hidden");
    }
  });
}

async function init() {
  state.data = await api("/api/project");
  renderSidebar();

  const primaryFile = state.data.project.manifest.agents[0]?.entry ?? "aide.yaml";
  await openFile(primaryFile, 1);

  const diagCount = state.data.policy.diagnostics.length;
  $("diagnostics-badge").textContent = `${diagCount} issues`;
  $("diagnostics-badge").className = `pill ${diagCount === 0 ? "pill-ok" : "pill-warn"}`;
  $("status-policy").textContent = `Policies: ${state.data.policy.passed ? "OK" : `${state.data.policy.errors} err`}`;

  await runEvals();
  setupDragAndResize();
  setupCommandPalette();

  // Lifecycle tabs & Activity Rail
  $("lifecycle-tabs").querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => setPhase(btn.dataset.phase));
  });
  $("activity-bar").querySelectorAll(".rail-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.rail !== "explorer") setPhase(btn.dataset.rail);
    });
  });

  // Theme toggle
  $("btn-theme").addEventListener("click", () => {
    const html = document.documentElement;
    html.dataset.theme = html.dataset.theme === "dark" ? "light" : "dark";
  });

  // Canvas mode toggles & Zoom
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

  // Add Node Modal
  $("btn-add-node").addEventListener("click", () => {
    const graph = state.data.project.graphs[0];
    $("new-node-from").innerHTML = graph.nodes
      .map((n) => `<option value="${esc(n.id)}">${esc(n.label)} (${esc(n.id)})</option>`)
      .join("");
    $("new-node-from").value = graph.nodes[graph.nodes.length - 1]?.id ?? "";
    $("modal-add-node").classList.remove("hidden");
  });
  $("close-add-node").addEventListener("click", () => $("modal-add-node").classList.add("hidden"));
  $("cancel-add-node").addEventListener("click", () => $("modal-add-node").classList.add("hidden"));
  $("confirm-add-node").addEventListener("click", async () => {
    const label = $("new-node-label").value.trim() || "New Node";
    const kind = $("new-node-kind").value;
    const fromId = $("new-node-from").value;
    const graph = structuredClone(state.data.project.graphs[0]);
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "node";
    const taken = new Set(graph.nodes.map((n) => n.id));
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
    const last = graph.nodes[graph.nodes.length - 1];
    graph.nodes.push({
      id,
      label,
      kind,
      handler: id,
      line: 0,
      position: { x: (last?.position.x ?? 60) + 230, y: 95 },
    });
    if (fromId) graph.edges.push({ from: fromId, to: id });
    const res = await api("/api/graph", { method: "PUT", body: JSON.stringify(graph) });
    state.data.project = res.project;
    if (state.activeFile === graph.entryFile) {
      $("code-editor").value = res.updatedSource;
      updateLineNumbers();
    }
    $("modal-add-node").classList.add("hidden");
    $("new-node-label").value = "";
    renderCanvas();
    renderInspector();
    toast(`Added "${label}" & synced to ${graph.entryFile}`);
  });

  // Topbar actions & Editor
  $("btn-run-eval").addEventListener("click", runEvals);
  $("btn-check-policy").addEventListener("click", async () => {
    const res = await api("/api/policy/check", { method: "POST" });
    state.data.policy = res;
    $("diagnostics-badge").textContent = `${res.diagnostics.length} issues`;
    $("diagnostics-badge").className = `pill ${res.errors === 0 ? "pill-ok" : "pill-warn"}`;
    $("status-policy").textContent = `Policies: ${res.passed ? "OK" : `${res.errors} err`}`;
    renderDiagnosticBanner();
    renderInspector();
    toast(`Policy check: ${res.passed ? "PASSED" : "FAILED"}`);
    logTerminal(`$ aide policy check\nPassed: ${res.passed} (${res.checkedRules} rules, ${res.errors} errors)`);
  });

  $("btn-run-flow").addEventListener("click", async () => {
    const flowId = state.data.project.flows[0]?.id;
    const res = await api("/api/flow/run", {
      method: "POST",
      body: JSON.stringify({ flowId, payload: { failed: state.evalRun?.failed ?? 8, suiteId: "claims" } }),
    });
    state.flowRun = res;
    renderCanvas();
    setPhase("build");
    toast(`Flow "${res.flowName}" completed (${res.steps.length} steps)`);
    logTerminal(`$ aide flow run ${flowId}\nCompleted ${res.steps.length} steps.`);
  });

  $("btn-save-file").addEventListener("click", saveCurrentFile);
  $("code-editor").addEventListener("input", updateLineNumbers);
  $("btn-run-cmd").addEventListener("click", async () => {
    const cmd = $("terminal-cmd").value.trim();
    if (cmd.includes("eval")) return runEvals();
    if (cmd.includes("policy")) return $("btn-check-policy").click();
    if (cmd.includes("flow")) return $("btn-run-flow").click();
    if (cmd.includes("deploy")) return runDeploy(cmd.includes("--force"));
    logTerminal(`Executed: ${cmd}`);
  });
}

init().catch((err) => logTerminal(`Error initializing AIDE Studio: ${err.message}`));

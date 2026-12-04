const state = {
  phase: "evaluate",
  canvasMode: "agent", // "agent" | "flow"
  data: null,
  activeFile: null,
  evalRun: null,
  flowRun: null,
  deployResult: null,
  hookLog: [],
};

const $ = (id) => document.getElementById(id);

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
  const el = $("terminal-output");
  el.textContent = msg;
}

function updateLineNumbers() {
  const lines = $("code-editor").value.split("\n").length;
  $("line-numbers").textContent = Array.from({ length: lines }, (_, i) => i + 1).join("\n");
}

async function openFile(relPath, focusLine = 1) {
  const file = await api(`/api/file?path=${encodeURIComponent(relPath)}`);
  state.activeFile = relPath;
  $("active-file-path").textContent = relPath;
  $("code-editor").value = file.content;
  $("active-line-hint").textContent = `Line ${focusLine}`;
  updateLineNumbers();
  renderFileTree();

  // Scroll editor to target line
  const editor = $("code-editor");
  const lineHeight = 18;
  editor.scrollTop = Math.max(0, (focusLine - 3) * lineHeight);
}

function renderSidebar() {
  const { project, plugins } = state.data;
  $("project-name").textContent = `${project.manifest.name} v${project.manifest.version}`;
  $("network-badge").textContent = `${project.manifest.network?.mode ?? "closed"} network`;

  const disc = project.discovery[0];
  const envItems = [
    ["Systems", disc ? disc.systems.length : 0],
    ["Datasets", disc?.datasets?.length ?? 0],
    ["Permissions", disc?.permissions?.length ?? 0],
    ["Contracts", project.contracts.length],
    ["Jira", disc?.ticketRef ?? project.manifest.client?.ticketPrefix ?? "—"],
  ];

  $("client-env-list").innerHTML = envItems
    .map(([k, v]) => `<li class="env-item"><span>${k}</span><strong>${v}</strong></li>`)
    .join("");

  $("plugin-list").innerHTML = plugins
    .map((p) => `<li class="plugin-item"><span>${p.name}</span><span>v${p.version}</span></li>`)
    .join("");

  renderFileTree();
}

function renderFileTree() {
  const { project } = state.data;
  const files = [
    "aide.yaml",
    ...project.manifest.agents.map((a) => a.entry),
    ...project.discovery.map((d) => d.filePath),
    ...project.contracts.map((c) => c.filePath),
    ...project.evals.map((e) => e.filePath),
    ...project.policies.map((p) => p.filePath),
    ...project.flows.map((f) => f.filePath),
    ...project.hooks.map((h) => h.filePath),
    ...project.deployTargets.map((d) => d.filePath),
  ].filter(Boolean);

  $("file-tree").innerHTML = files
    .map(
      (f) =>
        `<li class="file-item ${f === state.activeFile ? "active" : ""}" data-file="${f}">${f}</li>`
    )
    .join("");

  $("file-tree").querySelectorAll(".file-item").forEach((el) => {
    el.addEventListener("click", () => openFile(el.dataset.file));
  });
}

function renderCanvas() {
  const svg = $("graph-svg");
  const { project } = state.data;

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
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#5b6582" />
        </marker>
      </defs>`;

    const edgesSvg = graph.edges
      .map((e) => {
        const a = nodePos.get(e.from);
        const b = nodePos.get(e.to);
        if (!a || !b) return "";
        const x1 = a.x + 170;
        const y1 = a.y + 38;
        const x2 = b.x - 4;
        const y2 = b.y + 38;
        const midX = (x1 + x2) / 2;
        return `
          <path d="M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}"
                fill="none" stroke="#5b6582" stroke-width="2" marker-end="url(#arrow)" />
          ${e.condition ? `<text x="${midX}" y="${Math.min(y1, y2) - 8}" text-anchor="middle" fill="#8b93a7" font-size="10">${e.condition}</text>` : ""}
        `;
      })
      .join("");

    const nodesSvg = graph.nodes
      .map((n) => {
        const failCount = failures[n.id] ?? 0;
        const fill = failCount > 0 ? "#4a2511" : "#1c2233";
        const stroke = failCount > 0 ? "#f97316" : "#3a4563";
        const badgeColor = failCount > 0 ? "#f97316" : "#4f8cff";
        return `
          <g class="node-box" data-node-id="${n.id}" data-line="${n.line}" transform="translate(${n.position.x}, ${n.position.y})">
            <rect width="170" height="76" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${failCount > 0 ? 2.5 : 1.5}" />
            <rect x="10" y="10" width="66" height="16" rx="4" fill="${badgeColor}" opacity="0.22" />
            <text x="16" y="21" fill="${badgeColor}" font-size="10" font-weight="700">${n.kind.toUpperCase()}</text>
            <text x="12" y="45" fill="#e6e9f2" font-size="13" font-weight="700">${n.label}</text>
            <text x="12" y="63" fill="${failCount > 0 ? "#fdba74" : "#8b93a7"}" font-size="10.5">
              ${failCount > 0 ? `${failCount} eval failures · L${n.line}` : `def ${n.handler}() · L${n.line}`}
            </text>
          </g>
        `;
      })
      .join("");

    svg.innerHTML = defs + edgesSvg + nodesSvg;

    svg.querySelectorAll(".node-box").forEach((el) => {
      el.addEventListener("click", () => {
        const line = Number(el.dataset.line || 1);
        openFile(graph.entryFile, line);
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
      flow.nodes.map((n, idx) => [
        n.id,
        n.position ?? { x: 40 + idx * 195, y: 95 },
      ])
    );

    const defs = `
      <defs>
        <marker id="farrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#4f8cff" />
        </marker>
      </defs>`;

    const edgesSvg = flow.edges
      .map((e) => {
        const a = posMap.get(e.from);
        const b = posMap.get(e.to);
        if (!a || !b) return "";
        return `<line x1="${a.x + 150}" y1="${a.y + 34}" x2="${b.x - 4}" y2="${b.y + 34}"
                      stroke="${e.onError ? "#f97316" : "#4f8cff"}" stroke-width="2" marker-end="url(#farrow)" />`;
      })
      .join("");

    const nodesSvg = flow.nodes
      .map((n) => {
        const p = posMap.get(n.id);
        const step = executedMap.get(n.id);
        const stroke = step ? (step.status === "ok" ? "#22c55e" : "#f97316") : "#3a4563";
        return `
          <g class="node-box" transform="translate(${p.x}, ${p.y})">
            <rect width="150" height="68" rx="9" fill="#181d2c" stroke="${stroke}" stroke-width="2" />
            <text x="10" y="20" fill="#f5b700" font-size="9.5" font-weight="700">${n.type.toUpperCase()}</text>
            <text x="10" y="40" fill="#e6e9f2" font-size="12" font-weight="600">${n.label}</text>
            <text x="10" y="56" fill="#8b93a7" font-size="10">${step ? `Step #${step.step} · ${step.durationMs}ms` : "Ready"}</text>
          </g>
        `;
      })
      .join("");

    svg.innerHTML = defs + edgesSvg + nodesSvg;
  }
}

function renderInspector() {
  const { project, policy } = state.data;
  const content = $("inspector-content");
  const title = $("inspector-title");
  const sub = $("inspector-subtitle");

  if (state.phase === "discover") {
    title.textContent = "1. Discover";
    sub.textContent = "Living map of client systems, data & permissions";
    const disc = project.discovery[0];
    content.innerHTML = `
      <div class="card">
        <h4>Client: ${disc?.client ?? "—"} (${disc?.systems.length ?? 0} systems)</h4>
        ${(disc?.systems ?? [])
          .map(
            (s) => `
          <div class="metric-row">
            <span><strong>${s.name}</strong> <span class="muted">(${s.kind})</span></span>
            <span class="pill ${s.pii ? "pill-warn" : "pill-safe"}">${s.access}${s.pii ? " · PII" : ""}</span>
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
            <span>${p.principal} → ${p.system}</span>
            <span class="pill ${p.status === "approved" ? "pill-ok" : "pill-warn"}">${p.status}</span>
          </div>`
          )
          .join("")}
      </div>
    `;
    return;
  }

  if (state.phase === "build") {
    title.textContent = "2. Build";
    sub.textContent = "Canvas ↔ Code sync + n8n Automation Flows";
    const graph = project.graphs[0];
    content.innerHTML = `
      <div class="card">
        <h4>Agent Graph (${graph?.entryFile ?? "—"})</h4>
        <div class="metric-row"><span>Nodes</span><strong>${graph?.nodes.length ?? 0}</strong></div>
        <div class="metric-row"><span>Edges</span><strong>${graph?.edges.length ?? 0}</strong></div>
        <div class="metric-row"><span>Runtime</span><strong>${graph?.runtime ?? "—"}</strong></div>
      </div>
      <div class="card">
        <h4>Flow Step-by-Step I/O Inspector</h4>
        ${
          state.flowRun
            ? state.flowRun.steps
                .map(
                  (s) => `
            <div class="trace-item">
              <strong>#${s.step} ${s.label}</strong> (${s.type}, ${s.durationMs}ms)<br/>
              out: ${JSON.stringify(s.output).slice(0, 110)}
            </div>`
                )
                .join("")
            : `<p class="muted">Switch to "Automation Flow (n8n)" and click "Run Flow Step-by-Step" to inspect I/O.</p>`
        }
      </div>
    `;
    return;
  }

  if (state.phase === "evaluate") {
    title.textContent = "3. Evaluate";
    sub.textContent = "Evals & regression linked to canvas & code";
    const run = state.evalRun;
    if (!run) {
      content.innerHTML = `<div class="card"><p class="muted">Click "Run Evals" to execute the suite.</p></div>`;
      return;
    }
    const topFailure = Object.entries(run.failuresByNode)[0];
    content.innerHTML = `
      <div class="card">
        <h4>Suite: ${run.suiteName}</h4>
        <div class="metric-row"><span>Passed</span><strong>${run.passed} of ${run.total} (${Math.round(run.passRate * 100)}%)</strong></div>
        <div class="metric-row"><span>Threshold</span><strong>${Math.round(run.passThreshold * 100)}%</strong></div>
        <div class="metric-row"><span>Cost</span><strong>$${run.totalCostUsd}</strong></div>
      </div>
      ${
        topFailure
          ? `
        <div class="card card-warn">
          <h4>${topFailure[1]} failures in "${topFailure[0]}"</h4>
          <p class="muted" style="margin-bottom:8px;color:#fed7aa;">
            The failing node is highlighted on the canvas. Click it to jump straight to the handler line in code.
          </p>
          <button id="btn-jira-hook" class="btn btn-warning">Open Jira Ticket</button>
        </div>`
          : `<div class="card card-ok"><h4>All eval assertions passed</h4></div>`
      }
      <div class="card ${policy.passed ? "card-ok" : "card-warn"}">
        <h4>PII &amp; Guardrail Policy: ${policy.passed ? "OK" : `${policy.errors} error(s)`}</h4>
        <p class="muted">${policy.checkedRules} rules evaluated across policies/</p>
      </div>
      ${
        state.hookLog.length > 0
          ? `<div class="card"><h4>Hook Activity</h4>${state.hookLog
              .map((h) => `<div class="trace-item">${h.message}</div>`)
              .join("")}</div>`
          : ""
      }
    `;

    const jiraBtn = $("btn-jira-hook");
    if (jiraBtn) {
      jiraBtn.addEventListener("click", async () => {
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
        renderInspector();
      });
    }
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
            <span>${c.name} (v${c.version})</span>
            <span class="pill pill-safe">${(c.piiFields ?? []).length} PII fields</span>
          </div>`
          )
          .join("")}
      </div>
      ${
        policy.diagnostics.length > 0
          ? `<div class="card card-warn"><h4>Inline Diagnostics</h4>${policy.diagnostics
              .map((d) => `<div class="trace-item">${d.file}:${d.line} [${d.ruleId}] ${d.message}</div>`)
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
        <h4>Target: ${target?.name ?? "—"}</h4>
        <div class="metric-row"><span>Environment</span><strong>${target?.environment ?? "—"}</strong></div>
        <div class="metric-row"><span>Strategy</span><strong>${target?.strategy ?? "—"}</strong></div>
        <div class="metric-row"><span>Namespace</span><strong>${target?.namespace ?? "—"}</strong></div>
        <div style="display:flex;gap:8px;margin-top:10px;">
          <button id="btn-deploy-pack" class="btn btn-primary">Pack Release</button>
          <button id="btn-deploy-force" class="btn">Force Pack</button>
        </div>
      </div>
      ${
        state.deployResult
          ? `
        <div class="card ${state.deployResult.status === "packaged" ? "card-ok" : "card-warn"}">
          <h4>Status: ${state.deployResult.status}</h4>
          ${state.deployResult.gates
            .map(
              (g) => `
            <div class="metric-row">
              <span>${g.name}</span>
              <span class="pill ${g.passed ? "pill-ok" : "pill-warn"}">${g.passed ? "PASS" : "BLOCKED"}</span>
            </div>
            <div class="muted" style="margin-bottom:4px;">${g.detail}</div>`
            )
            .join("")}
          ${
            state.deployResult.files.length > 0
              ? `<div class="trace-item">Artifacts: ${state.deployResult.files.join(", ")}</div>`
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
              <strong>${r.suiteId}</strong> · ${r.passed}/${r.total} passed · ${r.totalLatencyMs}ms · $${r.totalCostUsd}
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
  logTerminal(`$ aide deploy pack --target ${targetId}${force ? " --force" : ""}\nStatus: ${res.status}`);
  renderInspector();
}

async function init() {
  state.data = await api("/api/project");
  renderSidebar();
  const primaryFile = state.data.project.manifest.agents[0]?.entry ?? "aide.yaml";
  await openFile(primaryFile, 1);

  // Update diagnostics badge
  const diagCount = state.data.policy.diagnostics.length;
  $("diagnostics-badge").textContent = `${diagCount} diagnostics`;
  $("diagnostics-badge").className = `pill ${diagCount === 0 ? "pill-ok" : "pill-warn"}`;

  // Auto-run eval on startup so Evaluate view immediately lights up the canvas
  await runEvals();

  // Bind lifecycle tabs
  $("lifecycle-tabs").querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("lifecycle-tabs").querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.phase = btn.dataset.phase;
      renderInspector();
    });
  });

  // Bind canvas mode toggles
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

  // Bind topbar & panel buttons
  $("btn-run-eval").addEventListener("click", runEvals);
  $("btn-check-policy").addEventListener("click", async () => {
    const res = await api("/api/policy/check", { method: "POST" });
    state.data.policy = res;
    $("diagnostics-badge").textContent = `${res.diagnostics.length} diagnostics`;
    $("diagnostics-badge").className = `pill ${res.errors === 0 ? "pill-ok" : "pill-warn"}`;
    logTerminal(`$ aide policy check\nPassed: ${res.passed} (${res.checkedRules} rules, ${res.errors} errors, ${res.warnings} warnings)`);
    renderInspector();
  });

  $("btn-add-node").addEventListener("click", async () => {
    const graph = structuredClone(state.data.project.graphs[0]);
    const idx = graph.nodes.length + 1;
    const newId = `guardrail_${idx}`;
    const lastNode = graph.nodes[graph.nodes.length - 1];
    graph.nodes.push({
      id: newId,
      label: `Human Check ${idx}`,
      kind: "human_in_loop",
      handler: newId,
      line: 0,
      position: { x: (lastNode?.position.x ?? 80) + 210, y: 120 },
    });
    if (lastNode) {
      graph.edges.push({ from: lastNode.id, to: newId });
    }
    const res = await api("/api/graph", { method: "PUT", body: JSON.stringify(graph) });
    state.data.project = res.project;
    if (state.activeFile === graph.entryFile) {
      $("code-editor").value = res.updatedSource;
      updateLineNumbers();
    }
    logTerminal(`Synced new canvas node "${newId}" directly into ${graph.entryFile}`);
    renderCanvas();
  });

  $("btn-run-flow").addEventListener("click", async () => {
    const flowId = state.data.project.flows[0]?.id;
    const res = await api("/api/flow/run", {
      method: "POST",
      body: JSON.stringify({
        flowId,
        payload: { failed: state.evalRun?.failed ?? 8, suiteId: "claims" },
      }),
    });
    state.flowRun = res;
    logTerminal(`$ aide flow run ${flowId}\nCompleted ${res.steps.length} steps.`);
    renderCanvas();
    if (state.phase === "build") renderInspector();
  });

  $("btn-save-file").addEventListener("click", async () => {
    const content = $("code-editor").value;
    const res = await api("/api/file", {
      method: "PUT",
      body: JSON.stringify({ path: state.activeFile, content }),
    });
    state.data.project = res.project;
    state.data.policy = res.policy;
    logTerminal(`Saved ${state.activeFile} and synchronized canvas.`);
    renderCanvas();
    renderInspector();
  });

  $("code-editor").addEventListener("input", updateLineNumbers);

  $("btn-run-cmd").addEventListener("click", async () => {
    const cmd = $("terminal-cmd").value.trim();
    if (cmd.includes("eval")) return runEvals();
    if (cmd.includes("policy")) return $("btn-check-policy").click();
    if (cmd.includes("flow")) return $("btn-run-flow").click();
    if (cmd.includes("deploy")) return runDeploy(cmd.includes("--force"));
    logTerminal(`Command executed: ${cmd}`);
  });
}

init().catch((err) => logTerminal(`Error initializing AIDE Studio: ${err.message}`));

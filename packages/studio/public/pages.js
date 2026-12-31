// Full-page workspaces: Home, Evals, Guard and Ship.
import { h, icon, button, tool, api, jsonTree, ask, toast } from "./ui.js";
import { approvalsSection } from "./approvals.js";

const head = (title, ...actions) => h("div", { class: "page-head" }, h("h2", {}, title), actions);
const tile = (label, value, cls = "") => h("div", { class: "tile" }, h("span", { class: "dim small" }, label), h("b", { class: cls }, value));

/** Small Markdown renderer (headings, lists, tables, code). Builds DOM nodes only. */
export function markdown(text) {
  const out = h("div", { class: "markdown" });
  const inline = (line) =>
    line.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/).map((part) => {
      if (part.startsWith("`")) return h("code", {}, part.slice(1, -1));
      if (part.startsWith("**")) return h("strong", {}, part.slice(2, -2));
      const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      return link ? h("span", { title: link[2] }, link[1]) : part;
    });
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code = [];
      while (++i < lines.length && !lines[i].startsWith("```")) code.push(lines[i]);
      out.append(h("pre", {}, h("code", {}, code.join("\n"))));
    } else if (/^#{1,3} /.test(line)) {
      const level = line.indexOf(" ");
      out.append(h(`h${level}`, {}, inline(line.slice(level + 1))));
    } else if (/^>\s?/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]); i++) quote.push(lines[i].replace(/^>\s?/, ""));
      i--;
      out.append(h("blockquote", {}, quote.map((q) => h("p", {}, inline(q)))));
    } else if (/^\s*([-*]|\d+\.) /.test(line)) {
      const list = h(/^\s*\d/.test(line) ? "ol" : "ul");
      for (; i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i]); i++) list.append(h("li", {}, inline(lines[i].replace(/^\s*([-*]|\d+\.) /, ""))));
      i--;
      out.append(list);
    } else if (line.startsWith("|")) {
      const rows = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) rows.push(lines[i].split("|").slice(1, -1).map((c) => c.trim()));
      i--;
      out.append(h("table", {}, rows.filter((r) => !r.every((c) => /^:?-+:?$/.test(c))).map((r, n) => h("tr", {}, r.map((c) => h(n ? "td" : "th", {}, inline(c)))))));
    } else if (line.trim()) {
      out.append(h("p", {}, inline(line)));
    }
  }
  return out;
}

export async function homePage(ctx) {
  const { project, actions } = ctx;
  const { templates } = await api("/api/templates");
  const readme = await api("/api/file?path=README.md").catch(() => null);
  const ops = await api("/api/ops/snapshot").catch(() => null);
  const useTemplate = (t) => {
    if (window.aideDesktop) return window.aideDesktop.newProject(t.id);
    const command = `aide init ./my-project --template ${t.id}`;
    navigator.clipboard.writeText(command).catch(() => {});
    toast(`Run in a terminal (copied): ${command}`);
  };
  return [
    head(project.manifest.name, window.aideDesktop ? button("Open project…", () => window.aideDesktop.openProject()) : null, button([icon("build", 13), "Go to Build"], () => actions.go("build"), "primary")),
    h(
      "div",
      { class: "page-body" },
      h("div", { class: "tiles" }, tile("Agents", project.manifest.agents.length), tile("Eval suites", project.evals.length), tile("Flows", project.flows.length), tile("Models", project.manifest.models?.length ?? 0), tile("Guardrails", ctx.policy.passed ? "OK" : `${ctx.policy.errors} errors`, ctx.policy.passed ? "ok" : "err")),
      ops ? h("h3", {}, "Operations & Intelligence (Live)") : null,
      ops
        ? h(
            "div",
            { class: "tiles" },
            tile("Release Readiness", `${ops.readiness.verdict} (${ops.readiness.overallScore}/100)`, ops.readiness.verdict === "GO" ? "ok" : "err"),
            tile("Project Health", `${ops.health.healthScore}/100`, ops.health.healthScore >= 80 ? "ok" : "warn"),
            tile("OWASP Red-Team", `${ops.redteam.blockedCount}/${ops.redteam.totalProbes} (${ops.redteam.resilienceScorePct}%)`, ops.redteam.passed ? "ok" : "err"),
            tile("Env Preflight", `${ops.preflight.readyScorePct}%`, ops.preflight.readyScorePct >= 80 ? "ok" : "warn"),
            tile("RAG Collections", ops.ragCollections.length),
            tile("Cron Schedules", ops.schedules.length),
            tile("Cost Ledger", `$${ops.costs.totalCostUsd}`)
          )
        : null,
      h("h3", {}, "New project from a template"),
      h("div", { class: "tiles" }, templates.map((t) => h("button", { class: "tile pick", onclick: () => useTemplate(t) }, h("b", {}, t.name), h("span", { class: "dim small" }, t.description)))),
      readme ? h("h3", {}, "Project guide (README.md)") : null,
      readme ? markdown(readme.content) : h("p", { class: "dim" }, "This project has no README.md.")
    ),
  ];
}

export async function evalsPage(ctx) {
  const { project, state, actions } = ctx;
  const suite = project.evals.find((e) => e.id === state.suiteId) ?? project.evals[0];
  if (!suite) return [head("Evals"), h("div", { class: "page-body dim" }, "No eval suite yet. Create evals/<name>.yaml and a JSONL dataset.")];
  state.suiteId = suite.id;
  const file = await api(`/api/file?path=${encodeURIComponent(suite.dataset)}`).catch(() => ({ content: "" }));
  const dataset = file.content.split("\n").filter((l) => l.trim()).map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return { id: "(invalid line)", input: l };
    }
  });
  const run = state.evalRun?.suiteId === suite.id ? state.evalRun : state.recentRuns.find((r) => r.suiteId === suite.id);
  const results = new Map((run?.cases ?? []).map((c) => [c.caseId, c]));
  const rows = dataset.filter((c) => state.evalFilter !== "failed" || results.get(c.id)?.passed === false);
  const selected = dataset.find((c) => c.id === state.caseId) ?? rows[0];
  const result = selected && results.get(selected.id);
  const pct = run ? Math.round(run.passRate * 100) : 0;
  const redraw = (changes) => {
    Object.assign(state, changes);
    actions.redraw();
  };

  const openCaseDialog = (seed = null) => {
    const inputArea = h("textarea", {
      rows: "5",
      spellcheck: "false",
      style: "width:100%;font-family:var(--mono);font-size:12px;",
      value: JSON.stringify(seed?.input ?? { question: "" }, null, 2),
    });
    const expectedArea = h("textarea", {
      rows: "4",
      spellcheck: "false",
      style: "width:100%;font-family:var(--mono);font-size:12px;",
      value: JSON.stringify(seed?.expected ?? { status: "ok" }, null, 2),
    });
    const tagsInput = h("input", {
      type: "text",
      placeholder: "regression, smoke",
      value: Array.isArray(seed?.tags) ? seed.tags.join(", ") : "",
    });
    const errLine = h("div", { class: "err small" });
    const dialog = h(
      "dialog",
      { class: "modal" },
      h("h3", {}, seed ? `Duplicate case (${seed.id})` : "Add eval case"),
      h("label", { class: "field" }, h("span", {}, "Input (JSON)"), inputArea),
      h("label", { class: "field" }, h("span", {}, "Expected (JSON)"), expectedArea),
      h("label", { class: "field" }, h("span", {}, "Tags (comma-separated)"), tagsInput),
      errLine,
      h(
        "div",
        { class: "row", style: "justify-content:flex-end;margin-top:10px;gap:8px" },
        button("Cancel", () => { dialog.close(); dialog.remove(); }),
        button(
          "Save case",
          async () => {
            let input;
            let expected;
            try {
              input = JSON.parse(inputArea.value);
            } catch (err) {
              errLine.textContent = `Invalid Input JSON: ${err.message}`;
              return;
            }
            try {
              expected = JSON.parse(expectedArea.value);
            } catch (err) {
              errLine.textContent = `Invalid Expected JSON: ${err.message}`;
              return;
            }
            const tags = tagsInput.value.split(",").map((t) => t.trim()).filter(Boolean);
            const id = `case-${String(dataset.length + 1).padStart(3, "0")}-${Date.now().toString(36).slice(-3)}`;
            const entry = tags.length ? { id, input, expected, tags } : { id, input, expected };
            const content = `${file.content.replace(/\n*$/, "\n")}${JSON.stringify(entry)}\n`;
            await api("/api/file", { path: suite.dataset, content }, "PUT");
            state.caseId = id;
            dialog.close();
            dialog.remove();
            await actions.refresh();
          },
          "primary"
        )
      )
    );
    document.body.append(dialog);
    dialog.showModal();
  };

  return [
    head(
      suite.name,
      project.evals.length > 1 ? h("select", { onchange: (e) => redraw({ suiteId: e.target.value, caseId: null }) }, project.evals.map((e) => h("option", { value: e.id, selected: e.id === suite.id }, e.id))) : null,
      button([icon("plus", 13), "Add case"], () => openCaseDialog()),
      selected ? button([icon("copy", 13), "Duplicate"], () => openCaseDialog(selected)) : null,
      button("Edit suite", () => actions.openFile(suite.filePath)),
      button("Edit dataset", () => actions.openFile(suite.dataset)),
      button([icon("play", 12), "Run evals"], () => actions.runEval(suite.id), "primary")
    ),
    h(
      "div",
      { class: "page-body" },
      h("div", { class: "dim small" }, "Each case runs the agent code and checks the assertions on what it returned."),
      h("div", { class: "tiles" }, tile("Cases", dataset.length), tile("Passed", run ? run.passed : "—", "ok"), tile("Failed", run ? run.failed : "—", run?.failed ? "err" : ""), tile("Pass rate", run ? `${pct}%` : "—"), tile("Threshold", `${Math.round((suite.passThreshold ?? 0.95) * 100)}%`)),
      run ? h("div", { class: "bar" }, h("i", { style: `width:${pct}%;background:var(--${run.status === "passed" ? "ok" : "err"})` })) : null,
      h("div", { class: "row" }, h("b", {}, "Assertions:"), suite.assertions.map((a) => h("span", { class: "badge" }, `${a.id} (${a.type})`))),
      h("div", { class: "segmented", style: "align-self:flex-start" }, ["all", "failed"].map((f) => h("button", { class: state.evalFilter === f ? "on" : "", onclick: () => redraw({ evalFilter: f }) }, f === "all" ? "All cases" : "Failed only"))),
      selected
        ? h("div", { class: "detail" }, [["Input", selected.input], ["Expected", selected.expected], ["Output", result ? (result.passed ? result.output : { failure: result.failureReason, node: result.failedNode, output: result.output }) : null]].map(([label, value]) => h("div", { class: "json" }, h("div", { class: "dim small" }, label), value == null ? "Run the suite to see it" : jsonTree(value))))
        : null,
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, ["Result", "Case", "Failed at", "Tags"].map((c) => h("th", {}, c)))),
        h("tbody", {}, rows.map((c) => {
          const r = results.get(c.id);
          return h("tr", { class: c.id === selected?.id ? "on" : "", onclick: () => redraw({ caseId: c.id }) }, h("td", {}, h("span", { class: r ? (r.passed ? "ok" : "err") : "dim" }, r ? (r.passed ? "✓ passed" : "✗ failed") : "not run")), h("td", {}, c.id), h("td", {}, r?.failedNode ?? "—"), h("td", { class: "dim" }, (c.tags ?? []).join(", ")));
        }))
      ),
      state.recentRuns.length ? h("h3", {}, "History") : null,
      state.recentRuns.length ? h("table", {}, h("tbody", {}, state.recentRuns.filter((r) => r.suiteId === suite.id).slice(0, 8).map((r) => h("tr", { onclick: () => redraw({ evalRun: r }) }, h("td", {}, new Date(r.timestamp).toLocaleString()), h("td", { class: r.failed ? "err" : "ok" }, `${r.passed}/${r.total} passed`))))) : null
    ),
  ];
}

export function guardPage(ctx) {
  const { project, policy, state, actions } = ctx;
  const rules = project.policies.flatMap((p) => p.rules.map((r) => ({ ...r, file: p.filePath })));
  const found = (id) => policy.diagnostics.filter((d) => d.ruleId === id);
  const scan = state.securityScan ?? null;
  const runScan = async () => {
    try {
      state.securityScan = await api("/api/security/scan", {});
      toast(`Security scan: ${state.securityScan.passed ? "PASSED" : "FAILED"} (${state.securityScan.findings.length} findings)`);
      actions.redraw();
    } catch (err) {
      toast(err.message, "err");
    }
  };
  const runValidate = async () => {
    try {
      state.validation = await api("/api/validate/run", {});
      toast(`Validation: ${state.validation.passed ? "PASSED" : "FAILED"}`, state.validation.passed ? undefined : "err");
      actions.redraw();
    } catch (err) {
      toast(err.message, "err");
    }
  };
  const val = state.validation ?? null;
  const statusClass = { passed: "ok", failed: "err", skipped: "warn", not_available: "dim" };
  const statusMark = { passed: "✓", failed: "✗", skipped: "⚠", not_available: "…" };
  return [
    head(
      "Guardrails & Security",
      button([icon("check", 13), "Validate all"], runValidate, "primary"),
      button([icon("shield", 13), "Check policies"], () => actions.runPolicy()),
      button([icon("alert", 13), "Run AI security scan"], runScan)
    ),
    h(
      "div",
      { class: "page-body" },
      val
        ? [
            h("h3", {}, `Validation: ${val.passed ? "PASSED" : "FAILED"}`),
            h("div", { class: "tiles" }, tile("Passed", val.summary.passed, "ok"), tile("Failed", val.summary.failed, val.summary.failed ? "err" : "ok"), tile("Skipped", val.summary.skipped, val.summary.skipped ? "warn" : "ok"), tile("Planned", val.summary.not_available)),
            ["governance", "security", "quality", "operations"].map((g) => [
              h("div", { class: "dim small", style: "text-transform:capitalize;margin-top:8px" }, g),
              val.checks.filter((c) => c.group === g).map((c) =>
                h("div", { class: "list-row", style: "cursor:default" }, h("span", { class: statusClass[c.status] }, `${statusMark[c.status]} ${c.title}`), h("span", { class: "dim small" }, c.detail))
              ),
            ]),
          ]
        : h("div", { class: "dim small" }, "Validate all runs every check of the project: governance, security, quality and operations. Planned checks are listed but not counted."),
      approvalsSection(),
      scan
        ? [
            h("h3", {}, `AI Security Gate: ${scan.passed ? "PASSED" : "FAILED"}`),
            h(
              "div",
              { class: "tiles" },
              tile("Files scanned", scan.scannedFiles),
              tile("Critical", scan.summaryBySeverity.critical, scan.summaryBySeverity.critical ? "err" : "ok"),
              tile("High", scan.summaryBySeverity.high, scan.summaryBySeverity.high ? "err" : "ok"),
              tile("Medium", scan.summaryBySeverity.medium, scan.summaryBySeverity.medium ? "warn" : "ok"),
              tile("Tech debt", `${scan.techDebtMinutes}m`)
            ),
            scan.findings.length
              ? scan.findings.map((f) =>
                  h(
                    "button",
                    { class: "list-row", onclick: () => actions.openFile(f.file.split("#")[0], f.line) },
                    h("span", { class: f.severity === "critical" || f.severity === "high" ? "err" : "warn" }, `[${f.owasp}] ${f.ruleId}: ${f.message}`),
                    h("span", { class: "dim small" }, `${f.file}:${f.line}`)
                  )
                )
              : h("div", { class: "ok small" }, "No AI security issues found across code, prompts, YAML, and notebooks."),
          ]
        : null,
      h("h3", {}, "Policies"),
      h("table", {}, h("thead", {}, h("tr", {}, ["Result", "Rule", "Type", "Severity"].map((c) => h("th", {}, c)))), h("tbody", {}, rules.map((r) => h("tr", { onclick: () => actions.openFile(r.file) }, h("td", { class: found(r.id).length ? "err" : "ok" }, found(r.id).length ? `✗ ${found(r.id).length}` : "✓ ok"), h("td", {}, r.id), h("td", { class: "dim" }, r.type), h("td", { class: "dim" }, r.severity))))),
      policy.diagnostics.length ? h("h3", {}, "Findings") : null,
      policy.diagnostics.map((d) => h("button", { class: "list-row", onclick: () => actions.openFile(d.file, d.line) }, h("span", { class: "err" }, d.message), h("span", { class: "dim small" }, `${d.file}:${d.line}`))),
      h("h3", {}, "Data contracts"),
      h("div", { class: "tiles" }, project.contracts.map((c) => h("button", { class: "tile pick", onclick: () => actions.openFile(c.filePath) }, h("b", {}, c.name), h("span", { class: "dim small" }, `v${c.version} · ${(c.piiFields ?? []).length} PII fields`))))
    ),
  ];
}

export function shipPage(ctx) {
  const { project, state, actions } = ctx;
  const res = state.deploy;
  return [
    head("Ship"),
    h(
      "div",
      { class: "page-body" },
      project.deployTargets.length ? null : h("p", { class: "dim" }, "No deploy target in deploy/."),
      project.deployTargets.map((t) =>
        h(
          "div",
          { class: "tile" },
          h("div", { class: "row" }, h("b", { style: "font-size:15px;margin-right:auto" }, t.name), tool("doc", "Edit target", () => actions.openFile(t.filePath)), button("Force pack", () => actions.forcePack()), button([icon("rocket", 13), "Pack release"], () => actions.pack(), "primary")),
          h("span", { class: "dim small" }, `${t.environment} · ${t.strategy} · namespace ${t.namespace ?? "—"}`),
          res?.targetId === t.id ? [h("b", { class: res.status === "packaged" ? "ok" : "err", style: "font-size:14px" }, res.status === "packaged" ? "Packaged" : "Blocked by gates"), res.gates.map((g) => h("div", { class: "small" }, h("span", { class: g.passed ? (g.simulated ? "warn" : "ok") : "err" }, g.passed ? (g.simulated ? "⚠ " : "✓ ") : "✗ "), `${g.name}: ${g.detail}`)), res.files.length ? h("div", { class: "small dim selectable" }, `${res.bundleDir}: ${res.files.join(", ")}`) : null] : null
        )
      )
    ),
  ];
}

export async function boardPage(ctx) {
  const { actions } = ctx;
  const [board, squadsRes, assistantsRes, runsRes] = await Promise.all([
    api("/api/board").catch(() => ({ columns: ["backlog", "ready", "in_progress", "review", "blocked", "done"], tasks: [] })),
    api("/api/squads").catch(() => ({ squads: [] })),
    api("/api/assistants").catch(() => ({ assistants: [] })),
    api("/api/autopilot/runs").catch(() => ({ runs: [] })),
  ]);

  const columns = board.columns ?? ["backlog", "ready", "in_progress", "review", "blocked", "done"];
  const tasks = board.tasks ?? [];
  const squads = squadsRes.squads ?? [];
  const assistants = assistantsRes.assistants ?? [];
  const runs = runsRes.runs ?? [];

  const newTask = async () => {
    const title = await ask("New Kanban task", "Task title (stored in .aide/board.yaml)");
    if (!title?.trim()) return;
    await api("/api/board/tasks", { title: title.trim(), column: "ready", actor: "human" });
    toast("Task added to .aide/board.yaml");
    actions.redraw();
  };

  const startAuto = async () => {
    const requirement = await ask("Start Autopilot", "Describe the feature or task requirement");
    if (!requirement?.trim()) return;
    const run = await api("/api/autopilot/start", { requirement: requirement.trim() });
    toast(`Autopilot ${run.runId} planned (${run.targetBranch})`);
    actions.redraw();
  };

  const moveCard = async (task, nextCol) => {
    await api("/api/board/move", { taskId: task.id, column: nextCol, actor: "human" });
    actions.redraw();
  };

  const claimCard = async (task) => {
    const agent = assistants[0]?.id ?? "aide-assistant";
    try {
      await api("/api/board/claim", { taskId: task.id, actor: agent });
      toast(`Claimed ${task.id} for @${agent}`);
      actions.redraw();
    } catch (err) {
      toast(err.message, "err");
    }
  };

  const nextColOf = (col) => {
    const idx = columns.indexOf(col);
    return idx >= 0 && idx < columns.length - 1 ? columns[idx + 1] : null;
  };

  return [
    head(
      "Agent Board & Squads",
      button("+ New Task", newTask, "primary"),
      button("Start Autopilot", startAuto),
      button("Refresh", () => actions.redraw())
    ),
    h(
      "div",
      { class: "page-body" },
      h(
        "div",
        { class: "tiles" },
        tile("Board Tasks", tasks.length),
        tile("Squads", squads.length),
        tile("Custom Assistants", assistants.length),
        tile("Autopilot Runs", runs.length)
      ),
      h("h3", {}, "Git-First Kanban Board (.aide/board.yaml)"),
      h(
        "div",
        { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;align-items:start;" },
        columns.map((col) => {
          const colTasks = tasks.filter((t) => t.column === col);
          return h(
            "div",
            { class: "tile", style: "display:flex;flex-direction:column;gap:8px;min-height:140px;" },
            h("div", { class: "row" }, h("b", { style: "text-transform:uppercase;font-size:11px;letter-spacing:.05em;" }, col.replace("_", " ")), h("span", { class: "spacer" }), h("span", { class: "dim small" }, String(colTasks.length))),
            colTasks.length === 0
              ? h("div", { class: "dim small" }, "Empty")
              : colTasks.map((t) => {
                  const next = nextColOf(t.column);
                  return h(
                    "div",
                    { style: "padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--bg);display:flex;flex-direction:column;gap:4px;" },
                    h("div", { class: "row small" }, h("b", {}, t.id), h("span", { class: "spacer" }), h("span", { class: "dim" }, t.priority ?? "medium")),
                    h("div", { class: "small" }, t.title),
                    t.assignee ? h("div", { class: "dim small" }, `@${t.assignee}`) : null,
                    t.dependsOn?.length ? h("div", { class: "dim small" }, `deps: ${t.dependsOn.join(", ")}`) : null,
                    h(
                      "div",
                      { class: "row small", style: "margin-top:4px;gap:4px;" },
                      t.column === "ready" ? button("Claim", () => claimCard(t)) : null,
                      next ? button(`→ ${next.replace("_", " ")}`, () => moveCard(t, next)) : null
                    )
                  );
                })
          );
        })
      ),
      h("h3", {}, "Agent Squads & Custom Assistants"),
      h(
        "div",
        { class: "tiles" },
        ...squads.map((s) =>
          h(
            "div",
            { class: "tile" },
            h("b", {}, `${s.name} (${s.id})`),
            h("div", { class: "dim small" }, s.description ?? ""),
            h("div", { class: "small" }, s.members.map((m) => `@${m.assistantId} (${m.role})`).join(" → "))
          )
        ),
        ...assistants.map((a) =>
          h(
            "div",
            { class: "tile" },
            h("b", {}, `@${a.id} · ${a.name}`),
            h("div", { class: "dim small" }, a.description ?? a.role ?? ""),
            h("div", { class: "small dim" }, `tools: ${(a.allowedTools ?? ["*"]).join(", ")}`)
          )
        )
      ),
      runs.length
        ? [
            h("h3", {}, "Autopilot Runs (.aide/autopilot/)"),
            h(
              "div",
              { class: "tiles" },
              runs.map((r) =>
                h(
                  "div",
                  { class: "tile" },
                  h("b", {}, `${r.runId} · ${r.status}`),
                  h("div", { class: "small" }, r.requirement),
                  h("div", { class: "dim small" }, `branch: ${r.targetBranch} · spec: ${r.specPath}`),
                  h(
                    "div",
                    { class: "row small", style: "gap:6px;margin-top:6px;" },
                    button("Pause", async () => { await api(`/api/autopilot/${encodeURIComponent(r.runId)}/pause`, {}); actions.redraw(); }),
                    button("Take Over", async () => { await api(`/api/autopilot/${encodeURIComponent(r.runId)}/takeover`, {}); actions.redraw(); }),
                    button("Hand Back", async () => { await api(`/api/autopilot/${encodeURIComponent(r.runId)}/handback`, {}); actions.redraw(); })
                  )
                )
              )
            ),
          ]
        : null
    ),
  ];
}

export async function aiStudioPage(ctx) {
  const { actions } = ctx;
  const [sbRes, pluginsRes, modelsRes] = await Promise.all([
    api("/api/storyboard/list").catch(() => ({ storyboards: [] })),
    api("/api/storyboard/plugins").catch(() => ({ plugins: [] })),
    api("/api/models").catch(() => ({ models: [] })),
  ]);

  const storyboards = sbRes.storyboards ?? [];
  const plugins = pluginsRes.plugins ?? [];
  const models = modelsRes.models ?? [];

  async function onNewStoryboard() {
    const title = await ask("New Video Storyboard", "Storyboard title (e.g. Product Launch Trailer)");
    if (!title || !title.trim()) return;
    const id = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `sb-${Date.now()}`;
    const logline = (await ask("Logline / Script Concept", "Short concept or hook for this video")) || "";
    await api("/api/storyboard/create", {
      id,
      title: title.trim(),
      logline,
      videoModel: "wan-2.2",
      imageModel: "flux-local",
      audioModel: "voxcpm2",
    });
    toast(`Storyboard "${title.trim()}" created in media/storyboards/${id}.yaml`);
    actions.redraw();
  }

  async function onAddScene(sb) {
    const title = await ask(`Add Scene to ${sb.title}`, "Scene title (e.g. Hero Reveal)");
    if (!title || !title.trim()) return;
    const visualPrompt = await ask("Visual Prompt (Wan 2.2 / Flux)", "Describe camera, lighting, subject, and motion");
    if (!visualPrompt || !visualPrompt.trim()) return;
    const narrationText = (await ask("Narration Script (VoxCPM2)", "Spoken narration for this scene (optional)")) || "";
    await api("/api/storyboard/scene", {
      storyboardId: sb.id,
      title: title.trim(),
      visualPrompt: visualPrompt.trim(),
      narrationText: narrationText.trim(),
      durationSec: 5,
    });
    toast(`Scene "${title.trim()}" added to ${sb.id}`);
    actions.redraw();
  }

  async function onExportPlan(sb) {
    const plan = await api("/api/storyboard/export", { storyboardId: sb.id });
    toast(`Exported ComfyUI + FFmpeg render plan (${plan.totalDurationSec}s) to media/renders/${sb.id}/`);
    actions.redraw();
  }

  async function onInstallPlugin(entry) {
    const endpoint =
      entry.plugin.defaultEndpoint
        ? (await ask(`Configure ${entry.plugin.name}`, `Local or remote endpoint URL`, entry.configuredEndpoint || entry.plugin.defaultEndpoint)) ||
          entry.plugin.defaultEndpoint
        : undefined;
    const res = await api("/api/storyboard/plugins/install", { pluginId: entry.plugin.id, endpoint });
    toast(`Installed ${res.plugin.name} — setup script ready at ${res.setupScriptPath}`);
    actions.redraw();
  }

  return [
    h(
      "section",
      { class: "market media-workspace" },
      h(
        "div",
        { class: "row", style: "justify-content:space-between;align-items:center;margin-bottom:12px;" },
        h(
          "div",
          {},
          h("h2", { style: "margin:0;" }, "AI Studio — Video Storyboard & Media Production"),
          h("div", { class: "dim small" }, "Build AI video storyboards, connect local models (Ollama, Wan 2.2, Flux, VoxCPM2), and install ComfyUI/FFmpeg plugins — Git-first.")
        ),
        h(
          "div",
          { class: "row", style: "gap:8px;" },
          button("+ New Storyboard", onNewStoryboard, "primary"),
          button("Refresh Status", () => actions.redraw())
        )
      ),

      h("h3", {}, `Connected Project Models (${models.length})`),
      h(
        "div",
        { class: "tiles", style: "margin-bottom:18px;" },
        models.length
          ? models.map((m) =>
              h(
                "div",
                { class: "tile" },
                h("b", {}, `${m.id} (${m.provider})`),
                h("div", { class: "small" }, m.model),
                h("div", { class: "dim small" }, m.endpoint || "default")
              )
            )
          : h("div", { class: "dim small" }, "No models in aide.yaml yet — open the Models panel on the right to connect Ollama or remote endpoints.")
      ),

      h("h3", {}, `Storyboards & Timelines (${storyboards.length})`),
      storyboards.length === 0
        ? h("div", { class: "tile dim small", style: "margin-bottom:18px;" }, 'No storyboards yet. Click "+ New Storyboard" to start producing an AI video.')
        : h(
            "div",
            { style: "display:flex;flex-direction:column;gap:14px;margin-bottom:20px;" },
            storyboards.map((sb) => {
              const totalSec = (sb.scenes ?? []).reduce((a, s) => a + (s.durationSec || 0), 0);
              return h(
                "div",
                { class: "tile", style: "padding:14px;" },
                h(
                  "div",
                  { class: "row", style: "justify-content:space-between;align-items:center;margin-bottom:8px;" },
                  h(
                    "div",
                    {},
                    h("b", { style: "font-size:15px;" }, `${sb.title} (${sb.id})`),
                    h(
                      "div",
                      { class: "dim small" },
                      `${sb.aspectRatio} · ${sb.resolution} @ ${sb.fps}fps · ${sb.scenes.length} scene(s) · ${totalSec}s · Video: ${sb.models?.videoModel} · Audio: ${sb.models?.audioModel}`
                    )
                  ),
                  h(
                    "div",
                    { class: "row", style: "gap:6px;" },
                    button("+ Add Scene", () => onAddScene(sb)),
                    button("Export ComfyUI + FFmpeg", () => onExportPlan(sb), "primary")
                  )
                ),
                h(
                  "div",
                  { class: "tiles" },
                  (sb.scenes ?? []).map((sc) =>
                    h(
                      "div",
                      { class: "tile", style: "background:var(--bg-2,rgba(255,255,255,0.03));" },
                      h("b", {}, `#${sc.order} ${sc.title} (${sc.durationSec}s)`),
                      h("div", { class: "dim small" }, `${sc.shotType} · ${sc.cameraMotion} · ${sc.videoModel || sb.models?.videoModel} · ${sc.audioModel || sb.models?.audioModel}`),
                      h("div", { class: "small", style: "margin-top:6px;" }, `Visual: ${sc.visualPrompt}`),
                      sc.narrationText ? h("div", { class: "dim small", style: "margin-top:4px;" }, `Narration: "${sc.narrationText}"`) : null
                    )
                  )
                )
              );
            })
          ),

      h("h3", {}, "Media plugins"),
      h(
        "div",
        { class: "tiles media-plugins" },
        plugins.map((entry) => {
          const badge = entry.endpointOnline
            ? "ONLINE"
            : entry.detectedOnSystem
            ? "DETECTED"
            : entry.installedInProject
            ? "INSTALLED"
            : "Available";
          return h(
            "div",
            { class: "tile" },
            h(
              "div",
              { class: "row", style: "justify-content:space-between;align-items:center;" },
              h("b", {}, entry.plugin.name),
              h("span", { class: "small dim" }, badge)
            ),
            h("div", { class: "small dim", style: "margin:4px 0;" }, entry.plugin.description),
            h(
              "div",
              { class: "small dim" },
              `License: ${entry.plugin.license}${entry.plugin.recommendedVramGb ? ` · VRAM ~${entry.plugin.recommendedVramGb}GB` : ""}${entry.configuredEndpoint ? ` · ${entry.configuredEndpoint}` : ""}`
            ),
            h(
              "div",
              { class: "row", style: "margin-top:auto;gap:6px;" },
              button(entry.installedInProject ? "Reconfigure Plugin" : "Install Plugin", () => onInstallPlugin(entry))
            )
          );
        })
      )
    ),
  ];
}

export async function pluginsPage(ctx) {
  const { actions } = ctx;
  const [pluginsRes, hubRes, whRes, tunnelsRes, cloudToolsRes] = await Promise.all([
    api("/api/plugins").catch(() => ({ plugins: [] })),
    api("/api/hub/search").catch(() => ({ items: [], failed: true })),
    api("/api/webhooks").catch(() => ({ config: { outbound: [], inbound: [] }, deliveries: [] })),
    api("/api/tunnels").catch(() => ({ tunnels: [] })),
    api("/api/tunnels/tools").catch(() => ({ tools: [] })),
  ]);

  const installed = pluginsRes.plugins ?? [];
  const hubItems = hubRes.items ?? [];
  const outbound = whRes.config?.outbound ?? [];
  const inbound = whRes.config?.inbound ?? [];
  const tunnels = tunnelsRes.tunnels ?? [];
  const cloudTools = cloudToolsRes.tools ?? [];

  async function onAddTunnel() {
    const id = await ask("Add Cloud Database Tunnel", "Tunnel ID (e.g. prod-rds-postgres)");
    if (!id || !id.trim()) return;
    const tunnelType = (await ask("Tunnel Type", "ssh | aws_ssm | gcp_iap | kubectl | cloudflared", "aws_ssm")) || "ssh";
    const cloud = (await ask("Cloud Provider", "aws | gcp | azure | kubernetes | cloudflare | private-vpc", "aws")) || "aws";
    const databaseType = (await ask("Database Type", "postgres | mysql | mongodb | redis | clickhouse | http", "postgres")) || "postgres";
    const remoteHost = await ask("Remote Host / Service", "e.g. mydb.abc.us-east-1.rds.amazonaws.com");
    if (!remoteHost || !remoteHost.trim()) return;
    const remotePort = Number((await ask("Remote Port", "5432, 3306, 27017, 6379...", "5432")) || 5432);
    const localPort = Number((await ask("Local Port (127.0.0.1)", "e.g. 15432", "15432")) || 15432);
    const bastionHost = tunnelType === "ssh" ? (await ask("SSH Bastion Host", "bastion.company.com")) || undefined : undefined;
    const targetInstance =
      tunnelType === "aws_ssm" || tunnelType === "gcp_iap"
        ? (await ask("Target Bastion Instance ID", "e.g. i-0123456789abcdef0 or gce-bastion-1")) || undefined
        : undefined;
    await api("/api/tunnels/add", {
      id: id.trim(),
      name: id.trim(),
      cloud: cloud.trim(),
      tunnelType: tunnelType.trim(),
      databaseType: databaseType.trim(),
      remoteHost: remoteHost.trim(),
      remotePort,
      localPort,
      bastionHost,
      targetInstance,
    });
    toast(`Saved cloud tunnel "${id.trim()}" in .aide/tunnels.yaml`);
    actions.redraw();
  }

  async function onStartTunnel(id) {
    const res = await api("/api/tunnels/start", { tunnelId: id });
    toast(`Started tunnel "${id}" (PID ${res.pid})`);
    actions.redraw();
  }

  async function onStopTunnel(id) {
    await api("/api/tunnels/stop", { tunnelId: id });
    toast(`Stopped tunnel "${id}"`);
    actions.redraw();
  }

  async function onCreatePlugin() {
    const id = await ask("Create New AIDE Plugin", "Plugin ID (e.g. my-company-connector)");
    if (!id || !id.trim()) return;
    const template = (await ask("Plugin Template", "Template: tool | model | connector | ui", "tool")) || "tool";
    const desc = (await ask("Description", "What does this plugin do?")) || "";
    const res = await api("/api/plugins/init", { id: id.trim(), template: template.trim(), description: desc.trim() });
    toast(`Created plugin "${res.manifest.id}" in plugins/${res.manifest.id}/`);
    actions.redraw();
  }

  async function onInstallSource() {
    const source = await ask("Install Plugin from Git or Folder", "Git repo URL (https://github.com/user/plugin) or local folder path");
    if (!source || !source.trim()) return;
    const res = await api("/api/plugins/install", { source: source.trim() });
    toast(`Installed plugin "${res.manifest.id}" v${res.manifest.version}`);
    actions.redraw();
  }

  async function onUninstall(id) {
    await api("/api/plugins/uninstall", { id });
    toast(`Removed plugin "${id}"`);
    actions.redraw();
  }

  async function onInstallHub(item) {
    const res = await api("/api/hub/install", { itemId: item.id });
    toast(`Installed ${item.id} (${res.writtenFiles.length} file(s) added)`);
    actions.redraw();
  }

  async function onAddOutboundWebhook() {
    const id = await ask("Add Outbound Webhook", "Webhook ID (e.g. slack-alerts)");
    if (!id || !id.trim()) return;
    const url = await ask("Target URL", "https://... or http://127.0.0.1:...");
    if (!url || !url.trim()) return;
    const events = (await ask("Events (comma-separated)", "eval.failed,deploy.promoted,*", "eval.failed")) || "*";
    const secret = (await ask("HMAC-SHA256 Secret (optional, stored in SecretStore)", "Leave blank for unsigned")) || undefined;
    await api("/api/webhooks/outbound", {
      id: id.trim(),
      url: url.trim(),
      events: events.split(",").map((s) => s.trim()).filter(Boolean),
      secret,
    });
    toast(`Registered outbound webhook "${id.trim()}"`);
    actions.redraw();
  }

  async function onAddInboundWebhook() {
    const id = await ask("Add Inbound Webhook", "Webhook ID (creates POST /api/webhooks/in/<id>)");
    if (!id || !id.trim()) return;
    const targetFlowId = (await ask("Target Flow ID (optional)", "Flow ID from flows/*.yaml to trigger")) || undefined;
    const secret = (await ask("HMAC-SHA256 Secret (optional)", "Stored in SecretStore")) || undefined;
    await api("/api/webhooks/inbound", { id: id.trim(), targetFlowId, secret });
    toast(`Registered inbound webhook POST /api/webhooks/in/${id.trim()}`);
    actions.redraw();
  }

  const kinds = {
    squad: ["Squad", "build", "violet"],
    mcp_connector: ["MCP connector", "database", "blue"],
    prompt_recipe: ["Prompt recipe", "shield", "mint"],
    template: ["Template", "plugins", "gold"],
  };
  const categoryName = key => kinds[key]?.[0] ?? key.replaceAll("_", " ");
  const grid = h("div", { class: "market-grid" });
  const count = h("span", { class: "market-count", role: "status" });
  const query = h("input", { type: "search", placeholder: "Search by name, author or tag", "aria-label": "Search Marketplace", oninput: filter });
  const category = h("select", { "aria-label": "Category", onchange: filter },
    h("option", {value: ""}, "All categories"),
    [...new Set(hubItems.map(item => item.category))].sort().map(key => h("option", {value: key}, categoryName(key))));
  function filter() {
    const term = query.value.toLowerCase().trim();
    const items = hubItems.filter(item => (!category.value || category.value === item.category)
      && [item.name, item.description, item.author, item.id, categoryName(item.category), ...(item.tags ?? [])]
        .join(" ").toLowerCase().includes(term));
    count.textContent = items.length + (items.length === 1 ? " result" : " results");
    grid.replaceChildren(...items.map(item => {
      const [, glyph, hue] = kinds[item.category] ?? ["", "plugins", "mint"];
      const install = button("Install", async () => {
        install.disabled = true;
        install.textContent = "Installing…";
        try {
          await onInstallHub(item);
        } catch (err) {
          toast(err.message);
          install.textContent = "Retry";
          install.disabled = false;
        }
      }, "market-install", { "aria-label": "Install " + item.name + " to project" });
      return h("article", { class: "market-item" },
        h("div", {class:"market-brand"},
          h("span", {class:"market-glyph " + hue}, icon(glyph, 21)),
          h("div", {}, h("small", {}, categoryName(item.category), " · v" + item.version), h("h3", {}, item.name))),
        h("p", {}, item.description),
        h("div", {class:"market-tags"}, (item.tags ?? []).map(tag => h("span", {}, tag))),
        h("footer", {}, h("span", {}, item.author, " · ", item.license), install));
    }));
    if (!items.length) grid.append(h("div", {class:"market-empty"},
      hubRes.failed ? "Catalog unavailable. Select Refresh to retry." : "No matching entries.",
      hubItems.length ? button("Clear filters", () => {query.value = category.value = ""; filter(); query.focus();}) : null));
  }
  filter();
  const catalog = h("div", {},
    h("div", {class:"market-filter"}, h("label", {}, icon("search",17), query), category, count), grid);
  const local = h("div", {},
      h("h3", {}, `Installed Plugins (${installed.length})`),
      installed.length === 0
        ? h("div", { class: "tile dim small", style: "margin-bottom:18px;" }, 'No custom plugins installed yet. Click "+ Create Plugin" or "Install from Git / Folder" to add one.')
        : h(
            "div",
            { class: "tiles", style: "margin-bottom:18px;" },
            installed.map((p) =>
              h(
                "div",
                { class: "tile" },
                h(
                  "div",
                  { class: "row", style: "justify-content:space-between;align-items:center;" },
                  h("b", {}, `${p.manifest.name} (${p.manifest.id})`),
                  h("span", { class: "dim small" }, `v${p.manifest.version} · ${p.scope}`)
                ),
                h("div", { class: "small dim", style: "margin:4px 0;" }, p.manifest.description),
                h("div", { class: "small dim" }, `permissions: ${(p.manifest.permissions ?? []).join(", ") || "none"} · sha256: ${p.sha256.slice(0, 10)}`),
                p.scope === "project"
                  ? h("div", { class: "row", style: "margin-top:8px;" }, button("Uninstall", () => onUninstall(p.manifest.id)))
                  : null
              )
            )
          ),

  );
  const integrations = h("div", {},
      h(
        "div",
        { class: "row", style: "justify-content:space-between;align-items:center;margin:18px 0 8px 0;" },
        h("h3", { style: "margin:0;" }, `Clouds & Database Tunnels (${tunnels.length})`),
        h("div", { class: "row", style: "gap:6px;" }, button("+ Add Cloud DB Tunnel", onAddTunnel, "primary"))
      ),
      h(
        "div",
        { class: "dim small", style: "margin-bottom:8px;" },
        `Detected local CLIs: ${cloudTools.filter((t) => t.installed).map((t) => t.binary).join(", ") || "none"} · Supported: SSH Bastion, AWS SSM, GCP IAP, Kubernetes port-forward, Cloudflare Zero Trust`
      ),
      h(
        "div",
        { class: "tiles", style: "margin-bottom:20px;" },
        tunnels.length === 0
          ? h("div", { class: "tile dim small" }, 'No cloud database tunnels configured yet. Click "+ Add Cloud DB Tunnel" to connect RDS, Cloud SQL, Kubernetes, or private VPC databases safely via localhost.')
          : tunnels.map((t) =>
              h(
                "div",
                { class: "tile" },
                h(
                  "div",
                  { class: "row", style: "justify-content:space-between;align-items:center;" },
                  h("b", {}, `${t.spec.name} (${t.spec.cloud}/${t.spec.tunnelType})`),
                  h("span", { class: "dim small" }, t.localPortOpen ? "OPEN" : t.running ? "STARTING" : "stopped")
                ),
                h("div", { class: "small", style: "margin:4px 0;" }, `Local URI: ${t.connectionUri}`),
                h("div", { class: "dim small" }, `Target: ${t.spec.remoteHost}:${t.spec.remotePort} → 127.0.0.1:${t.spec.localPort}`),
                h(
                  "div",
                  { class: "row", style: "margin-top:8px;gap:6px;" },
                  t.running
                    ? button("Stop Tunnel", () => onStopTunnel(t.spec.id))
                    : button("Start Tunnel", () => onStartTunnel(t.spec.id), "primary")
                )
              )
            )
      ),

      h(
        "div",
        { class: "row", style: "justify-content:space-between;align-items:center;margin-bottom:8px;" },
        h("h3", { style: "margin:0;" }, `Webhooks (Outbound: ${outbound.length} · Inbound: ${inbound.length})`),
        h(
          "div",
          { class: "row", style: "gap:6px;" },
          button("+ Outbound Webhook", onAddOutboundWebhook),
          button("+ Inbound Webhook", onAddInboundWebhook)
        )
      ),
      h(
        "div",
        { class: "tiles" },
        outbound.length === 0 && inbound.length === 0
          ? h("div", { class: "tile dim small" }, "No webhooks configured in hooks/webhooks.yaml yet.")
          : [
              ...outbound.map((w) =>
                h(
                  "div",
                  { class: "tile" },
                  h("b", {}, `OUT · ${w.id}`),
                  h("div", { class: "small" }, w.url),
                  h("div", { class: "dim small" }, `events: ${(w.events ?? []).join(", ")} · signed: ${w.secretKey ? "HMAC-SHA256" : "no"}`)
                )
              ),
              ...inbound.map((w) =>
                h(
                  "div",
                  { class: "tile" },
                  h("b", {}, `IN · ${w.id}`),
                  h("div", { class: "small" }, `POST /api/webhooks/in/${w.id}`),
                  h("div", { class: "dim small" }, `flow: ${w.targetFlowId || "(none)"} · signed: ${w.secretKey ? "HMAC-SHA256" : "no"}`)
                )
              ),
            ]
      )
  );
  const content = h("div", {});
  const tabs = h("div", { class: "market-tabs", role: "group", "aria-label": "Plugin views" });
  for (const [label, view] of [["Marketplace", catalog], [`Installed (${installed.length})`, local], ["Tunnels & webhooks", integrations]]) {
    const tab = button(label, () => {
      for (const child of tabs.children) child.setAttribute("aria-pressed", String(child === tab));
      content.replaceChildren(view);
    });
    tabs.append(tab);
  }
  tabs.firstChild.click();
  return [h("section", {class:"market"},
    h("header", {}, h("h2", {}, "Plugins"),
      button("Refresh", () => actions.redraw()), button("Install from Git / Folder", onInstallSource),
      button("+ Create Plugin", onCreatePlugin, "primary")), tabs, content)];
}

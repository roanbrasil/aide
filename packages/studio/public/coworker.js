// Pure-DOM Autonomous FDE Coworker & Universal Enterprise Connector Hub workspace (#33 / #34).
import { h, button, api, toast } from "./ui.js";

function badge(text, cls = "") {
  return h("span", { class: `badge ${cls}`.trim() }, text);
}

function statusClass(status) {
  if (status === "passed" || status === "ready") return "ok";
  if (status === "blocked_by_network" || status === "needs_attention" || status === "blocked") return "err";
  if (status === "approval_required" || status === "missing_env" || status === "needs_review") return "warn";
  return "";
}

export async function coworkerPage() {
  const goalInput = h("input", {
    type: "text",
    value: "Verify release readiness and diagnose failing checks",
    placeholder: "Goal for FDE Coworker audit...",
    style: "flex:1;min-width:260px;",
  });
  const reportHost = h("div", { class: "stack", style: "gap:10px;" }, h("div", { class: "dim small" }, "Click Run Coworker Audit to execute real validation, policy, eval trace, and ops checks."));
  const hubHost = h("div", { class: "stack", style: "gap:8px;" }, h("div", { class: "dim small" }, "Loading connector hub..."));
  const kalmarHost = h("div", { class: "stack", style: "gap:8px;" }, h("div", { class: "dim small" }, "Loading Kalmar runs..."));
  const kalmarDiffHost = h("div", { class: "stack", style: "gap:8px;" });
  const nbHost = h("div", { class: "row", style: "gap:8px;" });

  const renderReport = (report) => {
    const cards = report.steps.map((s) =>
      h(
        "div",
        { class: "card", style: "padding:12px;border:1px solid var(--border);border-radius:8px;" },
        h(
          "div",
          { class: "row", style: "justify-content:space-between;align-items:center;" },
          h("strong", {}, `${s.role} — ${s.title}`),
          badge(s.status, statusClass(s.status))
        ),
        s.findings?.length
          ? h("ul", { class: "small", style: "margin:8px 0 0 18px;" }, s.findings.map((f) => h("li", {}, f)))
          : null,
        s.recommendedActions?.length
          ? h("div", { class: "small dim", style: "margin-top:6px;" }, `Next: ${s.recommendedActions.join(" ")}`)
          : null
      )
    );
    reportHost.replaceChildren(
      h(
        "div",
        { class: "row", style: "gap:10px;align-items:center;" },
        h("span", { class: "small dim" }, `Run ${report.runId}`),
        badge(report.readiness.toUpperCase(), statusClass(report.readiness)),
        report.pendingApprovals?.length
          ? badge(`${report.pendingApprovals.length} approval(s) required`, "warn")
          : null
      ),
      ...cards
    );
  };

  const runAudit = async () => {
    try {
      const report = await api("/api/coworker/run", { goal: goalInput.value.trim() || "Verify release readiness" });
      renderReport(report);
      toast(`Coworker audit finished: ${report.readiness}`);
    } catch (err) {
      toast(err.message, "err");
    }
  };

  const loadHub = async () => {
    try {
      const hub = await api("/api/integrations/hub");
      hubHost.replaceChildren(
        h("div", { class: "small dim" }, `Network mode: ${hub.networkMode} · Catalog: ${hub.totalCatalog} enterprise connectors`),
        h(
          "div",
          { style: "display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px;" },
          hub.rows.map((r) =>
            h(
              "div",
              { class: "card", style: "padding:10px;border:1px solid var(--border);border-radius:8px;" },
              h(
                "div",
                { class: "row", style: "justify-content:space-between;align-items:center;" },
                h("strong", { class: "small" }, r.name),
                badge(r.status, statusClass(r.status))
              ),
              h("div", { class: "small dim", style: "margin-top:4px;" }, `${r.category} · ${r.airGapSafe ? "air-gap safe" : "remote"}`),
              r.missingEnv?.length
                ? h("div", { class: "small err", style: "margin-top:4px;" }, `Missing: ${r.missingEnv.join(", ")}`)
                : null
            )
          )
        )
      );
    } catch (err) {
      hubHost.replaceChildren(h("div", { class: "err small" }, err.message));
    }
  };

  const loadRuntimes = async () => {
    try {
      const rt = await api("/api/notebook/runtimes");
      nbHost.replaceChildren(
        h("span", { class: "small dim" }, "Notebook runtimes:"),
        badge(`Python: ${rt.python ? "ready" : "missing"}`, rt.python ? "ok" : "err"),
        badge(`evcxr (Rust): ${rt.evcxr ? "ready" : "not installed"}`, rt.evcxr ? "ok" : ""),
        badge(`Jupyter: ${rt.jupyter ? "ready" : "not installed"}`, rt.jupyter ? "ok" : "")
      );
    } catch {
      nbHost.replaceChildren();
    }
  };

  const renderKalmarDiff = (diff) => {
    const metricRows = (diff.metrics ?? []).map((m) => {
      const deltaText =
        m.delta === null
          ? "—"
          : `${m.delta > 0 ? "+" : ""}${m.delta}${m.pct !== null ? ` (${m.pct > 0 ? "+" : ""}${m.pct}%)` : ""}`;
      const cls = m.delta === null || m.delta === 0 ? "" : m.delta > 0 ? "ok" : "warn";
      return h(
        "tr",
        {},
        h("td", { class: "small", style: "padding:4px 8px;" }, m.key),
        h("td", { class: "small", style: "padding:4px 8px;" }, m.base === null ? "—" : String(m.base)),
        h("td", { class: "small", style: "padding:4px 8px;" }, m.candidate === null ? "—" : String(m.candidate)),
        h("td", { class: "small", style: "padding:4px 8px;" }, cls ? badge(deltaText, cls) : deltaText)
      );
    });
    const changedParams = (diff.params ?? []).filter((p) => p.changed);
    const changedTags = (diff.tags ?? []).filter((t) => t.changed);
    kalmarDiffHost.replaceChildren(
      h(
        "div",
        { class: "card", style: "padding:10px;border:1px solid var(--border);border-radius:8px;overflow:auto;" },
        h(
          "div",
          { class: "row", style: "gap:8px;align-items:center;margin-bottom:6px;flex-wrap:wrap;" },
          h("strong", { class: "small" }, `Delta: ${diff.baseId} → ${diff.candidateId}`),
          diff.baseExperiment !== diff.candidateExperiment
            ? badge(`${diff.baseExperiment} → ${diff.candidateExperiment}`, "warn")
            : badge(diff.baseExperiment)
        ),
        metricRows.length
          ? h(
              "table",
              { style: "width:100%;border-collapse:collapse;text-align:left;" },
              h(
                "thead",
                {},
                h(
                  "tr",
                  { style: "border-bottom:1px solid var(--border);" },
                  h("th", { class: "small dim", style: "padding:4px 8px;" }, "Metric"),
                  h("th", { class: "small dim", style: "padding:4px 8px;" }, diff.baseId),
                  h("th", { class: "small dim", style: "padding:4px 8px;" }, diff.candidateId),
                  h("th", { class: "small dim", style: "padding:4px 8px;" }, "Delta")
                )
              ),
              h("tbody", {}, ...metricRows)
            )
          : h("div", { class: "small dim" }, "No shared or reported metrics between these runs."),
        changedParams.length
          ? h(
              "div",
              { class: "small", style: "margin-top:8px;" },
              h("strong", {}, "Changed params: "),
              changedParams.map((p) => `${p.key}: ${p.base ?? "—"} → ${p.candidate ?? "—"}`).join(" · ")
            )
          : null,
        changedTags.length
          ? h(
              "div",
              { class: "small dim", style: "margin-top:4px;" },
              h("strong", {}, "Changed tags: "),
              changedTags.map((t) => `${t.key}: ${t.base ?? "—"} → ${t.candidate ?? "—"}`).join(" · ")
            )
          : null
      )
    );
  };

  const loadKalmar = async () => {
    try {
      const data = await api("/api/kalmar/runs");
      const runs = data.runs ?? [];
      kalmarDiffHost.replaceChildren();
      if (!runs.length) {
        kalmarHost.replaceChildren(
          h("div", { class: "dim small" }, "No runs found in .kalmar/runs.jsonl yet."),
        );
        return;
      }
      const entries = Object.entries(data.summary ?? {});
      const controls = [];
      if (runs.length >= 2) {
        const baseSel = h("select", { style: "max-width:220px;" });
        const candSel = h("select", { style: "max-width:220px;" });
        for (const r of runs) {
          const label = `${r.id} (${r.experiment})`;
          baseSel.append(new Option(label, r.id));
          candSel.append(new Option(label, r.id));
        }
        baseSel.value = runs[runs.length - 2].id;
        candSel.value = runs[runs.length - 1].id;
        const compare = async () => {
          try {
            const diff = await api(
              `/api/kalmar/diff?base=${encodeURIComponent(baseSel.value)}&candidate=${encodeURIComponent(candSel.value)}`
            );
            renderKalmarDiff(diff);
          } catch (err) {
            kalmarDiffHost.replaceChildren(h("div", { class: "err small" }, err.message));
          }
        };
        controls.push(
          h(
            "div",
            { class: "row", style: "gap:8px;align-items:center;flex-wrap:wrap;" },
            h("span", { class: "small dim" }, "Compare:"),
            baseSel,
            h("span", { class: "small dim" }, "→"),
            candSel,
            button("Compare Runs", compare)
          )
        );
        void compare();
      }
      kalmarHost.replaceChildren(
        h("div", { class: "small dim" }, `${runs.length} run(s) across ${entries.length} experiment(s)`),
        ...controls,
        kalmarDiffHost,
        h(
          "div",
          { style: "display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px;" },
          runs
            .slice(-12)
            .reverse()
            .map((r) =>
              h(
                "div",
                { class: "card", style: "padding:10px;border:1px solid var(--border);border-radius:8px;" },
                h(
                  "div",
                  { class: "row", style: "justify-content:space-between;align-items:center;" },
                  h("strong", { class: "small" }, r.experiment),
                  badge(r.id, "ok")
                ),
                h(
                  "div",
                  { class: "small dim", style: "margin-top:4px;" },
                  Object.entries(r.metrics ?? {})
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(" · ") || "no metrics"
                )
              )
            )
        )
      );
    } catch (err) {
      kalmarHost.replaceChildren(h("div", { class: "err small" }, err.message));
    }
  };

  void loadHub();
  void loadKalmar();
  void loadRuntimes();

  return [
    h(
      "div",
      { class: "pad stack", style: "gap:18px;" },
      h(
        "div",
        { class: "row", style: "justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;" },
        h("h2", { style: "margin:0;" }, "FDE Coworker & Enterprise Hub"),
        nbHost
      ),
      h(
        "section",
        { class: "stack", style: "gap:10px;" },
        h("h3", { style: "margin:0;" }, "Autonomous Coworker Readiness Audit"),
        h(
          "div",
          { class: "row", style: "gap:8px;flex-wrap:wrap;" },
          goalInput,
          button("Run Coworker Audit", runAudit, "primary")
        ),
        reportHost
      ),
      h(
        "section",
        { class: "stack", style: "gap:10px;" },
        h(
          "div",
          { class: "row", style: "justify-content:space-between;align-items:center;" },
          h("h3", { style: "margin:0;" }, "Universal Enterprise Connector Hub"),
          button("Refresh", loadHub)
        ),
        hubHost
      ),
      h(
        "section",
        { class: "stack", style: "gap:10px;" },
        h(
          "div",
          { class: "row", style: "justify-content:space-between;align-items:center;" },
          h("h3", { style: "margin:0;" }, "Kalmar Experiment Runs"),
          button("Refresh", loadKalmar)
        ),
        kalmarHost
      )
    ),
  ];
}

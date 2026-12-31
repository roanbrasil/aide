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

  const loadKalmar = async () => {
    try {
      const data = await api("/api/kalmar/runs");
      const runs = data.runs ?? [];
      if (!runs.length) {
        kalmarHost.replaceChildren(
          h("div", { class: "dim small" }, "No runs found in .kalmar/runs.jsonl yet."),
        );
        return;
      }
      const entries = Object.entries(data.summary ?? {});
      kalmarHost.replaceChildren(
        h("div", { class: "small dim" }, `${runs.length} run(s) across ${entries.length} experiment(s)`),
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

// Pure-DOM Agentic Software Factory Control Tower (real Git, worktrees, policy, evals, BPMN, sessions & activity).
import { h, button, api, toast } from "./ui.js";

function fmtTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

export async function factoryPage() {
  let tab = "fluxo";
  let data = null;
  const root = h("div", { class: "factory-shell" }, h("div", { class: "dim small" }, "Loading Agentic Software Factory..."));

  const openFactoryBpmn = async () => {
    try {
      const gen = await api("/api/bpmn/convert", { mode: "template", id: "factory-delivery" });
      await api("/api/file", { path: "processes/factory-delivery.bpmn", content: gen.xml, expected: null }, "PUT").catch(() => {});
      window.open(`/process.html`, "_blank");
      toast("Generated processes/factory-delivery.bpmn");
    } catch (err) {
      toast(err.message, "err");
    }
  };

  const renderContextCard = (ctx) => {
    const filled = Math.round((Math.min(100, ctx.usedPct) / 100) * 40);
    const segCls = ctx.zone === "Smart Zone" ? "ok" : ctx.zone === "Attention" ? "warn" : "err";
    return h(
      "div",
      { class: "factory-card" },
      h(
        "div",
        { class: "row", style: "justify-content:space-between;align-items:center;" },
        h("strong", { class: "small" }, "Janela de contexto"),
        h("span", { class: `badge ${segCls}` }, ctx.zone)
      ),
      h(
        "div",
        { class: "row", style: "gap:10px;align-items:baseline;margin-top:6px;" },
        h("span", { class: "factory-ctx-big" }, `${ctx.usedPct}%`),
        h("span", { class: "small dim" }, `${Math.round(ctx.estimatedTokens / 1000)}k / ${Math.round(ctx.budgetTokens / 1000)}k tok`)
      ),
      h(
        "div",
        { class: "factory-meter" },
        ...Array.from({ length: 40 }, (_, i) =>
          h("div", { class: `factory-meter-seg ${i < filled ? segCls : ""}`.trim() })
        )
      ),
      h(
        "div",
        { class: "row", style: "justify-content:space-between;font-size:11px;opacity:.7;" },
        h("span", {}, "0%"),
        h("span", { style: "color:#f59e0b;" }, `${ctx.limitPct}% limite`),
        h("span", {}, "100%")
      ),
      h(
        "div",
        { class: "row", style: "justify-content:space-around;margin-top:12px;padding-top:10px;border-top:1px solid var(--border);" },
        h("div", { style: "text-align:center;" }, h("strong", {}, String(ctx.sessions)), h("div", { class: "small dim" }, "sessões")),
        h("div", { style: "text-align:center;" }, h("strong", {}, String(ctx.resumed)), h("div", { class: "small dim" }, "retomadas"))
      )
    );
  };

  const renderActivityCard = (activity) =>
    h(
      "div",
      { class: "factory-card" },
      h("strong", { class: "small" }, "Atividade"),
      h(
        "div",
        { class: "factory-feed" },
        ...(activity.length
          ? activity.map((a) =>
              h(
                "div",
                { class: "factory-feed-row" },
                h("div", {}, h("strong", {}, a.title), h("div", { class: "dim" }, a.detail)),
                h("span", { class: "dim", style: "white-space:nowrap;font-family:ui-monospace,monospace;" }, fmtTime(a.timestamp))
              )
            )
          : [h("div", { class: "dim small" }, "Nenhum evento registrado ainda.")])
      )
    );

  const renderMainContent = (d) => {
    if (tab === "fila") {
      return h(
        "div",
        { class: "factory-card" },
        h("h3", { style: "margin:0 0 10px;" }, `Fila de tarefas (${d.tasks.length})`),
        h(
          "div",
          { class: "stack", style: "gap:8px;" },
          ...d.tasks.map((t) =>
            h(
              "div",
              { class: "row", style: "justify-content:space-between;padding:8px 10px;border:1px solid var(--border);border-radius:8px;" },
              h("span", {}, h("strong", { style: "margin-right:8px;" }, t.id), t.title),
              h("span", { class: `badge ${t.column === "done" ? "ok" : t.column === "in_progress" ? "warn" : ""}` }, t.column)
            )
          )
        )
      );
    }
    if (tab === "provas") {
      return h(
        "div",
        { class: "factory-card" },
        h("h3", { style: "margin:0 0 10px;" }, `Gates de prova (${d.gateSummary.approved}/${d.gateSummary.total})`),
        h(
          "div",
          { class: "stack", style: "gap:8px;" },
          ...d.gates.map((g) =>
            h(
              "div",
              { class: `factory-gate-card ${g.status === "passed" ? "passed" : "attention"}` },
              h("div", {}, h("strong", { class: "small" }, g.label), h("div", { class: "small dim" }, g.detail)),
              h("span", { class: `badge ${g.status === "passed" ? "ok" : "warn"}` }, g.score)
            )
          )
        )
      );
    }
    if (tab === "skills") {
      return h(
        "div",
        { class: "factory-card" },
        h("h3", { style: "margin:0 0 10px;" }, `Skills & BPMN do projeto`),
        h("div", { class: "small dim", style: "margin-bottom:8px;" }, `Skills em .aide/skills: ${d.skills.length}`),
        d.skills.length
          ? h("div", { class: "row", style: "gap:6px;flex-wrap:wrap;margin-bottom:12px;" }, ...d.skills.map((s) => h("span", { class: "badge ok" }, s)))
          : h("div", { class: "dim small", style: "margin-bottom:12px;" }, "Nenhuma skill em .aide/skills ainda."),
        h("div", { class: "small dim", style: "margin-bottom:6px;" }, `Diagramas BPMN: ${d.bpmnFiles.length}`),
        h("div", { class: "row", style: "gap:6px;flex-wrap:wrap;" }, ...d.bpmnFiles.map((f) => h("span", { class: "badge" }, f)))
      );
    }
    if (tab === "contexto") {
      return renderContextCard(d.context);
    }

    // Default: Fluxo 4-stage pipeline canvas
    const allPass = d.gateSummary.readyToDeliver;
    return h(
      "div",
      { class: "factory-canvas-card" },
      h(
        "div",
        { class: "factory-canvas-head" },
        h(
          "div",
          { class: "row", style: "gap:8px;align-items:center;" },
          h("span", { class: "badge ok" }, d.activeTask.id),
          h("strong", {}, d.activeTask.title)
        ),
        button("Gerar BPMN Factory", openFactoryBpmn)
      ),
      h(
        "div",
        { class: "factory-stage-labels" },
        h("span", {}, "01 ISOLAR"),
        h("span", {}, "02 CONSTRUIR"),
        h("span", {}, "03 PROVAR"),
        h("span", {}, "DECISÃO"),
        h("span", {}, "04 ENTREGAR")
      ),
      h(
        "div",
        { class: "factory-pipeline" },
        h(
          "div",
          { class: "factory-node passed" },
          h("div", { class: "factory-node-title" }, "Worktree"),
          h("div", { class: "factory-node-sub" }, `${d.headSha} · ${d.worktrees} wt`)
        ),
        h(
          "div",
          { class: `factory-node ${d.dirtyFiles > 0 ? "active" : "passed"}` },
          h("div", { class: "factory-node-title" }, "Implementar"),
          h("div", { class: "factory-node-sub" }, d.dirtyFiles > 0 ? `${d.dirtyFiles} arq. alterados` : "Worktree limpo")
        ),
        h(
          "div",
          { class: "factory-gates-col" },
          ...d.gates.map((g) =>
            h(
              "div",
              { class: `factory-gate-card ${g.status === "passed" ? "passed" : "attention"}` },
              h("div", {}, h("div", { class: "factory-node-title" }, g.label), h("div", { class: "small dim" }, g.detail)),
              h("span", { class: `badge ${g.status === "passed" ? "ok" : "warn"}` }, g.score)
            )
          )
        ),
        h(
          "div",
          { class: "factory-diamond-wrap" },
          h(
            "div",
            { class: `factory-diamond ${allPass ? "" : "warn"}`.trim() },
            h(
              "div",
              { class: "factory-diamond-inner" },
              h("div", { class: "factory-diamond-num" }, `${d.gateSummary.approved}/${d.gateSummary.total}`),
              h("div", { class: "factory-diamond-lbl" }, "A FAVOR")
            )
          )
        ),
        h(
          "div",
          { class: `factory-node ${allPass ? "active" : ""}`.trim() },
          h("div", { class: "factory-node-title" }, "Entrega / PR"),
          h("div", { class: "factory-node-sub" }, allPass ? "Pronto p/ PR" : "Aguardando gates")
        )
      ),
      h(
        "div",
        { class: "factory-legend" },
        h("span", {}, "● Concluído"),
        h("span", {}, "◉ Em curso"),
        h("span", {}, "○ Pendente"),
        h("span", {}, "▲ Atenção")
      )
    );
  };

  const render = () => {
    if (!data) return;
    const d = data;
    const tabDefs = [
      ["fluxo", "Fluxo"],
      ["fila", "Fila"],
      ["provas", "Provas"],
      ["skills", "Skills"],
      ["contexto", "Contexto"],
    ];
    root.replaceChildren(
      h(
        "div",
        { class: "factory-top" },
        h(
          "div",
          { class: "factory-title-row" },
          h("h2", { class: "factory-title" }, d.project),
          h("span", { class: "factory-branch-pill" }, `⎇ ${d.branch}`)
        ),
        h(
          "div",
          { class: "factory-tabs" },
          ...tabDefs.map(([id, label]) =>
            h(
              "button",
              {
                class: `factory-tab ${tab === id ? "active" : ""}`.trim(),
                onclick: () => {
                  tab = id;
                  render();
                },
              },
              label
            )
          ),
          button("Refresh", load)
        )
      ),
      h(
        "div",
        { class: "factory-progress-strip" },
        h("strong", { class: "small" }, `${d.progress.completed}/${d.progress.total} concluídas`),
        h(
          "div",
          { class: "factory-pills" },
          ...d.tasks.map((t) =>
            h(
              "span",
              {
                class: `factory-pill ${t.column === "done" ? "done" : t.id === d.activeTask.id ? "active" : ""}`.trim(),
                title: `${t.id}: ${t.title}`,
              },
              t.code
            )
          )
        )
      ),
      h(
        "div",
        { class: "factory-heartbeat" },
        h("div", {}, h("div", { class: "factory-hb-label" }, d.activeTask.id), h("div", { class: `factory-hb-val ${d.controller.status === "active" ? "live" : ""}` }, d.controller.status === "active" ? "Controlador ativo" : "Em espera")),
        h("div", {}, h("div", { class: "factory-hb-label" }, "Último sinal"), h("div", { class: "factory-hb-val" }, fmtTime(d.updatedAt))),
        h("div", {}, h("div", { class: "factory-hb-label" }, "Etapa"), h("div", { class: "factory-hb-val info" }, d.controller.stage)),
        h("div", {}, h("div", { class: "factory-hb-label" }, "Último evento"), h("div", { class: "factory-hb-val" }, d.controller.lastEvent))
      ),
      h(
        "div",
        { class: "factory-grid" },
        renderMainContent(d),
        h("div", { class: "factory-side" }, renderContextCard(d.context), renderActivityCard(d.activity))
      )
    );
  };

  const load = async () => {
    try {
      data = await api("/api/factory/status");
      render();
    } catch (err) {
      root.replaceChildren(h("div", { class: "err small" }, `Factory error: ${err.message}`));
    }
  };

  void load();
  return [root];
}

// Pure-DOM Agentic Software Factory Control Tower (real Git, worktrees, policy, evals, BPMN, sessions & activity).
import { h, button, api, toast } from "./ui.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function fmtTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return iso;
  }
}

export async function factoryPage(ctx) {
  let tab = "fluxo";
  let data = null;
  let selectedTaskId = null;
  let liveOn = true;
  let timer = null;
  let observer = null;
  const root = h("div", { class: "factory-shell" }, h("div", { class: "dim small" }, "Loading Agentic Software Factory..."));

  const runGateAction = async (gateId) => {
    if (gateId === "code") {
      window.open("/process.html", "_blank");
      return;
    }
    if (gateId === "security" && ctx?.actions?.runPolicy) {
      await ctx.actions.runPolicy();
      void load();
      return;
    }
    if (gateId === "quality" && ctx?.actions?.runEval) {
      await ctx.actions.runEval();
      void load();
      return;
    }
    void load();
    toast("Status atualizado.");
  };

  const gateActionLabel = (gateId) =>
    gateId === "code" ? "BPMN" : gateId === "security" ? "Policy" : gateId === "quality" ? "Eval" : "Revalidar";

  const stopLive = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  };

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

  const drawConnectors = (wrap, svg, worktreeEl, implEl, gateEls, diamondEl, deliverEl, gates, readyToDeliver) => {
    if (!wrap || !svg || !worktreeEl || !implEl || !diamondEl || !deliverEl) return;
    const base = wrap.getBoundingClientRect();
    if (base.width < 100 || base.height < 100) return;
    svg.setAttribute("viewBox", `0 0 ${Math.round(base.width)} ${Math.round(base.height)}`);
    const pt = (el, side) => {
      const r = el.getBoundingClientRect();
      return {
        x: side === "left" ? r.left - base.left : side === "right" ? r.right - base.left : r.left + r.width / 2 - base.left,
        y: r.top + r.height / 2 - base.top,
      };
    };
    const kids = [];
    const addPath = (d, color, dashed = false) => {
      kids.push(
        svgEl("path", {
          d,
          fill: "none",
          stroke: color,
          "stroke-width": 2,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          ...(dashed ? { "stroke-dasharray": "5 5" } : {}),
        })
      );
    };
    const wtR = pt(worktreeEl, "right");
    const imL = pt(implEl, "left");
    const imR = pt(implEl, "right");
    const dmL = pt(diamondEl, "left");
    const dmR = pt(diamondEl, "right");
    const dvL = pt(deliverEl, "left");

    addPath(`M ${wtR.x} ${wtR.y} L ${imL.x} ${imL.y}`, "#10b981");

    gateEls.forEach((gEl, idx) => {
      const ok = gates[idx]?.status === "passed";
      const color = ok ? "#10b981" : "#f59e0b";
      const gL = pt(gEl, "left");
      const gR = pt(gEl, "right");
      const midIn = (imR.x + gL.x) / 2;
      const midOut = (gR.x + dmL.x) / 2;
      addPath(`M ${imR.x} ${imR.y} L ${midIn} ${imR.y} L ${midIn} ${gL.y} L ${gL.x} ${gL.y}`, color);
      addPath(`M ${gR.x} ${gR.y} L ${midOut} ${gR.y} L ${midOut} ${dmL.y} L ${dmL.x} ${dmL.y}`, color);
    });

    addPath(`M ${dmR.x} ${dmR.y} L ${dvL.x} ${dvL.y}`, readyToDeliver ? "#7c3aed" : "#f59e0b", true);
    svg.replaceChildren(...kids);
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

  const renderMainContent = (d, shownTask) => {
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
              h(
                "div",
                { class: "row", style: "gap:6px;align-items:center;" },
                h("span", { class: `badge ${g.status === "passed" ? "ok" : "warn"}` }, g.score),
                button(gateActionLabel(g.id), () => runGateAction(g.id))
              )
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

    const allPass = d.gateSummary.readyToDeliver;
    const worktreeEl = h(
      "div",
      { class: "factory-node passed" },
      h("div", { class: "factory-node-title" }, "Worktree"),
      h("div", { class: "factory-node-sub" }, `${d.headSha} · ${d.worktrees} wt`)
    );
    const implEl = h(
      "div",
      { class: `factory-node ${d.dirtyFiles > 0 ? "active" : "passed"}` },
      h("div", { class: "factory-node-title" }, "Implementar"),
      h("div", { class: "factory-node-sub" }, d.dirtyFiles > 0 ? `${d.dirtyFiles} arq. alterados` : "Worktree limpo")
    );
    const gateEls = d.gates.map((g) =>
      h(
        "div",
        { class: `factory-gate-card ${g.status === "passed" ? "passed" : "attention"}` },
        h("div", {}, h("div", { class: "factory-node-title" }, g.label), h("div", { class: "small dim" }, g.detail)),
        h("span", { class: `badge ${g.status === "passed" ? "ok" : "warn"}` }, g.score)
      )
    );
    const diamondEl = h(
      "div",
      { class: `factory-diamond ${allPass ? "" : "warn"}`.trim() },
      h(
        "div",
        { class: "factory-diamond-inner" },
        h("div", { class: "factory-diamond-num" }, `${d.gateSummary.approved}/${d.gateSummary.total}`),
        h("div", { class: "factory-diamond-lbl" }, "A FAVOR")
      )
    );
    const deliverEl = h(
      "div",
      { class: `factory-node ${allPass ? "active" : ""}`.trim() },
      h("div", { class: "factory-node-title" }, "Entrega / PR"),
      h("div", { class: "factory-node-sub" }, allPass ? "Pronto p/ PR" : "Aguardando gates"),
      allPass && ctx?.actions?.pack
        ? h("div", { style: "margin-top:8px;" }, button("Pack / Ship", () => ctx.actions.pack()))
        : null
    );
    const svg = svgEl("svg", { class: "factory-connectors", "aria-hidden": "true" });
    const wrap = h(
      "div",
      { class: "factory-pipeline-wrap" },
      svg,
      h(
        "div",
        { class: "factory-pipeline" },
        worktreeEl,
        implEl,
        h("div", { class: "factory-gates-col" }, ...gateEls),
        h("div", { class: "factory-diamond-wrap" }, diamondEl),
        deliverEl
      )
    );

    const redraw = () => drawConnectors(wrap, svg, worktreeEl, implEl, gateEls, diamondEl, deliverEl, d.gates, allPass);
    requestAnimationFrame(redraw);
    if (typeof ResizeObserver === "function") {
      if (observer) observer.disconnect();
      observer = new ResizeObserver(redraw);
      observer.observe(wrap);
    }

    return h(
      "div",
      { class: "factory-canvas-card" },
      h(
        "div",
        { class: "factory-canvas-head" },
        h(
          "div",
          { class: "row", style: "gap:8px;align-items:center;" },
          h("span", { class: "badge ok" }, shownTask.id),
          h("strong", {}, shownTask.title)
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
      wrap,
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
    const shownTask = (selectedTaskId && d.tasks.find((t) => t.id === selectedTaskId)) || d.activeTask;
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
          h(
            "button",
            {
              class: `factory-live-btn ${liveOn ? "on" : ""}`.trim(),
              onclick: () => {
                liveOn = !liveOn;
                if (liveOn) startLive();
                else if (timer) {
                  clearInterval(timer);
                  timer = null;
                }
                render();
              },
            },
            liveOn ? "● Live 5s" : "○ Pausado"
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
              "button",
              {
                class: `factory-pill ${t.column === "done" ? "done" : t.id === d.activeTask.id ? "active" : ""} ${selectedTaskId === t.id ? "selected" : ""}`.trim(),
                title: `${t.id}: ${t.title}`,
                onclick: () => {
                  selectedTaskId = t.id;
                  render();
                },
              },
              t.code
            )
          )
        ),
        selectedTaskId && selectedTaskId !== d.activeTask.id
          ? button("Atual", () => {
              selectedTaskId = null;
              render();
            })
          : null
      ),
      h(
        "div",
        { class: "factory-heartbeat" },
        h("div", {}, h("div", { class: "factory-hb-label" }, shownTask.id), h("div", { class: `factory-hb-val ${d.controller.status === "active" ? "live" : ""}` }, d.controller.status === "active" ? "Controlador ativo" : "Em espera")),
        h("div", {}, h("div", { class: "factory-hb-label" }, "Último sinal"), h("div", { class: "factory-hb-val" }, fmtTime(d.updatedAt))),
        h("div", {}, h("div", { class: "factory-hb-label" }, "Etapa"), h("div", { class: "factory-hb-val info" }, d.controller.stage)),
        h("div", {}, h("div", { class: "factory-hb-label" }, "Último evento"), h("div", { class: "factory-hb-val" }, d.controller.lastEvent))
      ),
      h(
        "div",
        { class: "factory-queue-bar" },
        h("span", { class: "small" }, `Fila · ${d.tasks.length} item(ns) · ${d.worktrees} worktree(s)`),
        h(
          "div",
          { class: "factory-queue-badges" },
          h("span", { class: "badge" }, `Adiadas · ${d.progress.deferred}`),
          h("span", { class: "badge warn" }, `Pendentes · ${d.progress.pending}`),
          h("span", { class: "badge ok" }, `Passaram · ${d.progress.passed}`),
          button("Ver fila →", () => {
            tab = "fila";
            render();
          })
        )
      ),
      h(
        "div",
        { class: "factory-grid" },
        renderMainContent(d, shownTask),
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

  const startLive = () => {
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (!root.isConnected) {
        stopLive();
        return;
      }
      if (liveOn) void load();
    }, 5000);
  };

  void load();
  startLive();
  return [root];
}

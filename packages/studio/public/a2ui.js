import { api, h, toast } from "./ui.js";

const TONE_COLORS = {
  info: "#4f8cff",
  success: "#10b981",
  warning: "#f59e0b",
  danger: "#ef4444",
};

/**
 * Pure-DOM, XSS-safe renderer for declarative A2UI v1 surfaces.
 * Never uses `innerHTML`; all strings are inserted as text nodes via `h()`.
 */
export function renderA2UISurface(surface, { onAction } = {}) {
  async function dispatch(actionId, values = {}) {
    try {
      const res = await api(
        "/api/a2ui/action",
        { surfaceId: surface.surfaceId, actionId, values },
        "POST"
      );
      toast(`A2UI action "${actionId}" submitted.`);
      onAction?.(res);
      return res;
    } catch (err) {
      toast(`A2UI action failed: ${err.message || err}`);
      return null;
    }
  }

  const bodyNodes = (surface.components || []).map((cmp) => renderComponent(cmp, dispatch));

  return h(
    "div",
    {
      class: "a2ui-surface",
      style:
        "border:1px solid var(--border,#2a3140);border-radius:10px;background:var(--panel,#161b24);padding:12px;margin:8px 0;display:flex;flex-direction:column;gap:10px;",
    },
    h(
      "div",
      { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;" },
      h(
        "div",
        {},
        h("strong", { style: "font-size:14px;" }, `✦ ${surface.title}`),
        surface.subtitle
          ? h("div", { style: "font-size:12px;opacity:.75;margin-top:2px;" }, surface.subtitle)
          : null
      ),
      h(
        "span",
        {
          style: `font-size:10px;padding:2px 7px;border-radius:999px;background:${surface.status === "resolved" ? "#10b98133" : "#4f8cff33"};color:${surface.status === "resolved" ? "#10b981" : "#4f8cff"};font-weight:700;`,
        },
        surface.status === "resolved" ? "RESOLVED" : "A2UI LIVE"
      )
    ),
    ...bodyNodes
  );
}

function renderComponent(cmp, dispatch) {
  const props = cmp.props || {};
  const wrap = (child) =>
    h(
      "div",
      { style: "display:flex;flex-direction:column;gap:6px;" },
      cmp.title ? h("div", { style: "font-size:12px;font-weight:700;opacity:.9;" }, cmp.title) : null,
      child
    );

  if (cmp.type === "metric_grid") {
    const items = Array.isArray(props.items) ? props.items : [];
    return wrap(
      h(
        "div",
        { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;" },
        ...items.map((it) => {
          const accent = TONE_COLORS[it.tone] || "#4f8cff";
          return h(
            "div",
            {
              style: `padding:10px;border-radius:8px;background:rgba(255,255,255,.03);border-left:3px solid ${accent};`,
            },
            h("div", { style: "font-size:11px;opacity:.7;" }, String(it.label ?? "")),
            h("div", { style: "font-size:18px;font-weight:700;margin-top:2px;" }, String(it.value ?? "")),
            it.delta ? h("div", { style: `font-size:11px;color:${accent};margin-top:2px;` }, String(it.delta)) : null
          );
        })
      )
    );
  }

  if (cmp.type === "chart_bar") {
    const series = Array.isArray(props.series) ? props.series : [];
    const maxVal = Math.max(1, ...series.map((s) => Number(s.max ?? s.value ?? 0)));
    return wrap(
      h(
        "div",
        { style: "display:flex;flex-direction:column;gap:6px;" },
        ...series.map((s) => {
          const val = Number(s.value ?? 0);
          const pct = Math.max(0, Math.min(100, Math.round((val / maxVal) * 100)));
          const color = s.color || "#4f8cff";
          return h(
            "div",
            { style: "display:flex;flex-direction:column;gap:3px;" },
            h(
              "div",
              { style: "display:flex;justify-content:space-between;font-size:12px;" },
              h("span", {}, String(s.label ?? "")),
              h("strong", {}, String(val))
            ),
            h(
              "div",
              { style: "height:8px;border-radius:999px;background:rgba(255,255,255,.08);overflow:hidden;" },
              h("div", { style: `height:100%;width:${pct}%;background:${color};border-radius:999px;transition:width .3s;` })
            )
          );
        })
      )
    );
  }

  if (cmp.type === "table") {
    const columns = Array.isArray(props.columns) ? props.columns : [];
    let rows = Array.isArray(props.rows) ? [...props.rows] : [];
    let sortCol = null;
    let sortAsc = true;
    const tbody = h("tbody", {});

    function drawRows() {
      tbody.replaceChildren(
        ...rows.map((r) =>
          h(
            "tr",
            {},
            ...columns.map((c) =>
              h("td", { style: "padding:6px 8px;border-top:1px solid rgba(255,255,255,.06);font-size:12px;" }, String(r?.[c] ?? ""))
            )
          )
        )
      );
    }
    drawRows();

    return wrap(
      h(
        "div",
        { style: "overflow-x:auto;" },
        h(
          "table",
          { style: "width:100%;border-collapse:collapse;text-align:left;" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ...columns.map((c) =>
                h(
                  "th",
                  {
                    style: "padding:6px 8px;font-size:11px;opacity:.8;cursor:pointer;user-select:none;",
                    onclick: () => {
                      sortAsc = sortCol === c ? !sortAsc : true;
                      sortCol = c;
                      rows.sort((a, b) => {
                        const va = a?.[c] ?? "";
                        const vb = b?.[c] ?? "";
                        return sortAsc ? String(va).localeCompare(String(vb), undefined, { numeric: true }) : String(vb).localeCompare(String(va), undefined, { numeric: true });
                      });
                      drawRows();
                    },
                  },
                  `${c} ⇅`
                )
              )
            )
          ),
          tbody
        )
      )
    );
  }

  if (cmp.type === "approval_form") {
    const fields = Array.isArray(props.fields) ? props.fields : [];
    const inputs = new Map();
    const fieldEls = fields.map((f) => {
      const inp =
        f.type === "select" && Array.isArray(f.options)
          ? h(
              "select",
              { style: "padding:6px 8px;border-radius:6px;background:var(--bg,#0e1117);color:var(--fg,#fff);border:1px solid var(--border,#2a3140);" },
              ...f.options.map((o) => h("option", { value: String(o) }, String(o)))
            )
          : h("input", {
              type: f.type === "number" ? "number" : "text",
              value: f.defaultValue != null ? String(f.defaultValue) : "",
              placeholder: f.label || f.name,
              style: "padding:6px 8px;border-radius:6px;background:var(--bg,#0e1117);color:var(--fg,#fff);border:1px solid var(--border,#2a3140);",
            });
      inputs.set(f.name, inp);
      return h(
        "label",
        { style: "display:flex;flex-direction:column;gap:4px;font-size:12px;" },
        h("span", { style: "opacity:.85;" }, f.label || f.name),
        inp
      );
    });

    function collectValues() {
      const vals = {};
      for (const [k, el] of inputs.entries()) vals[k] = el.value;
      return vals;
    }

    const actionId = String(props.actionId || cmp.id || "approve");
    return wrap(
      h(
        "div",
        { style: "display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:8px;background:rgba(255,255,255,.03);" },
        ...fieldEls,
        h(
          "div",
          { style: "display:flex;gap:8px;margin-top:4px;" },
          h(
            "button",
            {
              class: "btn",
              style: "background:#10b981;color:#fff;border-color:#10b981;",
              onclick: () => dispatch(`${actionId}:approve`, { decision: "approved", ...collectValues() }),
            },
            String(props.approveLabel || "Approve")
          ),
          h(
            "button",
            {
              class: "btn",
              style: "border-color:#ef4444;color:#ef4444;",
              onclick: () => dispatch(`${actionId}:reject`, { decision: "rejected", ...collectValues() }),
            },
            String(props.rejectLabel || "Reject")
          )
        )
      )
    );
  }

  if (cmp.type === "checklist") {
    const items = Array.isArray(props.items) ? props.items : [];
    return wrap(
      h(
        "div",
        { style: "display:flex;flex-direction:column;gap:5px;" },
        ...items.map((it) => {
          const cb = h("input", { type: "checkbox", checked: Boolean(it.checked) });
          cb.onchange = () => dispatch(`checklist:${it.id || it.label}`, { checked: cb.checked });
          return h(
            "label",
            { style: "display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer;" },
            cb,
            h("span", {}, String(it.label ?? "")),
            it.detail ? h("span", { style: "opacity:.6;font-size:11px;" }, `— ${it.detail}`) : null
          );
        })
      )
    );
  }

  if (cmp.type === "diff_preview") {
    const hunks = Array.isArray(props.hunks) ? props.hunks : [];
    return wrap(
      h(
        "pre",
        { style: "margin:0;padding:8px;border-radius:6px;background:#0d1016;font-size:11px;overflow:auto;max-height:220px;" },
        ...hunks.map((line) => {
          const s = String(line);
          const color = s.startsWith("+") ? "#10b981" : s.startsWith("-") ? "#ef4444" : "#cbd5e1";
          return h("div", { style: `color:${color};` }, s);
        })
      )
    );
  }

  if (cmp.type === "code_block") {
    return wrap(
      h(
        "pre",
        { style: "margin:0;padding:8px;border-radius:6px;background:#0d1016;color:#e5e7eb;font-size:12px;overflow:auto;max-height:220px;" },
        String(props.code ?? "")
      )
    );
  }

  if (cmp.type === "callout") {
    const color = TONE_COLORS[props.tone] || "#4f8cff";
    return wrap(
      h(
        "div",
        { style: `padding:8px 10px;border-radius:6px;border-left:3px solid ${color};background:${color}18;font-size:12px;` },
        props.title ? h("strong", { style: "display:block;margin-bottom:2px;" }, String(props.title)) : null,
        h("span", {}, String(props.body ?? ""))
      )
    );
  }

  if (cmp.type === "action_bar") {
    const actions = Array.isArray(props.actions) ? props.actions : [];
    return wrap(
      h(
        "div",
        { style: "display:flex;gap:8px;flex-wrap:wrap;" },
        ...actions.map((a) =>
          h(
            "button",
            {
              class: "btn",
              onclick: () => dispatch(String(a.id || a.label), a.payload || {}),
            },
            String(a.label || a.id)
          )
        )
      )
    );
  }

  return null;
}

/**
 * Extracts embedded ```a2ui / ```json blocks from agent text in the browser.
 */
export function extractA2UIClient(text) {
  if (!text || typeof text !== "string") return [];
  const out = [];
  const re = /```(?:a2ui|json)\s*\n([\s\S]*?)```/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!m[1].includes("a2ui/v1")) continue;
    try {
      const parsed = JSON.parse(m[1].trim());
      if (parsed?.apiVersion === "a2ui/v1" && Array.isArray(parsed.components)) out.push(parsed);
    } catch {
      // ignore malformed blocks
    }
  }
  return out;
}

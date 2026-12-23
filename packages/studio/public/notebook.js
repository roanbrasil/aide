// Notebook view over an .ipynb file. Cells update in-place so typing never resets scroll or undo history.
import { h, icon, button, tool, api, toast, ask } from "./ui.js";

const text = (value) => (Array.isArray(value) ? value.join("") : value ?? "");
const lines = (value) => value.split("\n").map((l, i, all) => (i < all.length - 1 ? `${l}\n` : l));

export function nextExecutionCount(cells) {
  let max = 0;
  for (const c of cells ?? []) {
    if (typeof c.execution_count === "number" && c.execution_count > max) {
      max = c.execution_count;
    }
  }
  return max;
}

export function renderNotebook(host, path, model, getModelId) {
  let doc;
  try {
    doc = JSON.parse(model.getValue() || '{"cells":[]}');
    if (!Array.isArray(doc.cells)) throw new Error("no cells");
  } catch (err) {
    host.replaceChildren(h("div", { class: "pad err" }, `Not a valid notebook: ${err.message}`));
    return;
  }

  let writeTimer = null;
  const writeNow = () => {
    clearTimeout(writeTimer);
    writeTimer = null;
    model.setValue(`${JSON.stringify(doc, null, 1)}\n`);
  };
  const scheduleWrite = () => {
    clearTimeout(writeTimer);
    writeTimer = setTimeout(writeNow, 600);
  };

  const redraw = () => {
    const scroll = host.scrollTop;
    draw();
    host.scrollTop = scroll;
  };
  const change = () => {
    writeNow();
    redraw();
  };
  const newCell = (type, source = "") => ({
    cell_type: type,
    metadata: {},
    source: lines(source),
    ...(type === "code" ? { execution_count: null, outputs: [] } : {}),
  });

  // Continue execution counts from existing cells in the file (#90)
  let counter = nextExecutionCount(doc.cells);
  const cellUpdaters = new WeakMap();

  const sanitizeHtml = (raw) =>
    String(raw ?? "")
      .replace(/<(script|style|iframe|object|embed|link|meta|base)[^>]*>[\s\S]*?<\/\1>/gi, "")
      .replace(/<(script|style|iframe|object|embed|link|meta|base)[^>]*\/?>/gi, "")
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/(href|src)\s*=\s*(["']?)\s*(?:javascript|vbscript):[^"'\s>]*/gi, "$1=$2#");

  const output = (o) => {
    if (o.output_type === "error") return h("pre", { class: "err" }, o.traceback.join("\n").replace(/\u001b\[[0-9;]*m/g, ""));
    if (o.data?.["image/png"]) return h("img", { src: `data:image/png;base64,${text(o.data["image/png"]).trim()}`, alt: "Cell output" });
    if (o.data?.["text/html"]) {
      const box = h("div", { class: "cell-html" });
      box.innerHTML = sanitizeHtml(text(o.data["text/html"]));
      return box;
    }
    return h("pre", {}, text(o.text ?? o.data?.["text/plain"]));
  };

  const run = async (cell) => {
    cell.running = true;
    cellUpdaters.get(cell)?.();
    try {
      const reply = await api("/api/notebook/run", { path, code: text(cell.source) });
      cell.execution_count = ++counter;
      const execData = {};
      if (reply.result) execData["text/plain"] = lines(reply.result);
      if (reply.html) execData["text/html"] = lines(reply.html);
      cell.outputs = [
        reply.output ? { output_type: "stream", name: "stdout", text: lines(reply.output) } : null,
        Object.keys(execData).length ? { output_type: "execute_result", execution_count: counter, metadata: {}, data: execData } : null,
        ...reply.images.map((png) => ({ output_type: "display_data", metadata: {}, data: { "image/png": png } })),
        reply.error ? { output_type: "error", ename: reply.interrupted ? "KeyboardInterrupt" : "Error", evalue: "", traceback: reply.error.split("\n") } : null,
      ].filter(Boolean);
      return reply.ok;
    } catch (err) {
      toast(err.message, "err");
      return false;
    } finally {
      delete cell.running;
      writeNow();
      cellUpdaters.get(cell)?.();
    }
  };

  const assist = async (index) => {
    const prompt = await ask("Ask your local model", "What should this cell do?");
    if (!prompt) return;
    toast("Writing the cell…");
    try {
      const context = doc.cells.slice(0, index).filter((c) => c.cell_type === "code").map((c) => text(c.source)).join("\n\n");
      const { code } = await api("/api/notebook/assist", { path, prompt, context, modelId: getModelId() });
      doc.cells.splice(index, 0, newCell("code", code));
      change();
    } catch (err) {
      toast(err.message, "err");
    }
  };

  const cellView = (cell, index) => {
    const isCode = cell.cell_type === "code";
    const problems = h("div", { class: "cell-problems small" });
    const countLabel = h("span", { class: "dim small" });
    const runBtn = isCode ? tool("play", "Run cell (Shift+Enter)", () => run(cell)) : null;
    const outHost = h("div", { class: "cell-out" });

    const refreshCellChrome = () => {
      if (runBtn) runBtn.disabled = Boolean(cell.running);
      countLabel.textContent = cell.running ? "…" : isCode ? `[${cell.execution_count ?? " "}]` : "";
      if (isCode && cell.outputs?.length) {
        outHost.hidden = false;
        outHost.replaceChildren(...cell.outputs.map(output));
      } else {
        outHost.hidden = true;
        outHost.replaceChildren();
      }
    };
    cellUpdaters.set(cell, refreshCellChrome);
    refreshCellChrome();

    let timer;
    const check = () => {
      if (!isCode) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const res = await api("/api/lint", { path: "cell.py", content: `${text(cell.source)}\n` }).catch(() => null);
        const issues = (res?.issues ?? []).filter((i) => !/never used/.test(i.message));
        problems.replaceChildren(...issues.map((i) => h("div", { class: i.severity === "error" ? "err" : "warn" }, `Line ${i.line}: ${i.message}`)));
      }, 400);
    };

    const area = h("textarea", {
      class: `cell-source ${isCode ? "" : "prose"}`,
      spellcheck: "false",
      rows: Math.max(1, text(cell.source).split("\n").length),
      "aria-label": `${cell.cell_type} cell ${index + 1}`,
      oninput: (e) => {
        cell.source = lines(e.target.value);
        e.target.rows = e.target.value.split("\n").length;
        scheduleWrite();
        check();
      },
      onblur: () => {
        if (writeTimer) writeNow();
      },
      onkeydown: (e) => {
        if (e.key === "Enter" && e.shiftKey && isCode) {
          e.preventDefault();
          run(cell);
        } else if (e.key === "Tab" && !e.shiftKey) {
          e.preventDefault();
          area.setRangeText("    ", area.selectionStart, area.selectionEnd, "end");
          area.dispatchEvent(new Event("input"));
        }
      },
    });
    area.value = text(cell.source);
    check();

    return h(
      "div",
      { class: `cell ${cell.cell_type}` },
      h("div", { class: "cell-gutter" }, isCode ? runBtn : h("span", { class: "dim" }, icon("doc", 15)), countLabel),
      h("div", { class: "cell-body" }, area, problems, outHost),
      h(
        "div",
        { class: "cell-actions" },
        tool("arrow-up", "Move cell up", () => {
          if (index > 0) {
            const [item] = doc.cells.splice(index, 1);
            doc.cells.splice(index - 1, 0, item);
            change();
          }
        }),
        tool("arrow-down", "Move cell down", () => {
          if (index < doc.cells.length - 1) {
            const [item] = doc.cells.splice(index, 1);
            doc.cells.splice(index + 1, 0, item);
            change();
          }
        }),
        tool("trash", "Delete cell", () => { doc.cells.splice(index, 1); change(); })
      )
    );
  };

  const draw = () => {
    host.replaceChildren(
      h(
        "div",
        { class: "notebook" },
        h(
          "div",
          { class: "row nb-bar" },
          button([icon("play", 12), "Run all"], async () => {
            for (const cell of doc.cells) if (cell.cell_type === "code" && !(await run(cell))) break;
          }, "primary"),
          button([icon("plus", 12), "Code"], () => { doc.cells.push(newCell("code")); change(); }),
          button([icon("plus", 12), "Text"], () => { doc.cells.push(newCell("markdown")); change(); }),
          button([icon("sparkles", 12), "Ask AI"], () => assist(doc.cells.length)),
          button("Interrupt", async () => { await api("/api/notebook/interrupt", { path }); toast("Interrupt signal sent (state preserved)"); }),
          button("Restart kernel", async () => { await api("/api/notebook/restart", { path }); counter = 0; toast("Kernel restarted"); })
        ),
        doc.cells.map(cellView)
      )
    );
  };
  draw();
}

// Notebook view over an .ipynb file. The file's text model stays the source of truth, so Save and undo work as usual.
import { h, icon, button, tool, api, toast, ask } from "./ui.js";

const text = (value) => (Array.isArray(value) ? value.join("") : value ?? "");
const lines = (value) => value.split("\n").map((l, i, all) => (i < all.length - 1 ? `${l}\n` : l));

export function renderNotebook(host, path, model, getModelId) {
  let doc;
  try {
    doc = JSON.parse(model.getValue() || '{"cells":[]}');
    if (!Array.isArray(doc.cells)) throw new Error("no cells");
  } catch (err) {
    host.replaceChildren(h("div", { class: "pad err" }, `Not a valid notebook: ${err.message}`));
    return;
  }
  const write = () => model.setValue(`${JSON.stringify(doc, null, 1)}\n`);
  const redraw = () => {
    const scroll = host.scrollTop;
    draw();
    host.scrollTop = scroll;
  };
  const change = () => {
    write();
    redraw();
  };
  const newCell = (type, source = "") => ({ cell_type: type, metadata: {}, source: lines(source), ...(type === "code" ? { execution_count: null, outputs: [] } : {}) });
  let counter = 0;

  const run = async (cell) => {
    cell.running = true;
    redraw();
    try {
      const reply = await api("/api/notebook/run", { path, code: text(cell.source) });
      cell.execution_count = ++counter;
      cell.outputs = [
        reply.output ? { output_type: "stream", name: "stdout", text: lines(reply.output) } : null,
        reply.result ? { output_type: "execute_result", execution_count: counter, metadata: {}, data: { "text/plain": lines(reply.result) } } : null,
        ...reply.images.map((png) => ({ output_type: "display_data", metadata: {}, data: { "image/png": png } })),
        reply.error ? { output_type: "error", ename: "Error", evalue: "", traceback: reply.error.split("\n") } : null,
      ].filter(Boolean);
      return reply.ok;
    } catch (err) {
      toast(err.message, "err");
      return false;
    } finally {
      delete cell.running;
      change();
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

  const output = (o) => {
    if (o.output_type === "error") return h("pre", { class: "err" }, o.traceback.join("\n").replace(/\u001b\[[0-9;]*m/g, ""));
    if (o.data?.["image/png"]) return h("img", { src: `data:image/png;base64,${text(o.data["image/png"]).trim()}`, alt: "Cell output" });
    return h("pre", {}, text(o.text ?? o.data?.["text/plain"]));
  };

  const cellView = (cell, index) => {
    const isCode = cell.cell_type === "code";
    const problems = h("div", { class: "cell-problems small" });
    let timer;
    const check = () => {
      if (!isCode) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const res = await api("/api/lint", { path: "cell.py", content: `${text(cell.source)}\n` }).catch(() => null);
        // Imports are often used by later cells.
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
        write();
        check();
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
      h("div", { class: "cell-gutter" }, isCode ? tool("play", "Run cell (Shift+Enter)", () => run(cell), { disabled: cell.running }) : h("span", { class: "dim" }, icon("doc", 15)), h("span", { class: "dim small" }, cell.running ? "…" : isCode ? `[${cell.execution_count ?? " "}]` : "")),
      h("div", { class: "cell-body" }, area, problems, isCode && cell.outputs?.length ? h("div", { class: "cell-out" }, cell.outputs.map(output)) : null),
      h("div", { class: "cell-actions" }, tool("trash", "Delete cell", () => { doc.cells.splice(index, 1); change(); }))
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
          button("Restart kernel", async () => { await api("/api/notebook/restart", { path }); counter = 0; toast("Kernel restarted"); })
        ),
        doc.cells.map(cellView)
      )
    );
  };
  draw();
}

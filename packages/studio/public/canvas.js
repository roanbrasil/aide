// Node canvas for the agent graph (editable) and automation flows (view + run state).
import { h, tool, icon, KINDS } from "./ui.js";

const W = 200;
const H = 60;
const views = new Map(); // remembers pan/zoom per canvas

const curve = (a, b) => {
  const dx = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
};

/**
 * @param host element to fill
 * @param model { key, nodes: [{id,label,sub,kind,x,y,state}], edges: [{from,to,label,error}], editable }
 * @param on { open(node), move(node,x,y), connect(from,to), disconnect(edge), add() }
 */
export function renderCanvas(host, model, on) {
  const view = views.get(model.key) ?? { x: 40, y: 40, k: 1, fitted: false };
  views.set(model.key, view);
  let selectedEdge = null;

  const world = h("g");
  const svg = h("svg", { class: `canvas ${model.busy ? "busy" : ""}`, tabindex: "0" }, world);
  const zoomLabel = h("span", { class: "dim small" });
  const positions = new Map(model.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const edgeEls = [];

  const apply = () => {
    world.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`);
    svg.style.backgroundPosition = `${view.x}px ${view.y}px`;
    svg.style.backgroundSize = `${18 * view.k}px ${18 * view.k}px`;
    zoomLabel.textContent = `${Math.round(view.k * 100)}%`;
  };

  const ends = (edge) => {
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    return a && b ? [{ x: a.x + W, y: a.y + H / 2 }, { x: b.x, y: b.y + H / 2 }] : null;
  };
  const redrawEdges = () => {
    for (const { edge, line, hit, label } of edgeEls) {
      const p = ends(edge);
      if (!p) continue;
      line.setAttribute("d", curve(...p));
      hit.setAttribute("d", curve(...p));
      label?.setAttribute("x", (p[0].x + p[1].x) / 2);
      label?.setAttribute("y", (p[0].y + p[1].y) / 2 - 7);
    }
  };

  for (const edge of model.edges) {
    const line = h("path", { class: `edge ${edge.error ? "err-edge" : ""} ${edge.active ? "active" : ""}` });
    const hit = h("path", { class: "edge-hit" });
    const label = edge.label ? h("text", { class: "sub", "text-anchor": "middle" }, edge.label) : null;
    const group = h("g", { class: "link" }, line, hit, label);
    group.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      on.menu?.(ev, { edge });
    });
    if (model.editable) {
      hit.addEventListener("pointerdown", (ev) => {
        ev.stopPropagation();
        world.querySelectorAll("g.link.on").forEach((g) => g.classList.remove("on"));
        group.classList.add("on");
        selectedEdge = edge;
        svg.focus();
      });
    }
    edgeEls.push({ edge, line, hit, label });
    world.append(group);
  }

  const toWorld = (ev) => {
    const box = svg.getBoundingClientRect();
    return { x: (ev.clientX - box.left - view.x) / view.k, y: (ev.clientY - box.top - view.y) / view.k };
  };

  // One pointer gesture at a time: pan, move a node, or draw a connection.
  const drag = (ev, move, up) => {
    const stop = (e) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      up?.(e);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    ev.preventDefault();
  };

  for (const node of model.nodes) {
    const kind = KINDS[node.kind] ?? { icon: "box", color: "#64748b" };
    const glyph = icon(kind.icon, 22);
    glyph.setAttribute("x", "17");
    glyph.setAttribute("y", "19");
    glyph.setAttribute("style", "color:#fff;pointer-events:none");
    const g = h(
      "g",
      { class: `node ${node.state ?? ""}`, "data-id": node.id },
      h("rect", { class: "card", width: W, height: H, rx: 9 }),
      h("rect", { x: 10, y: 12, width: 36, height: 36, rx: 10, fill: kind.color }),
      glyph,
      h("text", { x: 56, y: 27, style: "font-weight:600" }, node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label),
      h("text", { x: 56, y: 45, class: "sub" }, node.sub.length > 24 ? `${node.sub.slice(0, 23)}…` : node.sub),
      h("circle", { class: "port in", cx: 0, cy: H / 2, r: 6 }),
      h("circle", { class: "port out", cx: W, cy: H / 2, r: 6 })
    );
    const place = () => g.setAttribute("transform", `translate(${positions.get(node.id).x} ${positions.get(node.id).y})`);
    place();

    g.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
      if (ev.button !== 0) return;
      const start = toWorld(ev);
      const origin = { ...positions.get(node.id) };

      if (model.editable && ev.target.classList.contains("out")) {
        const ghost = h("path", { class: "edge" });
        world.append(ghost);
        drag(
          ev,
          (e) => ghost.setAttribute("d", curve({ x: origin.x + W, y: origin.y + H / 2 }, toWorld(e))),
          (e) => {
            ghost.remove();
            const target = document.elementFromPoint(e.clientX, e.clientY)?.closest("g.node");
            const to = target?.dataset.id;
            if (to && to !== node.id) on.connect(node.id, to);
          }
        );
        return;
      }

      let moved = false;
      drag(
        ev,
        (e) => {
          const p = toWorld(e);
          if (Math.abs(p.x - start.x) + Math.abs(p.y - start.y) > 4) moved = true;
          if (!moved || !model.editable) return;
          positions.set(node.id, { x: Math.round(origin.x + p.x - start.x), y: Math.round(origin.y + p.y - start.y) });
          place();
          redrawEdges();
        },
        () => {
          if (moved && model.editable) on.move(node, positions.get(node.id).x, positions.get(node.id).y);
          else if (!moved) {
            world.querySelectorAll("g.node.on").forEach((n) => n.classList.remove("on"));
            g.classList.add("on");
            // A second click within the double-click window means "take me to the code".
            const now = performance.now();
            const twice = view.lastClick?.id === node.id && now - view.lastClick.at < 400;
            view.lastClick = { id: node.id, at: now };
            if (twice) on.edit?.(node);
            else on.open(node);
          }
        }
      );
    });
    g.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      on.menu?.(ev, { node });
    });
    world.append(g);
  }
  redrawEdges();

  svg.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    selectedEdge = null;
    world.querySelectorAll("g.link.on").forEach((g) => g.classList.remove("on"));
    const start = { x: ev.clientX - view.x, y: ev.clientY - view.y };
    svg.classList.add("panning");
    drag(
      ev,
      (e) => {
        view.x = e.clientX - start.x;
        view.y = e.clientY - start.y;
        apply();
      },
      () => svg.classList.remove("panning")
    );
  });

  const zoomAt = (factor, cx = svg.clientWidth / 2, cy = svg.clientHeight / 2) => {
    const k = Math.min(2, Math.max(0.3, view.k * factor));
    view.x = cx - ((cx - view.x) * k) / view.k;
    view.y = cy - ((cy - view.y) * k) / view.k;
    view.k = k;
    apply();
  };
  svg.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      const box = svg.getBoundingClientRect();
      zoomAt(ev.deltaY < 0 ? 1.1 : 1 / 1.1, ev.clientX - box.left, ev.clientY - box.top);
    },
    { passive: false }
  );
  svg.addEventListener("keydown", (ev) => {
    if ((ev.key === "Delete" || ev.key === "Backspace") && selectedEdge) on.disconnect(selectedEdge);
  });

  const fit = () => {
    if (model.nodes.length === 0 || !svg.clientWidth) return;
    const xs = [...positions.values()].map((p) => p.x);
    const ys = [...positions.values()].map((p) => p.y);
    const width = Math.max(...xs) - Math.min(...xs) + W;
    const height = Math.max(...ys) - Math.min(...ys) + H;
    view.k = Math.min(1.2, (svg.clientWidth - 80) / width, (svg.clientHeight - 90) / height);
    view.x = (svg.clientWidth - width * view.k) / 2 - Math.min(...xs) * view.k;
    view.y = (svg.clientHeight - height * view.k) / 2 - Math.min(...ys) * view.k;
    view.fitted = true;
    apply();
  };

  svg.addEventListener("dragover", (ev) => model.editable && ev.preventDefault());
  svg.addEventListener("drop", (ev) => {
    const dropped = ev.dataTransfer.getData("aide/kind");
    if (!dropped || !model.editable) return;
    ev.preventDefault();
    const p = toWorld(ev);
    on.drop?.(dropped, Math.round(p.x - W / 2), Math.round(p.y - H / 2));
  });

  svg.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    on.menu?.(ev, { fit });
  });

  host.replaceChildren(
    svg,
    h("div", { class: "float-bar top" }, on.toolbar ?? []),
    h(
      "div",
      { class: "float-bar bottom" },
      tool("minus", "Zoom out", () => zoomAt(1 / 1.2)),
      zoomLabel,
      tool("plus", "Zoom in", () => zoomAt(1.2)),
      tool("fit", "Fit to screen", fit)
    ),
    h(
      "div",
      { class: "canvas-hint" },
      model.editable
        ? "Drag blocks in from the left · drag a port to connect · double-click a block to see its code"
        : "Drag the background to pan · wheel to zoom · click a node to see its input and output"
    )
  );
  apply();
  if (!view.fitted || view.count !== model.nodes.length) requestAnimationFrame(fit);
  view.count = model.nodes.length;
}

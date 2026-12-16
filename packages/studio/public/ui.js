// Small DOM toolkit. Project content only ever reaches the page as text nodes, never as markup.

export function h(tag, props = {}, ...children) {
  const svg = ["svg", "g", "path", "rect", "circle", "text", "defs", "marker"].includes(tag);
  const el = svg
    ? document.createElementNS("http://www.w3.org/2000/svg", tag)
    : document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.setAttribute("class", value);
    else if (key === "value") el.value = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const $ = (id) => document.getElementById(id);

const ICONS = {
  project: "M3 6h6l2 2h10v11H3z",
  lifecycle: "M4 6h16M4 12h16M4 18h10",
  assistant: "M4 5h16v11H10l-5 4v-4H4zM8 10h8",
  models: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  play: "M7 4.5v15l12-7.5z",
  save: "M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6",
  search: "M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12M20 20l-4.5-4.5",
  theme: "M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16",
  shield: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z",
  check: "M4 12l5 5L20 6",
  box: "M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10",
  newFile: "M6 3h8l4 4v14H6zM12 11v6M9 14h6",
  newFolder: "M3 6h6l2 2h10v11H3zM12 11v5M9.5 13.5h5",
  refresh: "M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6",
  rename: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  plus: "M12 5v14M5 12h14",
  film: "M3 6h18v12H3zM7 6v12M17 6v12M3 10h4M3 14h4M17 10h4M17 14h4",
  plugins: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM14 14h6v6h-6z",
  minus: "M5 12h14",
  fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  close: "M6 6l12 12M18 6L6 18",
  chevron: "M9 6l6 6-6 6",
  chevronDown: "M6 9l6 6 6-6",
  home: "M4 11l8-7 8 7M6 10v10h12V10",
  build: "M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7",
  flask: "M9 3h6M10 3v6l-5 10a1.5 1.5 0 0 0 1.4 2h11.2a1.5 1.5 0 0 0 1.4-2L14 9V3M7.5 15h9",
  rocket: "M5 15c-1.5 1-2 5-2 5s4-.5 5-2M9 15l-3-3c2-5 6-8 14-8 0 8-3 12-8 14l-3-3M15 9h.01",
  branch: "M6 4v16M6 12c8 0 12-2 12-8M15 6l3-3 3 3",
  wrench: "M14 6a4 4 0 0 0 5 5l-9 9a2 2 0 0 1-3-3l9-9a4 4 0 0 0-2-2zM14 6a4 4 0 0 1 5-3l-3 3 2 2 3-3a4 4 0 0 1-2 6",
  sparkles: "M11 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM18 15l1 2 2 1-2 1-1 2-1-2-2-1 2-1z",
  database: "M5 6c0-4 14-4 14 0s-14 4-14 0zM5 6v12c0 4 14 4 14 0V6M5 12c0 4 14 4 14 0",
  person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M4 21c1-8 15-8 16 0",
  bolt: "M13 2L4 14h6l-1 8 10-13h-6z",
  diamond: "M12 3l9 9-9 9-9-9zM12 8v4M12 15h.01",
  loop: "M17 3l3 3-3 3M20 6H9a5 5 0 0 0-5 5M7 21l-3-3 3-3M4 18h11a5 5 0 0 0 5-5",
  robot: "M6 8h12v11H6zM12 8V4M9 13h.01M15 13h.01M9 16h6M3 12v3M21 12v3",
  userCheck: "M10 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M3 21c1-7 11-8 13-3M15 18l2 2 4-4",
  alert: "M12 3l10 18H2zM12 10v5M12 18h.01",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18",
  doc: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  split: "M4 5h16v14H4zM12 5v14",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  magic: "M4 20L15 9M17 3v4M15 5h4M20 11v2M19 12h2M9 4v2M8 5h2",
  copy: "M9 9h11v11H9zM5 15V4h11",
  clear: "M6 18L18 6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18",
  terminal: "M4 5h16v14H4zM7 9l3 3-3 3M13 15h4",
};

/** One icon and colour per block kind, shared by the canvas, palette and lists. */
export const KINDS = {
  router: { icon: "branch", color: "#8b7cf6", label: "Router", group: "Control" },
  condition: { icon: "diamond", color: "#8b7cf6", label: "Condition", group: "Control" },
  loop: { icon: "loop", color: "#e0a11b", label: "Loop", group: "Control" },
  parallel: { icon: "split", color: "#38a8f5", label: "Parallel", group: "Control" },
  model: { icon: "sparkles", color: "#10b981", label: "Model", group: "Agents" },
  tool: { icon: "wrench", color: "#38a8f5", label: "Tool", group: "Agents" },
  subagent: { icon: "robot", color: "#10b981", label: "Subagent", group: "Agents" },
  harness: { icon: "terminal", color: "#10b981", label: "Harness", group: "Agents" },
  planner: { icon: "doc", color: "#10b981", label: "Planner", group: "Agents" },
  supervisor: { icon: "robot", color: "#8b7cf6", label: "Supervisor", group: "Agents" },
  memory: { icon: "database", color: "#e0a11b", label: "Memory", group: "Data" },
  retriever: { icon: "search", color: "#38a8f5", label: "Retriever", group: "Data" },
  schema: { icon: "code", color: "#64748b", label: "Schema / Parser", group: "Data" },
  transform: { icon: "magic", color: "#38a8f5", label: "Transform", group: "Data" },
  guardrail: { icon: "shield", color: "#f43f5e", label: "Guardrail", group: "Safety" },
  judge: { icon: "flask", color: "#ec6aa8", label: "Judge", group: "Safety" },
  pii_redact: { icon: "shield", color: "#f97316", label: "PII Redact", group: "Safety" },
  human_in_loop: { icon: "person", color: "#ec6aa8", label: "Human review", group: "Safety" },
  trigger: { icon: "bolt", color: "#f97316", label: "Trigger" },
  action: { icon: "play", color: "#38a8f5", label: "Action" },
  agent: { icon: "robot", color: "#10b981", label: "Agent" },
  human_approval: { icon: "userCheck", color: "#ec6aa8", label: "Approval" },
  error_handler: { icon: "alert", color: "#f43f5e", label: "Error handler" },
};

export const kindChip = (kind) => {
  const k = KINDS[kind] ?? { icon: "box", color: "#64748b" };
  return h("span", { class: "chip", style: `background:${k.color}`, title: k.label ?? kind }, icon(k.icon, 15));
};

export function icon(name, size = 16) {
  return h(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: name === "play" ? "currentColor" : "none",
      stroke: "currentColor",
      "stroke-width": "1.7",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    },
    h("path", { d: ICONS[name] ?? ICONS.box })
  );
}

export function tool(iconName, title, onclick, extra = {}) {
  return h("button", { class: "tool", title, "aria-label": title, onclick, ...extra }, icon(iconName));
}

export function button(label, onclick, variant = "", extra = {}) {
  return h("button", { class: `btn ${variant}`, onclick, ...extra }, label);
}

// Session token from the launch URL; kept for reloads and removed from the address bar.
const fromHash = new URLSearchParams(location.hash.slice(1)).get("token");
if (fromHash) {
  sessionStorage.setItem("aide.token", fromHash);
  history.replaceState(null, "", location.pathname + location.search);
}

export async function api(url, body, method = body === undefined ? "GET" : "POST") {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json", "X-Aide-Token": sessionStorage.getItem("aide.token") ?? "" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    // The browser only says "Failed to fetch". Usually the app was updated or closed while this window stayed open.
    throw new Error("Cannot reach the local AIDE server. If AIDE was updated while it was open, close it and start it again.");
  }
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

export function toast(message, kind = "") {
  const el = h("div", { class: `toast ${kind}` }, message);
  $("toasts").append(el);
  setTimeout(() => el.remove(), kind === "err" ? 7000 : 3000);
}

/** Collapsible, wrapping view of any JSON value. */
export function jsonTree(value, key, depth = 0) {
  const label = key === undefined ? null : [h("span", { class: "k" }, String(key)), ": "];
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    const summary = Array.isArray(value) ? `[ ${entries.length} ]` : `{ ${entries.length} }`;
    if (entries.length === 0) return h("div", {}, label, Array.isArray(value) ? "[]" : "{}");
    return h(
      "details",
      { open: depth < 2 },
      h("summary", {}, label, h("span", { class: "dim" }, summary)),
      h("ul", {}, entries.map(([k, v]) => h("li", {}, jsonTree(v, k, depth + 1))))
    );
  }
  const type = typeof value === "string" ? "s" : typeof value === "number" ? "n" : "b";
  return h("div", {}, label, h("span", { class: type }, typeof value === "string" ? `"${value}"` : String(value)));
}

let closeDialog = null;

export function dismissOverlay() {
  closeDialog?.();
}

/** Modal dialog. Resolves with the value passed to `done`, or null when dismissed. */
export function dialog(title, build) {
  dismissOverlay();
  return new Promise((resolve) => {
    const done = (value) => {
      closeDialog = null;
      $("overlay").replaceChildren();
      resolve(value);
    };
    closeDialog = () => done(null);
    const { body, actions, focus } = build(done);
    $("overlay").replaceChildren(
      h(
        "div",
        { class: "backdrop", onmousedown: (e) => e.target === e.currentTarget && done(null) },
        h(
          "div",
          { class: "dialog", role: "dialog", "aria-label": title },
          h("header", {}, title),
          h("div", { class: "body" }, body),
          actions ? h("footer", {}, actions) : null
        )
      )
    );
    focus?.focus();
    focus?.select?.();
  });
}

export function ask(title, label, value = "") {
  return dialog(title, (done) => {
    const input = h("input", {
      value,
      onkeydown: (e) => e.key === "Enter" && done(input.value.trim() || null),
    });
    return {
      body: h("label", { class: "field" }, h("span", {}, label), input),
      actions: [button("Cancel", () => done(null)), button("OK", () => done(input.value.trim() || null), "primary")],
      focus: input,
    };
  });
}

export function confirmDialog(title, message, confirmLabel, variant = "danger") {
  return dialog(title, (done) => {
    const ok = button(confirmLabel, () => done(true), variant);
    return { body: h("p", {}, message), actions: [button("Cancel", () => done(null)), ok], focus: ok };
  });
}

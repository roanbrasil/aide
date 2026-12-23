const el = (id) => document.getElementById(id);
const make = (tag, text) => {
  const node = document.createElement(tag);
  node.textContent = text ?? "";
  return node;
};
let providers = [],
  current,
  selected = 0,
  busy = false;
const names = { ollama: "Ollama", codex: "Codex", antigravity: "Antigravity" };
const local = "qwen2.5-coder:0.5b";
function row(step = { agent: "ollama", model: local, task: "" }) {
  const div = make("div"),
    agent = make("select"),
    model = make("input"),
    task = make("textarea"),
    remove = make("button", "Remove");
  div.className = "row";
  agent.ariaLabel = "Provider";
  model.ariaLabel = "Model";
  task.ariaLabel = "Task";
  providers.forEach((p) => agent.add(new Option(names[p], p)));
  agent.value = step.agent;
  model.value = step.model;
  model.placeholder = "CLI default model";
  task.placeholder = "Describe the task";
  task.maxLength = 4096;
  task.value = step.task;
  agent.onchange = () => (model.value = agent.value === "ollama" ? local : "");
  remove.onclick = () => {
    if (el("rows").children.length > 1) div.remove();
  };
  div.append(agent, model, task, remove);
  el("rows").append(div);
}
function draw() {
  const r = current;
  el("plan").hidden = !!r;
  el("monitor").hidden = !r;
  el("hint").hidden = providers.length > 1;
  if (!r) {
    el("status").textContent = "Ready";
    if (!el("rows").children.length) row();
    return;
  }
  const waiting = r.status === "waiting",
    approvalReq = r.status === "approval_required" && r.pendingApproval,
    active = r.status === "started";
  el("status").textContent = approvalReq
    ? "Action approval"
    : active
      ? "Running"
      : waiting
        ? "Approval required"
        : r.status;
  el("run").textContent = "RUN / " + r.run;
  el("title").textContent =
    r.error ||
    (approvalReq
      ? r.pendingApproval.summary
      : waiting
        ? "Review before sharing output"
        : active
          ? "Running " + names[r.steps[r.step].agent]
          : "Run " + r.status);
  el("approve").hidden = !waiting || selected !== r.step;
  el("handoff").hidden = !(waiting || approvalReq);
  if (approvalReq) {
    const acceptBtn = make("button", "Approve action");
    const declineBtn = make("button", "Decline action");
    acceptBtn.onclick = () =>
      sync("respond_approval", undefined, {
        approvalId: r.pendingApproval.id,
        decision: "accept",
      });
    declineBtn.onclick = () =>
      sync("respond_approval", undefined, {
        approvalId: r.pendingApproval.id,
        decision: "decline",
      });
    el("handoff").replaceChildren(
      make("span", (r.pendingApproval.command ? r.pendingApproval.command + " — " : "") + r.pendingApproval.summary + " "),
      acceptBtn,
      declineBtn,
    );
  } else if (waiting) {
    const next = r.steps[r.step + 1];
    el("handoff").textContent =
      selected === r.step
        ? "Next task: " + next.task
        : "Select step " +
          (r.step + 1) +
          " to review the output before sharing.";
    el("approve").textContent =
      "Send output to " + names[next.agent] + " · " + (next.model || "default");
  }
  el("cancel").hidden = !(waiting || active || approvalReq);
  el("clear").hidden = waiting || active || approvalReq;
  el("flow").replaceChildren();
  r.steps.forEach((s, i) => {
    if (i) {
      const edge = make("i");
      if (i === r.step && active) edge.className = "pulse";
      el("flow").append(edge);
    }
    const button = make("button", i + 1 + " · " + names[s.agent]);
    button.append(
      make(
        "span",
        i < r.step
          ? "Completed"
          : i === r.step
            ? el("status").textContent
            : "Pending",
      ),
    );
    if (r.step === i) button.className = "active";
    button.setAttribute("aria-pressed", i === selected);
    button.onclick = () => {
      selected = i;
      draw();
    };
    el("flow").append(button);
  });
  const s = r.steps[selected];
  el("selected").textContent =
    names[s.agent] +
    " / " +
    (s.model || "default") +
    (Number.isInteger(s.tokens) ? " / " + s.tokens + " output tokens" : "");
  el("task").textContent = s.task;
  el("output").textContent = s.output || "—";
  el("events").replaceChildren(
    ...r.events
      .slice()
      .reverse()
      .map((e) => {
        const line = make("div");
        line.append(
          make("time", "+" + (e.ms / 1000).toFixed(2) + "s  "),
          names[r.steps[e.step].agent] + " · " + e.kind,
        );
        return line;
      }),
  );
}
function applySnapshot(data) {
  providers = data.providers;
  if (!data.current && current) {
    el("rows").replaceChildren();
    current.steps.forEach(row);
  }
  if (
    data.current?.run !== current?.run ||
    data.current?.step !== current?.step
  )
    selected = data.current?.step ?? 0;
  const unchanged =
    current &&
    data.current &&
    current.run === data.current.run &&
    current.status === data.current.status &&
    current.pendingApproval?.id === data.current.pendingApproval?.id &&
    current.events.length === data.current.events.length &&
    current.steps[current.step].output ===
      data.current.steps[data.current.step].output;
  current = data.current;
  document.querySelector("[role=alert]").textContent = "";
  if (!unchanged) draw();
}

async function sync(action, steps, extra = {}) {
  if (busy) {
    if (action)
      document.querySelector("[role=alert]").textContent =
        "Refreshing. Please retry.";
    return;
  }
  busy = true;
  try {
    const res = await fetch("/api/live", {
      method: action ? "POST" : "GET",
      headers: {
        "X-Aide-Token": sessionStorage.getItem("aide.token") || "",
        "Content-Type": "application/json",
      },
      body: action
        ? JSON.stringify({
            action,
            run: current?.run,
            step: current?.step,
            steps,
            ...extra,
          })
        : undefined,
    });
    const data = await res.json();
    if (!res.ok) throw Error(data.error);
    applySnapshot(data);
  } catch (err) {
    document.querySelector("[role=alert]").textContent = err.message;
  } finally {
    busy = false;
  }
}
el("start").onclick = () =>
  sync(
    "start",
    Array.from(el("rows").children, (d) => ({
      agent: d.children[0].value,
      model: d.children[1].value.trim(),
      task: d.children[2].value,
    })),
  );
el("add").onclick = () => {
  if (el("rows").children.length < 6) row();
};
for (const id of ["approve", "cancel", "clear"])
  el(id).onclick = () => sync(id);
el("close").onclick = () => window.frameElement?.closest("dialog")?.close();
el("export").onclick = () => {
  const a = make("a");
  a.href = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify({
          protocol: "ai-native/live/0.1",
          run: current.run,
          agents: current.steps.map((s) => s.agent),
          events: current.events,
        }),
      ],
      { type: "application/json" },
    ),
  );
  a.download = current.run + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
let sseActive = false;
async function connectStream() {
  try {
    const res = await fetch("/api/live/stream", {
      headers: { "X-Aide-Token": sessionStorage.getItem("aide.token") || "" },
    });
    if (!res.ok || !res.body) return;
    sseActive = true;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const line = frame.split("\n").find((l) => l.startsWith("data: "));
        if (line) applySnapshot(JSON.parse(line.slice(6)));
      }
    }
  } catch {
    // Fallback polling keeps UI updated
  } finally {
    sseActive = false;
  }
}
sync();
connectStream();
setInterval(() => {
  if (!sseActive && (current?.status === "started" || current?.status === "waiting" || current?.status === "approval_required")) sync();
}, 450);

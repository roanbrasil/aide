import { h, button, icon, api } from "./ui.js";

export function openGit(refresh, dirty, action) {
  if (document.querySelector(".git-panel[open]")) return;
  const panel = h("dialog", { class: "git-panel", "aria-label": "Git" });
  const notice = h("div", { class: "git-note", role: "status" });
  const body = h("div", { class: "git-body" });
  const title = h("strong", {}, "Git");
  const summary = h("span", { class: "dim small" });
  const message = h("textarea", { placeholder: "Commit message", "aria-label": "Commit message", maxlength: 4000 });
  const name = h("input", { placeholder: "New branch name", "aria-label": "New branch name" });
  let snapshot, pending = false;
  const call = (action, extra) => api("/api/git/panel", { revision: snapshot?.revision, action, ...extra });
  const show = (text, error = false) => {
    notice.classList.toggle("git-error", error);
    notice.textContent = text;
  };
  async function task(fn) {
    if (pending) return;
    pending = true;
    body.inert = true;
    show("Working…");
    try { await fn(); }
    catch (err) { show(err.message, true); }
    finally { pending = false; body.inert = false; }
  }
  function confirmAction(label, details, fn) {
    const confirm = h("dialog", { class: "git-confirm" },
      h("strong", {}, label), h("pre", {}, details),
      button("Cancel", () => confirm.close()), button(label, () => { confirm.close(); fn(); }, "primary"));
    confirm.onclose = () => confirm.remove();
    panel.append(confirm);
    confirm.showModal();
  }
  function run(action, params, label) {
    return task(async () => {
      if (dirty()) throw new Error("Save editor changes before running Git actions.");
      await call(action, params);
      if (action === "commit") message.value = "";
      if (action === "create") name.value = "";
      await load();
      show(label + " completed.");
      if (["switch", "pull", "create", "commit"].includes(action)) await refresh();
    });
  }
  async function load() {
    const s = snapshot = await call("status");
    const staged = s.files.filter(f => ![" ", "?"].includes(f.index));
    const changes = s.files.filter(f => f.work !== " ");
    const branch = s.current || "Detached HEAD";
    title.textContent = "Git  /  " + branch;
    summary.textContent = s.head.slice(0, 8);
    const left = h("section", { class: "git-left" });
    const right = h("section", { class: "git-right" });
    const menu = h("div", { class: "git-actions" });
    const branches = h("select", { "aria-label": "Local branches", disabled: s.nested },
      h("option", { value: "" }, "Switch branch…"),
      s.refs.filter(ref => ref !== s.current).map(ref => h("option", { value: ref }, ref)),
      s.tracking.map(ref => h("option", { value: ref }, "origin/" + ref)));
    branches.onchange = () => {
      const target = branches.value;
      branches.value = "";
      if (target) confirmAction("Switch", branch + " → " + (s.tracking.includes(target) ? "origin/" : "") + target, () => run("switch", { branch: target }, "Switch"));
    };
    menu.append(branches, name, button("Create branch", () => {
      const target = name.value.trim();
      if (target) confirmAction("Create branch", "Create and switch to " + target, () => run("create", { branch: target }, "Branch creation"));
      else show("Enter a branch name.", true);
    }, "", { disabled: s.nested }));
    for (const label of ["Fetch", "Pull", "Push"]) {
      const details = label === "Push" ? branch + " → origin/" + branch + "\n" + s.push :
        label === "Pull" ? "origin/" + branch + " → " + branch + " (fast-forward only)\n" + s.origin : s.origin;
      menu.append(button(label, () => confirmAction(label, details, () => run(label.toLowerCase(), {}, label)),
        label === "Push" ? "primary" : "", { disabled: !s.remote || s.nested || !s.current, title: details, "data-remote": label }));
    }
    function history() {
      right.replaceChildren(h("h3", {}, "Recent commits"), ...s.history.map(([hash, author, age, subject]) =>
        h("div", { class: "git-log" }, h("code", {}, hash), h("div", {}, subject, h("small", {}, author + " · " + age)))));
      if (!s.history.length) right.append("No commits yet.");
    }
    left.append(button([icon("branch", 14), "History"], history));
    for (const [label, files, cached] of [["Staged", staged, true], ["Changes", changes, false]]) {
      left.append(h("h3", {}, label + "  ·  " + files.length));
      for (const f of files) {
        const choose = button([h("code", {}, cached ? f.index : f.work), f.path], () => task(async () => {
          const { diff } = await call("diff", { file: f.path, staged: cached });
          left.querySelectorAll(".git-file").forEach(el => el.classList.toggle("active", el === choose));
          const pre = h("pre", { class: "git-diff" });
          const lines = diff.split("\n");
          for (const line of lines.slice(0, 4000)) pre.append(h("div", {
            class: line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : line.startsWith("@@") ? "hunk" : "",
          }, line || " "));
          right.replaceChildren(h("h3", {}, label + " / " + f.path), pre);
          show(lines.length > 4000 ? "Showing the first 4,000 lines." : "");
        }), "git-file", { title: f.path });
        left.append(h("div", { class: "git-row" }, choose, button(cached ? "−" : "+",
          () => run(cached ? "unstage" : "stage", { file: f.path }, cached ? "Unstage" : "Stage"),
          "", { title: (cached ? "Unstage " : "Stage ") + f.path })));
      }
    }
    const commit = button("Commit staged", () => {
      if (!message.value.trim()) return show("Enter a commit message.", true);
      confirmAction("Commit", branch + "\n" + staged.map(f => f.path).join("\n") + "\n\n" + message.value,
        () => run("commit", { message: message.value }, "Commit"));
    }, "primary", { disabled: !staged.length || s.outside });
    const column = h("div", { class: "git-column" }, left, message, commit);
    body.replaceChildren(menu, column, right);
    history();
    show(s.outside ? "Other files are staged outside this project. Commit from the repository root." :
      s.nested ? "Project subdirectory. Open the repository root to manage branches and remotes." :
      !s.remote ? "No origin remote configured." : "Select a file to review its diff.");
  }
  panel.append(h("header", {}, icon("branch", 18), title, summary, h("span", { class: "spacer" }),
    button("Refresh", () => task(load)), button("Close", () => panel.close())), body, notice);
  panel.onclose = () => panel.remove();
  document.body.append(panel);
  panel.showModal();
  task(load).then(() => {
    if (!snapshot || !panel.open) return;
    if (action === "Commit…") message.focus();
    if (action === "Create branch…") name.focus();
    if (action === "Switch branch…") body.querySelector("select")?.focus();
    for (const control of body.querySelectorAll("[data-remote]")) {
      if (control.dataset.remote === action) control.click();
    }
  });
}

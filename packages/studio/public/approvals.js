// Human approval queue: decide pending requests and resume the flow each one paused.
import { h, button, api, toast, jsonTree } from "./ui.js";

const REVIEWER_KEY = "aide.reviewer";

/** Section for the Guard page. It loads and refreshes itself, so a decision does not redraw the page. */
export function approvalsSection() {
  const list = h("div", { class: "stack", id: "approvals-list" }, h("div", { class: "dim small" }, "Loading approvals..."));
  const reviewer = h("input", {
    id: "approvals-reviewer",
    type: "text",
    value: localStorage.getItem(REVIEWER_KEY) ?? "",
    placeholder: "Your name",
    "aria-label": "Reviewer name",
    oninput: (e) => localStorage.setItem(REVIEWER_KEY, e.target.value.trim()),
  });

  const act = async (work) => {
    list.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      await work();
    } catch (err) {
      toast(err.message, "err");
    }
    await load();
  };

  const decide = (item, decision) => {
    const name = reviewer.value.trim();
    if (!name) {
      toast("Enter your name before deciding", "err");
      reviewer.focus();
      return;
    }
    return act(async () => {
      await api("/api/approvals/decide", { id: item.id, decision, reviewer: name });
      toast(decision === "approved" ? "Approved" : "Rejected");
    });
  };

  const resume = (item) =>
    act(async () => {
      const run = await api("/api/flow/resume", { approvalId: item.id });
      const waiting = run.status === "waiting_approval";
      toast(waiting ? "Flow paused at another approval" : `Flow ${run.flowId}: ${run.status}`, run.status === "failed" ? "err" : "");
    });

  const row = (item) =>
    h(
      "div",
      { class: "tile", "data-approval": item.id },
      h(
        "div",
        { class: "row" },
        h("b", { style: "margin-right:auto" }, item.reason),
        item.status === "pending"
          ? [button("Reject", () => decide(item, "rejected")), button("Approve", () => decide(item, "approved"), "primary")]
          : button("Resume flow", () => resume(item), "primary")
      ),
      h("span", { class: "dim small" }, `${item.agentId} · ${item.nodeId} · ${new Date(item.createdAt).toLocaleString()}`),
      item.expiresAt ? h("span", { class: "warn small" }, `Expires ${new Date(item.expiresAt).toLocaleString()}`) : null,
      item.status === "pending" ? null : h("span", { class: "small" }, `${item.status} by ${item.reviewer}, waiting to resume`),
      h("div", { class: "small" }, jsonTree(item.input, "input")),
      h("div", { class: "small" }, jsonTree(item.proposedOutput, "proposed"))
    );

  async function load() {
    try {
      const { approvals } = await api("/api/approvals");
      const open = approvals.filter((a) => a.status === "pending" || (a.resumable && a.status !== "expired"));
      list.replaceChildren(...(open.length ? open.map(row) : [h("div", { class: "dim small" }, "No approvals waiting.")]));
    } catch (err) {
      list.replaceChildren(h("div", { class: "err small" }, err.message));
    }
  }
  load();

  return [h("div", { class: "row" }, h("h3", { style: "margin-right:auto" }, "Approvals"), reviewer), list];
}

import { api, h, button, toast } from "./ui.js";

/**
 * Dedicated visual workspace for the Daath AI Ecosystem:
 * - Idea-to-Project full-stack scaffolder (AIDE + Ayllu + Chaski + ANP)
 * - Ayllu Mission Operations (real Git candidate SHA, ticket leases, stale heartbeat flags, 3-review release gate)
 * - Ayllu Multi-Agent Discussions, Routing & Shared Memory
 * - Chaski Semantic Store & Query
 * - AI-Native-Protocol (anp/1.0) DID Agent Card & HMAC-Signed Envelopes
 */
export async function ecosystemPage(ctx) {
  const [ops, discRes, chaskiStats, anpCard] = await Promise.all([
    api("/api/ecosystem/ayllu/ops").catch(() => ({
      candidate: { isGitRepo: false, branch: "", commitSha: "", dirtyFiles: [], clean: false },
      leases: [],
      receipts: [],
      reviews: [],
      releaseGate: { allowed: false, validApprovals: [], rejections: [], staleReviews: [], blockers: ["Unavailable"] },
    })),
    api("/api/ecosystem/ayllu/discussions").catch(() => ({ discussions: [] })),
    api("/api/ecosystem/chaski/stats").catch(() => ({ mode: "local", collections: {}, totalDocuments: 0 })),
    api("/api/ecosystem/anp/card").catch(() => null),
  ]);

  const cand = ops.candidate || {};
  const gate = ops.releaseGate || {};
  const shortSha = cand.commitSha ? cand.commitSha.slice(0, 10) : "no-git";

  // --- 1. Idea-to-Project Scaffolder ---
  const ideaName = h("input", { class: "input", placeholder: "project-slug (optional)", style: "min-width:180px;" });
  const ideaText = h("input", {
    class: "input",
    style: "flex:1;min-width:260px;",
    placeholder: "Describe your project idea (generates aide.yaml, Python agent, OWASP policy, Ayllu charter, Chaski schema & ANP DID)...",
  });
  const ideaOut = h("pre", { style: "margin:8px 0 0;white-space:pre-wrap;font-size:11px;max-height:140px;overflow:auto;" }, "");
  const ideaBtn = button(
    "Generate Project from Idea",
    async () => {
      const idea = ideaText.value.trim();
      if (!idea) return toast("Describe a project idea first.");
      ideaBtn.disabled = true;
      try {
        const res = await api(
          "/api/ecosystem/idea-scaffold",
          { idea, projectName: ideaName.value.trim() || undefined },
          "POST"
        );
        ideaOut.textContent = JSON.stringify(res, null, 2);
        toast(`Scaffolded "${res.projectName}" (${res.filesCreated.length} files, ${res.anpDid})`);
      } catch (e) {
        toast(`Idea scaffold failed: ${e.message}`);
      } finally {
        ideaBtn.disabled = false;
      }
    },
    "primary"
  );

  // --- 2. Ayllu Mission Operations (Leases, Heartbeat Liveness & 3-Review Release Gate) ---
  const ticketInput = h("input", { class: "input", placeholder: "Ticket ID (e.g. AYLLU-42)", style: "width:160px;" });
  const ownerInput = h("input", { class: "input", placeholder: "Owner (e.g. roan)", style: "width:130px;" });
  const sessionInput = h("input", { class: "input", placeholder: "Session ID", value: `ui_${Math.random().toString(36).slice(2, 6)}`, style: "width:120px;" });
  const claimBtn = button("Claim Lease", async () => {
    try {
      await api(
        "/api/ecosystem/ayllu/lease",
        { ticketId: ticketInput.value.trim(), owner: ownerInput.value.trim(), sessionId: sessionInput.value.trim() },
        "POST"
      );
      toast(`Leased ${ticketInput.value.trim()} to ${ownerInput.value.trim()}`);
      ctx.actions.go("ecosystem");
    } catch (e) {
      toast(`Lease error: ${e.message}`);
    }
  });

  const reviewerInput = h("input", { class: "input", placeholder: "Reviewer name", style: "width:150px;" });
  const approveBtn = button("Approve SHA", async () => {
    if (!cand.commitSha) return toast("No Git candidate SHA available.");
    try {
      await api(
        "/api/ecosystem/ayllu/review",
        { candidateSha: cand.commitSha, reviewer: reviewerInput.value.trim(), verdict: "approve" },
        "POST"
      );
      toast(`Recorded approval on ${shortSha}`);
      ctx.actions.go("ecosystem");
    } catch (e) {
      toast(`Review failed: ${e.message}`);
    }
  });
  const rejectBtn = button("Reject SHA", async () => {
    if (!cand.commitSha) return toast("No Git candidate SHA available.");
    try {
      await api(
        "/api/ecosystem/ayllu/review",
        { candidateSha: cand.commitSha, reviewer: reviewerInput.value.trim(), verdict: "reject" },
        "POST"
      );
      toast(`Recorded rejection on ${shortSha}`);
      ctx.actions.go("ecosystem");
    } catch (e) {
      toast(`Review failed: ${e.message}`);
    }
  });

  const leaseRows = (ops.leases || []).map((l) =>
    h(
      "div",
      { style: "display:flex;justify-content:space-between;align-items:center;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;gap:8px;flex-wrap:wrap;" },
      h("span", {}, h("strong", {}, l.ticketId), ` — ${l.owner} (${l.sessionId}) · SHA ${String(l.candidateSha || "").slice(0, 8)}`),
      h(
        "span",
        { style: "display:flex;gap:6px;" },
        h("span", { class: `badge ${l.leaseExpired ? "err" : "ok"}` }, l.leaseExpired ? "lease expired" : "lease active"),
        h("span", { class: `badge ${l.transportFresh ? "ok" : "err"}` }, l.transportFresh ? "transport ok" : "transport stale"),
        h("span", { class: `badge ${l.heartbeatStale ? "err" : "ok"}` }, l.heartbeatStale ? "heartbeat stale" : "worker alive"),
        h("span", { class: `badge ${l.progressStale ? "err" : "ok"}` }, l.progressStale ? "progress stale" : "progress ok")
      )
    )
  );

  // --- 3. Ayllu Discussions & Memory ---
  const discTopic = h("input", { class: "input", style: "flex:1;", placeholder: "Start a new Ayllu multi-agent discussion topic..." });
  const discBtn = button("Start Discussion", async () => {
    const topic = discTopic.value.trim();
    if (!topic) return;
    await api("/api/ecosystem/ayllu/discussions", { topic }, "POST");
    toast("Ayllu discussion created.");
    ctx.actions.go("ecosystem");
  });

  const memKey = h("input", { class: "input", placeholder: "Fact key", style: "width:160px;" });
  const memVal = h("input", { class: "input", placeholder: "Shared memory value...", style: "flex:1;" });
  const memOut = h("pre", { style: "margin:8px 0 0;white-space:pre-wrap;font-size:11px;max-height:110px;overflow:auto;" }, "");
  const memSaveBtn = button("Remember", async () => {
    if (!memKey.value.trim() || !memVal.value.trim()) return;
    const saved = await api("/api/ecosystem/ayllu/memory", { key: memKey.value.trim(), value: memVal.value.trim() }, "POST");
    memOut.textContent = JSON.stringify(saved, null, 2);
    toast("Saved to Ayllu shared memory.");
  });
  const memRecallBtn = button("Recall", async () => {
    const res = await api("/api/ecosystem/ayllu/memory", { query: memKey.value.trim() }, "POST");
    memOut.textContent = JSON.stringify(res.facts || [], null, 2);
  });

  // --- 4. Chaski Semantic Store ---
  const chkCol = h("input", { class: "input", value: "knowledge", style: "width:130px;" });
  const chkText = h("input", { class: "input", placeholder: "Document text to index or search query...", style: "flex:1;" });
  const chkOut = h("pre", { style: "margin:8px 0 0;white-space:pre-wrap;font-size:11px;max-height:130px;overflow:auto;" }, "");
  const chkUpsertBtn = button("Upsert Doc", async () => {
    if (!chkText.value.trim()) return;
    const doc = await api("/api/ecosystem/chaski/upsert", { collection: chkCol.value.trim(), text: chkText.value.trim() }, "POST");
    chkOut.textContent = JSON.stringify(doc, null, 2);
    toast("Indexed in Chaski local store.");
  });
  const chkQueryBtn = button("Semantic Query", async () => {
    const res = await api("/api/ecosystem/chaski/query", { collection: chkCol.value.trim(), query: chkText.value.trim() }, "POST");
    chkOut.textContent = JSON.stringify(res.hits || [], null, 2);
  });

  // --- 5. AI-Native-Protocol (ANP) Envelope & Compliance Quick Tools ---
  const anpIntent = h("input", { class: "input", value: "task.delegate", style: "width:160px;" });
  const anpOut = h("pre", { style: "margin:8px 0 0;white-space:pre-wrap;font-size:11px;max-height:150px;overflow:auto;" }, anpCard ? JSON.stringify(anpCard, null, 2) : "");
  const anpSignBtn = button("Sign ANP Envelope", async () => {
    const env = await api("/api/ecosystem/anp/envelope", { intent: anpIntent.value.trim(), payload: { candidateSha: cand.commitSha } }, "POST");
    anpOut.textContent = JSON.stringify(env, null, 2);
    toast("Signed ANP envelope created.");
  });
  const owaspBtn = button("OWASP Scan", async () => {
    const rep = await api("/api/owasp/scan");
    anpOut.textContent = JSON.stringify(rep, null, 2);
    toast(`OWASP scan: ${rep.passed ? "PASSED" : `${rep.criticalCount} critical`}`);
  });
  const ciGateBtn = button("Run CI Gate", async () => {
    const rep = await api("/api/ci/gate");
    anpOut.textContent = JSON.stringify(rep, null, 2);
    toast(`CI Gate: ${rep.passed ? "PASSED" : "FAILED"}`);
  });

  return [
    h(
      "div",
      { class: "page-head" },
      h("h2", {}, "Ecosystem — Idea · Ayllu · Chaski · ANP"),
      h(
        "span",
        { class: `badge ${gate.allowed ? "ok" : "err"}` },
        `Release Gate: ${gate.allowed ? "READY" : "BLOCKED"} (${(gate.validApprovals || []).length}/${gate.requiredApprovals || 3} reviews on ${shortSha})`
      )
    ),
    h(
      "div",
      { class: "page-body", style: "display:flex;flex-direction:column;gap:14px;" },
      h(
        "div",
        { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;" },
        ...[
          ["Git Branch", cand.branch || "none", "#4f8cff"],
          ["Candidate SHA", shortSha, cand.clean ? "#10b981" : "#f59e0b"],
          ["Working Tree", cand.clean ? "Clean" : `${(cand.dirtyFiles || []).length} dirty`, cand.clean ? "#10b981" : "#f59e0b"],
          ["Chaski Docs", `${chaskiStats.totalDocuments || 0} (${chaskiStats.mode || "local"})`, "#8b5cf6"],
          ["Ayllu Discussions", String((discRes.discussions || []).length), "#06b6d4"],
        ].map(([label, val, color]) =>
          h(
            "div",
            { class: "card", style: `padding:10px 12px;border-left:3px solid ${color};` },
            h("div", { class: "dim small" }, label),
            h("div", { style: "font-size:15px;font-weight:700;margin-top:2px;font-family:monospace;" }, val)
          )
        )
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;" },
        h("h3", { style: "margin-top:0;" }, "Idea → Full-Stack Project Studio"),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, ideaName, ideaText, ideaBtn),
        ideaOut
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;display:flex;flex-direction:column;gap:8px;" },
        h("h3", { style: "margin:0;" }, "Ayllu Mission Operations (Leases, Liveness & 3-Review Gate)"),
        (gate.blockers || []).length
          ? h("p", { class: "dim small", style: "margin:0;" }, `Blockers: ${gate.blockers.join(" · ")}`)
          : h("p", { class: "small", style: "margin:0;color:#10b981;" }, "All release conditions satisfied on clean candidate."),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, ticketInput, ownerInput, sessionInput, claimBtn),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, reviewerInput, approveBtn, rejectBtn),
        leaseRows.length ? h("div", { style: "display:flex;flex-direction:column;gap:6px;" }, ...leaseRows) : h("p", { class: "dim small", style: "margin:0;" }, "No active ticket leases.")
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;display:flex;flex-direction:column;gap:8px;" },
        h("h3", { style: "margin:0;" }, "Ayllu Discussions & Shared Memory"),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, discTopic, discBtn),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, memKey, memVal, memSaveBtn, memRecallBtn),
        memOut
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;" },
        h("h3", { style: "margin-top:0;" }, `Chaski Semantic Store (${chaskiStats.mode || "local"})`),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, chkCol, chkText, chkUpsertBtn, chkQueryBtn),
        chkOut
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;" },
        h("h3", { style: "margin-top:0;" }, "AI-Native-Protocol (anp/1.0) & Governance Checks"),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, anpIntent, anpSignBtn, owaspBtn, ciGateBtn),
        anpOut
      )
    ),
  ];
}

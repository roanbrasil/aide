import { api, h, button, toast } from "./ui.js";

/**
 * AIDE v0.9.0 — Arena & Intelligence Lab Workspace.
 * Brings together:
 *  - Multi-Model Side-by-Side Arena & persistent ELO Leaderboard
 *  - Smart Cost/Latency Model Router & Prompt Injection Firewall
 *  - Live Git Diff PR Reviewer & Codebase Blast-Radius Analyzer
 *  - Bilingual Voice Command Bar (EN/PT) & Mobile Companion Pairing
 */
export async function arenaLabPage(ctx) {
  const [{ leaderboard }, diffReview, telemetry, { events: liveEvents }] = await Promise.all([
    api("/api/arena/leaderboard").catch(() => ({ leaderboard: [] })),
    api("/api/git/review-diff").catch(() => ({ verdict: "UNAVAILABLE", filesReviewed: 0, addedLines: 0, comments: [] })),
    api("/api/telemetry/live").catch(() => ({ missionsTotal: 0, avgMissionLatencyMs: 0, dvrSessions: 0, a2uiSurfaces: 0, sla: { observedAvailabilityPct: 100, status: "healthy", burnRate: 0 } })),
    api("/api/events/inspect?limit=15").catch(() => ({ events: [] })),
  ]);

  // --- 1. Multi-Model Arena ---
  const modelsInput = h("input", {
    class: "input",
    value: "aide-slm:latest,qwen2.5-coder:7b",
    style: "min-width:260px;",
    placeholder: "Comma-separated Ollama models",
  });
  const arenaPrompt = h("input", {
    class: "input",
    style: "flex:1;",
    placeholder: "Enter a prompt to race models side-by-side (e.g. Write a 1-line Python fibonacci)...",
  });
  const arenaOutputBox = h("div", { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px;margin-top:10px;" });

  const runArenaBtn = button(
    "⚔ Run Model Arena",
    async () => {
      const prompt = arenaPrompt.value.trim();
      const models = modelsInput.value.split(",").map((s) => s.trim()).filter(Boolean);
      if (!prompt || models.length === 0) return toast("Enter a prompt and at least one model.");
      runArenaBtn.disabled = true;
      toast(`Racing ${models.join(" vs ")}...`);
      try {
        const match = await api("/api/arena/run", { prompt, models }, "POST");
        arenaOutputBox.replaceChildren(
          ...(match.results || []).map((r, idx) => {
            const other = match.results[(idx + 1) % match.results.length];
            return h(
              "div",
              { class: "card", style: "padding:10px 12px;display:flex;flex-direction:column;gap:6px;" },
              h(
                "div",
                { style: "display:flex;justify-content:space-between;align-items:center;" },
                h("strong", {}, r.model),
                h("span", { class: `badge ${r.ok ? "ok" : "err"}` }, r.ok ? `${r.latencyMs}ms · ${r.tokensPerSec} tok/s` : r.error || "failed")
              ),
              h("pre", { style: "margin:0;white-space:pre-wrap;max-height:180px;overflow:auto;font-size:12px;" }, r.output || r.error || "(empty)"),
              r.ok && other && other.model !== r.model
                ? button(`🏆 Vote ${r.model} Winner`, async () => {
                    await api("/api/arena/vote", { winner: r.model, loser: other.model }, "POST");
                    toast(`ELO updated: ${r.model} beat ${other.model}`);
                    ctx.actions.go("arena");
                  })
                : null
            );
          })
        );
      } catch (e) {
        toast(`Arena failed: ${e.message}`);
      } finally {
        runArenaBtn.disabled = false;
      }
    },
    "primary"
  );

  const eloTable =
    leaderboard.length > 0
      ? h(
          "table",
          { style: "width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;" },
          h(
            "thead",
            {},
            h("tr", {}, ...["Model", "ELO", "W / L / T", "Avg Latency"].map((c) => h("th", { style: "text-align:left;padding:6px;border-bottom:1px solid var(--border);" }, c)))
          ),
          h(
            "tbody",
            {},
            ...leaderboard.map((row) =>
              h(
                "tr",
                {},
                h("td", { style: "padding:6px;font-weight:600;" }, row.model),
                h("td", { style: "padding:6px;" }, String(row.elo)),
                h("td", { style: "padding:6px;" }, `${row.wins} / ${row.losses} / ${row.ties}`),
                h("td", { style: "padding:6px;" }, `${row.avgLatencyMs}ms`)
              )
            )
          )
        )
      : h("p", { class: "dim small" }, "No ELO matches recorded yet. Run a race above and vote!");

  // --- 2. Prompt Firewall & Smart Router ---
  const secInput = h("input", {
    class: "input",
    style: "flex:1;",
    placeholder: "Test any prompt against the Prompt Injection Firewall & Smart Model Router...",
  });
  const secOut = h("pre", { style: "margin:8px 0 0;white-space:pre-wrap;font-size:12px;max-height:140px;overflow:auto;" }, "");

  const scanBtn = button("🛡 Scan & Route", async () => {
    const prompt = secInput.value.trim();
    if (!prompt) return;
    const [fw, rt] = await Promise.all([
      api("/api/firewall/scan", { prompt }, "POST"),
      api("/api/router/select", { prompt, requireLocal: true }, "POST"),
    ]);
    secOut.textContent = JSON.stringify({ firewall: fw, router: rt }, null, 2);
  });

  // --- 3. Blast-Radius & Voice + Mobile Pairing ---
  const blastInput = h("input", { class: "input", style: "flex:1;", placeholder: "Relative file path (e.g. packages/core/src/ui/a2ui.ts)" });
  const blastOut = h("pre", { style: "margin:8px 0 0;white-space:pre-wrap;font-size:12px;max-height:150px;overflow:auto;" }, "");
  const blastBtn = button("💥 Blast Radius", async () => {
    const f = blastInput.value.trim();
    if (!f) return;
    const res = await api(`/api/code/blast-radius?file=${encodeURIComponent(f)}`);
    blastOut.textContent = JSON.stringify(res, null, 2);
  });

  const voiceInput = h("input", { class: "input", style: "flex:1;", placeholder: 'Voice / NL command (EN/PT: "abrir escritório 3d", "rodar evals", "review git diff")' });
  const voiceBtn = button("🎙 Run Command", async () => {
    const text = voiceInput.value.trim();
    if (!text) return;
    const intent = await api("/api/voice/parse", { text }, "POST");
    toast(`Intent: ${intent.action} (${Math.round((intent.confidence || 0) * 100)}%)`);
    if (intent.studioWorkspace) ctx.actions.go(intent.studioWorkspace);
  });

  const pairOut = h("div", { class: "small dim", style: "margin-top:6px;word-break:break-all;" }, "");
  const pairBtn = button("📱 Generate Mobile Pair Link", async () => {
    const res = await api("/api/mobile/pair", { studioUrl: location.origin }, "POST");
    navigator.clipboard?.writeText(res.deepLinkUrl).catch(() => {});
    pairOut.textContent = `Signed pairing URL (expires ${res.expiresAt}): ${res.deepLinkUrl}`;
    toast("Mobile Companion HMAC pairing link copied!");
  });

  return [
    h(
      "div",
      { class: "page-head" },
      h("h2", {}, "Arena & Intelligence Lab (v0.9.0)"),
      h("span", { class: `badge ${diffReview.verdict === "APPROVE" ? "ok" : "err"}` }, `Git Diff PR Review: ${diffReview.verdict} (${diffReview.comments?.length ?? 0} notes)`)
    ),
    h(
      "div",
      { class: "page-body", style: "display:flex;flex-direction:column;gap:14px;" },
      h(
        "div",
        { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;" },
        ...[
          ["SLA Availability", `${telemetry.sla?.observedAvailabilityPct ?? 100}%`, telemetry.sla?.status === "healthy" ? "#10b981" : "#f59e0b"],
          ["Missions Run", String(telemetry.missionsTotal ?? 0), "#4f8cff"],
          ["Avg Latency", `${telemetry.avgMissionLatencyMs ?? 0}ms`, "#8b5cf6"],
          ["DVR Sessions", String(telemetry.dvrSessions ?? 0), "#06b6d4"],
          ["A2UI Surfaces", String(telemetry.a2uiSurfaces ?? 0), "#ec4899"],
        ].map(([label, val, color]) =>
          h(
            "div",
            { class: "card", style: `padding:10px 12px;border-left:3px solid ${color};` },
            h("div", { class: "dim small" }, label),
            h("div", { style: "font-size:18px;font-weight:700;margin-top:2px;" }, val)
          )
        )
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;" },
        h("h3", { style: "margin-top:0;" }, "⚔ Multi-Model Arena & ELO Leaderboard"),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, modelsInput, arenaPrompt, runArenaBtn),
        arenaOutputBox,
        eloTable
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;" },
        h("h3", { style: "margin-top:0;" }, "🛡 Prompt Injection Firewall & Smart Model Router"),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, secInput, scanBtn),
        secOut
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;" },
        h("h3", { style: "margin-top:0;" }, "💥 Codebase Blast-Radius & Bilingual Voice / Mobile Companion"),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;" }, blastInput, blastBtn),
        blastOut,
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;" }, voiceInput, voiceBtn, pairBtn),
        pairOut
      ),
      h(
        "div",
        { class: "card", style: "padding:12px;" },
        h("h3", { style: "margin-top:0;" }, `📡 Live Event Inspector (${liveEvents.length} recent events)`),
        liveEvents.length
          ? h(
              "pre",
              { style: "margin:0;white-space:pre-wrap;max-height:160px;overflow:auto;font-size:11px;" },
              liveEvents.slice(0, 10).map((e) => `[${e.source}] ${e.timestamp || ""} ${JSON.stringify(e.payload)}`).join("\n")
            )
          : h("p", { class: "dim small" }, "No JSONL events recorded yet in .aide/events/, .aide/runs/dvr/, or .aide/runs/a2ui/.")
      )
    ),
  ];
}

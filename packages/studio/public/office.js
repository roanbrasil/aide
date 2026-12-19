import { api, h, button, toast, icon } from "./ui.js";
import { renderA2UISurface, extractA2UIClient } from "./a2ui.js";

/**
 * Renders the interactive 2.5D/3D Isometric Agent Office canvas + Mission Control panel
 * for AIDE-SLM, Claude Code, OpenAI Codex CLI, Gemini CLI, and project Squad members.
 */
export async function missionOfficePage(ctx) {
  const [{ drivers }, { missions }, distillStats, sandbox, { surfaces: a2uiSurfaces }] = await Promise.all([
    api("/api/missions/drivers").catch(() => ({ drivers: [] })),
    api("/api/missions").catch(() => ({ missions: [] })),
    api("/api/distill/stats").catch(() => ({ totalExamples: 0, byDriver: {} })),
    api("/api/sandbox/container-check").catch(() => ({ available: false, engine: null })),
    api("/api/a2ui/surfaces").catch(() => ({ surfaces: [] })),
  ]);

  const canvas = h("canvas", {
    width: 820,
    height: 310,
    style: "width:100%;max-width:860px;height:310px;border-radius:10px;background:#0b1020;border:1px solid var(--border);display:block;",
  });

  // Build office stations from external drivers + active squad/agents
  const stations = [
    ...drivers.map((d) => ({
      id: d.id,
      name: d.name.split(" ")[0],
      role: d.id === "aide-slm" ? "Local SLM" : "CLI Agent",
      color: d.color || "#4f8cff",
      online: Boolean(d.installed),
      status: missions.find((m) => m.driver === d.id)?.status || (d.installed ? "ready" : "offline"),
    })),
    ...(ctx.project?.manifest?.agents ?? []).slice(0, 4).map((a, idx) => ({
      id: a.id,
      name: a.name.slice(0, 14),
      role: "Project Agent",
      color: ["#06b6d4", "#ec4899", "#84cc16", "#f97316"][idx % 4],
      online: true,
      status: "ready",
    })),
  ].slice(0, 8);

  // Draw animated isometric 3D office desks & agent avatars (zero external deps, air-gap safe)
  let frame = 0;
  let rafId = 0;
  const drawOffice = () => {
    const c = canvas.getContext("2d");
    if (!c) return;
    const W = canvas.width;
    const H = canvas.height;
    c.clearRect(0, 0, W, H);

    // Subtle isometric grid floor
    c.strokeStyle = "rgba(99, 130, 200, 0.12)";
    c.lineWidth = 1;
    for (let x = -H; x < W + H; x += 48) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x + H, H);
      c.stroke();
      c.beginPath();
      c.moveTo(x + H, 0);
      c.lineTo(x, H);
      c.stroke();
    }

    // Header badge
    c.fillStyle = "rgba(255,255,255,0.85)";
    c.font = "bold 13px system-ui, sans-serif";
    c.fillText("AIDE Agent Office 3D — Live Mission Floor", 18, 24);
    c.fillStyle = "rgba(160,180,220,0.75)";
    c.font = "11px system-ui, sans-serif";
    c.fillText(`${stations.filter((s) => s.online).length}/${stations.length} stations online · Container Sandbox: ${sandbox.available ? sandbox.engine : "host"}`, 18, 42);

    stations.forEach((st, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const cx = 125 + col * 190 + (row % 2) * 28;
      const cy = 120 + row * 120;
      const bob = st.online ? Math.sin(frame * 0.07 + i * 1.1) * 3 : 0;

      // Isometric desk top (diamond)
      c.fillStyle = st.online ? "#1b243b" : "#141926";
      c.strokeStyle = st.online ? st.color : "#334155";
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(cx, cy - 22);
      c.lineTo(cx + 58, cy + 4);
      c.lineTo(cx, cy + 30);
      c.lineTo(cx - 58, cy + 4);
      c.closePath();
      c.fill();
      c.stroke();

      // Desk 3D front extrusion
      c.fillStyle = "#0f172a";
      c.beginPath();
      c.moveTo(cx - 58, cy + 4);
      c.lineTo(cx, cy + 30);
      c.lineTo(cx, cy + 42);
      c.lineTo(cx - 58, cy + 16);
      c.closePath();
      c.fill();

      // Glowing monitor on desk
      c.fillStyle = st.online ? st.color : "#334155";
      c.globalAlpha = st.online ? 0.75 + 0.25 * Math.sin(frame * 0.1 + i) : 0.3;
      c.fillRect(cx - 18, cy - 24, 36, 18);
      c.globalAlpha = 1;

      // Agent avatar head + body
      c.fillStyle = st.online ? st.color : "#475569";
      c.beginPath();
      c.arc(cx, cy - 36 + bob, 11, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#ffffff";
      c.font = "bold 9px system-ui, sans-serif";
      c.textAlign = "center";
      c.fillText(st.name.slice(0, 2).toUpperCase(), cx, cy - 33 + bob);

      // Status pill + label
      c.fillStyle = "#e2e8f0";
      c.font = "bold 11px system-ui, sans-serif";
      c.fillText(st.name, cx, cy + 56);
      c.fillStyle = st.status === "completed" || st.status === "ready" ? "#34d399" : st.status === "running" ? "#fbbf24" : "#94a3b8";
      c.font = "10px system-ui, sans-serif";
      c.fillText(`${st.role} · ${st.status}`, cx, cy + 70);
      c.textAlign = "left";
    });

    frame += 1;
    if (document.body.contains(canvas)) rafId = requestAnimationFrame(drawOffice);
    else cancelAnimationFrame(rafId);
  };
  requestAnimationFrame(drawOffice);

  // Mission launcher form
  const driverSelect = h(
    "select",
    { class: "input", style: "max-width:220px;" },
    ...drivers.map((d) =>
      h("option", { value: d.id }, `${d.name} (${d.installed ? d.version || "ready" : "not installed"})`)
    )
  );
  const promptInput = h("input", {
    class: "input",
    placeholder: "Give a mission to AIDE-SLM, Claude Code, Codex, or Gemini (e.g. Write a FastAPI /health test)...",
    style: "flex:1;",
  });

  const launchBtn = button(
    [icon("play", 12), "Launch Mission"],
    async () => {
      const prompt = promptInput.value.trim();
      if (!prompt) return toast("Enter a mission prompt first.");
      launchBtn.disabled = true;
      toast(`Launching mission on ${driverSelect.value}...`);
      try {
        const rec = await api("/api/missions/run", { driver: driverSelect.value, prompt }, "POST");
        toast(`Mission ${rec.status} (${rec.durationMs}ms)`);
        ctx.actions.go("mission");
      } catch (e) {
        toast(`Mission failed: ${e.message}`);
      } finally {
        launchBtn.disabled = false;
      }
    },
    "primary"
  );

  const missionCards = missions.slice(0, 8).map((m) =>
    h(
      "div",
      { class: "card", style: "padding:10px 12px;margin-bottom:8px;" },
      h(
        "div",
        { style: "display:flex;align-items:center;gap:8px;justify-content:space-between;" },
        h("strong", {}, `[${m.driver}] ${m.title}`),
        h(
          "div",
          { style: "display:flex;gap:6px;align-items:center;" },
          h("span", { class: `badge ${m.status === "completed" ? "ok" : m.status === "failed" ? "err" : ""}` }, `${m.status} · ${m.durationMs ?? 0}ms`),
          m.status === "completed" && m.output
            ? button("Distill → AIDE-SLM", async () => {
                const res = await api(
                  "/api/distill/capture",
                  { instruction: m.prompt, output: m.output, sourceDriver: m.driver },
                  "POST"
                );
                toast(res.duplicate ? "Already in distillation dataset." : `Captured into SFT dataset (${res.totalExamples} total, ${res.redactionsApplied} PII redactions).`);
              })
            : null
        )
      ),
      m.output ? h("pre", { style: "margin:8px 0 0;white-space:pre-wrap;max-height:140px;overflow:auto;font-size:12px;" }, m.output) : null,
      ...extractA2UIClient(m.output).map((surf) => renderA2UISurface(surf, { onAction: () => ctx.actions.go("mission") })),
      m.error ? h("p", { class: "err small" }, m.error) : null
    )
  );

  const a2uiSection =
    a2uiSurfaces.length > 0
      ? [
          h("h3", { style: "margin-top:16px;" }, `Generative A2UI Surfaces (${a2uiSurfaces.length})`),
          ...a2uiSurfaces.slice(0, 6).map((s) => renderA2UISurface(s, { onAction: () => ctx.actions.go("mission") })),
        ]
      : [];

  return [
    h(
      "div",
      { class: "page-head" },
      h("h2", {}, "Mission Control & Agent Office 3D"),
      h("span", { class: "dim small" }, `Distilled SFT examples: ${distillStats.totalExamples} · A2UI surfaces: ${a2uiSurfaces.length} · Sandbox: ${sandbox.available ? sandbox.version : "not detected"}`)
    ),
    h(
      "div",
      { class: "page-body" },
      canvas,
      h("h3", { style: "margin-top:16px;" }, "Launch Multi-Agent Mission (AIDE-SLM / Claude Code / Codex / Gemini)"),
      h("div", { style: "display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap;" }, driverSelect, promptInput, launchBtn),
      ...a2uiSection,
      h("h3", {}, `Recent Missions (${missions.length})`),
      missionCards.length ? h("div", {}, ...missionCards) : h("p", { class: "dim" }, "No missions run yet. Pick a driver above and launch a real task!")
    ),
  ];
}

import { $, api, h } from "./ui.js";
import { prepareRun, runProcess } from "./process-run.js";

export function installRunner(
  modeler,
  agents,
  models,
  status,
  lock,
  path,
  savedXml,
) {
  const canvas = modeler.get("canvas");
  const overlays = modeler.get("overlays");
  const panel = $("run-panel");
  const trace = $("trace");
  const controls = $("run-actions");
  const show = (text) => {
    $("run-status").textContent = text;
  };
  const comparisons = $("comparisons");
  const options = $("model-options");
  const available = models.filter(
    (m) =>
      !["google", "bedrock"].includes(m.provider) &&
      (!m.capabilities?.length || m.capabilities.includes("chat")),
  );
  let active;
  let activeStartedAt = 0;
  const runOverlayIds = new Map();
  const nodeStats = new Map();
  const markedDone = new Set();
  const markedFailed = new Set();
  function updateMetricOverlay(nodeId, label, isFail) {
    const prev = runOverlayIds.get(nodeId);
    if (prev) {
      try {
        overlays.remove(prev);
      } catch {
        // ignore removed element
      }
    }
    const id = overlays.add(nodeId, "aide-metric", {
      position: { bottom: 6, right: 6 },
      html: h(
        "div",
        { class: "bpmn-overlay-badge bpmn-overlay-metric" + (isFail ? " fail" : "") },
        label,
      ),
    });
    runOverlayIds.set(nodeId, id);
  }
  function clearRunOverlays() {
    for (const id of runOverlayIds.values()) {
      try {
        overlays.remove(id);
      } catch {
        // ignore
      }
    }
    runOverlayIds.clear();
    nodeStats.clear();
    for (const elId of markedDone) canvas.removeMarker(elId, "process-done");
    for (const elId of markedFailed) canvas.removeMarker(elId, "process-failed");
    markedDone.clear();
    markedFailed.clear();
  }
  function clearMarker() {
    if (active) canvas.removeMarker(active, "process-active");
    active = null;
  }
  function report(node, phase, value) {
    if (phase === "Active") {
      if (active && active !== node.id) {
        const elapsed = Math.max(0, Date.now() - activeStartedAt);
        const prev = nodeStats.get(active) ?? { count: 0, totalMs: 0 };
        prev.count++;
        prev.totalMs += elapsed;
        nodeStats.set(active, prev);
        if (!markedFailed.has(active)) {
          canvas.addMarker(active, "process-done");
          markedDone.add(active);
          updateMetricOverlay(active, `${prev.count}× · ${prev.totalMs}ms`, false);
        }
      }
      clearMarker();
      active = node.id;
      activeStartedAt = Date.now();
      canvas.addMarker(active, "process-active");
      canvas.scrollToElement(active);
    } else if (phase === "failed" || phase === "Rejected" || phase === "Model failed") {
      canvas.removeMarker(node.id, "process-done");
      markedDone.delete(node.id);
      canvas.addMarker(node.id, "process-failed");
      markedFailed.add(node.id);
      updateMetricOverlay(node.id, phase === "Rejected" ? "REJ" : "FAIL", true);
    } else if (phase === "completed" || phase === "Approved" || String(phase).startsWith("Selected ")) {
      const elapsed = node.id === active ? Math.max(0, Date.now() - activeStartedAt) : 0;
      const cur = nodeStats.get(node.id) ?? { count: 0, totalMs: 0 };
      if (node.id === active) {
        cur.count++;
        cur.totalMs += elapsed;
        nodeStats.set(node.id, cur);
      }
      canvas.addMarker(node.id, "process-done");
      markedDone.add(node.id);
      updateMetricOverlay(node.id, cur.count ? `${cur.count}× · ${cur.totalMs}ms` : "OK", false);
    }
    const title = node.label + (node.agent ? " · " + node.agent : "");
    const row = h(
      "details",
      {},
      h("summary", {}, title + " — " + phase),
      h("pre", {}, JSON.stringify(value, null, 2)),
    );
    trace.append(row);
    if (phase === "Active") {
      $("run-state").textContent = JSON.stringify(value, null, 2);
      show(title);
    }
    if (node.prompt && phase === "Active") {
      comparisons.replaceChildren(h("h2", {}, "Model responses"));
      comparisons.hidden = true;
      panel.scrollTop = 0;
    } else if (phase === "Model failed" || phase === "Model response") {
      comparisons.hidden = false;
      comparisons.append(
        h(
          "article",
          {},
          h("strong", {}, value.modelId),
          value.error
            ? h("p", {}, value.error)
            : [
                h("p", {}, value.model + " · " + value.latencyMs + " ms"),
                h(
                  "small",
                  {},
                  "Tokens · " +
                    (value.inputTokens ?? "—") +
                    " in / " +
                    (value.outputTokens ?? "—") +
                    " out",
                ),
                h("pre", {}, value.content),
              ],
        ),
      );
      panel.scrollTop = 0;
    } else row.scrollIntoView({ block: "nearest" });
  }
  function back() {
    clearMarker();
    clearRunOverlays();
    trace.replaceChildren();
    $("run-state").textContent = "";
    comparisons.replaceChildren();
    comparisons.hidden = true;
    if ($("run-input").readOnly) $("run-input").value = "{}";
    panel.hidden = true;
    $("properties").hidden = false;
    lock(false);
    status("Editing diagram");
    canvas.resized();
  }
  $("run-process").disabled = false;
  $("run-process").onclick = async () => {
    let plan;
    try {
      plan = prepareRun(modeler.getDefinitions(), agents);
    } catch (error) {
      status(error.message);
      return;
    }
    if (!lock(true)) return;
    $("properties").hidden = true;
    panel.hidden = false;
    canvas.resized();
    $("setup").hidden = false;
    panel.scrollTop = 0;
    const hasModels = plan.tasks.some((n) => n.prompt);
    options.hidden = !hasModels;
    options.replaceChildren();
    if (hasModels) {
      options.append(
        h(
          "strong",
          {},
          available.length
            ? "Select 1–4 chat models"
            : "Add a supported chat model in Models first.",
        ),
      );
      for (const model of available) {
        options.append(
          h(
            "label",
            {},
            h("input", { type: "checkbox", value: model.id }),
            model.id + " · " + model.model,
            h(
              "small",
              {},
              model.provider + " · " + (model.endpoint || "provider default"),
            ),
          ),
        );
      }
    }
    $("bindings").replaceChildren(
      ...plan.tasks.map((node) =>
        h("li", {}, node.label + " → " + (node.agent || node.prompt)),
      ),
    );
    trace.replaceChildren();
    $("run-state").textContent = "";
    show("Review the selected agents");
    status("Local test · Uses the current diagram and saved project code.");
    const start = h("button", { id: "start-run" }, "Start run");
    const exit = h("button", { onclick: back }, "Back to editor");
    const persist = $("persist-run");
    persist.checked = false;
    persist.disabled = !savedXml();
    $("run-input").readOnly = false;
    const request = (action, fields = {}) =>
      api("/api/process/checkpoint", { action, path, ...fields });
    let saved;
    controls.replaceChildren();
    try {
      saved = (await request("read")).checkpoint;
    } catch (error) {
      show(error.message);
      controls.replaceChildren(exit);
      return;
    }
    const sandbox = $("agent-sandbox");
    sandbox.checked = saved?.sandbox ?? false;
    sandbox.disabled = !!saved;
    let revision = saved?.revision ?? null;
    let phase = saved?.phase;
    let owner;
    if (saved) {
      const uncertain = phase === "dispatching";

      show(
        uncertain
          ? "Outcome unknown at " +
              saved.nodeId +
              ". Check external effects. Automatic replay is blocked."
          : "Resume at " +
              saved.nodeId +
              " · " +
              new Date(saved.updated).toLocaleString(),
      );
      start.textContent = "Resume run";
      start.disabled =
        uncertain || !savedXml() || !plan.nodes.has(saved.nodeId);
      persist.checked = true;
      persist.disabled = true;
      $("run-input").value = JSON.stringify(saved.state, null, 2);
      $("run-input").readOnly = true;
      for (const box of options.querySelectorAll("input")) {
        box.checked = saved.models.includes(box.value);
        box.disabled = true;
      }
      const fork = h("button", { id: "fork-run" }, "Fork state");
      fork.disabled = uncertain;
      fork.onclick = () => {
        $("run-input").readOnly = false;
        fork.disabled = true;
        show(
          "Forked from " +
            saved.nodeId +
            " · Edit state JSON below and click Resume run.",
        );
      };
      const discard = h("button", {}, "Discard checkpoint");
      discard.onclick = () => {
        controls.replaceChildren(
          h(
            "button",
            {
              onclick: async () => {
                try {
                  await request("clear", { revision });
                  back();
                } catch (error) {
                  show(error.message);
                  controls.replaceChildren(exit);
                }
              },
            },
            "Confirm discard",
          ),
          exit,
        );
      };
      controls.replaceChildren(start, fork, discard, exit);
    } else controls.replaceChildren(start, exit);
    const checkpoint = async (nodeId, state, nextPhase) => {
      const response = await request("write", {
        xml: savedXml(),
        revision,
        owner,
        checkpoint: {
          nodeId,
          state,
          phase: nextPhase,
          models: chosenIds,
          sandbox: sandbox.checked,
        },
      });
      owner = response.owner;
      revision = response.checkpoint.revision;
      phase = nextPhase;
    };
    let chosenIds = [];

    start.onclick = async () => {
      let input;
      try {
        input = JSON.parse($("run-input").value);
      } catch {
        show("Invalid JSON. Check the initial state.");
        return;
      }
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        show("Enter a JSON object.");
        return;
      }
      const selected = [...options.querySelectorAll("input:checked")].map(
        (box) => available.find((m) => m.id === box.value),
      );
      chosenIds = selected.map((m) => m.id);
      if (saved && JSON.stringify(chosenIds) !== JSON.stringify(saved.models)) {
        show("Restore the original models before resuming.");
        return;
      }
      if (hasModels && (!selected.length || selected.length > 4)) {
        show("Select one to four chat models.");
        return;
      }
      $("setup").hidden = true;
      let stop = false;
      let paused = false;
      let pending;
      const cancel = h(
        "button",
        {
          onclick: () => {
            stop = true;
            cancel.disabled = true;
            show("Stopping after the current task");
            pending?.(-1);
          },
        },
        "Stop run",
      );
      controls.replaceChildren(cancel);
      const choose = (prompt, choices) =>
        new Promise((resolve) => {
          show(prompt);
          pending = resolve;
          controls.replaceChildren(
            ...choices.map((text, index) =>
              h(
                "button",
                {
                  onclick: () => {
                    pending = undefined;
                    controls.replaceChildren(cancel);
                    resolve(index);
                  },
                },
                text,
              ),
            ),
            persist.checked && phase === "ready"
              ? h(
                  "button",
                  {
                    onclick: () => {
                      paused = true;
                      stop = true;
                      pending?.(-1);
                    },
                  },
                  "Pause and save",
                )
              : null,
            cancel,
          );
        });
      try {
        const outcome = await runProcess(plan, input, {
          models: selected,
          checkpoint: persist.checked ? checkpoint : undefined,
          resumeId: saved?.nodeId,
          infer: ({ id, provider, model, endpoint }, prompt, state) => {
            show("Waiting for " + id + "…");
            return api("/api/process/model", {
              modelId: id,
              provider,
              model,
              endpoint: endpoint ?? "",
              prompt,
              state,
            });
          },
          invoke: (agentId, input) =>
            streamAgent(trace, agentId, input, sandbox.checked),
          report,
          choose,
          step: $("step-mode").checked,
          stopped: () => stop,
        });
        if (!paused && revision) await request("clear", { revision });
        const message = paused
          ? "Paused · Reopen Test process to resume"
          : outcome;
        show(message);
        status(message + " · Local test");
      } catch (error) {
        show("Failed · " + error.message);
        status("Stopped on error. Check effects before retrying.");
      } finally {
        controls.replaceChildren(exit);
      }
    };
  };
}

async function streamAgent(trace, agentId, input, sandbox) {
  const response = await fetch("/api/agent/run", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Aide-Token": sessionStorage.getItem("aide.token") ?? "",
    },
    body: JSON.stringify({ agentId, input, sandbox, stream: true }),
  });
  if (!response.ok)
    throw Error((await response.json()).error || "Agent request failed");
  const lines = h("pre", {});
  trace.append(
    h(
      "details",
      { open: true },
      h(
        "summary",
        {},
        agentId + (sandbox ? " · Docker" : " · Host") + " · Live logs",
      ),
      lines,
    ),
  );
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done)
      throw Error(
        "Agent stream ended without a result. Check external effects.",
      );
    const frames = (pending + value).split("\n");
    pending = frames.pop();
    for (const line of frames) {
      const frame = JSON.parse(line);
      if (frame.error) throw Error(frame.error);
      if (frame.result) return frame.result;
      lines.textContent += frame.log;
    }
  }
}

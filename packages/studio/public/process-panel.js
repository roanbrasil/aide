import { $, api, h } from "./ui.js";
import { prepareRun, runProcess } from "./process-run.js";

export function installRunner(modeler, agents, status, lock) {
  const canvas = modeler.get("canvas");
  const panel = $("run-panel");
  const trace = $("trace");
  const controls = $("run-actions");
  const show = (text) => {
    $("run-status").textContent = text;
  };
  let active;
  function clearMarker() {
    if (active) canvas.removeMarker(active, "process-active");
    active = null;
  }
  function report(node, phase, value) {
    if (phase === "Active") {
      clearMarker();
      active = node.id;
      canvas.addMarker(active, "process-active");
      canvas.scrollToElement(active);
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
    row.scrollIntoView({ block: "nearest" });
  }
  function back() {
    clearMarker();
    trace.replaceChildren();
    $("run-state").textContent = "";
    panel.hidden = true;
    $("properties").hidden = false;
    lock(false);
    status("Editing diagram");
    canvas.resized();
  }
  $("run-process").disabled = false;
  $("run-process").onclick = () => {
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
    $("bindings").replaceChildren(
      ...plan.tasks.map((node) => h("li", {}, node.label + " → " + node.agent)),
    );
    trace.replaceChildren();
    $("run-state").textContent = "";
    show("Review the selected agents");
    status("Local test · Uses the current diagram and saved project code.");
    const start = h("button", { id: "start-run" }, "Start run");
    const exit = h("button", { onclick: back }, "Back to editor");
    controls.replaceChildren(start, exit);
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
      $("setup").hidden = true;
      let stop = false;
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
            cancel,
          );
        });
      try {
        const outcome = await runProcess(plan, input, {
          invoke: (agentId, input) => api("/api/agent/run", { agentId, input }),
          report,
          choose,
          step: $("step-mode").checked,
          stopped: () => stop,
        });
        show(outcome);
        status(outcome + " · Local test");
      } catch (error) {
        show("Failed · " + error.message);
        status("Stopped on error. Check effects before retrying.");
      } finally {
        controls.replaceChildren(exit);
      }
    };
  };
}

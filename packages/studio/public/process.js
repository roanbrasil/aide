import { installRunner } from "./process-panel.js";
import { $, api, h } from "./ui.js";
import { checkProcess } from "./process-check.js";

const extension = {
  name: "AIDE",
  prefix: "aide",
  uri: "urn:aide:bpmn:v1",
  types: [
    {
      name: "AgentBinding",
      extends: ["bpmn:ServiceTask"],
      properties: [
        { name: "prompt", type: "String", isAttr: true },
        { name: "agentRef", type: "String", isAttr: true },
      ],
    },
  ],
};

window.loadProcess = async (path, agents, close, models) => {
  let original = null;
  let changed = false;
  let busy = false;
  let selected;
  let version = 0;
  const status = (text) => {
    $("status").textContent = text;
  };
  $("file").textContent = path;
  const modeler = new window.BpmnJS({
    container: "#canvas",
    moddleExtensions: { aide: extension },
  });
  const modeling = modeler.get("modeling");
  const commands = modeler.get("commandStack");
  const canvas = modeler.get("canvas");
  const discard = () => {
    if (busy) return;
    if (changed && !$("discard")) {
      const button = h(
        "button",
        {
          id: "discard",
          onclick: () => {
            changed = false;
            discard();
          },
        },
        "Discard changes",
      );
      $("close").before(button);
      status("Save your changes or choose Discard changes to close.");
      return;
    }
    if (changed) return;
    modeler.destroy();
    close();
  };
  $("close").onclick = discard;
  window.addEventListener("beforeunload", (event) => {
    if (changed || busy) event.preventDefault();
  });
  $("save").disabled = true;
  $("preview").disabled = true;
  $("fit").onclick = () => canvas.zoom("fit-viewport", "auto");
  $("undo").onclick = () => commands.undo();
  $("redo").onclick = () => commands.redo();
  try {
    const response = await fetch("/api/file?path=" + encodeURIComponent(path), {
      headers: { "X-Aide-Token": sessionStorage.getItem("aide.token") ?? "" },
    });
    if (response.status === 404) {
      await modeler.createDiagram();
      changed = true;
    } else {
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      original = body.content;
      if (/<!DOCTYPE/i.test(original))
        throw Error("Document types are unsupported.");
      const { warnings } = await modeler.importXML(original);
      if (warnings.length)
        throw Error("Import warning: " + warnings[0].message);
    }
    canvas.zoom("fit-viewport", "auto");
  } catch (error) {
    status(
      "Cannot edit this diagram. " +
        error.message +
        " Use Open in the file context menu for XML.",
    );
    $("canvas").inert = true;
    return;
  }
  for (const id of agents) $("agent").append(new Option(id, id));
  function inspect(element) {
    selected = element?.labelTarget ?? element;
    const type = selected?.type;
    $("selection").textContent = type
      ? type.slice(5) + " · " + selected.id
      : "Select a task to edit it.";
    $("name").disabled = !type;
    $("name").value = selected?.businessObject.name ?? "";
    $("convert").hidden = type !== "bpmn:Task";
    $("agent").disabled = type !== "bpmn:ServiceTask";
    $("prompt-field").hidden = $("agent").disabled;
    $("prompt").value = $("agent").disabled
      ? ""
      : (selected.businessObject.get("aide:prompt") ?? "");
    $("agent").value = $("agent").disabled
      ? ""
      : (selected.businessObject.get("aide:agentRef") ?? "");
  }
  modeler.on("selection.changed", ({ newSelection }) =>
    inspect(newSelection.length === 1 ? newSelection[0] : null),
  );
  modeler.on("commandStack.changed", () => {
    changed = true;
    version++;
    $("discard")?.remove();
    $("result").textContent = "Check paths to refresh the structural review.";
    $("steps").replaceChildren();
    status("Unsaved changes");
    inspect(modeler.get("selection").get()[0]);
  });
  $("name").onchange = () => {
    if (selected) modeling.updateLabel(selected, $("name").value);
  };
  $("convert").onclick = () => {
    const task = modeler
      .get("bpmnReplace")
      .replaceElement(selected, { type: "bpmn:ServiceTask" });
    modeler.get("selection").select(task);
  };
  $("prompt").onchange = () => {
    const prompt = $("prompt").value.trim();
    modeling.updateProperties(selected, {
      "aide:prompt": prompt || undefined,
      ...(prompt ? { "aide:agentRef": undefined } : {}),
    });
  };
  $("agent").onchange = () =>
    modeling.updateProperties(selected, {
      "aide:agentRef": $("agent").value || undefined,
      ...($("agent").value ? { "aide:prompt": undefined } : {}),
    });
  $("preview").disabled = false;
  installRunner(
    modeler,
    agents,
    models,
    status,
    (locked) => {
      if (locked && busy) return false;
      busy = locked;
      $("canvas").inert = locked;
      document.querySelector("header").inert = locked;
      document.querySelector("main").classList.toggle("testing", locked);
      return true;
    },
    path,
    () => (changed ? null : original),
  );
  $("preview").onclick = () => {
    $("steps").replaceChildren();
    try {
      const steps = checkProcess(modeler.getDefinitions(), agents);
      $("result").textContent =
        "Structure passed. All branches listed in dependency order. No agents ran.";
      $("steps").append(...steps.map((text) => h("li", {}, text)));
    } catch (error) {
      $("result").textContent = error.message;
    }
  };
  $("save").disabled = false;
  $("save").onclick = async () => {
    if (busy) return;
    document.activeElement?.blur();
    const current = version;
    busy = true;
    $("save").disabled = true;
    try {
      const { xml } = await modeler.saveXML({ format: true });
      await api("/api/file", { path, content: xml, expected: original }, "PUT");
      original = xml;
      changed = version !== current;
      $("discard")?.remove();
      status(
        changed ? "Saved earlier changes. New edits remain." : "Saved " + path,
      );
    } catch (error) {
      status(error.message);
    } finally {
      busy = false;
      $("save").disabled = false;
    }
  };
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      $("save").click();
    }
  });
  status(
    changed
      ? "New diagram · Save to create the project file."
      : "Loaded " + path,
  );
};

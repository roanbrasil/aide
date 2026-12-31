import { installRunner } from "./process-panel.js";
import { $, api, h } from "./ui.js";
import { checkProcess } from "./process-check.js";
import { lintProcessDefinitions } from "./process-lint.js";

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
        { name: "endpoint", type: "String", isAttr: true },
        { name: "method", type: "String", isAttr: true },
        { name: "timeoutMs", type: "String", isAttr: true },
        { name: "maxRetries", type: "String", isAttr: true },
        { name: "backoffMs", type: "String", isAttr: true },
        { name: "fallbackRef", type: "String", isAttr: true },
        { name: "piiPolicy", type: "String", isAttr: true },
        { name: "inputSchema", type: "String", isAttr: true },
        { name: "outputSchema", type: "String", isAttr: true },
      ],
    },
    {
      name: "ScriptBinding",
      extends: ["bpmn:ScriptTask"],
      properties: [
        { name: "runtime", type: "String", isAttr: true },
        { name: "command", type: "String", isAttr: true },
        { name: "timeoutMs", type: "String", isAttr: true },
        { name: "maxRetries", type: "String", isAttr: true },
        { name: "piiPolicy", type: "String", isAttr: true },
        { name: "outputSchema", type: "String", isAttr: true },
      ],
    },
    {
      name: "EventBinding",
      extends: ["bpmn:SendTask", "bpmn:ReceiveTask"],
      properties: [
        { name: "topic", type: "String", isAttr: true },
        { name: "eventType", type: "String", isAttr: true },
        { name: "dlq", type: "String", isAttr: true },
        { name: "correlationKey", type: "String", isAttr: true },
        { name: "maxRetries", type: "String", isAttr: true },
        { name: "backoffMs", type: "String", isAttr: true },
      ],
    },
    {
      name: "GovernanceBinding",
      extends: ["bpmn:UserTask", "bpmn:CallActivity"],
      properties: [
        { name: "approvalRole", type: "String", isAttr: true },
        { name: "slaMs", type: "String", isAttr: true },
        { name: "piiPolicy", type: "String", isAttr: true },
        { name: "outputSchema", type: "String", isAttr: true },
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
  const overlays = modeler.get("overlays");
  const elementRegistry = modeler.get("elementRegistry");
  const lintOverlayIds = [];
  const diffOverlayIds = [];
  const diffMarkedIds = [];
  let lintTimer = null;

  function clearDiffOverlays() {
    for (const id of diffOverlayIds.splice(0)) {
      try {
        overlays.remove(id);
      } catch {
        // Element may have been deleted
      }
    }
    for (const [elId, cls] of diffMarkedIds.splice(0)) {
      try {
        canvas.removeMarker(elId, cls);
      } catch {
        // Element may have been deleted
      }
    }
  }

  function clearLintOverlays() {
    for (const id of lintOverlayIds.splice(0)) {
      try {
        overlays.remove(id);
      } catch {
        // Element may have been deleted
      }
    }
  }

  function focusElement(elementId) {
    if (!elementId) return;
    const el = elementRegistry.get(elementId);
    if (!el) return;
    modeler.get("selection").select(el);
    canvas.scrollToElement(el);
  }

  function runLint() {
    clearLintOverlays();
    const list = $("lint-list");
    const pill = $("lint-summary");
    if (!list || !pill) return;
    let issues = [];
    try {
      issues = lintProcessDefinitions(modeler.getDefinitions(), agents);
    } catch {
      return;
    }
    const errors = issues.filter((i) => i.severity === "error").length;
    const warnings = issues.filter((i) => i.severity === "warning").length;
    pill.hidden = false;
    pill.className = "lint-pill " + (errors ? "err" : warnings ? "warn" : "ok");
    pill.textContent = errors
      ? `${errors} error(s)` + (warnings ? ` · ${warnings} warn` : "")
      : warnings
      ? `${warnings} warning(s)`
      : "OK";

    const byEl = new Map();
    for (const issue of issues) {
      if (!issue.elementId || !elementRegistry.get(issue.elementId)) continue;
      const cur = byEl.get(issue.elementId);
      if (!cur || (cur.severity === "warning" && issue.severity === "error")) {
        byEl.set(issue.elementId, issue);
      }
    }
    for (const [elId, issue] of byEl.entries()) {
      const badge = h(
        "button",
        {
          class:
            "bpmn-overlay-badge " +
            (issue.severity === "error"
              ? "bpmn-overlay-error"
              : "bpmn-overlay-warning"),
          title: `[${issue.rule}] ${issue.message}`,
          onclick: (e) => {
            e.stopPropagation();
            focusElement(elId);
          },
        },
        issue.severity === "error" ? "!" : "?",
      );
      lintOverlayIds.push(
        overlays.add(elId, "aide-lint", {
          position: { top: -10, right: 10 },
          html: badge,
        }),
      );
    }

    list.replaceChildren(
      ...issues.map((issue) =>
        h(
          "li",
          { class: issue.severity },
          h(
            "button",
            { onclick: () => focusElement(issue.elementId) },
            `[${issue.rule}] ${issue.message}`,
          ),
        ),
      ),
    );
  }

  function scheduleLint() {
    clearTimeout(lintTimer);
    lintTimer = setTimeout(runLint, 250);
  }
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

    const isSvc = type === "bpmn:ServiceTask";
    const isScript = type === "bpmn:ScriptTask";
    const isMsg = type === "bpmn:SendTask" || type === "bpmn:ReceiveTask";
    const isUser = type === "bpmn:UserTask";
    const isCall = type === "bpmn:CallActivity";
    const showAny = isSvc || isScript || isMsg || isUser || isCall;
    if ($("ext-props")) $("ext-props").hidden = !showAny;
    const setField = (wrapId, inputId, visible, attr) => {
      const wrap = $(wrapId);
      const input = $(inputId);
      if (wrap) wrap.hidden = !visible;
      if (input) input.value = visible && selected ? (selected.businessObject.get(attr) ?? "") : "";
    };
    setField("endpoint-field", "ext-endpoint", isSvc, "aide:endpoint");
    setField("method-field", "ext-method", isSvc, "aide:method");
    setField("runtime-field", "ext-runtime", isScript, "aide:runtime");
    setField("command-field", "ext-command", isScript, "aide:command");
    setField("topic-field", "ext-topic", isMsg, "aide:topic");
    setField("event-type-field", "ext-event-type", isMsg, "aide:eventType");
    setField("dlq-field", "ext-dlq", isMsg, "aide:dlq");
    setField("approval-role-field", "ext-approval-role", isUser, "aide:approvalRole");
    setField("pii-field", "ext-pii", isSvc || isScript || isUser || isCall, "aide:piiPolicy");
    setField("retries-field", "ext-retries", isSvc || isScript || isMsg, "aide:maxRetries");
    setField("timeout-field", "ext-timeout", isSvc || isScript, "aide:timeoutMs");
    setField("schema-field", "ext-output-schema", isSvc || isScript || isCall, "aide:outputSchema");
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
    scheduleLint();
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
  const extBindings = [
    ["ext-endpoint", "aide:endpoint"],
    ["ext-method", "aide:method"],
    ["ext-runtime", "aide:runtime"],
    ["ext-command", "aide:command"],
    ["ext-topic", "aide:topic"],
    ["ext-event-type", "aide:eventType"],
    ["ext-dlq", "aide:dlq"],
    ["ext-approval-role", "aide:approvalRole"],
    ["ext-pii", "aide:piiPolicy"],
    ["ext-retries", "aide:maxRetries"],
    ["ext-timeout", "aide:timeoutMs"],
    ["ext-output-schema", "aide:outputSchema"],
  ];
  for (const [elId, attr] of extBindings) {
    const el = $(elId);
    if (!el) continue;
    el.onchange = () => {
      if (!selected) return;
      const val = el.value.trim();
      modeling.updateProperties(selected, { [attr]: val || undefined });
    };
  }
  $("preview").disabled = false;
  if ($("export-svg")) {
    $("export-svg").onclick = async () => {
      try {
        const { svg } = await modeler.saveSVG();
        const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
        const link = h("a", {
          href: URL.createObjectURL(blob),
          download: path.replace(/.*\//, "").replace(/\.bpmn$/i, "") + ".svg",
        });
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1500);
        status("Exported vector SVG diagram.");
      } catch (error) {
        status("SVG export failed: " + error.message);
      }
    };
  }
  if ($("export-mermaid")) {
    $("export-mermaid").onclick = async () => {
      try {
        const { xml } = await modeler.saveXML({ format: true });
        const res = await api("/api/bpmn/convert", { mode: "mermaid", xml });
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(res.mermaid);
          status("Copied Mermaid flowchart to clipboard.");
        } else {
          status(res.mermaid);
        }
      } catch (error) {
        status("Mermaid export failed: " + error.message);
      }
    };
  }
  if ($("template-select")) {
    api("/api/bpmn/templates")
      .then((res) => {
        const groups = new Map();
        for (const t of res.templates ?? []) {
          const cat = t.category || "General";
          if (!groups.has(cat)) {
            const og = h("optgroup", { label: cat });
            groups.set(cat, og);
            $("template-select").append(og);
          }
          groups.get(cat).append(new Option(t.name, t.id));
        }
      })
      .catch(() => {});
    $("template-select").onchange = async () => {
      const id = $("template-select").value;
      $("template-select").value = "";
      if (!id || busy) return;
      if (changed && !window.confirm("Replace current unsaved diagram with template?")) {
        return;
      }
      try {
        const res = await api("/api/bpmn/convert", {
          mode: "template",
          id,
          agentId: agents[0] || "primary-agent",
        });
        await modeler.importXML(res.xml);
        changed = true;
        version++;
        canvas.zoom("fit-viewport", "auto");
        runLint();
        status(`Loaded template "${id}". Save BPMN to persist.`);
      } catch (error) {
        status("Template load failed: " + error.message);
      }
    };
  }
  if ($("diff-toggle") && $("diff-panel")) {
    let historyLoaded = false;
    const loadDiffHistory = async () => {
      if (historyLoaded) return;
      historyLoaded = true;
      try {
        const res = await api("/api/git/panel", {
          action: "fileHistory",
          file: path,
        });
        const sel = $("diff-ref");
        for (const [hash, author, when, subject] of res.history ?? []) {
          if (!hash) continue;
          const label = `${hash} · ${subject || "(no message)"} (${when || author || ""})`;
          sel.append(new Option(label, hash));
        }
      } catch {
        // Keep default HEAD option when repo has no commits or is outside git
      }
    };
    const clearDiff = () => {
      clearDiffOverlays();
      const pill = $("diff-summary");
      if (pill) pill.hidden = true;
      if ($("diff-list")) $("diff-list").replaceChildren();
      if ($("diff-status")) {
        $("diff-status").textContent =
          "Select a commit to compare against the current canvas.";
      }
    };
    $("diff-toggle").onclick = async () => {
      const panel = $("diff-panel");
      panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        await loadDiffHistory();
      }
    };
    $("diff-clear").onclick = clearDiff;
    $("diff-run").onclick = async () => {
      clearDiffOverlays();
      const ref = $("diff-ref")?.value || "HEAD";
      const statusEl = $("diff-status");
      const list = $("diff-list");
      const pill = $("diff-summary");
      try {
        const { xml } = await modeler.saveXML({ format: true });
        const diff = await api("/api/bpmn/diff", {
          filePath: path,
          ref,
          xml,
        });
        const s = diff.summary;
        if (diff.equal) {
          pill.hidden = false;
          pill.className = "lint-pill ok";
          pill.textContent = "Equal";
          statusEl.textContent = `No semantic changes vs ${diff.ref}.`;
          list.replaceChildren();
          return;
        }
        pill.hidden = false;
        pill.className = "lint-pill warn";
        pill.textContent = `+${s.addedNodes + s.addedEdges} / -${s.removedNodes + s.removedEdges} / ~${s.modifiedNodes + s.modifiedEdges}`;
        statusEl.textContent = `Compared current diagram against ${diff.ref}.`;
        const items = [];
        for (const n of diff.nodes ?? []) {
          if (n.change === "added" || n.change === "modified") {
            const el = elementRegistry.get(n.id);
            if (el) {
              const cls =
                n.change === "added"
                  ? "process-diff-added"
                  : "process-diff-modified";
              canvas.addMarker(n.id, cls);
              diffMarkedIds.push([n.id, cls]);
              const badge = h(
                "span",
                {
                  class:
                    "bpmn-overlay-badge " +
                    (n.change === "added"
                      ? "bpmn-overlay-diff-added"
                      : "bpmn-overlay-diff-modified"),
                  title: n.details?.join("; ") || n.change,
                },
                n.change === "added" ? "+" : "~",
              );
              diffOverlayIds.push(
                overlays.add(n.id, "aide-diff", {
                  position: { top: -10, left: -10 },
                  html: badge,
                }),
              );
            }
          }
          const sym = n.change === "added" ? "+" : n.change === "removed" ? "-" : "~";
          const extra = n.details?.length ? ` (${n.details.join("; ")})` : "";
          const label = `${sym} [${n.tag}] ${n.name || n.id}${extra}`;
          items.push(
            h(
              "li",
              { class: n.change },
              n.change === "removed"
                ? h("span", {}, label)
                : h(
                    "button",
                    { onclick: () => focusElement(n.id) },
                    label,
                  ),
            ),
          );
        }
        for (const e of diff.edges ?? []) {
          const sym = e.change === "added" ? "+" : e.change === "removed" ? "-" : "~";
          const extra = e.details?.length ? ` (${e.details.join("; ")})` : "";
          items.push(
            h(
              "li",
              { class: e.change },
              h(
                "span",
                {},
                `${sym} [sequenceFlow] ${e.source}→${e.target}${e.name ? ` "${e.name}"` : ""}${extra}`,
              ),
            ),
          );
        }
        list.replaceChildren(...items);
      } catch (error) {
        statusEl.textContent = "Diff failed: " + error.message;
        pill.hidden = true;
      }
    };
  }
  if ($("export-flow")) {
    $("export-flow").onclick = async () => {
      if (busy) return;
      if (changed) {
        status("Save the BPMN diagram first before converting to Flow YAML.");
        return;
      }
      try {
        const res = await api("/api/bpmn/convert", {
          mode: "import",
          filePath: path,
        });
        status(
          `Converted to ${res.outPath} (${res.nodes} nodes, ${res.edges} edges).`,
        );
      } catch (error) {
        status("Flow YAML conversion failed: " + error.message);
      }
    };
  }
  runLint();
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

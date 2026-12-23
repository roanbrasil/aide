import { api, h, toast } from "./ui.js";

/**
 * Initializes AIDE v1.0.0 IDE UX toolbar controls:
 * - Real Integrated Terminal with trust prompt (#66)
 * - Visual Rules, Skills & Hooks Editor (#127)
 * - Preferences & Multi-Language i18n (EN / PT-BR / ES / FR) (#69, #70)
 */
export function initIdeUx({ getEditor } = {}) {
  let locale = localStorage.getItem("aide.locale") || "en";
  let fontSize = Number(localStorage.getItem("aide.fontSize") || 13);
  let zeroEgress = localStorage.getItem("aide.zeroEgress") === "1";
  let terminalTrusted = sessionStorage.getItem("aide.terminal.trusted") === "1";
  const history = [];
  let histIdx = -1;

  const group = h("div", {
    id: "ide-ux-bar",
    style: "display:inline-flex;align-items:center;gap:5px;margin-left:6px;",
  });

  function applyPrefsToEditor() {
    const ed = getEditor?.();
    if (ed?.updateOptions) ed.updateOptions({ fontSize });
    document.documentElement.dataset.locale = locale;
    document.documentElement.dataset.zeroEgress = zeroEgress ? "1" : "0";
  }

  function openTerminalModal() {
    document.getElementById("aide-term-modal")?.remove();
    const outEl = h(
      "pre",
      {
        style:
          "margin:0;padding:10px;height:260px;overflow:auto;background:#0a0d12;color:#e5e7eb;font-size:12px;border-radius:8px;white-space:pre-wrap;",
      },
      terminalTrusted
        ? "AIDE Integrated Terminal ready (workspace trusted).\n"
        : "⚠ Workspace not yet trusted. Confirm trust to execute shell commands in this project.\n"
    );
    const cmdInput = h("input", {
      class: "input",
      style: "flex:1;font-family:monospace;",
      placeholder: "Enter command (e.g. git status, npm test, ls -la)...",
    });

    async function runCmd() {
      const cmd = cmdInput.value.trim();
      if (!cmd) return;
      if (!terminalTrusted) {
        const ok = window.confirm(
          "Trust this workspace and allow executing shell commands inside this project directory?"
        );
        if (!ok) return;
        terminalTrusted = true;
        sessionStorage.setItem("aide.terminal.trusted", "1");
      }
      history.push(cmd);
      histIdx = history.length;
      cmdInput.value = "";
      outEl.textContent += `\n$ ${cmd}\n`;
      try {
        const res = await api("/api/terminal/exec", { command: cmd, trusted: true }, "POST");
        if (res.blocked) outEl.textContent += `[BLOCKED] ${res.reason}\n`;
        else {
          if (res.stdout) outEl.textContent += res.stdout;
          if (res.stderr) outEl.textContent += res.stderr;
          outEl.textContent += `\n[exit ${res.exitCode} · ${res.durationMs}ms]\n`;
        }
      } catch (e) {
        outEl.textContent += `[error] ${e.message}\n`;
      }
      outEl.scrollTop = outEl.scrollHeight;
    }

    cmdInput.onkeydown = (e) => {
      if (e.key === "Enter") runCmd();
      else if (e.key === "ArrowUp" && history.length) {
        histIdx = Math.max(0, histIdx - 1);
        cmdInput.value = history[histIdx] || "";
      } else if (e.key === "ArrowDown" && history.length) {
        histIdx = Math.min(history.length, histIdx + 1);
        cmdInput.value = history[histIdx] || "";
      }
    };

    const modal = h(
      "div",
      {
        id: "aide-term-modal",
        style:
          "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;",
      },
      h(
        "div",
        {
          style:
            "width:min(780px,95vw);background:var(--panel,#171b24);border:1px solid var(--border,#2a3140);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px;",
        },
        h(
          "div",
          { style: "display:flex;justify-content:space-between;align-items:center;" },
          h("strong", {}, ">_ Integrated Project Terminal"),
          h("button", { class: "btn", onclick: () => modal.remove() }, "Close")
        ),
        outEl,
        h(
          "div",
          { style: "display:flex;gap:8px;" },
          cmdInput,
          h("button", { class: "btn primary", onclick: runCmd }, "Run")
        )
      )
    );
    document.body.appendChild(modal);
    cmdInput.focus();
  }

  async function openRulesModal() {
    document.getElementById("aide-rules-modal")?.remove();
    const { files = [] } = await api("/api/agent-context").catch(() => ({ files: [] }));
    const pathInput = h("input", {
      class: "input",
      value: files[0]?.relPath || ".aide/rules/project.md",
      style: "flex:1;font-family:monospace;",
      placeholder: "AGENTS.md, SKILL.md, .aide/rules/<name>.md, or .aide/hooks.json",
    });
    const textArea = h(
      "textarea",
      {
        style:
          "width:100%;height:260px;background:#0d1016;color:#e5e7eb;border:1px solid var(--border,#2a3140);border-radius:8px;padding:10px;font-family:monospace;font-size:12px;",
      },
      files[0]?.content || "# Project Rules\n\n- Keep changes tested and zero-egress.\n"
    );
    const select = h(
      "select",
      {
        style: "padding:5px 8px;border-radius:6px;background:var(--bg);color:var(--fg);border:1px solid var(--border);",
        onchange: () => {
          const found = files.find((f) => f.relPath === select.value);
          if (found) {
            pathInput.value = found.relPath;
            textArea.value = found.content;
          }
        },
      },
      ...files.map((f) => h("option", { value: f.relPath }, `${f.relPath} (${f.kind})`))
    );

    const saveBtn = h(
      "button",
      {
        class: "btn primary",
        onclick: async () => {
          try {
            await api("/api/agent-context", { relPath: pathInput.value.trim(), content: textArea.value }, "POST");
            toast(`Saved ${pathInput.value.trim()}`);
            modal.remove();
          } catch (e) {
            toast(`Save failed: ${e.message}`);
          }
        },
      },
      "Save Rule / Skill"
    );

    const modal = h(
      "div",
      {
        id: "aide-rules-modal",
        style:
          "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;",
      },
      h(
        "div",
        {
          style:
            "width:min(760px,95vw);background:var(--panel,#171b24);border:1px solid var(--border,#2a3140);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px;",
        },
        h(
          "div",
          { style: "display:flex;justify-content:space-between;align-items:center;" },
          h("strong", {}, "📜 Rules, Skills & Hooks Editor"),
          h("button", { class: "btn", onclick: () => modal.remove() }, "Close")
        ),
        files.length ? select : null,
        pathInput,
        textArea,
        h("div", { style: "display:flex;justify-content:flex-end;gap:8px;" }, saveBtn)
      )
    );
    document.body.appendChild(modal);
  }

  function openPrefsModal() {
    document.getElementById("aide-prefs-modal")?.remove();
    const langSel = h(
      "select",
      { style: "padding:6px 8px;border-radius:6px;background:var(--bg);color:var(--fg);border:1px solid var(--border);" },
      ...[
        ["en", "English (EN)"],
        ["pt-BR", "Português (PT-BR)"],
        ["es", "Español (ES)"],
        ["fr", "Français (FR)"],
      ].map(([code, label]) => h("option", { value: code, selected: locale === code }, label))
    );
    const fontInput = h("input", { type: "number", min: "11", max: "18", value: String(fontSize), class: "input", style: "width:90px;" });
    const zeroCheck = h("input", { type: "checkbox", checked: zeroEgress });

    const saveBtn = h(
      "button",
      {
        class: "btn primary",
        onclick: async () => {
          locale = langSel.value;
          fontSize = Math.max(11, Math.min(18, Number(fontInput.value) || 13));
          zeroEgress = zeroCheck.checked;
          localStorage.setItem("aide.locale", locale);
          localStorage.setItem("aide.fontSize", String(fontSize));
          localStorage.setItem("aide.zeroEgress", zeroEgress ? "1" : "0");
          applyPrefsToEditor();
          await api(`/api/i18n?locale=${encodeURIComponent(locale)}`).catch(() => {});
          toast(`Preferences saved (${locale}, ${fontSize}px${zeroEgress ? ", Zero-Egress" : ""})`);
          modal.remove();
        },
      },
      "Save Preferences"
    );

    const modal = h(
      "div",
      {
        id: "aide-prefs-modal",
        style:
          "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;",
      },
      h(
        "div",
        {
          style:
            "width:min(460px,95vw);background:var(--panel,#171b24);border:1px solid var(--border,#2a3140);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px;",
        },
        h(
          "div",
          { style: "display:flex;justify-content:space-between;align-items:center;" },
          h("strong", {}, "⚙ Studio Preferences & i18n"),
          h("button", { class: "btn", onclick: () => modal.remove() }, "Close")
        ),
        h("label", { style: "display:flex;justify-content:space-between;align-items:center;font-size:13px;" }, "Language", langSel),
        h("label", { style: "display:flex;justify-content:space-between;align-items:center;font-size:13px;" }, "Editor Font Size (px)", fontInput),
        h("label", { style: "display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;" }, zeroCheck, "Zero-Egress Local-Only Privacy Mode"),
        h("div", { style: "display:flex;justify-content:flex-end;gap:8px;" }, saveBtn)
      )
    );
    document.body.appendChild(modal);
  }

  group.append(
    h("button", { class: "btn", style: "font-size:11px;padding:3px 7px;", title: "Integrated Project Terminal (#66)", onclick: openTerminalModal }, ">_ Term"),
    h("button", { class: "btn", style: "font-size:11px;padding:3px 7px;", title: "Rules, Skills & Hooks Editor (#127)", onclick: openRulesModal }, "Rules"),
    h("button", { class: "btn", style: "font-size:11px;padding:3px 7px;", title: "Preferences & Language (EN/PT-BR/ES/FR) (#69/#70)", onclick: openPrefsModal }, "⚙ Prefs")
  );

  const toolbar = document.getElementById("toolbar");
  if (toolbar) toolbar.appendChild(group);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      for (const id of ["aide-term-modal", "aide-rules-modal", "aide-prefs-modal", "aide-dvr-modal"]) {
        document.getElementById(id)?.remove();
      }
    }
  });
  applyPrefsToEditor();
  return { openTerminalModal, openRulesModal, openPrefsModal };
}

import * as vscode from "vscode";
import path from "node:path";
import { spawnSync } from "node:child_process";

/**
 * AIDE VS Code Extension
 *
 * Bridges VS Code's native editor (LSP, DAP, Git, Terminal) with AIDE's
 * single git project model, inline policy diagnostics, eval runner, and
 * embedded AIDE Studio visual canvas webview.
 */
export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection("aide");
  context.subscriptions.push(diagnostics);

  const getRoot = (): string | undefined =>
    vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

  const refreshDiagnostics = async (): Promise<void> => {
    const root = getRoot();
    if (!root) return;
    try {
      const core = await import("@aide-ide/core");
      const project = core.loadAideProject(root);
      const res = core.runPolicyChecks(project);
      diagnostics.clear();

      const byFile = new Map<string, vscode.Diagnostic[]>();
      for (const d of res.diagnostics) {
        const abs = path.resolve(root, d.file);
        const line = Math.max(0, d.line - 1);
        const col = Math.max(0, d.column - 1);
        const sev =
          d.severity === "error"
            ? vscode.DiagnosticSeverity.Error
            : d.severity === "warning"
            ? vscode.DiagnosticSeverity.Warning
            : vscode.DiagnosticSeverity.Information;
        const diag = new vscode.Diagnostic(
          new vscode.Range(new vscode.Position(line, col), new vscode.Position(line, col + 20)),
          d.message,
          sev
        );
        diag.source = "AIDE";
        diag.code = d.ruleId;
        const list = byFile.get(abs) ?? [];
        list.push(diag);
        byFile.set(abs, list);
      }
      for (const [file, list] of byFile.entries()) {
        diagnostics.set(vscode.Uri.file(file), list);
      }
    } catch {
      // Workspace may not have aide.yaml yet
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("aide.openStudio", async () => {
      const root = getRoot();
      if (!root) {
        vscode.window.showWarningMessage("Open an AIDE workspace folder first.");
        return;
      }
      const studio = await import("@aide-ide/studio");
      const { url } = await studio.startStudioServer({ projectDir: root, port: 4310 });
      const panel = vscode.window.createWebviewPanel(
        "aideStudio",
        "AIDE Studio",
        vscode.ViewColumn.Beside,
        { enableScripts: true }
      );
      panel.webview.html = `<!DOCTYPE html><html><body style="margin:0;padding:0;height:100vh;overflow:hidden;">
        <iframe src="${url}" style="border:0;width:100%;height:100vh;"></iframe>
      </body></html>`;
    }),

    vscode.commands.registerCommand("aide.openChat", async () => {
      const root = getRoot();
      if (!root) {
        vscode.window.showWarningMessage("Open an AIDE workspace folder first.");
        return;
      }
      const panel = vscode.window.createWebviewPanel(
        "aideChat",
        "AIDE AI Chat",
        vscode.ViewColumn.Beside,
        { enableScripts: true, retainContextWhenHidden: true }
      );
      panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
        body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);background:var(--vscode-editor-background);margin:0;display:flex;flex-direction:column;height:100vh;}
        #log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;}
        .msg{padding:8px 10px;border-radius:6px;white-space:pre-wrap;font-size:13px;}
        .user{background:var(--vscode-input-background);align-self:flex-end;max-width:85%;}
        .assistant{background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-widget-border);max-width:95%;}
        .tool{font-size:11px;opacity:.75;}
        .error{color:var(--vscode-errorForeground);}
        #bar{display:flex;gap:6px;padding:8px;border-top:1px solid var(--vscode-widget-border);}
        textarea{flex:1;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border);padding:6px;resize:none;font-family:inherit;}
        button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;padding:6px 12px;cursor:pointer;}
      </style></head><body>
        <div id="log"><div class="tool">AIDE Chat — use #file:, #symbol:, #problems. Transcripts saved to .aide/runs/chat/.</div></div>
        <div id="bar"><textarea id="inp" rows="2" placeholder="Ask AIDE..."></textarea><button id="send">Send</button></div>
        <script>
          const vscode = acquireVsCodeApi();
          const log = document.getElementById("log");
          const inp = document.getElementById("inp");
          let currentEl = null;
          let sessionId = undefined;
          function add(cls, text){ const d=document.createElement("div"); d.className="msg "+cls; d.textContent=text; log.appendChild(d); log.scrollTop=log.scrollHeight; return d; }
          function send(){ const text=inp.value.trim(); if(!text) return; inp.value=""; add("user", text); currentEl=add("assistant",""); vscode.postMessage({type:"send", text, sessionId}); }
          document.getElementById("send").onclick = send;
          inp.onkeydown = (e) => { if(e.key==="Enter" && !e.shiftKey){ e.preventDefault(); send(); } };
          window.addEventListener("message", (e) => {
            const ev = e.data;
            if(ev.type==="session") sessionId = ev.sessionId;
            else if(ev.type==="delta" && currentEl){ currentEl.textContent += ev.text; log.scrollTop=log.scrollHeight; }
            else if(ev.type==="tool") add("tool", (ev.ok?"✓ ":"✗ ")+ev.name);
            else if(ev.type==="error") add("error", ev.message);
          });
        </script>
      </body></html>`;

      panel.webview.onDidReceiveMessage(async (msg: { type: string; text?: string; sessionId?: string }) => {
        if (msg.type !== "send" || !msg.text) return;
        try {
          const core = await import("@aide-ide/core");
          const project = core.loadAideProject(root);
          const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
          const activeFiles = activeFile ? [path.relative(root, activeFile).replace(/\\/g, "/")] : [];
          for await (const ev of core.streamAssistantChat(project, {
            message: msg.text,
            sessionId: msg.sessionId,
            activeFiles,
          })) {
            void panel.webview.postMessage(ev);
          }
        } catch (err) {
          void panel.webview.postMessage({ type: "error", message: (err as Error).message });
        }
      });
    }),

    vscode.commands.registerCommand("aide.runEvals", async () => {
      const root = getRoot();
      if (!root) return;
      const core = await import("@aide-ide/core");
      const project = core.loadAideProject(root);
      const res = await core.runEvalSuite(project);
      vscode.window.showInformationMessage(
        `AIDE Evals (${res.suiteId}): ${res.passed}/${res.total} passed (${Math.round(res.passRate * 100)}%)`
      );
    }),

    vscode.commands.registerCommand("aide.checkPolicies", async () => {
      await refreshDiagnostics();
      vscode.window.showInformationMessage("AIDE policy & guardrail check complete.");
    }),

    vscode.workspace.onDidSaveTextDocument(() => {
      void refreshDiagnostics();
    }),

    vscode.commands.registerCommand("aide.openMissionControl", async () => {
      const root = getRoot();
      if (!root) return vscode.window.showWarningMessage("Open an AIDE workspace folder first.");
      const studio = await import("@aide-ide/studio");
      const { url } = await studio.startStudioServer({ projectDir: root, port: 4310 });
      const panel = vscode.window.createWebviewPanel("aideMission", "AIDE Mission Control 3D", vscode.ViewColumn.Beside, { enableScripts: true });
      const sep = url.includes("?") ? "&" : "?";
      panel.webview.html = `<!DOCTYPE html><html><body style="margin:0;padding:0;height:100vh;overflow:hidden;"><iframe src="${url}${sep}workspace=mission" style="border:0;width:100%;height:100vh;"></iframe></body></html>`;
    }),

    vscode.commands.registerCommand("aide.openArenaLab", async () => {
      const root = getRoot();
      if (!root) return vscode.window.showWarningMessage("Open an AIDE workspace folder first.");
      const studio = await import("@aide-ide/studio");
      const { url } = await studio.startStudioServer({ projectDir: root, port: 4310 });
      const panel = vscode.window.createWebviewPanel("aideArena", "AIDE Arena & Intelligence Lab", vscode.ViewColumn.Beside, { enableScripts: true });
      const sep = url.includes("?") ? "&" : "?";
      panel.webview.html = `<!DOCTYPE html><html><body style="margin:0;padding:0;height:100vh;overflow:hidden;"><iframe src="${url}${sep}workspace=arena" style="border:0;width:100%;height:100vh;"></iframe></body></html>`;
    }),

    vscode.commands.registerCommand("aide.validateRust", async () => {
      const root = getRoot();
      if (!root) return vscode.window.showWarningMessage("Open an AIDE workspace folder first.");
      const res = spawnSync("aide", ["validate", "--project", root, "--json"], { encoding: "utf8", timeout: 10_000 });
      if (res.status === 0) {
        vscode.window.showInformationMessage("AIDE (Rust engine): Project manifest & schemas are VALID.");
      } else {
        const core = await import("@aide-ide/core");
        const fallback = core.validateAideProject(root);
        vscode.window.showInformationMessage(
          `AIDE Validation: ${fallback.valid ? "VALID" : `FAILED (${fallback.issues.length} issue(s))`}`
        );
      }
    }),

    vscode.languages.registerInlineCompletionItemProvider(
      { scheme: "file" },
      {
        async provideInlineCompletionItems(document, position, _ctx, token) {
          const root = getRoot();
          if (!root || token.isCancellationRequested) return [];
          const ac = new AbortController();
          token.onCancellationRequested(() => ac.abort());
          try {
            const core = await import("@aide-ide/core");
            const project = core.loadAideProject(root);
            const full = document.getText();
            const offset = document.offsetAt(position);
            const res = await core.requestInlineCompletion(project, {
              filePath: path.relative(root, document.uri.fsPath).replace(/\\/g, "/"),
              language: document.languageId,
              prefix: full.slice(Math.max(0, offset - 2500), offset),
              suffix: full.slice(offset, offset + 800),
              latencyBudgetMs: 300,
              signal: ac.signal,
            });
            if (!res.suggestion || res.cancelled) return [];
            return [new vscode.InlineCompletionItem(res.suggestion, new vscode.Range(position, position))];
          } catch {
            return [];
          }
        },
      }
    )
  );

  // VS Code Test Explorer integration for AIDE eval suites
  const testCtrl = vscode.tests.createTestController("aideEvals", "AIDE Evals");
  context.subscriptions.push(testCtrl);
  const populateEvalTests = async (): Promise<void> => {
    const root = getRoot();
    if (!root) return;
    try {
      const core = await import("@aide-ide/core");
      const project = core.loadAideProject(root);
      testCtrl.items.replace(
        project.evals.map((suite) =>
          testCtrl.createTestItem(suite.id, `${suite.name} (${suite.id})`, suite.filePath ? vscode.Uri.file(path.resolve(root, suite.filePath)) : undefined)
        )
      );
    } catch {
      // No valid project yet
    }
  };
  testCtrl.createRunProfile("Run AIDE Eval", vscode.TestRunProfileKind.Run, async (request, token) => {
    const root = getRoot();
    if (!root) return;
    const run = testCtrl.createTestRun(request);
    const core = await import("@aide-ide/core");
    const project = core.loadAideProject(root);
    const queue = request.include ?? Array.from(testCtrl.items).map(([, item]) => item);
    for (const item of queue) {
      if (token.isCancellationRequested) break;
      run.started(item);
      try {
        const res = await core.runEvalSuite(project, item.id);
        if (res.status === "passed" && !res.simulated) {
          run.passed(item, res.totalLatencyMs);
        } else {
          run.failed(item, new vscode.TestMessage(`${res.passed}/${res.total} passed${res.simulated ? " (simulated)" : ""}`), res.totalLatencyMs);
        }
      } catch (err) {
        run.errored(item, new vscode.TestMessage((err as Error).message));
      }
    }
    run.end();
  }, true);
  void populateEvalTests();

  void refreshDiagnostics();
}

export function deactivate(): void {
  // Cleanup handled by VS Code disposables
}

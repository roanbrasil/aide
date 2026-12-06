import * as vscode from "vscode";
import path from "node:path";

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
    })
  );

  void refreshDiagnostics();
}

export function deactivate(): void {
  // Cleanup handled by VS Code disposables
}

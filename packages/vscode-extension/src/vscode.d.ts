declare module "vscode" {
  export interface Disposable {
    dispose(): unknown;
  }
  export interface ExtensionContext {
    subscriptions: Disposable[];
  }
  export interface WorkspaceFolder {
    uri: { fsPath: string };
  }
  export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3,
  }
  export class Position {
    constructor(line: number, character: number);
  }
  export class Range {
    constructor(start: Position, end: Position);
  }
  export class Diagnostic {
    source?: string;
    code?: string;
    constructor(range: Range, message: string, severity?: DiagnosticSeverity);
  }
  export interface DiagnosticCollection extends Disposable {
    clear(): void;
    set(uri: unknown, diagnostics: Diagnostic[]): void;
  }
  export const Uri: {
    file(path: string): unknown;
  };
  export const workspace: {
    workspaceFolders?: WorkspaceFolder[];
    onDidSaveTextDocument(cb: () => void): Disposable;
  };
  export const languages: {
    createDiagnosticCollection(name: string): DiagnosticCollection;
  };
  export const commands: {
    registerCommand(id: string, cb: () => unknown): Disposable;
  };
  export const window: {
    showInformationMessage(msg: string): void;
    showWarningMessage(msg: string): void;
    createWebviewPanel(
      viewType: string,
      title: string,
      column: number,
      options: { enableScripts?: boolean }
    ): { webview: { html: string } };
  };
  export enum ViewColumn {
    One = 1,
    Beside = -2,
  }
}

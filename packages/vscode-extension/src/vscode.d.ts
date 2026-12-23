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
  export interface CancellationToken {
    isCancellationRequested: boolean;
    onCancellationRequested(cb: () => void): Disposable;
  }
  export class InlineCompletionItem {
    constructor(insertText: string, range?: Range);
  }
  export const languages: {
    createDiagnosticCollection(name: string): DiagnosticCollection;
    registerInlineCompletionItemProvider(
      selector: { scheme: string },
      provider: {
        provideInlineCompletionItems(
          document: { uri: { fsPath: string }; languageId: string; getText(range?: Range): string; offsetAt(pos: Position): number },
          position: Position,
          context: unknown,
          token: CancellationToken
        ): Promise<InlineCompletionItem[]>;
      }
    ): Disposable;
  };
  export const commands: {
    registerCommand(id: string, cb: () => unknown): Disposable;
  };
  export const window: {
    activeTextEditor?: { document: { uri: { fsPath: string } } };
    showInformationMessage(msg: string): void;
    showWarningMessage(msg: string): void;
    createWebviewPanel(
      viewType: string,
      title: string,
      column: number,
      options: { enableScripts?: boolean; retainContextWhenHidden?: boolean }
    ): {
      webview: {
        html: string;
        postMessage(message: unknown): Thenable<boolean> | Promise<boolean>;
        onDidReceiveMessage(cb: (message: any) => unknown): Disposable;
      };
    };
  };
  export enum ViewColumn {
    One = 1,
    Beside = -2,
  }
  export enum TestRunProfileKind {
    Run = 1,
    Debug = 2,
    Coverage = 3,
  }
  export class TestMessage {
    constructor(message: string);
  }
  export interface TestItem {
    id: string;
    label: string;
  }
  export interface TestItemCollection {
    replace(items: readonly TestItem[]): void;
    [Symbol.iterator](): Iterator<[string, TestItem]>;
  }
  export interface TestRunRequest {
    include?: readonly TestItem[];
  }
  export interface TestRun {
    started(test: TestItem): void;
    passed(test: TestItem, duration?: number): void;
    failed(test: TestItem, message: TestMessage, duration?: number): void;
    errored(test: TestItem, message: TestMessage, duration?: number): void;
    end(): void;
  }
  export interface TestController extends Disposable {
    items: TestItemCollection;
    createTestItem(id: string, label: string, uri?: unknown): TestItem;
    createRunProfile(
      label: string,
      kind: TestRunProfileKind,
      runHandler: (request: TestRunRequest, token: CancellationToken) => Thenable<void> | void,
      isDefault?: boolean
    ): Disposable;
    createTestRun(request: TestRunRequest): TestRun;
  }
  export const tests: {
    createTestController(id: string, label: string): TestController;
  };
}

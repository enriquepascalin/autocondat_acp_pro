/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

/* Minimal VS Code API surface used by the extension. Test-only. */

type Handler = (message: unknown) => void;

class FakeWebview {
  html = '';
  options: unknown = {};
  private handler: Handler | null = null;
  readonly sent: unknown[] = [];

  asWebviewUri(uri: { toString(): string }): { toString(): string } {
    return uri;
  }

  onDidReceiveMessage(handler: Handler) {
    this.handler = handler;
    return { dispose: () => { this.handler = null; } };
  }

  postMessage(message: unknown): Promise<boolean> {
    this.sent.push(message);
    return Promise.resolve(true);
  }

  async receive(message: unknown): Promise<void> {
    await this.handler?.(message);
  }
}

export class FakePanel {
  readonly webview = new FakeWebview();
  title: string;
  private disposeHandler: (() => void) | null = null;
  disposed = false;

  constructor(title: string) {
    this.title = title;
  }

  reveal(): void {}
  onDidDispose(handler: () => void) {
    this.disposeHandler = handler;
    return { dispose: () => { this.disposeHandler = null; } };
  }
  dispose(): void {
    this.disposed = true;
    this.disposeHandler?.();
  }
}

export const createdPanels: FakePanel[] = [];
export const registeredCommands = new Map<string, (...args: unknown[]) => unknown>();
export const statusItems: { text: string; command: string | undefined; shown: boolean }[] = [];
export const configuration = new Map<string, unknown>([
  ['agentCommand', '/bin/echo'],
  ['agentArgs', ['acp']],
  ['maxLiveSessions', 5],
  ['autoApprovePermissions', true],
  ['editorContext', 'off'],
  ['openOnStartup', true],
]);
export const workspaceState = new Map<string, unknown>();

export const Uri = {
  file: (fsPath: string) => ({ fsPath, scheme: 'file', path: fsPath, toString: () => `file://${fsPath}`, with: () => Uri.file(fsPath) }),
  parse: (value: string) => ({ fsPath: value, scheme: 'file', path: value, toString: () => value }),
  joinPath: (base: { toString(): string }, ...parts: string[]) => {
    const joined = [base.toString().replace(/\/$/, ''), ...parts].join('/');
    return { fsPath: joined, scheme: 'file', path: joined, toString: () => joined };
  },
};

export const workspace = {
  workspaceFolders: [{ uri: Uri.file('/workspace') }],
  getConfiguration: () => ({
    get: <T>(key: string, fallback: T): T => (configuration.get(key) as T) ?? fallback,
    update: async (key: string, value: unknown) => {
      configuration.set(key, value);
    },
  }),
  asRelativePath: (uri: { fsPath: string }) => uri.fsPath,
  openTextDocument: async () => ({}),
  fs: { readFile: async () => new Uint8Array() },
};

export const window = {
  createOutputChannel: () => ({ appendLine: () => undefined, show: () => undefined, dispose: () => undefined }),
  createStatusBarItem: () => {
    const item = { text: '', command: undefined as string | undefined, shown: false, show: () => { item.shown = true; }, dispose: () => undefined };
    statusItems.push(item);
    return item;
  },
  createWebviewPanel: (viewType: string, title: string) => {
    const panel = new FakePanel(title);
    createdPanels.push(panel);
    return panel;
  },
  registerWebviewViewProvider: () => ({ dispose: () => undefined }),
  createTreeView: () => ({ dispose: () => undefined }),
  showQuickPick: async () => undefined,
  showOpenDialog: async () => undefined,
  showInputBox: async () => undefined,
  showInformationMessage: async () => undefined,
  showWarningMessage: async () => undefined,
  showErrorMessage: async () => undefined,
  showTextDocument: async () => undefined,
  activeTextEditor: undefined,
  visibleTextEditors: [],
  onDidChangeActiveTextEditor: () => ({ dispose: () => undefined }),
  onDidChangeTextEditorSelection: () => ({ dispose: () => undefined }),
};

export enum ViewColumn { Active = -1 }
export enum StatusBarAlignment { Right = 2 }
export enum ConfigurationTarget { Global = 1 }
export enum ProgressLocation { Notification = 15 }

export class EventEmitter<T> {
  private handlers: ((value: T) => void)[] = [];
  readonly event = (handler: (value: T) => void) => {
    this.handlers.push(handler);
    return { dispose: () => undefined };
  };
  fire(value: T): void {
    this.handlers.forEach((handler) => handler(value));
  }
  dispose(): void {
    this.handlers = [];
  }
}

export class Range {
  constructor(
    readonly startLine: number,
    readonly startCharacter: number,
    readonly endLine: number,
    readonly endCharacter: number,
  ) {}
}

export class MarkdownString {
  supportThemeIcons = false;
  isTrusted = false;
  private readonly parts: string[] = [];
  appendMarkdown(value: string): this {
    this.parts.push(value);
    return this;
  }
}

export class ThemeIcon {}
export class ThemeColor {}
export class TreeItem {}


export const commands = {
  registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
    registeredCommands.set(id, handler);
    return { dispose: () => registeredCommands.delete(id) };
  },
  executeCommand: async () => undefined,
};

export const env = { clipboard: { writeText: async () => undefined } };

export const extensions = { getExtension: () => undefined };

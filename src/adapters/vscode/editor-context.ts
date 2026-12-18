/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import * as path from 'path';
import * as vscode from 'vscode';
import type { PromptPart } from '../../ports/agent-transport';

export type ContextMode = 'auto' | 'hint' | 'attach' | 'off';

export interface EditorSnapshot {
  readonly uri: vscode.Uri;
  readonly line: number;
  readonly selection?: string;
}

/**
 * Remembers the last real editor the user was in.
 *
 * `window.activeTextEditor` is `undefined` whenever a webview panel has focus -
 * which is exactly when the user clicks Send. Reading it at send time silently
 * loses all context, so the state is captured continuously instead.
 */
export class EditorContextTracker implements vscode.Disposable {
  private snapshot: EditorSnapshot | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly listeners: ((snapshot: EditorSnapshot | undefined) => void)[] = [];

  constructor() {
    const active = vscode.window.activeTextEditor;
    if (active) {
      this.capture(active);
    }
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor && editor.document.uri.scheme === 'file') {
          this.capture(editor);
          this.emit();
        }
      }),
      vscode.window.onDidChangeTextEditorSelection((event) => {
        if (event.textEditor.document.uri.scheme !== 'file') {
          return;
        }
        const previous = this.snapshot;
        const sameFile = previous?.uri.toString() === event.textEditor.document.uri.toString();
        const selected = event.textEditor.selection;
        if (!selected.isEmpty) {
          this.snapshot = {
            uri: event.textEditor.document.uri,
            line: selected.active.line + 1,
            selection: event.textEditor.document.getText(selected),
          };
        } else {
          this.snapshot = {
            uri: event.textEditor.document.uri,
            line: selected.active.line + 1,
            ...(sameFile && previous?.selection ? { selection: previous.selection } : {}),
          };
        }
        this.emit();
      }),
    );
  }

  current(): EditorSnapshot | undefined {
    return this.snapshot;
  }

  onChange(listener: (snapshot: EditorSnapshot | undefined) => void): vscode.Disposable {
    this.listeners.push(listener);
    return { dispose: () => { const i = this.listeners.indexOf(listener); if (i >= 0) this.listeners.splice(i, 1); } };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private capture(editor: vscode.TextEditor): void {
    this.snapshot = {
      uri: editor.document.uri,
      line: editor.selection.active.line + 1,
    };
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }
}

export interface EditorContextOptions {
  readonly mode: ContextMode;
  readonly maxFiles: number;
}

const relativeTo = (root: string | undefined, fsPath: string): string => {
  if (!root) {
    return fsPath;
  }
  const rel = path.relative(root, fsPath);
  return rel.startsWith('..') ? fsPath : rel;
};

/**
 * Turns the tracked editor state into ACP prompt parts.
 *
 * `auto`: note + every visible file as a resource link, plus the selection as
 * embedded text. `attach`: note + active file. `hint`: note only.
 */
export function buildEditorContext(
  snapshot: EditorSnapshot | undefined,
  options: EditorContextOptions,
): readonly PromptPart[] {
  if (options.mode === 'off' || !snapshot) {
    return [];
  }

  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const parts: PromptPart[] = [];

  const visible: vscode.Uri[] = [];
  for (const editor of vscode.window.visibleTextEditors) {
    if (editor.document.uri.scheme !== 'file') {
      continue;
    }
    if (!visible.some((known) => known.toString() === editor.document.uri.toString())) {
      visible.push(editor.document.uri);
    }
  }
  if (!visible.some((known) => known.toString() === snapshot.uri.toString())) {
    visible.unshift(snapshot.uri);
  }

  const note: string[] = [
    `[VS Code] Active file: ${relativeTo(root, snapshot.uri.fsPath)} (cursor at line ${snapshot.line}).`,
  ];
  if (visible.length > 1) {
    note.push(`Open editors: ${visible.map((uri) => relativeTo(root, uri.fsPath)).join(', ')}.`);
  }
  if (snapshot.selection) {
    note.push('The user selected part of that file; the selection is attached.');
  }
  parts.push({ type: 'text', text: note.join(' '), audience: 'assistant' });

  if (snapshot.selection) {
    parts.push({
      type: 'resource',
      uri: snapshot.uri.toString(),
      text: snapshot.selection,
      mimeType: 'text/plain',
    });
  }

  if (options.mode === 'auto' || options.mode === 'attach') {
    const targets = options.mode === 'auto' ? visible.slice(0, options.maxFiles) : [snapshot.uri];
    for (const uri of targets) {
      parts.push({
        type: 'resource_link',
        uri: uri.toString(),
        name: path.basename(uri.fsPath),
        mimeType: 'text/plain',
      });
    }
  }

  return parts;
}

/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import * as path from 'path';
import * as vscode from 'vscode';
import type { SessionId, TabId } from '../domain/ids';
import { asSessionId, asTabId } from '../domain/ids';
import { displayTitle, type SessionState } from '../domain/session';
import type { SessionNotification } from '../domain/notification';
import type { TabSink } from '../domain/tab';
import type { SessionRegistry } from './session-registry';
import type { SessionHost } from './session-host';
import type { PermissionRequest, PromptPart } from '../ports/agent-transport';
import type { Logger } from '../ports/agent-transport';
import type {
  AttachmentView,
  ChatMessageView,
  EditorStatusView,
  HostMessage,
  SessionView,
  ToolCallView,
  WebviewMessage,
} from '../ui/protocol';

interface Attachment {
  readonly id: string;
  readonly kind: 'file' | 'image';
  readonly label: string;
  readonly detail?: string;
  readonly part: PromptPart;
}

interface TabDeps extends TabCallbacks {
  readonly context: vscode.ExtensionContext;
  readonly registry: SessionRegistry;
  readonly host: SessionHost;
  readonly logger: Logger;
  readonly extensionUri: vscode.Uri;
  readonly editorContext: () => readonly PromptPart[];
  readonly autoApprove: () => boolean;
  readonly maxFiles: number;
  readonly onTabsChanged: () => void;
}

const toSessionView = (state: SessionState): SessionView => ({
  sessionId: state.id,
  title: displayTitle(state),
  agentName: state.agentName,
  cwd: state.cwd,
  config: state.config.map((option) => ({
    id: option.id,
    name: option.name,
    category: option.category,
    currentValue: option.currentValue,
    values: option.values,
  })),
});

/** One chat tab: a webview panel bound to exactly one session. */
export class ChatTab implements TabSink, vscode.Disposable {
  readonly id: TabId;
  private sessionId: SessionId | null = null;
  private readonly disposables: vscode.Disposable[] = [];
  private lastSession: SessionView | null = null;
  private pendingHistory: readonly ChatMessageView[] | null = null;
  private editorStatus: EditorStatusView | null = null;
  private thoughtId: string | null = null;
  private thoughtText = '';
  private readonly transcript: { role: string; text: string }[] = [];
  private readonly attachments: Attachment[] = [];
  private busy = false;
  private loading = false;
  private readonly replay: ChatMessageView[] = [];
  private assistantMessageId: string | null = null;
  private readonly assistantText = new Map<string, string>();
  private messageCounter = 0;

  constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly deps: TabDeps,
  ) {
    this.id = asTabId(`tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  }

  get boundSession(): SessionId | null {
    return this.sessionId;
  }

  mount(): void {
    this.panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.deps.extensionUri, 'dist')],
    };
    this.panel.webview.html = this.html(this.panel.webview);
    this.disposables.push(
      this.panel.webview.onDidReceiveMessage((message: WebviewMessage) => {
        void this.onMessage(message);
      }),
      this.panel.onDidDispose(() => {
        this.deps.registry.unbindTab(this.id);
        this.deps.onTabsChanged();
        this.dispose();
      }),
    );
  }

  // --- TabSink ------------------------------------------------------------

  deliver(notification: SessionNotification): void {
    const update = notification.payload as {
      sessionUpdate?: string;
      content?: { type?: string; text?: string };
      toolCallId?: string;
      title?: string;
      status?: string;
      locations?: { path: string; line?: number }[];
    };
    const kind = update?.sessionUpdate;

    switch (kind) {
      case 'agent_message_chunk': {
        const text = update.content?.type === 'text' ? update.content.text ?? '' : '';
        if (!text) {
          return;
        }
        if (this.loading) {
          this.appendReplay('assistant', text);
          return;
        }
        this.appendAssistantDelta(text);
        return;
      }
      case 'user_message_chunk': {
        const text = update.content?.type === 'text' ? update.content.text ?? '' : '';
        if (text) {
          this.appendReplay('user', text);
        }
        return;
      }
      case 'usage_update': {
        const used = typeof (update as { used?: number }).used === 'number' ? (update as { used: number }).used : 0;
        const size = typeof (update as { size?: number }).size === 'number' ? (update as { size: number }).size : 0;
        const cost = (update as { cost?: number }).cost;
        this.send({
          type: 'usage',
          usage: { used, size, ...(typeof cost === 'number' ? { cost } : {}) },
        });
        return;
      }

      case 'available_commands_update': {
        const commands = ((update as { availableCommands?: { name: string; description?: string }[] }).availableCommands ?? [])
          .map((command) => ({ name: command.name, ...(command.description ? { description: command.description } : {}) }));
        this.send({ type: 'commands', commands });
        return;
      }

      case 'tool_call':
      case 'tool_call_update': {
        // Replay floods `session/load` with every historical tool call; render
        // them only during a live turn (the agent is busy), never on load.
        if (!this.busy) {
          return;
        }
        const kind = typeof (update as { kind?: string }).kind === 'string' ? (update as { kind: string }).kind : undefined;
        const call: ToolCallView = {
          id: update.toolCallId ?? `tool_${this.messageCounter++}`,
          title: update.title ?? 'Tool call',
          status: (update.status as ToolCallView['status']) ?? 'running',
          ...(kind !== undefined ? { kind } : {}),
          locations: (update.locations ?? []).map((location) => ({
            path: location.path,
            ...(typeof location.line === 'number' ? { line: location.line } : {}),
          })),
        };
        this.send({ type: 'toolCall', call });
        return;
      }

      case 'agent_thought_chunk': {
        if (!this.busy) {
          return;
        }
        const chunk = update.content?.type === 'text' ? update.content.text ?? '' : '';
        if (this.thoughtId === null) {
          this.thoughtId = `thought_${Date.now()}_${this.messageCounter++}`;
          this.thoughtText = '';
        }
        this.thoughtText += chunk;
        this.send({ type: 'thought', thought: { id: this.thoughtId, text: this.thoughtText, streaming: true } });
        return;
      }
      default:
        return;
    }
  }

  // --- lifecycle ----------------------------------------------------------

  attachSession(state: SessionState): void {
    this.sessionId = state.id;
    this.panel.title = displayTitle(state);
    this.deps.registry.bindTab(this.id, state.id, this);
    this.deps.registry.focus(this.id);
    this.lastSession = toSessionView(state);
    this.send({ type: 'session', session: this.lastSession });
    this.send({ type: 'permissions', autoApprove: this.deps.autoApprove() });
    this.send({ type: 'attachments', attachments: this.attachmentViews() });
  }

  beginReplay(): void {
    this.loading = true;
    this.replay.length = 0;
  }

  endReplay(state: SessionState): void {
    this.loading = false;
    this.panel.title = displayTitle(state);
    this.pendingHistory = [...this.replay];
    this.lastSession = toSessionView(state);
    this.send({ type: 'history', messages: this.pendingHistory });
    this.send({ type: 'session', session: this.lastSession });
    this.replay.length = 0;
  }

  updateSessionView(state: SessionState): void {
    this.panel.title = displayTitle(state);
    this.lastSession = toSessionView(state);
    this.send({ type: 'session', session: this.lastSession });
  }

  refreshPermissions(): void {
    this.send({ type: 'permissions', autoApprove: this.deps.autoApprove() });
  }

  reveal(): void {
    this.panel.reveal(undefined, false);
  }

  /** Concatenated transcript for export. */
  exportTranscript(): string {
    return this.transcript
      .map((entry) => `### ${entry.role === 'user' ? 'User' : 'Assistant'}\n\n${entry.text}\n`)
      .join('\n');
  }

  /** Live editor state (active file + cursor) for the status footer. */
  setEditorStatus(status: EditorStatusView | null): void {
    this.editorStatus = status;
    this.send({ type: 'editorStatus', status });
  }

  addAttachments(attachments: readonly Attachment[]): void {
    this.attachments.push(...attachments);
    this.send({ type: 'attachments', attachments: this.attachmentViews() });
  }

  askPermission(request: PermissionRequest): void {
    this.send({
      type: 'notice',
      level: 'warn',
      text: `${request.title}: ${request.options.map((option) => option.name).join(' / ')}`,
    });
  }

  /** Close the tab; the panel's dispose path unbinds it from the registry. */
  close(): void {
    this.panel.dispose();
  }

  dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }

  // --- webview ------------------------------------------------------------

  private send(message: HostMessage): void {
    void this.panel.webview.postMessage(message);
  }

  private attachmentViews(): readonly AttachmentView[] {
    return this.attachments.map((attachment) => ({
      id: attachment.id,
      kind: attachment.kind,
      label: attachment.label,
      ...(attachment.detail ? { detail: attachment.detail } : {}),
    }));
  }

  private appendReplay(role: 'user' | 'assistant', text: string): void {
    const last = this.replay[this.replay.length - 1];
    if (last && last.role === role) {
      this.replay[this.replay.length - 1] = { ...last, text: last.text + text };
    } else {
      this.replay.push({
        id: `replay_${this.messageCounter++}`,
        role,
        text,
      });
    }
    const lastTranscript = this.transcript[this.transcript.length - 1];
    if (lastTranscript && lastTranscript.role === role) {
      lastTranscript.text += text;
    } else {
      this.transcript.push({ role, text });
    }
  }

  private appendAssistantDelta(delta: string): void {
    this.transcript.push({ role: 'assistant', text: delta });
    if (!this.assistantMessageId) {
      const id = `msg_${Date.now()}_${this.messageCounter++}`;
      this.assistantMessageId = id;
      this.assistantText.set(id, delta);
      this.send({ type: 'messageAppend', message: { id, role: 'assistant', text: delta, streaming: true } });
      return;
    }
    const id = this.assistantMessageId;
    const next = (this.assistantText.get(id) ?? '') + delta;
    this.assistantText.set(id, next);
    this.send({ type: 'messageDelta', id, text: next });
  }

  private endAssistant(): void {
    if (!this.assistantMessageId) {
      return;
    }
    const id = this.assistantMessageId;
    this.send({ type: 'messageEnd', id, text: this.assistantText.get(id) ?? '' });
    this.assistantMessageId = null;
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    this.send({ type: 'busy', busy });
  }

  private async onMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        // (Re)play the state the webview may have missed while loading: it is
        // authoritative and replacing is idempotent.
        if (this.pendingHistory) {
          this.send({ type: 'history', messages: this.pendingHistory });
        }
        if (this.lastSession) {
          this.send({ type: 'session', session: this.lastSession });
        }
        this.send({ type: 'permissions', autoApprove: this.deps.autoApprove() });
        this.send({ type: 'attachments', attachments: this.attachmentViews() });
        this.send({ type: 'editorStatus', status: this.editorStatus });
        return;
      case 'send':
        await this.handleSend(message.text);
        return;
      case 'cancel':
        await this.handleCancel();
        return;
      case 'setConfig':
        await this.handleSetConfig(message.configId, message.value);
        return;
      case 'pickFiles':
        await this.deps.onPickFiles?.(this);
        return;
      case 'removeAttachment':
        this.removeAttachment(message.id);
        return;
      case 'openLocation':
        await openLocation(message.path, message.line);
        return;
      case 'showSessions':
        await this.deps.onShowSessions?.(this);
        return;
      case 'rename':
        await this.deps.onRename?.(this);
        return;
      case 'togglePermissions':
        await this.deps.onTogglePermissions?.(this);
        return;
      case 'export':
        await this.deps.onExport?.(this);
        return;
      case 'newTab':
        await this.deps.onNewTab?.();
        return;
      default:
        return;
    }
  }

  private async handleSend(text: string): Promise<void> {
    if (!this.sessionId || this.busy) {
      return;
    }
    const trimmed = text.trim();
    if (!trimmed && this.attachments.length === 0) {
      return;
    }

    const userMessage: ChatMessageView = {
      id: `msg_${Date.now()}_${this.messageCounter++}`,
      role: 'user',
      text: trimmed,
    };
    this.send({ type: 'messageAppend', message: userMessage });
    this.setBusy(true);
    this.assistantMessageId = null;
    this.thoughtId = null;
    this.thoughtText = '';
    this.transcript.push({ role: 'user', text: trimmed });

    const parts: PromptPart[] = [
      ...this.deps.editorContext(),
      ...this.attachments.map((attachment) => attachment.part),
      ...(trimmed ? [{ type: 'text' as const, text: trimmed }] : []),
    ];

    try {
      const result = await this.deps.host.prompt(this.sessionId, parts);
      if (this.thoughtId !== null) {
        this.send({ type: 'thought', thought: { id: this.thoughtId, text: this.thoughtText, streaming: false } });
        this.thoughtId = null;
      }
      this.endAssistant();
      if (result.stopReason === 'cancelled') {
        this.send({ type: 'notice', level: 'info', text: 'Turn cancelled.' });
      }
    } catch (error) {
      this.endAssistant();
      this.send({
        type: 'notice',
        level: 'error',
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.setBusy(false);
      this.attachments.length = 0;
      this.send({ type: 'attachments', attachments: [] });
    }
  }

  private async handleCancel(): Promise<void> {
    if (this.sessionId && this.busy) {
      await this.deps.host.cancel(this.sessionId);
    }
  }

  private async handleSetConfig(configId: string, value: string): Promise<void> {
    if (!this.sessionId) {
      return;
    }
    try {
      const config = await this.deps.host.setConfigOption(this.sessionId, configId, value);
      const state = this.deps.registry.getSession(this.sessionId);
      if (state) {
        this.updateSessionView({ ...state, config });
      }
    } catch (error) {
      this.send({ type: 'notice', level: 'error', text: `Could not set ${configId}: ${String(error)}` });
    }
  }

  private removeAttachment(id: string): void {
    const index = this.attachments.findIndex((attachment) => attachment.id === id);
    if (index >= 0) {
      this.attachments.splice(index, 1);
      this.send({ type: 'attachments', attachments: this.attachmentViews() });
    }
  }

  private html(webview: vscode.Webview): string {
    // Cache-buster: VS Code can serve a stale webview.js after a reload, which
    // is why new UI appears "missing". Tie the asset URL to the extension version.
    const version = this.deps.context.extension.packageJSON.version ?? '0';
    const script = `${webview.asWebviewUri(vscode.Uri.joinPath(this.deps.extensionUri, 'dist', 'webview.js'))}?v=${version}`;
    const style = `${webview.asWebviewUri(vscode.Uri.joinPath(this.deps.extensionUri, 'dist', 'webview.css'))}?v=${version}`;
    const nonce = Math.random().toString(36).slice(2);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: https:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}';">
<link rel="stylesheet" href="${style}">
<title>ACP Chat</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}

export async function openLocation(filePath: string, line?: number): Promise<void> {
  try {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    const target = typeof line === 'number' && line > 0 ? line - 1 : 0;
    await vscode.window.showTextDocument(document, {
      preview: false,
      selection: new vscode.Range(target, 0, target, 0),
    });
  } catch {
    void vscode.window.showWarningMessage(`Could not open ${path.basename(filePath)}`);
  }
}

export interface TabCallbacks {
  readonly onPickFiles?: (tab: ChatTab) => Promise<void>;
  readonly onShowSessions?: (tab: ChatTab) => Promise<void>;
  readonly onRename?: (tab: ChatTab) => Promise<void>;
  readonly onTogglePermissions?: (tab: ChatTab) => Promise<void>;
  readonly onNewTab?: () => Promise<void>;
  readonly onExport?: (tab: ChatTab) => Promise<void>;
}

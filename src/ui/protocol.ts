/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Typed contract between the extension host and the chat webview.
 *
 * One file, both sides import it. No string literals scattered across the
 * codebase, no `any` on the boundary.
 */

export interface ConfigOptionView {
  readonly id: string;
  readonly name: string;
  readonly category: string | null;
  readonly currentValue: string | null;
  readonly values: readonly { readonly value: string; readonly name: string }[];
}

export interface SessionView {
  readonly sessionId: string;
  readonly title: string;
  readonly agentName: string;
  readonly cwd: string;
  readonly config: readonly ConfigOptionView[];
}

export interface AgentCommandView {
  readonly name: string;
  readonly description?: string;
}

export interface UsageView {
  readonly used: number;
  readonly size: number;
  readonly cost?: number;
}

export interface EditorStatusView {
  readonly path: string;
  readonly line: number;
  readonly openFiles: number;
}

export interface AttachmentView {
  readonly id: string;
  readonly kind: 'file' | 'image';
  readonly label: string;
  readonly detail?: string;
}

export type ToolCallStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface ToolCallView {
  readonly id: string;
  readonly title: string;
  readonly status: ToolCallStatus;
  readonly kind?: string;
  readonly locations: readonly { readonly path: string; readonly line?: number }[];
}

export interface ThoughtView {
  readonly id: string;
  readonly text: string;
  readonly streaming: boolean;
}

export type ChatRole = 'user' | 'assistant' | 'error';

export interface ChatMessageView {
  readonly id: string;
  readonly role: ChatRole;
  readonly text: string;
  readonly streaming?: boolean;
}

/** Extension -> webview. */
export type HostMessage =
  | { readonly type: 'boot'; readonly version: string; readonly autoApprove: boolean }
  | { readonly type: 'session'; readonly session: SessionView | null }
  | { readonly type: 'sessions'; readonly sessions: readonly { readonly sessionId: string; readonly title: string }[] }
  | { readonly type: 'history'; readonly messages: readonly ChatMessageView[] }
  | { readonly type: 'messageAppend'; readonly message: ChatMessageView }
  | { readonly type: 'messageDelta'; readonly id: string; readonly text: string }
  | { readonly type: 'messageEnd'; readonly id: string; readonly text: string }
  | { readonly type: 'toolCall'; readonly call: ToolCallView }
  | { readonly type: 'thought'; readonly thought: ThoughtView }
  | { readonly type: 'attachments'; readonly attachments: readonly AttachmentView[] }
  | { readonly type: 'permissions'; readonly autoApprove: boolean }
  | { readonly type: 'busy'; readonly busy: boolean }
  | { readonly type: 'usage'; readonly usage: UsageView }
  | { readonly type: 'commands'; readonly commands: readonly AgentCommandView[] }
  | { readonly type: 'editorStatus'; readonly status: EditorStatusView | null }
  | { readonly type: 'notice'; readonly level: 'info' | 'warn' | 'error'; readonly text: string };

/** Webview -> extension. */
export type WebviewMessage =
  | { readonly type: 'ready' }
  | { readonly type: 'send'; readonly text: string }
  | { readonly type: 'cancel' }
  | { readonly type: 'setConfig'; readonly configId: string; readonly value: string }
  | { readonly type: 'pickFiles' }
  | { readonly type: 'removeAttachment'; readonly id: string }
  | { readonly type: 'openLocation'; readonly path: string; readonly line?: number }
  | { readonly type: 'showSessions' }
  | { readonly type: 'rename' }
  | { readonly type: 'togglePermissions' }
  | { readonly type: 'export' }
  | { readonly type: 'newTab' };

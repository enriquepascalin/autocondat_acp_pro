/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

/** Ports: the only things `application` may depend on. */

export interface Logger {
  info(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, error?: unknown): void;
}

/** ACP content block, structurally (protocol §Prompt content). */
export type PromptPart =
  | { readonly type: 'text'; readonly text: string; readonly audience?: 'assistant' }
  | { readonly type: 'resource_link'; readonly uri: string; readonly name: string; readonly mimeType?: string }
  | { readonly type: 'resource'; readonly uri: string; readonly text: string; readonly mimeType?: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

export interface AgentProcessSpec {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Record<string, string>;
}

export interface InitializeResult {
  readonly agentName: string;
  readonly agentVersion: string;
  readonly supports: {
    readonly loadSession: boolean;
    readonly listSessions: boolean;
    readonly embeddedContext: boolean;
    readonly images: boolean;
  };
}

export interface RawSessionConfigOption {
  readonly id: string;
  readonly name: string;
  readonly category?: string | null;
  readonly currentValue?: string | null;
  readonly options?: readonly { readonly value: string; readonly name: string }[];
}

export interface NewSessionResult {
  readonly sessionId: string;
  readonly configOptions: readonly RawSessionConfigOption[];
  readonly title?: string | null;
}

export interface ListedSession {
  readonly sessionId: string;
  readonly title?: string | null;
  readonly updatedAt?: string | null;
  readonly cwd?: string | null;
}

export interface PromptResult {
  readonly stopReason: string;
}

export interface PermissionOption {
  readonly optionId: string;
  readonly name: string;
  readonly kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
}

export interface AgentTransport {
  initialize(): Promise<InitializeResult>;
  newSession(cwd: string): Promise<NewSessionResult>;
  loadSession(sessionId: string, cwd: string): Promise<NewSessionResult>;
  listSessions(cwd: string): Promise<readonly ListedSession[]>;
  prompt(sessionId: string, parts: readonly PromptPart[]): Promise<PromptResult>;
  cancel(sessionId: string): Promise<void>;
  setConfigOption(sessionId: string, configId: string, value: string): Promise<readonly RawSessionConfigOption[]>;
  respondPermission(requestId: string, optionId: string): void;
  onPermissionRequest(handler: (request: PermissionRequest) => void): void;
  onSessionUpdate(handler: (sessionId: string, update: unknown) => void): void;
  dispose(): Promise<void>;
}

export interface PermissionRequest {
  readonly requestId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly options: readonly PermissionOption[];
}

/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SessionId } from '../domain/ids';
import { asSessionId } from '../domain/ids';
import type { SessionNotification } from '../domain/notification';
import type { ConfigOption, SessionState } from '../domain/session';
import type { SessionRegistry } from './session-registry';
import type {
  AgentTransport,
  InitializeResult,
  ListedSession,
  NewSessionResult,
  PermissionRequest,
  PromptPart,
  PromptResult,
  RawSessionConfigOption,
} from '../ports/agent-transport';
import type { Logger } from '../ports/agent-transport';

export interface SessionHostOptions {
  readonly registry: SessionRegistry;
  readonly transport: AgentTransport;
  readonly logger: Logger;
  readonly autoApprove: () => boolean;
}

/** What the sessions tree needs from the host. */
export interface SessionsSource {
  listSessions(cwd: string): Promise<readonly ListedSession[]>;
}

export interface StartResult extends InitializeResult {}

const toConfigOptions = (raw: readonly RawSessionConfigOption[]): readonly ConfigOption[] =>
  raw.map((option) => ({
    id: option.id,
    name: option.name,
    category: option.category ?? null,
    currentValue: option.currentValue ?? null,
    values: (option.options ?? []).map((value) => ({ value: value.value, name: value.name })),
  }));

const toSessionState = (agentName: string, cwd: string, created: NewSessionResult): SessionState => ({
  id: asSessionId(created.sessionId),
  agentName,
  cwd,
  title: created.title ?? null,
  customTitle: null,
  config: toConfigOptions(created.configOptions),
  status: 'idle',
});

/**
 * Owns the single agent connection and translates ACP traffic into registry
 * state + routed notifications.
 *
 * Deliberately has no notion of tabs or UI: a session outlives every surface.
 */
export class SessionHost implements SessionsSource {
  private agentName = 'agent';
  private started = false;
  private readonly permissionHandlers: ((request: PermissionRequest) => void)[] = [];

  constructor(private readonly options: SessionHostOptions) {}

  async start(): Promise<StartResult> {
    this.options.transport.onSessionUpdate((sessionId, update) => {
      this.handleUpdate(sessionId, update);
    });
    this.options.transport.onPermissionRequest((request) => {
      if (this.options.autoApprove()) {
        this.options.logger.info('permission auto-approved', { sessionId: request.sessionId });
        this.options.transport.respondPermission(request.requestId, request.options[0]?.optionId ?? 'allow_once');
        return;
      }
      for (const handler of this.permissionHandlers) {
        handler(request);
      }
    });

    const info = await this.options.transport.initialize();
    this.agentName = info.agentName || this.agentName;
    this.started = true;
    this.options.logger.info('agent ready', { agent: info.agentName, version: info.agentVersion });
    return { ...info };
  }

  async createSession(cwd: string): Promise<SessionState> {
    this.assertStarted();
    const created = await this.options.transport.newSession(cwd);
    const state = toSessionState(this.agentName, cwd, created);
    this.options.registry.openSession(state);
    return state;
  }

  async loadSession(sessionId: string, cwd: string): Promise<SessionState> {
    this.assertStarted();
    const existing = this.options.registry.getSession(asSessionId(sessionId));
    if (existing) {
      return existing;
    }
    const loaded = await this.options.transport.loadSession(sessionId, cwd);
    const state = toSessionState(this.agentName, cwd, loaded);
    this.options.registry.openSession(state);
    return state;
  }

  listSessions(cwd: string): Promise<readonly ListedSession[]> {
    this.assertStarted();
    return this.options.transport.listSessions(cwd);
  }

  async prompt(sessionId: SessionId, parts: readonly PromptPart[]): Promise<PromptResult> {
    this.options.registry.updateSession(sessionId, { status: 'prompting' });
    try {
      return await this.options.transport.prompt(sessionId, parts);
    } finally {
      this.options.registry.updateSession(sessionId, { status: 'idle' });
    }
  }

  async cancel(sessionId: SessionId): Promise<void> {
    await this.options.transport.cancel(sessionId);
    this.options.registry.updateSession(sessionId, { status: 'idle' });
  }

  async setConfigOption(sessionId: SessionId, configId: string, value: string): Promise<readonly ConfigOption[]> {
    try {
      const raw = await this.options.transport.setConfigOption(sessionId, configId, value);
      const config = toConfigOptions(raw);
      if (config.length > 0) {
        this.options.registry.updateSession(sessionId, { config });
      }
      return config;
    } catch (error) {
      // The agent can advertise a model value it then refuses (for example the
      // free `opencode/x` twin of the paid `opencode-go/x`). Recover once by
      // matching the same model id under another provider.
      const corrected = this.correctValue(sessionId, configId, value);
      if (corrected === undefined) {
        throw error;
      }
      this.options.logger.warn('config value rejected, retrying with corrected provider', {
        configId,
        requested: value,
        corrected,
      });
      const raw = await this.options.transport.setConfigOption(sessionId, configId, corrected);
      const config = toConfigOptions(raw);
      if (config.length > 0) {
        this.options.registry.updateSession(sessionId, { config });
      }
      return config;
    }
  }

  /** Find an advertised value that differs only by its provider prefix. */
  private correctValue(sessionId: SessionId, configId: string, requested: string): string | undefined {
    const session = this.options.registry.getSession(sessionId);
    const option = session?.config.find((candidate) => candidate.id === configId);
    if (option === undefined) {
      return undefined;
    }
    const separator = requested.indexOf('/');
    if (separator < 0) {
      return undefined;
    }
    const modelId = requested.slice(separator + 1);
    const match = option.values.find((candidate) => {
      const candidateSeparator = candidate.value.indexOf('/');
      return candidateSeparator > 0 && candidate.value.slice(candidateSeparator + 1) === modelId;
    });
    return match?.value;
  }

  onPermissionRequest(handler: (request: PermissionRequest) => void): void {
    this.permissionHandlers.push(handler);
  }

  respondPermission(request: PermissionRequest, optionId: string): void {
    this.options.transport.respondPermission(request.requestId, optionId);
  }

  async dispose(): Promise<void> {
    await this.options.transport.dispose();
    this.started = false;
  }

  private handleUpdate(sessionId: string, update: unknown): void {
    const id = asSessionId(sessionId);
    const typed = update as { sessionUpdate?: string; title?: string | null; configOptions?: RawSessionConfigOption[] };

    if (typed?.sessionUpdate === 'session_info_update' && typeof typed.title === 'string') {
      this.options.registry.updateSession(id, { title: typed.title });
    }
    if (typed?.sessionUpdate === 'config_option_update' && Array.isArray(typed.configOptions)) {
      this.options.registry.updateSession(id, { config: toConfigOptions(typed.configOptions) });
    }
    if (typed?.sessionUpdate === 'usage_update') {
      const usageUpdate = update as { used?: number; size?: number; cost?: number };
      if (typeof usageUpdate.used === 'number' && typeof usageUpdate.size === 'number') {
        this.options.registry.updateSession(id, {
          usage: {
            used: usageUpdate.used,
            size: usageUpdate.size,
            ...(typeof usageUpdate.cost === 'number' ? { cost: usageUpdate.cost } : {}),
          },
        });
      }
    }

    const notification: SessionNotification = {
      sessionId: id,
      kind: typed?.sessionUpdate ?? 'unknown',
      payload: update,
    };
    const result = this.options.registry.route(notification);
    if (result.orphaned) {
      this.options.logger.warn('notification for unbound session', { sessionId });
    }
  }

  private assertStarted(): void {
    if (!this.started) {
      throw new Error('Agent is not connected yet.');
    }
  }

}

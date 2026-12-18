/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * ACP (Agent Client Protocol) transport adapter.
 *
 * Spawns the agent executable, speaks newline-delimited JSON-RPC 2.0 over its
 * stdio and maps protocol payloads onto the `AgentTransport` port.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type {
  AgentProcessSpec,
  AgentTransport,
  InitializeResult,
  ListedSession,
  Logger,
  NewSessionResult,
  PermissionOption,
  PermissionRequest,
  PromptPart,
  PromptResult,
  RawSessionConfigOption,
} from '../../ports/agent-transport';
import { JsonRpcConnection } from './jsonrpc';

/**
 * A turn can stream `session/update` notifications for a very long time before
 * the final response arrives. The deadline is therefore idle-based (re-armed by
 * every inbound frame), not a one-shot from send time, with a hard ceiling.
 */
const TURN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const TURN_ABSOLUTE_TIMEOUT_MS = 24 * 60 * 60 * 1000;
/** Grace period between SIGTERM and SIGKILL. */
const KILL_GRACE_MS = 2_000;

const PERMISSION_KINDS = ['allow_once', 'allow_always', 'reject_once', 'reject_always'] as const;
type PermissionKind = (typeof PERMISSION_KINDS)[number];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const asNullableString = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

const asBoolean = (value: unknown): boolean => value === true;

const asArray = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Normalise a possibly-missing permission kind to `allow_once`. */
const asPermissionKind = (value: unknown): PermissionKind =>
  typeof value === 'string' && (PERMISSION_KINDS as readonly string[]).includes(value)
    ? (value as PermissionKind)
    : 'allow_once';

/** Map `configOptions`, guaranteeing `options: []` on every entry. */
const mapConfigOptions = (value: unknown): readonly RawSessionConfigOption[] =>
  asArray(value).flatMap((entry): RawSessionConfigOption[] => {
    if (!isRecord(entry)) {
      return [];
    }
    const id = asString(entry.id);
    const name = asString(entry.name);
    if (id === undefined || name === undefined) {
      return [];
    }
    const options = asArray(entry.options).flatMap(
      (option): { value: string; name: string }[] => {
        if (!isRecord(option)) {
          return [];
        }
        const optionValue = asString(option.value);
        const optionName = asString(option.name);
        if (optionValue === undefined || optionName === undefined) {
          return [];
        }
        return [{ value: optionValue, name: optionName }];
      },
    );
    return [
      {
        id,
        name,
        category: asNullableString(entry.category),
        currentValue: asNullableString(entry.currentValue),
        options,
      },
    ];
  });

const mapInitializeResult = (raw: unknown): InitializeResult => {
  const result = isRecord(raw) ? raw : {};
  const agentInfo = isRecord(result.agentInfo) ? result.agentInfo : {};
  const agentCapabilities = isRecord(result.agentCapabilities) ? result.agentCapabilities : {};
  const sessionCapabilities = isRecord(result.sessionCapabilities) ? result.sessionCapabilities : {};
  const promptCapabilities = isRecord(result.promptCapabilities) ? result.promptCapabilities : {};

  return {
    agentName: asString(agentInfo.name) ?? 'unknown',
    agentVersion: asString(agentInfo.version) ?? 'unknown',
    supports: {
      loadSession: asBoolean(agentCapabilities.loadSession),
      listSessions: asBoolean(sessionCapabilities.list),
      embeddedContext: asBoolean(promptCapabilities.embeddedContext),
      images: asBoolean(promptCapabilities.image),
    },
  };
};

const mapSessionResult = (raw: unknown): NewSessionResult => {
  const result = isRecord(raw) ? raw : {};
  const sessionId = asString(result.sessionId);
  if (sessionId === undefined) {
    throw new Error('ACP session response did not include a sessionId');
  }
  return {
    sessionId,
    configOptions: mapConfigOptions(result.configOptions),
    title: asNullableString(result.title),
  };
};

const mapListedSessions = (value: unknown): readonly ListedSession[] =>
  asArray(value).flatMap((entry): ListedSession[] => {
    if (!isRecord(entry)) {
      return [];
    }
    const sessionId = asString(entry.sessionId);
    if (sessionId === undefined) {
      return [];
    }
    return [
      {
        sessionId,
        title: asNullableString(entry.title),
        updatedAt: asNullableString(entry.updatedAt),
        cwd: asNullableString(entry.cwd),
      },
    ];
  });

const mapPermissionRequest = (params: unknown, requestId: string): PermissionRequest => {
  const payload = isRecord(params) ? params : {};
  const toolCall = isRecord(payload.toolCall) ? payload.toolCall : {};
  const options = asArray(payload.options).flatMap((entry): PermissionOption[] => {
    if (!isRecord(entry)) {
      return [];
    }
    const optionId = asString(entry.optionId);
    const name = asString(entry.name);
    if (optionId === undefined || name === undefined) {
      return [];
    }
    return [{ optionId, name, kind: asPermissionKind(entry.kind) }];
  });

  return {
    requestId,
    sessionId: asString(payload.sessionId) ?? '',
    title: asString(toolCall.title) ?? 'Permission required',
    options,
  };
};

class AcpTransport implements AgentTransport {
  private permissionHandler: ((request: PermissionRequest) => void) | undefined;
  private sessionUpdateHandler: ((sessionId: string, update: unknown) => void) | undefined;
  private readonly pendingPermissions = new Map<string, (result: unknown) => void>();

  constructor(
    private readonly connection: JsonRpcConnection,
    private readonly child: ChildProcess,
    private readonly logger: Logger,
  ) {
    this.connection.onRequest((method, params, id) => this.handleServerRequest(method, params, id));
    this.connection.onNotification((method, params) => this.handleNotification(method, params));
  }

  async initialize(): Promise<InitializeResult> {
    const raw = await this.connection.request<unknown>('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'acp-client-pro', version: '0.1.0' },
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
    });
    return mapInitializeResult(raw);
  }

  async newSession(cwd: string): Promise<NewSessionResult> {
    const raw = await this.connection.request<unknown>('session/new', { cwd, mcpServers: [] });
    return mapSessionResult(raw);
  }

  async loadSession(sessionId: string, cwd: string): Promise<NewSessionResult> {
    // `session/load` echoes config options but does NOT include a sessionId;
    // the caller already knows it, so it is passed through, not parsed.
    // Replaying a long session can stream many updates before the response;
    // allow up to 30 minutes rather than the default 2.
    const raw = await this.connection.request<unknown>(
      'session/load',
      { sessionId, cwd, mcpServers: [] },
      { idleTimeoutMs: TURN_IDLE_TIMEOUT_MS, absoluteTimeoutMs: TURN_ABSOLUTE_TIMEOUT_MS },
    );
    const result = isRecord(raw) ? raw : {};
    return {
      sessionId,
      configOptions: mapConfigOptions(result.configOptions),
      title: asNullableString(result.title) ?? null,
    };
  }

  async listSessions(cwd: string): Promise<readonly ListedSession[]> {
    const raw = await this.connection.request<unknown>('session/list', { cwd });
    return mapListedSessions(isRecord(raw) ? raw.sessions : undefined);
  }

  async prompt(sessionId: string, parts: readonly PromptPart[]): Promise<PromptResult> {
    // A prompt can legitimately run for many minutes and streams `session/update`
    // throughout; give it an idle-based deadline with a hard ceiling instead of
    // a one-shot timer that kills long turns client-side.
    const raw = await this.connection.request<unknown>(
      'session/prompt',
      { sessionId, prompt: parts },
      { idleTimeoutMs: TURN_IDLE_TIMEOUT_MS, absoluteTimeoutMs: TURN_ABSOLUTE_TIMEOUT_MS },
    );
    return { stopReason: asString(isRecord(raw) ? raw.stopReason : undefined) ?? 'unknown' };
  }

  async cancel(sessionId: string): Promise<void> {
    try {
      this.connection.notify('session/cancel', { sessionId });
    } catch (error) {
      this.logger.warn('session/cancel failed', { sessionId, error: describeError(error) });
    }
  }

  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<readonly RawSessionConfigOption[]> {
    const raw = await this.connection.request<unknown>('session/set_config_option', {
      sessionId,
      configId,
      value,
    });
    return mapConfigOptions(isRecord(raw) ? raw.configOptions : undefined);
  }

  respondPermission(requestId: string, optionId: string): void {
    const resolve = this.pendingPermissions.get(requestId);
    if (!resolve) {
      this.logger.warn('respondPermission called for an unknown request', { requestId });
      return;
    }
    this.pendingPermissions.delete(requestId);
    resolve({ outcome: { outcome: 'selected', optionId } });
  }

  onPermissionRequest(handler: (request: PermissionRequest) => void): void {
    this.permissionHandler = handler;
  }

  onSessionUpdate(handler: (sessionId: string, update: unknown) => void): void {
    this.sessionUpdateHandler = handler;
  }

  async dispose(): Promise<void> {
    this.connection.close('transport disposed');
    this.settlePendingPermissions({ outcome: { outcome: 'cancelled' } });
    await this.stopProcess();
  }

  private handleNotification(method: string, params: unknown): void {
    if (method !== 'session/update') {
      return;
    }
    const payload = isRecord(params) ? params : {};
    const sessionId = asString(payload.sessionId);
    if (sessionId === undefined) {
      return;
    }
    this.sessionUpdateHandler?.(sessionId, payload.update);
  }

  /**
   * Bridge peer requests onto the transport API.
   *
   * Permission requests stay unresolved on purpose: the UI answers later via
   * `respondPermission`, which resolves the promise and lets the JSON-RPC layer
   * emit the response.
   */
  private handleServerRequest(method: string, params: unknown, id: string): Promise<unknown> {
    if (method !== 'session/request_permission') {
      this.logger.warn('unhandled ACP server request', { method });
      return Promise.resolve(null);
    }

    const handler = this.permissionHandler;
    if (!handler) {
      this.logger.warn('permission request received without a handler', { requestId: id });
      return Promise.resolve({ outcome: { outcome: 'cancelled' } });
    }

    const request = mapPermissionRequest(params, id);
    return new Promise<unknown>((resolve) => {
      this.pendingPermissions.set(id, resolve);
      try {
        handler(request);
      } catch (error) {
        this.pendingPermissions.delete(id);
        this.logger.error('permission handler threw', error);
        resolve({ outcome: { outcome: 'cancelled' } });
      }
    });
  }

  private settlePendingPermissions(result: unknown): void {
    for (const resolve of this.pendingPermissions.values()) {
      resolve(result);
    }
    this.pendingPermissions.clear();
  }

  /** SIGTERM, then SIGKILL after a grace period. */
  private async stopProcess(): Promise<void> {
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null) {
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const settle = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(forceKill);
        resolve();
      };

      const forceKill = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Process already gone.
        }
      }, KILL_GRACE_MS);

      child.once('exit', settle);
      child.once('close', settle);

      try {
        child.kill('SIGTERM');
      } catch {
        settle();
      }
    });
  }
}

export function spawnAcpTransport(spec: AgentProcessSpec, logger: Logger): AgentTransport {
  const child = spawn(spec.command, [...spec.args], {
    cwd: spec.cwd,
    env: { ...process.env, ...spec.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const connection = new JsonRpcConnection({
    write: (line) => {
      child.stdin?.write(`${line}\n`);
    },
  });

  if (child.stdout) {
    createInterface({ input: child.stdout }).on('line', (line) => {
      connection.handleLine(line);
    });
  }

  if (child.stderr) {
    createInterface({ input: child.stderr }).on('line', (line) => {
      logger.info('agent stderr', { line });
    });
  }

  let ended = false;
  const finish = (reason: string, data: Record<string, unknown>): void => {
    if (ended) {
      return;
    }
    ended = true;
    logger.error(reason, data);
    connection.close(reason);
  };

  child.on('error', (error) => {
    finish('agent process error', { error: describeError(error) });
  });
  child.on('exit', (code, signal) => {
    finish(`agent process exited (code=${code ?? 'none'}, signal=${signal ?? 'none'})`, {
      code,
      signal,
    });
  });
  child.on('close', (code, signal) => {
    finish(`agent process closed (code=${code ?? 'none'}, signal=${signal ?? 'none'})`, {
      code,
      signal,
    });
  });

  return new AcpTransport(connection, child, logger);
}

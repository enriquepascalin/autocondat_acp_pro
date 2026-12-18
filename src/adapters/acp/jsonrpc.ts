/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Minimal newline-delimited JSON-RPC 2.0 connection.
 *
 * Framing is deliberately outside this class: `write` receives one serialized
 * JSON document per call and the sink is responsible for appending the line
 * terminator (the ACP transport writes to `child.stdin` with `"\n"`).
 */

export interface JsonRpcWriter {
  /** Write one serialized JSON document. Must not append framing. */
  readonly write: (line: string) => void;
}

type JsonRpcId = string | number;

/**
 * Deadline configuration for a request.
 *
 * A plain number is the legacy one-shot timeout (unchanged). The object form
 * enables an idle-based deadline for long-running turns: the timer is re-armed
 * on every incoming frame, so a turn that streams `session/update` for hours
 * stays alive while a genuinely stalled agent is rejected.
 */
export type RequestTimeout =
  | number
  | {
      /** One-shot deadline from send time (legacy behaviour). */
      readonly timeoutMs?: number;
      /** Re-arm on every incoming frame. */
      readonly idleTimeoutMs?: number;
      /** Hard ceiling regardless of activity. */
      readonly absoluteTimeoutMs?: number;
    };

interface PendingRequest {
  readonly method: string;
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  readonly startedAt: number;
  readonly idleTimeoutMs?: number;
  readonly absoluteTimeoutMs?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Best-effort human readable message for an unknown thrown value. */
const describeError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
};

/** Describe a JSON-RPC `error` member (`{code, message}`). */
const describeRpcError = (error: unknown): string => {
  if (isRecord(error) && typeof error.message === 'string') {
    const code = typeof error.code === 'number' ? ` (code ${error.code})` : '';
    return `${error.message}${code}`;
  }
  return describeError(error);
};

export class JsonRpcConnection {
  private readonly pending = new Map<string, PendingRequest>();
  private readonly notificationHandlers: Array<(method: string, params: unknown) => void> = [];
  private readonly closeHandlers: Array<(reason: string) => void> = [];
  private requestHandler:
    | ((method: string, params: unknown, id: string) => Promise<unknown>)
    | undefined;
  private nextId = 1;
  private closed = false;
  private closeReason: string | null = null;

  constructor(private readonly writer: JsonRpcWriter) {}

  get isClosed(): boolean {
    return this.closed;
  }

  /**
   * Send a request and resolve with its result.
   *
   * Each request gets its own timer so a slow call (for example a long
   * `session/prompt`) cannot be killed by an unrelated request's deadline.
   */
  request<T>(method: string, params: unknown, timeout: RequestTimeout = 120_000): Promise<T> {
    if (this.closed) {
      return Promise.reject(
        new Error(`JSON-RPC connection is closed: ${this.closeReason ?? 'unknown reason'}`),
      );
    }

    const options = typeof timeout === 'number' ? { timeoutMs: timeout } : timeout;
    const timeoutMs = options.timeoutMs ?? 120_000;
    const idleTimeoutMs = options.idleTimeoutMs;
    const absoluteTimeoutMs = options.absoluteTimeoutMs;

    return new Promise<T>((resolve, reject) => {
      const id = this.nextId++;
      const key = String(id);

      const pending: PendingRequest = {
        method,
        resolve: (result) => resolve(result as T),
        reject,
        timer: undefined as unknown as ReturnType<typeof setTimeout>,
        startedAt: Date.now(),
        ...(idleTimeoutMs !== undefined ? { idleTimeoutMs } : {}),
        ...(absoluteTimeoutMs !== undefined ? { absoluteTimeoutMs } : {}),
      };

      this.pending.set(key, pending);

      if (idleTimeoutMs !== undefined) {
        this.armIdleTimer(key, pending);
      } else {
        this.armTimer(key, pending, timeoutMs);
      }

      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.send({ jsonrpc: '2.0', method, params });
  }

  /** Register the handler for requests initiated by the peer. */
  onRequest(handler: (method: string, params: unknown, id: string) => Promise<unknown>): void {
    this.requestHandler = handler;
  }

  onNotification(handler: (method: string, params: unknown) => void): void {
    this.notificationHandlers.push(handler);
  }

  onClose(handler: (reason: string) => void): void {
    if (this.closed) {
      handler(this.closeReason ?? 'closed');
      return;
    }
    this.closeHandlers.push(handler);
  }

  /** Feed one incoming line (without its terminator). Never throws. */
  handleLine(line: string): void {
    // Any inbound frame proves the peer is alive: re-arm idle timers and
    // enforce absolute deadlines before doing anything else.
    this.touch();

    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Malformed frame: drop it rather than killing the connection.
      return;
    }

    if (!isRecord(parsed)) {
      return;
    }

    const method = parsed.method;
    const id = parsed.id;

    if (typeof method === 'string') {
      if (typeof id === 'string' || typeof id === 'number') {
        void this.dispatchRequest(method, parsed.params, id);
      } else {
        this.dispatchNotification(method, parsed.params);
      }
      return;
    }

    if (typeof id === 'string' || typeof id === 'number') {
      this.handleResponse(parsed);
    }
  }

  /** Mark the connection closed and reject every in-flight request. */
  close(reason: string): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.closeReason = reason;

    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const request of pending) {
      clearTimeout(request.timer);
      request.reject(new Error(`JSON-RPC connection closed: ${reason}`));
    }

    for (const handler of this.closeHandlers) {
      try {
        handler(reason);
      } catch {
        // A bad close listener must not prevent the rest from running.
      }
    }
    this.closeHandlers.length = 0;
  }

  private send(message: Record<string, unknown>): void {
    if (this.closed) {
      return;
    }
    try {
      this.writer.write(JSON.stringify(message));
    } catch (error) {
      this.close(`write failed: ${describeError(error)}`);
    }
  }

  private armTimer(key: string, pending: PendingRequest, timeoutMs: number): void {
    pending.timer = setTimeout(() => {
      if (!this.pending.delete(key)) {
        return;
      }
      pending.reject(new Error(`JSON-RPC request timed out after ${timeoutMs}ms: ${pending.method}`));
    }, timeoutMs);
  }

  private armIdleTimer(key: string, pending: PendingRequest): void {
    const idleTimeoutMs = pending.idleTimeoutMs ?? 120_000;
    pending.timer = setTimeout(() => {
      if (!this.pending.delete(key)) {
        return;
      }
      pending.reject(
        new Error(`JSON-RPC request idle-timed out after ${idleTimeoutMs}ms: ${pending.method}`),
      );
    }, idleTimeoutMs);
  }

  /**
   * Called on every inbound frame: reject any request that has exceeded its
   * absolute deadline, and re-arm the idle timer of the rest.
   */
  private touch(): void {
    if (this.pending.size === 0) {
      return;
    }
    const now = Date.now();
    for (const [key, pending] of this.pending) {
      if (
        pending.absoluteTimeoutMs !== undefined &&
        now - pending.startedAt > pending.absoluteTimeoutMs
      ) {
        this.pending.delete(key);
        clearTimeout(pending.timer);
        pending.reject(
          new Error(
            `JSON-RPC request exceeded absolute timeout after ${pending.absoluteTimeoutMs}ms: ${pending.method}`,
          ),
        );
        continue;
      }
      if (pending.idleTimeoutMs !== undefined) {
        clearTimeout(pending.timer);
        this.armIdleTimer(key, pending);
      }
    }
  }

  private handleResponse(message: Record<string, unknown>): void {
    const key = String(message.id);
    const pending = this.pending.get(key);
    if (!pending) {
      // Late response for a timed-out request (or an unknown id).
      return;
    }
    this.pending.delete(key);
    clearTimeout(pending.timer);

    if (message.error !== undefined && message.error !== null) {
      pending.reject(
        new Error(`JSON-RPC error for ${pending.method}: ${describeRpcError(message.error)}`),
      );
      return;
    }

    pending.resolve(message.result);
  }

  private async dispatchRequest(method: string, params: unknown, id: JsonRpcId): Promise<void> {
    const handler = this.requestHandler;
    if (!handler) {
      this.send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `No handler registered for ${method}` },
      });
      return;
    }

    try {
      const result = await handler(method, params, String(id));
      this.send({ jsonrpc: '2.0', id, result: result ?? null });
    } catch (error) {
      this.send({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: describeError(error) },
      });
    }
  }

  private dispatchNotification(method: string, params: unknown): void {
    for (const handler of this.notificationHandlers) {
      try {
        handler(method, params);
      } catch {
        // One listener throwing must not break the others.
      }
    }
  }
}

/*
 * Copyright 2026 Enrique Pascalin <enrique.pascalin@proton.me>
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { JsonRpcConnection } from '../../src/adapters/acp/jsonrpc';

interface SentMessage {
  readonly jsonrpc?: string;
  readonly id?: string | number;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string };
}

interface Harness {
  readonly connection: JsonRpcConnection;
  readonly lines: string[];
  readonly parsed: () => SentMessage[];
}

const createHarness = (): Harness => {
  const lines: string[] = [];
  const connection = new JsonRpcConnection({ write: (line) => lines.push(line) });
  return {
    connection,
    lines,
    parsed: () => lines.map((line) => JSON.parse(line) as SentMessage),
  };
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('JsonRpcConnection', () => {
  it('correlates a response with its request id', async () => {
    const { connection, parsed } = createHarness();

    const pending = connection.request<string>('ping', { n: 1 });
    const [request] = parsed();
    expect(request?.method).toBe('ping');
    expect(request?.jsonrpc).toBe('2.0');

    connection.handleLine(JSON.stringify({ jsonrpc: '2.0', id: request?.id, result: 'pong' }));

    await expect(pending).resolves.toBe('pong');
  });

  it('resolves concurrent requests independently', async () => {
    const { connection, parsed } = createHarness();

    const first = connection.request<number>('first', {});
    const second = connection.request<number>('second', {});
    const [requestA, requestB] = parsed();
    expect(requestA?.id).not.toBe(requestB?.id);

    connection.handleLine(JSON.stringify({ jsonrpc: '2.0', id: requestB?.id, result: 2 }));
    connection.handleLine(JSON.stringify({ jsonrpc: '2.0', id: requestA?.id, result: 1 }));

    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(2);
  });

  it('rejects a request that times out', async () => {
    const { connection } = createHarness();

    await expect(connection.request('slow', {}, 20)).rejects.toThrow(
      'JSON-RPC request timed out after 20ms: slow',
    );
  });

  it('dispatches notifications', () => {
    const { connection } = createHarness();
    const received: Array<{ method: string; params: unknown }> = [];
    connection.onNotification((method, params) => received.push({ method, params }));

    connection.handleLine(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: 'ses_1', update: { kind: 'ping' } },
      }),
    );

    expect(received).toEqual([
      {
        method: 'session/update',
        params: { sessionId: 'ses_1', update: { kind: 'ping' } },
      },
    ]);
  });

  it('answers a server-initiated request', async () => {
    const { connection, parsed } = createHarness();
    connection.onRequest(async (method, params) => ({ method, params }));

    connection.handleLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 7,
        method: 'session/request_permission',
        params: { sessionId: 'ses_1' },
      }),
    );
    await flush();

    const [response] = parsed();
    expect(response).toEqual({
      jsonrpc: '2.0',
      id: 7,
      result: {
        method: 'session/request_permission',
        params: { sessionId: 'ses_1' },
      },
    });
  });

  it('answers with -32603 when a server request handler throws', async () => {
    const { connection, parsed } = createHarness();
    connection.onRequest(async () => {
      throw new Error('boom');
    });

    connection.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 'abc', method: 'fs/read_text_file' }));
    await flush();

    const [response] = parsed();
    expect(response?.id).toBe('abc');
    expect(response?.error).toEqual({ code: -32603, message: 'boom' });
    expect(response?.result).toBeUndefined();
  });

  it('rejects pending requests when the connection closes', async () => {
    const { connection } = createHarness();
    const pending = connection.request('never', {});

    connection.close('socket closed');

    await expect(pending).rejects.toThrow('JSON-RPC connection closed: socket closed');
    expect(connection.isClosed).toBe(true);
  });

  it('ignores malformed lines without breaking later traffic', async () => {
    const { connection, parsed } = createHarness();

    expect(() => connection.handleLine('not json')).not.toThrow();
    expect(() => connection.handleLine('{"broken":')).not.toThrow();
    expect(() => connection.handleLine('42')).not.toThrow();
    expect(parsed()).toHaveLength(0);

    const pending = connection.request<string>('ping', {});
    const [request] = parsed();
    connection.handleLine(JSON.stringify({ jsonrpc: '2.0', id: request?.id, result: 'ok' }));

    await expect(pending).resolves.toBe('ok');
  });

  it('re-arms an idle deadline on incoming frames', async () => {
    vi.useFakeTimers();
    try {
      const { connection } = createHarness();
      const request = connection.request('session/prompt', {}, {
        idleTimeoutMs: 1000,
        absoluteTimeoutMs: 60_000,
      });
      let settled = false;
      request.then(
        () => { settled = true; },
        () => { settled = true; },
      );

      // 5 frames × 600ms = 3000ms of wall clock, well past the 1000ms idle
      // deadline, but each frame re-arms it.
      for (let i = 0; i < 5; i += 1) {
        await vi.advanceTimersByTimeAsync(600);
        connection.handleLine(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {} }));
      }

      expect(settled).toBe(false);

      // Stop feeding: the idle timer fires.
      await vi.advanceTimersByTimeAsync(1100);
      await expect(request).rejects.toThrow('idle-timed out after 1000ms: session/prompt');
    } finally {
      vi.useRealTimers();
    }
  });

  it('enforces the absolute deadline regardless of activity', async () => {
    vi.useFakeTimers();
    try {
      const { connection } = createHarness();
      const request = connection.request('session/prompt', {}, {
        idleTimeoutMs: 1000,
        absoluteTimeoutMs: 2000,
      });
      // Attach the assertion before advancing, so the rejection is never
      // unhandled while the timers run.
      const failure = expect(request).rejects.toThrow(
        'exceeded absolute timeout after 2000ms: session/prompt',
      );

      for (let i = 0; i < 10; i += 1) {
        await vi.advanceTimersByTimeAsync(300);
        connection.handleLine(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: {} }));
      }

      await failure;
    } finally {
      vi.useRealTimers();
    }
  });
});
